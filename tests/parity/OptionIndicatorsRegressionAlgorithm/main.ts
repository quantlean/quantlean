// Port of Algorithm.Python/OptionIndicatorsRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OptionIndicatorsRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class OptionIndicatorsRegressionAlgorithm extends QCAlgorithm {
  declare delta: any;
  declare gamma: any;
  declare impliedVolatility: any;
  declare rho: any;
  declare theta: any;
  declare vega: any;

  initialize() {
    this.setStartDate(2014, 6, 5);
    this.setEndDate(2014, 6, 7);
    this.setCash(100000);
    this.addEquity("AAPL", Resolution.Minute);
    const option = QCSymbol.createOption("AAPL", Market.USA, OptionStyle.American, OptionRight.Put, 505, py.datetime(2014, 6, 27));
    this.addOptionContract(option, Resolution.Minute);
    this.impliedVolatility = this.iv(option, undefined, undefined, undefined, OptionPricingModelType.BlackScholes);
    this.delta = this.d(option, undefined, undefined, undefined, OptionPricingModelType.BinomialCoxRossRubinstein, OptionPricingModelType.BlackScholes);
    this.gamma = this.g(option, undefined, undefined, undefined, OptionPricingModelType.ForwardTree, OptionPricingModelType.BlackScholes);
    this.vega = this.v(option, undefined, undefined, undefined, OptionPricingModelType.ForwardTree, OptionPricingModelType.BlackScholes);
    this.theta = this.t(option, undefined, undefined, undefined, OptionPricingModelType.ForwardTree, OptionPricingModelType.BlackScholes);
    this.rho = this.r(option, undefined, undefined, undefined, OptionPricingModelType.ForwardTree, OptionPricingModelType.BlackScholes);
  }

  onEndOfAlgorithm() {
    if ((this.impliedVolatility.current.value === 0 || this.delta.current.value === 0 || this.gamma.current.value === 0 || this.vega.current.value === 0 || this.theta.current.value === 0 || this.rho.current.value === 0)) {
      throw Object.assign(new Error("Expected IV/greeks calculated"), { name: "AssertionError" });
    }
    this.debug(`Implied Volatility: ${this.impliedVolatility.current.value},
Delta: ${this.delta.current.value},
Gamma: ${this.gamma.current.value},
Vega: ${this.vega.current.value},
Theta: ${this.theta.current.value},
Rho: ${this.rho.current.value}`);
  }
}
