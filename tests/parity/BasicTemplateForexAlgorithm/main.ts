// Port of Algorithm.Python/BasicTemplateForexAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicTemplateForexAlgorithm.cs. py2ts: manual
// The C# original is the reference (tests/regression/native-reference.json); where the Python twin diverges from it, this port follows the C#:
// 2014-05-07..15 with EURUSD and NZDUSD, holdings of 0.5 each (the Python twin only logs a week of 2013 with three other pairs).
import * as py from '../_prelude/py';

export class BasicTemplateForexAlgorithm extends QCAlgorithm {
  initialize() {
    this.setStartDate(2014, 5, 7); // Set Start Date
    this.setEndDate(2014, 5, 15); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    // Find more symbols here: http://quantconnect.com/data
    this.addForex("EURUSD");
    this.addForex("NZDUSD");
    this.history(5, Resolution.Daily);
    this.history(5, Resolution.Hour);
    this.history(5, Resolution.Minute);
    const secondHistory = this.history(5, Resolution.Second);
    // Log values from history request of second-resolution data
    for (const data of py.iter(secondHistory)) {
      for (const key of py.keys(data)) {
        this.log(py.add(py.add(py.add(py.add(py.str(key.value), ": "), py.str(data.time)), " > "), py.str(py.getItem(data, key).value)));
      }
    }
  }

  onData(slice: Slice) {
    if (!this.portfolio.invested) {
      this.setHoldings("EURUSD", 0.5);
      this.setHoldings("NZDUSD", 0.5);
      this.log(Array.from(py.iter(slice.values), (v: any) => py.str(v)).join(", "));
    }
  }
}
