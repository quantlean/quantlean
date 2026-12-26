// Port of Algorithm.Python/BasicTemplateFuturesConsolidationAlgorithm.py (draft by scripts/py2ts.py, then hand edited; py2ts: manual). Expected statistics: Algorithm.CSharp/BasicTemplateFuturesConsolidationAlgorithm.cs.
// The C# original is the reference (its statistics come from the native, unpatched LEAN on the generated data in
// tests/regression/synthetic-data); where the Python twin diverges from it, this port follows the C#:
//   - start date 2013-10-08 (the Python starts on 2013-10-07), consolidators are added from the chain in OnData (the Python adds them in on_securities_changed) and the benchmark is a constant 0
import * as py from '../_prelude/py';

export class BasicTemplateFuturesConsolidationAlgorithm extends QCAlgorithm {
  static readonly RootSP500 = Futures.Indices.SP500EMini;
  declare _futureContracts: Set<string>;

  initialize() {
    this._futureContracts = new Set();
    this.setStartDate(2013, 10, 8);
    this.setEndDate(2013, 10, 11);
    this.setCash(1000000);
    // Subscribe and set our expiry filter for the futures chain
    const futureSP500 = this.addFuture(BasicTemplateFuturesConsolidationAlgorithm.RootSP500);
    // set our expiry filter for this future chain
    // SetFilter method accepts TimeSpan objects or integer for days.
    futureSP500.setFilter(0, 182);
    this.setBenchmark((x: any) => 0);
  }

  onData(slice: Slice) {
    for (const chain of py.iter(slice.futureChains)) {
      for (const contract of py.iter(chain.value)) {
        const key = py.str(contract.symbol.id);
        if (!this._futureContracts.has(key)) {
          this._futureContracts.add(key);
          const consolidator = new QuoteBarConsolidator(TimeSpan.fromMinutes(5));
          consolidator.dataConsolidated.add(this.onDataConsolidated.bind(this));
          this.subscriptionManager.addConsolidator(contract.symbol, consolidator);
          this.log("Added new consolidator for " + contract.symbol.value);
        }
      }
    }
  }

  onDataConsolidated(sender: any, quoteBar: QuoteBar): void {
    this.log("OnDataConsolidated called");
    this.log(py.str(quoteBar));
  }
}
