using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;
using NodaTime;
using QuantConnect.Configuration;
using QuantConnect.Data;
using QuantConnect.Data.Auxiliary;
using QuantConnect.Data.Market;
using QuantConnect.Interfaces;
using QuantConnect.Logging;
using QuantConnect.Node.Live;
using QuantConnect.Securities;
using QuantConnect.Securities.Option;
using QuantConnect.Securities.Volatility;
using QuantConnect.ToolBox.CoarseUniverseGenerator;
using QuantConnect.ToolBox.RandomDataGenerator;
using QuantConnect.Util;

namespace QuantConnect.Node.Tooling
{
    /// <summary>
    /// Data tooling of the CLI run inside the wasm engine: LEAN's RandomDataGenerator (`quantlean data generate`) and
    /// LeanDataWriter for bars/ticks a JavaScript data provider downloaded (`quantlean data download`).
    /// </summary>
    public static class DataTools
    {
        private static readonly IRiskFreeInterestRateModel InterestRateProvider = new InterestRateProvider();
        private static bool _providersReady;

        /// <summary>
        /// Outside the engine nobody initializes the map/factor file providers (Engine.Run does it for a backtest): Symbol.Create of
        /// an equity maps the ticker through them, so they get the data provider here.
        /// </summary>
        private static void EnsureProviders()
        {
            if (_providersReady) return;
            var dataProvider = Composer.Instance.GetExportedValueByTypeName<IDataProvider>(Config.Get("data-provider", "DefaultDataProvider"));
            var mapFileProvider = Composer.Instance.GetExportedValueByTypeName<IMapFileProvider>(Config.Get("map-file-provider", "LocalDiskMapFileProvider"));
            mapFileProvider.Initialize(dataProvider);
            var factorFileProvider = Composer.Instance.GetExportedValueByTypeName<IFactorFileProvider>(Config.Get("factor-file-provider", "LocalDiskFactorFileProvider"));
            factorFileProvider.Initialize(mapFileProvider, dataProvider);
            _providersReady = true;
        }

        /// <summary>
        /// RandomDataGeneratorProgram without the console: settings are the lean-cli `data generate` options as strings
        /// (start, end, symbolCount, market, securityType, resolution, dataDensity, includeCoarse, quoteTradeRatio,
        /// randomSeed, ipoPercentage, renamePercentage, splitsPercentage, dividendsPercentage, dividendEveryQuarterPercentage,
        /// optionPriceEngine, volatilityModelResolution, chainSymbolCount, tickers[]). Writes into Globals.DataFolder.
        /// </summary>
        public static string GenerateRandomData(string json)
        {
            EnsureProviders();
            var o = JObject.Parse(json);
            string S(string key, string fallback = null) => o.Value<string>(key) ?? fallback;
            var tickers = o["tickers"]?.ToObject<List<string>>() ?? new List<string>();
            var settings = RandomDataGeneratorSettings.FromCommandLineArguments(
                S("start"), S("end"), S("symbolCount", tickers.Count > 0 ? tickers.Count.ToStringInvariant() : null), S("market", string.Empty),
                S("securityType", "Equity"), S("resolution", "Minute"), S("dataDensity", "Dense"), S("includeCoarse"), S("quoteTradeRatio", "1"),
                S("randomSeed"), S("ipoPercentage", "5.0"), S("renamePercentage", "30.0"), S("splitsPercentage", "15.0"), S("dividendsPercentage", "60.0"),
                S("dividendEveryQuarterPercentage", "30.0"), S("optionPriceEngine", "BaroneAdesiWhaleyApproximationEngine"), S("volatilityModelResolution", "Daily"),
                S("chainSymbolCount", "10"), tickers);
            if (settings.Start.Year < 1998)
            {
                throw new ArgumentException("--start must be at least 19980101");
            }

            var securityManager = new SecurityManager(new TimeKeeper(settings.Start, new[] { TimeZones.Utc }));
            var securityService = new SecurityService(
                new CashBook(),
                MarketHoursDatabase.FromDataFolder(),
                SymbolPropertiesDatabase.FromDataFolder(),
                new SecurityInitializerProvider(new FuncSecurityInitializer(security =>
                {
                    security.SetMarketPrice(new Tick(settings.Start, security.Symbol, 100, 100));
                    security.SetMarketPrice(new OpenInterest(settings.Start, security.Symbol, 10000));
                    security.VolatilityModel = new StandardDeviationOfReturnsVolatilityModel(settings.VolatilityModelResolution);
                    if (security is Option option)
                    {
                        option.PriceModel = OptionPriceModels.QuantLib.Create(settings.OptionPriceEngineName, InterestRateProvider.GetRiskFreeRate(settings.Start, settings.End));
                    }
                })),
                RegisteredSecurityDataTypesProvider.Null,
                new SecurityCacheProvider(new SecurityPortfolioManager(securityManager, new SecurityTransactionManager(null, securityManager), new AlgorithmSettings())),
                new MapFilePrimaryExchangeProvider(Composer.Instance.GetExportedValueByTypeName<IMapFileProvider>(Config.Get("map-file-provider", "LocalDiskMapFileProvider"))));
            securityManager.SetSecurityService(securityService);

            var generator = new RandomDataGenerator();
            generator.Init(settings, securityManager);
            generator.Run();

            var coarse = false;
            if (settings.IncludeCoarse && settings.SecurityType == SecurityType.Equity)
            {
                Log.Trace("DataTools.GenerateRandomData(): Launching coarse data generator...");
                coarse = CoarseUniverseGeneratorProgram.CoarseUniverseGenerator();
            }

            return new JObject
            {
                ["symbolCount"] = settings.SymbolCount,
                ["securityType"] = settings.SecurityType.ToString(),
                ["market"] = settings.Market,
                ["resolution"] = settings.Resolution.ToString(),
                ["start"] = settings.Start.ToString("yyyyMMdd"),
                ["end"] = settings.End.ToString("yyyyMMdd"),
                ["coarse"] = coarse,
            }.ToString(Newtonsoft.Json.Formatting.None);
        }

        /// <summary>
        /// Symbol facts a downloader needs to build a history request: the SecurityIdentifier and the time zones.
        /// json: {value, market, securityType} (an `id` is honoured when given).
        /// </summary>
        public static string SymbolInfo(string json)
        {
            EnsureProviders();
            var symbol = LiveSnapshots.ParseSymbol(JObject.Parse(json));
            var mhdb = MarketHoursDatabase.FromDataFolder();
            var hours = mhdb.GetExchangeHours(symbol.ID.Market, symbol, symbol.SecurityType);
            var exchangeTz = hours.TimeZone;
            var dataTz = mhdb.GetDataTimeZone(symbol.ID.Market, symbol, symbol.SecurityType);
            var snapshot = LiveSnapshots.Symbol(symbol);
            snapshot["exchangeTimeZone"] = exchangeTz.Id;
            snapshot["dataTimeZone"] = dataTz.Id;
            // the sessions of every weekday (pre-market, market, post-market), in minutes of the exchange's day (round 115):
            // `data import` checks that the bars it read as a wall clock of --timezone fall into the trading day, and names
            // the zone that would put them there otherwise
            snapshot["alwaysOpen"] = hours.IsMarketAlwaysOpen;
            var days = new JObject();
            foreach (var day in hours.MarketHours)
            {
                days[day.Key.ToString()] = new JArray(day.Value.Segments
                    .Where(s => s.State != MarketHoursState.Closed)
                    .Select(s => new JObject { ["start"] = s.Start.TotalMinutes, ["end"] = s.End.TotalMinutes, ["state"] = s.State == MarketHoursState.Market ? "market" : "extended" }));
            }
            snapshot["marketHours"] = days;
            return snapshot.ToString(Newtonsoft.Json.Formatting.None);
        }

        /// <summary>
        /// Writes bars/ticks (the Float64Array layouts of the live data pushes, see DataCodec) into the data folder as LEAN zip
        /// files. json: {symbol, resolution, tickType, kind: tradeBars|quoteBars|ticks, exchangeTime, writePolicy?}.
        /// Times are UTC ms unless exchangeTime, when they are the exchange wall clock; files hold the data time zone.
        /// </summary>
        public static string WriteData(string json, double[] values)
        {
            EnsureProviders();
            var o = JObject.Parse(json);
            var symbol = LiveSnapshots.ParseSymbol(o["symbol"]);
            var resolution = Enum.Parse<Resolution>(o.Value<string>("resolution") ?? "Minute", true);
            var tickType = Enum.Parse<TickType>(o.Value<string>("tickType") ?? "Trade", true);
            var kind = o.Value<string>("kind") ?? (resolution == Resolution.Tick ? "ticks" : tickType == TickType.Quote ? "quoteBars" : "tradeBars");
            var exchangeTime = o.Value<bool?>("exchangeTime") ?? false;
            WritePolicy? policy = o["writePolicy"] != null ? Enum.Parse<WritePolicy>(o.Value<string>("writePolicy"), true) : null;

            var mhdb = MarketHoursDatabase.FromDataFolder();
            var exchangeTz = mhdb.GetExchangeHours(symbol.ID.Market, symbol, symbol.SecurityType).TimeZone;
            var dataTz = mhdb.GetDataTimeZone(symbol.ID.Market, symbol, symbol.SecurityType);
            var data = DataCodec.Decode(kind, symbol, exchangeTime ? exchangeTz : dataTz, values, exchangeTime, "DataTools.WriteData()");
            if (exchangeTime && !exchangeTz.Equals(dataTz))
            {
                foreach (var point in data)
                {
                    point.Time = point.Time.ConvertTo(exchangeTz, dataTz);
                }
            }
            data.Sort((a, b) => a.Time.CompareTo(b.Time));

            var writer = new LeanDataWriter(resolution, symbol, Globals.DataFolder, tickType, writePolicy: policy);
            writer.Write(data);
            var first = data.Count > 0 ? data[0].Time : DateTime.MinValue;
            var last = data.Count > 0 ? data[data.Count - 1].Time : DateTime.MinValue;
            return new JObject
            {
                ["count"] = data.Count,
                ["symbol"] = LiveSnapshots.Symbol(symbol),
                ["first"] = data.Count > 0 ? first.ToString("yyyy-MM-dd HH:mm:ss") : null,
                ["last"] = data.Count > 0 ? last.ToString("yyyy-MM-dd HH:mm:ss") : null,
                ["path"] = data.Count > 0 ? LeanData.GenerateRelativeZipFilePath(symbol, first, resolution, tickType) : null,
            }.ToString(Newtonsoft.Json.Formatting.None);
        }
    }
}
