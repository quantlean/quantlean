// Port of Algorithm.Python/RawPricesCoarseUniverseAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/RawPricesCoarseUniverseAlgorithm.cs.
import * as py from '../_prelude/py';

export class RawPricesCoarseUniverseAlgorithm extends QCAlgorithm {
  declare __numberOfSymbols: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    // what resolution should the data *added* to the universe be?
    this.universeSettings.resolution = Resolution.Daily;
    this.setStartDate(2014, 1, 1); // Set Start Date
    this.setEndDate(2015, 1, 1); // Set End Date
    this.setCash(50000); // Set Strategy Cash
    // Set the security initializer with the characteristics defined in CustomSecurityInitializer
    this.setSecurityInitializer(this.customSecurityInitializer.bind(this));
    // this add universe method accepts a single parameter that is a function that
    // accepts an IEnumerable<CoarseFundamental> and returns IEnumerable<Symbol>
    this.addUniverse(this.coarseSelectionFunction.bind(this));
    this.__numberOfSymbols = 5;
  }

  /**
   * Initialize the security with raw prices and zero fees
   * Args:
   *     security: Security whose characteristics we want to change
   */
  customSecurityInitializer(security: any) {
    security.setDataNormalizationMode(DataNormalizationMode.Raw);
    security.setFeeModel(new ConstantFeeModel(0));
  }

  // sort the data by daily dollar volume and take the top 'NumberOfSymbols'
  coarseSelectionFunction(coarse: any) {
    const sortedByDollarVolume = py.sorted(coarse, (x: any) => x.dollarVolume, true);
    // return the symbol objects of the top entries from our sorted collection
    return py.list(py.slice(sortedByDollarVolume, null, this.__numberOfSymbols)).map((x: any) => x.symbol);
  }

  // this event fires whenever we have changes to our universe
  onSecuritiesChanged(changes: SecurityChanges) {
    for (const security of py.iter(changes.removedSecurities)) {
      if (security.invested) {
        this.liquidate(security.symbol);
      }
    }
    // we want 20% allocation in each security in our universe
    for (const security of py.iter(changes.addedSecurities)) {
      this.setHoldings(security.symbol, 0.2);
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    if (orderEvent.status === OrderStatus.Filled) {
      this.log(`OnOrderEvent(${py.str(this.utcTime)}):: ${orderEvent}`);
    }
  }
}
