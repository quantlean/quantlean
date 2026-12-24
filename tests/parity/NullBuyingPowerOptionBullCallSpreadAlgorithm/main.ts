// Port of Algorithm.Python/NullBuyingPowerOptionBullCallSpreadAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/NullBuyingPowerOptionBullCallSpreadAlgorithm.cs.
import * as py from '../_prelude/py';

export class NullBuyingPowerOptionBullCallSpreadAlgorithm extends QCAlgorithm {
  declare optionSymbol: any;

  initialize() {
    this.setStartDate(2015, 12, 24);
    this.setEndDate(2015, 12, 24);
    this.setCash(200000);
    this.setSecurityInitializer((security: any) => security.setMarginModel(SecurityMarginModel.Null));
    this.portfolio.setPositions(SecurityPositionGroupModel.Null);
    const equity = this.addEquity("GOOG");
    const option = this.addOption(equity.symbol);
    this.optionSymbol = option.symbol;
    option.setFilter((u: any) => u.standardsOnly().strikes(-2, +2).expiration(0, 180));
  }

  onData(slice: Slice) {
    let callContracts: any;
    let expiry: any;
    let longCall: any;
    let shortCall: any;
    let quantity: any;
    let tickets: any;
    if ((this.portfolio.invested || !py.truthy(this.isMarketOpen(this.optionSymbol)))) {
      return;
    }
    const chain = py.get(slice.optionChains, this.optionSymbol);
    if (chain) {
      callContracts = py.list(chain).filter((x: any) => x.right === OptionRight.Call).map((x: any) => x);
      expiry = py.min(py.gen(callContracts, (x: any) => x.expiry));
      callContracts = py.sorted(py.list(callContracts).filter((x: any) => py.eq(x.expiry, expiry)).map((x: any) => x), (x: any) => x.strike);
      longCall = callContracts[0];
      shortCall = py.list(callContracts).filter((x: any) => x.strike > longCall.strike).map((x: any) => x)[0];
      quantity = 1000;
      tickets = [this.marketOrder(shortCall.symbol, -quantity), this.marketOrder(longCall.symbol, quantity)];
      for (const ticket of tickets) {
        if (ticket.status !== OrderStatus.Filled) {
          throw Object.assign(new Error(`There should be no restriction on buying ${ticket.quantity} of ${ticket.symbol} with BuyingPowerModel.NULL`), { name: "AssertionError" });
        }
      }
    }
  }

  onEndOfAlgorithm() {
    if (this.portfolio.totalMarginUsed !== 0) {
      throw Object.assign(new Error("The TotalMarginUsed should be zero to avoid margin calls."), { name: "AssertionError" });
    }
  }
}
