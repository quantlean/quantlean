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
    /// lookup) block the wasm thread until the brokerage transport answers through the SyncBridge; order methods are posted and
    /// return true ("accepted for sending"), the outcome arrives as order events like with LEAN's asynchronous brokerages.
    /// Events from JavaScript enter through <see cref="DispatchEvent"/>.
    /// </summary>
    public class JsBrokerage : Brokerage
    {
        private readonly IOrderProvider _orderProvider;
        private bool _connected;
        private bool _providesHistory;
        private bool _reconcileOnReconnect;
        private bool _accountInstantlyUpdated;

        public static JsBrokerage Current { get; private set; }

        public JsBrokerage(IAlgorithm algorithm, LiveNodePacket job)
            : base(Config.Get("js-brokerage-name", "JsBrokerage"))
        {
            _orderProvider = algorithm?.Transactions;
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

        public override bool UpdateOrder(Order order) => Invoke("updateOrder", LiveSnapshots.Order(order))?.Value<bool>() ?? true;

        public override bool CancelOrder(Order order) => Invoke("cancelOrder", LiveSnapshots.Order(order))?.Value<bool>() ?? true;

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
                    if (Accept(orderEvent)) OnOrderEvent(orderEvent);
                    break;
                }
                case "orderEvents":
                    OnOrderEvents((e["events"] as JArray ?? new JArray()).OfType<JObject>().Select(x => ParseOrderEvent(x, now)).Where(Accept).ToList());
                    break;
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
        /// After a reconnect: LEAN's open orders missing at the brokerage are cancelled, brokerage orders unknown to LEAN are
        /// reported through NewBrokerageOrderNotification (the message handler decides). Enabled by the brokerage (reconcileOnReconnect).
        /// </summary>
        private void Reconcile(DateTime utcNow)
        {
            List<Order> brokerageOrders;
            try { brokerageOrders = GetOpenOrders(); }
            catch (Exception err)
            {
                Log.Error(err, "JsBrokerage.Reconcile(): getOpenOrders failed");
                return;
            }
            var leanOpen = _orderProvider?.GetOpenOrders() ?? new List<Order>();
            var knownIds = new HashSet<int>(brokerageOrders.Select(o => o.Id));
            var knownBrokerIds = new HashSet<string>(brokerageOrders.SelectMany(o => o.BrokerId));
            foreach (var order in leanOpen)
            {
                if (knownIds.Contains(order.Id) || order.BrokerId.Any(knownBrokerIds.Contains)) continue;
                Log.Trace($"JsBrokerage.Reconcile(): order {order.Id} is not open at the brokerage any more, cancelling");
                OnOrderEvent(new OrderEvent(order, utcNow, OrderFee.Zero, "Order not found at the brokerage after reconnect") { Status = OrderStatus.Canceled });
            }
            var leanIds = new HashSet<int>(leanOpen.Select(o => o.Id));
            var leanBrokerIds = new HashSet<string>(leanOpen.SelectMany(o => o.BrokerId));
            foreach (var order in brokerageOrders)
            {
                if ((order.Id > 0 && leanIds.Contains(order.Id)) || order.BrokerId.Any(leanBrokerIds.Contains)) continue;
                if (order.Id > 0 && _orderProvider?.GetOrderById(order.Id) != null) continue;
                OnNewBrokerageOrderNotification(new NewBrokerageOrderNotificationEventArgs(order));
            }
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
