// Port of Algorithm.Python/CustomDataZippedObjectStoreRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CustomDataZippedObjectStoreRegressionAlgorithm.cs.
import { CustomDataObjectStoreRegressionAlgorithm, ExampleCustomData } from '../CustomDataObjectStoreRegressionAlgorithm/main';

export class CustomDataZippedObjectStoreRegressionAlgorithm extends CustomDataObjectStoreRegressionAlgorithm {
  getCustomDataKey() {
    return "CustomData/ExampleCustomData.zip";
  }

  saveDataToObjectStore() {
    this.objectStore.saveBytes(this.getCustomDataKey(), Compression.zipBytes(Buffer.from(this.customData, "utf-8"), "data"));
  }
}
