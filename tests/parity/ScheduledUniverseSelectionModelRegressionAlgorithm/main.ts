// Port of Algorithm.Python/ScheduledUniverseSelectionModelRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ScheduledUniverseSelectionModelRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

/** Regression algorithm for testing ScheduledUniverseSelectionModel scheduling functions. */
export class ScheduledUniverseSelectionModelRegressionAlgorithm extends QCAlgorithm {
  declare seenDays: any;

  initialize() {
    this.universeSettings.resolution = Resolution.Hour;
    // Order margin value has to have a minimum of 0.5% of Portfolio value, allows filtering out small trades and reducing fees.
    // Commented so regression algorithm is more sensitive
    // self.settings.minimum_order_margin_portfolio_percentage = 0.005
    this.setStartDate(2017, 1, 1);
    this.setEndDate(2017, 2, 1);
    // selection will run on mon/tues/thurs at 00:00/06:00/12:00/18:00
    this.setUniverseSelection(new ScheduledUniverseSelectionModel(this.dateRules.every(DayOfWeek.Monday, DayOfWeek.Tuesday, DayOfWeek.Thursday), this.timeRules.every(py.timedelta({ hours: 12 })), this.selectSymbols.bind(this)));
    this.setAlpha(new ConstantAlphaModel(InsightType.Price, InsightDirection.Up, py.timedelta({ days: 1 })));
    this.setPortfolioConstruction(new EqualWeightingPortfolioConstructionModel());
    // some days of the week have different behavior the first time -- fewer securities to remove
    this.seenDays = [];
  }

  selectSymbols(dateTime: any) {
    const symbols: any[] = [];
    const weekday = py.weekday(dateTime);
    if ((weekday === 0 || weekday === 1)) {
      symbols.push(QCSymbol.create("SPY", SecurityType.Equity, Market.USA));
    } else if (weekday === 2) {
      symbols.push(QCSymbol.create("AAPL", SecurityType.Equity, Market.USA));
    } else {
      symbols.push(QCSymbol.create("IBM", SecurityType.Equity, Market.USA));
    }
    if ((weekday === 1 || weekday === 3)) {
      symbols.push(QCSymbol.create("EURUSD", SecurityType.Forex, Market.Oanda));
    } else if (weekday === 4) {
      symbols.push(QCSymbol.create("EURGBP", SecurityType.Forex, Market.Oanda));
    } else {
      symbols.push(QCSymbol.create("NZDUSD", SecurityType.Forex, Market.Oanda));
    }
    return symbols;
  }

  onSecuritiesChanged(changes: SecurityChanges) {
    this.log(py.format("{}: {}", this.time, changes));
    const weekday = py.weekday(this.time);
    if (weekday === 0) {
      this.expectAdditions(changes, "SPY", "NZDUSD");
      if (!py.contains(this.seenDays, weekday)) {
        this.seenDays.push(weekday);
        this.expectRemovals(changes, null!);
      } else {
        this.expectRemovals(changes, "EURUSD", "IBM");
      }
    }
    if (weekday === 1) {
      this.expectAdditions(changes, "EURUSD");
      if (!py.contains(this.seenDays, weekday)) {
        this.seenDays.push(weekday);
        this.expectRemovals(changes, "NZDUSD");
      } else {
        this.expectRemovals(changes, "NZDUSD");
      }
    }
    if ((weekday === 2 || weekday === 4)) {
      this.expectAdditions(changes, null!);
      this.expectRemovals(changes, null!);
    }
    if (weekday === 3) {
      this.expectAdditions(changes, "IBM");
      this.expectRemovals(changes, "SPY");
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    this.log(py.format("{}: {}", this.time, orderEvent));
  }

  expectAdditions(changes: any, ...tickers: any[]) {
    if ((tickers == null && changes.addedSecurities.count > 0)) {
      throw Object.assign(new Error(py.format("{}: Expected no additions: {}", this.time, py.weekday(this.time))), { name: "AssertionError" });
    }
    for (const ticker of py.iter(tickers)) {
      if ((ticker != null && !py.contains(py.list(changes.addedSecurities).map((s: any) => s.symbol.value), ticker))) {
        throw Object.assign(new Error(py.format("{}: Expected {} to be added: {}", this.time, ticker, py.weekday(this.time))), { name: "AssertionError" });
      }
    }
  }

  expectRemovals(changes: any, ...tickers: any[]) {
    if ((tickers == null && changes.removedSecurities.count > 0)) {
      throw Object.assign(new Error(py.format("{}: Expected no removals: {}", this.time, py.weekday(this.time))), { name: "AssertionError" });
    }
    for (const ticker of py.iter(tickers)) {
      if ((ticker != null && !py.contains(py.list(changes.removedSecurities).map((s: any) => s.symbol.value), ticker))) {
        throw Object.assign(new Error(py.format("{}: Expected {} to be removed: {}", this.time, ticker, py.weekday(this.time))), { name: "AssertionError" });
      }
    }
  }
}
