// Port of Algorithm.Python/OptionChainIncludeWeeklysByDefaultRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OptionChainIncludeWeeklysByDefaultRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class OptionChainIncludeWeeklysByDefaultRegressionAlgorithm extends QCAlgorithm {
  declare option: any;
  declare optionSymbol: any;
  declare totalCount: any;
  declare weeklyCount: any;

  initialize() {
    this.setStartDate(2015, 12, 24);
    this.setEndDate(2015, 12, 24);
    this.option = this.addOption("GOOG");
    this.optionSymbol = this.option.symbol;
    this.option.setFilter((u: any) => u.strikes(-8, 8).expiration(0, 0));
    this.weeklyCount = 0;
    this.totalCount = 0;
  }

  onData(data: Slice) {
    const chain = py.get(data.optionChains, this.optionSymbol);
    if (chain) {
      this.totalCount += py.len(chain.contracts);
      for (const contract of py.values(chain.contracts)) {
        if (!py.truthy(OptionSymbol.isStandard(contract.symbol))) {
          this.weeklyCount += 1;
        }
      }
    }
  }

  onEndOfAlgorithm() {
    if (this.weeklyCount === 0) {
      throw new RegressionTestException("No weekly contracts found");
    }
    if (!py.eq(this.totalCount, this.weeklyCount)) {
      throw new RegressionTestException("When no standard option expirations are available, the option chain must fall back to weekly contracts only");
    }
  }
}
