// Port of Algorithm.Python/CustomMarginInterestRateModelAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CustomMarginInterestRateModelAlgorithm.cs.
import * as py from '../_prelude/py';

export class CustomMarginInterestRateModelAlgorithm extends QCAlgorithm {
  declare _cashAfterOrder: any;
  declare _marginInterestRateModel: any;
  declare _spy: any;

  initialize() {
    this.setStartDate(2013, 10, 1);
    this.setEndDate(2013, 10, 31);
    const security = this.addEquity("SPY", Resolution.Hour);
    this._spy = security.symbol;
    // set the margin interest rate model
    this._marginInterestRateModel = new CustomMarginInterestRateModel();
    security.setMarginInterestRateModel(this._marginInterestRateModel);
    this._cashAfterOrder = 0;
  }

  onData(data: Slice) {
    if (!this.portfolio.invested) {
      this.setHoldings(this._spy, 1);
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    if (orderEvent.status === OrderStatus.Filled) {
      this._cashAfterOrder = this.portfolio.cash;
    }
  }

  onEndOfAlgorithm() {
    if (this._marginInterestRateModel.callCount === 0) {
      throw Object.assign(new Error("CustomMarginInterestRateModel was not called"), { name: "AssertionError" });
    }
    const expectedCash = (this._cashAfterOrder * Math.pow((1 + this._marginInterestRateModel.interestRate), this._marginInterestRateModel.callCount));
    if (py.abs((this.portfolio.cash - expectedCash)) > 1e-10) {
      throw Object.assign(new Error(`Expected cash ${expectedCash} but got ${this.portfolio.cash}`), { name: "AssertionError" });
    }
  }
}

export class CustomMarginInterestRateModel {
  declare callCount: any;
  declare interestRate: any;

  constructor() {
    this.interestRate = 0.01;
    this.callCount = 0;
  }

  applyMarginInterestRate(parameters: MarginInterestRateParameters) {
    const security = parameters.security;
    const positionValue = security.holdings.getQuantityValue(security.holdings.quantity);
    if (positionValue.amount > 0) {
      positionValue.cash.addAmount((this.interestRate * positionValue.cash.amount));
      this.callCount += 1;
    }
  }
}
