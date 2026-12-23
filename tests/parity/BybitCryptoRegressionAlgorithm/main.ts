// Port of Algorithm.Python/BybitCryptoRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BybitCryptoRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class BybitCryptoRegressionAlgorithm extends QCAlgorithm {
  declare btcUsdt: any;
  declare fast: any;
  declare liquidated: any;
  declare slow: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2022, 12, 13);
    this.setEndDate(2022, 12, 13);
    // Set account currency (USDT)
    this.setAccountCurrency("USDT");
    // Set strategy cash (USD)
    this.setCash(100000);
    // Add some coin as initial holdings
    // When connected to a real brokerage, the amount specified in SetCash
    // will be replaced with the amount in your actual account.
    this.setCash("BTC", 1);
    this.setBrokerageModel(BrokerageName.Bybit, AccountType.Cash);
    this.btcUsdt = this.addCrypto("BTCUSDT").symbol;
    // create two moving averages
    this.fast = this.ema(this.btcUsdt, 30, Resolution.Minute);
    this.slow = this.ema(this.btcUsdt, 60, Resolution.Minute);
    this.liquidated = false;
  }

  onData(data: Slice) {
    let limitPrice: any;
    if ((py.getItem(this.portfolio.cashBook, "USDT").conversionRate === 0 || py.getItem(this.portfolio.cashBook, "BTC").conversionRate === 0)) {
      this.log(`USDT conversion rate: ${py.getItem(this.portfolio.cashBook, "USDT").conversionRate}`);
      this.log(`BTC conversion rate: ${py.getItem(this.portfolio.cashBook, "BTC").conversionRate}`);
      throw Object.assign(new Error("Conversion rate is 0"), { name: "AssertionError" });
    }
    if (!this.slow.isReady) {
      return;
    }
    const btcAmount = py.getItem(this.portfolio.cashBook, "BTC").amount;
    if (this.fast > this.slow) {
      if ((btcAmount === 1 && !this.liquidated)) {
        this.buy(this.btcUsdt, 1);
      }
    } else if (btcAmount > 1) {
      this.liquidate(this.btcUsdt);
      this.liquidated = true;
    } else if ((btcAmount > 0 && this.liquidated && py.len(this.transactions.getOpenOrders()) === 0)) {
      limitPrice = py.round((py.getItem(this.securities, this.btcUsdt).price * 1.01), 2);
      this.limitOrder(this.btcUsdt, -btcAmount, limitPrice);
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    this.debug(py.format("{} {}", this.time, orderEvent.toString()));
  }

  onEndOfAlgorithm() {
    this.log(`${py.str(this.time)} - TotalPortfolioValue: ${this.portfolio.totalPortfolioValue}`);
    this.log(`${py.str(this.time)} - CashBook: ${this.portfolio.cashBook}`);
    const btcAmount = py.getItem(this.portfolio.cashBook, "BTC").amount;
    if (btcAmount > 0) {
      throw Object.assign(new Error(`BTC holdings should be zero at the end of the algorithm, but was ${btcAmount}`), { name: "AssertionError" });
    }
  }
}
