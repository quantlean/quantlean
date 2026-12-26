// Port of Algorithm.Python/BasicTemplateOptionTradesAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicTemplateOptionTradesAlgorithm.cs. py2ts: manual
// The C# original is the reference (tests/regression/native-reference.json); where the Python twin diverges from it, this port follows the C#:
// SetCash(10000) and the contract closest to the money with the latest expiry (the Python twin uses 100000 and the earliest expiry).
import * as py from '../_prelude/py';

export class BasicTemplateOptionTradesAlgorithm extends QCAlgorithm {
  initialize() {
    this.setStartDate(2015, 12, 24);
    this.setEndDate(2015, 12, 24);
    this.setCash(10000);
    const option = this.addOption("GOOG");
    // add the initial contract filter
    // SetFilter method accepts timedelta objects or integer for days.
    // The following statements yield the same filtering criteria
    option.setFilter(-2, +2, 0, 10);
    // option.set_filter(-2, +2, timedelta(0), timedelta(10))
    // use the underlying equity as the benchmark
    this.setBenchmark("GOOG");
  }

  onData(slice: Slice) {
    let chain: any;
    let contracts: any;
    if (!this.portfolio.invested) {
      for (const kvp of py.iter(slice.optionChains)) {
        chain = kvp.value;
        // find the second call strike under market price expiring today
        // OrderBy(|underlying - strike|).ThenByDescending(expiry): a stable sort by the secondary key first
        contracts = py.sorted(py.sorted(chain, (x: any) => x.expiry, true), (x: any) => py.abs((chain.underlying.price - x.strike)));
        if (py.len(contracts) === 0) {
          continue;
        }
        if (contracts[0] !== null) {
          this.marketOrder(contracts[0].symbol, 1);
        }
      }
    } else {
      this.liquidate();
    }
    for (const kpv of py.iter(slice.bars)) {
      this.log(py.format("---> OnData: {0}, {1}, {2}", this.time, kpv.key.value, py.str(kpv.value.close)));
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    this.log(py.str(orderEvent));
  }
}
