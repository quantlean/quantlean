// Port of Algorithm.Python/BasicTemplateCryptoAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicTemplateCryptoAlgorithm.cs.
import * as py from '../_prelude/py';

export class BasicTemplateCryptoAlgorithm extends QCAlgorithm {
  declare fast: any;
  declare slow: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2018, 4, 4); // Set Start Date
    this.setEndDate(2018, 4, 4); // Set End Date
    // Although typically real brokerages such as GDAX only support a single account currency,
    // here we add both USD and EUR to demonstrate how to handle non-USD account currencies.
    // Set Strategy Cash (USD)
    this.setCash(10000);
    // Set Strategy Cash (EUR)
    // EUR/USD conversion rate will be updated dynamically
    this.setCash("EUR", 10000);
    // Add some coins as initial holdings
    // When connected to a real brokerage, the amount specified in SetCash
    // will be replaced with the amount in your actual account.
    this.setCash("BTC", 1);
    this.setCash("ETH", 5);
    this.setBrokerageModel(BrokerageName.GDAX, AccountType.Cash);
    // You can uncomment the following lines when live trading with GDAX,
    // to ensure limit orders will only be posted to the order book and never executed as a taker (incurring fees).
    // Please note this statement has no effect in backtesting or paper trading.
    // self.default_order_properties = GDAXOrderProperties()
    // self.default_order_properties.post_only = True
    // Find more symbols here: http://quantconnect.com/data
    this.addCrypto("BTCUSD", Resolution.Minute);
    this.addCrypto("ETHUSD", Resolution.Minute);
    this.addCrypto("BTCEUR", Resolution.Minute);
    const symbol = this.addCrypto("LTCUSD", Resolution.Minute).symbol;
    // create two moving averages
    this.fast = this.ema(symbol, 30, Resolution.Minute);
    this.slow = this.ema(symbol, 60, Resolution.Minute);
  }

  /**
   * OnData event is the primary entry point for your algorithm. Each new data point will be pumped in here.
   *
   * Arguments:
   *     data: Slice object keyed by symbol containing the stock data
   */
  onData(data: Slice) {
    let limitPrice: any;
    let quantity: any;
    let usdTotal: any;
    let usdReserved: any;
    let usdAvailable: any;
    // Note: all limit orders in this algorithm will be paying taker fees,
    // they shouldn't, but they do (for now) because of this issue:
    // https://github.com/QuantConnect/Lean/issues/1852
    if ((py.hour(this.time) === 1 && py.minute(this.time) === 0)) {
      limitPrice = py.round((py.getItem(this.securities, "ETHUSD").price * 1.01), 2);
      quantity = py.getItem(this.portfolio.cashBook, "ETH").amount;
      this.limitOrder("ETHUSD", -quantity, limitPrice);
    } else if ((py.hour(this.time) === 2 && py.minute(this.time) === 0)) {
      usdTotal = py.getItem(this.portfolio.cashBook, "USD").amount;
      limitPrice = py.round((py.getItem(this.securities, "BTCUSD").price * 0.95), 2);
      // use only half of our total USD
      quantity = ((usdTotal * 0.5) / limitPrice);
      this.limitOrder("BTCUSD", quantity, limitPrice);
    } else if ((py.hour(this.time) === 2 && py.minute(this.time) === 1)) {
      usdTotal = py.getItem(this.portfolio.cashBook, "USD").amount;
      usdReserved = py.sum(py.gen(py.list(this.transactions.getOpenOrders()).filter((x: any) => (x.direction === OrderDirection.Buy && x.type === OrderType.Limit && (x.symbol.value === "BTCUSD" || x.symbol.value === "ETHUSD"))).map((x: any) => x), (x: any) => (x.quantity * x.limitPrice)));
      usdAvailable = (usdTotal - usdReserved);
      this.debug(py.format("usd_available: {}", usdAvailable));
      // Submit a marketable buy limit order for ETH at 1% above the current price
      limitPrice = py.round((py.getItem(this.securities, "ETHUSD").price * 1.01), 2);
      // use all of our available USD
      quantity = (usdAvailable / limitPrice);
      // this order will be rejected (for now) because of this issue:
      // https://github.com/QuantConnect/Lean/issues/1852
      this.limitOrder("ETHUSD", quantity, limitPrice);
      // use only half of our available USD
      quantity = ((usdAvailable * 0.5) / limitPrice);
      this.limitOrder("ETHUSD", quantity, limitPrice);
    } else if ((py.hour(this.time) === 11 && py.minute(this.time) === 0)) {
      this.setHoldings("BTCUSD", 0);
    } else if ((py.hour(this.time) === 12 && py.minute(this.time) === 0)) {
      this.buy("BTCEUR", 1);
      // Submit a sell limit order at 10% above market price
      limitPrice = py.round((py.getItem(this.securities, "BTCEUR").price * 1.1), 2);
      this.limitOrder("BTCEUR", -1, limitPrice);
    } else if ((py.hour(this.time) === 13 && py.minute(this.time) === 0)) {
      this.transactions.cancelOpenOrders("BTCEUR");
    } else if (py.hour(this.time) > 13) {
      if (this.fast > this.slow) {
        if (py.getItem(this.portfolio.cashBook, "LTC").amount === 0) {
          this.buy("LTCUSD", 10);
        }
      } else if (py.getItem(this.portfolio.cashBook, "LTC").amount > 0) {
        this.liquidate("LTCUSD");
      }
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    this.debug(py.format("{} {}", this.time, orderEvent.toString()));
  }

  onEndOfAlgorithm() {
    this.log(py.format("{} - TotalPortfolioValue: {}", this.time, this.portfolio.totalPortfolioValue));
    this.log(py.format("{} - CashBook: {}", this.time, this.portfolio.cashBook));
  }
}
