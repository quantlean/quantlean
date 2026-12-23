// py2ts: manual — pandas DataFrame logic of the Python version is written over the managed enumerables; expected statistics: Algorithm.CSharp/FuturesChainsMultipleFullDataRegressionAlgorithm.cs
import * as py from '../_prelude/py';

export class FuturesChainsMultipleFullDataRegressionAlgorithm extends QCAlgorithm {
  declare _esContract: QCSymbol;
  declare _gcContract: QCSymbol;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    const esFuture = this.addFuture(Futures.Indices.SP500EMini).symbol;
    const gcFuture = this.addFuture(Futures.Metals.Gold).symbol;
    const chains = this.futuresChains([esFuture, gcFuture]);
    this._esContract = this.getContract(chains, esFuture);
    this._gcContract = this.getContract(chains, gcFuture);
    this.addFutureContract(this._esContract);
    this.addFutureContract(this._gcContract);
  }

  getContract(chains: FuturesChains, canonical: QCSymbol): QCSymbol {
    // Python: chains.data_frame rows whose canonical is the requested one, expiring within 6 months,
    // sorted by expiry desc, lastprice asc; the first row's contract symbol
    const contracts: FuturesContract[] = py.list(chains.get(canonical))
      .filter((c) => c.expiry.getTime() - this.time.getTime() <= 180 * 86400000)
      .sort((a, b) => b.expiry.getTime() - a.expiry.getTime() || a.lastPrice - b.lastPrice);
    return contracts[0].symbol;
  }

  onData(data: Slice): void {
    // Do some trading with the selected contract for sample purposes
    if (!this.portfolio.invested) {
      this.setHoldings(this._esContract, 0.25);
      this.setHoldings(this._gcContract, 0.25);
    } else {
      this.liquidate();
    }
  }
}
