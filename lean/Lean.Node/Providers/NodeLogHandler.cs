using QuantConnect.Logging;
using QuantConnect.Node.Bridge;

namespace QuantConnect.Node.Providers
{
    /// <summary>
    /// <see cref="ILogHandler"/> forwarding every line to the JavaScript host
    /// </summary>
    public sealed class NodeLogHandler : ILogHandler
    {
        public void Error(string text) => Host.Log("error", text);
        public void Debug(string text) => Host.Log("debug", text);
        public void Trace(string text) => Host.Log("trace", text);
        public void Report(string text) => Host.Log("report", text);
        public void Dispose() { }
    }
}
