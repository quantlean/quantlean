using System;
using QuantConnect.Data;
using QuantConnect.Data.Consolidators;
using QuantConnect.Data.Market;
using QuantConnect.Lean.Engine.DataFeeds;

namespace QuantConnect.Node.Live
{
    /// <summary>
    /// <see cref="AggregationManager"/> on the <see cref="LiveClock"/> whose trade/quote bar subscriptions accept pushed
    /// ticks and pushed bars (<see cref="MixedInputBarConsolidator"/>)
    /// </summary>
    public class NodeAggregationManager : AggregationManager, IDataAggregator
    {
        private bool _dailyStrictEndTimeEnabled;

        public NodeAggregationManager()
        {
            TimeProvider = LiveClock.Instance;
        }

        /// <summary>Re-implements <see cref="IDataAggregator.Initialize"/> (the base method is not virtual) to capture the daily strict end time setting</summary>
        public new void Initialize(DataAggregatorInitializeParameters parameters)
        {
            _dailyStrictEndTimeEnabled = parameters.AlgorithmSettings.DailyPreciseEndTime;
            base.Initialize(parameters);
        }

        protected override IDataConsolidator GetConsolidator(SubscriptionDataConfig config)
        {
            if (config.Resolution != Resolution.Tick && (config.Type == typeof(TradeBar) || config.Type == typeof(QuoteBar)))
            {
                var period = config.Resolution.ToTimeSpan();
                if (config.Resolution == Resolution.Daily)
                {
                    return new MixedInputBarConsolidator(
                        new MarketHourAwareConsolidator(_dailyStrictEndTimeEnabled, config.Resolution, typeof(Tick), config.TickType, extendedMarketHours: false),
                        new MarketHourAwareConsolidator(_dailyStrictEndTimeEnabled, config.Resolution, config.Type, config.TickType, extendedMarketHours: false),
                        period, _dailyStrictEndTimeEnabled);
                }
                return config.Type == typeof(QuoteBar)
                    ? new MixedInputBarConsolidator(new TickQuoteBarConsolidator(period), new QuoteBarConsolidator(period), period)
                    : new MixedInputBarConsolidator(new TickConsolidator(period), new TradeBarConsolidator(period), period);
            }
            return base.GetConsolidator(config);
        }
    }
}
