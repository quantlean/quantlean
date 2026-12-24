// Port of Algorithm.Python/BasicTemplateOptionsHourlyAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicTemplateOptionsHourlyAlgorithm.cs.
import * as py from '../_prelude/py';

export class BasicTemplateOptionsHourlyAlgorithm extends QCAlgorithm {
  underlyingTicker: any = "AAPL";
  declare optionSymbol: any;

  initialize() {
    this.setStartDate(2014, 6, 6);
    this.setEndDate(2014, 6, 9);
    this.setCash(100000);
    const equity = this.addEquity(this.underlyingTicker, Resolution.Hour);
    const option = this.addOption(this.underlyingTicker, Resolution.Hour);
    this.optionSymbol = option.symbol;
    // set our strike/expiry filter for this option chain
    option.setFilter((u: any) => u.standardsOnly().strikes(-2, +2).expiration(0, 180));
    // .expiration(TimeSpan.zero, TimeSpan.from_days(180))))
    // use the underlying equity as the benchmark
    this.setBenchmark(equity.symbol);
  }

  onData(slice: Slice) {
    if ((this.portfolio.invested || !py.truthy(this.isMarketOpen(this.optionSymbol)))) {
      return;
    }
    const chain = py.get(slice.optionChains, this.optionSymbol);
    if (!chain) {
      return;
    }
    // we sort the contracts to find at the money (ATM) contract with farthest expiration
    const contracts = py.sorted(py.sorted(py.sorted(chain, (x: any) => py.abs((chain.underlying.price - x.strike))), (x: any) => x.expiry, true), (x: any) => x.right, true);
    // if found, trade it
    if ((py.len(contracts) === 0 || !py.truthy(this.isMarketOpen(contracts[0].symbol)))) {
      return;
    }
    const symbol = contracts[0].symbol;
    this.marketOrder(symbol, 1);
    this.marketOnCloseOrder(symbol, -1);
  }

  onOrderEvent(orderEvent: OrderEvent) {
    this.log(py.str(orderEvent));
  }
}
