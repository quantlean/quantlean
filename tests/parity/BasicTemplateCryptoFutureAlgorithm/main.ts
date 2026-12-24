// Port of Algorithm.Python/BasicTemplateCryptoFutureAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicTemplateCryptoFutureAlgorithm.cs.
import * as py from '../_prelude/py';

export class BasicTemplateCryptoFutureAlgorithm extends QCAlgorithm {
  declare adaUsdt: any;
  declare adaUsdtHoldings: any;
  declare btcUsd: any;
  declare btcUsdHoldings: any;
  declare cachedInterestRate: any;
  declare fast: any;
  declare holdingsValueBtcUsd: any;
  declare holdingsValueUsdt: any;
  declare interestPerSymbol: any;
  declare marginUsed: any;
  declare profit: any;
  declare slow: any;
  declare ticket: any;

  // <summary>
  // Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized.
  // </summary>
  initialize() {
    this.setStartDate(2022, 12, 13);
    this.setEndDate(2022, 12, 13);
    this.setTimeZone(TimeZones.Utc);
    try {
      this.setBrokerageModel(BrokerageName.BinanceFutures, AccountType.Cash);
    } catch (e: any) {
    }
    this.setBrokerageModel(BrokerageName.BinanceFutures, AccountType.Margin);
    this.btcUsd = this.addCryptoFuture("BTCUSD");
    this.adaUsdt = this.addCryptoFuture("ADAUSDT");
    this.fast = this.ema(this.btcUsd.symbol, 30, Resolution.Minute);
    this.slow = this.ema(this.btcUsd.symbol, 60, Resolution.Minute);
    this.interestPerSymbol = new Map([[this.btcUsd.symbol, 0], [this.adaUsdt.symbol, 0]]);
    this.setCash(1000000);
    // the amount of BTC we need to hold to trade 'BTCUSD'
    this.btcUsd.baseCurrency.setAmount(0.005);
    // the amount of USDT we need to hold to trade 'ADAUSDT'
    this.adaUsdt.quoteCurrency.setAmount(200);
  }

  // <summary>
  // OnData event is the primary entry point for your algorithm. Each new data point will be pumped in here.
  // </summary>
  // <param name="data">Slice object keyed by symbol containing the stock data</param>
  onData(slice: Slice) {
    let adaUsdtHoldings: any;
    let holdingsValueUsdt: any;
    let profit: any;
    const interestRates = slice.get(MarginInterestRate);
    for (const interestRate of py.iter(interestRates)) {
      py.setItem(this.interestPerSymbol, interestRate.key, py.getItem(this.interestPerSymbol, interestRate.key) + 1);
      this.cachedInterestRate = py.getItem(this.securities, interestRate.key).cache.getData(MarginInterestRate);
      if (!py.eq(this.cachedInterestRate, interestRate.value)) {
        throw Object.assign(new Error(`Unexpected cached margin interest rate for ${interestRate.key}!`), { name: "AssertionError" });
      }
    }
    if (this.fast > this.slow) {
      if ((this.portfolio.invested === false && this.transactions.ordersCount === 0)) {
        this.ticket = this.buy(this.btcUsd.symbol, 50);
        if (this.ticket.status !== OrderStatus.Invalid) {
          throw Object.assign(new Error(`Unexpected valid order ${this.ticket}, should fail due to margin not sufficient`), { name: "AssertionError" });
        }
        this.buy(this.btcUsd.symbol, 1);
        this.marginUsed = this.portfolio.totalMarginUsed;
        this.btcUsdHoldings = this.btcUsd.holdings;
        // Coin futures value is 100 USD
        this.holdingsValueBtcUsd = 100;
        if (py.abs((this.btcUsdHoldings.totalSaleVolume - this.holdingsValueBtcUsd)) > 1) {
          throw Object.assign(new Error(`Unexpected TotalSaleVolume ${this.btcUsdHoldings.totalSaleVolume}`), { name: "AssertionError" });
        }
        if (py.abs((this.btcUsdHoldings.absoluteHoldingsCost - this.holdingsValueBtcUsd)) > 1) {
          throw Object.assign(new Error(`Unexpected holdings cost ${this.btcUsdHoldings.holdingsCost}`), { name: "AssertionError" });
        }
        // margin used is based on the maintenance rate
        if (!py.eq(BuyingPowerModelExtensions.getMaintenanceMargin(this.btcUsd.buyingPowerModel, this.btcUsd), this.marginUsed)) {
          throw Object.assign(new Error(`Unexpected margin used ${this.marginUsed}`), { name: "AssertionError" });
        }
        this.buy(this.adaUsdt.symbol, 1000);
        this.marginUsed = (this.portfolio.totalMarginUsed - this.marginUsed);
        this.adaUsdtHoldings = this.adaUsdt.holdings;
        // USDT/BUSD futures value is based on its price
        this.holdingsValueUsdt = ((this.adaUsdt.price * this.adaUsdt.symbolProperties.contractMultiplier) * 1000);
        if (py.abs((this.adaUsdtHoldings.totalSaleVolume - this.holdingsValueUsdt)) > 1) {
          throw Object.assign(new Error(`Unexpected TotalSaleVolume ${this.adaUsdtHoldings.totalSaleVolume}`), { name: "AssertionError" });
        }
        if (py.abs((this.adaUsdtHoldings.absoluteHoldingsCost - this.holdingsValueUsdt)) > 1) {
          throw Object.assign(new Error(`Unexpected holdings cost ${this.adaUsdtHoldings.holdingsCost}`), { name: "AssertionError" });
        }
        if (!py.eq(BuyingPowerModelExtensions.getMaintenanceMargin(this.adaUsdt.buyingPowerModel, this.adaUsdt), this.marginUsed)) {
          throw Object.assign(new Error(`Unexpected margin used ${this.marginUsed}`), { name: "AssertionError" });
        }
        // position just opened should be just spread here
        this.profit = this.portfolio.totalUnrealizedProfit;
        if ((5 - py.abs(this.profit)) < 0) {
          throw Object.assign(new Error(`Unexpected TotalUnrealizedProfit ${this.portfolio.totalUnrealizedProfit}`), { name: "AssertionError" });
        }
        if (this.portfolio.totalProfit !== 0) {
          throw Object.assign(new Error(`Unexpected TotalProfit ${this.portfolio.totalProfit}`), { name: "AssertionError" });
        }
      }
    } else if ((py.hour(this.time) > 10 && this.transactions.ordersCount === 3)) {
      this.sell(this.btcUsd.symbol, 3);
      this.btcUsdHoldings = this.btcUsd.holdings;
      if (py.abs((this.btcUsdHoldings.absoluteHoldingsCost - (100 * 2))) > 1) {
        throw Object.assign(new Error(`Unexpected holdings cost ${this.btcUsdHoldings.holdingsCost}`), { name: "AssertionError" });
      }
      this.sell(this.adaUsdt.symbol, 3000);
      adaUsdtHoldings = this.adaUsdt.holdings;
      // USDT/BUSD futures value is based on its price
      holdingsValueUsdt = ((this.adaUsdt.price * this.adaUsdt.symbolProperties.contractMultiplier) * 2000);
      if (py.abs((adaUsdtHoldings.absoluteHoldingsCost - holdingsValueUsdt)) > 1) {
        throw Object.assign(new Error(`Unexpected holdings cost ${adaUsdtHoldings.holdingsCost}`), { name: "AssertionError" });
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

  onEndOfAlgorithm() {
    if (py.getItem(this.interestPerSymbol, this.adaUsdt.symbol) !== 1) {
      throw Object.assign(new Error(`Unexpected interest rate count ${py.getItem(this.interestPerSymbol, this.adaUsdt.symbol)}`), { name: "AssertionError" });
    }
    if (py.getItem(this.interestPerSymbol, this.btcUsd.symbol) !== 3) {
      throw Object.assign(new Error(`Unexpected interest rate count ${py.getItem(this.interestPerSymbol, this.btcUsd.symbol)}`), { name: "AssertionError" });
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    this.debug(py.format("{0} {1}", this.time, orderEvent));
  }
}
