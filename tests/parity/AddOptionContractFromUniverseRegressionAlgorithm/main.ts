// Port of Algorithm.Python/AddOptionContractFromUniverseRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/AddOptionContractFromUniverseRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class AddOptionContractFromUniverseRegressionAlgorithm extends QCAlgorithm {
  declare _aapl: any;
  declare _expiration: any;
  declare _option: any;
  declare _securityChanges: any;
  declare _traded: any;
  declare _twx: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2014, 6, 5);
    this.setEndDate(2014, 6, 9);
    this._expiration = py.datetime(2014, 6, 21);
    this._securityChanges = null;
    this._option = null;
    this._traded = false;
    this._twx = QCSymbol.create("TWX", SecurityType.Equity, Market.USA);
    this._aapl = QCSymbol.create("AAPL", SecurityType.Equity, Market.USA);
    this.universeSettings.resolution = Resolution.Minute;
    this.universeSettings.dataNormalizationMode = DataNormalizationMode.Raw;
    this.addUniverse(this.selector.bind(this), this.selector.bind(this));
  }

  selector(fundamental: any) {
    if (this.time <= py.datetime(2014, 6, 5)) {
      return [this._twx];
    }
    return [this._aapl];
  }

  /**
   * OnData event is the primary entry point for your algorithm. Each new data point will be pumped in here.
   *
   * Arguments:
   *     data: Slice object keyed by symbol containing the stock data
   */
  onData(data: Slice) {
    if ((this._option !== null && py.getItem(this.securities, this._option).price !== 0 && !this._traded)) {
      this._traded = true;
      this.buy(this._option, 1);
    }
    if (py.eq(this.time, py.datetime(2014, 6, 6, 14, 0, 0))) {
      this.removeOptionContract(this._option);
    }
  }

  onSecuritiesChanged(changes: SecurityChanges) {
    let optionChain: any;
    let options: any;
    let option: any;
    if (this._securityChanges === null) {
      this._securityChanges = changes;
    } else {
      this._securityChanges += changes;
    }
    if (py.any(py.gen(changes.addedSecurities, (security: any) => security.symbol.securityType === SecurityType.Option))) {
      return;
    }
    for (const addedSecurity of py.iter(changes.addedSecurities)) {
      optionChain = this.optionChain(addedSecurity.symbol);
      options = py.sorted(optionChain, (x: any) => x.id.symbol);
      option = py.next(py.gen(options, (option: any) => option, (option: any) => ((py.eq(option.id.date, this._expiration) && option.id.optionRight === OptionRight.Call && option.id.optionStyle === OptionStyle.American))), null);
      this.addOptionContract(option);
      // just keep the first we got
      if (this._option === null) {
        this._option = option;
      }
    }
  }
}
