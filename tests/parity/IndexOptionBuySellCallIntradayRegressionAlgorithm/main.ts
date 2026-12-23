// Port of Algorithm.Python/IndexOptionBuySellCallIntradayRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/IndexOptionBuySellCallIntradayRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class IndexOptionBuySellCallIntradayRegressionAlgorithm extends QCAlgorithm {
  initialize() {
    this.setStartDate(2021, 1, 4);
    this.setEndDate(2021, 1, 31);
    const spx = this.addIndex("SPX", Resolution.Minute).symbol;
    // Select an index option expiring ITM, and add it to the algorithm.
    const spxOptions = py.list(py.sorted(py.list(this.optionChain(spx)).filter((i: any) => ((i.id.strikePrice === 3700 || i.id.strikePrice === 3800) && i.id.optionRight === OptionRight.Call && py.year(i.id.date) === 2021 && py.month(i.id.date) === 1)).map((i: any) => this.addIndexOptionContract(i, Resolution.Minute).symbol), (x: any) => x.id.strikePrice));
    const expectedContract3700 = QCSymbol.createOption(spx, Market.USA, OptionStyle.European, OptionRight.Call, 3700, py.datetime(2021, 1, 15));
    const expectedContract3800 = QCSymbol.createOption(spx, Market.USA, OptionStyle.European, OptionRight.Call, 3800, py.datetime(2021, 1, 15));
    if (py.len(spxOptions) !== 2) {
      throw Object.assign(new Error(`Expected 2 index options symbols from chain provider, found ${spxOptions.length}`), { name: "AssertionError" });
    }
    if (!py.eq(spxOptions[0], expectedContract3700)) {
      throw Object.assign(new Error(`Contract ${expectedContract3700} was not found in the chain, found instead: ${spxOptions[0]}`), { name: "AssertionError" });
    }
    if (!py.eq(spxOptions[1], expectedContract3800)) {
      throw Object.assign(new Error(`Contract ${expectedContract3800} was not found in the chain, found instead: ${spxOptions[1]}`), { name: "AssertionError" });
    }
    this.schedule.on(this.dateRules.tomorrow, this.timeRules.afterMarketOpen(spx, 1), () => this.afterMarketOpenTrade(spxOptions));
    this.schedule.on(this.dateRules.tomorrow, this.timeRules.noon, () => this.liquidate());
  }

  afterMarketOpenTrade(spxOptions: any) {
    this.marketOrder(py.getItem(spxOptions, 0), 1);
    this.marketOrder(py.getItem(spxOptions, 1), -1);
  }

  // <summary>
  // Run at the end of the algorithm to ensure the algorithm has no holdings
  // </summary>
  // <exception cref="Exception">The algorithm has holdings</exception>
  onEndOfAlgorithm() {
    if (this.portfolio.invested) {
      throw Object.assign(new Error(`Expected no holdings at end of algorithm, but are invested in: ${py.list(py.keys(this.portfolio)).join(", ")}`), { name: "AssertionError" });
    }
  }
}
