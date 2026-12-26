// Port of Algorithm.Python/ExpiryHelperAlphaModelFrameworkAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ExpiryHelperAlphaModelFrameworkAlgorithm.cs. py2ts: manual
import * as py from '../_prelude/py';

/** Expiry Helper framework algorithm uses Expiry helper class in an Alpha Model */
export class ExpiryHelperAlphaModelFrameworkAlgorithm extends QCAlgorithm {

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    // Set requested data resolution
    this.universeSettings.resolution = Resolution.Hour;
    this.setStartDate(2013, 10, 7); // Set Start Date
    this.setEndDate(2014, 1, 1); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    const symbols = [QCSymbol.create("SPY", SecurityType.Equity, Market.USA)];
    // set algorithm framework models
    this.setUniverseSelection(new ManualUniverseSelectionModel(symbols));
    this.setAlpha(new ExpiryHelperAlphaModel());
    this.setPortfolioConstruction(new EqualWeightingPortfolioConstructionModel());
    this.setExecution(new ImmediateExecutionModel());
    this.setRiskManagement(new MaximumDrawdownPercentPerSecurity(0.01));
    this.insightsGenerated.add(this.onInsightsGenerated.bind(this));
  }

  onInsightsGenerated(s: IAlgorithm, e: GeneratedInsightsCollection): void {
    for (const insight of py.iter(e.insights)) {
      this.log(`${e.dateTimeUtc.weekday() + 1}: Close Time ${py.str(insight.closeTimeUtc)} ${insight.closeTimeUtc.weekday() + 1}`); // isoweekday: Monday = 1
    }
  }
}

/** Nested class in the Python source: generates insights whose expiry is computed with the Expiry helper. */
export class ExpiryHelperAlphaModel extends AlphaModel {
  _nextUpdate: Date | null = null;
  _direction = InsightDirection.Up;

  update(algorithm: QCAlgorithm, data: Slice): Insight[] {
    if (this._nextUpdate && this._nextUpdate > algorithm.time) {
      return [];
    }
    const expiry = Expiry.EndOfDay;
    // Use the Expiry helper to calculate a date/time in the future
    this._nextUpdate = expiry(algorithm.time);
    const weekday = algorithm.time.weekday() + 1; // isoweekday: Monday = 1
    const insights: Insight[] = [];
    for (const symbol of py.keys(data.bars)) {
      // Expected CloseTime: next month on the same day and time
      if (weekday === 1) {
        insights.push(Insight.price(symbol, Expiry.OneMonth, this._direction));
      // Expected CloseTime: next month on the 1st at market open time
      } else if (weekday === 2) {
        insights.push(Insight.price(symbol, Expiry.EndOfMonth, this._direction));
      // Expected CloseTime: next Monday at market open time
      } else if (weekday === 3) {
        insights.push(Insight.price(symbol, Expiry.EndOfWeek, this._direction));
      // Expected CloseTime: next day (Friday) at market open time
      } else if (weekday === 4) {
        insights.push(Insight.price(symbol, Expiry.EndOfDay, this._direction));
      }
    }
    return insights;
  }
}
