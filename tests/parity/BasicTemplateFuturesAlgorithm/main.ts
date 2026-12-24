// Port of Algorithm.Python/BasicTemplateFuturesAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicTemplateFuturesAlgorithm.cs.
import * as py from '../_prelude/py';

export class BasicTemplateFuturesAlgorithm extends QCAlgorithm {
  declare contractSymbol: any;

  initialize() {
    this.setStartDate(2013, 10, 8);
    this.setEndDate(2013, 10, 10);
    this.setCash(1000000);
    this.contractSymbol = null;
    // Subscribe and set our expiry filter for the futures chain
    const futureSP500 = this.addFuture(Futures.Indices.SP500EMini);
    const futureGold = this.addFuture(Futures.Metals.Gold);
    // set our expiry filter for this futures chain
    // SetFilter method accepts timedelta objects or integer for days.
    // The following statements yield the same filtering criteria
    futureSP500.setFilter(py.timedelta({ days: 0 }), py.timedelta({ days: 182 }));
    futureGold.setFilter(0, 182);
    const benchmark = this.addEquity("SPY");
    this.setBenchmark(benchmark.symbol);
    const seeder = new FuncSecuritySeeder(this.getLastKnownPrices.bind(this));
    this.setSecurityInitializer((security: any) => seeder.seedSecurity(security));
  }

  onData(slice: Slice) {
    let front: any;
    if (!this.portfolio.invested) {
      for (const chain of py.iter(slice.futureChains)) {
        front = py.next(py.list(chain.value.expiringAfter(py.add(this.time, py.timedelta({ days: 90 }))).frontMonth()), null);
        if (front == null) {
          continue;
        }
        this.contractSymbol = front.symbol;
        this.marketOrder(front.symbol, 1);
      }
    } else {
      this.liquidate();
    }
  }

  onEndOfAlgorithm() {
    const buyingPowerModel = py.getItem(this.securities, this.contractSymbol).buyingPowerModel;
    const name = py.typeName(buyingPowerModel);
    if (name !== "FutureMarginModel") {
      throw Object.assign(new Error(`Invalid buying power model. Found: ${name}. Expected: FutureMarginModel`), { name: "AssertionError" });
    }
    const initialOvernight = buyingPowerModel.initialOvernightMarginRequirement;
    const maintenanceOvernight = buyingPowerModel.maintenanceOvernightMarginRequirement;
    const initialIntraday = buyingPowerModel.initialIntradayMarginRequirement;
    const maintenanceIntraday = buyingPowerModel.maintenanceIntradayMarginRequirement;
  }

  onSecuritiesChanged(changes: SecurityChanges) {
    for (const addedSecurity of py.iter(changes.addedSecurities)) {
      if ((addedSecurity.symbol.securityType === SecurityType.Future && !py.truthy(addedSecurity.symbol.isCanonical()) && !addedSecurity.hasData)) {
        throw Object.assign(new Error(`Future contracts did not work up as expected: ${addedSecurity.symbol}`), { name: "AssertionError" });
      }
    }
  }
}
