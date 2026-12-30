using System;
using System.Collections.Generic;
using System.Reflection;
using Newtonsoft.Json.Linq;
using QuantConnect.Configuration;
using QuantConnect.Lean.Engine;
using QuantConnect.Lean.Engine.Server;
using QuantConnect.Logging;
using QuantConnect.Node.Providers;
using QuantConnect.Packets;
using QuantConnect.Queues;
using QuantConnect.Util;

namespace QuantConnect.Node.Bridge
{
    /// <summary>
    /// Boot sequence of the engine inside the wasm runtime: mirrors Launcher/Program.cs without threads
    /// </summary>
    public static class Runtime
    {
        private static bool _initialized;

        /// <summary>
        /// Loads the given configuration file (lean.json format, already merged by the host) and prepares the engine statics
        /// </summary>
        public static void Initialize(string configPath, string configOverridesJson = null)
        {
            // the host's locale (LANG/LC_ALL on Linux and macOS, the user locale on Windows) reaches the wasm runtime through
            // Node's ICU; LEAN's own formatting is invariant where it matters, but engine messages formatted with the current
            // culture ("completed in 1,28 seconds ... 3.943 data points" under de_DE) must not depend on the machine
            System.Globalization.CultureInfo.DefaultThreadCurrentCulture = System.Globalization.CultureInfo.InvariantCulture;
            System.Globalization.CultureInfo.DefaultThreadCurrentUICulture = System.Globalization.CultureInfo.InvariantCulture;
            System.Globalization.CultureInfo.CurrentCulture = System.Globalization.CultureInfo.InvariantCulture;
            System.Globalization.CultureInfo.CurrentUICulture = System.Globalization.CultureInfo.InvariantCulture;
            Log.LogHandler = new NodeLogHandler();
            // LEAN's synchronous HTTP (signal exports, DownloadData, REST transport) goes through the host: see NodeHttpHandler
            QuantConnect.Util.HttpClientFactory.HandlerFactory ??= () => new Providers.NodeHttpHandler();
            Config.SetConfigurationFile(configPath);
            Config.Reset();
            if (!string.IsNullOrEmpty(configOverridesJson))
            {
                // on Windows the host hands over the configuration with its absolute paths in the runtime's POSIX spelling
                // (lib/engine/host-paths.mjs) instead of writing a second config file next to the one it reads itself
                foreach (var property in JObject.Parse(configOverridesJson).Properties())
                {
                    Config.Set(property.Name, property.Value);
                }
            }
            Globals.Reset();
            Log.DebuggingEnabled = Config.GetBool("debug-mode", false);

            EnsureAssembliesLoaded();
            Log.Trace($"Runtime.Initialize(): wasm single threaded runtime, LEAN v{Globals.Version}, data folder '{Globals.DataFolder}'");
            Composer.Instance.Reset();
        }

        /// <summary>
        /// Makes sure every LEAN assembly is loaded (the composer and the type catalog enumerate the app domain)
        /// </summary>
        public static void EnsureAssembliesLoaded()
        {
            if (_initialized) return;
            _initialized = true;
            _ = new[]
            {
                typeof(QuantConnect.Algorithm.QCAlgorithm).Assembly,
                typeof(QuantConnect.Algorithm.Framework.Alphas.AlphaModel).Assembly,
                typeof(QuantConnect.Algorithm.Framework.Alphas.ConstantAlphaModel).Assembly,
                typeof(QuantConnect.Algorithm.CSharp.BasicTemplateAlgorithm).Assembly,
                typeof(QuantConnect.Indicators.SimpleMovingAverage).Assembly,
                typeof(QuantConnect.Lean.Engine.Engine).Assembly,
                typeof(QuantConnect.Brokerages.Brokerage).Assembly,
                typeof(QuantConnect.Api.Api).Assembly,
                typeof(QuantConnect.AlgorithmFactory.Loader).Assembly,
                typeof(QuantConnect.Queues.JobQueue).Assembly,
                typeof(QuantConnect.Compression).Assembly,
                typeof(Runtime).Assembly,
            };
        }

        /// <summary>
        /// Runs one backtest to completion using the current configuration. Returns a JSON summary: status, data points, runtime error flag.
        /// </summary>
        public static string RunBacktest()
        {
            // the same step based run as the host's BacktestStart/BacktestStep loop, driven to completion in one call: handles of
            // JS proxies cannot be released inside one JavaScript job, so hosts with a JS algorithm should step instead
            var state = BacktestRuntime.Start();
            while (BacktestRuntime.IsRunning)
            {
                state = BacktestRuntime.Step();
            }
            return state;
        }
    }
}
