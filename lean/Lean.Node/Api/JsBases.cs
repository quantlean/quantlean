using System;
using QuantConnect.Data;
using QuantConnect.Indicators;

namespace QuantConnect.Node
{
    /// <summary>
    /// Base class for custom data types written in JavaScript (the counterpart of PythonData):
    /// `class MyData extends JsData { getSource(config, date, isLive) {...} reader(config, line, date, isLive) {...} }`.
    /// Unknown properties set from JS are kept in the DynamicData storage, so they survive Clone() and fill forward.
    /// </summary>
    public class JsData : DynamicData
    {
        private DateTime _endTime;

        /// <summary>
        /// Like PythonData: Time and EndTime may differ when the reader sets both (BaseData.EndTime is an alias of Time,
        /// so `coin.endTime = coin.time + 1 day` would otherwise move Time and drop the last bar of the backtest)
        /// </summary>
        public override DateTime EndTime
        {
            get => _endTime == default ? Time : _endTime;
            set => _endTime = value;
        }

        public override SubscriptionDataSource GetSource(SubscriptionDataConfig config, DateTime date, bool isLiveMode)
        {
            throw new NotImplementedException($"{GetType().Name}: implement getSource(config, date, isLive) in the JS class");
        }

        public override BaseData Reader(SubscriptionDataConfig config, string line, DateTime date, bool isLiveMode)
        {
            throw new NotImplementedException($"{GetType().Name}: implement reader(config, line, date, isLive) in the JS class");
        }
    }

    /// <summary>
    /// Base class for custom indicators written in JavaScript (the counterpart of PythonIndicator):
    /// `class MyIndicator extends JsIndicator { constructor(name, period) { super(name); this.warmUpPeriod = period; }
    /// update(input) { ...; this.value = ...; return ready; } }`. Alternatively override computeNextValue(input) and isReady.
    /// </summary>
    public class JsIndicator : IndicatorBase<IBaseData>, IIndicatorWarmUpPeriodProvider
    {
        private bool _isReady;

        public JsIndicator() : base("JsIndicator") { }
        public JsIndicator(string name) : base(name) { }

        /// <summary>Ready when the JS update() returned true (or the JS class overrides isReady)</summary>
        public override bool IsReady => _isReady;

        /// <summary>Warm up period, set from the JS constructor (this.warmUpPeriod = period)</summary>
        public virtual int WarmUpPeriod { get; set; }

        /// <summary>Sealed: the bookkeeping of IndicatorBase (Samples, Current, Updated) must run; JS implements update() as the compute hook</summary>
        public sealed override bool Update(IBaseData input) => base.Update(input);

        public override void Reset()
        {
            _isReady = false;
            base.Reset();
        }

        protected override decimal ComputeNextValue(IBaseData input)
        {
            var binding = Bridge.JsSubclass.BindingOf(this);
            if (binding != null && binding.Has("update"))
            {
                // PythonIndicator protocol: update(input) returns the ready flag (or the class exposes isReady) and sets this.value
                var ready = Bridge.JsSubclass.Invoke<bool?>(this, "update", new object[] { input });
                _isReady = ready ?? Bridge.JsSubclass.GetProperty<bool>(this, "isReady");
                return Bridge.JsSubclass.GetProperty<decimal>(this, "value");
            }
            throw new NotImplementedException($"{GetType().Name}: implement update(input) or computeNextValue(input) in the JS class");
        }
    }
}
