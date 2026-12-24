// Port of Algorithm.Python/StatisticsResultsAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/StatisticsResultsAlgorithm.cs.
import * as py from '../_prelude/py';
/* TODO(py2ts): import from System.Collections.Generic: Dictionary */
// TODO(py2ts) items: 1

export class StatisticsResultsAlgorithm extends QCAlgorithm {
  static mostTradedSecurityStatistic: any = "Most Traded Security";
  static mostTradedSecurityTradeCountStatistic: any = "Most Traded Security Trade Count";
  static initializeStatistic: any = "Initialize Statistic";
  declare fastIbmEma: any;
  declare fastSpyEma: any;
  declare ibm: any;
  declare slowIbmEma: any;
  declare slowSpyEma: any;
  declare spy: any;
  declare tradeCounts: any;

  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.spy = this.addEquity("SPY", Resolution.Minute).symbol;
    this.ibm = this.addEquity("IBM", Resolution.Minute).symbol;
    this.fastSpyEma = this.ema(this.spy, 30, Resolution.Minute);
    this.slowSpyEma = this.ema(this.spy, 60, Resolution.Minute);
    this.fastIbmEma = this.ema(this.spy, 10, Resolution.Minute);
    this.slowIbmEma = this.ema(this.spy, 30, Resolution.Minute);
    this.tradeCounts = new Map([[this.spy, 0], [this.ibm, 0]]);
    // Custom summary statistics can also be set during initialization
    this.setSummaryStatistic(StatisticsResultsAlgorithm.initializeStatistic, 1);
  }

  onData(data: Slice) {
    if (!this.slowSpyEma.isReady) {
      return;
    }
    if (this.fastSpyEma > this.slowSpyEma) {
      this.setHoldings(this.spy, 0.5);
    } else if (py.getItem(this.securities, this.spy).invested) {
      this.liquidate(this.spy);
    }
    if (this.fastIbmEma > this.slowIbmEma) {
      this.setHoldings(this.ibm, 0.2);
    } else if (py.getItem(this.securities, this.ibm).invested) {
      this.liquidate(this.ibm);
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    let statistics: any;
    let statisticsStr: any;
    let mostTradeSecurity: any;
    let mostTradeSecurityTradeCount: any;
    if (orderEvent.status === OrderStatus.Filled) {
      statistics = this.statistics.summary;
      statisticsStr = py.list(py.list(statistics).map((kvp: any) => `${kvp.key}: ${kvp.value}`)).join("");
      this.debug(`Statistics after fill:${statisticsStr}`);
      // Access a single statistic
      this.log(`Total trades so far: ${py.getItem(statistics, PerformanceMetrics.TotalOrders)}`);
      this.log(`Sharpe Ratio: ${py.getItem(statistics, PerformanceMetrics.SharpeRatio)}`);
      // --------
      // We can also set custom summary statistics:
      if (py.all(py.list(py.values(this.tradeCounts)).map((count: any) => count === 0))) {
        if (py.contains(statistics, StatisticsResultsAlgorithm.mostTradedSecurityStatistic)) {
          throw Object.assign(new Error(`Statistic ${StatisticsResultsAlgorithm.mostTradedSecurityStatistic} should not be set yet`), { name: "AssertionError" });
        }
        if (py.contains(statistics, StatisticsResultsAlgorithm.mostTradedSecurityTradeCountStatistic)) {
          throw Object.assign(new Error(`Statistic ${StatisticsResultsAlgorithm.mostTradedSecurityTradeCountStatistic} should not be set yet`), { name: "AssertionError" });
        }
      } else {
        [mostTradeSecurity, mostTradeSecurityTradeCount] = this.getMostTradeSecurity();
        this.checkMostTradedSecurityStatistic(statistics, mostTradeSecurity, mostTradeSecurityTradeCount);
      }
      // Update the trade count
      py.setItem(this.tradeCounts, orderEvent.symbol, py.getItem(this.tradeCounts, orderEvent.symbol) + 1);
      // Set the most traded security
      [mostTradeSecurity, mostTradeSecurityTradeCount] = this.getMostTradeSecurity();
      this.setSummaryStatistic(StatisticsResultsAlgorithm.mostTradedSecurityStatistic, py.str(mostTradeSecurity));
      this.setSummaryStatistic(StatisticsResultsAlgorithm.mostTradedSecurityTradeCountStatistic, mostTradeSecurityTradeCount);
      // Re-calculate statistics:
      statistics = this.statistics.summary;
      // Let's keep track of our custom summary statistics after the update
      this.checkMostTradedSecurityStatistic(statistics, mostTradeSecurity, mostTradeSecurityTradeCount);
    }
  }

  onEndOfAlgorithm() {
    let mostTradeSecurity: any;
    let mostTradeSecurityTradeCount: any;
    const statistics = this.statistics.summary;
    if (!py.contains(statistics, StatisticsResultsAlgorithm.mostTradedSecurityStatistic)) {
      throw Object.assign(new Error(`Statistic ${StatisticsResultsAlgorithm.mostTradedSecurityStatistic} should be in the summary statistics`), { name: "AssertionError" });
    }
    if (!py.contains(statistics, StatisticsResultsAlgorithm.mostTradedSecurityTradeCountStatistic)) {
      throw Object.assign(new Error(`Statistic ${StatisticsResultsAlgorithm.mostTradedSecurityTradeCountStatistic} should be in the summary statistics`), { name: "AssertionError" });
    }
    if ((!py.contains(statistics, StatisticsResultsAlgorithm.initializeStatistic) || !py.eq(py.getItem(statistics, StatisticsResultsAlgorithm.initializeStatistic), "1"))) {
      throw Object.assign(new Error(`Statistic ${StatisticsResultsAlgorithm.initializeStatistic} set during initialization should be in the summary statistics`), { name: "AssertionError" });
    }
    [mostTradeSecurity, mostTradeSecurityTradeCount] = this.getMostTradeSecurity();
    this.checkMostTradedSecurityStatistic(statistics, mostTradeSecurity, mostTradeSecurityTradeCount);
  }

  checkMostTradedSecurityStatistic(statistics: any, mostTradedSecurity: QCSymbol, tradeCount: number) {
    const mostTradedSecurityStatistic = py.getItem(statistics, StatisticsResultsAlgorithm.mostTradedSecurityStatistic);
    const mostTradedSecurityTradeCountStatistic = py.getItem(statistics, StatisticsResultsAlgorithm.mostTradedSecurityTradeCountStatistic);
    this.log(`Most traded security: ${mostTradedSecurityStatistic}`);
    this.log(`Most traded security trade count: ${mostTradedSecurityTradeCountStatistic}`);
    if (!py.eq(mostTradedSecurityStatistic, mostTradedSecurity)) {
      throw Object.assign(new Error(`Most traded security should be ${mostTradedSecurity} but it is ${mostTradedSecurityStatistic}`), { name: "AssertionError" });
    }
    if (mostTradedSecurityTradeCountStatistic !== py.str(tradeCount)) {
      throw Object.assign(new Error(`Most traded security trade count should be ${tradeCount} but it is ${mostTradedSecurityTradeCountStatistic}`), { name: "AssertionError" });
    }
  }

  getMostTradeSecurity() {
    const mostTradeSecurity = py.maxBy(this.tradeCounts, (symbol: any) => py.getItem(this.tradeCounts, symbol));
    const mostTradeSecurityTradeCount = py.getItem(this.tradeCounts, mostTradeSecurity);
    return [mostTradeSecurity, mostTradeSecurityTradeCount];
  }
}
