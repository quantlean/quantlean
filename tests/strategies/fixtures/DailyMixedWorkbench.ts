// LEAN's DailyAlgorithm as a user would write it in TypeScript: a year of daily SPY next to hourly IBM, indicators by
// ticker string with a moving average type and a Field selector (Field.SevenBar), one action per day, long and short
// through setHoldings by ticker, holdings read through portfolio.get('SPY').
export class DailyMixedWorkbench extends QCAlgorithm {
  private _macd!: MovingAverageConvergenceDivergence;
  private _ema!: ExponentialMovingAverage;
  private lastAction!: Date;
  private actions = 0;
  private firstReady = '';
  private noIbm = 0;

  initialize(): void {
    this.setStartDate(2013, 1, 1);
    this.setEndDate(2014, 1, 1);
    this.setCash(100000);
    this.addEquity('SPY', Resolution.Daily);
    this.addEquity('IBM', Resolution.Hour, Market.USA, true, 1);
    this._macd = this.macd('SPY', 12, 26, 9, MovingAverageType.Wilders, Resolution.Daily, Field.Close);
    this._ema = this.ema('IBM', 15 * 6, Resolution.Hour, Field.SevenBar);
    this.lastAction = this.startDate;
  }

  onData(data: Slice): void {
    if (!this._macd.isReady) return;
    if (!this.firstReady) this.firstReady = this.time.toISOString().slice(0, 10);
    // not `data.bars.get('IBM')`: get is the C# indexer and throws for a missing key (the Python example's .get returns None)
    const [found, bar] = data.bars.tryGetValue('IBM', null);
    if (!found || bar == null) { this.noIbm++; return; }
    if (this.lastAction.toISOString().slice(0, 10) === this.time.toISOString().slice(0, 10)) return;
    this.lastAction = this.time;
    const quantity = this.portfolio.get('SPY').quantity;
    if (quantity <= 0 && this._macd.current.value > this._macd.signal.current.value && bar.price > this._ema.current.value) { this.setHoldings('IBM', 0.25); this.actions++; }
    if (quantity >= 0 && this._macd.current.value < this._macd.signal.current.value && bar.price < this._ema.current.value) { this.setHoldings('IBM', -0.25); this.actions++; }
  }

  onEndOfAlgorithm(): void {
    this.debug(`end firstReady=${this.firstReady} noIbm=${this.noIbm} actions=${this.actions} orders=${this.transactions.ordersCount} ibm=${this.portfolio.get('IBM').quantity} macd=${this._macd.current.value.toFixed(4)} signal=${this._macd.signal.current.value.toFixed(4)} ema=${this._ema.current.value.toFixed(4)} emaSamples=${this._ema.samples}`);
  }
}
