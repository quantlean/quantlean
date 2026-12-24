// Port of Algorithm.Python/ImmediateExecutionModelWorksWithBinanceFeeModel.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ImmediateExecutionModelWorksWithBinanceFeeModel.cs.
import * as py from '../_prelude/py';

export class ImmediateExecutionModelWorksWithBinanceFeeModel extends QCAlgorithm {
  initialize() {
    this.setStartDate(2022, 12, 13); // Set Start Date
    this.setEndDate(2022, 12, 14); // Set End Date
    this.setAccountCurrency("BUSD"); // Set Account Currency
    this.setCash("BUSD", 100000, 1); // Set Strategy Cash
    this.universeSettings.resolution = Resolution.Minute;
    const symbols = [QCSymbol.create("BTCBUSD", SecurityType.Crypto, Market.Binance)];
    // set algorithm framework models
    this.setUniverseSelection(new ManualUniverseSelectionModel(symbols));
    this.setAlpha(new ConstantAlphaModel(InsightType.Price, InsightDirection.Up, py.timedelta({ minutes: 20 }), 0.025, null!));
    this.setPortfolioConstruction(new EqualWeightingPortfolioConstructionModel(Resolution.Minute));
    this.setExecution(new ImmediateExecutionModel());
    this.setBrokerageModel(BrokerageName.Binance, AccountType.Margin);
  }

  onOrderEvent(orderEvent: OrderEvent) {
    if (orderEvent.status === OrderStatus.Filled) {
      if (py.abs((orderEvent.quantity - 5.8)) > 0.01) {
        throw Object.assign(new Error(`The expected quantity was 5.8 but the quantity from the order was ${orderEvent.quantity}`), { name: "AssertionError" });
      }
    }
  }
}
