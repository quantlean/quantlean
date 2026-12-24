// Port of Algorithm.Python/NullMarginMultipleOrdersRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/NullMarginMultipleOrdersRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class NullMarginMultipleOrdersRegressionAlgorithm extends QCAlgorithm {
  declare _optionSymbol: any;

  initialize() {
    this.setStartDate(2015, 12, 24);
    this.setEndDate(2015, 12, 24);
    this.setCash(10000);
    // override security position group model
    this.portfolio.setPositions(SecurityPositionGroupModel.Null);
    // override margin requirements
    this.setSecurityInitializer((security: any) => security.setBuyingPowerModel(new ConstantBuyingPowerModel(1)));
    const equity = this.addEquity("GOOG", undefined, undefined, true, 4);
    const option = this.addOption(equity.symbol, undefined, undefined, true);
    this._optionSymbol = option.symbol;
    option.setFilter((u: any) => u.standardsOnly().strikes(-2, +2).expiration(0, 180));
  }

  onData(data: Slice) {
    let chain: any;
    let callContracts: any;
    let optionContract: any;
    if (!this.portfolio.invested) {
      if (py.truthy(this.isMarketOpen(this._optionSymbol))) {
        chain = py.get(data.optionChains, this._optionSymbol);
        if (py.truthy(chain)) {
          callContracts = py.list(chain).filter((contract: any) => contract.right === OptionRight.Call).map((contract: any) => contract);
          callContracts.splice(0, callContracts.length, ...py.sorted(callContracts, (x: any) => [x.expiry, (1 / x.strike)], true));
          optionContract = callContracts[0];
          this.marketOrder(optionContract.symbol.underlying, 1000);
          this.marketOrder(optionContract.symbol, -10);
          if (this.portfolio.totalMarginUsed !== 1010) {
            throw Object.assign(new Error(`Unexpected margin used ${this.portfolio.totalMarginUsed}`), { name: "ValueError" });
          }
        }
      }
    }
  }
}
