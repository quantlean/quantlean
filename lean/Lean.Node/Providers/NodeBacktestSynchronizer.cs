using System;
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
    /// until the host's next step; the data stream itself is untouched. A step also ends when the algorithm created
    /// <c>backtest-step-handles</c> managed handles since the last one: a coarse universe selection hands the strategy
    /// thousands of Fundamental objects per daily slice, which 2000 slices would pile up to millions of proxies before the
    /// first sweep.
    /// </summary>
    public class NodeBacktestSynchronizer : Synchronizer
    {
        /// <summary>Default number of time slices handed to the algorithm per step</summary>
        public const int DefaultStepSlices = 2000;

        /// <summary>Default number of managed handles created within a step before the step ends early</summary>
        public const int DefaultStepHandles = 25000;

        private readonly int _stepSlices;
        private readonly int _stepHandles;

        public NodeBacktestSynchronizer()
        {
            _stepSlices = Config.GetInt("backtest-step-slices", DefaultStepSlices);
            if (_stepSlices < 1) _stepSlices = int.MaxValue;
            _stepHandles = Config.GetInt("backtest-step-handles", DefaultStepHandles);
            if (_stepHandles < 1) _stepHandles = int.MaxValue;
        }

        /// <summary>Time slices emitted so far (across steps)</summary>
        public long Slices { get; private set; }

        public override IEnumerable<TimeSlice> StreamData(CancellationToken cancellationToken)
        {
            var inStep = 0;
            var handlesAtStepStart = Bridge.ObjectRegistry.Count;
            var day = DateTime.MinValue;
            foreach (var timeSlice in base.StreamData(cancellationToken))
            {
                // a step also ends at the first slice of a new day: the host's event loop turns at least daily, so a timer or a
                // promise a strategy left behind runs at a known moment (the next day) and progress is reported per day
                var newDay = timeSlice != null && timeSlice.Time.Date != day && day != DateTime.MinValue;
                if (timeSlice != null) day = timeSlice.Time.Date;
                if (newDay && inStep > 0)
                {
                    inStep = 0;
                    yield return null;
                    handlesAtStepStart = Bridge.ObjectRegistry.Count;
                }
                yield return timeSlice;
                Slices++;
                if (++inStep >= _stepSlices || Bridge.ObjectRegistry.Count - handlesAtStepStart >= _stepHandles)
                {
                    inStep = 0;
                    // a null slice parks the algorithm manager until the next BacktestStep (AlgorithmManager.WaitForDataAsync)
                    yield return null;
                    handlesAtStepStart = Bridge.ObjectRegistry.Count;
                }
            }
        }
    }
}
