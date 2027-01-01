/**
 * Live trading surface of quantlean: data providers (phase 7) feed the engine with ticks/bars; JavaScript brokerages
 * (LeanBrokerage, phase 8) execute orders and report account/order events. `import { LeanDataProvider, LeanBrokerage } from
 * 'quantlean/live'` inside a strategy workspace resolves to this module (the ClientLoader aliases it, the package exports it as `./live`).
 */

/** A data stream the algorithm subscribed to (one SubscriptionDataConfig of LEAN) */
export interface LiveSubscription {
  /** LEAN security identifier, e.g. "SPY R735QTJ8XC9X" — the key for push* calls */
  id: string;
  /** ticker */
  value: string;
  market: string;
  securityType: 'Equity' | 'Forex' | 'Cfd' | 'Future' | 'Option' | 'Crypto' | 'Index' | 'IndexOption' | 'FutureOption' | 'CryptoFuture' | 'Base' | string;
  resolution: 'Tick' | 'Second' | 'Minute' | 'Hour' | 'Daily';
  tickType: 'Trade' | 'Quote' | 'OpenInterest';
  /** LEAN data type name: TradeBar, QuoteBar, Tick, ... */
  dataType: string;
  /** IANA time zone of the exchange (bars are time stamped in it) */
  exchangeTimeZone: string;
  dataTimeZone: string;
  extendedMarketHours: boolean;
  /**
   * true for a stream LEAN subscribes for itself (the underlying of an option, the benchmark) next to the user's own; two
   * subscriptions of one symbol and shape can differ in this alone, and an unsubscribe names which of the two goes
   */
  isInternalFeed?: boolean;
  /** whether LEAN fills this stream forward (a property of the subscription, not of the data the provider pushes) */
  fillForward?: boolean;
  /**
   * Where LEAN keeps this stream in a data folder: the zip path relative to the folder and the csv entry name, with the
   * calendar day (yyyyMMdd) as "{date}" where the layout has one, e.g. "option/usa/minute/goog/{date}_quote_american.zip" and
   * "{date}_goog_minute_quote_american_call_7525000_20151224.csv"; a replay provider reads any asset class with them
   */
  dataPath: string;
  dataEntry: string;
  /** the factor the csv prices of this stream are scaled by: 10000 for equities and equity options, 1 otherwise */
  priceScale: number;
}

/** Date, epoch milliseconds or ISO string */
export type TimeInput = Date | number | string;

export interface TradeBarInput {
  /** start of the bar */
  time: TimeInput;
  /** bar period in ms (default: the engine's push default, 60 000) */
  period?: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export interface BarSide { open: number; high: number; low: number; close: number }

export interface QuoteBarInput {
  time: TimeInput;
  period?: number;
  bid?: BarSide;
  lastBidSize?: number;
  ask?: BarSide;
  lastAskSize?: number;
}

export interface TickInput {
  time: TimeInput;
  type?: 'trade' | 'quote' | 'openInterest' | 0 | 1 | 2;
  /** last price (trade) or open interest */
  price?: number;
  quantity?: number;
  bidPrice?: number;
  bidSize?: number;
  askPrice?: number;
  askSize?: number;
}

export interface PushOptions {
  /** times are the exchange wall clock encoded as UTC (Date.UTC(y, m, d, h, mi)) instead of UTC instants */
  exchangeTime?: boolean;
  /** default bar period in ms for bars without `period` */
  periodMs?: number;
}

/** Engine state reported after every step */
export interface LiveState {
  running: boolean;
  finished: boolean;
  status: string | null;
  steps: number;
  hasRuntimeError: boolean;
  error: string | null;
  utcTime: string;
  manualClock: boolean;
  algorithmId: string | null;
  pendingCommands: number;
  dataPoints: number;
  subscriptions: Array<{ id: string; value: string; market: string; securityType: string; exchangeTimeZone: string }>;
}

/** The engine handle given to data providers */
export interface LiveEngine {
  /** the workspace data folder (LEAN layout) */
  readonly dataFolder: string;
  /** the engine configuration (config file of the run) */
  readonly config: Record<string, any>;
  readonly state: LiveState | null;
  /** manual clock: moves the engine time (scheduled events, bar emission and warmup frontier follow it) */
  setTime(time: TimeInput): void;
  /** one engine step now (manual clock: after pushing the data ending at the current time) */
  step(): LiveState;
  /** asks the algorithm to stop (onEndOfAlgorithm, final results) */
  stop(): void;
  /** pushes trade bars of a subscribed symbol id; returns the number of bars accepted */
  pushTradeBars(symbolId: string, bars: TradeBarInput[], options?: PushOptions): number;
  pushQuoteBars(symbolId: string, bars: QuoteBarInput[], options?: PushOptions): number;
  /** a point with a value that is not a finite number (a NaN price, an infinite time) is dropped with an engine log line naming it; the rest of the push goes through */
  pushTicks(symbolId: string, ticks: TickInput[], options?: Pick<PushOptions, 'exchangeTime'>): number;
  /** queues a LEAN command ({"$type": "QuantConnect.Commands.LiquidateCommand, QuantConnect.Common", ...}) or an onCommand payload */
  command(json: string | object): void;
  /** writes a line to the deployment log */
  log(message: string): void;
}

/**
 * Base class of live data providers. Subclass it in `modules/<name>.data.ts` and pass `--data-provider-live <name>`.
 *   clock 'real' (default): push data as it arrives, the driver steps the engine every `live-step-interval` ms.
 *   clock 'manual': the provider owns time (replays): engine.setTime(t) → push data ending at t → engine.step().
 */
export class LeanDataProvider {
  clock: 'real' | 'manual';
  engine: LiveEngine;
  /** active subscriptions by symbol id (several configs share a symbol: trade + quote, resolutions) */
  subscriptions: Map<string, LiveSubscription[]>;
  /** before the engine starts (set the manual clock here) */
  initialize(engine: LiveEngine): void | Promise<void>;
  /** the algorithm subscribed to a stream; the default implementation records it and calls onSubscribe */
  subscribe(config: LiveSubscription): void;
  unsubscribe(config: LiveSubscription): void;
  onSubscribe?(config: LiveSubscription): void;
  onUnsubscribe?(config: LiveSubscription): void;
  /**
   * the engine started and the initial subscriptions were announced: start streaming. It may be async and may stay pending
   * for as long as the provider streams: the engine does not wait for it to settle (a rejection ends the deployment with the
   * error), and ends the deployment when the algorithm stops whether or not start() has returned.
   */
  start(): void | Promise<void>;
  /** the engine stopped */
  stop(): void;
  pushTradeBars(symbolId: string, bars: TradeBarInput[], options?: PushOptions): number;
  pushQuoteBars(symbolId: string, bars: QuoteBarInput[], options?: PushOptions): number;
  /** a point with a value that is not a finite number (a NaN price, an infinite time) is dropped with an engine log line naming it; the rest of the push goes through */
  pushTicks(symbolId: string, ticks: TickInput[], options?: Pick<PushOptions, 'exchangeTime'>): number;
  /**
   * Historical data (optional): answers `quantlean data download --data-provider-historical <module>` requests (one per
   * symbol, data type and month for intraday resolutions) with bars/ticks; null when the provider has none.
   */
  getHistory?(request: HistoryRequestSnapshot): Promise<HistoryAnswer> | HistoryAnswer;
}

// ---- brokerages (phase 8) --------------------------------------------------------------------------------------------

/** A LEAN symbol as seen by JavaScript brokerages (`id` is the SecurityIdentifier string, enough to rebuild the symbol) */
export interface SymbolSnapshot {
  value: string;
  id?: string;
  market?: string;
  securityType?: LiveSubscription['securityType'];
}

export type OrderTypeName = 'Market' | 'Limit' | 'StopMarket' | 'StopLimit' | 'MarketOnOpen' | 'MarketOnClose' | 'OptionExercise' | 'LimitIfTouched' | 'ComboMarket' | 'ComboLimit' | 'ComboLegLimit' | 'TrailingStop';
export type OrderStatusName = 'New' | 'Submitted' | 'PartiallyFilled' | 'Filled' | 'Canceled' | 'None' | 'Invalid' | 'CancelPending' | 'UpdateSubmitted';
export type TimeInForceInput = 'GoodTilCanceled' | 'Day' | { expiry: TimeInput };

/** A LEAN order crossing the boundary (placeOrder/updateOrder/cancelOrder arguments, getOpenOrders results) */
export interface OrderSnapshot {
  /** LEAN order id (0 / negative for orders LEAN does not know yet) */
  id: number;
  brokerIds: string[];
  symbol: SymbolSnapshot;
  type: OrderTypeName;
  direction?: 'Buy' | 'Sell' | 'Hold';
  /** signed */
  quantity: number;
  absoluteQuantity?: number;
  price?: number;
  priceCurrency?: string;
  limitPrice?: number;
  stopPrice?: number;
  triggerPrice?: number;
  trailingAmount?: number;
  trailingAsPercentage?: boolean;
  stopTriggered?: boolean;
  status: OrderStatusName;
  /** UTC ms */
  time: number;
  tag?: string;
  timeInForce?: TimeInForceInput;
  contingentId?: number;
  securityType?: string;
  group?: { id: number; quantity: number; count: number; limitPrice: number; direction: string };
  /** getOpenOrders / getOrder results: what has filled so far (signed); the reconciliation after a reconnect catches LEAN up to it */
  filledQuantity?: number;
  /** getOpenOrders / getOrder results: the average price of what has filled so far */
  averageFillPrice?: number;
  /**
   * getOpenOrders / getOrder results: the fills of the order so far, in their order. With it the reconciliation credits each
   * fill LEAN lacks with its own price and time and tells the brokerage's later report of it (by tradeId, else by quantity
   * and price) from a new fill; without it a single fill at the average price is credited and later reports are absorbed by
   * quantity, which can swap the price and time of two fills
   */
  fills?: FillSnapshot[];
}

/** One fill of an order as the brokerage reports it in a snapshot */
export interface FillSnapshot {
  /** the exchange's id of the fill; a later report with the same tradeId is dropped */
  tradeId?: string;
  /** signed */
  quantity: number;
  price: number;
  /** UTC ms */
  time?: number;
  fee?: number;
  feeCurrency?: string;
}

/** What a brokerage reports about an order (emitOrderEvent) */
export interface OrderEventInput {
  /**
   * the LEAN id the order was placed with. An order the brokerage knows only by its own ids (one open at the brokerage
   * before the deployment, which LEAN numbers at start) is reported with 0 here and its ids in `brokerIds`: the engine
   * finds the order through them
   */
  orderId: number;
  status: OrderStatusName;
  fillPrice?: number;
  /** signed, the quantity of this fill (an increment) */
  fillQuantity?: number;
  /**
   * instead of fillQuantity: what has filled so far (signed), as exchanges that report cumulative quantities send it; the
   * engine applies the increment over what LEAN has credited, and a report with no new quantity and no new status is dropped
   */
  cumulativeFillQuantity?: number;
  /** with cumulativeFillQuantity: the average fill price so far; the price of the increment follows from it when fillPrice is absent */
  averageFillPrice?: number;
  /** the exchange's id of this fill: a fill reported again with the same id is dropped (a replay after a reconnect) */
  tradeId?: string;
  fee?: number;
  feeCurrency?: string;
  message?: string;
  /** UTC ms; without it the engine's clock stamps the event (the manual clock of a replay included) */
  time?: TimeInput;
  /** brokerage ids learnt with this event (LEAN's order gets them), and the key to the order when `orderId` is 0 */
  brokerIds?: string[];
  /** for events of orders LEAN does not know */
  symbol?: SymbolSnapshot;
  direction?: 'Buy' | 'Sell' | 'Hold';
  isAssignment?: boolean;
}

export interface HoldingSnapshot {
  symbol: SymbolSnapshot;
  quantity: number;
  averagePrice: number;
  marketPrice?: number;
  currency?: string;
}

export interface CashAmountInput {
  currency: string;
  amount: number;
}

/** LEAN history request handed to getHistory */
export interface HistoryRequestSnapshot {
  symbol: Required<SymbolSnapshot>;
  /** UTC ms */
  start: number;
  end: number;
  resolution: LiveSubscription['resolution'];
  periodMs: number;
  tickType: LiveSubscription['tickType'];
  dataType: string;
  includeExtendedMarketHours: boolean;
  exchangeTimeZone: string;
  dataTimeZone: string;
}

/** getHistory answers: bars/ticks (times UTC by default), or wrapped with exchangeTime when the times are exchange wall clock */
export type HistoryAnswer = TradeBarInput[] | QuoteBarInput[] | TickInput[] | { bars?: TradeBarInput[] | QuoteBarInput[]; ticks?: TickInput[]; exchangeTime?: boolean } | null;

export interface LookupRequest {
  symbol: Required<SymbolSnapshot>;
  includeExpired: boolean;
  securityCurrency: string | null;
}

/** A setting of a brokerage: `quantlean live deploy --<name> VALUE`, else env, else lean.json key, else default, else a prompt */
export interface BrokerageOption {
  name: string;
  /** 'string' (default) or 'boolean' (a bare flag; env/lean.json true|false|1|0|yes|no|on|off; settings hold 'true'|'false') */
  type?: 'string' | 'boolean';
  /** CLI flag (default --<name>) */
  flag?: string;
  env?: string;
  /** lean.json key (default <brokerage-name-slug>-<name>) */
  configKey?: string;
  help?: string;
  prompt?: string;
  metavar?: string;
  choices?: string[];
  default?: string;
  /** default true: missing → prompt (TTY) or error */
  required?: boolean;
  /** hidden when prompted */
  secret?: boolean;
}

export type BrokerageMessageTypeName = 'Information' | 'Warning' | 'Error' | 'Reconnect' | 'Disconnect' | 'ActionRequired';

/**
 * Base class of JavaScript brokerages (modules/<name>.brokerage.ts, `--brokerage <name>`). Runs in its own thread next to
 * the engine: order methods are asynchronous and report through emitOrderEvent, account methods answer LEAN's synchronous
 * calls (the engine waits for the promise), market data uses the LeanDataProvider half unless a --data-provider-live module
 * is given. See docs/10-brokerage.md.
 */
export class LeanBrokerage extends LeanDataProvider {
  /** value for --brokerage */
  static brokerageName: string;
  static options: BrokerageOption[];
  /** QuantConnect.Brokerages.BrokerageName value applied as the algorithm's brokerage model (default 'Default') */
  static brokerageModel: string;
  static accountType: 'Margin' | 'Cash';
  /** streams market data (default true) */
  static providesData: boolean;
  /** getHistory answers LEAN history requests before the data folder is tried */
  static providesHistory: boolean;
  /** lookupSymbols answers option/future chain requests */
  static providesSymbolLookup: boolean;
  /**
   * after emitReconnected: LEAN's open orders are compared with getOpenOrders() (fills missed while the link was down are
   * caught up from filledQuantity), an order gone from them is looked up with getOrder() when the class has one and
   * cancelled otherwise, unknown ones are reported, and the positions are compared (a difference is a Warning)
   */
  static reconcileOnReconnect: boolean;
  /**
   * this many ms without a message from the brokerage (a push, an event) is a silence the transport acts on. With a ping()
   * on the class the link is probed, and a probe that does not answer true is a lost link: emitDisconnected is sent for the
   * brokerage, emitReconnected once messages resume. Without a ping() the silence is a Warning to the strategy, not a
   * disconnect (a quiet market cannot be told from a lost link, and a disconnect ends the algorithm at LEAN's reconnect
   * deadline). 0 (default) disables it
   */
  static heartbeatTimeoutMs: number;
  /**
   * an order placed without a single report within this many ms gets a Warning to the strategy (30000; 0 disables it); the
   * timer runs from the call of placeOrder(), so a call that never settles is reported too
   */
  static orderAckTimeoutMs: number;
  /**
   * the engine's synchronous getCashBalance / getAccountHoldings / getOpenOrders are answered from a snapshot at most this
   * many ms old, refreshed in the background, so the engine thread is not parked for a round trip; a fill, an account change
   * or a reconnect throws the affected snapshots away. 0 (default) disables it
   */
  static snapshotMaxAgeMs: number;
  /** engine thread lost: 'cancel-orders' (default) | 'liquidate' | 'none' */
  static killSwitch: 'cancel-orders' | 'liquidate' | 'none';
  /**
   * the venue has a testnet (sandbox): `quantlean live deploy --testnet` (env <SLUG>_TESTNET, lean.json "<slug>-testnet") adds the
   * implicit boolean setting `testnet`; read it as `this.isTestnet`, pick connection details with `this.endpoint`
   */
  static testnet: boolean;
  /** per-mode connection details (URLs, ...): `endpoint` returns `.testnet` in testnet mode, `.live` otherwise */
  static endpoints: { live: any; testnet?: any } | null;

  constructor(settings?: Record<string, string>);
  /** the resolved `static options` values (`testnet` is 'true' | 'false' when the class declares `static testnet = true`) */
  readonly settings: Record<string, string>;
  readonly name: string;
  /** `static testnet` is true and the deployment asked for the testnet */
  readonly isTestnet: boolean;
  /** `static endpoints[isTestnet ? 'testnet' : 'live']`, null when the class declares no endpoints */
  readonly endpoint: any;
  accountBaseCurrency: string;
  /**
   * true when the balances pushed with emitAccountChanged are the account's truth: LEAN then sets the cash book from them
   * at once. false (the default) leaves those events logged only, and the balances to the daily cash sync
   */
  accountInstantlyUpdated: boolean;

  connect(): Promise<void>;
  disconnect(): Promise<void>;
  isConnected(): boolean;
  /**
   * false (or a rejection) → the order is reported Invalid to LEAN. A rejection after the exchange took the order (a timeout
   * on the way back) is recovered through getOrder() when the class has one: the order is kept with the state read back
   */
  placeOrder(order: OrderSnapshot): Promise<boolean>;
  /**
   * awaited: false (or a rejection) fails LEAN's update request (BrokerageFailedToUpdateOrder, an order event "Brokerage failed
   * to update order" and an Error line); as in LEAN itself the new fields are already applied to LEAN's copy of the order
   */
  updateOrder(order: OrderSnapshot): Promise<boolean>;
  /**
   * awaited: false (or a rejection) fails LEAN's cancel request and the order keeps its status; bounded by live-brokerage-order-timeout (10 s).
   * Also called by the kill switch of a fresh instance that placed none of the orders (the engine died with its transport):
   * find the order by its `brokerIds` (as `getOpenOrders` reported them), not in a memory of this instance's placements
   */
  cancelOrder(order: OrderSnapshot): Promise<boolean>;
  /**
   * optional: one order's state at the brokerage, found by brokerIds or, when they are empty, by the LEAN id sent as the
   * client order id; null when the brokerage has no such order. With status, filledQuantity and averageFillPrice filled in
   */
  getOrder(order: OrderSnapshot): Promise<OrderSnapshot | null>;
  /**
   * optional: several orders at once (the reconciliation asks for every LEAN order gone from the open ones in one call);
   * default: getOrder for each in turn. An array aligned with the argument, null where the brokerage has no such order
   */
  getOrders(orders: OrderSnapshot[]): Promise<(OrderSnapshot | null)[]>;
  /** optional: asked by the silence watcher (heartbeatTimeoutMs) before the link is declared lost; true means alive */
  ping?(): Promise<boolean>;
  getCashBalance(): Promise<CashAmountInput[]>;
  getAccountHoldings(): Promise<HoldingSnapshot[]>;
  getOpenOrders(): Promise<OrderSnapshot[]>;
  getHistory(request: HistoryRequestSnapshot): Promise<HistoryAnswer>;
  lookupSymbols(request: LookupRequest): Promise<SymbolSnapshot[]>;
  /**
   * engine thread lost: default cancels open orders (or liquidates) per `static killSwitch`, possibly in a fresh instance; a
   * cancellation or a liquidation the exchange refuses is an Error line in the deployment's log, and the count of what was done a line too
   */
  killSwitch(): Promise<void>;

  emitOrderEvent(e: OrderEventInput): void;
  emitOrderEvents(events: OrderEventInput[]): void;
  emitOrderIdChanged(orderId: number, brokerIds: string[]): void;
  /** a pushed balance: applied to the cash book only when `accountInstantlyUpdated` is true, logged otherwise */
  emitAccountChanged(currency: string, cashBalance: number): void;
  emitMessage(type: BrokerageMessageTypeName, code: string | number, text: string): void;
  emitDisconnected(text?: string): void;
  emitReconnected(text?: string): void;
  emitOptionAssignment(e: OrderEventInput): void;
  emitDelisting(symbol: SymbolSnapshot): void;
  emitNewBrokerageOrder(order: OrderSnapshot): void;
  /** a line in the deployment log */
  log(message: string): void;
}

/** Entries of a zip file (LEAN data files, or zip bytes downloaded over HTTP): name → bytes */
export function readZipEntries(file: string | Uint8Array | ArrayBuffer): Record<string, Uint8Array>;
/** Lines of the csv inside a LEAN data zip ([] when the file does not exist) */
export function readLeanCsv(file: string): string[];
/** exchange wall clock (encoded as UTC ms) → UTC instant ms */
export function zonedTimeToUtc(localMs: number, timeZone: string): number;
/** offset (ms) of the zone at the UTC instant */
export function tzOffsetMs(utcMs: number, timeZone: string): number;
export function toMillis(time: TimeInput): number;
