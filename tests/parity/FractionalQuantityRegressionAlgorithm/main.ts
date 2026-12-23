// Port of Algorithm.Python/FractionalQuantityRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/FractionalQuantityRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class FractionalQuantityRegressionAlgorithm extends QCAlgorithm {
  initialize() {
    this.setStartDate(2015, 11, 12);
    this.setEndDate(2016, 4, 1);
    this.setCash(100000);
    this.setBrokerageModel(BrokerageName.GDAX, AccountType.Cash);
    this.setTimeZone(TimeZones.Utc);
    const security = this.addSecurity(SecurityType.Crypto, "BTCUSD", Resolution.Daily, Market.GDAX, false, 1, true);
    // The default buying power model for the Crypto security type is now CashBuyingPowerModel.
    // Since this test algorithm uses leverage we need to set a buying power model with margin.
    security.setBuyingPowerModel(new SecurityMarginModel(3.3));
    const con = new TradeBarConsolidator(1);
    this.subscriptionManager.addConsolidator("BTCUSD", con);
    con.dataConsolidated.add(this.dataConsolidated.bind(this));
    this.setBenchmark(security.symbol);
  }

  dataConsolidated(sender: any, bar: any) {
    const quantity = Math.floor(((this.portfolio.cash + this.portfolio.totalFees) / py.abs((bar.value + 1))));
    const btcQnty = py.float(py.getItem(this.portfolio, "BTCUSD").quantity);
    if (!this.portfolio.invested) {
      this.order("BTCUSD", quantity);
    } else if (py.eq(btcQnty, quantity)) {
      this.order("BTCUSD", 0.1);
    } else if (py.eq(btcQnty, (quantity + 0.1))) {
      this.order("BTCUSD", 0.01);
    } else if (py.eq(btcQnty, (quantity + 0.11))) {
      this.order("BTCUSD", -0.02);
    } else if (py.eq(btcQnty, (quantity + 0.09))) {
      this.order("BTCUSD", 1e-05);
      this.setHoldings("BTCUSD", -2.0);
      this.setHoldings("BTCUSD", 2.0);
      this.quit();
    }
  }
}
