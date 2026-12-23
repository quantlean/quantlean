// Port of Algorithm.Python/RawPricesUniverseRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/RawPricesUniverseRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class RawPricesUniverseRegressionAlgorithm extends QCAlgorithm {
  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    // what resolution should the data *added* to the universe be?
    this.universeSettings.resolution = Resolution.Daily;
    // Use raw prices
    this.universeSettings.dataNormalizationMode = DataNormalizationMode.Raw;
    this.setStartDate(2014, 3, 24); // Set Start Date
    this.setEndDate(2014, 4, 7); // Set End Date
    this.setCash(50000); // Set Strategy Cash
    // Set the security initializer with zero fees and price initial seed
    const securitySeeder = new FuncSecuritySeeder(this.getLastKnownPrices.bind(this));
    this.setSecurityInitializer(new CompositeSecurityInitializer(new FuncSecurityInitializer((x: any) => x.setFeeModel(new ConstantFeeModel(0))), new FuncSecurityInitializer((security: any) => securitySeeder.seedSecurity(security))));
    this.addUniverse("MyUniverse", Resolution.Daily, this.selectionFunction.bind(this));
  }

  selectionFunction(dateTime: any) {
    if (((py.day(dateTime) % 2) + 2) % 2 === 0) {
      return ["SPY", "IWM", "QQQ"];
    } else {
      return ["AIG", "BAC", "IBM"];
    }
    return null as any; // Python falls through to None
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
}
