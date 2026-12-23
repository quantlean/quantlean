using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;
using NodaTime;
using QuantConnect.Configuration;
using QuantConnect.Data;
using QuantConnect.Data.Market;
using QuantConnect.Interfaces;
using QuantConnect.Logging;
using QuantConnect.Node.Bridge;
using QuantConnect.Packets;
using QuantConnect.Util;

namespace QuantConnect.Node.Live
{
    /// <summary>
    /// Data queue handler fed by the JavaScript host: subscriptions are announced to the host (<c>dataSubscribe</c>/<c>dataUnsubscribe</c>),
    /// the host pushes ticks and bars (<see cref="PushTradeBars"/>, <see cref="PushQuoteBars"/>, <see cref="PushTicks"/>) which go through
    /// the <see cref="IDataAggregator"/> into the subscriptions, exactly like a LEAN brokerage's data queue handler.
    /// </summary>
    public class NodeDataQueueHandler : IDataQueueHandler, IDataQueueUniverseProvider
    {
        private sealed class Entry
        {
            public Symbol Symbol;
            public DateTimeZone ExchangeTimeZone;
            public int Count;
        }

        private readonly IDataAggregator _aggregator;
        private readonly Dictionary<string, Entry> _entries = new();
        private readonly HashSet<string> _unknownLogged = new();

        /// <summary>The handler of the current live run (created by <see cref="NodeLiveDataFeed"/>)</summary>
        public static NodeDataQueueHandler Current { get; private set; }

        public NodeDataQueueHandler()
        {
            _aggregator = Composer.Instance.GetExportedValueByTypeName<IDataAggregator>(
                Config.Get("data-aggregator", typeof(NodeAggregationManager).FullName));
            Current = this;
        }

        /// <summary>Raised when data was pushed: the live synchronizer runs a pass on the next step</summary>
        public static event EventHandler DataPushed;

        public bool IsConnected => true;

        public IEnumerator<BaseData> Subscribe(SubscriptionDataConfig dataConfig, EventHandler newDataAvailableHandler)
        {
            if (!CanSubscribe(dataConfig.Symbol))
            {
                return null;
            }
            var enumerator = _aggregator.Add(dataConfig, newDataAvailableHandler);
            var key = dataConfig.Symbol.ID.ToString();
            if (!_entries.TryGetValue(key, out var entry))
            {
                _entries[key] = entry = new Entry { Symbol = dataConfig.Symbol, ExchangeTimeZone = dataConfig.ExchangeTimeZone };
            }
            entry.Count++;
            Host.DataSubscribe(Describe(dataConfig));
            return enumerator;
        }

        public void Unsubscribe(SubscriptionDataConfig dataConfig)
        {
            _aggregator.Remove(dataConfig);
            var key = dataConfig.Symbol.ID.ToString();
            if (_entries.TryGetValue(key, out var entry) && --entry.Count <= 0)
            {
                _entries.Remove(key);
            }
            Host.DataUnsubscribe(Describe(dataConfig));
        }

        public void SetJob(LiveNodePacket job) { }

        public void Dispose()
        {
            if (ReferenceEquals(Current, this)) Current = null;
        }

        public IEnumerable<Symbol> LookupSymbols(Symbol symbol, bool includeExpired, string securityCurrency = null)
        {
            // phase 8: symbol lookup through the JS brokerage
            return Enumerable.Empty<Symbol>();
        }

        public bool CanPerformSelection() => false;

        /// <summary>
        /// Trade bars pushed by the host: 7 values per bar (time, period ms, open, high, low, close, volume).
        /// Times are unix milliseconds: UTC, or the exchange wall clock encoded as if it were UTC when <paramref name="exchangeTime"/> is set.
        /// </summary>
        public int PushTradeBars(string symbolId, double[] values, bool exchangeTime)
        {
            if (!TryGetEntry(symbolId, out var entry)) return 0;
            var count = 0;
            for (var i = 0; i + 7 <= values.Length; i += 7)
            {
                var time = LocalTime(values[i], entry, exchangeTime);
                var bar = new TradeBar(time, entry.Symbol, (decimal)values[i + 2], (decimal)values[i + 3], (decimal)values[i + 4], (decimal)values[i + 5],
                    (decimal)values[i + 6], TimeSpan.FromMilliseconds(values[i + 1]));
                _aggregator.Update(bar);
                count++;
            }
            if (count > 0) DataPushed?.Invoke(this, EventArgs.Empty);
            return count;
        }

        /// <summary>
        /// Quote bars pushed by the host: 12 values per bar (time, period ms, bid open/high/low/close, last bid size, ask open/high/low/close, last ask size).
        /// A side with a zero close is left empty (like LEAN's quote files).
        /// </summary>
        public int PushQuoteBars(string symbolId, double[] values, bool exchangeTime)
        {
            if (!TryGetEntry(symbolId, out var entry)) return 0;
            var count = 0;
            for (var i = 0; i + 12 <= values.Length; i += 12)
            {
                var time = LocalTime(values[i], entry, exchangeTime);
                var bid = values[i + 5] == 0 ? null : new Bar((decimal)values[i + 2], (decimal)values[i + 3], (decimal)values[i + 4], (decimal)values[i + 5]);
                var ask = values[i + 10] == 0 ? null : new Bar((decimal)values[i + 7], (decimal)values[i + 8], (decimal)values[i + 9], (decimal)values[i + 10]);
                var bar = new QuoteBar(time, entry.Symbol, bid, (decimal)values[i + 6], ask, (decimal)values[i + 11], TimeSpan.FromMilliseconds(values[i + 1]));
                _aggregator.Update(bar);
                count++;
            }
            if (count > 0) DataPushed?.Invoke(this, EventArgs.Empty);
            return count;
        }

        /// <summary>
        /// Ticks pushed by the host: 8 values per tick (time, tick type 0 trade/1 quote/2 open interest, price (last/open interest), quantity,
        /// bid price, bid size, ask price, ask size)
        /// </summary>
        public int PushTicks(string symbolId, double[] values, bool exchangeTime)
        {
            if (!TryGetEntry(symbolId, out var entry)) return 0;
            var count = 0;
            for (var i = 0; i + 8 <= values.Length; i += 8)
            {
                var time = LocalTime(values[i], entry, exchangeTime);
                Tick tick;
                switch ((int)values[i + 1])
                {
                    case 1:
                        tick = new Tick(time, entry.Symbol, (decimal)values[i + 5], (decimal)values[i + 4], (decimal)values[i + 7], (decimal)values[i + 6]);
                        break;
                    case 2:
                        tick = new Tick(time, entry.Symbol, (decimal)values[i + 2]);
                        break;
                    default:
                        tick = new Tick(time, entry.Symbol, string.Empty, string.Empty, (decimal)values[i + 3], (decimal)values[i + 2]);
                        break;
                }
                _aggregator.Update(tick);
                count++;
            }
            if (count > 0) DataPushed?.Invoke(this, EventArgs.Empty);
            return count;
        }

        /// <summary>JSON description of the subscriptions the host is asked to feed</summary>
        public string Subscriptions()
        {
            return new JArray(_entries.Values.Select(e => new JObject
            {
                ["id"] = e.Symbol.ID.ToString(),
                ["value"] = e.Symbol.Value,
                ["market"] = e.Symbol.ID.Market,
                ["securityType"] = e.Symbol.SecurityType.ToString(),
                ["exchangeTimeZone"] = e.ExchangeTimeZone.Id,
            })).ToString(Newtonsoft.Json.Formatting.None);
        }

        private bool TryGetEntry(string symbolId, out Entry entry)
        {
            if (_entries.TryGetValue(symbolId, out entry)) return true;
            if (_unknownLogged.Add(symbolId))
            {
                Log.Trace($"NodeDataQueueHandler.Push(): ignoring data for '{symbolId}', not subscribed");
            }
            return false;
        }

        private static DateTime LocalTime(double unixMs, Entry entry, bool exchangeTime)
        {
            var utc = LiveClock.FromUnixMilliseconds(unixMs);
            return exchangeTime ? DateTime.SpecifyKind(utc, DateTimeKind.Unspecified) : utc.ConvertFromUtc(entry.ExchangeTimeZone);
        }

        private static bool CanSubscribe(Symbol symbol)
        {
            if (symbol.Value.Contains("UNIVERSE", StringComparison.OrdinalIgnoreCase) || symbol.IsCanonical())
            {
                return false;
            }
            return true;
        }

        private static string Describe(SubscriptionDataConfig config)
        {
            return new JObject
            {
                ["id"] = config.Symbol.ID.ToString(),
                ["value"] = config.Symbol.Value,
                ["market"] = config.Symbol.ID.Market,
                ["securityType"] = config.SecurityType.ToString(),
                ["resolution"] = config.Resolution.ToString(),
                ["tickType"] = config.TickType.ToString(),
                ["dataType"] = config.Type.Name,
                ["exchangeTimeZone"] = config.ExchangeTimeZone.Id,
                ["dataTimeZone"] = config.DataTimeZone.Id,
                ["extendedMarketHours"] = config.ExtendedMarketHours,
            }.ToString(Newtonsoft.Json.Formatting.None);
        }
    }
}
