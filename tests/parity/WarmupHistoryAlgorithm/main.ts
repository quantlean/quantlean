// Port of Algorithm.Python/WarmupHistoryAlgorithm.py (draft by scripts/py2ts.py, then hand edited; py2ts: manual). Expected statistics: Algorithm.CSharp/WarmupHistoryAlgorithm.cs.
// The C# original is the reference (its statistics come from the native, unpatched LEAN on the generated data in
// tests/regression/synthetic-data); where the Python twin diverges from it, this port follows the C#:
//   - dates 2013-10-07..11 (the Python runs on 2014-05-02), EURUSD only (the Python also adds NZDUSD), History<QuoteBar>("EURUSD", 3601) (the Python uses a pandas frame)
import * as py from '../_prelude/py';

export class WarmupHistoryAlgorithm extends QCAlgorithm {
  declare fast: ExponentialMovingAverage;
  declare slow: ExponentialMovingAverage;

  initialize() {
    this.setStartDate(2013, 10, 7); // Set Start Date
    this.setEndDate(2013, 10, 11); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    this.addSecurity(SecurityType.Forex, "EURUSD", Resolution.Second);
    this.fast = this.ema("EURUSD", 60);
    this.slow = this.ema("EURUSD", 3600);
    // 3601 because rolling window waits for one to fall off the back to be considered ready
    const history = this.history(QuoteBar, "EURUSD", 3601);
    for (const bar of py.iter(history)) {
      this.fast.update(bar.endTime, bar.close);
      this.slow.update(bar.endTime, bar.close);
    }
    this.log(`FAST IS ${this.fast.isReady ? "" : "NOT"} READY. Samples: ${this.fast.samples}`);
    this.log(`SLOW IS ${this.slow.isReady ? "" : "NOT"} READY. Samples: ${this.slow.samples}`);
  }

  onData(slice: Slice) {
    if (this.fast.current.value > this.slow.current.value) {
      this.setHoldings("EURUSD", 1);
    } else {
      this.setHoldings("EURUSD", -1);
    }
  }
}
