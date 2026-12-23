// py2ts: manual — pandas DataFrame logic of the Python version is written over the managed enumerables; expected statistics: Algorithm.CSharp/FutureOptionChainsMultipleFullDataRegressionAlgorithm.cs
import * as py from '../_prelude/py';

export class FutureOptionChainsMultipleFullDataRegressionAlgorithm extends QCAlgorithm {
  declare _esOptionContract: QCSymbol;
  declare _gcOptionContract: QCSymbol;

  initialize(): void {
    this.setStartDate(2020, 1, 6);
    this.setEndDate(2020, 1, 6);
    const esFutureContract = this.addFutureContract(
      QCSymbol.createFuture(Futures.Indices.SP500EMini, Market.CME, py.datetime(2020, 3, 20)),
      Resolution.Minute).symbol;
    const gcFutureContract = this.addFutureContract(
      QCSymbol.createFuture(Futures.Metals.Gold, Market.COMEX, py.datetime(2020, 4, 28)),
      Resolution.Minute).symbol;
    const chains = this.optionChains([esFutureContract, gcFutureContract]);
    this._esOptionContract = this.getContract(chains, esFutureContract);
    this._gcOptionContract = this.getContract(chains, gcFutureContract);
    this.addFutureOptionContract(this._esOptionContract);
    this.addFutureOptionContract(this._gcOptionContract);
  }

  getContract(chains: OptionChains, underlying: QCSymbol): QCSymbol {
    // Python: chains.data_frame rows whose canonical.underlying is the requested underlying, expiring within 4 months,
    // sorted by expiry desc, strike desc, lastprice asc; the first row's contract symbol
    const contracts: OptionContract[] = py.list(chains)
      .filter((kv) => py.eq(kv.key.underlying, underlying))
      .flatMap((kv) => py.list(kv.value))
      .filter((c) => c.expiry.getTime() - this.time.getTime() <= 120 * 86400000)
      .sort((a, b) => b.expiry.getTime() - a.expiry.getTime() || b.strike - a.strike || a.lastPrice - b.lastPrice);
    return contracts[0].symbol;
  }

  onData(data: Slice): void {
    // Do some trading with the selected contract for sample purposes
    if (!this.portfolio.invested) {
      this.setHoldings(this._esOptionContract, 0.25);
      this.setHoldings(this._gcOptionContract, 0.25);
    } else {
      this.liquidate();
    }
  }
}
