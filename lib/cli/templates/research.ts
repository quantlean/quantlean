// Research script: run it with `qc-lean research "PROJECT_NAME" --script`.
// The LEAN API is global; `qb` is a QuantBook when the runtime provides one, otherwise a QCAlgorithm you can call history() on.
const spy = QCSymbol.create('SPY', SecurityType.Equity, Market.USA);
console.log(`Research script for PROJECT_NAME: symbol ${spy}`);
