using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;
using QuantConnect.Brokerages;
using QuantConnect.Configuration;
using QuantConnect.Data;
using QuantConnect.Interfaces;
using QuantConnect.Logging;
using QuantConnect.Node.Bridge;
using QuantConnect.Orders;
using QuantConnect.Orders.Fees;
using QuantConnect.Packets;
using QuantConnect.Securities;

namespace QuantConnect.Node.Live
{
    /// <summary>
    /// LEAN <see cref="Brokerage"/> implemented by a JavaScript <c>LeanBrokerage</c> (PLAN §7.2/7.3). Every abstract member is a
    /// host call (<see cref="Host.BrokerInvoke"/>): the synchronous ones (connect, cash, holdings, open orders, history, symbol
    /// lookup, and since round 98 updateOrder and cancelOrder) block the wasm thread until the brokerage transport answers
    /// through the SyncBridge; placeOrder is posted and returns true ("accepted for sending"), the outcome arrives as order
    /// events like with LEAN's asynchronous brokerages.
    /// Events from JavaScript enter through <see cref="DispatchEvent"/>.
    /// </summary>
    public class JsBrokerage : Brokerage
    {
        private readonly IOrderProvider _orderProvider;
        private readonly IAlgorithm _algorithm;
        private readonly HashSet<string> _seenTrades = new();
        private const int MaxLookupsPerReconcile = 200;
        private bool _lookupOrder;
        private bool _connected;
        private bool _providesHistory;
        private bool _reconcileOnReconnect;
        private bool _accountInstantlyUpdated;

        public static JsBrokerage Current { get; private set; }

        public JsBrokerage(IAlgorithm algorithm, LiveNodePacket job)
            : base(Config.Get("js-brokerage-name", "JsBrokerage"))
        {
            _orderProvider = algorithm?.Transactions;
            _algorithm = algorithm;
            Current = this;
            ApplyInfo(Invoke("info"));
        }

        public override bool IsConnected => _connected;

        public override bool AccountInstantlyUpdated => _accountInstantlyUpdated;

        /// <summary>True when the JavaScript brokerage implements lookupSymbols (universe selection through the brokerage)</summary>
        public bool CanLookupSymbols { get; private set; }

        public override void Connect()
        {
            ApplyInfo(Invoke("connect"));
            if (!_connected) _connected = true;
        }

        public override void Disconnect()
        {
            _connected = false;
            try { Invoke("disconnect"); }
            catch (Exception err) { Log.Error(err, "JsBrokerage.Disconnect()"); }
        }

        public override bool PlaceOrder(Order order) => Invoke("placeOrder", LiveSnapshots.Order(order))?.Value<bool>() ?? true;

        // awaited through the SyncBridge (round 98): a refusal fails LEAN's request (BrokerageFailedToUpdateOrder /
        // BrokerageFailedToCancelOrder) and the order keeps its fields and status, instead of LEAN applying an update the
        // exchange never took
        public override bool UpdateOrder(Order order) => Invoke("updateOrder", LiveSnapshots.Order(order))?.Value<bool>() ?? false;

        public override bool CancelOrder(Order order) => Invoke("cancelOrder", LiveSnapshots.Order(order))?.Value<bool>() ?? false;

        public override List<Order> GetOpenOrders()
        {
            var now = LiveClock.UtcNow;
            return (Invoke("getOpenOrders") as JArray ?? new JArray()).OfType<JObject>().Select(o => LiveSnapshots.ParseOrder(o, now)).ToList();
        }

        public override List<Holding> GetAccountHoldings()
        {
            return (Invoke("getAccountHoldings") as JArray ?? new JArray()).OfType<JObject>().Select(LiveSnapshots.ParseHolding).ToList();
        }

        public override List<CashAmount> GetCashBalance()
        {
            return (Invoke("getCashBalance") as JArray ?? new JArray()).OfType<JObject>().Select(LiveSnapshots.ParseCashAmount).ToList();
        }

        /// <summary>
        /// History through the brokerage: the answer is {kind: 'tradeBars'|'quoteBars'|'ticks', exchangeTime, values: number[]} or null
        /// when the brokerage has no data for the request (LEAN then tries the next history provider)
        /// </summary>
        public override IEnumerable<BaseData> GetHistory(QuantConnect.Data.HistoryRequest request)
        {
            if (!_providesHistory) return null;
            var answer = Invoke("getHistory", LiveSnapshots.HistoryRequest(request)) as JObject;
            if (answer == null) return null;
            var values = (answer["values"] as JArray)?.Select(v => v.Value<double>()).ToArray() ?? Array.Empty<double>();
            var kind = answer["kind"]?.Value<string>() ?? (request.TickType == TickType.Quote ? "quoteBars" : request.Resolution == Resolution.Tick ? "ticks" : "tradeBars");
            return DataCodec.Decode(kind, request.Symbol, request.ExchangeHours.TimeZone, values, answer["exchangeTime"]?.Value<bool>() ?? false).ToList();
        }

        public IEnumerable<Symbol> LookupSymbols(Symbol symbol, bool includeExpired, string securityCurrency)
        {
            if (!CanLookupSymbols) return Enumerable.Empty<Symbol>();
            var answer = Invoke("lookupSymbols", new JObject
            {
                ["symbol"] = LiveSnapshots.Symbol(symbol),
                ["includeExpired"] = includeExpired,
                ["securityCurrency"] = securityCurrency,
            }) as JArray;
            return (answer ?? new JArray()).Select(LiveSnapshots.ParseSymbol).Where(s => s != null).ToList();
        }

        public override void Dispose()
        {
            if (ReferenceEquals(Current, this)) Current = null;
            base.Dispose();
        }

        /// <summary>Entry point of the host's brokerage events</summary>
        public static void DispatchEvent(string kind, string json)
        {
            var brokerage = Current;
            if (brokerage == null)
            {
                Log.Trace($"JsBrokerage.DispatchEvent({kind}): no brokerage, event dropped");
                return;
            }
            brokerage.HandleEvent(kind, string.IsNullOrEmpty(json) ? new JObject() : JObject.Parse(json));
        }

        private void HandleEvent(string kind, JObject e)
        {
            var now = LiveClock.UtcNow;
            switch (kind)
            {
                case "orderEvent":
                {
                    var orderEvent = ParseOrderEvent(e, now);
                    if (AcceptReport(e, orderEvent)) OnOrderEvent(orderEvent);
                    break;
                }
                case "orderEvents":
                {
                    var accepted = new List<OrderEvent>();
                    foreach (var x in (e["events"] as JArray ?? new JArray()).OfType<JObject>())
                    {
                        var orderEvent = ParseOrderEvent(x, now);
                        if (AcceptReport(x, orderEvent)) accepted.Add(orderEvent);
                    }
                    OnOrderEvents(accepted);
                    break;
                }
                case "orderIdChanged":
                    OnOrderIdChangedEvent(new BrokerageOrderIdChangedEvent
                    {
                        OrderId = e["orderId"].Value<int>(),
                        BrokerId = (e["brokerIds"] as JArray)?.Select(t => t.Value<string>()).ToList() ?? new List<string>(),
                    });
                    break;
                case "accountChanged":
                    OnAccountChanged(new AccountEvent(e["currency"]?.Value<string>() ?? AccountBaseCurrency ?? Currencies.USD, e["cashBalance"].Value<decimal>()));
                    break;
                case "message":
                {
                    var type = Enum.Parse<BrokerageMessageType>(e["type"]?.Value<string>() ?? "Information", true);
                    if (type == BrokerageMessageType.Disconnect) _connected = false;
                    if (type == BrokerageMessageType.Reconnect) _connected = true;
                    OnMessage(new BrokerageMessageEvent(type, e["code"]?.Value<string>() ?? string.Empty, e["text"]?.Value<string>() ?? e["message"]?.Value<string>() ?? string.Empty));
                    break;
                }
                case "disconnected":
                    _connected = false;
                    OnMessage(BrokerageMessageEvent.Disconnected(e["text"]?.Value<string>() ?? "Connection with the brokerage lost"));
                    break;
                case "reconnected":
                    _connected = true;
                    OnMessage(BrokerageMessageEvent.Reconnected(e["text"]?.Value<string>() ?? "Connection with the brokerage restored"));
                    if (_reconcileOnReconnect) Reconcile(now);
                    break;
                case "optionAssignment":
                    OnOptionPositionAssigned(ParseOrderEvent(e, now));
                    break;
                case "delisting":
                    OnDelistingNotification(new DelistingNotificationEventArgs(LiveSnapshots.ParseSymbol(e["symbol"])));
                    break;
                case "newBrokerageOrder":
                    OnNewBrokerageOrderNotification(new NewBrokerageOrderNotificationEventArgs(LiveSnapshots.ParseOrder(e["order"] as JObject ?? e, now)));
                    break;
                default:
                    Log.Trace($"JsBrokerage.HandleEvent(): unknown event '{kind}'");
                    break;
            }
        }

        /// <summary>
        /// Reports a real exchange sends that LEAN's transaction handler would apply as they come: a repeated fill report of
        /// an order already filled (the holding would double), an acknowledgement that overtakes the fill (the status would go
        /// back to Submitted). A fill reported for an order already cancelled is applied, since the exchange matched it before
        /// the cancel, and logged.
        /// </summary>
        private static bool Has(JObject e, string key) => e[key] != null && e[key].Type != JTokenType.Null;

        /// <summary>
        /// The checks that need the report itself (round 98): a fill with a `tradeId` the order has already been credited with is
        /// a repeated report (a replay after a reconnect) and is dropped, which the status alone cannot tell for an order still
        /// open; a cumulative quantity that has not moved is a repeated report unless it carries a new status.
        /// </summary>
        private bool AcceptReport(JObject e, OrderEvent orderEvent)
        {
            var isFill = orderEvent.Status == OrderStatus.Filled || orderEvent.Status == OrderStatus.PartiallyFilled;
            var tradeId = e["tradeId"]?.Value<string>();
            if (isFill && !string.IsNullOrEmpty(tradeId) && !_seenTrades.Add($"{orderEvent.OrderId}:{tradeId}"))
            {
                Log.Error($"JsBrokerage.AcceptReport(): fill '{tradeId}' of order {orderEvent.OrderId} reported again, ignored: {orderEvent}");
                return false;
            }
            if (isFill && Has(e, "cumulativeFillQuantity") && !Has(e, "fillQuantity") && orderEvent.FillQuantity == 0m)
            {
                var order = _orderProvider?.GetOrderById(orderEvent.OrderId);
                if (order != null && order.Status == orderEvent.Status)
                {
                    Log.Trace($"JsBrokerage.AcceptReport(): order {orderEvent.OrderId} reported {orderEvent.Status} with no new quantity, ignored");
                    return false;
                }
            }
            if (!Accept(orderEvent)) return false;
            if (orderEvent.Status.IsClosed()) _seenTrades.RemoveWhere(k => k.StartsWith($"{orderEvent.OrderId}:", StringComparison.Ordinal));
            return true;
        }

        private bool Accept(OrderEvent orderEvent)
        {
            var order = _orderProvider?.GetOrderById(orderEvent.OrderId);
            if (order == null || !order.Status.IsClosed()) return true;
            switch (orderEvent.Status)
            {
                case OrderStatus.New:
                case OrderStatus.Submitted:
                case OrderStatus.UpdateSubmitted:
                case OrderStatus.CancelPending:
                    Log.Trace($"JsBrokerage.Accept(): stale {orderEvent.Status} report for order {orderEvent.OrderId}, already {order.Status}, ignored");
                    return false;
                case OrderStatus.Filled:
                case OrderStatus.PartiallyFilled:
                    if (order.Status == OrderStatus.Filled)
                    {
                        Log.Error($"JsBrokerage.Accept(): duplicate fill report for order {orderEvent.OrderId}, already filled, ignored: {orderEvent}");
                        return false;
                    }
                    Log.Error($"JsBrokerage.Accept(): fill reported for order {orderEvent.OrderId} already {order.Status}, applied: the exchange matched it before the cancel: {orderEvent}");
                    return true;
                default:
                    return true;
            }
        }

        /// <summary>
        /// After a reconnect: LEAN's open orders are compared with the brokerage's. One still open there has the fills reported
        /// while the link was down caught up from its `filledQuantity`; those gone from the open orders are looked up in one call
        /// (`getOrders`) when the brokerage has it (filled while the link was down, or cancelled), and cancelled when nothing is
        /// known about it; brokerage orders unknown to LEAN are reported through NewBrokerageOrderNotification (the message
        /// handler decides). The positions are then compared and a difference is a Warning to the strategy. Enabled by the
        /// brokerage (reconcileOnReconnect).
        /// </summary>
        private void Reconcile(DateTime utcNow)
        {
            List<(Order order, JObject json)> brokerageOrders;
            try
            {
                brokerageOrders = (Invoke("getOpenOrders") as JArray ?? new JArray()).OfType<JObject>().Select(o => (LiveSnapshots.ParseOrder(o, utcNow), o)).ToList();
            }
            catch (Exception err)
            {
                Log.Error(err, "JsBrokerage.Reconcile(): getOpenOrders failed");
                return;
            }
            var leanOpen = _orderProvider?.GetOpenOrders() ?? new List<Order>();
            var missing = new List<Order>();
            foreach (var order in leanOpen)
            {
                var match = brokerageOrders.FirstOrDefault(b => b.order.Id == order.Id || b.order.BrokerId.Any(order.BrokerId.Contains));
                if (match.order != null) CatchUp(order, match.json, utcNow, "still open at the brokerage after the reconnect");
                else missing.Add(order);
            }
            // the orders gone from the open ones are looked up in one blocking call (getOrders; the transport falls back to
            // getOrder for each), capped so that a reconnect never parks the engine behind an unbounded list
            var lookedUp = new Dictionary<int, JObject>();
            if (_lookupOrder && missing.Count > 0)
            {
                var batch = missing.Take(MaxLookupsPerReconcile).ToList();
                if (missing.Count > batch.Count)
                {
                    OnMessage(new BrokerageMessageEvent(BrokerageMessageType.Warning, "reconcile", $"{missing.Count} open orders of LEAN are not open at the brokerage; only the first {batch.Count} are looked up, the rest are cancelled"));
                }
                try
                {
                    var answers = Invoke("getOrders", new JArray(batch.Select(LiveSnapshots.Order))) as JArray;
                    for (var i = 0; i < batch.Count && answers != null && i < answers.Count; i++)
                    {
                        if (answers[i] is JObject found) lookedUp[batch[i].Id] = found;
                    }
                }
                catch (Exception err) { Log.Error(err, $"JsBrokerage.Reconcile(): getOrders({batch.Count}) failed"); }
            }
            foreach (var order in missing)
            {
                if (lookedUp.TryGetValue(order.Id, out var found))
                {
                    CatchUp(order, found, utcNow, "looked up at the brokerage after the reconnect");
                    continue;
                }
                Log.Trace($"JsBrokerage.Reconcile(): order {order.Id} is not open at the brokerage any more, cancelling");
                OnOrderEvent(new OrderEvent(order, utcNow, OrderFee.Zero, "Order not found at the brokerage after reconnect") { Status = OrderStatus.Canceled });
            }
            var leanIds = new HashSet<int>(leanOpen.Select(o => o.Id));
            var leanBrokerIds = new HashSet<string>(leanOpen.SelectMany(o => o.BrokerId));
            foreach (var (order, _) in brokerageOrders)
            {
                if ((order.Id > 0 && leanIds.Contains(order.Id)) || order.BrokerId.Any(leanBrokerIds.Contains)) continue;
                if (order.Id > 0 && _orderProvider?.GetOrderById(order.Id) != null) continue;
                OnNewBrokerageOrderNotification(new NewBrokerageOrderNotificationEventArgs(order));
            }
            CompareHoldings();
        }

        /// <summary>
        /// Brings a LEAN order up to the state a brokerage snapshot reports: the filled quantity beyond what LEAN has credited
        /// is applied as a fill (the price from the average fill prices when given, else the order price; the fee is unknown and
        /// zero), a Canceled or Invalid status is applied, new broker ids are learnt.
        /// </summary>
        private void CatchUp(Order order, JObject snapshot, DateTime utcNow, string context)
        {
            var ticket = _orderProvider?.GetOrderTicket(order.Id);
            var filledSoFar = ticket?.QuantityFilled ?? 0m;
            var status = Enum.TryParse<OrderStatus>(snapshot["status"]?.Value<string>() ?? string.Empty, true, out var parsed) ? parsed : OrderStatus.Submitted;
            var filled = Has(snapshot, "filledQuantity") ? snapshot["filledQuantity"].Value<decimal>() : status == OrderStatus.Filled ? order.Quantity : filledSoFar;
            var brokerIds = (snapshot["brokerIds"] as JArray)?.Select(t => t.Value<string>()).Where(x => !string.IsNullOrEmpty(x)).ToList();
            if (brokerIds != null && brokerIds.Count > 0 && !order.BrokerId.SequenceEqual(brokerIds))
            {
                OnOrderIdChangedEvent(new BrokerageOrderIdChangedEvent { OrderId = order.Id, BrokerId = brokerIds });
            }
            var delta = filled - filledSoFar;
            if (delta != 0m)
            {
                var average = Has(snapshot, "averageFillPrice") ? snapshot["averageFillPrice"].Value<decimal>() : 0m;
                var previousAverage = ticket?.AverageFillPrice ?? 0m;
                var price = average != 0m ? (average * filled - previousAverage * filledSoFar) / delta : order.Price;
                var fillStatus = status == OrderStatus.Filled || Math.Abs(filled) >= Math.Abs(order.Quantity) ? OrderStatus.Filled : OrderStatus.PartiallyFilled;
                var text = $"order {order.Id} filled {delta} @ {price} while the link was down ({context}); the fee is not known";
                Log.Trace($"JsBrokerage.Reconcile(): {text}");
                OnMessage(new BrokerageMessageEvent(BrokerageMessageType.Warning, "reconcile", text));
                OnOrderEvent(new OrderEvent(order, utcNow, OrderFee.Zero, $"Fill caught up by the reconciliation ({context})") { Status = fillStatus, FillQuantity = delta, FillPrice = price });
                if (fillStatus == OrderStatus.Filled) return;
            }
            if (status == OrderStatus.Canceled || status == OrderStatus.Invalid)
            {
                Log.Trace($"JsBrokerage.Reconcile(): order {order.Id} is {status} at the brokerage ({context})");
                OnOrderEvent(new OrderEvent(order, utcNow, OrderFee.Zero, $"Order {status} at the brokerage ({context})") { Status = status });
            }
        }

        /// <summary>The brokerage's positions against the algorithm's after a reconnect: a difference is a Warning to the strategy</summary>
        private void CompareHoldings()
        {
            if (_algorithm == null) return;
            List<Holding> holdings;
            try { holdings = GetAccountHoldings(); }
            catch (Exception err)
            {
                Log.Error(err, "JsBrokerage.Reconcile(): getAccountHoldings failed");
                return;
            }
            var differences = new List<string>();
            var seen = new HashSet<Symbol>();
            foreach (var holding in holdings)
            {
                seen.Add(holding.Symbol);
                var lean = _algorithm.Securities.TryGetValue(holding.Symbol, out var security) ? security.Holdings.Quantity : 0m;
                if (lean != holding.Quantity) differences.Add($"{holding.Symbol.Value}: brokerage {holding.Quantity}, LEAN {lean}");
            }
            foreach (var security in _algorithm.Securities.Values)
            {
                if (security.Invested && !seen.Contains(security.Symbol)) differences.Add($"{security.Symbol.Value}: brokerage 0, LEAN {security.Holdings.Quantity}");
            }
            if (differences.Count == 0) return;
            OnMessage(new BrokerageMessageEvent(BrokerageMessageType.Warning, "reconcile", $"positions differ after the reconnect: {string.Join("; ", differences)}"));
        }

        private OrderEvent ParseOrderEvent(JObject e, DateTime utcNow)
        {
            var orderId = e["orderId"]?.Value<int>() ?? 0;
            var status = Enum.Parse<OrderStatus>(e["status"]?.Value<string>() ?? "None", true);
            var time = LiveSnapshots.FromUnixMs(e["time"], utcNow);
            var fee = e["fee"] != null && e["fee"].Type != JTokenType.Null ? e["fee"].Value<decimal>() : 0m;
            var feeCurrency = e["feeCurrency"]?.Value<string>() ?? AccountBaseCurrency ?? Currencies.USD;
            var orderFee = fee == 0m ? OrderFee.Zero : new OrderFee(new CashAmount(fee, feeCurrency));
            var message = e["message"]?.Value<string>() ?? string.Empty;
            var fillPrice = e["fillPrice"]?.Value<decimal>() ?? 0m;
            var fillQuantity = e["fillQuantity"]?.Value<decimal>() ?? 0m;
            if (Has(e, "cumulativeFillQuantity") && !Has(e, "fillQuantity"))
            {
                // the exchange reports what has filled so far (round 98): the increment over what LEAN has credited is the fill,
                // and the price of that increment follows from the average fill prices when the report carries one
                var ticket = orderId > 0 ? _orderProvider?.GetOrderTicket(orderId) : null;
                var cumulative = e["cumulativeFillQuantity"].Value<decimal>();
                var filledSoFar = ticket?.QuantityFilled ?? 0m;
                fillQuantity = cumulative - filledSoFar;
                if (fillPrice == 0m && fillQuantity != 0m && Has(e, "averageFillPrice"))
                {
                    var average = e["averageFillPrice"].Value<decimal>();
                    var previousAverage = ticket?.AverageFillPrice ?? 0m;
                    fillPrice = (average * cumulative - previousAverage * filledSoFar) / fillQuantity;
                }
            }
            var brokerIds = (e["brokerIds"] as JArray)?.Select(t => t.Value<string>()).ToList();

            var order = _orderProvider?.GetOrderById(orderId);
            if (order != null)
            {
                if (brokerIds != null && brokerIds.Count > 0 && !order.BrokerId.SequenceEqual(brokerIds))
                {
                    OnOrderIdChangedEvent(new BrokerageOrderIdChangedEvent { OrderId = order.Id, BrokerId = brokerIds });
                }
                var orderEvent = new OrderEvent(order, time, orderFee, message) { Status = status, FillPrice = fillPrice, FillQuantity = fillQuantity };
                if (e["isAssignment"]?.Value<bool>() == true) orderEvent.IsAssignment = true;
                return orderEvent;
            }

            var symbol = LiveSnapshots.ParseSymbol(e["symbol"]) ?? Symbol.Empty;
            var direction = fillQuantity < 0 ? OrderDirection.Sell : fillQuantity > 0 ? OrderDirection.Buy : OrderDirection.Hold;
            if (e["direction"] != null && e["direction"].Type != JTokenType.Null) direction = Enum.Parse<OrderDirection>(e["direction"].Value<string>(), true);
            return new OrderEvent(orderId, symbol, time, status, direction, fillPrice, fillQuantity, orderFee, message);
        }

        private void ApplyInfo(JToken token)
        {
            if (token is not JObject info) return;
            if (info["connected"] != null && info["connected"].Type != JTokenType.Null) _connected = info["connected"].Value<bool>();
            var currency = info["accountBaseCurrency"]?.Value<string>();
            if (!string.IsNullOrEmpty(currency)) AccountBaseCurrency = currency;
            if (info["accountInstantlyUpdated"] != null && info["accountInstantlyUpdated"].Type != JTokenType.Null) _accountInstantlyUpdated = info["accountInstantlyUpdated"].Value<bool>();
            if (info["providesHistory"] != null && info["providesHistory"].Type != JTokenType.Null) _providesHistory = info["providesHistory"].Value<bool>();
            if (info["lookupSymbols"] != null && info["lookupSymbols"].Type != JTokenType.Null) CanLookupSymbols = info["lookupSymbols"].Value<bool>();
            if (info["reconcileOnReconnect"] != null && info["reconcileOnReconnect"].Type != JTokenType.Null) _reconcileOnReconnect = info["reconcileOnReconnect"].Value<bool>();
            if (info["lookupOrder"] != null && info["lookupOrder"].Type != JTokenType.Null) _lookupOrder = info["lookupOrder"].Value<bool>();
        }

        private static JToken Invoke(string method, JToken payload = null)
        {
            var answer = Host.BrokerInvoke(method, payload?.ToString(Newtonsoft.Json.Formatting.None) ?? "null");
            if (string.IsNullOrEmpty(answer)) return null;
            var token = JToken.Parse(answer);
            return token.Type == JTokenType.Null ? null : token;
        }
    }

    /// <summary>Factory LEAN resolves for 'live-mode-brokerage': 'JsBrokerage'</summary>
    public class JsBrokerageFactory : BrokerageFactory
    {
        public JsBrokerageFactory() : base(typeof(JsBrokerage)) { }

        public override Dictionary<string, string> BrokerageData => new()
        {
            { "js-brokerage", Config.Get("js-brokerage") },
            { "js-brokerage-name", Config.Get("js-brokerage-name") },
            { "live-cash-balance", Config.Get("live-cash-balance") },
            { "live-holdings", Config.Get("live-holdings") },
        };

        /// <summary>The LEAN brokerage model named by 'js-brokerage-model' (a BrokerageName value, default Default) with 'js-brokerage-account-type'</summary>
        public override IBrokerageModel GetBrokerageModel(IOrderProvider orderProvider)
        {
            var name = Enum.TryParse<BrokerageName>(Config.Get("js-brokerage-model", "Default"), true, out var parsed) ? parsed : BrokerageName.Default;
            var accountType = Enum.TryParse<AccountType>(Config.Get("js-brokerage-account-type", "Margin"), true, out var account) ? account : AccountType.Margin;
            return BrokerageModel.Create(orderProvider, name, accountType);
        }

        public override IBrokerage CreateBrokerage(LiveNodePacket job, IAlgorithm algorithm) => new JsBrokerage(algorithm, job);

        public override void Dispose() { }
    }
}
