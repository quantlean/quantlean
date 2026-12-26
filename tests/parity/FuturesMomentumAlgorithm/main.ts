// Port of Algorithm.Python/FuturesMomentumAlgorithm.py (draft by scripts/py2ts.py, then hand edited; py2ts: manual). Expected statistics: Algorithm.CSharp/FuturesMomentumAlgorithm.cs.
// The C# original is the reference (its statistics come from the native, unpatched LEAN on the generated data in
// tests/regression/synthetic-data); where the Python twin diverges from it, this port follows the C#:
//   - the C# trades the nearest contract expiring more than 90 days after Time.Date (the Python takes the farthest), and its trend flags are properties that require both indicators to be ready
import * as py from '../_prelude/py';

export class FuturesMomentumAlgorithm extends QCAlgorithm {
  static readonly Tolerance = 0.001;
  static readonly FastPeriod = 20;
  static readonly SlowPeriod = 60;
  declare _fast: ExponentialMovingAverage;
  declare _slow: ExponentialMovingAverage;

  get isReady(): boolean { return this._fast.isReady && this._slow.isReady; }
  get isUpTrend(): boolean { return this.isReady && this._fast.current.value > this._slow.current.value * (1 + FuturesMomentumAlgorithm.Tolerance); }
  get isDownTrend(): boolean { return this.isReady && this._fast.current.value < this._slow.current.value * (1 + FuturesMomentumAlgorithm.Tolerance); }

  initialize() {
    this.setStartDate(2016, 1, 1);
    this.setEndDate(2016, 8, 18);
    this.setCash(100000);
    this.setWarmUp(Math.max(FuturesMomentumAlgorithm.FastPeriod, FuturesMomentumAlgorithm.SlowPeriod));
    // Adds SPY to be used in our EMA indicators
    const equity = this.addEquity("SPY", Resolution.Daily);
    this._fast = this.ema(equity.symbol, FuturesMomentumAlgorithm.FastPeriod, Resolution.Daily);
    this._slow = this.ema(equity.symbol, FuturesMomentumAlgorithm.SlowPeriod, Resolution.Daily);
    // Adds the future that will be traded and sets our expiry filter for this futures chain
    const future = this.addFuture(Futures.Indices.SP500EMini);
    future.setFilter(TimeSpan.Zero, TimeSpan.fromDays(182));
  }

  onData(slice: Slice) {
    if (!this.portfolio.invested && this.isUpTrend) {
      for (const chain of py.iter(slice.futureChains)) {
        // find the front contract expiring no earlier than in 90 days (Time.Date.AddDays(90): the date part)
        const today = this.time;
        const limit = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + 90));
        const contract = py.sorted(py.list(chain.value), (x: any) => x.expiry).find((x: any) => x.expiry > limit);
        // if found, trade it
        if (contract) {
          this.marketOrder(contract.symbol, 1);
        }
      }
    }
    if (this.portfolio.invested && this.isDownTrend) {
      this.liquidate();
    }
  }

  onEndOfDay(symbol: QCSymbol) {
    this.plot("Indicator Signal", "EOD", this.isDownTrend ? -1 : this.isUpTrend ? 1 : 0);
  }

  onOrderEvent(orderEvent: OrderEvent) {
    this.log(py.str(orderEvent));
  }
}
