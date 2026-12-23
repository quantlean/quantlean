/**
 * Live trading surface of qc-lean: data providers (phase 7) feed the engine with ticks/bars; JavaScript brokerages
 * (LeanBrokerage, phase 8) will execute orders. `import { LeanDataProvider } from 'qc-lean/live'` inside a strategy
 * workspace resolves to this module (the ClientLoader aliases it, the package exports it as `./live`).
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
  /** the engine started and the initial subscriptions were announced: start streaming (may be async) */
  start(): void | Promise<void>;
  /** the engine stopped */
  stop(): void;
  pushTradeBars(symbolId: string, bars: TradeBarInput[], options?: PushOptions): number;
  pushQuoteBars(symbolId: string, bars: QuoteBarInput[], options?: PushOptions): number;
  pushTicks(symbolId: string, ticks: TickInput[], options?: Pick<PushOptions, 'exchangeTime'>): number;
}

/** Entries of a zip file (LEAN data files): name → bytes */
export function readZipEntries(file: string | Uint8Array): Record<string, Uint8Array>;
/** Lines of the csv inside a LEAN data zip ([] when the file does not exist) */
export function readLeanCsv(file: string): string[];
/** exchange wall clock (encoded as UTC ms) → UTC instant ms */
export function zonedTimeToUtc(localMs: number, timeZone: string): number;
/** offset (ms) of the zone at the UTC instant */
export function tzOffsetMs(utcMs: number, timeZone: string): number;
export function toMillis(time: TimeInput): number;
