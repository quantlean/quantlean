// A strategy that never returns from a step (an endless loop in onData) or runs normally, by the `mode` parameter: the
// host's watchdog (lib/engine/backtest.mjs) must end the job with a message, since LEAN's isolator does not run in wasm.
export class HangLive extends QCAlgorithm {
  private spy!: QCSymbol;
  private bars = 0;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 8);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.debug(`mode=${this.getParameter('mode', 'normal')}`);
  }

  onData(data: Slice): void {
    if (!data.bars.containsKey(this.spy)) return;
    this.bars++;
    if (this.getParameter('mode', 'normal') === 'loop' && this.bars === 3) {
      this.debug('entering the endless loop');
      for (;;) { /* a step that never returns */ }
    }
  }

  onEndOfAlgorithm(): void { this.debug(`end bars=${this.bars}`); }
}
