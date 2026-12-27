// A strategy in a plain ES module (.mjs), with an import of a Node built-in and a named export.
import { basename } from 'node:path';

export class EsModuleWorkbench extends QCAlgorithm {
  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Hour).symbol;
    this.bars = 0;
  }
  onData(data) { if (data.bars.containsKey(this.spy)) this.bars++; }
  onEndOfAlgorithm() { this.debug(`end bars=${this.bars} file=${basename(import.meta.url)}`); }
}
