using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;
using NodaTime;
using QuantConnect.Data;
using QuantConnect.Data.Market;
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
        public static Order ParseOrder(JObject json, DateTime utcNow)
        {
            var symbol = ParseSymbol(json["symbol"]) ?? throw new ArgumentException("order snapshot without symbol");
            var type = Enum.Parse<OrderType>(json["type"]?.Value<string>() ?? "Market", true);
            var status = json["status"]?.Value<string>();
            var lean = new JObject
            {
                ["Id"] = json["id"]?.Value<int>() ?? 0,
                ["Type"] = (int)type,
                ["Symbol"] = new JObject { ["Value"] = symbol.Value, ["ID"] = symbol.ID.ToString(), ["Permtick"] = symbol.Value },
                ["Quantity"] = json["quantity"]?.Value<decimal>() ?? 0m,
                ["Time"] = FromUnixMs(json["time"], utcNow).ToString("o"),
                ["Status"] = (int)(string.IsNullOrEmpty(status) ? OrderStatus.Submitted : Enum.Parse<OrderStatus>(status, true)),
                ["Tag"] = json["tag"]?.Value<string>() ?? string.Empty,
                ["BrokerId"] = json["brokerIds"] is JArray ids ? ids : new JArray(),
                ["LimitPrice"] = json["limitPrice"]?.Value<decimal>() ?? 0m,
                ["StopPrice"] = json["stopPrice"]?.Value<decimal>() ?? 0m,
                ["TriggerPrice"] = json["triggerPrice"]?.Value<decimal>() ?? 0m,
                ["TrailingAmount"] = json["trailingAmount"]?.Value<decimal>() ?? 0m,
                ["TrailingAsPercentage"] = json["trailingAsPercentage"]?.Value<bool>() ?? false,
                ["SecurityType"] = (int)symbol.SecurityType,
            };
            if (json["price"] != null && json["price"].Type != JTokenType.Null) lean["Price"] = json["price"].Value<decimal>();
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
            return new Holding
            {
                Symbol = symbol,
                Quantity = json["quantity"]?.Value<decimal>() ?? 0m,
                AveragePrice = json["averagePrice"]?.Value<decimal>() ?? 0m,
                MarketPrice = json["marketPrice"]?.Value<decimal>() ?? 0m,
                CurrencySymbol = json["currency"]?.Value<string>() ?? json["currencySymbol"]?.Value<string>(),
            };
        }

        public static CashAmount ParseCashAmount(JObject json)
        {
            return new CashAmount(json["amount"]?.Value<decimal>() ?? 0m, json["currency"]?.Value<string>() ?? Currencies.USD);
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
    /// Decodes the flat double arrays of the host (the same layouts for pushed data and history answers, see types/live.d.ts)
    /// </summary>
    public static class DataCodec
    {
        public static DateTime LocalTime(double unixMs, DateTimeZone exchangeTimeZone, bool exchangeTime)
        {
            var utc = LiveClock.FromUnixMilliseconds(unixMs);
            return exchangeTime ? DateTime.SpecifyKind(utc, DateTimeKind.Unspecified) : utc.ConvertFromUtc(exchangeTimeZone);
        }

        /// <summary>7 values per bar: time, period ms, open, high, low, close, volume</summary>
        public static IEnumerable<BaseData> TradeBars(Symbol symbol, DateTimeZone tz, double[] values, bool exchangeTime)
        {
            for (var i = 0; i + 7 <= values.Length; i += 7)
            {
                yield return new TradeBar(LocalTime(values[i], tz, exchangeTime), symbol, (decimal)values[i + 2], (decimal)values[i + 3], (decimal)values[i + 4],
                    (decimal)values[i + 5], (decimal)values[i + 6], TimeSpan.FromMilliseconds(values[i + 1]));
            }
        }

        /// <summary>12 values per bar: time, period ms, bid o/h/l/c, last bid size, ask o/h/l/c, last ask size (a zero close leaves the side empty)</summary>
        public static IEnumerable<BaseData> QuoteBars(Symbol symbol, DateTimeZone tz, double[] values, bool exchangeTime)
        {
            for (var i = 0; i + 12 <= values.Length; i += 12)
            {
                var bid = values[i + 5] == 0 ? null : new Bar((decimal)values[i + 2], (decimal)values[i + 3], (decimal)values[i + 4], (decimal)values[i + 5]);
                var ask = values[i + 10] == 0 ? null : new Bar((decimal)values[i + 7], (decimal)values[i + 8], (decimal)values[i + 9], (decimal)values[i + 10]);
                yield return new QuoteBar(LocalTime(values[i], tz, exchangeTime), symbol, bid, (decimal)values[i + 6], ask, (decimal)values[i + 11], TimeSpan.FromMilliseconds(values[i + 1]));
            }
        }

        /// <summary>8 values per tick: time, type (0 trade, 1 quote, 2 open interest), price, quantity, bid price, bid size, ask price, ask size</summary>
        public static IEnumerable<BaseData> Ticks(Symbol symbol, DateTimeZone tz, double[] values, bool exchangeTime)
        {
            for (var i = 0; i + 8 <= values.Length; i += 8)
            {
                var time = LocalTime(values[i], tz, exchangeTime);
                switch ((int)values[i + 1])
                {
                    case 1:
                        yield return new Tick(time, symbol, (decimal)values[i + 5], (decimal)values[i + 4], (decimal)values[i + 7], (decimal)values[i + 6]);
                        break;
                    case 2:
                        yield return new Tick(time, symbol, (decimal)values[i + 2]);
                        break;
                    default:
                        yield return new Tick(time, symbol, string.Empty, string.Empty, (decimal)values[i + 3], (decimal)values[i + 2]);
                        break;
                }
            }
        }

        public static IEnumerable<BaseData> Decode(string kind, Symbol symbol, DateTimeZone tz, double[] values, bool exchangeTime)
        {
            switch (kind)
            {
                case "tradeBars": return TradeBars(symbol, tz, values, exchangeTime);
                case "quoteBars": return QuoteBars(symbol, tz, values, exchangeTime);
                case "ticks": return Ticks(symbol, tz, values, exchangeTime);
                default: throw new ArgumentException($"unknown data kind '{kind}'");
            }
        }
    }
}
