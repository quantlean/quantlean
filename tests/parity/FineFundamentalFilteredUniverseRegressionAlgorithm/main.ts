// Port of Algorithm.Python/FineFundamentalFilteredUniverseRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/FineFundamentalFilteredUniverseRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class FineFundamentalFilteredUniverseRegressionAlgorithm extends QCAlgorithm {
  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2014, 10, 8);
    this.setEndDate(2014, 10, 13);
    this.universeSettings.resolution = Resolution.Daily;
    const symbol = new QCSymbol(SecurityIdentifier.generateConstituentIdentifier("constituents-universe-qctest", SecurityType.Equity, Market.USA), "constituents-universe-qctest");
    this.addUniverse(new ConstituentsUniverse(symbol, this.universeSettings), this.fineSelectionFunction.bind(this));
  }

  fineSelectionFunction(fine: any) {
    return py.list(fine).filter((x: any) => (x.companyProfile !== null && x.companyProfile.headquarterCity !== null && x.companyProfile.headquarterCity.toLowerCase() === "cupertino")).map((x: any) => x.symbol);
  }

  /**
   * OnData event is the primary entry point for your algorithm. Each new data point will be pumped in here.
   *
   * Arguments:
   *     data: Slice object keyed by symbol containing the stock data
   */
  onData(data: Slice) {
    if (!this.portfolio.invested) {
      if (py.keys(data)[0].value !== "AAPL") {
        throw Object.assign(new Error(`Unexpected symbol was added to the universe: ${py.keys(data)[0]}`), { name: "ValueError" });
      }
      this.setHoldings(py.keys(data)[0], 1);
    }
  }
}
