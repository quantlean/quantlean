// Port of Algorithm.Python/QLOptionPricingModelRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/QLOptionPricingModelRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class QLOptionPricingModelRegressionAlgorithm extends QCAlgorithm {
  declare _checked: any;
  declare _option: any;

  initialize() {
    this.setStartDate(2015, 12, 24);
    this.setEndDate(2015, 12, 24);
    this.setCash(100000);
    const equity = this.addEquity("GOOG");
    this._option = this.addOption(equity.symbol);
    this._option.setFilter((u: any) => u.strikes(-2, +2).expiration(0, 180));
    // Set the option price model to the default QL model
    this._option.setPriceModel(QLOptionPriceModelProvider.Instance.getOptionPriceModel(this._option.symbol));
    if (!((this._option.priceModel instanceof QLOptionPriceModel))) {
      throw new Error("Option pricing model was not set to QLOptionPriceModel, which should be the default");
    }
    this._checked = false;
  }

  onData(slice: Slice) {
    let theoreticalPrice: any;
    let iv: any;
    let greeks: any;
    if (this._checked) {
      return;
    }
    const chain = py.get(slice.optionChains, this._option.symbol);
    if (chain != null) {
      if (!((this._option.priceModel instanceof QLOptionPriceModel))) {
        throw new Error("Option pricing model was not set to QLOptionPriceModel");
      }
      for (const contract of py.iter(chain)) {
        theoreticalPrice = contract.theoreticalPrice;
        iv = contract.impliedVolatility;
        greeks = contract.greeks;
        this.log(((`${contract.symbol}:: Theoretical Price: ${theoreticalPrice}, IV: ${iv}, ` + `Delta: ${greeks.delta}, Gamma: ${greeks.gamma}, Vega: ${greeks.vega}, `) + `Theta: ${greeks.theta}, Rho: ${greeks.rho}, Lambda: ${greeks.lambda}`));
        this._checked = true;
      }
    }
  }

  onEndOfAlgorithm() {
    if (!this._checked) {
      throw new Error("Option chain was never received.");
    }
  }
}
