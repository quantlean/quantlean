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
            // a ticker rename resubscribes with the mapped config (LiveSubscriptionEnumerator): the data pushed from then on
            // carries the new ticker, as a brokerage feed's would
            entry.Symbol = dataConfig.Symbol;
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
            return JsBrokerage.Current?.LookupSymbols(symbol, includeExpired, securityCurrency) ?? Enumerable.Empty<Symbol>();
        }

        public bool CanPerformSelection() => JsBrokerage.Current?.CanLookupSymbols == true;

        /// <summary>Trade bars pushed by the host: 7 values per bar (see <see cref="DataCodec.TradeBars"/>)</summary>
        public int PushTradeBars(string symbolId, double[] values, bool exchangeTime) => Push("tradeBars", symbolId, values, exchangeTime);

        /// <summary>Quote bars pushed by the host: 12 values per bar (see <see cref="DataCodec.QuoteBars"/>)</summary>
        public int PushQuoteBars(string symbolId, double[] values, bool exchangeTime) => Push("quoteBars", symbolId, values, exchangeTime);

        /// <summary>Ticks pushed by the host: 8 values per tick (see <see cref="DataCodec.Ticks"/>)</summary>
        public int PushTicks(string symbolId, double[] values, bool exchangeTime) => Push("ticks", symbolId, values, exchangeTime);

        private int Push(string kind, string symbolId, double[] values, bool exchangeTime)
        {
            if (!TryGetEntry(symbolId, out var entry)) return 0;
            var count = 0;
            foreach (var data in DataCodec.Decode(kind, entry.Symbol, entry.ExchangeTimeZone, values, exchangeTime, "NodeDataQueueHandler.Push()"))
            {
                _aggregator.Update(data);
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
                // what tells two streams of one symbol and shape apart (round 105): LEAN subscribes an internal feed next to a
                // user's for the underlying of an option, and a provider removing "the minute trade stream of SPY" must remove one
                ["isInternalFeed"] = config.IsInternalFeed,
                ["fillForward"] = config.FillDataForward,
                // where LEAN would keep this stream in a data folder: the relative zip path and the entry name, with the
                // calendar day as "{date}" (yyyyMMdd); and the factor the csv prices are scaled by (10000 for equities and
                // equity options, 1 otherwise). A replay provider reads the data folder with them, whatever the asset class.
                ["dataPath"] = DataTemplate(LeanData.GenerateRelativeZipFilePath(config.Symbol, SentinelDate, config.Resolution, config.TickType)),
                ["dataEntry"] = DataTemplate(LeanData.GenerateZipEntryName(config.Symbol, SentinelDate, config.Resolution, config.TickType)),
                ["priceScale"] = config.SecurityType == SecurityType.Equity || LeanData.OptionUseScaleFactor(config.Symbol) ? 10000 : 1,
            }.ToString(Newtonsoft.Json.Formatting.None);
        }

        private static readonly DateTime SentinelDate = new DateTime(1900, 1, 1);

        private static string DataTemplate(string path)
        {
            return path.Replace("\\", "/").Replace("19000101", "{date}");
        }
    }
}
