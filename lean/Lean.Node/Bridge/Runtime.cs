using System;
using System.Collections.Generic;
using System.Reflection;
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
        public static void Initialize(string configPath)
        {
            Log.LogHandler = new NodeLogHandler();
            // LEAN's synchronous HTTP (signal exports, DownloadData, REST transport) goes through the host: see NodeHttpHandler
            QuantConnect.Util.HttpClientFactory.HandlerFactory ??= () => new Providers.NodeHttpHandler();
            Config.SetConfigurationFile(configPath);
            Config.Reset();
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
            NodeMessagingHandler.HasRuntimeError = false;
            var systemHandlers = new LeanEngineSystemHandlers(new NodeJobQueue(), new NodeApi(), new NodeMessagingHandler(), new NodeLeanManager());
            systemHandlers.Initialize();

            var job = systemHandlers.JobQueue.NextJob(out var assemblyPath);
            var algorithmHandlers = LeanEngineAlgorithmHandlers.FromConfiguration(Composer.Instance);
            AlgorithmManager algorithmManager = null;
            try
            {
                algorithmManager = new AlgorithmManager(Globals.LiveMode, job);
                systemHandlers.LeanManager.Initialize(systemHandlers, algorithmHandlers, job, algorithmManager);
                var engine = new Engine(systemHandlers, algorithmHandlers, Globals.LiveMode);
                engine.Run(job, algorithmManager, assemblyPath, null);
                return new Newtonsoft.Json.Linq.JObject
                {
                    ["status"] = algorithmManager.State.ToString(),
                    ["algorithmId"] = job.AlgorithmId,
                    ["dataPoints"] = algorithmManager.DataPoints,
                    ["algorithmHistoryDataPoints"] = algorithmManager.AlgorithmHistoryDataPoints,
                    ["hasRuntimeError"] = NodeMessagingHandler.HasRuntimeError,
                    ["resultsFolder"] = Globals.ResultsDestinationFolder,
                }.ToString(Newtonsoft.Json.Formatting.None);
            }
            finally
            {
                systemHandlers.JobQueue.AcknowledgeJob(job);
                systemHandlers.DisposeSafely();
                algorithmHandlers.DisposeSafely();
            }
        }
    }
}
