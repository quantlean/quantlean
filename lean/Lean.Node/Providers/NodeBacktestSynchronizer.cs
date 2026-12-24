using System.Collections.Generic;
using System.Threading;
using QuantConnect.Configuration;
using QuantConnect.Lean.Engine.DataFeeds;

namespace QuantConnect.Node.Providers
{
    /// <summary>
    /// The backtest synchronizer of the step based runtime. The host runs the engine as one JavaScript job per step: inside a
    /// job V8 keeps every WeakRef target alive (KeepDuringJob), so the bridge can only release managed handles of collected
    /// proxies between jobs. This synchronizer yields a null time slice every <c>backtest-step-slices</c> slices, which makes
    /// <see cref="QuantConnect.Lean.Engine.AlgorithmManager"/> park on <c>WaitForDataAsync</c> (see <see cref="BacktestRuntime"/>)
    /// until the host's next step; the data stream itself is untouched.
    /// </summary>
    public class NodeBacktestSynchronizer : Synchronizer
    {
        /// <summary>Default number of time slices handed to the algorithm per step</summary>
        public const int DefaultStepSlices = 2000;

        private readonly int _stepSlices;

        public NodeBacktestSynchronizer()
        {
            _stepSlices = Config.GetInt("backtest-step-slices", DefaultStepSlices);
            if (_stepSlices < 1) _stepSlices = int.MaxValue;
        }

        /// <summary>Time slices emitted so far (across steps)</summary>
        public long Slices { get; private set; }

        public override IEnumerable<TimeSlice> StreamData(CancellationToken cancellationToken)
        {
            var inStep = 0;
            foreach (var timeSlice in base.StreamData(cancellationToken))
            {
                yield return timeSlice;
                Slices++;
                if (++inStep >= _stepSlices)
                {
                    inStep = 0;
                    // a null slice parks the algorithm manager until the next BacktestStep (AlgorithmManager.WaitForDataAsync)
                    yield return null;
                }
            }
        }
    }
}
