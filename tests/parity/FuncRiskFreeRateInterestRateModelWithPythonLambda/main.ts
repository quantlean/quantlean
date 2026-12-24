// Port of Algorithm.Python/FuncRiskFreeRateInterestRateModelWithPythonLambda.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/FuncRiskFreeRateInterestRateModelWithPythonLambda.cs.
import * as py from '../_prelude/py';

export class FuncRiskFreeRateInterestRateModelWithPythonLambda extends QCAlgorithm {
  declare model: any;

  initialize() {
    this.setStartDate(2020, 5, 28);
    this.setEndDate(2020, 6, 28);
    this.addEquity("SPY", Resolution.Daily);
    this.model = new FuncRiskFreeRateInterestRateModel((dt: any) => (!py.eq(py.dateOf(dt), py.datetime(2020, 5, 28)) ? 1 : 0));
  }

  onData(slice: Slice) {
    if ((py.eq(py.dateOf(this.time), py.datetime(2020, 5, 28)) && this.model.getInterestRate(this.time) !== 0)) {
      throw Object.assign(new Error(`Risk free interest rate should be 0, but was ${this.model.getInterestRate(this.time)}`), { name: "AssertionError" });
    } else if ((!py.eq(py.dateOf(this.time), py.datetime(2020, 5, 28)) && this.model.getInterestRate(this.time) !== 1)) {
      throw Object.assign(new Error(`Risk free interest rate should be 1, but was ${this.model.getInterestRate(this.time)}`), { name: "AssertionError" });
    }
  }
}
