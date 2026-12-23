// Port of Algorithm.Python/BasicTemplateOptionEquityStrategyAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicTemplateOptionEquityStrategyAlgorithm.cs.
import * as py from '../_prelude/py';

export class BasicTemplateOptionEquityStrategyAlgorithm extends QCAlgorithm {
  underlyingTicker: any = "GOOG";
  declare _optionSymbol: any;

  initialize() {
    this.setStartDate(2015, 12, 24);
    this.setEndDate(2015, 12, 24);
    const equity = this.addEquity(this.underlyingTicker);
    const option = this.addOption(this.underlyingTicker);
    this._optionSymbol = option.symbol;
    // set our strike/expiry filter for this option chain
    option.setFilter((u: any) => u.standardsOnly().strikes(-2, +2).expiration(0, 180));
  }

  onData(slice: Slice) {
    if ((this.portfolio.invested || !py.truthy(this.isMarketOpen(this._optionSymbol)))) {
      return;
    }
    const chain = py.get(slice.optionChains, this._optionSymbol);
    if (!chain) {
      return;
    }
    const groupedByExpiry = new Map<any, any>();
    for (const contract of py.list(chain).filter((contract: any) => contract.right === OptionRight.Call).map((contract: any) => contract)) {
      py.setdefault(groupedByExpiry, py.int(py.timestamp(contract.expiry)), []).push(contract);
    }
    const firstExpiry = py.list(py.sorted(groupedByExpiry, null))[0];
    const callContracts = py.sorted(py.getItem(groupedByExpiry, firstExpiry), (x: any) => x.strike);
    const expiry = callContracts[0].expiry;
    const lowerStrike = callContracts[0].strike;
    const middleStrike = callContracts[1].strike;
    const higherStrike = callContracts[2].strike;
    const optionStrategy = OptionStrategies.callButterfly(this._optionSymbol, higherStrike, middleStrike, lowerStrike, expiry);
    this.order(optionStrategy, 10);
  }

  onOrderEvent(orderEvent: OrderEvent) {
    this.log(py.str(orderEvent));
  }
}
