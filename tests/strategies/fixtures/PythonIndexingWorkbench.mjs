// The indexing idioms of a Python port: `window[0]`, `data.bars[symbol]`, `data[symbol]`, `self.securities["SPY"]`,
// `self.portfolio[symbol]`, `self.securities[symbol].holdings`, an index past the window's size (LEAN grows the window,
// as in Python), a key the dictionary lacks (null, like get(key)). Plain JavaScript, as a port would be; the camelCase
// method form is read next to each indexer so the test can compare them.
export class PythonIndexingWorkbench extends QCAlgorithm {
  initialize() {
    this.set_start_date(2013, 10, 7);
    this.set_end_date(2013, 10, 7);
    this.spy = this.add_equity('SPY', Resolution.MINUTE).symbol;
    this.ibm = this.add_equity('IBM', Resolution.MINUTE).symbol;
    this.window = new RollingWindow(5);
    this.quotes = new RollingWindow(3);
    this.rows = [];
    this.done = false;
  }

  on_data(data) {
    if (!data.bars.contains_key(this.spy)) return;
    this.window.add(data.bars[this.spy]);
    if (data.quote_bars.contains_key(this.spy)) this.quotes.add(data.quote_bars[this.spy]);
    if (this.done || !this.window.is_ready || this.time.getUTCHours() < 10) return;
    this.done = true;
    this.set_holdings(this.spy, 0.5);
    const same = (label, a, b) => this.rows.push(`${label}=${a === b}:${a}`);
    same('window[0]', this.window[0].close, this.window.get(0).close);
    same('window[4]', this.window[4].close, this.window.get(4).close);
    same('bars[symbol]', data.bars[this.spy].close, data.bars.get(this.spy).close);
    same('bars[ticker]', data.bars['SPY'].close, data.bars.get(this.spy).close);
    same('slice[symbol]', data[this.spy].close, data.get(this.spy).close);
    same('quote_bars[symbol]', data.quote_bars[this.spy].bid.close, data.quoteBars.get(this.spy).bid.close);
    same('securities[ticker]', this.securities['SPY'].price, this.securities.get(this.spy).price);
    same('securities[symbol].holdings', this.securities[this.ibm].holdings.quantity, 0);
    same('portfolio[symbol]', this.portfolio[this.spy].quantity, this.portfolio.get(this.spy).quantity);
    same('quotes[0]', this.quotes[0].close, this.quotes.get(0).close);
    this.rows.push(`missing=${data.bars['ZZZ']} typo=${data.bars.foo} ibmInSlice=${data.bars[this.ibm] !== null}`);
    this.rows.push(`beyond=${this.window[7]} grown=${this.window.size} count=${this.window.count} ready=${this.window.is_ready}`);
    this.rows.push(`in=${this.spy in data.bars} containsKey=${data.bars.contains_key(this.spy)}`);
    this.rows.push(`closes ${[0, 1, 2, 3, 4].map((i) => `${this.window.get(i).endTime.toISOString().slice(11, 16)}:${this.window.get(i).close}`).join(' ')}`);
  }

  on_end_of_algorithm() {
    for (const r of this.rows) this.debug(`row ${r}`);
    this.debug(`end rows=${this.rows.length} invested=${this.portfolio.invested} spy=${this.portfolio[this.spy].quantity > 0}`);
  }
}
