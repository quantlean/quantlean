// Port of Algorithm.Python/AutomaticIndicatorDeregistrationRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/AutomaticIndicatorDeregistrationRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class AutomaticIndicatorDeregistrationRegressionAlgorithm extends QCAlgorithm {
  declare _ibm: any;
  declare _ibmConsolidatedCount: any;
  declare _ibmConsolidatedCountAtRemoval: any;
  declare _ibmRsi: any;
  declare _ibmRsiSamplesAtRemoval: any;
  declare _ibmSma: any;
  declare _newIbmConsolidatedCount: any;
  declare _newIbmSma: any;
  declare _readded: any;
  declare _removed: any;
  declare _spy: any;

  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this._spy = this.addEquity("SPY").symbol;
    this._ibm = this.addEquity("IBM").symbol;
    this._ibmRsi = this.rsi(this._ibm, 14, undefined, Resolution.Minute);
    this._ibmSma = this.sma(this._ibm, 10, Resolution.Minute);
    this._ibmConsolidatedCount = 0;
    this.consolidate(this._ibm, Resolution.Hour, this._onHourBar.bind(this));
    this._newIbmSma = null;
    this._newIbmConsolidatedCount = 0;
    this._ibmRsiSamplesAtRemoval = 0;
    this._ibmConsolidatedCountAtRemoval = 0;
    this._removed = false;
    this._readded = false;
  }

  _onHourBar(bar: any) {
    this._ibmConsolidatedCount += 1;
  }

  _onNewHourBar(bar: any) {
    this._newIbmConsolidatedCount += 1;
  }

  _consolidatorCount(symbol: any) {
    return py.sum(py.gen(this.subscriptionManager.subscriptions, (config: any) => config.consolidators.count, (config: any) => (py.eq(config.symbol, symbol))));
  }

  onData(data: Slice) {
    if ((!this._removed && py.day(this.time) === 8)) {
      this._removed = true;
      this.removeSecurity(this._ibm);
    } else if ((this._removed && !this._readded && py.day(this.time) === 10)) {
      this._readded = true;
      this.addEquity("IBM");
      if (this._consolidatorCount(this._ibm) !== 0) {
        throw new Error("The re-added security should start with no consolidators");
      }
      this._newIbmSma = this.sma(this._ibm, 10, Resolution.Minute);
      this.consolidate(this._ibm, Resolution.Hour, this._onNewHourBar.bind(this));
      if ((this._consolidatorCount(this._ibm) !== 2 || this._newIbmSma.consolidators.count !== 1 || this._ibmSma.consolidators.count !== 0)) {
        throw new Error("Only the new indicator and consolidator should be registered after re-adding the security");
      }
    }
    if (!this.portfolio.invested) {
      this.setHoldings(this._spy, 0.5);
    }
  }

  onSecuritiesChanged(changes: SecurityChanges) {
    for (const security of py.iter(changes.removedSecurities)) {
      if (py.eq(security.symbol, this._ibm)) {
        this._ibmRsiSamplesAtRemoval = this._ibmRsi.samples;
        this._ibmConsolidatedCountAtRemoval = this._ibmConsolidatedCount;
        if ((this._ibmRsi.consolidators.count !== 0 || this._ibmSma.consolidators.count !== 0)) {
          throw new Error("The removed security indicators should have been deregistered");
        }
      }
    }
  }

  onEndOfAlgorithm() {
    if ((!this._removed || this._ibmRsiSamplesAtRemoval === 0)) {
      throw new Error("The security should have been removed and its indicators deregistered");
    }
    if ((!py.eq(this._ibmRsi.samples, this._ibmRsiSamplesAtRemoval) || !py.eq(this._ibmConsolidatedCount, this._ibmConsolidatedCountAtRemoval))) {
      throw new Error("Deregistered indicators and consolidators should have stopped getting updates");
    }
    if ((this._newIbmSma == null || !this._newIbmSma.isReady || this._newIbmConsolidatedCount === 0)) {
      throw new Error("Indicators and consolidators created after re-adding the security should be getting updates");
    }
  }
}
