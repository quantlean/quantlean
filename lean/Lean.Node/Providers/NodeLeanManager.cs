using QuantConnect.Interfaces;
using QuantConnect.Lean.Engine.DataFeeds.Transport;
using QuantConnect.Lean.Engine.Server;

namespace QuantConnect.Node.Providers
{
    /// <summary>
    /// <see cref="LocalLeanManager"/> which does not assume the api handler is the QuantConnect cloud <see cref="QuantConnect.Api.Api"/>
    /// </summary>
    public class NodeLeanManager : LocalLeanManager
    {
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
