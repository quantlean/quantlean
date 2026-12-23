// Port of Algorithm.Python/TickHistoryRequestWithoutTickSubscriptionRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/TickHistoryRequestWithoutTickSubscriptionRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class TickHistoryRequestWithoutTickSubscriptionRegressionAlgorithm extends QCAlgorithm {
  initialize() {
    this.setStartDate(2013, 10, 8);
    this.setEndDate(2013, 10, 8);
    // Subscribing SPY and IBM with daily and hour resolution instead of tick resolution
    const spy = this.addEquity("SPY", Resolution.Daily).symbol;
    const ibm = this.addEquity("IBM", Resolution.Hour).symbol;
    // Requesting history for SPY and IBM (separately) with tick resolution
    const spyHistory = this.history(Tick, spy, py.timedelta({ days: 1 }), Resolution.Tick);
    if (!py.any(spyHistory)) {
      throw Object.assign(new Error("SPY tick history is empty"), { name: "AssertionError" });
    }
    const ibmHistory = this.history(Tick, ibm, py.timedelta({ days: 1 }), Resolution.Tick);
    if (!py.any(ibmHistory)) {
      throw Object.assign(new Error("IBM tick history is empty"), { name: "AssertionError" });
    }
    // Requesting history for SPY and IBM (together) with tick resolution
    const spyIbmHistory = this.history(Tick, [spy, ibm], py.timedelta({ days: 1 }), Resolution.Tick);
    if (!py.any(spyIbmHistory)) {
      throw Object.assign(new Error("Compound SPY and IBM tick history is empty"), { name: "AssertionError" });
    }
    this.quit();
  }
}
