// Port of Algorithm.Python/FundamentalCustomSelectionTimeRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/FundamentalCustomSelectionTimeRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class FundamentalCustomSelectionTimeRegressionAlgorithm extends QCAlgorithm {
  declare _monthEndSelection: any;
  declare _monthStartSelection: any;
  declare _specificDateSelection: any;
  declare _symbol: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this._monthStartSelection = 0;
    this._monthEndSelection = 0;
    this._specificDateSelection = 0;
    this._symbol = QCSymbol.create("SPY", SecurityType.Equity, Market.USA);
    this.setStartDate(2014, 3, 25);
    this.setEndDate(2014, 5, 10);
    this.universeSettings.resolution = Resolution.Daily;
    // Test use case A
    this.addUniverse(this.dateRules.monthStart(), this.selectionFunctionMonthStart.bind(this));
    // Test use case B
    const otherSettings = new UniverseSettings(this.universeSettings);
    otherSettings.schedule.on(this.dateRules.monthEnd());
    this.addUniverse(FundamentalUniverse.usa(this.selectionFunctionMonthEnd.bind(this), otherSettings));
    // Test use case C
    this.universeSettings.schedule.on(this.dateRules.on(py.datetime(2014, 5, 9)));
    this.addUniverse(FundamentalUniverse.usa(this.selectionFunctionSpecificDate.bind(this)));
  }

  selectionFunctionSpecificDate(coarse: any) {
    this._specificDateSelection += 1;
    if (!py.eq(this.time, py.datetime(2014, 5, 9))) {
      throw Object.assign(new Error(py.add("SelectionFunction_SpecificDate unexpected selection: ", py.str(this.time))), { name: "ValueError" });
    }
    return [this._symbol];
  }

  selectionFunctionMonthStart(coarse: any) {
    this._monthStartSelection += 1;
    if (this._monthStartSelection === 1) {
      if (!py.eq(this.time, this.startDate)) {
        throw Object.assign(new Error(py.add("Month Start Unexpected initial selection: ", py.str(this.time))), { name: "ValueError" });
      }
    } else if ((!py.eq(this.time, py.datetime(2014, 4, 1)) && !py.eq(this.time, py.datetime(2014, 5, 1)))) {
      throw Object.assign(new Error(py.add("Month Start unexpected selection: ", py.str(this.time))), { name: "ValueError" });
    }
    return [this._symbol];
  }

  selectionFunctionMonthEnd(coarse: any) {
    this._monthEndSelection += 1;
    if (this._monthEndSelection === 1) {
      if (!py.eq(this.time, this.startDate)) {
        throw Object.assign(new Error(py.add("Month End unexpected initial selection: ", py.str(this.time))), { name: "ValueError" });
      }
    } else if ((!py.eq(this.time, py.datetime(2014, 3, 31)) && !py.eq(this.time, py.datetime(2014, 4, 30)))) {
      throw Object.assign(new Error(py.add("Month End unexpected selection: ", py.str(this.time))), { name: "ValueError" });
    }
    return [this._symbol];
  }

  /**
   * on_data event is the primary entry point for your algorithm. Each new data point will be pumped in here.
   *
   * Arguments:
   *     data: Slice object keyed by symbol containing the stock data
   */
  onData(data: Slice) {
    if (!this.portfolio.invested) {
      this.setHoldings(this._symbol, 1);
    }
  }

  onEndOfAlgorithm() {
    if (this._monthEndSelection !== 3) {
      throw Object.assign(new Error(py.add("Month End unexpected selection count: ", py.str(this._monthEndSelection))), { name: "ValueError" });
    }
    if (this._monthStartSelection !== 3) {
      throw Object.assign(new Error(py.add("Month Start unexpected selection count: ", py.str(this._monthStartSelection))), { name: "ValueError" });
    }
    if (this._specificDateSelection !== 1) {
      throw Object.assign(new Error(py.add("Specific date unexpected selection count: ", py.str(this._monthStartSelection))), { name: "ValueError" });
    }
  }
}
