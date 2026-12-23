using System;
using QuantConnect.Lean.Engine.DataFeeds;

namespace QuantConnect.Node.Live
{
    /// <summary>
    /// The clock of the live engine: the real time of the host by default, or a manual time set by the host
    /// (<c>liveSetTime</c>) for replays, where historical data is pushed through the live loop and compared with a backtest.
    /// Every live component of Lean.Node reads time through <see cref="Instance"/>, so the switch applies to all of them.
    /// </summary>
    public sealed class LiveClock : ITimeProvider
    {
        private static ManualTimeProvider _manual;

        /// <summary>The time provider handed to the engine components</summary>
        public static readonly LiveClock Instance = new();

        private LiveClock() { }

        /// <summary>True while a manual time is set</summary>
        public static bool IsManual => _manual != null;

        /// <summary>Current UTC time of the live engine</summary>
        public static DateTime UtcNow => _manual?.GetUtcNow() ?? DateTime.UtcNow;

        /// <summary>Switches to a manual clock (first call) and sets its time</summary>
        public static void SetManualTime(DateTime utc)
        {
            if (_manual == null)
            {
                _manual = new ManualTimeProvider(utc);
            }
            else
            {
                _manual.SetCurrentTimeUtc(utc);
            }
        }

        /// <summary>Unix epoch milliseconds → UTC time</summary>
        public static DateTime FromUnixMilliseconds(double ms)
        {
            return DateTime.SpecifyKind(DateTimeOffset.FromUnixTimeMilliseconds((long)Math.Round(ms)).UtcDateTime, DateTimeKind.Utc);
        }

        /// <summary>Back to the real clock</summary>
        public static void UseRealTime()
        {
            _manual = null;
        }

        public DateTime GetUtcNow() => UtcNow;
    }
}
