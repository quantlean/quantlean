using System;
using QuantConnect.Brokerages;
using QuantConnect.Configuration;
using QuantConnect.Interfaces;
using QuantConnect.Interfaces;
using QuantConnect.Lean.Engine.DataFeeds;
using QuantConnect.Lean.Engine.Setup;
using QuantConnect.Util;
using QuantConnect.Node.Providers;
using QuantConnect.Packets;

namespace QuantConnect.Node.Live
{
    /// <summary>
    /// <see cref="BrokerageSetupHandler"/> creating the algorithm from the JavaScript strategy registered by the host (or a C#
    /// algorithm by name), on the <see cref="LiveClock"/>, with the step based <see cref="NodeBrokerageMessageHandler"/>.
    /// The brokerage comes from the LEAN factory named by 'live-mode-brokerage' (PaperBrokerage in phase 7).
    /// </summary>
    public class NodeLiveSetupHandler : BrokerageSetupHandler
    {
        public override IAlgorithm CreateAlgorithmInstance(AlgorithmNodePacket algorithmNodePacket, string assemblyPath)
        {
            if (NodeSetupHandler.AlgorithmFactory != null)
            {
                return NodeSetupHandler.AlgorithmFactory(algorithmNodePacket);
            }
            return NodeSetupHandler.CreateManagedAlgorithm(Config.Get("algorithm-type-name", algorithmNodePacket.AlgorithmId));
        }

        public override bool Setup(SetupHandlerParameters parameters)
        {
            // the engine installed the factory's DefaultBrokerageMessageHandler (sleeping task on disconnect): use the step based one
            if (parameters.Algorithm != null && parameters.Algorithm.BrokerageMessageHandler is DefaultBrokerageMessageHandler or null)
            {
                parameters.Algorithm.BrokerageMessageHandler = new NodeBrokerageMessageHandler(parameters.Algorithm);
            }

            // the base handler would create LiveOptionChainProvider/LiveFutureChainProvider (HTTP through ServicePointManager:
            // PlatformNotSupported in wasm); chains come from the data folder until a JS brokerage provides them (phase 8)
            if (Composer.Instance.GetPart<IOptionChainProvider>() == null)
            {
                var optionChainProvider = new BacktestingOptionChainProvider();
                optionChainProvider.Initialize(new ChainProviderInitializeParameters(parameters.MapFileProvider, parameters.Algorithm.HistoryProvider));
                Composer.Instance.AddPart<IOptionChainProvider>(new CachingOptionChainProvider(optionChainProvider));
            }
            if (Composer.Instance.GetPart<IFutureChainProvider>() == null)
            {
                var futureChainProvider = new BacktestingFutureChainProvider();
                futureChainProvider.Initialize(new ChainProviderInitializeParameters(parameters.MapFileProvider, parameters.Algorithm.HistoryProvider));
                Composer.Instance.AddPart<IFutureChainProvider>(new CachingFutureChainProvider(futureChainProvider));
            }
            return base.Setup(parameters);
        }

        protected override DateTime GetUtcNow() => LiveClock.UtcNow;
    }
}
