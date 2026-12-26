// Port of Algorithm.Python/G10CurrencySelectionModelFrameworkAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/G10CurrencySelectionModelFrameworkAlgorithm.cs.
import * as py from '../_prelude/py';

/** Provides an implementation of IUniverseSelectionModel that simply subscribes to G10 currencies */
export class G10CurrencySelectionModel extends ManualUniverseSelectionModel {
  /**
   * Initializes a new instance of the G10CurrencySelectionModel class
   * using the algorithm's security initializer and universe settings
   */
  constructor() {
    super(py.list(["EURUSD", "GBPUSD", "USDJPY", "AUDUSD", "NZDUSD", "USDCAD", "USDCHF", "USDNOK", "USDSEK"]).map((x: any) => QCSymbol.create(x, SecurityType.Forex, Market.Oanda)));
  }
}

/**
 * Framework algorithm that uses the G10CurrencySelectionModel,
 * a Universe Selection Model that inherits from ManualUniverseSelectionMode
 */
export class G10CurrencySelectionModelFrameworkAlgorithm extends QCAlgorithm {
  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    // Set requested data resolution
    this.universeSettings.resolution = Resolution.Minute;
    this.setStartDate(2013, 10, 7); // Set Start Date
    this.setEndDate(2013, 10, 11); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    // set algorithm framework models
    this.setUniverseSelection(new G10CurrencySelectionModel());
    this.setAlpha(new ConstantAlphaModel(InsightType.Price, InsightDirection.Up, py.timedelta({ minutes: 20 }), 0.025, null!));
    this.setPortfolioConstruction(new EqualWeightingPortfolioConstructionModel());
    this.setExecution(new ImmediateExecutionModel());
    this.setRiskManagement(new MaximumDrawdownPercentPerSecurity(0.01));
  }

  onOrderEvent(orderEvent: OrderEvent) {
    if (orderEvent.status === OrderStatus.Filled) {
      this.debug(py.format("Purchased Stock: {0}", orderEvent.symbol));
    }
  }
}
