// Port of Algorithm.Python/StandardDeviationExecutionModelRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/StandardDeviationExecutionModelRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

/**
 * Regression algorithm for the StandardDeviationExecutionModel.
 * This algorithm shows how the execution model works to split up orders and submit them
 * only when the price is 2 standard deviations from the 60min mean (default model settings).
 */
export class StandardDeviationExecutionModelRegressionAlgorithm extends QCAlgorithm {
  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    // Set requested data resolution
    this.universeSettings.resolution = Resolution.Minute;
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(1000000);
    this.setUniverseSelection(new ManualUniverseSelectionModel([QCSymbol.create("AIG", SecurityType.Equity, Market.USA), QCSymbol.create("BAC", SecurityType.Equity, Market.USA), QCSymbol.create("IBM", SecurityType.Equity, Market.USA), QCSymbol.create("SPY", SecurityType.Equity, Market.USA)]));
    this.setAlpha(new RsiAlphaModel(14, Resolution.Hour));
    this.setPortfolioConstruction(new EqualWeightingPortfolioConstructionModel());
    this.setExecution(new StandardDeviationExecutionModel());
  }

  onOrderEvent(orderEvent: OrderEvent) {
    this.log(`${py.str(this.time)}: ${orderEvent}`);
  }
}
