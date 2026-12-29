using System;
using QuantConnect.Data;
using QuantConnect.Data.Consolidators;
using QuantConnect.Data.Market;

namespace QuantConnect.Node.Live
{
    /// <summary>
    /// Bar consolidator accepting both ticks and bars: a JS data provider may push raw ticks (aggregated like every LEAN
    /// brokerage does) or finished bars of the subscription's resolution or finer (aggregated by the bar consolidator).
    /// </summary>
    public sealed class MixedInputBarConsolidator : IDataConsolidator
    {
        private readonly IDataConsolidator _fromTicks;
        private readonly IDataConsolidator _fromBars;
        private readonly TimeSpan? _period;
        private IBaseData _consolidated;

        /// <param name="period">the bar period of the stream; a pushed bar spanning more than it (a daily bar reaching the
        /// internal minute stream of the same symbol) is dropped instead of raising the consolidator's exception</param>
        public MixedInputBarConsolidator(IDataConsolidator fromTicks, IDataConsolidator fromBars, TimeSpan? period = null)
        {
            _fromTicks = fromTicks;
            _fromBars = fromBars;
            _period = period;
            _fromTicks.DataConsolidated += Forward;
            _fromBars.DataConsolidated += Forward;
        }

        public IBaseData Consolidated => _consolidated;

        public IBaseData WorkingData => _fromBars.WorkingData ?? _fromTicks.WorkingData;

        public Type InputType => typeof(BaseData);

        public Type OutputType => _fromBars.OutputType;

        public event DataConsolidatedHandler DataConsolidated;

        public void Update(IBaseData data)
        {
            if (data is Tick)
            {
                _fromTicks.Update(data);
            }
            else if (data != null && _fromBars.InputType.IsInstanceOfType(data))
            {
                if (_period.HasValue && data.EndTime - data.Time > _period.Value)
                {
                    // a coarser bar than the stream cannot be folded into it: a feed that delivers daily bars serves the daily
                    // subscription alone, the finer streams of the symbol stay silent
                    return;
                }
                _fromBars.Update(data);
            }
        }

        public void Scan(DateTime currentLocalTime)
        {
            _fromTicks.Scan(currentLocalTime);
            _fromBars.Scan(currentLocalTime);
        }

        public void Reset()
        {
            _fromTicks.Reset();
            _fromBars.Reset();
            _consolidated = null;
        }

        public void Dispose()
        {
            _fromTicks.DataConsolidated -= Forward;
            _fromBars.DataConsolidated -= Forward;
            _fromTicks.Dispose();
            _fromBars.Dispose();
        }

        private void Forward(object sender, IBaseData consolidated)
        {
            _consolidated = consolidated;
            DataConsolidated?.Invoke(this, consolidated);
        }
    }
}
