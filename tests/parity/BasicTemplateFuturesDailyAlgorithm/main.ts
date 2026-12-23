// Port of Algorithm.Python/BasicTemplateFuturesDailyAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicTemplateFuturesDailyAlgorithm.cs.
import * as py from '../_prelude/py';

export class BasicTemplateFuturesDailyAlgorithm extends QCAlgorithm {
  declare futureGold: any;
  declare futureSp500: any;

  initialize() {
    let resolution: any;
    let extendedMarketHours: any;
    this.setStartDate(2013, 10, 8);
    this.setEndDate(2014, 10, 10);
    this.setCash(1000000);
    resolution = this.getResolution();
    extendedMarketHours = this.getExtendedMarketHours();
    // Subscribe and set our expiry filter for the futures chain
    this.futureSp500 = this.addFuture(Futures.Indices.SP500EMini, resolution, undefined, undefined, undefined, extendedMarketHours);
    this.futureGold = this.addFuture(Futures.Metals.Gold, resolution, undefined, undefined, undefined, extendedMarketHours);
    // set our expiry filter for this futures chain
    // SetFilter method accepts timedelta objects or integer for days.
    // The following statements yield the same filtering criteria
    this.futureSp500.setFilter(py.timedelta({ days: 0 }), py.timedelta({ days: 182 }));
    this.futureGold.setFilter(0, 182);
  }

  onData(slice: Slice) {
    let contracts: any;
    let contract: any;
    if (!this.portfolio.invested) {
      for (const chain of slice.futureChains) {
        contracts = py.list(py.list(chain.value).filter((x: any) => x.expiry > py.add(this.time, py.timedelta({ days: 90 }))));
        // if there is any contract, trade the front contract
        if (py.len(contracts) === 0) {
          continue;
        }
        contract = py.sorted(contracts, (x: any) => x.expiry)[0];
        // if found, trade it.
        this.marketOrder(contract.symbol, 1);
      }
    } else if (py.all(py.list(py.values(this.securities)).filter((x: any) => x.invested).map((x: any) => x.exchange.hours.isOpen(this.time, true)))) {
      this.liquidate();
    }
  }

  onSecuritiesChanged(changes: SecurityChanges) {
    if ((py.len(changes.removedSecurities) > 0 && this.portfolio.invested && py.all(py.list(py.values(this.securities)).filter((x: any) => x.invested).map((x: any) => x.exchange.hours.isOpen(this.time, true))))) {
      this.liquidate();
    }
  }

  getResolution() {
    return Resolution.Daily;
  }

  getExtendedMarketHours() {
    return false;
  }
}
