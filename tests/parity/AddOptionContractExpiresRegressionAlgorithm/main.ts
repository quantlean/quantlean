// Port of Algorithm.Python/AddOptionContractExpiresRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/AddOptionContractExpiresRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class AddOptionContractExpiresRegressionAlgorithm extends QCAlgorithm {
  declare _expiration: any;
  declare _option: any;
  declare _traded: any;
  declare _twx: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2014, 6, 5);
    this.setEndDate(2014, 6, 30);
    this._expiration = py.datetime(2014, 6, 21);
    this._option = null;
    this._traded = false;
    this._twx = QCSymbol.create("TWX", SecurityType.Equity, Market.USA);
    this.addUniverse("my-daily-universe-name", this.selector.bind(this));
  }

  selector(time: any) {
    return ["AAPL"];
  }

  /**
   * OnData event is the primary entry point for your algorithm. Each new data point will be pumped in here.
   *
   * Arguments:
   *     data: Slice object keyed by symbol containing the stock data
   */
  onData(data: Slice) {
    let chain: any;
    let options: any;
    let option: any;
    if (this._option === null) {
      chain = this.optionChain(this._twx);
      options = py.sorted(chain, (x: any) => x.id.symbol);
      option = py.next(py.gen(options, (option: any) => option, (option: any) => ((py.eq(option.id.date, this._expiration) && option.id.optionRight === OptionRight.Call && option.id.optionStyle === OptionStyle.American))), null);
      if (option !== null) {
        this._option = this.addOptionContract(option).symbol;
      }
    }
    if ((this._option !== null && py.getItem(this.securities, this._option).price !== 0 && !this._traded)) {
      this._traded = true;
      this.buy(this._option, 1);
    }
    if ((this.time > this._expiration && py.getItem(this.securities, this._twx).invested)) {
      this.liquidate(this._twx);
    }
  }
}
