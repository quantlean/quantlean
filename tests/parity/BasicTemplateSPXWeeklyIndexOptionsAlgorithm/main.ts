// Port of Algorithm.Python/BasicTemplateSPXWeeklyIndexOptionsAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicTemplateSPXWeeklyIndexOptionsAlgorithm.cs.
import * as py from '../_prelude/py';

export class BasicTemplateSPXWeeklyIndexOptionsAlgorithm extends QCAlgorithm {
  declare spxOptions: any;
  declare spxwOption: any;

  initialize() {
    this.setStartDate(2021, 1, 4);
    this.setEndDate(2021, 1, 10);
    this.setCash(1000000);
    // regular option SPX contracts
    this.spxOptions = this.addIndexOption("SPX");
    this.spxOptions.setFilter((u: any) => u.strikes(0, 1).expiration(0, 30));
    // weekly option SPX contracts
    const spxw = this.addIndexOption("SPX", "SPXW");
    // set our strike/expiry filter for this option chain
    spxw.setFilter((u: any) => u.strikes(0, 1).expiration(0, 7).includeWeeklys());
    this.spxwOption = spxw.symbol;
  }

  onData(slice: Slice) {
    if (this.portfolio.invested) {
      return;
    }
    const chain = py.get(slice.optionChains, this.spxwOption);
    if (!chain) {
      return;
    }
    // we sort the contracts to find at the money (ATM) contract with closest expiration
    const contracts = py.sorted(py.sorted(py.sorted(chain, (x: any) => x.expiry), (x: any) => py.abs((chain.underlying.price - x.strike))), (x: any) => x.right, true);
    // if found, buy until it expires
    if (py.len(contracts) === 0) {
      return;
    }
    const symbol = contracts[0].symbol;
    this.marketOrder(symbol, 1);
  }

  onOrderEvent(orderEvent: OrderEvent) {
    this.debug(py.str(orderEvent));
  }
}
