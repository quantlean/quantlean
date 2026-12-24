// Port of Algorithm.Python/CustomDataTypeHistoryAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CustomDataTypeHistoryAlgorithm.cs.
import * as py from '../_prelude/py';

export class CustomDataTypeHistoryAlgorithm extends QCAlgorithm {
  declare _symbol: any;

  initialize() {
    this.setStartDate(2017, 8, 20);
    this.setEndDate(2017, 8, 20);
    this._symbol = this.addData(CustomDataType, "CustomDataType", Resolution.Hour).symbol;
    const history = py.list(this.history(CustomDataType, this._symbol, 48, Resolution.Hour));
    if (py.len(history) === 0) {
      throw Object.assign(new Error("History request returned no data"), { name: "AssertionError" });
    }
    this._assertHistoryData(history);
    const history2 = py.list(this.history(CustomDataType, [this._symbol], 48, Resolution.Hour));
    if (py.len(history2) !== py.len(history)) {
      throw Object.assign(new Error("History requests returned different data"), { name: "AssertionError" });
    }
    this._assertHistoryData(py.list(history2).map((y: any) => py.values(y)[0]));
  }

  _assertHistoryData(history: Iterable<JsData>) {
    const expectedKeys = ["open", "close", "high", "low", "some_property"];
    if (py.any(py.gen(history, (x: any) => (py.any(py.gen(expectedKeys, (key: any) => !(py.truthy(py.getItem(x, key))))) || !py.eq(py.getItem(x, "some_property"), "some property value"))))) {
      throw Object.assign(new Error("History request returned data without the expected properties"), { name: "AssertionError" });
    }
  }
}

export class CustomDataType extends JsData {
  [key: string]: any; // custom data: Reader sets the columns as dynamic properties (obj_data["open"] = …)
  getSource(config: SubscriptionDataConfig, date: Date, isLive: boolean) {
    const source = "https://www.dl.dropboxusercontent.com/s/d83xvd7mm9fzpk0/path_to_my_csv_data.csv?dl=0";
    return new SubscriptionDataSource(source, SubscriptionTransportMedium.RemoteFile);
  }

  reader(config: SubscriptionDataConfig, line: string, date: Date, isLive: boolean) {
    if (!py.truthy(line.trim())) {
      return null as any;
    }
    const data = line.split(",");
    const objData = new CustomDataType();
    objData.symbol = config.symbol;
    try {
      objData.time = py.add(py.strptime(data[0], "%Y-%m-%d %H:%M:%S"), py.timedelta({ hours: 20 }));
      objData.open = py.float(data[1]);
      objData.high = py.float(data[2]);
      objData.low = py.float(data[3]);
      objData.close = py.float(data[4]);
      objData.value = objData.close;
      // property for asserting the correct data is fetched
      objData.some_property = "some property value";
    } catch (e: any) {
      return null as any;
    }
    return objData;
  }
}
