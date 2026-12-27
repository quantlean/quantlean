// A strategy in CommonJS (`module.exports`), the third entry form next to TypeScript and ES modules.
const util = require('node:util');

class CommonJsWorkbench extends QCAlgorithm {
  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Hour).symbol;
    this.bars = 0;
  }
  onData(data) { if (data.bars.containsKey(this.spy)) this.bars++; }
  onEndOfAlgorithm() { this.debug(`end bars=${this.bars} inspect=${util.inspect(this.spy)} module=${typeof module}`); }
}

module.exports = CommonJsWorkbench;
