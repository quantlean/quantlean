// Port of Algorithm.Python/ETFConstituentUniverseMappedCompositeRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ETFConstituentUniverseMappedCompositeRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class ETFConstituentUniverseFilterFunctionRegressionAlgorithm extends QCAlgorithm {
  declare aapl: any;
  declare constituentDataEncountered: any;
  declare constituentSymbols: any;
  declare filterDateConstituentSymbolCount: any;
  declare mappingEventOccurred: any;
  declare qqq: any;

  initialize() {
    this.setStartDate(2011, 2, 1);
    this.setEndDate(2011, 4, 4);
    this.setCash(100000);
    this.filterDateConstituentSymbolCount = new Map<any, any>();
    this.constituentDataEncountered = new Map<any, any>();
    this.constituentSymbols = [];
    this.mappingEventOccurred = false;
    this.universeSettings.resolution = Resolution.Hour;
    this.aapl = QCSymbol.create("AAPL", SecurityType.Equity, Market.USA);
    this.qqq = this.addEquity("QQQ", Resolution.Daily).symbol;
    this.addUniverse(this.universe.etf(this.qqq, this.universeSettings, this.filterEtfs.bind(this)));
  }

  filterEtfs(constituents: any) {
    const constituentSymbols = py.list(constituents).map((i: any) => i.symbol);
    if (!py.contains(constituentSymbols, this.aapl)) {
      throw Object.assign(new Error("AAPL not found in QQQ constituents"), { name: "AssertionError" });
    }
    py.setItem(this.filterDateConstituentSymbolCount, py.dateOf(this.utcTime), py.len(constituentSymbols));
    for (const symbol of constituentSymbols) {
      this.constituentSymbols.push(symbol);
    }
    this.constituentSymbols = py.list(py.set(this.constituentSymbols));
    return constituentSymbols;
  }

  onData(data: Slice) {
    if (py.len(data.symbolChangedEvents) !== 0) {
      for (const symbolChanged of py.values(data.symbolChangedEvents)) {
        if (!py.eq(symbolChanged.symbol, this.qqq)) {
          throw Object.assign(new Error(`Mapped symbol is not QQQ. Instead, found: ${symbolChanged.symbol}`), { name: "AssertionError" });
        }
        if (!py.eq(symbolChanged.oldSymbol, "QQQQ")) {
          throw Object.assign(new Error(`Old QQQ Symbol is not QQQQ. Instead, found: ${symbolChanged.oldSymbol}`), { name: "AssertionError" });
        }
        if (!py.eq(symbolChanged.newSymbol, "QQQ")) {
          throw Object.assign(new Error(`New QQQ Symbol is not QQQ. Instead, found: ${symbolChanged.newSymbol}`), { name: "AssertionError" });
        }
        this.mappingEventOccurred = true;
      }
    }
    if ((py.contains(data, this.qqq) && py.len(py.list(py.keys(data)).map((i: any) => i)) === 1)) {
      return;
    }
    if (!py.contains(this.constituentDataEncountered, py.dateOf(this.utcTime))) {
      py.setItem(this.constituentDataEncountered, py.dateOf(this.utcTime), false);
    }
    if (py.len(py.list(py.keys(data)).filter((i: any) => py.contains(this.constituentSymbols, i)).map((i: any) => i)) !== 0) {
      py.setItem(this.constituentDataEncountered, py.dateOf(this.utcTime), true);
    }
    if (!this.portfolio.invested) {
      this.setHoldings(this.aapl, 0.5);
    }
  }

  onEndOfAlgorithm() {
    if (py.len(this.filterDateConstituentSymbolCount) !== 2) {
      throw Object.assign(new Error(`ETF constituent filtering function was not called 2 times (actual: ${py.str(py.len(this.filterDateConstituentSymbolCount))}`), { name: "AssertionError" });
    }
    if (!this.mappingEventOccurred) {
      throw Object.assign(new Error("No mapping/SymbolChangedEvent occurred. Expected for QQQ to be mapped from QQQQ -> QQQ"), { name: "AssertionError" });
    }
    for (const [constituentDate, constituentsCount] of py.items(this.filterDateConstituentSymbolCount)) {
      if (constituentsCount < 25) {
        throw Object.assign(new Error(`Expected 25 or more constituents in filter function on ${py.str(constituentDate)}, found ${constituentsCount}`), { name: "AssertionError" });
      }
    }
    for (const [constituentDate, constituentEncountered] of py.items(this.constituentDataEncountered)) {
      if (!py.truthy(constituentEncountered)) {
        throw Object.assign(new Error(`Received data in OnData(...) but it did not contain any constituent data on ${py.str(py.strftime(constituentDate, "%Y-%m-%d %H:%M:%S.%f"))}`), { name: "AssertionError" });
      }
    }
  }
}
