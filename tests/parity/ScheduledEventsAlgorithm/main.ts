// Port of Algorithm.Python/ScheduledEventsAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ScheduledEventsAlgorithm.cs.
import * as py from '../_prelude/py';

export class ScheduledEventsAlgorithm extends QCAlgorithm {
  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2013, 10, 7); // Set Start Date
    this.setEndDate(2013, 10, 11); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    // Find more symbols here: http://quantconnect.com/data
    this.addEquity("SPY");
    // events are scheduled using date and time rules
    // date rules specify on what dates an event will fire
    // time rules specify at what time on those dates the event will fire
    // schedule an event to fire at a specific date/time
    this.schedule.on(this.dateRules.on(2013, 10, 7), this.timeRules.at(13, 0), this.specificTime.bind(this));
    // schedule an event to fire every trading day for a security the
    // time rule here tells it to fire 10 minutes after SPY's market open
    this.schedule.on(this.dateRules.everyDay("SPY"), this.timeRules.afterMarketOpen("SPY", 10), this.everyDayAfterMarketOpen.bind(this));
    // schedule an event to fire every trading day for a security the
    // time rule here tells it to fire 10 minutes before SPY's market close
    this.schedule.on(this.dateRules.everyDay("SPY"), this.timeRules.beforeMarketClose("SPY", 10), this.everyDayAfterMarketClose.bind(this));
    // schedule an event to fire on a single day of the week
    this.schedule.on(this.dateRules.every(DayOfWeek.Wednesday), this.timeRules.at(12, 0), this.everyWedAtNoon.bind(this));
    // schedule an event to fire on certain days of the week
    this.schedule.on(this.dateRules.every(DayOfWeek.Monday, DayOfWeek.Friday), this.timeRules.at(12, 0), this.everyMonFriAtNoon.bind(this));
    // the scheduling methods return the ScheduledEvent object which can be used for other things here I set
    // the event up to check the portfolio value every 10 minutes, and liquidate if we have too many losses
    this.schedule.on(this.dateRules.everyDay(), this.timeRules.every(py.timedelta({ minutes: 10 })), this.liquidateUnrealizedLosses.bind(this));
    // schedule an event to fire at the beginning of the month, the symbol is optional
    // if specified, it will fire the first trading day for that symbol of the month,
    // if not specified it will fire on the first day of the month
    this.schedule.on(this.dateRules.monthStart("SPY"), this.timeRules.afterMarketOpen("SPY"), this.rebalancingCode.bind(this));
  }

  /** OnData event is the primary entry point for your algorithm. Each new data point will be pumped in here. */
  onData(data: Slice) {
    if (!this.portfolio.invested) {
      this.setHoldings("SPY", 1);
    }
  }

  specificTime() {
    this.log(`SpecificTime: Fired at : ${py.str(this.time)}`);
  }

  everyDayAfterMarketOpen() {
    this.log(`EveryDay.SPY 10 min after open: Fired at: ${py.str(this.time)}`);
  }

  everyDayAfterMarketClose() {
    this.log(`EveryDay.SPY 10 min before close: Fired at: ${py.str(this.time)}`);
  }

  everyWedAtNoon() {
    this.log(`Wed at 12pm: Fired at: ${py.str(this.time)}`);
  }

  everyMonFriAtNoon() {
    this.log(`Mon/Fri at 12pm: Fired at: ${py.str(this.time)}`);
  }

  /** if we have over 1000 dollars in unrealized losses, liquidate */
  liquidateUnrealizedLosses() {
    if (this.portfolio.totalUnrealizedProfit < -1000) {
      this.log(`Liquidated due to unrealized losses at: ${py.str(this.time)}`);
      this.liquidate();
    }
  }

  /** Good spot for rebalancing code? */
  rebalancingCode() {}
}
