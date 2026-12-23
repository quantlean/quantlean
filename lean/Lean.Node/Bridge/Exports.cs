using System;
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
        public static void Init(string configPath) => Runtime.Initialize(configPath);

        /// <summary>
        /// Runs a backtest with the current configuration. Returns a JSON summary (status, dataPoints, hasRuntimeError, ...)
        /// </summary>
        [JSExport]
        public static string RunBacktest() => Runtime.RunBacktest();

        /// <summary>
        /// JSON description of every regression algorithm in QuantConnect.Algorithm.CSharp (test harness)
        /// </summary>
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
