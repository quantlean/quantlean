// Port of Algorithm.Python/ObjectStoreKeySanitizationRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ObjectStoreKeySanitizationRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class ObjectStoreKeySanitizationRegressionAlgorithm extends QCAlgorithm {
  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setBenchmark((x: any) => 0);
    this.addEquity("SPY", Resolution.Daily);
  }

  onEndOfAlgorithm() {
    const invalidKey = "trade_log_ai_hardware_&_cloud.csv";
    const sanitizedKey = "trade_log_ai_hardware___cloud.csv";
    if (!(py.truthy(this.objectStore.save(invalidKey, "a,b\n1,2")))) {
      throw Object.assign(new Error("Expected the unsupported key to be sanitized and saved"), { name: "AssertionError" });
    }
    const keys = py.list(this.objectStore.keys);
    if ((!py.contains(keys, sanitizedKey) || !py.contains(keys, invalidKey))) {
      throw Object.assign(new Error(`Expected the keys to hold '${sanitizedKey}' and '${invalidKey}', keys: ${keys}`), { name: "AssertionError" });
    }
    if ((!py.truthy(this.objectStore.containsKey(invalidKey)) || !py.contains(this.objectStore.keys, invalidKey) || !py.eq(this.objectStore.read(invalidKey), "a,b\n1,2") || !py.eq(this.objectStore.read(sanitizedKey), "a,b\n1,2"))) {
      throw Object.assign(new Error("Expected the object to be read through both the original and the sanitized key"), { name: "AssertionError" });
    }
    // a later save through the same key updates the object
    if ((!(py.truthy(this.objectStore.save(invalidKey, "a,b\n3,4"))) || !py.eq(this.objectStore.read(sanitizedKey), "a,b\n3,4"))) {
      throw Object.assign(new Error("Expected the second save through the unsupported key to update the object"), { name: "AssertionError" });
    }
    // a save through the unsupported key replaces the object under its sanitized name, whoever wrote it
    if ((!(py.truthy(this.objectStore.save(sanitizedKey, "c,d\n5,6"))) || !(py.truthy(this.objectStore.save(invalidKey, "e,f\n7,8"))) || !py.eq(this.objectStore.read(sanitizedKey), "e,f\n7,8"))) {
      throw Object.assign(new Error("Expected the save through the unsupported key to replace the object under its sanitized name"), { name: "AssertionError" });
    }
    this.objectStore.delete(sanitizedKey);
    if ((py.truthy(this.objectStore.containsKey(invalidKey)) || py.contains(py.list(this.objectStore.keys), invalidKey))) {
      throw Object.assign(new Error("Expected the delete of the sanitized key to remove the object the unsupported key reads"), { name: "AssertionError" });
    }
  }
}
