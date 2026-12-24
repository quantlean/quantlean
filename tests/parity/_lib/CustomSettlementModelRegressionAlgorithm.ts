// Port of Algorithm.Python/CustomSettlementModelRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited).
import * as py from '../_prelude/py';
import { CustomBrokerageModel } from '../CustomBrokerageModelRegressionAlgorithm/main';

export class CustomSettlementModelRegressionAlgorithm extends QCAlgorithm {
  declare spy: any;

  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(10000);
    this.spy = this.addEquity("SPY", Resolution.Daily);
    this.setSettlementModel(this.spy);
  }

  setSettlementModel(security: any) {
    this.setBrokerageModel(new CustomBrokerageModelWithCustomSettlementModel());
  }

  onData(slice: Slice) {
    let parameters: any;
    if (py.getItem(this.portfolio.cashBook, Currencies.USD).amount === 10000) {
      parameters = new ApplyFundsSettlementModelParameters(this.portfolio, this.spy, this.time, new CashAmount(101, Currencies.USD), null!);
      this.spy.settlementModel.applyFunds(parameters);
    }
  }

  onEndOfAlgorithm() {
    if (py.getItem(this.portfolio.cashBook, Currencies.USD).amount !== 10101) {
      throw Object.assign(new Error(`It was expected to have 10101 USD in Portfolio, but was ${py.getItem(this.portfolio.cashBook, Currencies.USD).amount}`), { name: "AssertionError" });
    }
    const parameters = new ScanSettlementModelParameters(this.portfolio, this.spy, py.datetime(2013, 10, 6));
    this.spy.settlementModel.scan(parameters);
    if (py.getItem(this.portfolio.cashBook, Currencies.USD).amount !== 10000) {
      throw Object.assign(new Error(`It was expected to have 10000 USD in Portfolio, but was ${py.getItem(this.portfolio.cashBook, Currencies.USD).amount}`), { name: "AssertionError" });
    }
  }
}

export class CustomSettlementModel {
  declare amount: any;
  declare currency: any;

  applyFunds(parameters: any) {
    this.currency = parameters.cashAmount.currency;
    this.amount = parameters.cashAmount.amount;
    py.getItem(parameters.portfolio.cashBook, this.currency).addAmount(this.amount);
  }

  scan(parameters: any) {
    if (py.eq(parameters.utcTime, py.datetime(2013, 10, 6))) {
      py.getItem(parameters.portfolio.cashBook, this.currency).addAmount(-this.amount);
    }
  }

  getUnsettledCash() {
    return null as any;
  }
}

export class CustomBrokerageModelWithCustomSettlementModel extends CustomBrokerageModel {
  getSettlementModel(security: any) {
    return new CustomSettlementModel();
  }
}
