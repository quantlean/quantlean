// py2ts: manual — pandas DataFrame logic of the Python version is written over the managed enumerables; expected statistics: Algorithm.CSharp/FutureUniverseHistoryRegressionAlgorithm.cs
import * as py from '../_prelude/py';

export class FutureUniverseHistoryRegressionAlgorithm extends QCAlgorithm {
  initialize(): void {
    this.setStartDate(2013, 10, 11);
    this.setEndDate(2013, 10, 11);
    const canonical = this.addFuture(Futures.Indices.SP500EMini).symbol;
    // Python: history(FutureUniverse, 3, flatten=True) — a frame indexed by (date, symbol), 3 dates expected
    const chains: FutureUniverse[] = py.list(this.history(FutureUniverse, canonical, 3, Resolution.Daily)); // C#: History<FutureUniverse>(future, 3, Resolution.Daily)
    if (chains.length !== 3) {
      throw Object.assign(new Error(`Expected 3 future chains from history request, but got ${chains.length}`), { name: "RegressionTestException" });
    }
    for (const chain of chains) {
      const date = chain.endTime;
      const expectedChain = py.list(this.futureChainProvider.getFutureContractList(canonical, date));
      const actualChain = py.list(chain.data);
      if (expectedChain.length !== actualChain.length) {
        throw Object.assign(new Error(`Expected ${expectedChain.length} futures in chain on ${date}, but got ${actualChain.length}`), { name: "RegressionTestException" });
      }
      actualChain.forEach((data, i) => {
        if (!py.eq(data.symbol, expectedChain[i])) {
          throw Object.assign(new Error(`Expected symbol ${expectedChain[i]} at index ${i} on ${date}, but got ${data.symbol}`), { name: "RegressionTestException" });
        }
      });
    }
  }
}
