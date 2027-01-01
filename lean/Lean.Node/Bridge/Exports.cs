using System;
using System.Linq;
using System.Runtime.InteropServices.JavaScript;

namespace QuantConnect.Node.Bridge
{
    public static partial class Program
    {
        public static void Main() { }
    }

    /// <summary>
    /// Entry points callable from JavaScript (getAssemblyExports)
    /// </summary>
    public static partial class Exports
    {
        [JSExport]
        public static string Ping() => "pong";

        [JSExport]
        public static string Version() => Globals.Version;

        /// <summary>
        /// Loads the configuration file written by the host and prepares the engine
        /// </summary>
        [JSExport]
        public static void Init(string configPath, string configOverridesJson) => Runtime.Initialize(configPath, configOverridesJson);

        /// <summary>
        /// Runs a backtest with the current configuration. Returns a JSON summary (status, dataPoints, hasRuntimeError, ...)
        /// </summary>
        [JSExport]
        public static string RunBacktest() => Runtime.RunBacktest();

        /// <summary>Backtest: starts the job and runs it until the first pause of the step synchronizer (or to completion), returns the state JSON</summary>
        [JSExport]
        public static string BacktestStart() => Providers.BacktestRuntime.Start();

        /// <summary>Backtest: runs the next batch of time slices, returns the state JSON (finished: true carries the summary)</summary>
        [JSExport]
        public static string BacktestStep() => Providers.BacktestRuntime.Step();

        /// <summary>Backtest: the state JSON</summary>
        [JSExport]
        public static string BacktestState() => Providers.BacktestRuntime.State();

        /// <summary>Live mode: starts the job (runs until the loop first waits for data), returns the state JSON</summary>
        [JSExport]
        public static string LiveStart() => Live.LiveRuntime.Start();

        /// <summary>Live mode: one step of the loop at the current clock, returns the state JSON</summary>
        [JSExport]
        public static string LiveStep() => Live.LiveRuntime.Step();

        /// <summary>Live mode: stops the algorithm (OnEndOfAlgorithm, final results), returns the state JSON</summary>
        [JSExport]
        public static string LiveStop() => Live.LiveRuntime.Stop();

        /// <summary>Live mode: switches the engine clock to a manual time (unix milliseconds), used by replays</summary>
        [JSExport]
        public static void LiveSetTime(double unixMilliseconds) => Live.LiveRuntime.SetTime(unixMilliseconds);

        /// <summary>Live mode: back to the real clock</summary>
        [JSExport]
        public static void LiveUseRealTime() => Live.LiveRuntime.UseRealTime();

        /// <summary>Live mode: the state JSON</summary>
        [JSExport]
        public static string LiveState() => Live.LiveRuntime.State();

        /// <summary>Live mode: queues a command (LEAN command JSON or a user payload for onCommand), run on the next step</summary>
        [JSExport]
        public static void LiveCommand(string json) => Live.NodeCommandHandler.Enqueue(json);

        /// <summary>Live mode: trade bars for a subscribed symbol id, 7 doubles per bar (see NodeDataQueueHandler.PushTradeBars)</summary>
        /// <summary>An event of the JavaScript brokerage (orderEvent, orderIdChanged, accountChanged, message, disconnected, reconnected, ...)</summary>
        [JSExport]
        public static void BrokerEvent(string kind, string json) => Live.JsBrokerage.DispatchEvent(kind, json);

        [JSExport]
        public static int PushTradeBars(string symbolId, double[] values, bool exchangeTime)
            => Live.NodeDataQueueHandler.Current?.PushTradeBars(symbolId, values, exchangeTime) ?? 0;

        /// <summary>Live mode: quote bars for a subscribed symbol id, 12 doubles per bar</summary>
        [JSExport]
        public static int PushQuoteBars(string symbolId, double[] values, bool exchangeTime)
            => Live.NodeDataQueueHandler.Current?.PushQuoteBars(symbolId, values, exchangeTime) ?? 0;

        /// <summary>Live mode: ticks for a subscribed symbol id, 8 doubles per tick</summary>
        [JSExport]
        public static int PushTicks(string symbolId, double[] values, bool exchangeTime)
            => Live.NodeDataQueueHandler.Current?.PushTicks(symbolId, values, exchangeTime) ?? 0;

        /// <summary>
        /// JSON description of every regression algorithm in QuantConnect.Algorithm.CSharp (test harness)
        /// </summary>
        /// <summary>quantlean data generate: LEAN's RandomDataGenerator (see Tooling/DataTools.cs)</summary>
        [JSExport]
        public static string GenerateData(string json) => Tooling.DataTools.GenerateRandomData(json);

        /// <summary>quantlean data download: SecurityIdentifier and time zones of a symbol</summary>
        [JSExport]
        public static string SymbolInfo(string json) => Tooling.DataTools.SymbolInfo(json);

        /// <summary>quantlean data download: writes bars/ticks into the data folder as LEAN zip files</summary>
        [JSExport]
        public static string WriteData(string json, double[] values) => Tooling.DataTools.WriteData(json, values);

        [JSExport]
        public static string RegressionCatalog() => Testing.RegressionCatalog.Build();

        /// <summary>
        /// Diagnostic: downloads the url through <see cref="Host.Download"/> and reports the byte count (or the exception)
        /// </summary>
        [JSExport]
        public static string TestCrypto()
        {
            var results = new System.Collections.Generic.List<string>();
            foreach (var (name, f) in new (string, Func<string>)[] {
                ("MD5", () => Convert.ToHexString(System.Security.Cryptography.MD5.HashData(new byte[] { 1, 2, 3 }))),
                ("SHA256", () => Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(new byte[] { 1, 2, 3 }))),
                ("ToMD5", () => "abc".ToMD5()),
                ("ToSHA256", () => "abc".ToSHA256()),
            })
            {
                try { results.Add($"{name}: {f()}"); } catch (Exception e) { results.Add($"{name}: FAIL {e.GetType().Name}: {e.Message}"); }
            }
            return string.Join("\n", results);
        }

        /// <summary>
        /// Diagnostic: an HTTP request through <see cref="QuantConnect.Util.HttpClientFactory"/> (the Node handler), blocking on the
        /// task like LEAN does; returns JSON {status, body, contentType, reason} or {error}
        /// </summary>
        [JSExport]
        public static string TestHttp(string method, string url, string headersJson, string body)
        {
            try
            {
                QuantConnect.Util.HttpClientFactory.HandlerFactory ??= () => new Providers.NodeHttpHandler();
                using var client = QuantConnect.Util.HttpClientFactory.Create();
                using var request = new System.Net.Http.HttpRequestMessage(new System.Net.Http.HttpMethod(method), url);
                foreach (var header in Newtonsoft.Json.Linq.JObject.Parse(string.IsNullOrEmpty(headersJson) ? "{}" : headersJson))
                {
                    request.Headers.TryAddWithoutValidation(header.Key, header.Value.ToString());
                }
                if (!string.IsNullOrEmpty(body)) request.Content = new System.Net.Http.StringContent(body, System.Text.Encoding.UTF8, "application/json");
                using var response = client.SendAsync(request).Result;
                var text = response.Content.ReadAsStringAsync().Result;
                var headers = new Newtonsoft.Json.Linq.JObject();
                foreach (var header in response.Headers.Concat(response.Content.Headers))
                {
                    headers[header.Key.ToLowerInvariant()] = string.Join(", ", header.Value);
                }
                return new Newtonsoft.Json.Linq.JObject
                {
                    ["status"] = (int)response.StatusCode,
                    ["reason"] = response.ReasonPhrase,
                    ["contentType"] = response.Content.Headers.ContentType?.ToString(),
                    ["headers"] = headers,
                    ["body"] = text,
                }.ToString(Newtonsoft.Json.Formatting.None);
            }
            catch (Exception e)
            {
                return new Newtonsoft.Json.Linq.JObject { ["error"] = (e as AggregateException)?.InnerException?.Message ?? e.Message }.ToString(Newtonsoft.Json.Formatting.None);
            }
        }

        /// <summary>Diagnostic: SHA3-256 of the UTF-8 text through the managed implementation, hex</summary>
        [JSExport]
        public static string TestSha3(string text)
        {
            return Convert.ToHexString(QuantConnect.Util.ManagedSha3.Sha3_256(System.Text.Encoding.UTF8.GetBytes(text))).ToLowerInvariant();
        }

        [JSExport]
        public static string TestDownload(string url)
        {
            try
            {
                var bytes = new Providers.NodeApi().DownloadBytes(url, null, null, null);
                return $"{bytes.Length} bytes";
            }
            catch (Exception e)
            {
                return "error: " + e;
            }
        }
    }
}
