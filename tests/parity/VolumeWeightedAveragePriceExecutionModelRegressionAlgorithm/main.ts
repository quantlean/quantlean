// Port of Algorithm.Python/VolumeWeightedAveragePriceExecutionModelRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/VolumeWeightedAveragePriceExecutionModelRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

/**
 * Regression algorithm for the VolumeWeightedAveragePriceExecutionModel.
 * This algorithm shows how the execution model works to split up orders and
 * submit them only when the price is on the favorable side of the intraday VWAP.
 */
export class VolumeWeightedAveragePriceExecutionModelRegressionAlgorithm extends QCAlgorithm {

  initialize() {
    this.universeSettings.resolution = Resolution.Minute;
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(1000000);
    this.setUniverseSelection(new ManualUniverseSelectionModel([QCSymbol.create("AIG", SecurityType.Equity, Market.USA), QCSymbol.create("BAC", SecurityType.Equity, Market.USA), QCSymbol.create("IBM", SecurityType.Equity, Market.USA), QCSymbol.create("SPY", SecurityType.Equity, Market.USA)]));
    // using hourly rsi to generate more insights
    this.setAlpha(new RsiAlphaModel(14, Resolution.Hour));
    this.setPortfolioConstruction(new EqualWeightingPortfolioConstructionModel());
    this.setExecution(new VolumeWeightedAveragePriceExecutionModel());
    this.insightsGenerated.add(this.onInsightsGenerated.bind(this));
  }

  onInsightsGenerated(algorithm: any, data: any): void {
    this.log(`${py.str(this.time)}: ${py.list(py.gen(data.insights, (x: any) => py.str(x))).join(", ")}`);
  }

  onOrderEvent(orderEvent: OrderEvent) {
    this.log(`${py.str(this.time)}: ${orderEvent}`);
  }
}
