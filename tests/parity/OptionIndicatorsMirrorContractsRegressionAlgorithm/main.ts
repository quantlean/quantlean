// Port of Algorithm.Python/OptionIndicatorsMirrorContractsRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OptionIndicatorsMirrorContractsRegressionAlgorithm.cs.
// py2ts: manual — scipy.optimize.brentq → py.brentq; CalculateIV is a protected override.
import * as py from '../_prelude/py';

export class OptionIndicatorsMirrorContractsRegressionAlgorithm extends QCAlgorithm {
  declare _delta: any;
  declare _gamma: any;
  declare _impliedVolatility: any;
  declare _rho: any;
  declare _theta: any;
  declare _vega: any;

  initialize() {
    this.setStartDate(2014, 6, 5);
    this.setEndDate(2014, 6, 9);
    this.setCash(100000);
    const equity = this.addEquity("AAPL", Resolution.Daily).symbol;
    const option = QCSymbol.createOption("AAPL", Market.USA, OptionStyle.American, OptionRight.Put, 650, py.datetime(2014, 6, 21));
    this.addOptionContract(option, Resolution.Daily);
    // add the call counter side of the mirrored pair
    const mirrorOption = QCSymbol.createOption("AAPL", Market.USA, OptionStyle.American, OptionRight.Call, 650, py.datetime(2014, 6, 21));
    this.addOptionContract(mirrorOption, Resolution.Daily);
    this._delta = this.d(option, mirrorOption, undefined, undefined, OptionPricingModelType.BinomialCoxRossRubinstein, OptionPricingModelType.BlackScholes);
    this._gamma = this.g(option, mirrorOption, undefined, undefined, OptionPricingModelType.ForwardTree, OptionPricingModelType.BlackScholes);
    this._vega = this.v(option, mirrorOption, undefined, undefined, OptionPricingModelType.ForwardTree, OptionPricingModelType.BlackScholes);
    this._theta = this.t(option, mirrorOption, undefined, undefined, OptionPricingModelType.ForwardTree, OptionPricingModelType.BlackScholes);
    this._rho = this.r(option, mirrorOption, undefined, undefined, OptionPricingModelType.ForwardTree, OptionPricingModelType.BlackScholes);
    // A custom IV indicator with custom calculation of IV
    const riskFreeRateModel = new InterestRateProvider();
    const dividendYieldModel = new DividendYieldProvider(equity);
    this._impliedVolatility = new CustomImpliedVolatility(option, mirrorOption, riskFreeRateModel, dividendYieldModel);
    this.registerIndicator(option, this._impliedVolatility, new QuoteBarConsolidator(py.timedelta({ days: 1 })));
    this.registerIndicator(mirrorOption, this._impliedVolatility, new QuoteBarConsolidator(py.timedelta({ days: 1 })));
    this.registerIndicator(equity, this._impliedVolatility, new TradeBarConsolidator(py.timedelta({ days: 1 })));
    // custom IV smoothing function: assume the lower IV is more "fair"
    const smoothingFunc = (iv: any, mirrorIv: any) => Math.min(iv, mirrorIv);
    // set the smoothing function
    this._delta.impliedVolatility.setSmoothingFunction(smoothingFunc);
    this._gamma.impliedVolatility.setSmoothingFunction(smoothingFunc);
    this._vega.impliedVolatility.setSmoothingFunction(smoothingFunc);
    this._theta.impliedVolatility.setSmoothingFunction(smoothingFunc);
    this._rho.impliedVolatility.setSmoothingFunction(smoothingFunc);
  }

  onEndOfAlgorithm() {
    if ((!this._impliedVolatility.isReady || !this._delta.isReady || !this._gamma.isReady || !this._vega.isReady || !this._theta.isReady || !this._rho.isReady)) {
      throw Object.assign(new Error("Expected IV/greeks calculated"), { name: "AssertionError" });
    }
    this.debug(`Implied Volatility: ${this._impliedVolatility.current.value},
Delta: ${this._delta.current.value},
Gamma: ${this._gamma.current.value},
Vega: ${this._vega.current.value},
Theta: ${this._theta.current.value},
Rho: ${this._rho.current.value}`);
  }
}

export class CustomImpliedVolatility extends ImpliedVolatility {
  constructor(option: QCSymbol, mirrorOption: QCSymbol, riskFreeRateModel: any, dividendYieldModel: any) {
    super(option, riskFreeRateModel, dividendYieldModel, mirrorOption);
    this.setSmoothingFunction((iv: number, mirrorIv: number) => iv);
  }

  protected calculateIV(timeTillExpiry: number): number {
    const underlyingPrice = Number(this.underlyingPrice.current.value);
    const optionPrice = Number(this.price.current.value);
    const mirrorOptionPrice = Number(this.oppositePrice.current.value);
    const strike = Number(this.strike);
    const riskFreeRate = Number(this.riskFreeRate.current.value);
    const dividendYield = Number(this.dividendYield.current.value);
    // we demonstrate put-call parity calculation here, but note that it is not suitable for American options
    const f = (vol: number) => {
      const callBlackPrice = OptionGreekIndicatorsHelper.blackTheoreticalPrice(vol, underlyingPrice, strike, timeTillExpiry, riskFreeRate, dividendYield, OptionRight.Call);
      const putBlackPrice = OptionGreekIndicatorsHelper.blackTheoreticalPrice(vol, underlyingPrice, strike, timeTillExpiry, riskFreeRate, dividendYield, OptionRight.Put);
      return optionPrice + mirrorOptionPrice - callBlackPrice - putBlackPrice;
    };
    try {
      return py.brentq(f, 1e-7, 2.0, 1e-4, 100);
    } catch (e: any) {
      console.log("ImpliedVolatility.calculate_i_v(): Fail to converge, returning 0.");
      return 0.0;
    }
  }
}
