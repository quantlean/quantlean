// Port of Algorithm.Python/DataConsolidationAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/DataConsolidationAlgorithm.cs. py2ts: manual
// The C# original is the reference (tests/regression/native-reference.json); where the Python twin diverges from it, this port follows the C#:
// the backtest runs from 2013-10-07 09:30 for 60 days and each end-of-day liquidates its own symbol (the Python twin
// ends on 2013-12-07 and liquidates SPY on every symbol's end of day).
import * as py from '../_prelude/py';

export class DataConsolidationAlgorithm extends QCAlgorithm {
  declare __last: any;
  declare consolidated45Minute: any;
  declare consolidatedHour: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.addEquity("SPY");
    this.addForex("EURUSD", Resolution.Hour);
    // we have data for these dates locally
    const start = new Date(Date.UTC(2013, 9, 7, 9, 30, 0));
    this.setStartDate(start);
    this.setEndDate(py.add(start, py.timedelta({ days: 60 })));
    // define our 30 minute trade bar consolidator. we can
    // access the 30 minute bar from the DataConsolidated events
    const thirtyMinuteConsolidator = new TradeBarConsolidator(py.timedelta({ minutes: 30 }));
    // attach our event handler. the event handler is a function that will
    // be called each time we produce a new consolidated piece of data.
    thirtyMinuteConsolidator.dataConsolidated.add(this.thirtyMinuteBarHandler.bind(this));
    // this call adds our 30 minute consolidator to
    // the manager to receive updates from the engine
    this.subscriptionManager.addConsolidator("SPY", thirtyMinuteConsolidator);
    // here we'll define a slightly more complex consolidator. what we're trying to produce is
    // a 3 day bar. Now we could just use a single TradeBarConsolidator like above and pass in
    // TimeSpan.from_days(3), but in reality that's not what we want. For time spans of longer than
    // a day we'll get incorrect results around weekends and such. What we really want are tradeable
    // days. So we'll create a daily consolidator, and then wrap it with a 3 count consolidator.
    // first define a one day trade bar -- this produces a consolidated piece of data after a day has passed
    const oneDayConsolidator = new TradeBarConsolidator(py.timedelta({ days: 1 }));
    // next define our 3 count trade bar -- this produces a consolidated piece of data after it sees 3 pieces of data
    const threeCountConsolidator = new TradeBarConsolidator(3);
    // here we combine them to make a new, 3 day trade bar. The SequentialConsolidator allows composition of
    // consolidators. It takes the consolidated output of one consolidator (in this case, the one_day_consolidator)
    // and pipes it through to the three_count_consolidator.  Its output will be a 3 day bar.
    const threeOneDayBar = new SequentialConsolidator(oneDayConsolidator, threeCountConsolidator);
    // attach our handler
    threeOneDayBar.dataConsolidated.add(this.threeDayBarConsolidatedHandler.bind(this));
    // this call adds our 3 day consolidator to the manager to receive updates from the engine
    this.subscriptionManager.addConsolidator("SPY", threeOneDayBar);
    // Custom monthly consolidator
    const customMonthlyConsolidator = new TradeBarConsolidator(this.customMonthly.bind(this));
    customMonthlyConsolidator.dataConsolidated.add(this.customMonthlyHandler.bind(this));
    this.subscriptionManager.addConsolidator("SPY", customMonthlyConsolidator);
    // API convenience method for easily receiving consolidated data
    this.consolidate("SPY", py.timedelta({ minutes: 45 }), this.fortyFiveMinuteBarHandler.bind(this));
    this.consolidate("SPY", Resolution.Hour, this.hourBarHandler.bind(this));
    this.consolidate("EURUSD", Resolution.Daily, this.dailyEurUsdBarHandler.bind(this));
    // API convenience method for easily receiving weekly-consolidated data
    this.consolidate("SPY", Calendar.Weekly, this.calendarTradeBarHandler.bind(this));
    this.consolidate("EURUSD", Calendar.Weekly, this.calendarQuoteBarHandler.bind(this));
    // API convenience method for easily receiving monthly-consolidated data
    this.consolidate("SPY", Calendar.Monthly, this.calendarTradeBarHandler.bind(this));
    this.consolidate("EURUSD", Calendar.Monthly, this.calendarQuoteBarHandler.bind(this));
    // API convenience method for easily receiving quarterly-consolidated data
    this.consolidate("SPY", Calendar.Quarterly, this.calendarTradeBarHandler.bind(this));
    this.consolidate("EURUSD", Calendar.Quarterly, this.calendarQuoteBarHandler.bind(this));
    // API convenience method for easily receiving yearly-consolidated data
    this.consolidate("SPY", Calendar.Yearly, this.calendarTradeBarHandler.bind(this));
    this.consolidate("EURUSD", Calendar.Yearly, this.calendarQuoteBarHandler.bind(this));
    // some securities may have trade and quote data available, so we can choose it based on TickType:
    // self.consolidate("BTCUSD", Resolution.HOUR, TickType.TRADE, self.hour_bar_handler)   # to get TradeBar
    // self.consolidate("BTCUSD", Resolution.HOUR, TickType.QUOTE, self.hour_bar_handler)   # to get QuoteBar (default)
    this.consolidatedHour = false;
    this.consolidated45Minute = false;
    this.__last = null;
  }

  /** We need to declare this method */
  onData(data: Slice) {}

  onEndOfDay(symbol: QCSymbol) {
    this.liquidate(symbol);
    this.__last = null;
  }

  /**
   * This is our event handler for our 30 minute trade bar defined above in Initialize(). So each time the
   * consolidator produces a new 30 minute bar, this function will be called automatically. The 'sender' parameter
   *  will be the instance of the IDataConsolidator that invoked the event, but you'll almost never need that!
   */
  thirtyMinuteBarHandler(sender: any, consolidated: any) {
    if ((this.__last != null && consolidated.close > this.__last.close)) {
      this.log(`${py.str(consolidated.time)} >> SPY >> LONG  >> 100 >> ${py.getItem(this.portfolio, "SPY").quantity}`);
      this.order("SPY", 100);
    } else if ((this.__last != null && consolidated.close < this.__last.close)) {
      this.log(`${py.str(consolidated.time)} >> SPY >> SHORT  >> 100 >> ${py.getItem(this.portfolio, "SPY").quantity}`);
      this.order("SPY", -100);
    }
    this.__last = consolidated;
  }

  /**
   * This is our event handler for our 3 day trade bar defined above in Initialize(). So each time the
   * consolidator produces a new 3 day bar, this function will be called automatically. The 'sender' parameter
   * will be the instance of the IDataConsolidator that invoked the event, but you'll almost never need that!
   */
  threeDayBarConsolidatedHandler(sender: any, consolidated: any) {
    this.log(`${py.str(consolidated.time)} >> Plotting!`);
    this.plot(consolidated.symbol.value, "3HourBar", consolidated.close);
  }

  /** This is our event handler for our 45 minute consolidator defined using the Consolidate method */
  fortyFiveMinuteBarHandler(consolidated: any) {
    this.consolidated45Minute = true;
    this.log(`${py.str(consolidated.endTime)} >> FortyFiveMinuteBarHandler >> ${py.str(consolidated.close)}`);
  }

  /** This is our event handler for our one hour consolidator defined using the Consolidate method */
  hourBarHandler(consolidated: any) {
    this.consolidatedHour = true;
    this.log(`${py.str(consolidated.endTime)} >> FortyFiveMinuteBarHandler >> ${py.str(consolidated.close)}`);
  }

  /** This is our event handler for our daily consolidator defined using the Consolidate method */
  dailyEurUsdBarHandler(consolidated: any) {
    this.log(`${py.str(consolidated.endTime)} EURUSD Daily consolidated.`);
  }

  calendarTradeBarHandler(tradeBar: any) {
    this.log(`${py.str(this.time)} :: ${py.str(tradeBar.time)} ${tradeBar.close}`);
  }

  calendarQuoteBarHandler(quoteBar: any) {
    this.log(`${py.str(this.time)} :: ${py.str(quoteBar.time)} ${quoteBar.close}`);
  }

  /** Custom Monthly Func */
  customMonthly(dt: any) {
    let end: any;
    const start = py.dateOf(py.replace(dt, { day: 1 }));
    end = py.add(py.replace(dt, { day: 28 }), py.timedelta({ days: 4 }));
    end = py.dateOf(py.sub(end, py.timedelta({ days: (py.day(end) - 1) })));
    return new CalendarInfo(start, py.sub(end, start));
  }

  /** This is our event handler for Custom Monthly function */
  customMonthlyHandler(sender: any, consolidated: any) {
    this.log(`${py.str(consolidated.time)} >> CustomMonthlyHandler >> ${py.str(consolidated.close)}`);
  }

  onEndOfAlgorithm() {
    if (!this.consolidatedHour) {
      throw Object.assign(new Error("Expected hourly consolidator to be fired."), { name: "AssertionError" });
    }
    if (!this.consolidated45Minute) {
      throw Object.assign(new Error("Expected 45-minute consolidator to be fired."), { name: "AssertionError" });
    }
  }
}
