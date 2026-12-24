// Port of Algorithm.Python/PeriodBasedHistoryRequestNotAllowedWithTickResolutionRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/PeriodBasedHistoryRequestNotAllowedWithTickResolutionRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class PeriodBasedHistoryRequestNotAllowedWithTickResolutionRegressionAlgorithm extends QCAlgorithm {
  initialize() {
    let history: any;
    this.setStartDate(2013, 10, 8);
    this.setEndDate(2013, 10, 9);
    const spy = this.addEquity("SPY", Resolution.Tick).symbol;
    // Tick resolution is not allowed for period-based history requests
    this.assertThatHistoryThrowsForTickResolution(() => this.history(Tick, spy, 1), "Tick history call with implicit tick resolution");
    this.assertThatHistoryThrowsForTickResolution(() => this.history(Tick, spy, 1, Resolution.Tick), "Tick history call with explicit tick resolution");
    this.assertThatHistoryThrowsForTickResolution(() => this.history(Tick, [spy], 1), "Tick history call with symbol array with implicit tick resolution");
    this.assertThatHistoryThrowsForTickResolution(() => this.history(Tick, [spy], 1, Resolution.Tick), "Tick history call with symbol array with explicit tick resolution");
    history = this.history(Tick, spy, TimeSpan.fromHours(12));
    // Check whether history has data without enumerating the whole list
    if (!(py.any(py.gen(history, (x: any) => x)))) {
      throw Object.assign(new Error("On history call with implicit tick resolution: history returned no results"), { name: "AssertionError" });
    }
    history = this.history(Tick, spy, TimeSpan.fromHours(12), Resolution.Tick);
    if (!(py.any(py.gen(history, (x: any) => x)))) {
      throw Object.assign(new Error("On history call with explicit tick resolution: history returned no results"), { name: "AssertionError" });
    }
    // We already tested what we wanted to test, we can quit now
    this.quit();
  }

  assertThatHistoryThrowsForTickResolution(historyCall: any, historyCallDescription: any) {
    try {
      historyCall();
      throw Object.assign(new Error(`${historyCallDescription}: expected an exception to be thrown`), { name: "AssertionError" });
    } catch (e: any) {
    }
  }
}
