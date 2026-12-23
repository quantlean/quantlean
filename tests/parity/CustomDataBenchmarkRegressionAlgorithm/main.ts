// Port of Algorithm.Python/CustomDataBenchmarkRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CustomDataBenchmarkRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class CustomDataBenchmarkRegressionAlgorithm extends QCAlgorithm {
  declare customSymbol: any;

  initialize() {
    this.setStartDate(2017, 8, 18); // Set Start Date
    this.setEndDate(2017, 8, 21); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    this.addEquity("SPY", Resolution.Hour);
    // Load benchmark data
    this.customSymbol = this.addData(ExampleCustomData, "ExampleCustomData", Resolution.Hour).symbol;
    this.setBenchmark(this.customSymbol);
  }

  onData(data: Slice) {
    if (!this.portfolio.invested) {
      this.setHoldings("SPY", 1);
    }
  }

  onEndOfAlgorithm() {
    const securityBenchmark: any = this.benchmark;
    if (securityBenchmark.security.price === 0) {
      throw Object.assign(new Error("Security benchmark price was not expected to be zero"), { name: "AssertionError" });
    }
  }
}

export class ExampleCustomData extends JsData {
  [key: string]: any; // custom data: Reader sets the columns as dynamic properties (obj_data["open"] = …)
  getSource(config: any, date: any, isLive: any) {
    const source = "https://www.dl.dropboxusercontent.com/s/d83xvd7mm9fzpk0/path_to_my_csv_data.csv?dl=0";
    return new SubscriptionDataSource(source, SubscriptionTransportMedium.RemoteFile);
  }

  reader(config: any, line: any, date: any, isLive: any) {
    const data = line.split(",");
    const objData = new ExampleCustomData();
    objData.symbol = config.symbol;
    objData.time = py.add(py.strptime(data[0], "%Y-%m-%d %H:%M:%S"), py.timedelta({ hours: 20 }));
    objData.value = py.float(data[4]);
    objData.open = py.float(data[1]);
    objData.high = py.float(data[2]);
    objData.low = py.float(data[3]);
    objData.close = py.float(data[4]);
    return objData;
  }
}
