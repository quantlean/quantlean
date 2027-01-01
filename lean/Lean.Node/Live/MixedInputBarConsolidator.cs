using System;
using QuantConnect.Data;
using QuantConnect.Data.Consolidators;
using QuantConnect.Data.Market;
using QuantConnect.Securities;
using QuantConnect.Util;

namespace QuantConnect.Node.Live
{
    /// <summary>
    /// Bar consolidator accepting both ticks and bars: a JS data provider may push raw ticks (aggregated like every LEAN
    /// brokerage does), finished bars finer than the subscription's resolution (aggregated by the bar consolidator), or the
    /// finished bar of a daily stream itself, handed on the way LEAN's reader hands on a daily file's row (round 110).
    /// </summary>
    public sealed class MixedInputBarConsolidator : IDataConsolidator
    {
        private readonly IDataConsolidator _fromTicks;
        private readonly IDataConsolidator _fromBars;
        private readonly TimeSpan _period;
        private readonly bool _dailyStrictEndTimeEnabled;
        private SecurityExchangeHours _exchangeHours;
        private IBaseData _consolidated;

        /// <param name="period">the bar period of the stream; a pushed bar spanning more than it (a daily bar reaching the
        /// internal minute stream of the same symbol) is dropped instead of raising the consolidator's exception</param>
        /// <param name="dailyStrictEndTimeEnabled">for a daily stream, the algorithm's DailyPreciseEndTime setting: a pushed
        /// bar spanning the whole day is handed on with the session's start and end, as the backtest reads the daily file</param>
        public MixedInputBarConsolidator(IDataConsolidator fromTicks, IDataConsolidator fromBars, TimeSpan period, bool dailyStrictEndTimeEnabled = false)
        {
            _fromTicks = fromTicks;
            _fromBars = fromBars;
            _period = period;
            _dailyStrictEndTimeEnabled = dailyStrictEndTimeEnabled;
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
                return;
            }
            if (data == null || !_fromBars.InputType.IsInstanceOfType(data))
            {
                return;
            }
            var span = data.EndTime - data.Time;
            if (span > _period)
            {
                // a coarser bar than the stream cannot be folded into it: a feed that delivers daily bars serves the daily
                // subscription alone, the finer streams of the symbol stay silent
                return;
            }
            if (_period == Time.OneDay && TryWholeDay((BaseData)data, span, out var daily))
            {
                // the day's own bar: LEAN's consolidators fold finer data only. A time span consolidator refuses a bar of its
                // own period; the session calendar one (daily strict end times) opens the working bar at the data's time with
                // the session's length, 00:00 to 06:30 for a midnight-to-midnight bar, which the market hours filter of the
                // subscription then drops, and what reached the algorithm was the fill forward enumerator's copy, ten
                // minutes after the close, flagged fill forward and with a volume of zero
                if (_fromBars.WorkingData != null)
                {
                    _fromBars.Reset();
                }
                if (daily != null)
                {
                    Forward(this, daily);
                }
                return;
            }
            _fromBars.Update(data);
        }

        /// <summary>
        /// Whether a pushed bar of the daily stream covers its whole day. <paramref name="bar"/> is the bar to hand on: with
        /// the session's start and end when LEAN's strict end time rule applies to the symbol (the reader does the same to a
        /// daily file's rows), null for the bar of a day the exchange is closed (a weekend, a holiday), which is dropped as the
        /// consolidator's market hours gate drops it.
        /// </summary>
        private bool TryWholeDay(BaseData data, TimeSpan span, out BaseData bar)
        {
            bar = null;
            _exchangeHours ??= MarketHoursDatabase.FromDataFolder().GetExchangeHours(data.Symbol.ID.Market, data.Symbol, data.Symbol.SecurityType);
            if (!LeanData.UseStrictEndTime(_dailyStrictEndTimeEnabled, data.Symbol, _period, _exchangeHours))
            {
                // midnight-to-midnight days (forex, crypto, a market always open, the setting off): the stream's bar is a day long
                if (span < _period)
                {
                    return false;
                }
                bar = _exchangeHours.IsOpen(data.Time, data.EndTime, extendedMarketHours: false) ? data : null;
                return true;
            }
            var calendar = LeanData.GetDailyCalendar(data.EndTime, _exchangeHours, extendedMarketHours: false);
            if (span < calendar.Period)
            {
                // finer than the session (a minute, an hour): folded by the consolidator
                return false;
            }
            var clone = data.Clone();
            if (LeanData.SetStrictEndTimes(clone, _exchangeHours))
            {
                bar = clone;
            }
            return true;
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
