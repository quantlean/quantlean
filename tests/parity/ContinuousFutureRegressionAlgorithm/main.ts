// Port of Algorithm.Python/ContinuousFutureRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ContinuousFutureRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

/** Basic template algorithm simply initializes the date range and cash */
export class ContinuousFutureRegressionAlgorithm extends QCAlgorithm {
  declare _continuousContract: any;
  declare _currentMappedSymbol: any;
  declare _lastDateLog: any;
  declare _previousMappedContractSymbols: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2013, 7, 1);
    this.setEndDate(2014, 1, 1);
    this._previousMappedContractSymbols = [];
    this._lastDateLog = -1;
    this._continuousContract = this.addFuture(Futures.Indices.SP500EMini, undefined, undefined, undefined, undefined, undefined, DataMappingMode.LastTradingDay, DataNormalizationMode.BackwardsRatio, 0);
    this._currentMappedSymbol = this._continuousContract.symbol;
  }

  /**
   * on_data event is the primary entry point for your algorithm. Each new data point will be pumped in here.
   *
   * Arguments:
   *     data: Slice object keyed by symbol containing the stock data
   */
  onData(data: Slice) {
    let response: any;
    const currentlyMappedSecurity = py.getItem(this.securities, this._continuousContract.mapped);
    if (py.len(py.keys(data)) !== 1) {
      throw Object.assign(new Error(`We are getting data for more than one symbols! ${py.list(py.keys(data)).join(",")}`), { name: "ValueError" });
    }
    for (const changedEvent of py.values(data.symbolChangedEvents)) {
      if (py.eq(changedEvent.symbol, this._continuousContract.symbol)) {
        this._previousMappedContractSymbols.push(this.symbol(changedEvent.oldSymbol));
        this.log(`SymbolChanged event: ${changedEvent}`);
        if (py.eq(this._currentMappedSymbol, this._continuousContract.mapped)) {
          throw Object.assign(new Error(`Continuous contract current symbol did not change! ${this._continuousContract.mapped}`), { name: "ValueError" });
        }
      }
    }
    if ((!py.eq(this._lastDateLog, py.month(this.time)) && currentlyMappedSecurity.hasData)) {
      this._lastDateLog = py.month(this.time);
      this.log(`${py.str(this.time)}- ${currentlyMappedSecurity.getLastData()}`);
      if (this.portfolio.invested) {
        this.liquidate();
      } else {
        this.buy(currentlyMappedSecurity.symbol, 1);
      }
      if ((py.month(this.time) === 1 && py.year(this.time) === 2013)) {
        response = this.history([this._continuousContract.symbol], ((60 * 24) * 90));
        if (response.empty) {
          throw Object.assign(new Error("Unexpected empty history response"), { name: "ValueError" });
        }
      }
    }
    this._currentMappedSymbol = this._continuousContract.mapped;
  }

  onOrderEvent(orderEvent: OrderEvent) {
    if (orderEvent.status === OrderStatus.Filled) {
      this.debug(py.format("Purchased Stock: {0}", orderEvent.symbol));
    }
  }

  onSecuritiesChanged(changes: SecurityChanges) {
    this.debug(`${py.str(this.time)}-${changes}`);
  }

  onEndOfAlgorithm() {
    const expectedMappingCounts = 2;
    if (py.len(this._previousMappedContractSymbols) !== expectedMappingCounts) {
      throw Object.assign(new Error(`Unexpected symbol changed events: ${py.len(this._previousMappedContractSymbols)}, was expecting ${expectedMappingCounts}`), { name: "ValueError" });
    }
    const delistedSecurities = py.list(this._previousMappedContractSymbols).map((symbol: any) => py.list(this.securities.total).filter((security: any) => py.eq(security.symbol, symbol)).map((security: any) => security)[0]);
    const markedDelistedSecurities = py.list(delistedSecurities).filter((security: any) => (security.isDelisted && !security.isTradable)).map((security: any) => security);
    if (py.len(markedDelistedSecurities) !== py.len(delistedSecurities)) {
      throw Object.assign(new Error(`Not all delisted contracts are properly marked as delisted and non-tradable: only ${py.len(markedDelistedSecurities)} are marked, was expecting ${py.len(delistedSecurities)}`), { name: "ValueError" });
    }
  }
}
