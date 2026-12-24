// Port of Algorithm.Python/FundamentalRegressionAlgorithm.py (py2ts: manual — pandas DataFrame asserts rewritten over the managed enumerables) Expected statistics: Algorithm.CSharp/FundamentalRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class FundamentalRegressionAlgorithm extends QCAlgorithm {
  declare _universe: any;
  declare changes: any;
  declare numberOfSymbolsFundamental: any;

  initialize() {
    let ibm: any;
    let ibmFundamental: any;
    let nb: any;
    let fundamentals: any;
    let history: any;
    let data: any;
    this.setStartDate(2014, 3, 26);
    this.setEndDate(2014, 4, 7);
    this.universeSettings.resolution = Resolution.Daily;
    this._universe = this.addUniverse(this.selectionFunction.bind(this));
    // before we add any symbol
    this.assertFundamentalUniverseData();
    this.addEquity("SPY");
    this.addEquity("AAPL");
    // Request fundamental data for symbols at current algorithm time
    ibm = QCSymbol.create("IBM", SecurityType.Equity, Market.USA);
    ibmFundamental = this.fundamentals(ibm);
    if ((!py.eq(this.time, this.startDate) || !py.eq(this.time, ibmFundamental.endTime))) {
      throw Object.assign(new Error(`Unexpected Fundamental time ${py.str(ibmFundamental.endTime)}`), { name: "ValueError" });
    }
    if (ibmFundamental.price === 0) {
      throw Object.assign(new Error(`Unexpected Fundamental IBM price!`), { name: "ValueError" });
    }
    nb = QCSymbol.create("NB", SecurityType.Equity, Market.USA);
    fundamentals = this.fundamentals([nb, ibm]);
    if (py.len(fundamentals) !== 2) {
      throw Object.assign(new Error(`Unexpected Fundamental count ${py.len(fundamentals)}! Expected 2`), { name: "ValueError" });
    }
    // Request historical fundamental data for symbols. Python checks the flattened DataFrame (4 rows: 2 symbols × 2 days);
    // here the same request yields one DataDictionary<Fundamental> per day
    const historyPerDay = py.list(this.history(Fundamental, py.timedelta({ days: 2 })));
    const rows = historyPerDay.flatMap((d: any) => py.list(d.values));
    if (rows.length !== 4) {
      throw Object.assign(new Error(`Unexpected Fundamental history count ${rows.length}! Expected 4`), { name: "ValueError" });
    }
    for (const ticker of ["AAPL", "SPY"]) {
      data = rows.filter((f: any) => f.symbol.value === ticker);
      if (data[0].value === 0) {
        throw Object.assign(new Error(`Unexpected ${ticker} fundamental data`), { name: "ValueError" });
      }
    }
    // The Python version also asserts that the two rows' `earningreports` are different instances and that their private
    // _time_provider clocks differ: both are facts about the pandas conversion (LEAN shares one EarningReports view per symbol,
    // FundamentalInstanceProvider), so they have no equivalent over the managed objects; the C# version has no such check either.
    this.assertFundamentalUniverseData();
    this.changes = null;
    this.numberOfSymbolsFundamental = 2;
  }

  assertFundamentalUniverseData() {
    // Case A
    const universeData = this.history(this._universe.dataType, [this._universe.symbol], py.timedelta({ days: 2 }));
    this.assertFundamentalHistory(universeData, "A");
    // Case B (sugar on A)
    const universeDataPerTime = this.history(this._universe, py.timedelta({ days: 2 }));
    this.assertFundamentalHistory(universeDataPerTime, "B");
    // Case C: Passing through the universe type and symbol
    const enumerableOfDataDictionary = this.history(this._universe.dataType, [this._universe.symbol], 100);
    for (const selectionCollectionForADay of enumerableOfDataDictionary) {
      this.assertFundamentalEnumerator(selectionCollectionForADay.get(this._universe.symbol), "C");
    }
  }

  /** Python asserts on the flattened DataFrame (2 dates, each with > 7000 rows); here: one collection per date */
  assertFundamentalHistory(history: any, caseName: string) {
    const perTime = py.list(history);
    if (perTime.length !== 2) {
      throw Object.assign(new Error(`Unexpected Fundamental universe dates count ${perTime.length}! Expected 2`), { name: "ValueError" });
    }
    for (const item of perTime) {
      const collection = item instanceof BaseDataCollection ? item : item.get(this._universe.symbol);
      const count = py.len(collection.data);
      if (count < 7000) {
        throw Object.assign(new Error(`Unexpected historical Fundamentals data count ${count} case ${caseName}! Expected > 7000`), { name: "ValueError" });
      }
    }
  }

  assertFundamentalEnumerator(enumerable: any, caseName: any) {
    let dataPointCount: any;
    dataPointCount = 0;
    for (const fundamental of enumerable) {
      dataPointCount += 1;
      if (!(fundamental instanceof Fundamental)) {
        throw Object.assign(new Error(`Unexpected Fundamentals data type ${fundamental.constructor} case ${caseName}! ${py.str(fundamental)}`), { name: "ValueError" });
      }
    }
    if (dataPointCount < 7000) {
      throw Object.assign(new Error(`Unexpected historical Fundamentals data count ${dataPointCount} case ${caseName}! Expected > 7000`), { name: "ValueError" });
    }
  }

  // return a list of three fixed symbol objects
  selectionFunction(fundamental: any) {
    let sortedByDollarVolume: any;
    let sortedByPeRatio: any;
    sortedByDollarVolume = py.sorted(py.list(fundamental).filter((x: any) => x.price > 1).map((x: any) => x), (x: any) => x.dollarVolume, true);
    // sort descending by P/E ratio
    sortedByPeRatio = py.sorted(sortedByDollarVolume, (x: any) => x.valuationRatios.peRatio, true);
    // take the top entries from our sorted collection
    return py.list(py.slice(sortedByPeRatio, null, this.numberOfSymbolsFundamental)).map((x: any) => x.symbol);
  }

  onData(data: Slice): void {
    if (this.changes == null) {
      return;
    }
    // liquidate removed securities
    for (const security of this.changes.removedSecurities) {
      if (security.invested) {
        this.liquidate(security.symbol);
        this.debug(("Liquidated Stock: " + py.str(security.symbol.value)));
      }
    }
    // we want 50% allocation in each security in our universe
    for (const security of this.changes.addedSecurities) {
      this.setHoldings(security.symbol, 0.02);
    }
    this.changes = null;
  }

  // this event fires whenever we have changes to our universe
  onSecuritiesChanged(changes: SecurityChanges): void {
    this.changes = changes;
  }
}
