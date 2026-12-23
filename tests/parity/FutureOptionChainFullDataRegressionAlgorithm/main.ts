// py2ts: manual — pandas DataFrame logic of the Python version is written over the managed enumerables; expected statistics: Algorithm.CSharp/FutureOptionChainFullDataRegressionAlgorithm.cs
import * as py from '../_prelude/py';

export class FutureOptionChainFullDataRegressionAlgorithm extends QCAlgorithm {
  declare _optionContract: QCSymbol;

  initialize(): void {
    this.setStartDate(2020, 1, 6);
    this.setEndDate(2020, 1, 6);
    const futureContract = this.addFutureContract(
      QCSymbol.createFuture(Futures.Indices.SP500EMini, Market.CME, py.datetime(2020, 3, 20)),
      Resolution.Minute).symbol;
    // Python: option_chain(future_contract, flatten=True).data_frame, rows with expiry <= time + 120 days,
    // sorted by expiry desc, strike desc, lastprice asc; the first row's symbol
    const contracts: OptionContract[] = py.list(this.optionChain(futureContract))
      .filter((c) => c.expiry.getTime() - this.time.getTime() <= 120 * 86400000)
      .sort((a, b) => b.expiry.getTime() - a.expiry.getTime() || b.strike - a.strike || a.lastPrice - b.lastPrice);
    this._optionContract = contracts[0].symbol;
    this.addFutureOptionContract(this._optionContract);
  }

  onData(data: Slice): void {
    // Do some trading with the selected contract for sample purposes
    if (!this.portfolio.invested) {
      this.setHoldings(this._optionContract, 0.5);
    } else {
      this.liquidate();
    }
  }
}
