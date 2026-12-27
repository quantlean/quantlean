using System;
using QuantConnect.Configuration;
using QuantConnect.Lean.Engine.Results;
using QuantConnect.Logging;

namespace QuantConnect.Node.Providers
{
    /// <summary>
    /// <see cref="BacktestingResultHandler"/> with a step log: when the config has <c>step-log: true</c>
    /// (<c>quantlean backtest --verbose</c>) a trace line with the algorithm time, the progress, the equity and the order
    /// count is written at most every <c>step-log-interval</c> ms (default 1000) from the algorithm loop, so a long or
    /// stuck backtest shows where it is. The single threaded wasm runtime has no result thread to report from.
    /// </summary>
    public class NodeBacktestingResultHandler : BacktestingResultHandler
    {
        private readonly bool _stepLog = Config.GetBool("step-log", false);
        private readonly TimeSpan _interval = TimeSpan.FromMilliseconds(Math.Max(100, Config.GetInt("step-log-interval", 1000)));
        private DateTime _nextHeartbeat = DateTime.MinValue;
        private DateTime _startedAt = DateTime.MinValue;
        private long _calls;
        private bool _finalLogged;

        public override void ProcessSynchronousEvents(bool forceProcess = false)
        {
            base.ProcessSynchronousEvents(forceProcess);
            if (!_stepLog || Algorithm == null) return;
            _calls++;
            var now = DateTime.UtcNow;
            if (_startedAt == DateTime.MinValue)
            {
                _startedAt = now;
            }
            if (forceProcess)
            {
                // Exit() forces the processing (more than once): one final line
                if (_finalLogged) return;
                _finalLogged = true;
            }
            else if (now < _nextHeartbeat) return;
            _nextHeartbeat = now + _interval;
            Heartbeat(now, forceProcess);
        }

        private void Heartbeat(DateTime now, bool final)
        {
            try
            {
                var algorithm = Algorithm;
                var start = algorithm.StartDate;
                var end = algorithm.EndDate;
                var time = algorithm.Time;
                var total = (end - start).TotalSeconds;
                // EndDate is the last day's midnight (LEAN moves it to end of day internally): the final line is 100%
                var progress = final ? 1 : total > 0 ? Math.Clamp((time - start).TotalSeconds / total, 0, 1) : 1;
                var elapsed = now - _startedAt;
                var equity = algorithm.Portfolio?.TotalPortfolioValue ?? 0;
                var orders = algorithm.Transactions?.OrdersCount ?? 0;
                Log.Trace($"Backtest step{(final ? " (final)" : "")}: algorithm time {time:yyyy-MM-dd HH:mm:ss}, {Math.Round(progress * 100)}% of {start:yyyy-MM-dd}..{end:yyyy-MM-dd}, equity {equity:F2}, orders {orders}, securities {algorithm.Securities?.Count ?? 0}, loop iterations {_calls}, elapsed {elapsed.TotalSeconds:F1} s");
            }
            catch (Exception err)
            {
                Log.Debug($"NodeBacktestingResultHandler.Heartbeat(): {err.Message}");
            }
        }
    }
}
