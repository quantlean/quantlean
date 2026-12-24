// Port of Algorithm.Python/CustomSecurityDataFilterRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CustomSecurityDataFilterRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class CustomSecurityDataFilterRegressionAlgorithm extends QCAlgorithm {
  declare dataPoints: any;

  initialize() {
    this.setCash(2500000);
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    const security = this.addSecurity(SecurityType.Equity, "SPY");
    security.setDataFilter(new CustomDataFilter());
    this.dataPoints = 0;
  }

  onData(data: Slice) {
    this.dataPoints += 1;
    this.setHoldings("SPY", 0.2);
    if (this.dataPoints > 5) {
      throw Object.assign(new Error(py.add("There should not be more than 5 data points, but there were ", py.str(this.dataPoints))), { name: "AssertionError" });
    }
  }
}

export class CustomDataFilter extends SecurityDataFilter {
  /** Skip data after 9:35am */
  filter(vehicle: Security, data: BaseData) {
    if (data.time >= py.datetime(2013, 10, 7, 9, 35, 0)) {
      return false;
    } else {
      return true;
    }
    return null as any; // Python falls through to None
  }
}
