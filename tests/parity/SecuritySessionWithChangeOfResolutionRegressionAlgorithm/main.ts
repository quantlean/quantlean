// Port of Algorithm.Python/SecuritySessionWithChangeOfResolutionRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/SecuritySessionWithChangeOfResolutionRegressionAlgorithm.cs.
import * as py from '../_prelude/py';
import { SecuritySessionRegressionAlgorithm } from '../SecuritySessionRegressionAlgorithm/main';

export class SecuritySessionWithChangeOfResolutionRegressionAlgorithm extends SecuritySessionRegressionAlgorithm {
  declare security: any;
  declare securityWasRemoved: any;

  onSecuritiesChanged(changes: SecurityChanges): void {
    if (py.truthy(changes.removedSecurities)) {
      this.security = this.addEquity("SPY", Resolution.Minute);
    }
  }

  onEndOfDay(symbol: QCSymbol): void {
    let session: any;
    if (py.eq(py.dateOf(this.utcTime), py.dateOf(py.datetime(2013, 10, 7)))) {
      session = this.security.session;
      // Check before removal
      if ((!py.eq(session.open, this.open) || !py.eq(session.high, this.high) || !py.eq(session.low, this.low) || !py.eq(session.close, this.close) || !py.eq(session.volume, this.volume))) {
        throw new RegressionTestException("Mismatch in current session bar (OHLCV)");
      }
      this.removeSecurity(symbol);
      this.securityWasRemoved = true;
    }
  }
}
