// Port of Algorithm.Python/IndicatorVolatilityModelAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/IndicatorVolatilityModelAlgorithm.cs.
import * as py from '../_prelude/py';

export class IndicatorVolatilityModelAlgorithm extends QCAlgorithm {
  _indicatorPeriods: any = 7;
  _dataNormalizationMode: any = DataNormalizationMode.Raw;
  declare _aapl: any;
  declare _indicator: any;
  declare _splitsAndDividendsCount: any;
  declare _volatilityChecked: any;
  declare _volatilityModel: any;

  initialize() {
    this.setStartDate(2014, 1, 1);
    this.setEndDate(2014, 12, 31);
    this.setCash(100000);
    const equity = this.addEquity("AAPL", Resolution.Daily, undefined, undefined, undefined, undefined, this._dataNormalizationMode);
    this._aapl = equity.symbol;
    const std = new StandardDeviation(this._indicatorPeriods);
    const mean = new SimpleMovingAverage(this._indicatorPeriods);
    this._indicator = IndicatorExtensions.over(std, mean);
    const updateIndicator = (security: any, data: any, indicator: any) => {
      if (data.price > 0) {
        std.update(data.time, data.price);
        mean.update(data.time, data.price);
      }
    };
    this._volatilityModel = new IndicatorVolatilityModel(this._indicator, updateIndicator);
    equity.setVolatilityModel(this._volatilityModel);
    this._splitsAndDividendsCount = 0;
    this._volatilityChecked = false;
  }

  onData(slice: Slice) {
    let equity: any;
    if ((py.truthy(slice.splits.containsKey(this._aapl)) || py.truthy(slice.dividends.containsKey(this._aapl)))) {
      this._splitsAndDividendsCount += 1;
      // On a split or dividend event, we need to reset and warm the indicator up as Lean does to BaseVolatilityModels
      // to avoid big jumps in volatility due to price discontinuities
      this._indicator.reset();
      equity = py.getItem(this.securities, this._aapl);
      VolatilityModelExtensions.warmUp(this._volatilityModel, this, equity, equity.resolution, this._indicatorPeriods, this._dataNormalizationMode);
    }
  }

  onEndOfDay(symbol: QCSymbol) {
    if ((!py.eq(symbol, this._aapl) || !this._indicator.isReady)) {
      return;
    }
    this._volatilityChecked = true;
    // This is expected only in this case, 0.05 is not a magical number of any kind.
    // Just making sure we don't get big jumps in volatility
    const volatility = py.getItem(this.securities, this._aapl).volatilityModel.volatility;
    if ((volatility <= 0 || volatility > 0.05)) {
      throw new RegressionTestException(`Expected volatility to stay less than 0.05 (not big jumps due to price discontinuities on splits and dividends), but got ${volatility}`);
    }
  }

  onEndOfAlgorithm() {
    if (this._splitsAndDividendsCount === 0) {
      throw new RegressionTestException("Expected to get at least one split or dividend event");
    }
    if (!this._volatilityChecked) {
      throw new RegressionTestException("Expected to check volatility at least once");
    }
  }
}
