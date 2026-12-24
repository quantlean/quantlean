// Port of Algorithm.Python/ConsolidateRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ConsolidateRegressionAlgorithm.cs.
import * as py from '../_prelude/py';
import { Bitcoin } from '../CustomDataRegressionAlgorithm/main';

export class ConsolidateRegressionAlgorithm extends QCAlgorithm {
  declare _consolidationCounts: any;
  declare _customDataConsolidator: any;
  declare _expectedConsolidationCounts: any;
  declare _future: any;
  declare _lastSmaUpdates: any;
  declare _lastWeeklySmaUpdate: any;
  declare _monthlyConsolidationCount: any;
  declare _monthlyConsolidatorSma: any;
  declare _smas: any;
  declare _weeklyConsolidationCount: any;
  declare _weeklyConsolidatorSma: any;

  // Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized.
  initialize() {
    this.setStartDate(2020, 1, 5);
    this.setEndDate(2020, 1, 20);
    const SP500 = QCSymbol.create(Futures.Indices.SP500EMini, SecurityType.Future, Market.CME);
    const symbol = py.list(py.sorted(py.keys(this.futuresChain(SP500).contracts), (symbol: any) => symbol.id.date))[0];
    this._future = this.addFutureContract(symbol);
    const tradableDatesCount = py.len(py.list(Time.eachTradeableDayInTimeZone(this._future.exchange.hours, this.startDate, this.endDate, this._future.exchange.timeZone, false)));
    this._expectedConsolidationCounts = [];
    this.consolidate(symbol, Calendar.Monthly, (bar: any) => this.updateMonthlyConsolidator(bar)); // shouldn't consolidate
    this.consolidate(symbol, Calendar.Weekly, TickType.Trade, (bar: any) => this.updateWeeklyConsolidator(bar));
    this.consolidate(symbol, Resolution.Daily, (bar: any) => this.updateTradeBar(bar, 0));
    this._expectedConsolidationCounts.push(tradableDatesCount);
    this.consolidate(symbol, Resolution.Daily, TickType.Quote, (bar: any) => this.updateQuoteBar(bar, 1));
    this._expectedConsolidationCounts.push(tradableDatesCount);
    this.consolidate(symbol, py.timedelta({ days: 1 }), (bar: any) => this.updateTradeBar(bar, 2));
    this._expectedConsolidationCounts.push((tradableDatesCount - 1));
    this.consolidate(symbol, py.timedelta({ days: 1 }), TickType.Quote, (bar: any) => this.updateQuoteBar(bar, 3));
    this._expectedConsolidationCounts.push((tradableDatesCount - 1));
    // sending None tick type
    this.consolidate(symbol, py.timedelta({ days: 1 }), null!, (bar: any) => this.updateTradeBar(bar, 4));
    this._expectedConsolidationCounts.push((tradableDatesCount - 1));
    this.consolidate(symbol, Resolution.Daily, null!, (bar: any) => this.updateTradeBar(bar, 5));
    this._expectedConsolidationCounts.push(tradableDatesCount);
    this._consolidationCounts = py.mul([0], py.len(this._expectedConsolidationCounts));
    this._smas = py.list(this._consolidationCounts).map((x: any) => new SimpleMovingAverage(10));
    this._lastSmaUpdates = py.list(this._consolidationCounts).map((x: any) => py.datetime(1, 1, 1));
    this._monthlyConsolidatorSma = new SimpleMovingAverage(10);
    this._monthlyConsolidationCount = 0;
    this._weeklyConsolidatorSma = new SimpleMovingAverage(10);
    this._weeklyConsolidationCount = 0;
    this._lastWeeklySmaUpdate = py.datetime(1, 1, 1);
    // custom data
    this._customDataConsolidator = 0;
    const customSymbol = this.addData(Bitcoin, "BTC", Resolution.Minute).symbol;
    this.consolidate(customSymbol, py.timedelta({ days: 1 }), (bar: any) => this.incrementCounter(1));
  }

  incrementCounter(id: any) {
    if (id === 1) {
      this._customDataConsolidator += 1;
    }
  }

  updateTradeBar(bar: any, position: any) {
    py.getItem(this._smas, position).update(bar.endTime, bar.volume);
    py.setItem(this._lastSmaUpdates, position, bar.endTime);
    py.setItem(this._consolidationCounts, position, py.getItem(this._consolidationCounts, position) + 1);
  }

  updateQuoteBar(bar: any, position: any) {
    py.getItem(this._smas, position).update(bar.endTime, bar.ask.high);
    py.setItem(this._lastSmaUpdates, position, bar.endTime);
    py.setItem(this._consolidationCounts, position, py.getItem(this._consolidationCounts, position) + 1);
  }

  updateMonthlyConsolidator(bar: any) {
    this._monthlyConsolidatorSma.update(bar.endTime, bar.volume);
    this._monthlyConsolidationCount += 1;
  }

  updateWeeklyConsolidator(bar: any) {
    this._weeklyConsolidatorSma.update(bar.endTime, bar.volume);
    this._lastWeeklySmaUpdate = bar.endTime;
    this._weeklyConsolidationCount += 1;
  }

  onEndOfAlgorithm() {
    let consolidationCount: any;
    let lastUpdate: any;
    for (const [i, expectedConsolidationCount] of py.enumerate(this._expectedConsolidationCounts)) {
      consolidationCount = py.getItem(this._consolidationCounts, i);
      if (!py.eq(consolidationCount, expectedConsolidationCount)) {
        throw Object.assign(new Error(`Unexpected consolidation count for index ${i}: expected ${expectedConsolidationCount} but was ${consolidationCount}`), { name: "ValueError" });
      }
    }
    const expectedWeeklyConsolidations = Math.floor(py.sub(this.endDate, this.startDate).days / 7);
    if (!py.eq(this._weeklyConsolidationCount, expectedWeeklyConsolidations)) {
      throw Object.assign(new Error(`Expected ${expectedWeeklyConsolidations} weekly consolidations but found ${this._weeklyConsolidationCount}`), { name: "ValueError" });
    }
    if (this._customDataConsolidator === 0) {
      throw Object.assign(new Error("Custom data consolidator did not consolidate any data"), { name: "ValueError" });
    }
    for (const [i, sma] of py.enumerate(this._smas)) {
      if (!py.eq(sma.samples, this._expectedConsolidationCounts[i])) {
        throw Object.assign(new Error(`Expected ${this._expectedConsolidationCounts[i]} samples in each SMA but found ${sma.samples} in SMA in index ${i}`), { name: "AssertionError" });
      }
      lastUpdate = this._lastSmaUpdates[i];
      if (!py.eq(sma.current.time, lastUpdate)) {
        throw Object.assign(new Error(`Expected SMA in index ${i} to have been last updated at ${py.str(lastUpdate)} but was ${py.str(sma.current.time)}`), { name: "AssertionError" });
      }
    }
    if ((this._monthlyConsolidationCount !== 0 || this._monthlyConsolidatorSma.samples !== 0)) {
      throw Object.assign(new Error("Expected monthly consolidator to not have consolidated any data"), { name: "AssertionError" });
    }
    if (!py.eq(this._weeklyConsolidatorSma.samples, expectedWeeklyConsolidations)) {
      throw Object.assign(new Error(`Expected ${expectedWeeklyConsolidations} samples in the weekly consolidator SMA but found ${this._weeklyConsolidatorSma.samples}`), { name: "AssertionError" });
    }
    if (!py.eq(this._weeklyConsolidatorSma.current.time, this._lastWeeklySmaUpdate)) {
      throw Object.assign(new Error(`Expected weekly consolidator SMA to have been last updated at ${py.str(this._lastWeeklySmaUpdate)} but was ${py.str(this._weeklyConsolidatorSma.current.time)}`), { name: "AssertionError" });
    }
  }

  // on_data event is the primary entry point for your algorithm. Each new data point will be pumped in here.
  onData(data: Slice) {
    if ((!this.portfolio.invested && this._future.hasData)) {
      this.setHoldings(this._future.symbol, 0.5);
    }
  }
}
