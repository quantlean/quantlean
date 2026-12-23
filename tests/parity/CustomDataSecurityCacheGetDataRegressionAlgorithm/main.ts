// Port of Algorithm.Python/CustomDataSecurityCacheGetDataRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CustomDataSecurityCacheGetDataRegressionAlgorithm.cs.
import * as py from '../_prelude/py';
import { Bitcoin } from '../CustomDataRegressionAlgorithm/main';

export class CustomDataSecurityCacheGetDataRegressionAlgorithm extends QCAlgorithm {
  initialize() {
    this.setStartDate(2020, 1, 5);
    this.setEndDate(2020, 1, 10);
    this.addData(Bitcoin, "BTC", Resolution.Daily);
    const seeder = new FuncSecuritySeeder(this.getLastKnownPrices.bind(this));
    this.setSecurityInitializer((x: any) => seeder.seedSecurity(x));
  }

  onData(data: Slice) {
    const bitcoin = py.getItem(this.securities, "BTC").cache.getData(Bitcoin);
    if (bitcoin == null) {
      throw new RegressionTestException("Expected Bitcoin data in cache, but none was found");
    }
    if (bitcoin.value === 0) {
      throw new RegressionTestException("Expected Bitcoin value to be non-zero");
    }
    const bitcoinFromSlice = py.list(py.values(data.get(Bitcoin)))[0];
    if (!py.eq(bitcoinFromSlice, bitcoin)) {
      throw new RegressionTestException("Expected cached Bitcoin to match the one from Slice");
    }
  }
}
