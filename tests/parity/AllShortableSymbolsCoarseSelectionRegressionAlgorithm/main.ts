// Port of Algorithm.Python/AllShortableSymbolsCoarseSelectionRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/AllShortableSymbolsCoarseSelectionRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class AllShortableSymbolsCoarseSelectionRegressionAlgorithm extends QCAlgorithm {
  declare _20140325: any;
  declare _20140326: any;
  declare _20140327: any;
  declare _20140328: any;
  declare _20140329: any;
  declare _aapl: any;
  declare _bac: any;
  declare _gme: any;
  declare _goog: any;
  declare _qqq: any;
  declare _spy: any;
  declare coarseSelected: any;
  declare expectedSymbols: any;
  declare lastTradeDate: any;
  declare security: any;
  declare shortableProvider: any;

  initialize() {
    this._20140325 = py.datetime(2014, 3, 25);
    this._20140326 = py.datetime(2014, 3, 26);
    this._20140327 = py.datetime(2014, 3, 27);
    this._20140328 = py.datetime(2014, 3, 28);
    this._20140329 = py.datetime(2014, 3, 29);
    this.lastTradeDate = py.date(1, 1, 1);
    this._aapl = QCSymbol.create("AAPL", SecurityType.Equity, Market.USA);
    this._bac = QCSymbol.create("BAC", SecurityType.Equity, Market.USA);
    this._gme = QCSymbol.create("GME", SecurityType.Equity, Market.USA);
    this._goog = QCSymbol.create("GOOG", SecurityType.Equity, Market.USA);
    this._qqq = QCSymbol.create("QQQ", SecurityType.Equity, Market.USA);
    this._spy = QCSymbol.create("SPY", SecurityType.Equity, Market.USA);
    this.coarseSelected = new Map([[this._20140325, false], [this._20140326, false], [this._20140327, false], [this._20140328, false]]);
    this.expectedSymbols = new Map([[this._20140325, [this._bac, this._qqq, this._spy]], [this._20140326, [this._spy]], [this._20140327, [this._aapl, this._bac, this._gme, this._qqq, this._spy]], [this._20140328, [this._goog]], [this._20140329, []]]);
    this.setStartDate(2014, 3, 25);
    this.setEndDate(2014, 3, 29);
    this.setCash(10000000);
    this.shortableProvider = new RegressionTestShortableProvider();
    this.security = this.addEquity(this._spy);
    this.addUniverse(this.coarseSelection.bind(this));
    this.universeSettings.resolution = Resolution.Daily;
    this.setBrokerageModel(new AllShortableSymbolsRegressionAlgorithmBrokerageModel(this.shortableProvider));
  }

  onData(data: Slice) {
    let shortableQuantity: any;
    if (py.eq(py.dateOf(this.time), this.lastTradeDate)) {
      return;
    }
    for (const [symbol, security] of py.items(new Map(py.list(py.sorted(this.activeSecurities, (kvp: any) => kvp.key)).map((x: any) => [x.key, x.value])))) {
      if (security.invested) {
        continue;
      }
      shortableQuantity = security.shortableProvider.shortableQuantity(symbol, this.time);
      if (!py.truthy(shortableQuantity)) {
        throw Object.assign(new Error(`Expected ${symbol} to be shortable on ${py.strftime(this.time, "%Y%m%d")}`), { name: "AssertionError" });
      }
      /**
       * Buy at least once into all Symbols. Since daily data will always use
       *             MOO orders, it makes the testing of liquidating buying into Symbols difficult.
       */
      this.marketOrder(symbol, -shortableQuantity);
      this.lastTradeDate = py.dateOf(this.time);
    }
  }

  coarseSelection(coarse: any) {
    let expectedMissing: any;
    let gme: any;
    const shortableSymbols = this.shortableProvider.allShortableSymbols(this.time);
    const selectedSymbols = py.list(py.sorted(py.list(py.list(coarse).map((x: any) => x.symbol)).filter((x: any) => (py.contains(py.keys(shortableSymbols), x) && py.getItem(shortableSymbols, x) >= 500)), (x: any) => x.value));
    expectedMissing = 0;
    if (py.eq(py.dateOf(this.time), py.dateOf(this._20140327))) {
      gme = QCSymbol.create("GME", SecurityType.Equity, Market.USA);
      if (!py.contains(py.keys(shortableSymbols), gme)) {
        throw Object.assign(new Error("Expected unmapped GME in shortable symbols list on 2014-03-27"), { name: "AssertionError" });
      }
      if (!py.contains(py.list(py.list(coarse).map((x: any) => x.symbol.value)), "GME")) {
        throw Object.assign(new Error("Expected mapped GME in coarse symbols on 2014-03-27"), { name: "AssertionError" });
      }
      expectedMissing = 1;
    }
    const missing = py.list(py.list(py.getItem(this.expectedSymbols, this.time)).filter((x: any) => !py.contains(selectedSymbols, x)));
    if (py.len(missing) !== expectedMissing) {
      throw Object.assign(new Error(`Expected Symbols selected on ${py.strftime(this.time, "%Y%m%d")} to match expected Symbols, but the following Symbols were missing: ${py.list(py.list(py.list(missing).map((x: any) => x.value))).join(", ")}`), { name: "AssertionError" });
    }
    py.setItem(this.coarseSelected, this.time, true);
    return selectedSymbols;
  }

  onEndOfAlgorithm() {
    if (!(py.all(py.list(py.values(this.coarseSelected)).map((x: any) => x)))) {
      throw Object.assign(new Error(`Expected coarse selection on all dates, but didn't run on: ${py.list(py.list(py.list(py.list(py.items(this.coarseSelected)).filter((x: any) => !(py.truthy(py.getItem(x, 1))))).map((x: any) => py.strftime(py.getItem(x, 0), "%Y%m%d")))).join(", ")}`), { name: "AssertionError" });
    }
  }
}

export class AllShortableSymbolsRegressionAlgorithmBrokerageModel extends DefaultBrokerageModel {
  declare shortableProvider: any;

  constructor(shortableProvider: any) {
    super();
    this.shortableProvider = shortableProvider;
  }

  getShortableProvider(security: Security) {
    return this.shortableProvider;
  }
}

export class RegressionTestShortableProvider extends LocalDiskShortableProvider {
  constructor() {
    super("testbrokerage");
  }

  allShortableSymbols(localtime: any) {
    let i: any;
    let shortableListFile: any;
    let csv: any;
    let ticker: any;
    let symbol: any;
    let quantity: any;
    const shortableDataDirectory = py.pathJoin(Globals.DataFolder, "equity", Market.USA, "shortable", this.brokerage);
    const allSymbols = new Map<any, any>();
    /**
     * Check backwards up to one week to see if we can source a previous file.
     *         If not, then we return a list of all Symbols with quantity set to zero.
     */
    i = 0;
    while (i <= 7) {
      shortableListFile = py.pathJoin(shortableDataDirectory, "dates", `${py.strftime(py.sub(localtime, py.timedelta({ days: i })), "%Y%m%d")}.csv`);
      for (const line of Extensions.readLines(LocalDiskShortableProvider.dataProvider, shortableListFile)) {
        csv = line.split(",");
        ticker = csv[0];
        symbol = new QCSymbol(SecurityIdentifier.generateEquity(ticker, Market.USA, undefined, undefined, localtime), ticker);
        quantity = py.int(csv[1]);
        py.setItem(allSymbols, symbol, quantity);
      }
      if (py.len(allSymbols) > 0) {
        return allSymbols;
      }
      i += 1;
    }
    // Return our empty dictionary if we did not find a file to extract
    return allSymbols;
  }
}
