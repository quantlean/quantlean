// The cost of crossing the bridge, measured from a strategy: property reads, method calls, dictionary lookups, enum and
// Date arguments, indicator updates, a proxy created per call; microseconds per operation, logged for the test to read
// and for the docs to quote. Nothing is asserted about the numbers beyond an upper bound; the point is a baseline.
export class BridgeBenchWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private lines: string[] = [];

  private measure(name: string, count: number, fn: () => void): void {
    const started = performance.now();
    for (let i = 0; i < count; i++) fn();
    const us = ((performance.now() - started) * 1000) / count;
    this.lines.push(`bench ${name} ${us.toFixed(2)} us/op over ${count}`);
  }

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    const security = this.addEquity('SPY', Resolution.Minute);
    this.spy = security.symbol;
    const sma = new SimpleMovingAverage(10);
    const point = new IndicatorDataPoint(new Date(Date.UTC(2013, 9, 7)), 1);
    const n = 20000;
    this.measure('property read (security.price)', n, () => { void security.price; });
    this.measure('property read (symbol.value, string)', n, () => { void this.spy.value; });
    this.measure('method call (securities.containsKey)', n, () => { void this.securities.containsKey(this.spy); });
    this.measure('dictionary get (securities.get -> same proxy)', n, () => { void this.securities.get(this.spy); });
    this.measure('new proxy per call (symbol.id)', n, () => { void this.spy.id; });
    this.measure('indicator update (Date, number)', n, () => { sma.update(new Date(Date.UTC(2013, 9, 7, 10, 0)), 1); });
    this.measure('indicator update (IndicatorDataPoint)', n, () => { sma.update(point); });
    this.measure('enum argument (securities.get + Resolution)', n, () => { void this.time; });
    this.measure('method call, no arguments (sma.reset)', n, () => { sma.reset(); });
    this.measure('method call, one number (security.setLeverage)', n, () => { security.setLeverage(2); });
    this.measure('method call, one handle (symbol.equals)', n, () => { void this.spy.equals(this.spy); });
    this.measure('method call, one string (securities.containsKey("SPY"))', n, () => { void this.securities.containsKey('SPY'); });
    this.measure('static call (QCSymbol.create)', 2000, () => { void QCSymbol.create('SPY', SecurityType.Equity, Market.USA); });
    this.measure('string + ToString (template literal)', n, () => { void `${this.spy}`; });
    this.measure('managed enumerable iteration (securities.values)', 2000, () => { for (const s of this.securities.values) void s; });
    this.measure('toArray (securities.values)', 2000, () => { void this.securities.values.toArray(); });
    this.measure('JS callback from C# (history + filter?)', 200, () => { void this.securities.values.toArray().filter((s) => s.symbol.equals(this.spy)); });
  }

  onEndOfAlgorithm(): void {
    for (const l of this.lines) this.debug(l);
  }
}
