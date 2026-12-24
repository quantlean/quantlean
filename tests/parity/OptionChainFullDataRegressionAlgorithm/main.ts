// py2ts: manual — pandas DataFrame logic of the Python version is written over the managed enumerables; expected statistics: Algorithm.CSharp/OptionChainFullDataRegressionAlgorithm.cs
import * as py from '../_prelude/py';

export class OptionChainFullDataRegressionAlgorithm extends QCAlgorithm {
  declare _optionContract: QCSymbol;

  initialize(): void {
    this.setStartDate(2015, 12, 24);
    this.setEndDate(2015, 12, 24);
    this.setCash(100000);
    const goog = this.addEquity("GOOG").symbol;
    // Python: option_chain(goog, flatten=True).data_frame; rows expiring within 10 days with implied volatility > 0.5 and delta < 0.5;
    // the row with the latest expiration date (idxmax: the first of the equal maxima)
    const contracts: OptionContract[] = py.list(this.optionChain(goog))
      .filter((c) => c.expiry.getTime() - this.time.getTime() <= 10 * 86400000 && c.impliedVolatility > 0.5 && c.greeks.delta < 0.5);
    this._optionContract = py.sorted(contracts, (c: OptionContract) => c.expiry, true)[0].symbol;
    this.addOptionContract(this._optionContract);
  }

  onData(data: Slice): void {
    // Do some trading with the selected contract for sample purposes
    if (!this.portfolio.invested) {
      this.marketOrder(this._optionContract, 1);
    } else {
      this.liquidate();
    }
  }
}
