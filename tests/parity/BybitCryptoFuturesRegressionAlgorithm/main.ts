// Port of Algorithm.Python/BybitCryptoFuturesRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BybitCryptoFuturesRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class BybitCryptoFuturesRegressionAlgorithm extends QCAlgorithm {
  declare btcUsd: any;
  declare btcUsdt: any;
  declare fast: any;
  declare interestPerSymbol: any;
  declare slow: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2022, 12, 13);
    this.setEndDate(2022, 12, 13);
    // Set strategy cash (USD)
    this.setCash(100000);
    this.setBrokerageModel(BrokerageName.Bybit, AccountType.Margin);
    // Translate lines 44-59 to Python:
    this.addCrypto("BTCUSDT", Resolution.Minute);
    this.btcUsdt = this.addCryptoFuture("BTCUSDT", Resolution.Minute);
    this.btcUsd = this.addCryptoFuture("BTCUSD", Resolution.Minute);
    // create two moving averages
    this.fast = this.ema(this.btcUsdt.symbol, 30, Resolution.Minute);
    this.slow = this.ema(this.btcUsdt.symbol, 60, Resolution.Minute);
    this.interestPerSymbol = new Map<any, any>();
    py.setItem(this.interestPerSymbol, this.btcUsd.symbol, 0);
    py.setItem(this.interestPerSymbol, this.btcUsdt.symbol, 0);
    // the amount of USDT we need to hold to trade 'BTCUSDT'
    this.btcUsdt.quoteCurrency.setAmount(200);
    // the amount of BTC we need to hold to trade 'BTCUSD'
    this.btcUsd.baseCurrency.setAmount(0.005);
  }

  onData(data: Slice) {
    let cachedInterestRate: any;
    let ticket: any;
    let marginUsed: any;
    let btcUsdHoldings: any;
    let holdingsValueBtcUsd: any;
    let btcUsdtHoldings: any;
    let holdingsValueUsdt: any;
    let unrealizedProfit: any;
    let profit: any;
    const interestRates = data.get(MarginInterestRate);
    for (const interestRate of py.iter(interestRates)) {
      py.setItem(this.interestPerSymbol, interestRate.key, py.getItem(this.interestPerSymbol, interestRate.key) + 1);
      cachedInterestRate = py.getItem(this.securities, interestRate.key).cache.getData(MarginInterestRate);
      if (!py.eq(cachedInterestRate, interestRate.value)) {
        throw Object.assign(new Error(`Unexpected cached margin interest rate for ${interestRate.key}!`), { name: "AssertionError" });
      }
    }
    if (!this.slow.isReady) {
      return;
    }
    if (this.fast > this.slow) {
      if ((!this.portfolio.invested && this.transactions.ordersCount === 0)) {
        ticket = this.buy(this.btcUsd.symbol, 1000);
        if (ticket.status !== OrderStatus.Invalid) {
          throw Object.assign(new Error(`Unexpected valid order ${ticket}, should fail due to margin not sufficient`), { name: "AssertionError" });
        }
        this.buy(this.btcUsd.symbol, 100);
        marginUsed = this.portfolio.totalMarginUsed;
        btcUsdHoldings = this.btcUsd.holdings;
        // Coin futures value is 100 USD
        holdingsValueBtcUsd = 100;
        if (py.abs((btcUsdHoldings.totalSaleVolume - holdingsValueBtcUsd)) > 1) {
          throw Object.assign(new Error(`Unexpected TotalSaleVolume ${btcUsdHoldings.totalSaleVolume}`), { name: "AssertionError" });
        }
        if (py.abs((btcUsdHoldings.absoluteHoldingsCost - holdingsValueBtcUsd)) > 1) {
          throw Object.assign(new Error(`Unexpected holdings cost ${btcUsdHoldings.holdingsCost}`), { name: "AssertionError" });
        }
        if (!(py.truthy(py.isclose(this.btcUsd.buyingPowerModel.getMaintenanceMargin(MaintenanceMarginParameters.forCurrentHoldings(this.btcUsd)).value, marginUsed)))) {
          throw Object.assign(new Error(`Unexpected margin used ${marginUsed}`), { name: "AssertionError" });
        }
        this.buy(this.btcUsdt.symbol, 0.01);
        marginUsed = (this.portfolio.totalMarginUsed - marginUsed);
        btcUsdtHoldings = this.btcUsdt.holdings;
        // USDT futures value is based on its price
        holdingsValueUsdt = ((this.btcUsdt.price * this.btcUsdt.symbolProperties.contractMultiplier) * 0.01);
        if (py.abs((btcUsdtHoldings.totalSaleVolume - holdingsValueUsdt)) > 1) {
          throw Object.assign(new Error(`Unexpected TotalSaleVolume ${btcUsdtHoldings.totalSaleVolume}`), { name: "AssertionError" });
        }
        if (py.abs((btcUsdtHoldings.absoluteHoldingsCost - holdingsValueUsdt)) > 1) {
          throw Object.assign(new Error(`Unexpected holdings cost ${btcUsdtHoldings.holdingsCost}`), { name: "AssertionError" });
        }
        if (!(py.truthy(py.isclose(this.btcUsdt.buyingPowerModel.getMaintenanceMargin(MaintenanceMarginParameters.forCurrentHoldings(this.btcUsdt)).value, marginUsed)))) {
          throw Object.assign(new Error(`Unexpected margin used ${marginUsed}`), { name: "AssertionError" });
        }
        // position just opened should be just spread here
        unrealizedProfit = this.portfolio.totalUnrealizedProfit;
        if ((5 - py.abs(unrealizedProfit)) < 0) {
          throw Object.assign(new Error(`Unexpected TotalUnrealizedProfit ${this.portfolio.totalUnrealizedProfit}`), { name: "AssertionError" });
        }
        if (this.portfolio.totalProfit !== 0) {
          throw Object.assign(new Error(`Unexpected TotalProfit ${this.portfolio.totalProfit}`), { name: "AssertionError" });
        }
      }
    } else if (this.transactions.ordersCount === 3) {
      this.sell(this.btcUsd.symbol, 300);
      btcUsdHoldings = this.btcUsd.holdings;
      if (py.abs((btcUsdHoldings.absoluteHoldingsCost - (100 * 2))) > 1) {
        throw Object.assign(new Error(`Unexpected holdings cost ${btcUsdHoldings.holdingsCost}`), { name: "AssertionError" });
      }
      this.sell(this.btcUsdt.symbol, 0.03);
      // USDT futures value is based on its price
      holdingsValueUsdt = ((this.btcUsdt.price * this.btcUsdt.symbolProperties.contractMultiplier) * 0.02);
      if (py.abs((this.btcUsdt.holdings.absoluteHoldingsCost - holdingsValueUsdt)) > 1) {
        throw Object.assign(new Error(`Unexpected holdings cost ${this.btcUsdt.holdings.holdingsCost}`), { name: "AssertionError" });
      }
      // position just opened should be just spread here
      profit = this.portfolio.totalUnrealizedProfit;
      if ((5 - py.abs(profit)) < 0) {
        throw Object.assign(new Error(`Unexpected TotalUnrealizedProfit ${this.portfolio.totalUnrealizedProfit}`), { name: "AssertionError" });
      }
      // we barely made any difference on the previous trade
      if ((5 - py.abs(this.portfolio.totalProfit)) < 0) {
        throw Object.assign(new Error(`Unexpected TotalProfit ${this.portfolio.totalProfit}`), { name: "AssertionError" });
      }
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    this.debug(py.format("{} {}", this.time, orderEvent.toString()));
  }

  onEndOfAlgorithm() {
    this.log(`${py.str(this.time)} - TotalPortfolioValue: ${this.portfolio.totalPortfolioValue}`);
    this.log(`${py.str(this.time)} - CashBook: ${this.portfolio.cashBook}`);
    if (py.any(py.list(py.values(this.interestPerSymbol)).map((x: any) => x === 0))) {
      throw Object.assign(new Error("Expected interest rate data for all symbols"), { name: "AssertionError" });
    }
  }
}
