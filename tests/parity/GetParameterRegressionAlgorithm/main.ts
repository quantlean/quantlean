// Port of Algorithm.Python/GetParameterRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/GetParameterRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class GetParameterRegressionAlgorithm extends QCAlgorithm {
  initialize() {
    this.setStartDate(2013, 10, 7);
    this.checkParameter(null!, this.getParameter("non-existing"), "GetParameter(\"non-existing\")");
    this.checkParameter("100", this.getParameter("non-existing", "100"), "GetParameter(\"non-existing\", \"100\")");
    this.checkParameter(100, this.getParameter("non-existing", 100), "GetParameter(\"non-existing\", 100)");
    this.checkParameter(100.0, this.getParameter("non-existing", 100.0), "GetParameter(\"non-existing\", 100.0)");
    this.checkParameter("10", this.getParameter("ema-fast"), "GetParameter(\"ema-fast\")");
    this.checkParameter(10, this.getParameter("ema-fast", 100), "GetParameter(\"ema-fast\", 100)");
    this.checkParameter(10.0, this.getParameter("ema-fast", 100.0), "GetParameter(\"ema-fast\", 100.0)");
    this.quit();
  }

  checkParameter(expected: any, actual: any, call: any) {
    if ((expected === null && actual !== null)) {
      throw Object.assign(new Error(`${call} should have returned null but returned ${actual} (${actual.constructor})`), { name: "AssertionError" });
    }
    if ((expected !== null && actual === null)) {
      throw Object.assign(new Error(`${call} should have returned ${expected} (${expected.constructor}) but returned null`), { name: "AssertionError" });
    }
    if (((expected !== null && actual !== null && expected.constructor !== actual.constructor) || !py.eq(expected, actual))) {
      throw Object.assign(new Error(`${call} should have returned ${expected} (${expected.constructor}) but returned ${actual} (${actual.constructor})`), { name: "AssertionError" });
    }
  }
}
