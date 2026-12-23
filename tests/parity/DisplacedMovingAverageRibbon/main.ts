// Port of Algorithm.Python/DisplacedMovingAverageRibbon.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/DisplacedMovingAverageRibbon.cs.
import * as py from '../_prelude/py';

export class DisplacedMovingAverageRibbon extends QCAlgorithm {
  declare _previous: any;
  declare _ribbon: any;
  declare _sma: any;
  declare _spy: any;

  // Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized.
  initialize() {
    let delay: any;
    let delayedSma: any;
    this.setStartDate(2009, 1, 1); // Set Start Date
    this.setEndDate(2015, 1, 1); // Set End Date
    this._spy = this.addEquity("SPY", Resolution.Daily).symbol;
    const count = 6;
    const offset = 5;
    const period = 15;
    this._ribbon = [];
    // define our sma as the base of the ribbon
    this._sma = new SimpleMovingAverage(period);
    for (let x = 0; x < count; x++) {
      delay = new Delay((offset * (x + 1)));
      // define an indicator that takes the output of the sma and pipes it into our delay indicator
      delayedSma = IndicatorExtensions.of(delay, this._sma);
      // register our new 'delayed_sma' for automatic updates on a daily resolution
      this.registerIndicator(this._spy, delayedSma, Resolution.Daily);
      // plot indicators each time they update using the plot_indicator function
      this.plotIndicator("Ribbon", delayedSma);
      this._ribbon.push(delayedSma);
    }
    this._previous = py.datetime(1, 1, 1);
  }

  // on_data event is the primary entry point for your algorithm. Each new data point will be pumped in here.
  onData(data: Slice) {
    if (!(py.truthy(py.getItem(data, this._spy)))) {
      return;
    }
    // wait for our entire ribbon to be ready
    if (!(py.all(py.gen(this._ribbon, (x: any) => x.isReady)))) {
      return;
    }
    // only once per day
    if (py.eq(py.dateOf(this._previous), py.dateOf(this.time))) {
      return;
    }
    this.plot("Ribbon", "Price", py.getItem(data, this._spy).price);
    // check for a buy signal
    const values = py.list(this._ribbon).map((x: any) => x.current.value);
    const holding = py.getItem(this.portfolio, this._spy);
    if ((holding.quantity <= 0 && py.truthy(this.isAscending(values)))) {
      this.setHoldings(this._spy, 1.0);
    } else if ((holding.quantity > 0 && py.truthy(this.isDescending(values)))) {
      this.liquidate(this._spy);
    }
    this._previous = this.time;
  }

  // Returns true if the specified values are in ascending order
  isAscending(values: any) {
    let last: any;
    last = null;
    for (const val of py.iter(values)) {
      if (!py.truthy(last)) {
        last = val;
        continue;
      }
      if (last < val) {
        return false;
      }
      last = val;
    }
    return true;
  }

  // Returns true if the specified values are in Descending order
  isDescending(values: any) {
    let last: any;
    last = null;
    for (const val of py.iter(values)) {
      if (!py.truthy(last)) {
        last = val;
        continue;
      }
      if (last > val) {
        return false;
      }
      last = val;
    }
    return true;
  }
}
