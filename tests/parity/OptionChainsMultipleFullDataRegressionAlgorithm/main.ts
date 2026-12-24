// py2ts: manual — pandas DataFrame logic of the Python version is written over the managed enumerables; expected statistics: Algorithm.CSharp/OptionChainsMultipleFullDataRegressionAlgorithm.cs
import * as py from '../_prelude/py';

export class OptionChainsMultipleFullDataRegressionAlgorithm extends QCAlgorithm {
  declare _googOptionContract: QCSymbol;
  declare _spxOptionContract: QCSymbol;

  initialize(): void {
    this.setStartDate(2015, 12, 24);
    this.setEndDate(2015, 12, 24);
    this.setCash(100000);
    const goog = this.addEquity("GOOG").symbol;
    const spx = this.addIndex("SPX").symbol;
    const chains = this.optionChains([goog, spx]);
    this._googOptionContract = this.getContract(chains, goog, py.timedelta({ days: 10 }));
    this._spxOptionContract = this.getContract(chains, spx, py.timedelta({ days: 60 }));
    this.addOptionContract(this._googOptionContract);
    this.addIndexOptionContract(this._spxOptionContract);
  }

  getContract(chains: OptionChains, underlying: QCSymbol, expirySpan: TimeSpan): QCSymbol {
    // Python: chains.data_frame rows whose canonical.underlying is the requested underlying, expiring within expiry_span,
    // with implied volatility > 0.5 and delta < 0.5; the one with the latest expiry (stable sort: first of the equal maxima)
    const limit = this.time.getTime() + expirySpan.totalMilliseconds;
    const contracts: OptionContract[] = py.list(chains)
      .filter((kv) => py.eq(kv.key.underlying, underlying))
      .flatMap((kv) => py.list(kv.value))
      .filter((c) => c.expiry.getTime() <= limit && c.impliedVolatility > 0.5 && c.greeks.delta < 0.5);
    return py.sorted(contracts, (c: OptionContract) => c.expiry, true)[0].symbol;
  }

  onData(data: Slice): void {
    // Do some trading with the selected contract for sample purposes
    if (!this.portfolio.invested) {
      this.marketOrder(this._googOptionContract, 1);
    } else {
      this.liquidate();
    }
  }
}
