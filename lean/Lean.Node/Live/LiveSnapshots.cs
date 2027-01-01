using System;
using System.Globalization;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;
using NodaTime;
using QuantConnect.Data;
using QuantConnect.Data.Market;
using QuantConnect.Logging;
using QuantConnect.Orders;
using QuantConnect.Orders.Fees;
using QuantConnect.Orders.TimeInForces;
using QuantConnect.Securities;

namespace QuantConnect.Node.Live
{
    /// <summary>
    /// Flat JSON snapshots crossing the JavaScript boundary (types/live.d.ts: SymbolSnapshot, OrderSnapshot, OrderEventInput,
    /// HoldingSnapshot, CashAmountInput, HistoryRequestSnapshot). Handles of the bridge never cross threads, so the
    /// brokerage transport only sees these.
    /// </summary>
    public static class LiveSnapshots
    {
        public static JObject Symbol(Symbol symbol)
        {
            return new JObject
            {
                ["value"] = symbol.Value,
                ["id"] = symbol.ID.ToString(),
                ["market"] = symbol.ID.Market,
                ["securityType"] = symbol.SecurityType.ToString(),
            };
        }

        /// <summary>{id} → the exact LEAN symbol; {value, securityType, market} → Symbol.Create; a bare string → equity ticker</summary>
        public static Symbol ParseSymbol(JToken token)
        {
            if (token == null || token.Type == JTokenType.Null) return null;
            if (token.Type == JTokenType.String)
            {
                var text = token.Value<string>();
                return text.Contains(' ') ? new Symbol(SecurityIdentifier.Parse(text), text.Split(' ')[0]) : QuantConnect.Symbol.Create(text, SecurityType.Equity, Market.USA);
            }
            var obj = (JObject)token;
            var id = obj["id"]?.Value<string>();
            var value = obj["value"]?.Value<string>();
            if (!string.IsNullOrEmpty(id))
            {
                var sid = SecurityIdentifier.Parse(id);
                return new Symbol(sid, value ?? sid.Symbol);
            }
            var securityType = Enum.Parse<SecurityType>(obj["securityType"]?.Value<string>() ?? "Equity", true);
            var market = obj["market"]?.Value<string>() ?? Market.USA;
            return CreateSymbol(value, securityType, market);
        }

        /// <summary>
        /// A symbol from a ticker, security type and market. A futures ticker in LEAN's contract form (ES20Z13, "ES" root plus the
        /// expiry code) gives that contract, not a canonical future named after the whole string; an option ticker in the OSI
        /// form (GOOG  151224C00752500) gives that contract. Anything else goes through Symbol.Create as before.
        /// </summary>
        public static Symbol CreateSymbol(string value, SecurityType securityType, string market)
        {
            if (securityType == SecurityType.Future && !string.IsNullOrEmpty(value) && value.Length > 3 && !value.StartsWith("/"))
            {
                var parsed = SymbolRepresentation.ParseFutureTicker(value);
                if (parsed != null && parsed.ExpirationMonth >= 1 && parsed.ExpirationMonth <= 12)
                {
                    var contract = SymbolRepresentation.ParseFutureSymbol(value);
                    if (contract != null)
                    {
                        // the market the caller named wins over the one the symbol properties database guessed from the root
                        return contract.ID.Market == market ? contract : QuantConnect.Symbol.CreateFuture(parsed.Underlying, market, contract.ID.Date);
                    }
                }
            }
            if ((securityType == SecurityType.Option || securityType == SecurityType.IndexOption) && !string.IsNullOrEmpty(value) && value.Length >= 16 && value.Contains(' '))
            {
                try { return SymbolRepresentation.ParseOptionTickerOSI(value, securityType, market); }
                catch (Exception) { /* not an OSI ticker: fall through */ }
            }
            return QuantConnect.Symbol.Create(value, securityType, market);
        }

        public static double UnixMs(DateTime utc) => (utc - DateTime.UnixEpoch).TotalMilliseconds;

        public static DateTime FromUnixMs(JToken token, DateTime fallback)
        {
            if (token == null || token.Type == JTokenType.Null) return fallback;
            if (token.Type == JTokenType.String) return DateTime.Parse(token.Value<string>(), null, System.Globalization.DateTimeStyles.AdjustToUniversal | System.Globalization.DateTimeStyles.AssumeUniversal);
            return LiveClock.FromUnixMilliseconds(token.Value<double>());
        }

        public static JObject Order(Order order)
        {
            var json = new JObject
            {
                ["id"] = order.Id,
                ["brokerIds"] = new JArray(order.BrokerId),
                ["symbol"] = Symbol(order.Symbol),
                ["type"] = order.Type.ToString(),
                ["direction"] = order.Direction.ToString(),
                ["quantity"] = order.Quantity,
                ["absoluteQuantity"] = order.AbsoluteQuantity,
                ["price"] = order.Price,
                ["priceCurrency"] = order.PriceCurrency,
                ["status"] = order.Status.ToString(),
                ["time"] = UnixMs(order.Time),
                ["tag"] = order.Tag,
                ["timeInForce"] = TimeInForce(order.Properties?.TimeInForce),
                ["contingentId"] = order.ContingentId,
                ["securityType"] = order.SecurityType.ToString(),
            };
            switch (order)
            {
                case LimitOrder limit: json["limitPrice"] = limit.LimitPrice; break;
                case StopLimitOrder stopLimit: json["stopPrice"] = stopLimit.StopPrice; json["limitPrice"] = stopLimit.LimitPrice; json["stopTriggered"] = stopLimit.StopTriggered; break;
                case TrailingStopOrder trailing: json["stopPrice"] = trailing.StopPrice; json["trailingAmount"] = trailing.TrailingAmount; json["trailingAsPercentage"] = trailing.TrailingAsPercentage; break;
                case LimitIfTouchedOrder lit: json["triggerPrice"] = lit.TriggerPrice; json["limitPrice"] = lit.LimitPrice; break;
                case ComboLegLimitOrder leg: json["limitPrice"] = leg.LimitPrice; break;
                case StopMarketOrder stop: json["stopPrice"] = stop.StopPrice; break;
            }
            if (order.GroupOrderManager != null)
            {
                json["group"] = new JObject
                {
                    ["id"] = order.GroupOrderManager.Id,
                    ["quantity"] = order.GroupOrderManager.Quantity,
                    ["count"] = order.GroupOrderManager.Count,
                    ["limitPrice"] = order.GroupOrderManager.LimitPrice,
                    ["direction"] = order.GroupOrderManager.Direction.ToString(),
                };
            }
            return json;
        }

        /// <summary>An order described by the brokerage (open orders, orders placed outside LEAN): translated to the JSON shape
        /// LEAN's <see cref="OrderJsonConverter"/> reads (enum ints, ISO times, Symbol {Value, ID})</summary>
        /// <summary>
        /// A number of a snapshot or a report. A key that is absent means <paramref name="fallback"/>; one that is JSON null (NaN,
        /// Infinity and undefined of the JavaScript brokerage travel as null), a non-numeric string or a value beyond a decimal is
        /// refused by name, so that the log says which field of which snapshot could not be read instead of the JSON reader's bare
        /// "Null object cannot be converted to a value type" (round 113).
        /// </summary>
        public static decimal Number(JObject e, string key, decimal fallback)
        {
            var token = e[key];
            if (token == null) return fallback;
            if (token.Type == JTokenType.Null) throw new FormatException($"'{key}' is null (NaN, Infinity or undefined in JavaScript)");
            try
            {
                if (token.Type == JTokenType.Integer || token.Type == JTokenType.Float) return token.Value<decimal>();
                if (token.Type == JTokenType.String && decimal.TryParse(token.Value<string>(), NumberStyles.Any, CultureInfo.InvariantCulture, out var parsed)) return parsed;
            }
            catch (OverflowException)
            {
                throw new FormatException($"'{key}' is beyond a decimal: {token.ToString(Newtonsoft.Json.Formatting.None)}");
            }
            throw new FormatException($"'{key}' is not a number: {token.ToString(Newtonsoft.Json.Formatting.None)}");
        }

        /// <summary>A snapshot that cannot be read: the reason, then the snapshot itself, for the log and the strategy</summary>
        private static FormatException Unreadable(string what, FormatException err, JObject json)
            => new FormatException($"{what} snapshot cannot be read: {err.Message}: {json.ToString(Newtonsoft.Json.Formatting.None)}");

        public static Order ParseOrder(JObject json, DateTime utcNow)
        {
            try { return ParseOrderFields(json, utcNow); }
            catch (FormatException err) { throw Unreadable("order", err, json); }
        }

        private static Order ParseOrderFields(JObject json, DateTime utcNow)
        {
            var symbol = ParseSymbol(json["symbol"]) ?? throw new ArgumentException("order snapshot without symbol");
            var type = Enum.Parse<OrderType>(json["type"]?.Value<string>() ?? "Market", true);
            var status = json["status"]?.Value<string>();
            var lean = new JObject
            {
                ["Id"] = (int)Number(json, "id", 0m),
                ["Type"] = (int)type,
                ["Symbol"] = new JObject { ["Value"] = symbol.Value, ["ID"] = symbol.ID.ToString(), ["Permtick"] = symbol.Value },
                ["Quantity"] = Number(json, "quantity", 0m),
                ["Time"] = FromUnixMs(json["time"], utcNow).ToString("o"),
                ["Status"] = (int)(string.IsNullOrEmpty(status) ? OrderStatus.Submitted : Enum.Parse<OrderStatus>(status, true)),
                ["Tag"] = json["tag"]?.Value<string>() ?? string.Empty,
                ["BrokerId"] = json["brokerIds"] is JArray ids ? ids : new JArray(),
                ["LimitPrice"] = Number(json, "limitPrice", 0m),
                ["StopPrice"] = Number(json, "stopPrice", 0m),
                ["TriggerPrice"] = Number(json, "triggerPrice", 0m),
                ["TrailingAmount"] = Number(json, "trailingAmount", 0m),
                ["TrailingAsPercentage"] = json["trailingAsPercentage"]?.Value<bool>() ?? false,
                ["SecurityType"] = (int)symbol.SecurityType,
            };
            if (json["price"] != null && json["price"].Type != JTokenType.Null) lean["Price"] = Number(json, "price", 0m);
            if (json["priceCurrency"] != null && json["priceCurrency"].Type != JTokenType.Null) lean["PriceCurrency"] = json["priceCurrency"].Value<string>();
            var tif = json["timeInForce"];
            if (tif != null && tif.Type != JTokenType.Null)
            {
                if (tif.Type == JTokenType.Object)
                {
                    lean["TimeInForce"] = 2;
                    lean["DurationValue"] = FromUnixMs(tif["expiry"], utcNow).ToString("o");
                }
                else
                {
                    lean["TimeInForce"] = tif.Value<string>()?.ToLowerInvariant() == "day" ? 1 : 0;
                }
            }
            return OrderJsonConverter.CreateOrderFromJObject(lean);
        }

        public static JToken TimeInForce(TimeInForce tif)
        {
            switch (tif)
            {
                case null: return "GoodTilCanceled";
                case GoodTilDateTimeInForce gtd: return new JObject { ["expiry"] = UnixMs(gtd.Expiry) };
                case DayTimeInForce: return "Day";
                default: return "GoodTilCanceled";
            }
        }

        public static TimeInForce ParseTimeInForce(JToken token)
        {
            if (token == null || token.Type == JTokenType.Null) return QuantConnect.Orders.TimeInForce.GoodTilCanceled;
            if (token.Type == JTokenType.Object) return QuantConnect.Orders.TimeInForce.GoodTilDate(FromUnixMs(token["expiry"], DateTime.UtcNow));
            return token.Value<string>()?.ToLowerInvariant() == "day" ? QuantConnect.Orders.TimeInForce.Day : QuantConnect.Orders.TimeInForce.GoodTilCanceled;
        }

        public static Holding ParseHolding(JObject json)
        {
            var symbol = ParseSymbol(json["symbol"]) ?? throw new ArgumentException("holding snapshot without symbol");
            try
            {
                return new Holding
                {
                    Symbol = symbol,
                    Quantity = Number(json, "quantity", 0m),
                    AveragePrice = Number(json, "averagePrice", 0m),
                    MarketPrice = Number(json, "marketPrice", 0m),
                    CurrencySymbol = json["currency"]?.Value<string>() ?? json["currencySymbol"]?.Value<string>(),
                };
            }
            catch (FormatException err) { throw Unreadable("holding", err, json); }
        }

        public static CashAmount ParseCashAmount(JObject json)
        {
            try { return new CashAmount(Number(json, "amount", 0m), json["currency"]?.Value<string>() ?? Currencies.USD); }
            catch (FormatException err) { throw Unreadable("cash balance", err, json); }
        }

        public static JObject HistoryRequest(HistoryRequest request)
        {
            return new JObject
            {
                ["symbol"] = Symbol(request.Symbol),
                ["start"] = UnixMs(request.StartTimeUtc),
                ["end"] = UnixMs(request.EndTimeUtc),
                ["resolution"] = request.Resolution.ToString(),
                ["periodMs"] = request.Resolution.ToTimeSpan().TotalMilliseconds,
                ["tickType"] = request.TickType.ToString(),
                ["dataType"] = request.DataType.Name,
                ["includeExtendedMarketHours"] = request.IncludeExtendedMarketHours,
                ["exchangeTimeZone"] = request.ExchangeHours.TimeZone.Id,
                ["dataTimeZone"] = request.DataTimeZone.Id,
            };
        }

        public static JObject OrderEvent(OrderEvent e)
        {
            return new JObject
            {
                ["orderId"] = e.OrderId,
                ["id"] = e.Id,
                ["symbol"] = Symbol(e.Symbol),
                ["time"] = UnixMs(e.UtcTime),
                ["status"] = e.Status.ToString(),
                ["direction"] = e.Direction.ToString(),
                ["fillPrice"] = e.FillPrice,
                ["fillQuantity"] = e.FillQuantity,
                ["fee"] = e.OrderFee?.Value.Amount ?? 0m,
                ["feeCurrency"] = e.OrderFee?.Value.Currency,
                ["message"] = e.Message,
            };
        }
    }

    /// <summary>
    /// Decodes the flat double arrays of the host (the same layouts for pushed data and history answers, see types/live.d.ts).
    /// A point with a value that is not a finite number a time or a decimal can hold (a NaN price of a malformed message, a
    /// time of infinity) is left out and named, never decoded: a cast of it threw out of the push into the exchange's own
    /// timer and killed the brokerage thread (round 110).
    /// </summary>
    public static class DataCodec
    {
        // the bounds of DateTimeOffset.FromUnixTimeMilliseconds and of a decimal
        private const double MinUnixMs = -62135596800000;
        private const double MaxUnixMs = 253402300799999;
        private const double DecimalLimit = 7.9228162514e28;

        private static readonly string[] TradeBarFields = { "time", "period", "open", "high", "low", "close", "volume" };
        private static readonly string[] QuoteBarFields = { "time", "period", "bid open", "bid high", "bid low", "bid close", "last bid size", "ask open", "ask high", "ask low", "ask close", "last ask size" };
        private static readonly string[] TickFields = { "time", "type", "price", "quantity", "bid price", "bid size", "ask price", "ask size" };

        public static DateTime LocalTime(double unixMs, DateTimeZone exchangeTimeZone, bool exchangeTime)
        {
            var utc = LiveClock.FromUnixMilliseconds(unixMs);
            return exchangeTime ? DateTime.SpecifyKind(utc, DateTimeKind.Unspecified) : utc.ConvertFromUtc(exchangeTimeZone);
        }

        /// <summary>
        /// The points of the array whose every value is a finite number a time or a decimal can hold; the others are named in
        /// <paramref name="dropped"/> (null when there is none) and left out. Layouts: trade bars 7 values (time, period ms,
        /// open, high, low, close, volume); quote bars 12 (time, period ms, bid o/h/l/c, last bid size, ask o/h/l/c, last ask
        /// size; a zero close leaves the side empty); ticks 8 (time, type 0 trade/1 quote/2 open interest, price, quantity,
        /// bid price, bid size, ask price, ask size)
        /// </summary>
        public static List<BaseData> Decode(string kind, Symbol symbol, DateTimeZone tz, double[] values, bool exchangeTime, out int points, out List<string> dropped)
        {
            string[] fields;
            Func<int, BaseData> one;
            switch (kind)
            {
                case "tradeBars": fields = TradeBarFields; one = i => TradeBar(symbol, tz, values, i, exchangeTime); break;
                case "quoteBars": fields = QuoteBarFields; one = i => QuoteBar(symbol, tz, values, i, exchangeTime); break;
                case "ticks": fields = TickFields; one = i => Tick(symbol, tz, values, i, exchangeTime); break;
                default: throw new ArgumentException($"unknown data kind '{kind}'");
            }
            points = values.Length / fields.Length;
            dropped = null;
            var result = new List<BaseData>(points);
            for (var p = 0; p < points; p++)
            {
                var offset = p * fields.Length;
                var bad = Invalid(values, offset, fields);
                if (bad != null)
                {
                    (dropped ??= new List<string>()).Add($"point {p}: {bad}");
                    continue;
                }
                result.Add(one(offset));
            }
            return result;
        }

        /// <summary>Decodes, and logs the points dropped under <paramref name="source"/></summary>
        public static List<BaseData> Decode(string kind, Symbol symbol, DateTimeZone tz, double[] values, bool exchangeTime, string source)
        {
            var data = Decode(kind, symbol, tz, values, exchangeTime, out var points, out var dropped);
            if (dropped != null)
            {
                var shown = string.Join("; ", dropped.Take(3)) + (dropped.Count > 3 ? "; ..." : string.Empty);
                Log.Error($"{source}: {kind} for {symbol.Value}: {dropped.Count} of {points} point(s) dropped, a value is not finite or out of range ({shown})");
            }
            return data;
        }

        /// <summary>The name of the first value of the point that no time or decimal can hold, or null</summary>
        private static string Invalid(double[] values, int offset, string[] fields)
        {
            for (var f = 0; f < fields.Length; f++)
            {
                var v = values[offset + f];
                if (!double.IsFinite(v)) return fields[f];
                if (f == 0 ? v < MinUnixMs || v > MaxUnixMs : Math.Abs(v) >= DecimalLimit) return fields[f];
                if (f == 1 && fields != TickFields && v < 0) return fields[f];
            }
            return null;
        }

        private static BaseData TradeBar(Symbol symbol, DateTimeZone tz, double[] values, int i, bool exchangeTime)
        {
            return new TradeBar(LocalTime(values[i], tz, exchangeTime), symbol, (decimal)values[i + 2], (decimal)values[i + 3], (decimal)values[i + 4],
                (decimal)values[i + 5], (decimal)values[i + 6], TimeSpan.FromMilliseconds(values[i + 1]));
        }

        private static BaseData QuoteBar(Symbol symbol, DateTimeZone tz, double[] values, int i, bool exchangeTime)
        {
            var bid = values[i + 5] == 0 ? null : new Bar((decimal)values[i + 2], (decimal)values[i + 3], (decimal)values[i + 4], (decimal)values[i + 5]);
            var ask = values[i + 10] == 0 ? null : new Bar((decimal)values[i + 7], (decimal)values[i + 8], (decimal)values[i + 9], (decimal)values[i + 10]);
            return new QuoteBar(LocalTime(values[i], tz, exchangeTime), symbol, bid, (decimal)values[i + 6], ask, (decimal)values[i + 11], TimeSpan.FromMilliseconds(values[i + 1]));
        }

        private static BaseData Tick(Symbol symbol, DateTimeZone tz, double[] values, int i, bool exchangeTime)
        {
            var time = LocalTime(values[i], tz, exchangeTime);
            switch ((int)values[i + 1])
            {
                case 1:
                    return new Tick(time, symbol, (decimal)values[i + 5], (decimal)values[i + 4], (decimal)values[i + 7], (decimal)values[i + 6]);
                case 2:
                    return new Tick(time, symbol, (decimal)values[i + 2]);
                default:
                    return new Tick(time, symbol, string.Empty, string.Empty, (decimal)values[i + 3], (decimal)values[i + 2]);
            }
        }
    }
}
