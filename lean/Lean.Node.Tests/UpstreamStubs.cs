/*
 * Stand-ins for upstream test infrastructure that does not apply inside the wasm suite: full regression backtests
 * (AlgorithmRunner, RegressionTests) are run by tests/regression against the real runtime, so the handful of unit tests that
 * start one are ignored here, with the reason in the result.
 */

using System;
using System.Collections.Generic;
using NUnit.Framework;

namespace QuantConnect.Tests
{
    public static class AlgorithmRunner
    {
        public static AlgorithmRunnerResults RunLocalBacktest(
            string algorithm,
            Dictionary<string, string> expectedStatistics,
            Language language,
            AlgorithmStatus expectedFinalStatus,
            DateTime? startDate = null,
            DateTime? endDate = null,
            string setupHandler = "RegressionSetupHandlerWrapper",
            decimal? initialCash = null,
            string algorithmLocation = null,
            bool returnLogs = false,
            Dictionary<string, string> customConfigurations = null)
        {
            throw new IgnoreException($"full backtest of {algorithm} ({language}): regression algorithms run in tests/regression against the engine runtime, not inside the NUnit wasm suite");
        }
    }

    public class AlgorithmRunnerResults
    {
        public List<string> Logs { get; } = new List<string>();
    }

    public class RegressionTests
    {
        public class AlgorithmStatisticsTestParameters
        {
            public string Algorithm { get; init; }
            public Dictionary<string, string> Statistics { get; init; }
            public Language Language { get; init; }
            public AlgorithmStatus ExpectedFinalStatus { get; init; }
            public long DataPoints { get; init; }
            public int AlgorithmHistoryDataPoints { get; init; }
            public Dictionary<string, string> CustomConfigurations { get; init; }

            public AlgorithmStatisticsTestParameters(
                string algorithm,
                Dictionary<string, string> statistics,
                Language language,
                AlgorithmStatus expectedFinalStatus,
                long dataPoints = 0,
                int algorithmHistoryDataPoints = 0,
                Dictionary<string, string> customConfigurations = null)
            {
                Algorithm = algorithm;
                Statistics = statistics;
                Language = language;
                ExpectedFinalStatus = expectedFinalStatus;
                DataPoints = dataPoints;
                AlgorithmHistoryDataPoints = algorithmHistoryDataPoints;
                CustomConfigurations = customConfigurations;
            }
        }
    }
}

namespace QuantConnect.Tests.Brokerages
{
    /// <summary>Named by the order test parameters (nameof only); the brokerage integration tests themselves are not part of this suite</summary>
    public abstract class BrokerageTests
    {
        public void ModifyOrderToFill() { }
    }
}
