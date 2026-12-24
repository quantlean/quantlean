// Port of Algorithm.Python/TickDataFilteringAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/TickDataFilteringAlgorithm.cs.
import * as py from '../_prelude/py';

export class TickDataFilteringAlgorithm extends QCAlgorithm {
  declare _orderTime: any;

  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(25000);
    const spy = this.addEquity("SPY", Resolution.Tick);
    // Add our custom data filter.
    spy.setDataFilter(new TickExchangeDataFilter(this));
    this._orderTime = null;
  }

  // <summary>
  // Data arriving here will now be filtered.
  // </summary>
  // <param name="data">Ticks data array</param>
  onData(data: Slice) {
    if (!py.truthy(data.containsKey("SPY"))) {
      return;
    }
    const spyTickList = py.getItem(data, "SPY");
    // Ticks return a list of ticks this second
    for (const tick of py.iter(spyTickList)) {
      this.debug(py.str(tick.exchange));
    }
    if (!this.portfolio.invested) {
      this.setHoldings("SPY", 1);
      this._orderTime = this.time;
    } else if (py.sub(this.time, this._orderTime) > py.timedelta({ minutes: 5 })) {
      this.quit();
    }
  }
}

export class TickExchangeDataFilter extends SecurityDataFilter {
  declare algo: any;

  // <summary>
  // Save instance of the algorithm namespace
  // </summary>
  // <param name="algo"></param>
  constructor(algo: IAlgorithm) {
    super();
    this.algo = algo;
  }

  // <summary>
  // Filter out a tick from this vehicle, with this new data:
  // </summary>
  // <param name="data">New data packet:</param>
  // <param name="asset">Vehicle of this filter.</param>
  filter(asset: Security, data: BaseData) {
    if ((data instanceof Tick)) {
      if (data.exchange === py.str(Exchange.ARCA)) {
        return true;
      }
    }
    return false;
  }
}
