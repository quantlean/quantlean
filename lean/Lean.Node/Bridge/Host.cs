using System.Runtime.InteropServices.JavaScript;

namespace QuantConnect.Node.Bridge
{
    /// <summary>
    /// Functions provided by the JavaScript host (module "lean-host", registered with setModuleImports)
    /// </summary>
    public static partial class Host
    {
        /// <summary>
        /// Log line: level is one of trace, debug, error, report
        /// </summary>
        [JSImport("log", "lean-host")]
        public static partial void Log(string level, string message);

        /// <summary>
        /// A packet produced by the result handler / messaging handler. type is the <see cref="QuantConnect.Packets.PacketType"/> name
        /// </summary>
        [JSImport("onPacket", "lean-host")]
        public static partial void OnPacket(string type, string json);

        /// <summary>
        /// Synchronous HTTP GET performed by the host. The wasm runtime is single threaded and HttpClient is async only,
        /// so remote custom data (RemoteFileSubscriptionStreamReader) and <see cref="QuantConnect.Interfaces.IDownloadProvider"/>
        /// go through the host. headersJson is a JSON object (name -> value); userName/password enable basic auth.
        /// Returns the response body (empty array on failure, the error being logged by the host).
        /// </summary>
        [JSImport("download", "lean-host")]
        public static partial byte[] Download(string url, string headersJson, string userName, string password);
    }
}
