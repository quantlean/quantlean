// Port of Algorithm.Python/AutomaticIndicatorDeregistrationOnUniverseSelectionRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/AutomaticIndicatorDeregistrationOnUniverseSelectionRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class AutomaticIndicatorDeregistrationOnUniverseSelectionRegressionAlgorithm extends QCAlgorithm {
  declare _aig: any;
  declare _aigData: any;
  declare _ibm: any;
  declare _ibmBars: any;
  declare _ibmData: any;
  declare _reAdditionDate: any;
  declare _removalDate: any;
  declare _spy: any;
  declare _spyData: any;
  declare _spyReAdded: any;
  declare _spyRemoved: any;

  initialize() {
    this.setStartDate(2014, 3, 24);
    this.setEndDate(2014, 4, 7);
    this.setCash(100000);
    this._removalDate = py.datetime(2014, 3, 27);
    this._reAdditionDate = py.datetime(2014, 4, 1);
    this._aigData = null;
    this._ibmData = null;
    this._spyRemoved = false;
    this._spyReAdded = false;
    this._ibmBars = 0;
    this.universeSettings.resolution = Resolution.Daily;
    this._aig = QCSymbol.create("AIG", SecurityType.Equity, Market.USA);
    this._ibm = QCSymbol.create("IBM", SecurityType.Equity, Market.USA);
    this.addUniverse("MyUniverse", Resolution.Daily, this._select.bind(this));
    this._spy = this.addEquity("SPY", Resolution.Daily).symbol;
    this._spyData = new SymbolData(this, this._spy);
  }

  _select(dateTime: any) {
    const selectAig = (dateTime < this._removalDate || dateTime >= this._reAdditionDate);
    return (selectAig ? ["IBM", "AIG"] : ["IBM"]);
  }

  onData(slice: Slice) {
    if (py.truthy(slice.bars.containsKey(this._ibm))) {
      this._ibmBars += 1;
    }
    if ((!this._spyRemoved && py.dateOf(this.time) >= py.dateOf(this._removalDate))) {
      this._spyRemoved = true;
      this.removeSecurity(this._spy);
    } else if ((this._spyRemoved && !this._spyReAdded && py.dateOf(this.time) >= py.dateOf(this._reAdditionDate))) {
      this._spyReAdded = true;
      this.addEquity("SPY", Resolution.Daily);
    }
  }

  onSecuritiesChanged(changes: SecurityChanges) {
    for (const security of py.iter(changes.addedSecurities)) {
      if (py.eq(security.symbol, this._aig)) {
        if (this._aigData == null) {
          this._aigData = new SymbolData(this, this._aig);
        } else {
          this._aigData.onReAdded();
        }
      } else if ((py.eq(security.symbol, this._spy) && this._spyReAdded)) {
        this._spyData.onReAdded();
      } else if (py.eq(security.symbol, this._ibm)) {
        this._ibmData = new SymbolData(this, this._ibm);
      }
    }
    for (const security of py.iter(changes.removedSecurities)) {
      if (py.eq(security.symbol, this._aig)) {
        this._aigData.onRemoved();
      } else if (py.eq(security.symbol, this._spy)) {
        this._spyData.onRemoved();
      } else if (py.eq(security.symbol, this._ibm)) {
        throw new Error("IBM should stay in the universe");
      }
    }
  }

  onEndOfAlgorithm() {
    if ((!this._spyRemoved || !this._spyReAdded)) {
      throw new Error("SPY should have been removed and re-added");
    }
    this._spyData.assertDeregisteredOnRemoval();
    this._aigData.assertDeregisteredOnRemoval();
    this._ibmData.assertKeptUpdating(this._ibmBars);
  }
}

export class SymbolData {
  declare _algorithm: any;
  declare _consolidatedCount: any;
  declare _consolidatedCountAtRemoval: any;
  declare _newConsolidatedCount: any;
  declare _newSma: any;
  declare _reAdditions: any;
  declare _removals: any;
  declare _sma: any;
  declare _smaSamplesAtRemoval: any;
  declare _symbol: any;

  constructor(algorithm: any, symbol: any) {
    this._algorithm = algorithm;
    this._symbol = symbol;
    this._newSma = null;
    this._consolidatedCount = 0;
    this._newConsolidatedCount = 0;
    this._smaSamplesAtRemoval = 0;
    this._consolidatedCountAtRemoval = 0;
    this._removals = 0;
    this._reAdditions = 0;
    this._sma = algorithm.sma(symbol, 2, Resolution.Daily);
    algorithm.consolidate(symbol, Resolution.Daily, this._onConsolidated.bind(this));
  }

  _onConsolidated(bar: any) {
    this._consolidatedCount += 1;
  }

  _onNewConsolidated(bar: any) {
    this._newConsolidatedCount += 1;
  }

  onRemoved(): void {
    this._removals += 1;
    this._smaSamplesAtRemoval = this._sma.samples;
    this._consolidatedCountAtRemoval = this._consolidatedCount;
    if (this._sma.consolidators.count !== 0) {
      throw new Error(`${this._symbol}: the indicator should have been deregistered when the security was removed`);
    }
  }

  onReAdded(): void {
    this._reAdditions += 1;
    if (this._consolidatorCount() !== 0) {
      throw new Error(`${this._symbol}: the re-added security should start with no consolidators`);
    }
    this._newSma = this._algorithm.sma(this._symbol, 2, Resolution.Daily);
    this._algorithm.consolidate(this._symbol, Resolution.Daily, this._onNewConsolidated.bind(this));
    if ((this._consolidatorCount() !== 2 || this._newSma.consolidators.count !== 1 || this._sma.consolidators.count !== 0)) {
      throw new Error(`${this._symbol}: only the new indicator and consolidator should be registered after re-adding the security`);
    }
  }

  _consolidatorCount() {
    return py.sum(py.gen(this._algorithm.subscriptionManager.subscriptions, (config: any) => config.consolidators.count, (config: any) => (py.eq(config.symbol, this._symbol))));
  }

  assertDeregisteredOnRemoval() {
    if ((this._removals === 0 || this._reAdditions === 0)) {
      throw new Error(`${this._symbol}: expected the security to be removed and re-added. Removals: ${this._removals}, re-additions: ${this._reAdditions}`);
    }
    if ((this._smaSamplesAtRemoval === 0 || this._consolidatedCountAtRemoval === 0)) {
      throw new Error(`${this._symbol}: the indicator and consolidator should have been updated before the security was removed`);
    }
    if ((!py.eq(this._sma.samples, this._smaSamplesAtRemoval) || !py.eq(this._consolidatedCount, this._consolidatedCountAtRemoval))) {
      throw new Error(`${this._symbol}: the deregistered indicator and consolidator should not get updates after the security is removed`);
    }
    if ((this._newSma.samples === 0 || this._newConsolidatedCount === 0)) {
      throw new Error(`${this._symbol}: the indicator and consolidator created after the security is re-added should get updates`);
    }
  }

  assertKeptUpdating(expectedUpdates: any) {
    if ((this._removals !== 0 || this._sma.consolidators.count !== 1)) {
      throw new Error(`${this._symbol}: the indicator of a security that stays should keep its consolidator`);
    }
    if ((expectedUpdates === 0 || !py.eq(this._sma.samples, expectedUpdates) || !py.eq(this._consolidatedCount, expectedUpdates))) {
      throw new Error(`${this._symbol}: the indicator and consolidator should get every bar. Bars: ${py.str(expectedUpdates)}, indicator: ${this._sma.samples}, consolidator: ${py.str(this._consolidatedCount)}`);
    }
  }
}
