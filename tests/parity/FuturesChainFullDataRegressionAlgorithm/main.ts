// py2ts: manual — pandas DataFrame logic of the Python version is written over the managed enumerables; expected statistics: Algorithm.CSharp/FuturesChainFullDataRegressionAlgorithm.cs
import * as py from '../_prelude/py';

export class FuturesChainFullDataRegressionAlgorithm extends QCAlgorithm {
  declare _futureContract: QCSymbol;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    const future = this.addFuture(Futures.Indices.SP500EMini, Resolution.Minute).symbol;
    // Python: futures_chain(future, flatten=True).data_frame
    const chain: FuturesContract[] = py.list(this.futuresChain(future));
    for (const row of chain) {
      if (row.bidPrice === 0 && row.askPrice === 0 && row.volume === 0) {
        throw Object.assign(new Error("FuturesChain() returned contract with no data."), { name: "AssertionError" });
      }
    }
    // Get contracts expiring within 6 months, with the latest expiration date, and lowest price
    const contracts = chain
      .filter((c) => c.expiry.getTime() - this.time.getTime() <= 180 * 86400000)
      .sort((a, b) => b.expiry.getTime() - a.expiry.getTime() || a.lastPrice - b.lastPrice);
    this._futureContract = contracts[0].symbol;
    this.addFutureContract(this._futureContract);
  }

  onData(data: Slice): void {
    // Do some trading with the selected contract for sample purposes
    if (!this.portfolio.invested) {
      this.setHoldings(this._futureContract, 0.5);
    } else {
      this.liquidate();
    }
  }
}
