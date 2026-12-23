// Port of Algorithm.Python/SetEquityDataNormalizationModeOnAddEquity.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/SetEquityDataNormalizationModeOnAddEquity.cs.
import * as py from '../_prelude/py';

export class SetEquityDataNormalizationModeOnAddEquity extends QCAlgorithm {
  declare _priceRanges: any;

  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    const spyNormalizationMode = DataNormalizationMode.Raw;
    const ibmNormalizationMode = DataNormalizationMode.Adjusted;
    const aigNormalizationMode = DataNormalizationMode.TotalReturn;
    this._priceRanges = new Map<any, any>();
    const spyEquity = this.addEquity("SPY", Resolution.Minute, undefined, undefined, undefined, undefined, spyNormalizationMode);
    this.checkEquityDataNormalizationMode(spyEquity, spyNormalizationMode);
    py.setItem(this._priceRanges, spyEquity, [167.28, 168.37]);
    const ibmEquity = this.addEquity("IBM", Resolution.Minute, undefined, undefined, undefined, undefined, ibmNormalizationMode);
    this.checkEquityDataNormalizationMode(ibmEquity, ibmNormalizationMode);
    py.setItem(this._priceRanges, ibmEquity, [135.864131052, 136.819606508]);
    const aigEquity = this.addEquity("AIG", Resolution.Minute, undefined, undefined, undefined, undefined, aigNormalizationMode);
    this.checkEquityDataNormalizationMode(aigEquity, aigNormalizationMode);
    py.setItem(this._priceRanges, aigEquity, [48.73, 49.1]);
  }

  onData(slice: Slice) {
    for (const [equity, [minExpectedPrice, maxExpectedPrice]] of py.items(this._priceRanges)) {
      if ((equity.hasData && (equity.price < minExpectedPrice || equity.price > maxExpectedPrice))) {
        throw Object.assign(new Error(`${equity.symbol}: Price ${equity.price} is out of expected range [${minExpectedPrice}, ${maxExpectedPrice}]`), { name: "AssertionError" });
      }
    }
  }

  checkEquityDataNormalizationMode(equity: any, expectedNormalizationMode: any) {
    const subscriptions = py.list(this.subscriptionManager.subscriptions).filter((x: any) => py.eq(x.symbol, equity.symbol)).map((x: any) => x);
    if (py.any(py.list(subscriptions).map((x: any) => !py.eq(x.dataNormalizationMode, expectedNormalizationMode)))) {
      throw Object.assign(new Error(`Expected ${equity.symbol} to have data normalization mode ${expectedNormalizationMode} but was ${subscriptions[0].dataNormalizationMode}`), { name: "AssertionError" });
    }
  }
}
