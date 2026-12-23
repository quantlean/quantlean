using QuantConnect.Lean.Engine;
using QuantConnect.Lean.Engine.DataFeeds;

namespace QuantConnect.Node.Live
{
    /// <summary>
    /// <see cref="Engine"/> whose live synchronizer is the non blocking <see cref="NodeLiveSynchronizer"/>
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

        protected override Synchronizer CreateSynchronizer()
        {
            if (!_liveMode)
            {
                return new Synchronizer();
            }
            LiveSynchronizer = new NodeLiveSynchronizer();
            return LiveSynchronizer;
        }
    }
}
