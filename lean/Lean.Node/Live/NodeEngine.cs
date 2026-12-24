using QuantConnect.Lean.Engine;
using QuantConnect.Lean.Engine.DataFeeds;
using QuantConnect.Node.Providers;

namespace QuantConnect.Node.Live
{
    /// <summary>
    /// <see cref="Engine"/> whose synchronizers hand control back to the host: the non blocking <see cref="NodeLiveSynchronizer"/>
    /// in live mode, the <see cref="NodeBacktestSynchronizer"/> (a pause every N slices) in backtests
    /// </summary>
    public class NodeEngine : Engine
    {
        private readonly bool _liveMode;

        public NodeEngine(LeanEngineSystemHandlers systemHandlers, LeanEngineAlgorithmHandlers algorithmHandlers, bool liveMode)
            : base(systemHandlers, algorithmHandlers, liveMode)
        {
            _liveMode = liveMode;
        }

        /// <summary>The live synchronizer created for the current run</summary>
        public NodeLiveSynchronizer LiveSynchronizer { get; private set; }

        /// <summary>The backtest synchronizer created for the current run</summary>
        public NodeBacktestSynchronizer BacktestSynchronizer { get; private set; }

        protected override Synchronizer CreateSynchronizer()
        {
            if (!_liveMode)
            {
                BacktestSynchronizer = new NodeBacktestSynchronizer();
                return BacktestSynchronizer;
            }
            LiveSynchronizer = new NodeLiveSynchronizer();
            return LiveSynchronizer;
        }
    }
}
