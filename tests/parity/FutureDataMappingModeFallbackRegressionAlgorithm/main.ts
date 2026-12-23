// Port of Algorithm.Python/FutureDataMappingModeFallbackRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/FutureDataMappingModeFallbackRegressionAlgorithm.cs.
import * as py from '../_prelude/py';
// py2ts: manual — pandas in the Python version; written by hand over py.list(history), see docs/08-parity-corpus.md

export class FutureDataMappingModeFallbackRegressionAlgorithm extends QCAlgorithm {
  declare _checkedAfterInitialize: any;
  declare _future: any;

  initialize() {
    this.setStartDate(2024, 6, 3);
    this.setEndDate(2024, 6, 4);
    this.setAccountCurrency(Currencies.EUR);
    this._future = this.addFuture(Futures.Indices.EuroStoxx50, Resolution.Minute, undefined, undefined, undefined, undefined, DataMappingMode.OpenInterest);
    this._assertWarning("Warning: OpenInterest data mapping mode is not available for EUREX futures, using LastTradingDay instead.");
    // Open interest resolves to the mode already in use, so this is not a conflicting re-add
    this.addFuture(Futures.Indices.EuroStoxx50, Resolution.Minute, undefined, undefined, undefined, undefined, DataMappingMode.LastTradingDay);
    if (py.any(py.gen(this.debugMessages, (message: any) => py.contains(message, "already added")))) {
      throw Object.assign(new Error("Unexpected re-add warning for a future added again with the same data mapping mode"), { name: "AssertionError" });
    }
    this._checkedAfterInitialize = false;
  }

  onData(slice: Slice) {
    if ((this._checkedAfterInitialize || this._future.mapped == null)) {
      return;
    }
    this._checkedAfterInitialize = true;
    // Last trading day maps to the June contract, first day of the month would map to September
    if (py.month(this._future.mapped.id.date) !== 6) {
      throw Object.assign(new Error(`Unexpected mapped contract ${this._future.mapped}, expected the June contract`), { name: "AssertionError" });
    }
    // Python: pandas DataFrame .empty / ["close"]; C#: History(symbol, 10, Resolution.Minute).Select(x => x.Close)
    const history = py.list<any>(this.history(this._future.symbol, 10, Resolution.Minute)).map((x: any) => x.close);
    if (history.length === 0) {
      throw Object.assign(new Error("Expected history for the continuous future using the fallback data mapping mode"), { name: "AssertionError" });
    }
    // explicit open interest falls back to the same mode, the market warning was already sent by add_future
    const openInterestHistory = py.list<any>(this.history(this._future.symbol, 10, Resolution.Minute, undefined, undefined, DataMappingMode.OpenInterest)).map((x: any) => x.close);
    if (!py.eq(openInterestHistory, history)) {
      throw Object.assign(new Error("Expected the explicit open interest history to match the fallback data mapping mode history"), { name: "AssertionError" });
    }
    this._assertWarning("Warning: OpenInterest data mapping mode is not available for EUREX futures, using LastTradingDay instead.");
    this.addFuture(Futures.Indices.EuroStoxx50, Resolution.Minute, undefined, undefined, undefined, undefined, DataMappingMode.FirstDayMonth);
    this._assertWarning("Warning: /FESX already added, ignoring data mapping mode FirstDayMonth. Remove it first to change its settings.");
  }

  onEndOfAlgorithm() {
    if (!this._checkedAfterInitialize) {
      throw Object.assign(new Error("The continuous future was never mapped"), { name: "AssertionError" });
    }
    if (py.month(this._future.mapped.id.date) !== 6) {
      throw Object.assign(new Error(`Unexpected mapped contract ${this._future.mapped} after the ignored re-add, expected the June contract`), { name: "AssertionError" });
    }
  }

  _assertWarning(warning: any) {
    if (py.sum(py.gen(this.debugMessages, (message: any) => 1, (message: any) => (py.truthy(message.endsWith(warning))))) !== 1) {
      throw Object.assign(new Error(`Expected the warning '${warning}' to be sent once`), { name: "AssertionError" });
    }
  }
}
