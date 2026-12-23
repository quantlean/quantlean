using System;
using QuantConnect.Lean.Engine.RealTime;
using QuantConnect.Util;

namespace QuantConnect.Node.Live
{
    /// <summary>
    /// <see cref="LiveTradingRealTimeHandler"/> without the real time thread: the host calls <see cref="Tick"/> on every step
    /// with the current time of the <see cref="LiveClock"/> and the scheduled events due by then fire
    /// </summary>
    public class NodeLiveRealTimeHandler : LiveTradingRealTimeHandler
    {
        protected override ITimeProvider TimeProvider => LiveClock.Instance;

        public override void SetTime(DateTime time)
        {
            // fire the events due at the time slice like backtesting does (before the slice's OnData, after the algorithm clock
            // moved): a replay fires them at the same point of the stream as the backtest. Events falling between slices are
            // picked up by Tick on the host step. No real time thread is started.
            base.SetTime(time);
            IsActive = true;
        }

        /// <summary>
        /// Fires every scheduled event due at <paramref name="utcNow"/>. Returns the number of events fired.
        /// </summary>
        public int Tick(DateTime utcNow)
        {
            if (Algorithm == null || Algorithm.IsWarmingUp)
            {
                return 0;
            }
            var fired = 0;
            // poke each event to see if it should fire, we order by unique id to be deterministic
            foreach (var kvp in ScheduledEvents.OrderBySafe(pair => pair.Value))
            {
                var scheduledEvent = kvp.Key;
                if (scheduledEvent.NextEventUtcTime > utcNow) continue;
                try
                {
                    IsolatorLimitProvider.Consume(scheduledEvent, utcNow, TimeMonitor);
                    fired++;
                }
                catch (Exception exception)
                {
                    Algorithm.SetRuntimeError(exception, $"Scheduled event: '{scheduledEvent.Name}' at {utcNow}");
                }
            }
            return fired;
        }

        public override void Exit()
        {
            IsActive = false;
            base.Exit();
        }
    }
}
