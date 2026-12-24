// Port of Algorithm.Python/ETFConstituentUniverseCompositeDelistingRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ETFConstituentUniverseCompositeDelistingRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class ETFConstituentUniverseCompositeDelistingRegressionAlgorithm extends QCAlgorithm {
  declare aapl: any;
  declare delistingDate: any;
  declare gdvd: any;
  declare universeAdded: any;
  declare universeRemoved: any;
  declare universeSelectionDone: any;
  declare universeSymbolCount: any;

  initialize() {
    this.setStartDate(2020, 12, 1);
    this.setEndDate(2021, 1, 31);
    this.setCash(100000);
    this.universeSymbolCount = 0;
    this.universeSelectionDone = false;
    this.universeAdded = false;
    this.universeRemoved = false;
    this.universeSettings.resolution = Resolution.Hour;
    this.delistingDate = py.date(2021, 1, 21);
    this.aapl = this.addEquity("AAPL", Resolution.Hour).symbol;
    this.gdvd = this.addEquity("GDVD", Resolution.Hour).symbol;
    this.addUniverse(this.universe.etf(this.gdvd, this.universeSettings, this.filterEtfs.bind(this)));
  }

  filterEtfs(constituents: any) {
    this.universeSelectionDone = true;
    if (py.dateOf(this.utcTime) > this.delistingDate) {
      throw Object.assign(new Error(`Performing constituent universe selection on ${py.strftime(this.utcTime, "%Y-%m-%d %H:%M:%S.%f")} after composite ETF has been delisted`), { name: "AssertionError" });
    }
    const constituentSymbols = py.list(constituents).map((i: any) => i.symbol);
    this.universeSymbolCount = py.len(py.set(constituentSymbols));
    return constituentSymbols;
  }

  onData(data: Slice) {
    if ((py.dateOf(this.utcTime) > this.delistingDate && py.any(py.list(py.keys(data)).map((i: any) => !py.eq(i, this.aapl))))) {
      throw Object.assign(new Error("Received unexpected slice in OnData(...) after universe was deselected"), { name: "AssertionError" });
    }
    if (!this.portfolio.invested) {
      this.setHoldings(this.aapl, 0.5);
    }
  }

  onSecuritiesChanged(changes: SecurityChanges) {
    if ((py.len(changes.addedSecurities) !== 0 && py.dateOf(this.utcTime) > this.delistingDate)) {
      throw Object.assign(new Error("New securities added after ETF constituents were delisted"), { name: "AssertionError" });
    }
    // Since we added the etf subscription it will get delisted and send us a removal event
    const expectedChangesCount = this.universeSymbolCount;
    if (this.universeSelectionDone) {
      this.universeAdded = (this.universeAdded || py.len(changes.addedSecurities) === (expectedChangesCount - 1));
    }
    // TODO: shouldn't be sending AAPL as a removed security since it was added by another universe
    this.universeRemoved = (this.universeRemoved || (py.len(changes.removedSecurities) === (expectedChangesCount + 1) && py.dateOf(this.utcTime) >= this.delistingDate && py.dateOf(this.utcTime) < py.dateOf(this.endDate)));
  }

  onEndOfAlgorithm() {
    if (!this.universeAdded) {
      throw Object.assign(new Error("ETF constituent universe was never added to the algorithm"), { name: "AssertionError" });
    }
    if (!this.universeRemoved) {
      throw Object.assign(new Error("ETF constituent universe was not removed from the algorithm after delisting"), { name: "AssertionError" });
    }
    if (py.len(this.activeSecurities) > 2) {
      throw Object.assign(new Error(`Expected less than 2 securities after algorithm ended, found ${py.len(this.securities)}`), { name: "AssertionError" });
    }
  }
}
