// Port of Algorithm.Python/IndicatorWarmupAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/IndicatorWarmupAlgorithm.cs. py2ts: manual
// The C# original is the reference (tests/regression/native-reference.json); where the Python twin diverges from it, this port follows the C#:
// a simple-average MACD, an uptrend tolerance of 1 + 0.001 and a stop loss cancelled only while it is open (the Python
// twin uses the exponential MACD, 1 - 0.001 for both trends and cancels unless filled).
import * as py from '../_prelude/py';

export class IndicatorWarmupAlgorithm extends QCAlgorithm {
  declare __sd: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2013, 10, 8); // Set Start Date
    this.setEndDate(2013, 10, 11); // Set End Date
    this.setCash(1000000); // Set Strategy Cash
    // Find more symbols here: http://quantconnect.com/data
    this.addEquity("SPY");
    this.addEquity("IBM");
    this.addEquity("BAC");
    this.addEquity("GOOG", Resolution.Daily);
    this.addEquity("GOOGL", Resolution.Daily);
    this.__sd = new Map<any, any>();
    for (const security of py.iter(this.securities)) {
      py.setItem(this.__sd, security.key, new SymbolData(security.key, this));
    }
    // we want to warm up our algorithm
    this.setWarmUp(SymbolData.REQUIRED_BARS_WARMUP);
  }

  /**
   * on_data event is the primary entry point for your algorithm. Each new data point will be pumped in here.
   *
   * Arguments:
   *     data: Slice object keyed by symbol containing the stock data
   */
  onData(data: Slice) {
    let lastPriceTime: any;
    // we are only using warmup for indicator spooling, so wait for us to be warm then continue
    if (this.isWarmingUp) {
      return;
    }
    for (const sd of py.values(this.__sd)) {
      lastPriceTime = sd.close.current.time;
      if (py.truthy(this.roundDown(lastPriceTime, sd.security.subscriptionDataConfig.increment))) {
        sd.update();
      }
    }
  }

  onOrderEvent(fill: OrderEvent) {
    const sd = py.get(this.__sd, fill.symbol, null);
    if (sd != null) {
      sd.onOrderEvent(fill);
    }
  }

  roundDown(time: any, increment: any) {
    if (increment.days !== 0) {
      return (py.hour(time) === 0 && py.minute(time) === 0 && py.second(time) === 0);
    } else {
      return py.second(time) === 0;
    }
    return null as any; // Python falls through to None
  }
}

/** Nested class in the Python source: per-symbol indicators and the entry/exit/stop-loss logic. */
export class SymbolData {
  static REQUIRED_BARS_WARMUP = 40;
  static PERCENT_TOLERANCE = 0.001;
  static PERCENT_GLOBAL_STOP_LOSS = 0.01;
  static LOT_SIZE = 10;

  symbol: QCSymbol;
  private __algorithm: QCAlgorithm;
  private __currentStopLoss: OrderTicket | null = null;
  security: Security;
  close: Identity;
  _adx: AverageDirectionalIndex;
  _ema: ExponentialMovingAverage;
  _macd: MovingAverageConvergenceDivergence;
  isReady: boolean;
  isUptrend = false;
  isDowntrend = false;

  constructor(symbol: QCSymbol, algorithm: QCAlgorithm) {
    this.symbol = symbol;
    this.__algorithm = algorithm; // if we're receiving daily
    this.security = py.getItem(algorithm.securities, symbol);
    this.close = algorithm.identity(symbol);
    this._adx = algorithm.adx(symbol, 14);
    this._ema = algorithm.ema(symbol, 14);
    this._macd = algorithm.macd(symbol, 12, 26, 9, MovingAverageType.Simple);
    this.isReady = this.close.isReady && this._adx.isReady && this._ema.isReady && this._macd.isReady;
  }

  update() {
    this.isReady = this.close.isReady && this._adx.isReady && this._ema.isReady && this._macd.isReady;
    const upTolerance = 1 + SymbolData.PERCENT_TOLERANCE;
    this.isUptrend = this._macd.signal.current.value > this._macd.current.value * upTolerance &&
      this._ema.current.value > this.close.current.value * upTolerance;
    const downTolerance = 1 - SymbolData.PERCENT_TOLERANCE;
    this.isDowntrend = this._macd.signal.current.value < this._macd.current.value * downTolerance &&
      this._ema.current.value < this.close.current.value * downTolerance;
    this.tryEnter();
    this.tryExit();
  }

  tryEnter() {
    // can't enter if we're already in
    if (this.security.invested) return false;
    let qty = 0;
    let limit = 0.0;
    if (this.isUptrend) {
      // 100 order lots
      qty = SymbolData.LOT_SIZE;
      limit = this.security.low;
    } else if (this.isDowntrend) {
      qty = -SymbolData.LOT_SIZE;
      limit = this.security.high;
    }
    if (qty !== 0) {
      this.__algorithm.limitOrder(this.symbol, qty, limit, false, py.format("TryEnter at: {0}", limit));
    }
    return null as any;
  }

  tryExit() {
    // can't exit if we haven't entered
    if (!this.security.invested) return;
    let limit = 0;
    const qty = this.security.holdings.quantity;
    const exitTolerance = 1 + 2 * SymbolData.PERCENT_TOLERANCE;
    if (this.security.holdings.isLong && this.close.current.value * exitTolerance < this._ema.current.value) {
      limit = this.security.high;
    } else if (this.security.holdings.isShort && this.close.current.value > this._ema.current.value * exitTolerance) {
      limit = this.security.low;
    }
    if (limit !== 0) {
      this.__algorithm.limitOrder(this.symbol, -qty, limit, false, py.format("TryExit at: {0}", limit));
    }
  }

  onOrderEvent(fill: OrderEvent) {
    if (fill.status !== OrderStatus.Filled) return;
    const qty = this.security.holdings.quantity;
    // if we just finished entering, place a stop loss as well
    if (this.security.invested) {
      const stop = this.security.holdings.isLong ? fill.fillPrice * (1 - SymbolData.PERCENT_GLOBAL_STOP_LOSS)
        : fill.fillPrice * (1 + SymbolData.PERCENT_GLOBAL_STOP_LOSS);
      this.__currentStopLoss = this.__algorithm.stopMarketOrder(this.symbol, -qty, stop, false, py.format("StopLoss at: {0}", stop));
    // check for an exit, cancel the stop loss
    } else if (this.__currentStopLoss !== null && OrderExtensions.isOpen(this.__currentStopLoss.status)) {
      // cancel our current stop loss
      this.__currentStopLoss.cancel("Exited position");
      this.__currentStopLoss = null;
    }
  }
}
