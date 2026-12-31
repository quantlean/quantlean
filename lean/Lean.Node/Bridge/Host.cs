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

        /// <summary>
        /// Synchronous HTTP request of any method (see <see cref="Providers.NodeHttpHandler"/>): returns a JSON object
        /// <c>{status, statusText, headers, body (base64)}</c> or <c>{error}</c> when the request could not be made.
        /// </summary>
        [JSImport("httpRequest", "lean-host")]
        public static partial string HttpRequest(string method, string url, string headersJson, byte[] body);

        /// <summary>
        /// Invokes a JS function with already encoded arguments (see <see cref="Marshal.Encode"/>); the result is a raw JS value
        /// </summary>
        [JSImport("invokeCallback", "lean-host")]
        [return: JSMarshalAs<JSType.Any>]
        public static partial object InvokeCallback(int functionId, [JSMarshalAs<JSType.Array<JSType.Any>>] object[] args);

        /// <summary>
        /// Invokes a method of a JS object (the user's algorithm / model instance) with already encoded arguments
        /// </summary>
        [JSImport("invokeMember", "lean-host")]
        [return: JSMarshalAs<JSType.Any>]
        public static partial object InvokeMember(JSObject target, string name, [JSMarshalAs<JSType.Array<JSType.Any>>] object[] args);

        /// <summary>
        /// Tells whether the JS object defines (itself or through its prototype chain, excluding the managed proxy base) the member
        /// </summary>
        [JSImport("hasMember", "lean-host")]
        public static partial bool HasMember(JSObject target, string name);

        /// <summary>
        /// Number of declared parameters of a JS member function (fn.length), -1 if not a function
        /// </summary>
        [JSImport("memberArity", "lean-host")]
        public static partial int MemberArity(JSObject target, string name);

        [JSImport("getMember", "lean-host")]
        [return: JSMarshalAs<JSType.Any>]
        public static partial object GetMember(JSObject target, string name);

        [JSImport("setMember", "lean-host")]
        public static partial void SetMember(JSObject target, string name, [JSMarshalAs<JSType.Any>] object value);

        [JSImport("createInstance", "lean-host")]
        public static partial JSObject CreateInstance(int classId, int handle);

        /// <summary>"classId|name" of the JS class of a duck typed object (registering the class on first use)</summary>
        [JSImport("duckClass", "lean-host")]
        public static partial string DuckClass(JSObject target);

        /// <summary>
        /// The own enumerable properties of a JS object as the JSON pairs a Map or plain object travels as (see Marshal.JsEntries):
        /// an instance of a plain JS class bound to <c>object</c> or a generic T is data (objectStore.saveJson(key, new State()))
        /// </summary>
        [JSImport("duckEntries", "lean-host")]
        public static partial string DuckEntries(JSObject target);

        /// <summary>
        /// Live mode: the engine subscribed to a data stream, the host's data provider must feed it (JSON: id, value, market,
        /// securityType, resolution, tickType, dataType, exchangeTimeZone, dataTimeZone, extendedMarketHours)
        /// </summary>
        [JSImport("dataSubscribe", "lean-host")]
        public static partial void DataSubscribe(string configJson);

        /// <summary>Live mode: the engine dropped a data stream (same JSON as <see cref="DataSubscribe"/>)</summary>
        [JSImport("dataUnsubscribe", "lean-host")]
        public static partial void DataUnsubscribe(string configJson);

        /// <summary>Calls the JavaScript brokerage (JsBrokerage): synchronous methods block the engine until the transport answers (SyncBridge),
        /// order methods are posted and answered with order events. Returns the JSON result.</summary>
        [JSImport("brokerInvoke", "lean-host")]
        public static partial string BrokerInvoke(string method, string json);
    }
}
