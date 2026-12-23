using QuantConnect.Lean.Engine.Results;

namespace QuantConnect.Node.Testing
{
    /// <summary>
    /// Result handler used by the regression test harness: like Engine/Results/RegressionResultHandler.cs it disables the
    /// results analysis (which issues its own history requests and would change AlgorithmHistoryDataPoints)
    /// and records whether a runtime error happened.
    /// </summary>
    public class RegressionResultHandler : BacktestingResultHandler
    {
        public bool HasRuntimeError { get; private set; }

        public RegressionResultHandler()
        {
            RunResultsAnalysis = false;
        }

        public override void RuntimeError(string message, string stacktrace = "")
        {
            HasRuntimeError = true;
            base.RuntimeError(message, stacktrace);
        }
    }
}
