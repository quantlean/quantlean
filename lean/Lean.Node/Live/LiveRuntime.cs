using System;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using QuantConnect.Configuration;
using QuantConnect.Lean.Engine;
using QuantConnect.Logging;
using QuantConnect.Node.Providers;
using QuantConnect.Packets;
using QuantConnect.Util;

namespace QuantConnect.Node.Live
{
    /// <summary>
    /// The step based live loop. <see cref="Start"/> builds the handlers like a backtest and starts the engine, whose
    /// algorithm manager parks on <see cref="AlgorithmManager.WaitForDataAsync"/> whenever the synchronizer has nothing to emit.
    /// The host then calls <see cref="Step"/> periodically (and after pushing data): the step releases the loop, which
    /// processes the available time slices and parks again, then fires the scheduled events, pumps custom data, checks the
    /// brokerage deadlines and flushes the result handler. <see cref="Stop"/> ends the algorithm (OnEndOfAlgorithm, final result).
    /// </summary>
    public static class LiveRuntime
    {
        private static TaskCompletionSource<bool> _gate;
        private static Task _engineTask;
        private static AlgorithmManager _algorithmManager;
        private static LeanEngineSystemHandlers _systemHandlers;
        private static LeanEngineAlgorithmHandlers _algorithmHandlers;
        private static AlgorithmNodePacket _job;
        private static NodeEngine _engine;
        private static bool _finished;
        private static bool _stepping;
        private static long _steps;
        private static Exception _fatal;

        /// <summary>True while a live job runs</summary>
        public static bool IsRunning => _engineTask != null && !_finished;

        /// <summary>Starts the live job built from the configuration ('live-mode' must be true)</summary>
        public static string Start()
        {
            if (IsRunning)
            {
                throw new InvalidOperationException("LiveRuntime.Start(): a live job is already running");
            }
            if (!Globals.LiveMode)
            {
                throw new InvalidOperationException("LiveRuntime.Start(): the configuration is not in live mode ('live-mode': true)");
            }

            _finished = false;
            _fatal = null;
            ObserveTaskExceptions();
            _steps = 0;
            _gate = null;
            NodeMessagingHandler.HasRuntimeError = false;
            // the algorithm's "now" (the end of its warm-up, the date checks) follows the live clock: real time, or the manual
            // clock of a replayed deployment
            QuantConnect.Algorithm.QCAlgorithm.UtcNowProvider = () => LiveClock.UtcNow;
            _systemHandlers = new LeanEngineSystemHandlers(new NodeJobQueue(), new NodeApi(), new NodeMessagingHandler(), new NodeLeanManager());
            _systemHandlers.Initialize();
            _job = _systemHandlers.JobQueue.NextJob(out var assemblyPath);
            _algorithmHandlers = LeanEngineAlgorithmHandlers.FromConfiguration(Composer.Instance);
            _algorithmManager = new AlgorithmManager(true, _job)
            {
                WaitForDataAsync = WaitForStepAsync,
            };
            _systemHandlers.LeanManager.Initialize(_systemHandlers, _algorithmHandlers, _job, _algorithmManager);
            _engine = new NodeEngine(_systemHandlers, _algorithmHandlers, true);
            NodeDataQueueHandler.DataPushed -= OnDataPushed;
            NodeDataQueueHandler.DataPushed += OnDataPushed;

            // runs synchronously until the first idle await inside the algorithm manager loop (or to completion on failure)
            _engineTask = RunEngineAsync(assemblyPath);
            if (_engineTask.IsCompleted)
            {
                Finish();
            }
            return State();
        }

        /// <summary>
        /// One step of the live loop at the current clock time. Returns the state JSON (see <see cref="State"/>).
        /// </summary>
        public static string Step()
        {
            if (_engineTask == null) throw new InvalidOperationException("LiveRuntime.Step(): no live job, call Start first");
            if (_finished) return State();
            if (_stepping) throw new InvalidOperationException("LiveRuntime.Step(): re-entrant step");

            _stepping = true;
            try
            {
                _steps++;
                var utcNow = LiveClock.UtcNow;

                // 1. let the algorithm manager consume whatever the synchronizer has (data pushed since the last step, time pulses)
                ReleaseGate();
                if (_engineTask.IsCompleted)
                {
                    Finish();
                    return State();
                }

                // 2. commands queued by the host while the loop was parked (the loop itself runs them on each time slice);
                //    a status command (quit) makes the loop exit on the next release
                if (NodeCommandHandler.PendingCount > 0)
                {
                    _systemHandlers.LeanManager.Update();
                    _algorithmHandlers.Transactions.ProcessSynchronousEvents();
                    if (_algorithmManager.State != AlgorithmStatus.Running)
                    {
                        ReleaseGate();
                        if (_engineTask.IsCompleted)
                        {
                            Finish();
                            return State();
                        }
                    }
                }

                // 3. scheduled events due by now; orders they place are processed right away so fills line up with the bar like in backtests
                var realTime = _algorithmHandlers.RealTime as NodeLiveRealTimeHandler;
                if (realTime != null && realTime.Tick(utcNow) > 0)
                {
                    _algorithmHandlers.Transactions.ProcessSynchronousEvents();
                }

                // 4. custom data and universe enumerators
                var feed = _algorithmHandlers.DataFeed as NodeLiveDataFeed;
                if (feed?.PumpCustomData() == true)
                {
                    _engine.LiveSynchronizer?.NotifyNewData();
                }

                // 5. brokerage disconnect deadlines
                (_systemHandlers.LeanManager as NodeLeanManager)?.MessageHandler?.CheckDeadlines(utcNow);

                // 6. flush results (packets, periodic live update)
                (_algorithmHandlers.Results as NodeLiveResultHandler)?.Pump();
            }
            catch (Exception err)
            {
                // terminal: an error the step could not deliver to the algorithm (a failed cash sync past its attempts, a result
                // handler that throws) ends the deployment as a runtime error instead of leaving it stepping in an error state
                _fatal = err;
                Log.Error(err, "LiveRuntime.Step()");
                EndAfterFatal();
            }
            finally
            {
                _stepping = false;
            }
            return State();
        }

        /// <summary>Marks the algorithm as failed and lets the engine loop exit on the released gate; finishes if it does</summary>
        private static void EndAfterFatal()
        {
            if (_finished || _engineTask == null) return;
            try
            {
                _algorithmManager?.SetStatus(AlgorithmStatus.RuntimeError);
                ReleaseGate();
            }
            catch (Exception err)
            {
                Log.Error(err, "LiveRuntime.EndAfterFatal()");
            }
            if (_engineTask.IsCompleted) Finish();
        }

        private static bool _observing;

        /// <summary>upstream's Task.Run / Task.Delay continuations run outside the step: their exceptions are logged, not lost</summary>
        internal static void ObserveTaskExceptions()
        {
            if (_observing) return;
            _observing = true;
            TaskScheduler.UnobservedTaskException += (sender, e) =>
            {
                Log.Error(e.Exception, "LiveRuntime: an unobserved task exception (a continuation outside the step)");
                e.SetObserved();
            };
        }

        /// <summary>Requests the algorithm to stop: the loop exits on the next release, running OnEndOfAlgorithm and the final result</summary>
        public static string Stop()
        {
            if (_engineTask == null || _finished) return State();
            _algorithmManager.SetStatus(AlgorithmStatus.Stopped);
            ReleaseGate();
            if (_engineTask.IsCompleted)
            {
                Finish();
            }
            return State();
        }

        /// <summary>Sets the manual clock (replays); unix milliseconds</summary>
        public static void SetTime(double unixMilliseconds)
        {
            LiveClock.SetManualTime(LiveClock.FromUnixMilliseconds(unixMilliseconds));
        }

        /// <summary>Back to the real clock</summary>
        public static void UseRealTime()
        {
            LiveClock.UseRealTime();
        }

        /// <summary>State JSON: finished, status, steps, hasRuntimeError, utcTime, algorithmId, pendingCommands</summary>
        public static string State()
        {
            var state = new JObject
            {
                ["running"] = IsRunning,
                ["finished"] = _finished,
                ["status"] = _algorithmManager?.State.ToString(),
                ["steps"] = _steps,
                ["hasRuntimeError"] = NodeMessagingHandler.HasRuntimeError || _fatal != null,
                ["error"] = _fatal?.Message,
                // the engine loop neither parked on the gate nor completed: its continuation was deferred to the thread pool
                // (the JavaScript event loop); the host runs another step at once so that nothing runs between steps unseen
                ["deferred"] = _gate == null && _engineTask != null && !_engineTask.IsCompleted && !_finished,
                ["utcTime"] = LiveClock.UtcNow.ToString("O"),
                ["manualClock"] = LiveClock.IsManual,
                ["algorithmId"] = _job?.AlgorithmId,
                ["pendingCommands"] = NodeCommandHandler.PendingCount,
                ["dataPoints"] = _algorithmManager?.DataPoints ?? 0,
                ["subscriptions"] = NodeDataQueueHandler.Current == null ? new JArray() : JArray.Parse(NodeDataQueueHandler.Current.Subscriptions()),
            };
            if (_finished && _engineTask?.Exception != null)
            {
                state["error"] = _engineTask.Exception.InnerException?.Message ?? _engineTask.Exception.Message;
            }
            return state.ToString(Formatting.None);
        }

        private static async Task RunEngineAsync(string assemblyPath)
        {
            try
            {
                await _engine.RunAsync(_job, _algorithmManager, assemblyPath, null).ConfigureAwait(false);
            }
            catch (Exception err)
            {
                _fatal = err;
                Log.Error(err, "LiveRuntime.RunEngineAsync()");
            }
        }

        private static void OnDataPushed(object sender, EventArgs e)
        {
            _engine?.LiveSynchronizer?.NotifyNewData();
        }

        private static Task WaitForStepAsync()
        {
            // the synchronizer has nothing: park here until the next Step/Stop
            _gate = new TaskCompletionSource<bool>();
            return _gate.Task;
        }

        private static void ReleaseGate()
        {
            var gate = _gate;
            if (gate == null) return;
            _gate = null;
            // single threaded: the continuation (the engine loop) runs inline and returns when it parks again or completes;
            // .NET defers it to the thread pool only when the stack is too deep, which State() reports as `deferred`
            gate.SetResult(true);
            if (_gate == null && _engineTask != null && !_engineTask.IsCompleted && !_finished)
            {
                Log.Trace("LiveRuntime.ReleaseGate(): the engine continuation was deferred, the host steps again");
            }
        }

        private static void Finish()
        {
            if (_finished) return;
            _finished = true;
            try
            {
                _systemHandlers?.JobQueue.AcknowledgeJob(_job);
            }
            finally
            {
                _systemHandlers.DisposeSafely();
                _algorithmHandlers.DisposeSafely();
            }
            Log.Trace($"LiveRuntime.Finish(): live job ended, status {_algorithmManager?.State}, steps {_steps}");
        }
    }
}
