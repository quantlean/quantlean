using System;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using QuantConnect.Lean.Engine;
using QuantConnect.Logging;
using QuantConnect.Node.Live;
using QuantConnect.Packets;
using QuantConnect.Util;

namespace QuantConnect.Node.Providers
{
    /// <summary>
    /// The step based backtest. <see cref="Start"/> builds the handlers and runs the engine until the algorithm manager
    /// first parks (the <see cref="NodeBacktestSynchronizer"/> yields a null slice every N slices); every <see cref="Step"/>
    /// releases the loop for the next N slices. Between steps the host is back in its event loop: a new JavaScript job
    /// starts, V8 drops the objects it kept alive during the previous one and the bridge releases the managed handles of
    /// proxies that are no longer referenced (lib/bridge/index.mjs collect). Mirrors <see cref="LiveRuntime"/>.
    /// </summary>
    public static class BacktestRuntime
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

        /// <summary>True while a backtest runs</summary>
        public static bool IsRunning => _engineTask != null && !_finished;

        /// <summary>Starts the backtest of the current configuration; returns the state JSON (finished when it ran to completion in one go)</summary>
        public static string Start()
        {
            if (IsRunning) throw new InvalidOperationException("BacktestRuntime.Start(): a backtest is already running");
            if (Globals.LiveMode) throw new InvalidOperationException("BacktestRuntime.Start(): the configuration is in live mode, use LiveStart");

            _finished = false;
            LiveRuntime.ObserveTaskExceptions();
            _fatal = null;
            _steps = 0;
            _gate = null;
            NodeMessagingHandler.HasRuntimeError = false;
            _systemHandlers = new LeanEngineSystemHandlers(new NodeJobQueue(), new NodeApi(), new NodeMessagingHandler(), new NodeLeanManager());
            _systemHandlers.Initialize();
            _job = _systemHandlers.JobQueue.NextJob(out var assemblyPath);
            _algorithmHandlers = LeanEngineAlgorithmHandlers.FromConfiguration(Composer.Instance);
            _algorithmManager = new AlgorithmManager(false, _job)
            {
                WaitForDataAsync = WaitForStepAsync,
            };
            _systemHandlers.LeanManager.Initialize(_systemHandlers, _algorithmHandlers, _job, _algorithmManager);
            _engine = new NodeEngine(_systemHandlers, _algorithmHandlers, false);

            // runs synchronously until the synchronizer's first null slice (or to completion)
            _engineTask = RunEngineAsync(assemblyPath);
            if (_engineTask.IsCompleted) Finish();
            return State();
        }

        /// <summary>Releases the loop for the next batch of time slices; returns the state JSON</summary>
        public static string Step()
        {
            if (_engineTask == null) throw new InvalidOperationException("BacktestRuntime.Step(): no backtest, call Start first");
            if (_finished) return State();
            if (_stepping) throw new InvalidOperationException("BacktestRuntime.Step(): re-entrant step");
            _stepping = true;
            try
            {
                _steps++;
                ReleaseGate();
                if (_engineTask.IsCompleted) Finish();
            }
            catch (Exception err)
            {
                // terminal: the loop in the host stops on `finished`; an error outside the algorithm's own handling must not
                // leave it spinning on a gate that nothing re-arms
                _fatal = err;
                Log.Error(err, "BacktestRuntime.Step()");
                try
                {
                    _algorithmManager?.SetStatus(AlgorithmStatus.RuntimeError);
                    ReleaseGate();
                }
                catch (Exception inner)
                {
                    Log.Error(inner, "BacktestRuntime.Step(): ending after the error");
                }
                Finish();
            }
            finally
            {
                _stepping = false;
            }
            return State();
        }

        /// <summary>
        /// State JSON. While running: running, finished, steps, slices. Once finished it carries the summary the former
        /// RunBacktest returned: status, algorithmId, dataPoints, algorithmHistoryDataPoints, hasRuntimeError, resultsFolder.
        /// </summary>
        public static string State()
        {
            var state = new JObject
            {
                ["running"] = IsRunning,
                ["finished"] = _finished,
                ["steps"] = _steps,
                ["slices"] = (_engine?.BacktestSynchronizer?.Slices ?? 0),
                // LEAN's own state: a runtime error in initialization leaves it at Running, one thrown inside the data feed
                // (universe selection) lets the manager end as Completed; the regression algorithms declare these states
                // (AlgorithmStatus of CoarseFineAsyncUniverseRegressionAlgorithm is Running), so `hasRuntimeError` is the flag
                ["status"] = _algorithmManager?.State.ToString(),
                ["algorithmId"] = _job?.AlgorithmId,
                ["dataPoints"] = _algorithmManager?.DataPoints ?? 0,
                ["algorithmHistoryDataPoints"] = _algorithmManager?.AlgorithmHistoryDataPoints ?? 0,
                ["hasRuntimeError"] = NodeMessagingHandler.HasRuntimeError || _fatal != null,
                // see LiveRuntime.State(): a continuation deferred to the thread pool; the host's loop steps again anyway
                ["deferred"] = _gate == null && _engineTask != null && !_engineTask.IsCompleted && !_finished,
                ["resultsFolder"] = Globals.ResultsDestinationFolder,
            };
            var error = _fatal?.Message ?? (_finished ? _engineTask?.Exception?.InnerException?.Message ?? _engineTask?.Exception?.Message : null);
            if (error != null) state["error"] = error;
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
                Log.Error(err, "BacktestRuntime.RunEngineAsync()");
            }
        }

        private static Task WaitForStepAsync()
        {
            _gate = new TaskCompletionSource<bool>();
            return _gate.Task;
        }

        private static void ReleaseGate()
        {
            var gate = _gate;
            if (gate == null) return;
            _gate = null;
            // single threaded: the continuation (the engine loop) runs inline and returns when it parks again or completes
            gate.SetResult(true);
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
            _engineTask = _engineTask ?? Task.CompletedTask;
        }
    }
}
