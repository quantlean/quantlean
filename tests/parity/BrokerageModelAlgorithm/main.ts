// Port of Algorithm.Python/BrokerageModelAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BrokerageModelAlgorithm.cs. py2ts: manual
import * as py from '../_prelude/py';

export class BrokerageModelAlgorithm extends QCAlgorithm {
  declare last: any;

  initialize() {
    this.setCash(100000); // Set Strategy Cash
    this.setStartDate(2013, 10, 7); // Set Start Date
    this.setEndDate(2013, 10, 11); // Set End Date
    this.addEquity("SPY", Resolution.Second);
    // there are two ways to set your brokerage model. The easiest would be to call
    // self.set_brokerage_model( BrokerageName ) # BrokerageName is an enum
    // self.set_brokerage_model(BrokerageName.INTERACTIVE_BROKERS_BROKERAGE)
    // self.set_brokerage_model(BrokerageName.DEFAULT)
    // the other way is to call SetBrokerageModel( IBrokerageModel ) with your
    // own custom model. I've defined a simple extension to the default brokerage
    // model to take into account a requirement to maintain 500 cash in the account at all times
    this.setBrokerageModel(new MinimumAccountBalanceBrokerageModel(this, 500.0));
    this.last = 1;
  }

  onData(slice: Slice) {
    if (!this.portfolio.invested) {
      this.setHoldings("SPY", this.last);
      if (py.getItem(this.portfolio, "SPY").quantity === 0) {
        this.debug(py.add(py.str(this.time), " - Failed to purchase stock"));
        this.last *= 0.95;
      } else {
        this.debug(py.format("{} - Purchased Stock @ SetHoldings( {} )", this.time, this.last));
      }
    }
  }
}

/** Custom brokerage model that requires clients to maintain a minimum cash balance */
export class MinimumAccountBalanceBrokerageModel extends DefaultBrokerageModel {
  declare algorithm: any;
  declare minimumAccountBalance: any;

  constructor(algorithm: any, minimumAccountBalance: any) {
    super();
    this.algorithm = algorithm;
    this.minimumAccountBalance = minimumAccountBalance;
  }

  /** Prevent orders which would bring the account below a minimum cash balance */
  canSubmitOrder(security: Security, order: Order, message: BrokerageMessageEvent): [boolean, BrokerageMessageEvent | null] {
    // we want to model brokerage requirement of minimum_account_balance cash value in account
    const orderCost = order.getValue(security);
    const cash = this.algorithm.portfolio.cash;
    const cashAfterOrder = (cash - orderCost);
    if (cashAfterOrder < this.minimumAccountBalance) {
      message = new BrokerageMessageEvent(BrokerageMessageType.Warning, "InsufficientRemainingCapital", py.format("Account must maintain a minimum of ${0} USD at all times. Order ID: {1}", this.minimumAccountBalance, order.id));
      this.algorithm.error(py.str(message));
      return [false, message];
    }
    return [true, null];
  }
}
