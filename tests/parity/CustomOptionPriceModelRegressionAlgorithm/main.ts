// Port of Algorithm.Python/CustomOptionPriceModelRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CustomOptionPriceModelRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class CustomOptionPriceModelRegressionAlgorithm extends QCAlgorithm {
  declare _optionPriceModel: any;
  declare _optionSymbol: any;

  initialize() {
    this.setStartDate(2015, 12, 24);
    this.setEndDate(2015, 12, 24);
    this.setCash(100000);
    const option = this.addOption("GOOG");
    this._optionSymbol = option.symbol;
    option.setFilter((u: any) => u.standardsOnly().strikes(-2, +2).expiration(0, 180));
    this._optionPriceModel = new CustomOptionPriceModel();
    option.setPriceModel(this._optionPriceModel);
  }

  onData(slice: Slice) {
    if (this.portfolio.invested) {
      return;
    }
    const chain = py.get(slice.optionChains, this._optionSymbol);
    if (!chain) {
      return;
    }
    const contracts = py.sorted(py.sorted(py.sorted(chain, (x: any) => py.abs((chain.underlying.price - x.strike))), (x: any) => x.expiry, true), (x: any) => x.right, true);
    if (py.len(contracts) === 0) {
      return;
    }
    if (contracts[0].theoreticalPrice > 0) {
      this.marketOrder(contracts[0].symbol, 1);
    }
  }

  onEndOfAlgorithm() {
    if (this._optionPriceModel.evaluationCount === 0) {
      throw new RegressionTestException("CustomOptionPriceModel.Evaluate() was never called");
    }
  }
}

export class CustomOptionPriceModel {
  declare evaluationCount: any;

  constructor() {
    this.evaluationCount = 0;
  }

  evaluate(parameters: any) {
    let intrinsic: any;
    this.evaluationCount += 1;
    const contract = parameters.contract;
    const underlying = contract.underlyingLastPrice;
    const strike = contract.strike;
    const greeks = new Greeks(0.5, 0.2, 0.15, 0.05, 0.1, 2.0);
    if (contract.right === OptionRight.Call) {
      intrinsic = Math.max(0, (underlying - strike));
    } else {
      intrinsic = Math.max(0, (strike - underlying));
      // Delta and Rho are negative for a put
      greeks.delta *= -1;
      greeks.rho *= -1;
    }
    const theoreticalPrice = (intrinsic + 1.0);
    const impliedVolatility = 0.2;
    return new OptionPriceModelResult(theoreticalPrice, impliedVolatility, greeks);
  }
}
