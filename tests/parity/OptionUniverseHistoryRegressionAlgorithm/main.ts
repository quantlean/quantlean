// py2ts: manual — pandas DataFrame logic of the Python version is written over the managed enumerables; expected statistics: Algorithm.CSharp/OptionUniverseHistoryRegressionAlgorithm.cs
import * as py from '../_prelude/py';

export class OptionUniverseHistoryRegressionAlgorithm extends QCAlgorithm {
  initialize(): void {
    this.setStartDate(2015, 12, 25);
    this.setEndDate(2015, 12, 25);
    const canonical = this.addOption("GOOG").symbol;
    // Python: history(option, 3, flatten=True) — a frame indexed by (date, symbol), 3 dates expected
    const chains: OptionUniverse[] = py.list(this.history(OptionUniverse, canonical, 3));
    if (chains.length !== 3) {
      throw Object.assign(new Error(`Expected 3 option chains from history request, but got ${chains.length}`), { name: "AssertionError" });
    }
    for (const chain of chains) {
      const date = chain.endTime;
      const expectedChain = py.list(this.optionChainProvider.getOptionContractList(canonical, date));
      const actualChain = py.list(chain.data);
      if (expectedChain.length !== actualChain.length) {
        throw Object.assign(new Error(`Expected ${expectedChain.length} options in chain on ${date}, but got ${actualChain.length}`), { name: "AssertionError" });
      }
      actualChain.forEach((data, i) => {
        if (!py.eq(data.symbol, expectedChain[i])) {
          throw Object.assign(new Error(`Expected symbol ${expectedChain[i]} at index ${i} on ${date}, but got ${data.symbol}`), { name: "AssertionError" });
        }
      });
    }
  }
}
