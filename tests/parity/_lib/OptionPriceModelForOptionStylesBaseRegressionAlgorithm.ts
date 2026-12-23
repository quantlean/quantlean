// Port of Algorithm.Python/OptionPriceModelForOptionStylesBaseRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited).
import * as py from '../_prelude/py';

export class OptionPriceModelForOptionStylesBaseRegressionAlgorithm extends QCAlgorithm {
  declare _checkGreeks: any;
  declare _option: any;
  declare _optionStyleIsSupported: any;
  declare _triedGreeksCalculation: any;

  constructor() {
    super();
    this._optionStyleIsSupported = false;
    this._checkGreeks = true;
    this._triedGreeksCalculation = false;
    this._option = null;
  }

  onData(slice: Slice) {
    if (this.isWarmingUp) {
      return;
    }
    for (const kvp of py.iter(slice.optionChains)) {
      if ((!this._option || !py.eq(kvp.key, this._option.symbol))) {
        continue;
      }
      this.checkGreeks(py.list(kvp.value).map((contract: any) => contract));
    }
  }

  onEndOfDay(symbol: QCSymbol) {
    this._checkGreeks = true;
  }

  onEndOfAlgorithm() {
    if (!this._triedGreeksCalculation) {
      throw Object.assign(new Error("Expected greeks to be accessed"), { name: "AssertionError" });
    }
  }

  init(option: Option, optionStyleIsSupported: boolean) {
    this._option = option;
    this._optionStyleIsSupported = optionStyleIsSupported;
    this._checkGreeks = true;
    this._triedGreeksCalculation = false;
  }

  checkGreeks(contracts: any) {
    let greeks: any;
    let optionStyleStr: any;
    if ((!this._checkGreeks || py.len(contracts) === 0 || !this._option)) {
      return;
    }
    this._checkGreeks = false;
    this._triedGreeksCalculation = true;
    for (const contract of py.iter(contracts)) {
      greeks = null;
      try {
        greeks = contract.greeks;
        // Greeks should have not been successfully accessed if the option style is not supported
        optionStyleStr = (this._option.style === OptionStyle.American ? "American" : "European");
        if (!this._optionStyleIsSupported) {
          throw Object.assign(new Error(`Expected greeks not to be calculated for ${contract.symbol.value}, an ${optionStyleStr} style option, using ${this._option.priceModel.constructor.name}, which does not support them, but they were`), { name: "AssertionError" });
        }
      } catch (e: any) {
        if (this._optionStyleIsSupported) {
          throw Object.assign(new Error(`Expected greeks to be calculated for ${contract.symbol.value}, an ${optionStyleStr} style option, using ${this._option.priceModel.constructor.name}, which supports them, but they were not`), { name: "AssertionError" });
        }
      }
      // Greeks should be valid if they were successfully accessed for supported option style
      // Delta can be {-1, 0, 1} if the price is too wild, rho can be 0 if risk free rate is 0
      // Vega can be 0 if the price is very off from theoretical price, Gamma = 0 if Delta belongs to {-1, 1}
      if ((this._optionStyleIsSupported && (!py.truthy(greeks) || ((contract.right === OptionRight.Call && (greeks.delta < 0.0 || greeks.delta > 1.0 || greeks.rho < 0.0)) || (contract.right === OptionRight.Put && (greeks.delta < -1.0 || greeks.delta > 0.0 || greeks.rho > 0.0)) || greeks.theta === 0.0 || greeks.vega < 0.0 || greeks.gamma < 0.0)))) {
        throw Object.assign(new Error(`Expected greeks to have valid values. Greeks were: Delta: ${greeks.delta}, Rho: ${greeks.rho}, Theta: ${greeks.theta}, Vega: ${greeks.vega}, Gamma: ${greeks.gamma}`), { name: "AssertionError" });
      }
    }
  }
}
