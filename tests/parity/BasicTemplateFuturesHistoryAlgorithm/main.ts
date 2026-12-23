// Port of Algorithm.Python/BasicTemplateFuturesHistoryAlgorithm.py (py2ts: manual — the pandas history log loop is written over the managed enumerable) Expected statistics: Algorithm.CSharp/BasicTemplateFuturesHistoryAlgorithm.cs.
import * as py from '../_prelude/py';

export class BasicTemplateFuturesHistoryAlgorithm extends QCAlgorithm {
  declare _successCount: any;

  initialize() {
    let extendedMarketHours: any;
    let futureEs: any;
    let futureGc: any;
    this.setStartDate(2013, 10, 8);
    this.setEndDate(2013, 10, 9);
    this.setCash(1000000);
    extendedMarketHours = this.getExtendedMarketHours();
    // Subscribe and set our expiry filter for the futures chain
    // find the front contract expiring no earlier than in 90 days
    futureEs = this.addFuture(Futures.Indices.SP500EMini, Resolution.Minute, undefined, undefined, undefined, extendedMarketHours);
    futureEs.setFilter(py.timedelta({ days: 0 }), py.timedelta({ days: 182 }));
    futureGc = this.addFuture(Futures.Metals.Gold, Resolution.Minute, undefined, undefined, undefined, extendedMarketHours);
    futureGc.setFilter(py.timedelta({ days: 0 }), py.timedelta({ days: 182 }));
    this.setBenchmark((x: any) => 1000000);
    this.schedule.on(this.dateRules.everyDay(), this.timeRules.every(py.timedelta({ hours: 1 })), this.makeHistoryCall.bind(this));
    this._successCount = 0;
  }

  makeHistoryCall() {
    let history: any;
    history = this.history(py.keys(this.securities), 10, Resolution.Minute);
    if (py.len(history) < 10) {
      throw Object.assign(new Error(`Empty history at ${py.str(this.time)}`), { name: "AssertionError" });
    }
    this._successCount += 1;
  }

  onEndOfAlgorithm(): void {
    if (this._successCount < this.getExpectedHistoryCallCount()) {
      throw Object.assign(new Error(`Scheduled Event did not assert history call as many times as expected: ${this._successCount}/49`), { name: "AssertionError" });
    }
  }

  onData(slice: Slice): void {
    if (this.portfolio.invested) {
      return;
    }
    for (const chain of slice.futureChains) {
      for (const contract of chain.value) {
        this.log(((((`${contract.symbol.value},` + `Bid=${contract.bidPrice} `) + `Ask=${contract.askPrice} `) + `Last=${contract.lastPrice} `) + `OI=${contract.openInterest}`));
      }
    }
  }

  onSecuritiesChanged(changes: SecurityChanges): void {
    for (const change of changes.addedSecurities) {
      // Python: history DataFrame sorted by the time index descending, first 3 rows; index = (expiry, symbol, time)
      const history: any[] = py.slice(py.sorted(py.list(this.history(change.symbol, 10, Resolution.Minute)), (x: any) => x.endTime, true), null, 3);
      for (const row of history) {
        this.log(`History: ${row.symbol} : ${py.strftime(row.endTime, "%m/%d/%Y %I:%M:%S %p")} > ${row.close}`);
      }
    }
  }

  onOrderEvent(orderEvent: OrderEvent): void {
    this.log(`${orderEvent}`);
  }

  getExtendedMarketHours() {
    return false;
  }

  getExpectedHistoryCallCount() {
    return 42;
  }
}
