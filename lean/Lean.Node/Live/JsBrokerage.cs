using System;
using System.Collections.Generic;
using System.Globalization;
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
using QuantConnect.Util;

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
        // the trade ids of the fills each order has been credited with: a report carrying an id the order has seen is a replay.
        // Kept once the order closes (round 104): a replay after a reconnect can come when the order is already Canceled,
        // where the status alone cannot tell it from a late fill the exchange matched before the cancel; the ids of the last
        // MaxClosedOrdersRemembered closed orders are kept, as LEAN keeps its last 10 000 complete orders
        private readonly Dictionary<int, HashSet<string>> _seenTrades = new();
        private readonly Queue<int> _closedOrders = new();
        private readonly HashSet<int> _closedOrderIds = new();
        private const int MaxClosedOrdersRemembered = 10000;
        private bool _accountChangedIgnoredLogged;
        // the cash sync and the reconciliation without a blocking call (round 100): a request is posted to the transport and
        // the answer comes back as an event, so the loop keeps stepping while the exchange is asked
        private readonly TimeSpan _cashSyncTime;
        private readonly TimeSpan _answerTimeout;
        private bool _cashSyncedToday;
        private DateTime _cashSyncDate;
        private DateTime? _cashSyncRequestedUtc;
        // when the request left, by the wall clock (round 108): the answer is the transport's, which lives in real time, and
        // the engine clock it used to be measured by is the manual clock of a replay, which a data provider moves a minute per
        // step without turning the event loop; five steps then made five "unanswered" attempts of a request a few
        // milliseconds old, and the transaction handler ended the deployment for a cash sync that was never given a chance
        private DateTime? _cashSyncRequestedAt;
        private bool _cashSyncFailed;
        private DateTime? _cashSyncAppliedUtc;
        private Func<TimeSpan> _timeSinceLastFill;
        private DateTime? _reconcileRequestedUtc;
        private DateTime? _reconcileRequestedAt;
        // what the reconciliation credited without a report from the brokerage, per order: the brokerage's own report of
        // those fills may still come (the snapshot was ahead of the events) and must not be counted again
        private readonly Dictionary<int, decimal> _caughtUp = new();
        // the fills the reconciliation credited from a snapshot's fills list without a trade id, per order: a later report of
        // exactly that quantity and price is the brokerage's own account of it
        private readonly Dictionary<int, List<(decimal quantity, decimal price, string tradeId)>> _creditedFills = new();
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
            // LEAN syncs the cash once a day after this New York time (07:45 upstream); both are keys here so that a test can
            // ask for a sync at once; `live-brokerage-cash-synced-at-start` false asks for one on the first step
            _cashSyncTime = TimeSpan.TryParse(Config.Get("live-brokerage-cash-sync-time", "07:45"), out var at) ? at : new TimeSpan(7, 45, 0);
            _cashSyncedToday = Config.GetBool("live-brokerage-cash-synced-at-start", true);
            _cashSyncDate = LiveClock.UtcNow.ConvertFromUtc(TimeZones.NewYork).Date;
            _answerTimeout = TimeSpan.FromMilliseconds(Math.Max(1000, Config.GetInt("live-brokerage-sync-timeout", 60000)));
            Current = this;
            ApplyInfo(Invoke("info"));
        }

        public override bool IsConnected => _connected;

        public override bool AccountInstantlyUpdated => _accountInstantlyUpdated;

        /// <summary>True when the JavaScript brokerage implements lookupSymbols (universe selection through the brokerage)</summary>
        public bool CanLookupSymbols { get; private set; }

        public override void Connect()
        {
            var info = Invoke("connect");
            ApplyInfo(info);
            // connect() returned without throwing: connected, unless the brokerage's own isConnected() says otherwise, in which
            // case the setup handler reports "Unable to connect to brokerage" instead of trading on a link the class denies
            if (info is not JObject answer || answer["connected"] == null || answer["connected"].Type == JTokenType.Null) _connected = true;
            // what the brokerage declared, once in the log (round 105): which of its members the engine will call
            Log.Trace($"JsBrokerage.Connect(): connected {_connected}, providesHistory {_providesHistory}, lookupSymbols {CanLookupSymbols}, reconcileOnReconnect {_reconcileOnReconnect}, lookupOrder {_lookupOrder}, accountInstantlyUpdated {_accountInstantlyUpdated}");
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

        /// <summary>
        /// LEAN's rule (Brokerage.ShouldPerformCashSync) with this brokerage's own state: once a day after the sync time, while
        /// connected, and not while an answer to the last request is still on its way.
        /// </summary>
        public override bool ShouldPerformCashSync(DateTime currentTimeUtc)
        {
            var newYork = currentTimeUtc.ConvertFromUtc(TimeZones.NewYork);
            if (_cashSyncedToday && newYork.Date != _cashSyncDate) _cashSyncedToday = false;
            // upstream looks back ten seconds after a sync: a fill within twenty seconds of it makes the balance it read
            // doubtful, and the sync is done again (Brokerage.PerformCashSync's delayed continuation); here the check runs on
            // the step, which is where everything runs (round 105)
            if (_cashSyncAppliedUtc.HasValue && currentTimeUtc - _cashSyncAppliedUtc.Value >= TimeSpan.FromSeconds(10))
            {
                _cashSyncAppliedUtc = null;
                if (_timeSinceLastFill != null && _timeSinceLastFill() <= TimeSpan.FromSeconds(20))
                {
                    Log.Trace("JsBrokerage.ShouldPerformCashSync(): a fill came within twenty seconds of the cash sync, it is done again");
                    _cashSyncedToday = false;
                }
            }
            if (_cashSyncedToday || newYork.TimeOfDay < _cashSyncTime || !IsConnected) return false;
            // the age of the request is wall clock time: the transport answers in real time, whatever the engine clock does
            return !(_cashSyncRequestedAt.HasValue && DateTime.UtcNow - _cashSyncRequestedAt.Value < _answerTimeout);
        }

        /// <summary>
        /// The cash sync without parking the engine thread: the balance is requested from the transport and applied when the
        /// `cashBalances` event comes (ApplyCashBalances). A request that failed, or never answered within the timeout, is
        /// reported as a failed attempt on the next call, so the transaction handler's attempt counter (five, then a runtime
        /// error) keeps its meaning.
        /// </summary>
        public override bool PerformCashSync(IAlgorithm algorithm, DateTime currentTimeUtc, Func<TimeSpan> getTimeSinceLastFill)
        {
            _timeSinceLastFill = getTimeSinceLastFill;
            var failed = _cashSyncFailed || _cashSyncRequestedUtc.HasValue;
            if (_cashSyncRequestedUtc.HasValue) Log.Error($"JsBrokerage.PerformCashSync(): no answer to the cash balance request of {_cashSyncRequestedUtc:O}, asking again");
            _cashSyncFailed = false;
            _cashSyncRequestedUtc = currentTimeUtc;
            _cashSyncRequestedAt = DateTime.UtcNow;
            Log.Trace("JsBrokerage.PerformCashSync(): cash balance requested (answered by the cashBalances event, the loop is not blocked)");
            try { Invoke("requestCashBalance"); }
            catch (Exception err)
            {
                Log.Error(err, "JsBrokerage.PerformCashSync()");
                _cashSyncRequestedUtc = null;
                _cashSyncRequestedAt = null;
                return false;
            }
            return !failed;
        }

        /// <summary>The answer to PerformCashSync: what Brokerage.PerformCashSync does with the balances, a step later</summary>
        private void ApplyCashBalances(JObject e)
        {
            _cashSyncRequestedUtc = null;
            _cashSyncRequestedAt = null;
            var error = e["error"]?.Value<string>();
            if (!string.IsNullOrEmpty(error) || _algorithm == null)
            {
                Log.Error($"JsBrokerage.PerformCashSync(): the cash balance request failed: {error ?? "no algorithm"}");
                _cashSyncFailed = true;
                return;
            }
            if (_timeSinceLastFill != null && _timeSinceLastFill() <= TimeSpan.FromSeconds(10))
            {
                // LEAN syncs only ten seconds after the last fill: a fill came while the exchange was asked, the balance is stale
                Log.Trace("JsBrokerage.PerformCashSync(): a fill came while the balance was asked, it is asked again later");
                return;
            }
            if (e["balances"] is not JArray balanceList)
            {
                // upstream treats a null from GetCashBalance as "no cash balances available, cash sync not performed", a
                // failed attempt; an answer without a list used to read as an empty account and zero every currency (round 105)
                Log.Error("JsBrokerage.PerformCashSync(): the cash balance request answered without a list, cash sync not performed");
                _cashSyncFailed = true;
                return;
            }
            var balances = balanceList.OfType<JObject>().Select(LiveSnapshots.ParseCashAmount).ToList();
            var portfolio = _algorithm.Portfolio;
            foreach (var balance in balances)
            {
                if (portfolio.CashBook.ContainsKey(balance.Currency)) continue;
                if (!CashAmountUtil.ShouldAddCashBalance(balance, _algorithm.AccountCurrency))
                {
                    Log.Trace($"JsBrokerage.PerformCashSync(): Skipping {balance.Currency} cash because quantity is zero");
                    continue;
                }
                Log.Trace($"JsBrokerage.PerformCashSync(): Unexpected cash found {balance.Currency} {balance.Amount}", true);
                portfolio.SetCash(balance.Currency, balance.Amount, 0);
            }
            var threshold = portfolio.TotalPortfolioValue * 0.02m;
            foreach (var kvp in portfolio.CashBook)
            {
                var cash = kvp.Value;
                var balanceCash = balances.Find(b => b.Currency == cash.Symbol);
                if (balanceCash != default(CashAmount))
                {
                    var delta = cash.Amount - balanceCash.Amount;
                    if (cash.ConversionRate == 0 || Math.Abs(portfolio.CashBook.ConvertToAccountCurrency(delta, cash.Symbol)) > threshold)
                    {
                        Log.Trace($"JsBrokerage.PerformCashSync(): {balanceCash.Currency} Delta: {delta:0.00}", true);
                    }
                    portfolio.CashBook[cash.Symbol].SetAmount(balanceCash.Amount);
                }
                else
                {
                    Log.Trace($"JsBrokerage.PerformCashSync(): {cash.Symbol} was not found in brokerage cash balance, setting the amount to 0", true);
                    portfolio.CashBook[cash.Symbol].SetAmount(0);
                }
            }
            _cashSyncedToday = true;
            _cashSyncDate = LiveClock.UtcNow.ConvertFromUtc(TimeZones.NewYork).Date;
            _cashSyncAppliedUtc = LiveClock.UtcNow;
            Log.Trace("JsBrokerage.PerformCashSync(): cash balance applied");
        }

        public override List<Order> GetOpenOrders()
        {
            var now = LiveClock.UtcNow;
            return ExpectList(Invoke("getOpenOrders"), "getOpenOrders").OfType<JObject>().Select(o => LiveSnapshots.ParseOrder(o, now)).ToList();
        }

        public override List<Holding> GetAccountHoldings()
        {
            return ExpectList(Invoke("getAccountHoldings"), "getAccountHoldings").OfType<JObject>().Select(LiveSnapshots.ParseHolding).ToList();
        }

        public override List<CashAmount> GetCashBalance()
        {
            return ExpectList(Invoke("getCashBalance"), "getCashBalance").OfType<JObject>().Select(LiveSnapshots.ParseCashAmount).ToList();
        }

        /// <summary>
        /// The account calls answer lists; a brokerage that answers nothing (a missing return) is a failed call, which the
        /// setup handler reports as such, never an empty account (round 105; upstream's brokerages return null for the same)
        /// </summary>
        private static JArray ExpectList(JToken answer, string method)
        {
            return answer as JArray ?? throw new InvalidOperationException($"the brokerage's {method}() returned {(answer == null ? "no value" : answer.Type.ToString())} instead of a list");
        }

        /// <summary>
        /// History through the brokerage: the answer is {kind: 'tradeBars'|'quoteBars'|'ticks', exchangeTime, values: number[]} or null
        /// when the brokerage has no data for the request (LEAN then tries the next history provider)
        /// </summary>
        public override IEnumerable<BaseData> GetHistory(QuantConnect.Data.HistoryRequest request)
        {
            // said in the log (round 105): LEAN's HistoryProviderManager swallows a provider's exception without a line, so a
            // history call that fails on the way to the brokerage would otherwise fall through to the data folder unseen
            Log.Trace($"JsBrokerage.GetHistory(): {request.Symbol.Value} {request.Resolution} {request.TickType} {request.StartTimeUtc:O}..{request.EndTimeUtc:O}{(_providesHistory ? string.Empty : " (the brokerage does not provide history, left to the next provider)")}");
            if (!_providesHistory) return null;
            JObject answer;
            try
            {
                answer = Invoke("getHistory", LiveSnapshots.HistoryRequest(request)) as JObject;
            }
            catch (Exception err)
            {
                Log.Error(err, $"JsBrokerage.GetHistory(): the request for {request.Symbol.Value} failed");
                throw;
            }
            if (answer == null) return null;
            // JSON carries no NaN: a missing price became null on the way, which the codec drops as not a number (with a log line)
            var values = (answer["values"] as JArray)?.Select(v => v.Type == JTokenType.Null ? double.NaN : v.Value<double>()).ToArray() ?? Array.Empty<double>();
            var kind = answer["kind"]?.Value<string>() ?? (request.TickType == TickType.Quote ? "quoteBars" : request.Resolution == Resolution.Tick ? "ticks" : "tradeBars");
            return DataCodec.Decode(kind, request.Symbol, request.ExchangeHours.TimeZone, values, answer["exchangeTime"]?.Value<bool>() ?? false, "JsBrokerage.GetHistory()");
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
                    if (!TryParseReport(kind, e, now, out var orderEvent)) break;
                    if (AcceptReport(e, orderEvent)) OnOrderEvent(orderEvent);
                    break;
                }
                case "orderEvents":
                {
                    // one malformed report of a batch is dropped on its own (round 113): the others are as real as ever
                    var accepted = new List<OrderEvent>();
                    foreach (var x in (e["events"] as JArray ?? new JArray()).OfType<JObject>())
                    {
                        if (!TryParseReport(kind, x, now, out var orderEvent)) continue;
                        if (AcceptReport(x, orderEvent)) accepted.Add(orderEvent);
                    }
                    OnOrderEvents(accepted);
                    break;
                }
                case "orderIdChanged":
                {
                    int orderId;
                    try { orderId = e["orderId"] == null ? throw new FormatException("'orderId' is missing") : (int)Number(e, "orderId", 0m); }
                    catch (FormatException err) { Dropped("orderIdChanged report", err.Message, e); break; }
                    OnOrderIdChangedEvent(new BrokerageOrderIdChangedEvent
                    {
                        OrderId = orderId,
                        BrokerId = (e["brokerIds"] as JArray)?.Select(t => t.Value<string>()).ToList() ?? new List<string>(),
                    });
                    break;
                }
                case "accountChanged":
                    if (!_accountInstantlyUpdated && !_accountChangedIgnoredLogged)
                    {
                        // LEAN's transaction handler applies an AccountEvent to the cash book only when the brokerage declares that
                        // its account pushes are instant (BrokerageTransactionHandler.HandleAccountChanged); said once, so that the
                        // author of a brokerage learns why the balances it emits do not move the portfolio
                        _accountChangedIgnoredLogged = true;
                        Log.Trace("JsBrokerage.HandleEvent(): accountChanged events do not change the cash book: LEAN applies them only when the brokerage declares accountInstantlyUpdated = true; until then the balances come from the daily cash sync");
                    }
                    decimal cashBalance;
                    try { cashBalance = e["cashBalance"] == null ? throw new FormatException("'cashBalance' is missing") : Number(e, "cashBalance", 0m); }
                    catch (FormatException err) { Dropped("accountChanged report", err.Message, e); break; }
                    OnAccountChanged(new AccountEvent(e["currency"]?.Value<string>() ?? AccountBaseCurrency ?? Currencies.USD, cashBalance));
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
                    if (_reconcileOnReconnect) RequestReconcile(now);
                    break;
                case "reconcile":
                    ApplyReconcile(e, now);
                    break;
                case "cashBalances":
                    ApplyCashBalances(e);
                    break;
                case "optionAssignment":
                    if (TryParseReport(kind, e, now, out var assignment)) OnOptionPositionAssigned(assignment);
                    break;
                case "delisting":
                    OnDelistingNotification(new DelistingNotificationEventArgs(LiveSnapshots.ParseSymbol(e["symbol"])));
                    break;
                case "newBrokerageOrder":
                {
                    Order order;
                    try { order = LiveSnapshots.ParseOrder(e["order"] as JObject ?? e, now); }
                    catch (FormatException err) { Dropped("newBrokerageOrder report", err.Message, e); break; }
                    OnNewBrokerageOrderNotification(new NewBrokerageOrderNotificationEventArgs(order));
                    break;
                }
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

        /// <summary>See <see cref="LiveSnapshots.Number"/>: a number of a report, refused by name when it is null or not a number</summary>
        private static decimal Number(JObject e, string key, decimal fallback) => LiveSnapshots.Number(e, key, fallback);

        /// <summary>
        /// A report that cannot be read is dropped and said so, once in the engine log and once to the strategy (a Warning of
        /// the brokerage: the message handler writes it to the algorithm log and hands it to OnBrokerageMessage). A fill that
        /// does not reach LEAN leaves the order open here while it is done at the venue, so the author of the brokerage must hear.
        /// </summary>
        private void Dropped(string what, string reason, JObject e)
        {
            var text = $"JsBrokerage.HandleEvent(): {what} dropped: {reason}: {e.ToString(Newtonsoft.Json.Formatting.None)}";
            Log.Error(text);
            OnMessage(new BrokerageMessageEvent(BrokerageMessageType.Warning, "MalformedReport", text));
        }

        /// <summary>ParseOrderEvent, with a malformed report dropped by name instead of thrown out of the whole event (round 113)</summary>
        private bool TryParseReport(string kind, JObject e, DateTime utcNow, out OrderEvent orderEvent)
        {
            try
            {
                orderEvent = ParseOrderEvent(e, utcNow);
                return true;
            }
            catch (Exception err)
            {
                orderEvent = null;
                var reason = err is FormatException ? err.Message : $"{err.GetType().Name}: {err.Message}";
                Dropped($"{kind} report of order {e["orderId"]?.ToString(Newtonsoft.Json.Formatting.None) ?? "?"}", reason, e);
                return false;
            }
        }

        /// <summary>
        /// The checks that need the report itself (round 98): a fill with a `tradeId` the order has already been credited with is
        /// a repeated report (a replay after a reconnect) and is dropped, which the status alone cannot tell for an order still
        /// open; a cumulative quantity that has not moved is a repeated report unless it carries a new status.
        /// </summary>
        private bool AcceptReport(JObject e, OrderEvent orderEvent)
        {
            var isFill = orderEvent.Status == OrderStatus.Filled || orderEvent.Status == OrderStatus.PartiallyFilled;
            var tradeId = e["tradeId"]?.Value<string>();
            if (isFill && !string.IsNullOrEmpty(tradeId) && !SeeTrade(orderEvent.OrderId, tradeId))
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
            if (isFill && !Has(e, "cumulativeFillQuantity") && orderEvent.FillQuantity != 0m && _creditedFills.TryGetValue(orderEvent.OrderId, out var credited))
            {
                // the brokerage's own report of a fill the reconciliation credited: the same quantity and price (within a tick: a
                // snapshot and a report of one exchange round differently), when at least one side has no id (two ids that differ
                // are two fills, however alike: an iceberg fills in equal parts at one price); a new fill of another price is told
                // apart and applied with its own price and time
                var tolerance = PriceTolerance(orderEvent.Symbol, orderEvent.FillPrice);
                var index = credited.FindIndex(f => f.quantity == orderEvent.FillQuantity && Math.Abs(f.price - orderEvent.FillPrice) <= tolerance
                    && (f.tradeId == null || string.IsNullOrEmpty(tradeId)));
                if (index >= 0)
                {
                    if (!string.IsNullOrEmpty(tradeId)) SeeTrade(orderEvent.OrderId, tradeId);
                    credited.RemoveAt(index);
                    if (credited.Count == 0) _creditedFills.Remove(orderEvent.OrderId);
                    if (_caughtUp.TryGetValue(orderEvent.OrderId, out var left)) { left -= orderEvent.FillQuantity; if (left == 0m) _caughtUp.Remove(orderEvent.OrderId); else _caughtUp[orderEvent.OrderId] = left; }
                    Log.Trace($"JsBrokerage.AcceptReport(): the report of a fill of {orderEvent.FillQuantity} @ {orderEvent.FillPrice} for order {orderEvent.OrderId} matches one the reconciliation credited, ignored");
                    var order = _orderProvider?.GetOrderById(orderEvent.OrderId);
                    if (orderEvent.Status != OrderStatus.Filled || order == null || order.Status.IsClosed()) return false;
                    orderEvent.FillQuantity = 0m;
                }
            }
            if (isFill && !Has(e, "cumulativeFillQuantity") && orderEvent.FillQuantity != 0m && string.IsNullOrEmpty(tradeId)
                && _caughtUp.TryGetValue(orderEvent.OrderId, out var remaining) && remaining != 0m && Math.Sign(remaining) == Math.Sign(orderEvent.FillQuantity))
            {
                // an anonymous report that matches no credited fill, for an order the reconciliation credited without a report:
                // the safety net against a doubled position is absorption by quantity, whatever the credit came from (a rounding
                // mismatch between a snapshot and a report must cost at most the order of two fills, never a position). A report
                // with an id the order has not seen is a new fill by its identity and is never absorbed
                // an incremental report of a fill the reconciliation already credited (a cumulative one needs nothing: its
                // increment is taken from the ticket, which holds the credit)
                var absorbed = Math.Min(Math.Abs(remaining), Math.Abs(orderEvent.FillQuantity)) * Math.Sign(remaining);
                remaining -= absorbed;
                if (remaining == 0m) _caughtUp.Remove(orderEvent.OrderId); else _caughtUp[orderEvent.OrderId] = remaining;
                // the credit is spent: the signatures of what the reconciliation credited shrink with it (round 110). They used
                // to stand whole while the quantity was absorbed in parts, so that a later new fill of the same quantity and
                // price as the credit (the rest of a limit order filling at its price, after the exchange replayed the credited
                // fill as two executions) matched the stale signature and was applied with no quantity: the order closed
                // Filled with half of it on the ticket while the exchange held all of it
                SpendCredit(orderEvent.OrderId, absorbed);
                orderEvent.FillQuantity -= absorbed;
                Log.Trace($"JsBrokerage.AcceptReport(): {absorbed} of the fill report for order {orderEvent.OrderId} absorbed, the reconciliation had credited it");
                if (orderEvent.FillQuantity == 0m)
                {
                    var order = _orderProvider?.GetOrderById(orderEvent.OrderId);
                    // nothing new in it, unless it closes an order the reconciliation left partially filled
                    if (orderEvent.Status != OrderStatus.Filled || order == null || order.Status.IsClosed()) return false;
                }
            }
            if (!Accept(orderEvent)) return false;
            if (orderEvent.Status.IsClosed()) RememberClosed(orderEvent.OrderId);
            return true;
        }

        /// <summary>
        /// Takes `absorbed` off the signatures of the fills the reconciliation credited to an order, oldest first, keeping the
        /// invariant that the signatures add up to what the order still carries as a credit (_caughtUp)
        /// </summary>
        private void SpendCredit(int orderId, decimal absorbed)
        {
            if (!_creditedFills.TryGetValue(orderId, out var signatures)) return;
            var left = absorbed;
            for (var i = 0; i < signatures.Count && left != 0m;)
            {
                var (quantity, price, tradeId) = signatures[i];
                if (Math.Sign(quantity) != Math.Sign(left)) { i++; continue; }
                var take = Math.Min(Math.Abs(quantity), Math.Abs(left)) * Math.Sign(left);
                left -= take;
                if (take == quantity) signatures.RemoveAt(i);
                else { signatures[i] = (quantity - take, price, tradeId); i++; }
            }
            if (signatures.Count == 0) _creditedFills.Remove(orderId);
        }

        /// <summary>Records a trade id of an order; false when the order had already seen it (a replayed report)</summary>
        private bool SeeTrade(int orderId, string tradeId)
        {
            if (!_seenTrades.TryGetValue(orderId, out var ids)) _seenTrades[orderId] = ids = new HashSet<string>();
            return ids.Add(tradeId);
        }

        private bool HasSeenTrade(int orderId, string tradeId)
        {
            return _seenTrades.TryGetValue(orderId, out var ids) && ids.Contains(tradeId);
        }

        /// <summary>
        /// A closed order keeps what it has seen (its trade ids, the fills the reconciliation credited): a replay of one of its
        /// fills after a reconnect is dropped by its id, or matched to a credit, instead of being applied as a late fill. The
        /// memory of the oldest closed orders goes once more than MaxClosedOrdersRemembered have closed.
        /// </summary>
        private void RememberClosed(int orderId)
        {
            if (!_closedOrderIds.Add(orderId)) return;
            _closedOrders.Enqueue(orderId);
            while (_closedOrders.Count > MaxClosedOrdersRemembered)
            {
                var forgotten = _closedOrders.Dequeue();
                _closedOrderIds.Remove(forgotten);
                _seenTrades.Remove(forgotten);
                _caughtUp.Remove(forgotten);
                _creditedFills.Remove(forgotten);
            }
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
                case OrderStatus.Canceled:
                case OrderStatus.Invalid:
                    // a cancel the exchange acknowledged after it had matched the order, or a replayed one (round 110): LEAN's handler
                    // sets the status a report carries on a filled order (it guards Invalid alone), and a strategy that re-enters when
                    // its order shows Canceled would double a position that stands on the ticket
                    if (order.Status == orderEvent.Status)
                    {
                        Log.Trace($"JsBrokerage.Accept(): {orderEvent.Status} reported again for order {orderEvent.OrderId}, ignored");
                        return false;
                    }
                    Log.Error($"JsBrokerage.Accept(): stale {orderEvent.Status} report for order {orderEvent.OrderId}, already {order.Status}, ignored: {orderEvent}");
                    return false;
                default:
                    return true;
            }
        }

        /// <summary>
        /// After a reconnect: the transport is asked to gather the brokerage's open orders, the state of every LEAN order gone
        /// from them (`getOrders`, at most 200) and the positions, without parking the engine thread; the answer comes back as
        /// the `reconcile` event (ApplyReconcile). Enabled by the brokerage (reconcileOnReconnect).
        /// </summary>
        private void RequestReconcile(DateTime utcNow)
        {
            // measured by the wall clock, as the cash sync's request is (round 108): the transport gathers the answer in real time
            if (_reconcileRequestedAt.HasValue && DateTime.UtcNow - _reconcileRequestedAt.Value < _answerTimeout)
            {
                Log.Trace("JsBrokerage.Reconcile(): a reconciliation is already in progress");
                return;
            }
            _reconcileRequestedUtc = utcNow;
            _reconcileRequestedAt = DateTime.UtcNow;
            var leanOpen = _orderProvider?.GetOpenOrders() ?? new List<Order>();
            Log.Trace($"JsBrokerage.Reconcile(): requested for {leanOpen.Count} open order(s) of LEAN (answered by the reconcile event, the loop is not blocked)");
            try { Invoke("reconcile", new JObject { ["orders"] = new JArray(leanOpen.Select(LiveSnapshots.Order)) }); }
            catch (Exception err)
            {
                Log.Error(err, "JsBrokerage.Reconcile(): the request failed");
                _reconcileRequestedUtc = null;
                _reconcileRequestedAt = null;
            }
        }

        /// <summary>
        /// The answer of the transport: one of LEAN's open orders still open at the brokerage has the fills reported while the
        /// link was down caught up from its `filledQuantity`; one gone from them is brought to the state `getOrders` found
        /// (filled while the link was down, or cancelled), and cancelled when nothing is known about it; brokerage orders unknown
        /// to LEAN are reported through NewBrokerageOrderNotification (the message handler decides); the positions are compared
        /// and a difference is a Warning to the strategy. An order placed after the request is left alone.
        /// </summary>
        private void ApplyReconcile(JObject e, DateTime utcNow)
        {
            _reconcileRequestedUtc = null;
            _reconcileRequestedAt = null;
            var error = e["error"]?.Value<string>();
            if (!string.IsNullOrEmpty(error))
            {
                Log.Error($"JsBrokerage.Reconcile(): getOpenOrders failed: {error}");
                return;
            }
            List<(Order order, JObject json)> brokerageOrders;
            try { brokerageOrders = (e["openOrders"] as JArray ?? new JArray()).OfType<JObject>().Select(o => (order: LiveSnapshots.ParseOrder(o, utcNow), json: o)).ToList(); }
            catch (FormatException err)
            {
                // an open list with a snapshot that cannot be read says nothing certain about what is open (round 113): an order
                // missing from what was read would be cancelled in LEAN while it rests at the venue, so nothing is reconciled
                var text = $"JsBrokerage.Reconcile(): the open orders of the brokerage cannot be read, nothing is reconciled: {err.Message}";
                Log.Error(text);
                OnMessage(new BrokerageMessageEvent(BrokerageMessageType.Warning, "reconcile", text));
                return;
            }
            var asked = new HashSet<int>((e["asked"] as JArray ?? new JArray()).Select(t => t.Value<int>()));
            var lookedUp = new Dictionary<int, JObject>();
            foreach (var item in (e["lookedUp"] as JArray ?? new JArray()).OfType<JObject>())
            {
                if (item["order"] is JObject found) lookedUp[item["id"].Value<int>()] = found;
            }
            var skipped = e["skipped"]?.Value<int>() ?? 0;
            if (skipped > 0)
            {
                OnMessage(new BrokerageMessageEvent(BrokerageMessageType.Warning, "reconcile", $"{skipped} open order(s) of LEAN not open at the brokerage were not looked up (only {lookedUp.Count} were) and are cancelled unverified"));
            }
            // the transport's lookup of the orders gone from the open list failed (review of round 110): nothing is known about
            // them, which is not the same as the exchange having lost them. Marked Canceled in LEAN while the exchange had filled
            // them (a dark fill) or still worked them, the position stood on the account and not on the books; they stay as they
            // are until the brokerage reports them or the next reconciliation reads them
            var lookupFailed = e["lookupFailed"]?.Value<string>();
            var unverified = new List<int>();
            var leanOpen = _orderProvider?.GetOpenOrders() ?? new List<Order>();
            foreach (var order in leanOpen)
            {
                if (!asked.Contains(order.Id)) continue;
                var match = brokerageOrders.FirstOrDefault(b => b.order.Id == order.Id || b.order.BrokerId.Any(order.BrokerId.Contains));
                if (match.order != null)
                {
                    CatchUp(order, match.json, utcNow, "still open at the brokerage after the reconnect");
                    continue;
                }
                if (lookedUp.TryGetValue(order.Id, out var found))
                {
                    CatchUp(order, found, utcNow, "looked up at the brokerage after the reconnect");
                    continue;
                }
                if (!string.IsNullOrEmpty(lookupFailed))
                {
                    Log.Trace($"JsBrokerage.Reconcile(): order {order.Id} is not open at the brokerage any more and the lookup failed, left as it is");
                    unverified.Add(order.Id);
                    continue;
                }
                Log.Trace($"JsBrokerage.Reconcile(): order {order.Id} is not open at the brokerage any more, cancelling");
                OnOrderEvent(new OrderEvent(order, utcNow, OrderFee.Zero, "Order not found at the brokerage after reconnect") { Status = OrderStatus.Canceled });
            }
            if (unverified.Count > 0)
            {
                var plural = unverified.Count > 1;
                OnMessage(new BrokerageMessageEvent(BrokerageMessageType.Warning, "reconcile", $"order{(plural ? "s" : string.Empty)} {string.Join(", ", unverified)} {(plural ? "are" : "is")} not open at the brokerage and could not be looked up ({lookupFailed}); nothing is cancelled: the brokerage's own report or the next reconciliation settles {(plural ? "them" : "it")}"));
            }
            var leanIds = new HashSet<int>(leanOpen.Select(o => o.Id));
            var leanBrokerIds = new HashSet<string>(leanOpen.SelectMany(o => o.BrokerId));
            foreach (var (order, _) in brokerageOrders)
            {
                if ((order.Id > 0 && leanIds.Contains(order.Id)) || order.BrokerId.Any(leanBrokerIds.Contains)) continue;
                if (order.Id > 0 && _orderProvider?.GetOrderById(order.Id) is { } known)
                {
                    // LEAN closed it (a cancel acknowledged, a fill applied) and the brokerage still works it, a cancel lost at the
                    // exchange: said to the strategy (round 110; it used to be skipped without a word). A fill of it is applied as a
                    // late fill (Accept), and the kill switch cancels what the venue lists
                    OnMessage(new BrokerageMessageEvent(BrokerageMessageType.Warning, "reconcile", $"order {order.Id} is {known.Status} in LEAN but open at the brokerage ({string.Join(",", order.BrokerId)}); a fill of it is applied as a late fill, the cancel is not repeated here"));
                    continue;
                }
                OnNewBrokerageOrderNotification(new NewBrokerageOrderNotificationEventArgs(order));
            }
            var holdingsError = e["holdingsError"]?.Value<string>();
            if (!string.IsNullOrEmpty(holdingsError)) Log.Error($"JsBrokerage.Reconcile(): getAccountHoldings failed: {holdingsError}");
            else if (e["holdings"] is JArray holdings)
            {
                // a holding that cannot be read is left out of the comparison by name (round 113); the others are compared
                var parsed = new List<Holding>();
                foreach (var holding in holdings.OfType<JObject>())
                {
                    try { parsed.Add(LiveSnapshots.ParseHolding(holding)); }
                    catch (FormatException err)
                    {
                        var text = $"JsBrokerage.Reconcile(): {err.Message}; the position is left out of the comparison";
                        Log.Error(text);
                        OnMessage(new BrokerageMessageEvent(BrokerageMessageType.Warning, "reconcile", text));
                    }
                }
                CompareHoldings(parsed);
            }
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
            var filled = Has(snapshot, "filledQuantity") ? Number(snapshot, "filledQuantity", 0m) : status == OrderStatus.Filled ? order.Quantity : filledSoFar;
            var brokerIds = (snapshot["brokerIds"] as JArray)?.Select(t => t.Value<string>()).Where(x => !string.IsNullOrEmpty(x)).ToList();
            if (brokerIds != null && brokerIds.Count > 0 && !order.BrokerId.SequenceEqual(brokerIds))
            {
                OnOrderIdChangedEvent(new BrokerageOrderIdChangedEvent { OrderId = order.Id, BrokerId = brokerIds });
            }
            var delta = filled - filledSoFar;
            if (delta != 0m && Math.Sign(delta) == Math.Sign(order.Quantity) && snapshot["fills"] is JArray fills && fills.Count > 0)
            {
                // the snapshot names the fills: each one beyond what LEAN holds is credited with its own price and time, its
                // trade id (or its quantity and price) remembered, so the brokerage's later report of it is told from a new fill
                if (CatchUpFromFills(order, fills, filledSoFar, filled, status, utcNow, context)) return;
                delta = filled - (_orderProvider?.GetOrderTicket(order.Id)?.QuantityFilled ?? filledSoFar);
            }
            if (delta != 0m && Math.Sign(delta) != Math.Sign(order.Quantity))
            {
                // the brokerage reported fills since the snapshot was taken and LEAN applied them: the snapshot is behind, and
                // applying its difference would take the position back
                Log.Trace($"JsBrokerage.Reconcile(): order {order.Id}: LEAN is ahead of the snapshot ({filledSoFar} filled against {filled} in it), nothing to catch up");
                return;
            }
            if (delta != 0m)
            {
                var average = Has(snapshot, "averageFillPrice") ? Number(snapshot, "averageFillPrice", 0m) : 0m;
                var previousAverage = ticket?.AverageFillPrice ?? 0m;
                var price = average != 0m ? (average * filled - previousAverage * filledSoFar) / delta : order.Price;
                var priceNote = string.Empty;
                if (price == 0m)
                {
                    // a market order carries no price of its own and the snapshot gave no average (round 110): the market price
                    // stands in for the fill; at 0 the position went on the books for nothing and the cash stayed where it was
                    price = MarketPrice(order.Symbol);
                    priceNote = "; the fill price is not known, the market price stands in";
                }
                var fillStatus = status == OrderStatus.Filled || Math.Abs(filled) >= Math.Abs(order.Quantity) ? OrderStatus.Filled : OrderStatus.PartiallyFilled;
                var text = $"order {order.Id} filled {delta} @ {price} while the link was down ({context}); the fee is not known{priceNote}";
                Log.Trace($"JsBrokerage.Reconcile(): {text}");
                OnMessage(new BrokerageMessageEvent(BrokerageMessageType.Warning, "reconcile", text));
                _caughtUp[order.Id] = (_caughtUp.TryGetValue(order.Id, out var credited) ? credited : 0m) + delta;
                if (!_creditedFills.TryGetValue(order.Id, out var signatures)) _creditedFills[order.Id] = signatures = new List<(decimal, decimal, string)>();
                signatures.Add((delta, price, null));
                OnOrderEvent(new OrderEvent(order, utcNow, OrderFee.Zero, $"Fill caught up by the reconciliation ({context})") { Status = fillStatus, FillQuantity = delta, FillPrice = price });
                if (fillStatus == OrderStatus.Filled) return;
            }
            if (status == OrderStatus.Canceled || status == OrderStatus.Invalid)
            {
                Log.Trace($"JsBrokerage.Reconcile(): order {order.Id} is {status} at the brokerage ({context})");
                OnOrderEvent(new OrderEvent(order, utcNow, OrderFee.Zero, $"Order {status} at the brokerage ({context})") { Status = status });
            }
        }

        /// <summary>
        /// Credits the fills of a snapshot's fills list that LEAN does not hold yet (in their order, the first ones being what
        /// LEAN already applied), each with its own quantity, price and time. A fill with a trade id LEAN has seen is skipped,
        /// and the ids of the credited ones are remembered; a credited fill without an id is remembered by quantity and price.
        /// Returns true when the order ended Filled.
        /// </summary>
        private bool CatchUpFromFills(Order order, JArray fills, decimal filledSoFar, decimal filled, OrderStatus status, DateTime utcNow, string context)
        {
            var running = 0m;
            var creditedTotal = 0m;
            foreach (var fill in fills.OfType<JObject>())
            {
                var quantity = Has(fill, "quantity") ? Number(fill, "quantity", 0m) : 0m;
                if (quantity == 0m) continue;
                var tradeId = fill["tradeId"]?.Value<string>();
                var before = running;
                running += quantity;
                if (!string.IsNullOrEmpty(tradeId) && HasSeenTrade(order.Id, tradeId)) continue; // reported and applied
                // what lies within the quantity LEAN already holds was applied without an id (or before this deployment)
                var alreadyHeld = Math.Max(0m, Math.Min(Math.Abs(running), Math.Abs(filledSoFar)) - Math.Abs(before));
                var credit = (Math.Abs(quantity) - alreadyHeld) * Math.Sign(quantity);
                if (credit == 0m) continue;
                var price = Has(fill, "price") ? Number(fill, "price", 0m) : order.Price;
                var time = LiveSnapshots.FromUnixMs(fill["time"], utcNow);
                var fee = Has(fill, "fee") ? Number(fill, "fee", 0m) : 0m;
                var orderFee = fee == 0m ? OrderFee.Zero : new OrderFee(new CashAmount(fee, fill["feeCurrency"]?.Value<string>() ?? AccountBaseCurrency ?? Currencies.USD));
                creditedTotal += credit;
                var held = (_orderProvider?.GetOrderTicket(order.Id)?.QuantityFilled ?? filledSoFar) + credit;
                var fillStatus = Math.Abs(held) >= Math.Abs(order.Quantity) ? OrderStatus.Filled : OrderStatus.PartiallyFilled;
                if (!string.IsNullOrEmpty(tradeId)) SeeTrade(order.Id, tradeId);
                // the signature serves a report of this fill that carries no id (an execution list with ids, a stream without)
                if (!_creditedFills.TryGetValue(order.Id, out var signatures)) _creditedFills[order.Id] = signatures = new List<(decimal, decimal, string)>();
                signatures.Add((credit, price, string.IsNullOrEmpty(tradeId) ? null : tradeId));
                _caughtUp[order.Id] = (_caughtUp.TryGetValue(order.Id, out var soFar) ? soFar : 0m) + credit;
                var text = $"order {order.Id} filled {credit} @ {price} while the link was down ({context}){(fee == 0m ? "; the fee is not known" : string.Empty)}";
                Log.Trace($"JsBrokerage.Reconcile(): {text}");
                OnMessage(new BrokerageMessageEvent(BrokerageMessageType.Warning, "reconcile", text));
                OnOrderEvent(new OrderEvent(order, time, orderFee, $"Fill caught up by the reconciliation ({context})") { Status = fillStatus, FillQuantity = credit, FillPrice = price });
                if (fillStatus == OrderStatus.Filled) return true;
            }
            return creditedTotal != 0m && Math.Abs(filledSoFar + creditedTotal) >= Math.Abs(order.Quantity) && status == OrderStatus.Filled;
        }

        /// <summary>The security's current price, 0 when the algorithm does not hold the security</summary>
        private decimal MarketPrice(Symbol symbol)
        {
            return symbol != null && _algorithm != null && _algorithm.Securities.TryGetValue(symbol, out var security) ? security.Price : 0m;
        }

        /// <summary>One tick of the security (its minimum price variation), or a millionth of the price when the security is not known</summary>
        private decimal PriceTolerance(Symbol symbol, decimal price)
        {
            var tick = 0m;
            if (symbol != null && _algorithm != null && _algorithm.Securities.TryGetValue(symbol, out var security)) tick = security.SymbolProperties?.MinimumPriceVariation ?? 0m;
            return Math.Max(tick, Math.Abs(price) * 0.000001m);
        }

        /// <summary>The brokerage's positions against the algorithm's after a reconnect: a difference is a Warning to the strategy</summary>
        private void CompareHoldings(List<Holding> holdings)
        {
            if (_algorithm == null) return;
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
            var orderId = (int)Number(e, "orderId", 0m);
            var status = Enum.TryParse<OrderStatus>(e["status"]?.Value<string>() ?? "None", true, out var parsedStatus) ? parsedStatus
                : throw new FormatException($"'status' is not an order status: {e["status"]?.ToString(Newtonsoft.Json.Formatting.None)}");
            var time = LiveSnapshots.FromUnixMs(e["time"], utcNow);
            // a null fee is no fee (a brokerage without fee information); a null price or quantity is a report that cannot be read
            var fee = Has(e, "fee") ? Number(e, "fee", 0m) : 0m;
            var feeCurrency = e["feeCurrency"]?.Value<string>() ?? AccountBaseCurrency ?? Currencies.USD;
            var orderFee = fee == 0m ? OrderFee.Zero : new OrderFee(new CashAmount(fee, feeCurrency));
            var message = e["message"]?.Value<string>() ?? string.Empty;
            var fillPrice = Number(e, "fillPrice", 0m);
            var fillQuantity = Number(e, "fillQuantity", 0m);
            if (Has(e, "cumulativeFillQuantity") && !Has(e, "fillQuantity"))
            {
                // the exchange reports what has filled so far (round 98): the increment over what LEAN has credited is the fill,
                // and the price of that increment follows from the average fill prices when the report carries one
                var ticket = orderId > 0 ? _orderProvider?.GetOrderTicket(orderId) : null;
                var cumulative = Number(e, "cumulativeFillQuantity", 0m);
                var filledSoFar = ticket?.QuantityFilled ?? 0m;
                fillQuantity = cumulative - filledSoFar;
                if (fillPrice == 0m && fillQuantity != 0m && Has(e, "averageFillPrice"))
                {
                    var average = Number(e, "averageFillPrice", 0m);
                    var previousAverage = ticket?.AverageFillPrice ?? 0m;
                    fillPrice = (average * cumulative - previousAverage * filledSoFar) / fillQuantity;
                }
            }
            var brokerIds = (e["brokerIds"] as JArray)?.Select(t => t.Value<string>()).Where(x => !string.IsNullOrEmpty(x)).ToList();

            var order = orderId > 0 ? _orderProvider?.GetOrderById(orderId) : null;
            if (order == null && _orderProvider != null && brokerIds != null && brokerIds.Count > 0)
            {
                // the brokerage knows the order by its own ids only: one open at the brokerage before the deployment, which LEAN
                // gave an id of its own at start (BrokerageTransactionHandler.AddOpenOrder), or a report sent before the brokerage
                // learnt the LEAN id. Found through the broker ids, as LEAN's own brokerages find their orders (round 104)
                order = brokerIds.Select(id => _orderProvider.GetOrdersByBrokerageId(id)?.FirstOrDefault()).FirstOrDefault(o => o != null);
                if (order != null)
                {
                    Log.Trace($"JsBrokerage.ParseOrderEvent(): the {status} report for brokerage id(s) {string.Join(",", brokerIds)} is order {order.Id} of LEAN");
                    orderId = order.Id;
                    if (Has(e, "cumulativeFillQuantity") && !Has(e, "fillQuantity"))
                    {
                        // the increment was computed against no ticket: again, against the order's
                        var ticket = _orderProvider.GetOrderTicket(order.Id);
                        var cumulative = Number(e, "cumulativeFillQuantity", 0m);
                        var filledSoFar = ticket?.QuantityFilled ?? 0m;
                        fillQuantity = cumulative - filledSoFar;
                        if (fillPrice == 0m && fillQuantity != 0m && Has(e, "averageFillPrice"))
                        {
                            var average = Number(e, "averageFillPrice", 0m);
                            var previousAverage = ticket?.AverageFillPrice ?? 0m;
                            fillPrice = (average * cumulative - previousAverage * filledSoFar) / fillQuantity;
                        }
                    }
                }
            }
            if (order != null)
            {
                if (brokerIds != null && brokerIds.Count > 0 && !order.BrokerId.SequenceEqual(brokerIds))
                {
                    OnOrderIdChangedEvent(new BrokerageOrderIdChangedEvent { OrderId = order.Id, BrokerId = brokerIds });
                }
                if ((status == OrderStatus.Filled || status == OrderStatus.PartiallyFilled) && fillQuantity != 0m && fillPrice <= 0m)
                {
                    // a fill without a price (the brokerage left fillPrice out, or reported a cumulative quantity without an
                    // average): applied at 0, LEAN's portfolio model took the position on the books for nothing and left the
                    // cash where it was, and the equity and every statistic after it were wrong while the deployment went on.
                    // The position is the truth of the report, so the fill is applied at the security's market price and the
                    // strategy is warned; when no price is known at all the report is dropped by name (TryParseReport)
                    var market = MarketPrice(order.Symbol);
                    if (market <= 0m) throw new FormatException($"'fillPrice' is missing on a fill of {fillQuantity} and no market price of {order.Symbol.Value} is known");
                    var text = $"JsBrokerage.ParseOrderEvent(): the {status} report of order {order.Id} carries a fill of {fillQuantity} without a price; the market price {market} stands in: {e.ToString(Newtonsoft.Json.Formatting.None)}";
                    Log.Error(text);
                    OnMessage(new BrokerageMessageEvent(BrokerageMessageType.Warning, "MissingFillPrice", text));
                    fillPrice = market;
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
