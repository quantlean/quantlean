// Port of Algorithm.Python/LimitFillRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/LimitFillRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class LimitFillRegressionAlgorithm extends QCAlgorithm {
  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2013, 10, 7); // Set Start Date
    this.setEndDate(2013, 10, 11); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    // Find more symbols here: http://quantconnect.com/data
    this.addEquity("SPY", Resolution.Second);
  }

  /** on_data event is the primary entry point for your algorithm. Each new data point will be pumped in here. */
  onData(data: Slice) {
    let negative: any;
    if (py.truthy(data.containsKey("SPY"))) {
      if (py.truthy(this.isRoundHour(this.time))) {
        negative = (this.time < py.add(this.startDate, py.timedelta({ days: 2 })) ? 1 : -1);
        this.limitOrder("SPY", (negative * 10), py.getItem(data, "SPY").price);
      }
    }
  }

  /** Verify whether datetime is round hour */
  isRoundHour(dateTime: any) {
    return (py.minute(dateTime) === 0 && py.second(dateTime) === 0);
  }

  onOrderEvent(orderEvent: OrderEvent) {
    this.debug(py.str(orderEvent));
  }
}
