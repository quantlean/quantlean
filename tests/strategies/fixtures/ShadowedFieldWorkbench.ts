// A class field named like a QCAlgorithm member hides it: `private sma!: SimpleMovingAverage` is an own property (undefined)
// before initialize runs, so `this.sma(symbol, 10)` would fail with "this.sma is not a function", and `private time!: Date`
// reads undefined where the engine's clock was. The loader says so at load, in the job's log (one line per field). A field whose value is a
// function is the member's implementation, not a hole (the arrow-function hooks of HookStylesWorkbench), and gets no warning.
export class ShadowedFieldWorkbench extends QCAlgorithm {
  // tsc refuses the field over the sma() method (the field over the time property it accepts: the same type, as a property);
  // the loader does not type-check, and a project that skips tsc gets the log line instead
  // @ts-expect-error a field named like the sma() helper
  private sma!: SimpleMovingAverage;
  private time!: Date;
  private onEndOfDay = (symbol: QCSymbol): void => { this.debug(`eod from the arrow-function field ${symbol.value}`); }; // a hook as a field: no warning (the parameter count picks OnEndOfDay(symbol), as in Python)

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    const spy = this.addEquity('SPY', Resolution.Hour).symbol;
    this.sma = new SimpleMovingAverage('sma', 3);
    this.registerIndicator(spy, this.sma, Resolution.Hour);
    this.debug(`time is ${this.time === undefined ? 'the field (undefined)' : 'the engine value'}; utcTime ${this.utcTime.toISOString().slice(0, 10)}`);
  }

  onEndOfAlgorithm(): void {
    this.debug(`end ready=${this.sma.isReady}`);
  }
}
