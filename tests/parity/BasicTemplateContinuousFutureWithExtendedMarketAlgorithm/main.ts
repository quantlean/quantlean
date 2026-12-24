// Port of Algorithm.Python/BasicTemplateContinuousFutureWithExtendedMarketAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicTemplateContinuousFutureWithExtendedMarketAlgorithm.cs.
import * as py from '../_prelude/py';

/** Basic template algorithm simply initializes the date range and cash */
export class BasicTemplateContinuousFutureWithExtendedMarketAlgorithm extends QCAlgorithm {
  declare _continuousContract: any;
  declare _crossThreshold: any;
  declare _currentContract: any;
  declare _fast: any;
  declare _slow: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2013, 7, 1);
    this.setEndDate(2014, 1, 1);
    this._continuousContract = this.addFuture(Futures.Indices.SP500EMini, undefined, undefined, undefined, undefined, true, DataMappingMode.LastTradingDay, DataNormalizationMode.BackwardsRatio, 0);
    this._fast = this.sma(this._continuousContract.symbol, 4, Resolution.Daily);
    this._slow = this.sma(this._continuousContract.symbol, 10, Resolution.Daily);
    this._currentContract = null;
    // Minimum SMA gap required before acting on a cross; see the workaround note in on_data.
    this._crossThreshold = 0.001;
  }

  /**
   * OnData event is the primary entry point for your algorithm. Each new data point will be pumped in here.
   *
   * Arguments:
   *     data: Slice object keyed by symbol containing the stock data
   */
  onData(data: Slice) {
    let currentPositionSize: any;
    for (const changedEvent of py.values(data.symbolChangedEvents)) {
      if (py.eq(changedEvent.symbol, this._continuousContract.symbol)) {
        this.log(`SymbolChanged event: ${changedEvent}`);
      }
    }
    if (!py.truthy(this.isMarketOpen(this._continuousContract.symbol))) {
      return;
    }
    // This is just to limit the amount of orders done in this regression test, since data in the repo is limited.
    // Also limit it to 3 orders so that the continuous contract roll happens with an open position.
    if ((this.time < py.datetime(2013, 11, 12) && this.transactions.ordersCount < 3)) {
      if (!this.portfolio.invested) {
        if ((this._fast.current.value - this._slow.current.value) > this._crossThreshold) {
          this._currentContract = py.getItem(this.securities, this._continuousContract.mapped);
          this.buy(this._currentContract.symbol, 1);
        }
      } else if ((this._slow.current.value - this._fast.current.value) > this._crossThreshold) {
        this.liquidate();
      }
    }
    if ((this._currentContract != null && !py.eq(this._currentContract.symbol, this._continuousContract.mapped))) {
      this.log(`${Time} - rolling position from ${this._currentContract.symbol} to ${this._continuousContract.mapped}`);
      currentPositionSize = this._currentContract.holdings.quantity;
      this.liquidate(this._currentContract.symbol);
      this.buy(this._continuousContract.mapped, currentPositionSize);
      this._currentContract = py.getItem(this.securities, this._continuousContract.mapped);
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    this.debug(py.format("Purchased Stock: {0}", orderEvent.symbol));
  }

  onSecuritiesChanged(changes: SecurityChanges) {
    this.debug(`${py.str(this.time)}-${changes}`);
  }
}
