// Port of Algorithm.Python/MarketImpactSlippageModelRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/MarketImpactSlippageModelRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class MarketImpactSlippageModelRegressionAlgorithm extends QCAlgorithm {
  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 13);
    this.setCash(10000000);
    const spy = this.addEquity("SPY", Resolution.Daily);
    const aapl = this.addEquity("AAPL", Resolution.Daily);
    spy.setSlippageModel(new MarketImpactSlippageModel(this));
    aapl.setSlippageModel(new MarketImpactSlippageModel(this));
  }

  onData(data: Slice) {
    this.setHoldings("SPY", 0.5);
    this.setHoldings("AAPL", -0.5);
  }

  onOrderEvent(orderEvent: OrderEvent) {
    if (orderEvent.status === OrderStatus.Filled) {
      this.debug(`Price: ${py.getItem(this.securities, orderEvent.symbol).price}, filled price: ${orderEvent.fillPrice}, quantity: ${orderEvent.fillQuantity}`);
    }
  }
}
