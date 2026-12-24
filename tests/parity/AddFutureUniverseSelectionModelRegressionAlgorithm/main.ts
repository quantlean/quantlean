// Port of Algorithm.Python/AddFutureUniverseSelectionModelRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/AddFutureUniverseSelectionModelRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class AddFutureUniverseSelectionModelRegressionAlgorithm extends QCAlgorithm {
  initialize() {
    this.setStartDate(2013, 10, 8);
    this.setEndDate(2013, 10, 10);
    this.setUniverseSelection(new FutureUniverseSelectionModel(py.timedelta({ days: 1 }), (time: any) => [QCSymbol.create(Futures.Indices.SP500EMini, SecurityType.Future, Market.CME)]));
  }

  onSecuritiesChanged(changes: SecurityChanges) {
    if (py.len(changes.addedSecurities) > 0) {
      for (const security of py.iter(changes.addedSecurities)) {
        if (security.symbol.securityType !== SecurityType.Future) {
          throw new RegressionTestException(`Expected future security, but found '${security.symbol.securityType}'`);
        }
        if (!py.eq(security.symbol.id.symbol, "ES")) {
          throw new RegressionTestException(`Expected future symbol 'ES', but found '${security.symbol.id.symbol}'`);
        }
      }
    }
  }

  onEndOfAlgorithm() {
    if (py.len(this.activeSecurities) === 0) {
      throw new RegressionTestException("No active securities found. Expected at least one active security");
    }
  }
}
