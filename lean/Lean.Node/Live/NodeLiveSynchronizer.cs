using System;
using System.Collections.Generic;
using System.Threading;
using QuantConnect.Data.UniverseSelection;
using QuantConnect.Interfaces;
using QuantConnect.Lean.Engine.DataFeeds;
using QuantConnect.Logging;
using QuantConnect.Util;

namespace QuantConnect.Node.Live
{
    /// <summary>
    /// Live synchronizer for the single threaded runtime: the same emission rules as <see cref="LiveSynchronizer"/>
    /// (emit on new data, on security changes, on time pulses, and at least once per second) but it never blocks.
    /// When there is nothing to emit it yields a null time slice, which <see cref="QuantConnect.Lean.Engine.AlgorithmManager"/>
    /// turns into an await on the host step (see <c>AlgorithmManager.WaitForDataAsync</c>).
    /// Time comes from <see cref="LiveClock"/>, so a replay can drive it with a manual clock.
    /// </summary>
    public class NodeLiveSynchronizer : Synchronizer
    {
        private LiveTimeProvider _frontierTimeProvider;
        private bool _newDataAvailable;
        private bool _warmupIdle;
        private DateTime _lastPulse = DateTime.MinValue;

        public override ITimeProvider TimeProvider => LiveClock.Instance;

        /// <summary>Number of time slices handed to the algorithm manager</summary>
        public long EmittedSlices { get; private set; }

        public override void Initialize(IAlgorithm algorithm, IDataFeedSubscriptionManager dataFeedSubscriptionManager, PerformanceTrackingTool performanceTrackingTool)
        {
            base.Initialize(algorithm, dataFeedSubscriptionManager, performanceTrackingTool);

            // during warmup the frontier follows the subscriptions (like backtesting), then the live clock
            _frontierTimeProvider = new LiveTimeProvider(realTime: TimeProvider);
            SubscriptionSynchronizer.SetTimeProvider(_frontierTimeProvider);

            dataFeedSubscriptionManager.SubscriptionAdded += (sender, subscription) => subscription.NewDataAvailable += OnSubscriptionNewDataAvailable;
            dataFeedSubscriptionManager.SubscriptionRemoved += (sender, subscription) => subscription.NewDataAvailable -= OnSubscriptionNewDataAvailable;
        }

        /// <summary>Tells the synchronizer that data was pushed (the next step runs a synchronization pass)</summary>
        public void NotifyNewData()
        {
            _newDataAvailable = true;
        }

        public override IEnumerable<TimeSlice> StreamData(CancellationToken cancellationToken)
        {
            PostInitialize();

            var shouldSendExtraEmptyPacket = false;
            var nextEmit = DateTime.MinValue;
            var enumerator = SubscriptionSynchronizer.Sync(SubscriptionManager.DataFeedSubscriptions, cancellationToken).GetEnumerator();
            var previousWasTimePulse = false;

            while (!cancellationToken.IsCancellationRequested)
            {
                if (!previousWasTimePulse)
                {
                    // LiveSynchronizer waits for new data or for the next second; here we hand control back to the host instead
                    var pulse = TimeProvider.GetUtcNow().RoundDown(Time.OneSecond);
                    if (!_newDataAvailable && !Algorithm.IsWarmingUp && pulse == _lastPulse)
                    {
                        yield return null;
                        continue;
                    }
                    // warm-up runs as fast as the warm-up enumerators deliver, but once they are exhausted and nothing new was
                    // pushed, the frontier (which follows the subscriptions during warm-up) cannot move: hand control back to the
                    // host instead of spinning, so that the data provider can push the data that ends the warm-up
                    if (Algorithm.IsWarmingUp && _warmupIdle && !_newDataAvailable)
                    {
                        _warmupIdle = false;
                        yield return null;
                        continue;
                    }
                    _lastPulse = pulse;
                    _newDataAvailable = false;
                }

                TimeSlice timeSlice;
                try
                {
                    if (!enumerator.MoveNext())
                    {
                        break;
                    }
                    timeSlice = enumerator.Current;
                }
                catch (Exception err)
                {
                    Algorithm.SetRuntimeError(err, "LiveSynchronizer");
                    shouldSendExtraEmptyPacket = true;
                    break;
                }

                if (timeSlice == null || cancellationToken.IsCancellationRequested) break;

                _warmupIdle = Algorithm.IsWarmingUp && !timeSlice.IsTimePulse && timeSlice.Data.Count == 0 && timeSlice.SecurityChanges == SecurityChanges.None;

                if (ShouldEmitWarmupEndPulse(timeSlice))
                {
                    EmittedSlices++;
                    yield return TimeSliceFactory.CreateTimePulse(WarmupEndUtc);
                }

                var frontierUtc = FrontierTimeProvider.GetUtcNow();
                // emit on data or if we've elapsed a full second since last emit or there are security changes.
                // The slice that follows a time pulse is always emitted (round 108): a pulse is yielded by the subscription
                // synchronizer right before a universe selection, and the loop above skips the park after one so that the
                // selection's slice comes out with the same time. Upstream relies on "frontierUtc >= nextEmit" for that slice,
                // which holds on a real clock after at most a second; but when the selection changes nothing and the frontier
                // has not moved a full second since the last emission (a second step at one manual time, right after the host
                // pumped the universe's tick), the slice was dropped, previousWasTimePulse stayed true, and this loop spun
                // inside the step without ever yielding null: for up to a second on a real clock, for ever on a manual one.
                if (previousWasTimePulse
                    || timeSlice.SecurityChanges != SecurityChanges.None
                    || timeSlice.IsTimePulse
                    || timeSlice.Data.Count != 0
                    || frontierUtc >= nextEmit)
                {
                    previousWasTimePulse = timeSlice.IsTimePulse;
                    EmittedSlices++;
                    yield return timeSlice;

                    if (!timeSlice.IsTimePulse)
                    {
                        // force emitting every second since the data feed is the heartbeat of the application
                        nextEmit = frontierUtc.RoundDown(Time.OneSecond).Add(Time.OneSecond);
                    }
                }
            }

            if (shouldSendExtraEmptyPacket && !cancellationToken.IsCancellationRequested)
            {
                // let the algorithm manager detect the runtime error instead of a timeout
                yield return TimeSliceFactory.Create(FrontierTimeProvider.GetUtcNow().RoundDown(Time.OneSecond), new List<DataFeedPacket>(),
                    SecurityChanges.None, new Dictionary<Universe, BaseDataCollection>());
            }

            enumerator.DisposeSafely();
            Log.Trace("NodeLiveSynchronizer.StreamData(): stream ended");
        }

        protected override ITimeProvider GetTimeProvider()
        {
            return LiveClock.Instance;
        }

        protected override void PostInitialize()
        {
            base.PostInitialize();
            _frontierTimeProvider.Initialize(base.GetTimeProvider());
            WarmupEndUtc = TimeProvider.GetUtcNow();
        }

        protected virtual void OnSubscriptionNewDataAvailable(object sender, EventArgs args)
        {
            _newDataAvailable = true;
        }
    }
}
