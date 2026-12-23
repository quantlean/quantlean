using System;
using QuantConnect.Data.Auxiliary;
using QuantConnect.Interfaces;
using QuantConnect.Lean.Engine.DataFeeds;
using QuantConnect.Lean.Engine.Results;
using QuantConnect.Logging;
using QuantConnect.Packets;

namespace QuantConnect.Node.Live
{
    /// <summary>
    /// <see cref="LiveTradingDataFeed"/> whose data queue handler is the host fed <see cref="NodeDataQueueHandler"/> and whose
    /// custom data exchange has no consumer thread: the host pumps it on every step (<see cref="PumpCustomData"/>)
    /// </summary>
    public class NodeLiveDataFeed : LiveTradingDataFeed
    {
        private bool _customExchangeFailed;

        /// <summary>The feed of the current live run</summary>
        public static NodeLiveDataFeed Current { get; private set; }

        /// <summary>Exchange of the custom data and universe enumerators</summary>
        public BaseDataExchange CustomExchange { get; private set; }

        /// <summary>The data queue handler of this feed</summary>
        public NodeDataQueueHandler DataQueueHandler { get; private set; }

        public override void Initialize(IAlgorithm algorithm, AlgorithmNodePacket job, IResultHandler resultHandler, IMapFileProvider mapFileProvider,
            IFactorFileProvider factorFileProvider, IDataProvider dataProvider, IDataFeedSubscriptionManager subscriptionManager,
            IDataFeedTimeProvider dataFeedTimeProvider, IDataChannelProvider dataChannelProvider)
        {
            Current = this;
            base.Initialize(algorithm, job, resultHandler, mapFileProvider, factorFileProvider, dataProvider, subscriptionManager, dataFeedTimeProvider, dataChannelProvider);
        }

        /// <summary>One pass over the custom data / universe enumerators (replaces the BaseDataExchange thread)</summary>
        public bool PumpCustomData()
        {
            if (CustomExchange == null || _customExchangeFailed) return false;
            try
            {
                return CustomExchange.PumpOnce();
            }
            catch (Exception err)
            {
                Log.Error(err);
                if (CustomExchange.IsFatalError(err))
                {
                    Log.Trace($"NodeLiveDataFeed.PumpCustomData(): fatal error, the custom data exchange stops");
                    _customExchangeFailed = true;
                }
                return false;
            }
        }

        public override void Exit()
        {
            base.Exit();
            if (ReferenceEquals(Current, this)) Current = null;
        }

        protected override IDataQueueHandler GetDataQueueHandler()
        {
            DataQueueHandler = new NodeDataQueueHandler();
            return DataQueueHandler;
        }

        protected override BaseDataExchange GetBaseDataExchange()
        {
            CustomExchange = new BaseDataExchange("CustomDataExchange") { SleepInterval = 100 };
            return CustomExchange;
        }
    }
}
