// Port of Algorithm.Python/ObjectStoreHelpersRegressionAlgorithm.py — py2ts: manual. The Python version exercises the pandas/json helpers of the
// Python ObjectStore wrapper (save_json, save_dataframe); on this side JSON goes through JSON.stringify (managed values serialize with Newtonsoft
// via toJSON) and the C# assertions (SaveText/ReadText aliases, missing key error listing the keys) are kept.
// Expected statistics: Algorithm.CSharp/ObjectStoreHelpersRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class ObjectStoreHelpersRegressionAlgorithm extends QCAlgorithm {
  declare spy: QCSymbol;

  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setBenchmark((x: any) => 0);
    this.spy = this.addEquity("SPY", Resolution.Daily).symbol;
  }

  onEndOfAlgorithm() {
    // JSON round trip: plain values, nested containers and managed values (a Symbol serializes as {value, id, permtick})
    const tradeLog = {
      time: py.datetime(2013, 10, 11, 16, 0, 0).toISOString(),
      qty: 1.5,
      symbol: this.spy,
      fills: [{ price: 167.42, SPY: 10 }],
      fill_quantities: [10, -10],
    };
    if (!this.objectStore.save("helpers/trade_log.json", JSON.stringify(tradeLog))) {
      throw Object.assign(new Error("Expected save of the JSON to succeed"), { name: "AssertionError" });
    }
    const data = JSON.parse(this.objectStore.read("helpers/trade_log.json"));
    if (data.qty !== 1.5 || data.symbol.value !== "SPY" || data.symbol.id !== py.str(this.spy.id) || data.symbol.permtick !== "SPY"
      || data.fills[0].price !== 167.42 || data.fills[0].SPY !== 10 || data.fill_quantities.length !== 2) {
      throw Object.assign(new Error(`Unexpected JSON round trip result: ${this.objectStore.read("helpers/trade_log.json")}`), { name: "AssertionError" });
    }
    // the symbol id and the ticker key both resolve back to the added security through the symbol cache
    if (!py.eq(this.symbol(data.symbol.id), this.spy) || !py.eq(this.symbol("SPY"), this.spy)) {
      throw Object.assign(new Error(`Expected the stored symbol to resolve to ${this.spy}, got: ${JSON.stringify(data.symbol)}`), { name: "AssertionError" });
    }

    // reading a missing key throws like every other read method
    let error: string | null = null;
    try {
      this.objectStore.read("helpers/missing.json");
    } catch (e: any) {
      error = py.str(e);
    }
    if (error == null) {
      throw Object.assign(new Error("Expected read of a missing key to throw"), { name: "AssertionError" });
    }

    // save_text/read_text are aliases of save/read
    if (!this.objectStore.saveText("helpers/report.txt", "The strategy went up")) {
      throw Object.assign(new Error("Expected save_text to succeed"), { name: "AssertionError" });
    }
    if (this.objectStore.readText("helpers/report.txt") !== "The strategy went up" || this.objectStore.read("helpers/report.txt") !== "The strategy went up") {
      throw Object.assign(new Error("Expected the save_text/read_text round trip to succeed"), { name: "AssertionError" });
    }

    // reading a missing key lists the available keys in the error
    error = null;
    try {
      this.objectStore.readBytes("helpers/missing.json");
    } catch (e: any) {
      error = py.str(e);
    }
    if (error == null || !error.includes("Keys: [") || !error.includes("'helpers/report.txt'")) {
      throw Object.assign(new Error(`Expected the available keys in the missing key error, got: '${error}'`), { name: "AssertionError" });
    }

    for (const key of ["helpers/trade_log.json", "helpers/report.txt"]) {
      this.objectStore.delete(key);
    }
  }
}
