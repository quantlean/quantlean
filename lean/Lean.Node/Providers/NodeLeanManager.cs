using QuantConnect.Commands;
using QuantConnect.Interfaces;
using QuantConnect.Lean.Engine.DataFeeds.Transport;
using QuantConnect.Lean.Engine.Server;
using QuantConnect.Node.Live;

namespace QuantConnect.Node.Providers
{
    /// <summary>
    /// <see cref="LocalLeanManager"/> which does not assume the api handler is the QuantConnect cloud <see cref="QuantConnect.Api.Api"/>
    /// </summary>
    public class NodeLeanManager : LocalLeanManager
    {
        private ICommandHandler _commandHandler;

        /// <summary>The command handler of the live run (null in backtesting)</summary>
        public ICommandHandler CommandHandler => _commandHandler;

        /// <summary>The step based brokerage message handler of the live run, if installed</summary>
        public NodeBrokerageMessageHandler MessageHandler => Algorithm?.BrokerageMessageHandler as NodeBrokerageMessageHandler;

        /// <summary>Live commands come from the host (<see cref="NodeCommandHandler"/>) instead of files in the working directory</summary>
        protected override void SetCommandHandler()
        {
            _commandHandler = new NodeCommandHandler();
            _commandHandler.Initialize(null, Algorithm);
        }

        public override void Update()
        {
            if (_commandHandler != null)
            {
                foreach (var commandResultPacket in _commandHandler.ProcessCommands())
                {
                    AlgorithmHandlers.Results.Messages.Enqueue(commandResultPacket);
                }
            }
        }

        public override void Dispose()
        {
            _commandHandler?.Dispose();
        }

        public override void SetAlgorithm(IAlgorithm algorithm)
        {
            Algorithm = algorithm;
            algorithm.SetApi(SystemHandlers.Api);
            if (SystemHandlers.Api is IDownloadProvider downloader)
            {
                // remote custom data (RemoteFileSubscriptionStreamReader) downloads through the JS host
                RemoteFileSubscriptionStreamReader.SetDownloadProvider(downloader);
            }
        }
    }
}
