// Port of Algorithm.Python/ETFConstituentUniverseFilterFunctionRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ETFConstituentUniverseFilterFunctionRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class ETFConstituentUniverseFilterFunctionRegressionAlgorithm extends QCAlgorithm {
  declare aapl: any;
  declare etfConstituentData: any;
  declare etfRebalanced: any;
  declare filtered: any;
  declare rebalanceAssetCount: any;
  declare rebalanceCount: any;
  declare receivedData: any;
  declare securitiesChanged: any;
  declare spy: any;

  initialize() {
    this.setStartDate(2020, 12, 1);
    this.setEndDate(2021, 1, 31);
    this.setCash(100000);
    this.filtered = false;
    this.securitiesChanged = false;
    this.receivedData = false;
    this.etfConstituentData = new Map<any, any>();
    this.etfRebalanced = false;
    this.rebalanceCount = 0;
    this.rebalanceAssetCount = 0;
    this.universeSettings.resolution = Resolution.Hour;
    this.spy = this.addEquity("SPY", Resolution.Hour).symbol;
    this.aapl = QCSymbol.create("AAPL", SecurityType.Equity, Market.USA);
    this.addUniverse(this.universe.etf(this.spy, this.universeSettings, this.filterEtfs.bind(this)));
  }

  filterEtfs(constituents: any) {
    const constituentsData = py.list(constituents);
    const constituentsSymbols = py.list(constituentsData).map((i: any) => i.symbol);
    this.etfConstituentData = new Map(py.list(constituentsData).map((i: any) => [i.symbol, i]));
    if (py.len(constituentsData) === 0) {
      throw Object.assign(new Error(`Constituents collection is empty on ${py.strftime(this.utcTime, "%Y-%m-%d %H:%M:%S.%f")}`), { name: "AssertionError" });
    }
    if (!py.contains(constituentsSymbols, this.aapl)) {
      throw Object.assign(new Error("AAPL is not int he constituents data provided to the algorithm"), { name: "AssertionError" });
    }
    const aaplData = py.list(constituentsData).filter((i: any) => py.eq(i.symbol, this.aapl)).map((i: any) => i)[0];
    if (aaplData.weight === 0.0) {
      throw Object.assign(new Error("AAPL weight is expected to be a non-zero value"), { name: "AssertionError" });
    }
    this.filtered = true;
    this.etfRebalanced = true;
    return constituentsSymbols;
  }

  onData(data: Slice) {
    let constituentData: any;
    let boundedWeight: any;
    if ((!this.filtered && py.len(data.bars) !== 0 && py.contains(data.bars, this.aapl))) {
      throw Object.assign(new Error("AAPL TradeBar data added to algorithm before constituent universe selection took place"), { name: "AssertionError" });
    }
    if ((py.len(data.bars) === 1 && py.contains(data.bars, this.spy))) {
      return;
    }
    if ((py.len(data.bars) !== 0 && !py.contains(data.bars, this.aapl))) {
      throw Object.assign(new Error(`Expected AAPL TradeBar data on ${py.strftime(this.utcTime, "%Y-%m-%d %H:%M:%S.%f")}`), { name: "AssertionError" });
    }
    this.receivedData = true;
    if (!this.etfRebalanced) {
      return;
    }
    for (const bar of py.values(data.bars)) {
      constituentData = py.get(this.etfConstituentData, bar.symbol);
      if ((constituentData != null && constituentData.weight != null && constituentData.weight >= 0.0001)) {
        boundedWeight = Math.max(0.01, Math.min(constituentData.weight, 0.05));
        this.setHoldings(bar.symbol, boundedWeight);
        if (this.etfRebalanced) {
          this.rebalanceCount += 1;
        }
        this.etfRebalanced = false;
        this.rebalanceAssetCount += 1;
      }
    }
  }

  onSecuritiesChanged(changes: SecurityChanges) {
    if ((this.filtered && !this.securitiesChanged && py.len(changes.addedSecurities) < 500)) {
      throw Object.assign(new Error(`Added SPY S&P 500 ETF to algorithm, but less than 500 equities were loaded (added ${py.len(changes.addedSecurities)} securities)`), { name: "AssertionError" });
    }
    this.securitiesChanged = true;
  }

  onEndOfAlgorithm() {
    if (this.rebalanceCount !== 2) {
      throw Object.assign(new Error(`Expected 2 rebalance, instead rebalanced: ${this.rebalanceCount}`), { name: "AssertionError" });
    }
    if (this.rebalanceAssetCount !== 8) {
      throw Object.assign(new Error(`Invested in ${this.rebalanceAssetCount} assets (expected 8)`), { name: "AssertionError" });
    }
    if (!this.filtered) {
      throw Object.assign(new Error("Universe selection was never triggered"), { name: "AssertionError" });
    }
    if (!this.securitiesChanged) {
      throw Object.assign(new Error("Security changes never propagated to the algorithm"), { name: "AssertionError" });
    }
    if (!this.receivedData) {
      throw Object.assign(new Error("Data was never loaded for the S&P 500 constituent AAPL"), { name: "AssertionError" });
    }
  }
}
