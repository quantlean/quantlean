/*
 * The probe of the differential fuzz (tests/fuzz): one algorithm, parameterized through the job parameters, runs natively
 * (an unpatched LEAN), in the wasm engine and as its TypeScript port (FuzzProbeAlgorithm.ts) on the same generated data;
 * the three must agree on every statistic. It touches the paths whose results depend on the data and the clock: warm-up
 * and history, indicators, consolidation, scheduled events (whose UTC hour moves with daylight saving time), splits,
 * dividends and the other auxiliary events, SetHoldings/Liquidate across several symbols. `internal`: the class is
 * compiled into Lean.Node for the wasm engine and must not appear in the API manifest.
 */
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using QuantConnect.Data;
using QuantConnect.Data.Market;
using QuantConnect.Indicators;
using QuantConnect.Securities;

namespace QuantConnect.Algorithm.CSharp
{
    internal class FuzzProbeAlgorithm : QCAlgorithm
    {
        private readonly List<Symbol> _symbols = new();
        private readonly Dictionary<Symbol, SimpleMovingAverage> _fast = new();
        private readonly Dictionary<Symbol, SimpleMovingAverage> _slow = new();
        private readonly SortedSet<int> _scheduledUtcHours = new();
        private int _bars, _consolidated, _splits, _dividends, _symbolChanges, _delistings, _scheduled, _historyBars, _warmupBars;
        private Resolution _resolution;

        public override void Initialize()
        {
            var culture = CultureInfo.InvariantCulture;
            SetStartDate(DateTime.ParseExact(GetParameter("fuzz-start"), "yyyyMMdd", culture));
            SetEndDate(DateTime.ParseExact(GetParameter("fuzz-end"), "yyyyMMdd", culture));
            SetCash(100000);
            _resolution = (Resolution)Enum.Parse(typeof(Resolution), GetParameter("fuzz-resolution"));
            var securityType = (SecurityType)Enum.Parse(typeof(SecurityType), GetParameter("fuzz-security-type"));
            var market = GetParameter("fuzz-market");
            foreach (var ticker in GetParameter("fuzz-tickers").Split(','))
            {
                Security security = securityType switch
                {
                    SecurityType.Equity => AddEquity(ticker, _resolution, market),
                    SecurityType.Forex => AddForex(ticker, _resolution, market),
                    SecurityType.Crypto => AddCrypto(ticker, _resolution, market),
                    _ => throw new ArgumentException($"unsupported security type {securityType}")
                };
                var symbol = security.Symbol;
                _symbols.Add(symbol);
                _fast[symbol] = SMA(symbol, 5, _resolution);
                _slow[symbol] = SMA(symbol, 20, _resolution);
                // a consolidator one step coarser than the subscription; the handler type follows the subscription's data
                if (_resolution == Resolution.Daily)
                {
                    if (securityType == SecurityType.Equity) Consolidate(symbol, QuantConnect.Data.Consolidators.Calendar.Weekly, (TradeBar bar) => _consolidated++);
                    else Consolidate(symbol, QuantConnect.Data.Consolidators.Calendar.Weekly, (QuoteBar bar) => _consolidated++);
                }
                else
                {
                    var period = _resolution == Resolution.Minute ? TimeSpan.FromHours(1) : TimeSpan.FromDays(1);
                    if (securityType == SecurityType.Equity) Consolidate(symbol, period, (TradeBar bar) => _consolidated++);
                    else Consolidate(symbol, period, (QuoteBar bar) => _consolidated++);
                }
            }
            SetWarmUp(20, _resolution);
            // the default benchmark is SPY, which the generated data folder does not have
            SetBenchmark(_symbols[0]);
            // 30 minutes after the open of the first symbol's exchange: its UTC hour changes with daylight saving time;
            // a crypto market is always open, so there the rule is a wall clock time of the exchange
            var timeRule = securityType == SecurityType.Crypto ? TimeRules.At(9, 30) : TimeRules.AfterMarketOpen(_symbols[0], 30);
            Schedule.On(DateRules.EveryDay(_symbols[0]), timeRule, () =>
            {
                _scheduled++;
                _scheduledUtcHours.Add(UtcTime.Hour);
            });
            _historyBars = History(_symbols, 10, _resolution).Sum(slice => slice.Bars.Count + slice.QuoteBars.Count);
        }

        public override void OnData(Slice slice)
        {
            var bars = slice.Bars.Count + slice.QuoteBars.Count;
            if (IsWarmingUp) { _warmupBars += bars; return; }
            _bars += bars;
            _splits += slice.Splits.Count;
            _dividends += slice.Dividends.Count;
            _symbolChanges += slice.SymbolChangedEvents.Count;
            _delistings += slice.Delistings.Count;
            foreach (var symbol in _symbols)
            {
                if (!_slow[symbol].IsReady || !slice.ContainsKey(symbol) || !Securities[symbol].HasData) continue;
                var invested = Portfolio[symbol].Invested;
                if (_fast[symbol] > _slow[symbol] && !invested) SetHoldings(symbol, 0.9m / _symbols.Count);
                else if (_fast[symbol] < _slow[symbol] && invested) Liquidate(symbol);
            }
        }

        public override void OnEndOfAlgorithm()
        {
            SetRuntimeStatistic("fuzz-bars", _bars.ToString(CultureInfo.InvariantCulture));
            SetRuntimeStatistic("fuzz-warmup-bars", _warmupBars.ToString(CultureInfo.InvariantCulture));
            SetRuntimeStatistic("fuzz-consolidated", _consolidated.ToString(CultureInfo.InvariantCulture));
            SetRuntimeStatistic("fuzz-splits", _splits.ToString(CultureInfo.InvariantCulture));
            SetRuntimeStatistic("fuzz-dividends", _dividends.ToString(CultureInfo.InvariantCulture));
            SetRuntimeStatistic("fuzz-symbol-changes", _symbolChanges.ToString(CultureInfo.InvariantCulture));
            SetRuntimeStatistic("fuzz-delistings", _delistings.ToString(CultureInfo.InvariantCulture));
            SetRuntimeStatistic("fuzz-scheduled", _scheduled.ToString(CultureInfo.InvariantCulture));
            SetRuntimeStatistic("fuzz-scheduled-utc-hours", string.Join("/", _scheduledUtcHours));
            SetRuntimeStatistic("fuzz-history-bars", _historyBars.ToString(CultureInfo.InvariantCulture));
            SetRuntimeStatistic("fuzz-orders", Transactions.OrdersCount.ToString(CultureInfo.InvariantCulture));
        }
    }
}
