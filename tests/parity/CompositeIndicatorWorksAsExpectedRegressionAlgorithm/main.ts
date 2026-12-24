// Port of Algorithm.Python/CompositeIndicatorWorksAsExpectedRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CompositeIndicatorWorksAsExpectedRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class CompositeIndicatorWorksAsExpectedRegressionAlgorithm extends QCAlgorithm {
  declare compositeMinDirect: any;
  declare compositeMinMethod: any;
  declare dataReceived: any;

  initialize() {
    this.setStartDate(2013, 10, 4);
    this.setEndDate(2013, 10, 5);
    this.addEquity("SPY", Resolution.Minute);
    const close = this.identity("SPY", Resolution.Minute, Field.Close);
    const low = this.min("SPY", 420, Resolution.Minute, Field.Low);
    this.compositeMinDirect = new CompositeIndicator("CompositeMinDirect", close, low, (l: any, r: any) => new IndicatorResult(Math.min(l.current.value, r.current.value)));
    this.compositeMinMethod = new CompositeIndicator("CompositeMinMethod", close, low, this.composer.bind(this));
    this.dataReceived = false;
  }

  composer(l: any, r: any) {
    return new IndicatorResult(Math.min(l.current.value, r.current.value));
  }

  onData(data: Slice) {
    this.dataReceived = true;
    if (!py.eq(this.compositeMinDirect.current.value, this.compositeMinMethod.current.value)) {
      throw Object.assign(new Error(`Values of indicators differ: ${this.compositeMinDirect.current.value} | ${this.compositeMinMethod.current.value}`), { name: "AssertionError" });
    }
  }

  onEndOfAlgorithm() {
    if (!this.dataReceived) {
      throw Object.assign(new Error("No data was processed during the algorithm execution."), { name: "AssertionError" });
    }
  }
}
