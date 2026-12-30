// A strategy that asks the brokerage for history in initialize(): with the brokerage of this fixture the engine thread parks in
// brokerage.getHistory until the history timeout. The test sends SIGINT to `quantlean live deploy` meanwhile (round 105).
export class StuckLive extends QCAlgorithm {
  initialize(): void {
    this.setCash(100000);
    const spy = this.addEquity('SPY', Resolution.Minute).symbol;
    try {
      // History() is lazy: the providers are asked when the bars are read, so the result is enumerated here
      let bars = 0;
      for (const _ of this.history(spy, 10, Resolution.Minute)) bars++;
      this.debug(`history answered: ${bars} bars`);
    } catch (e) {
      this.debug(`history failed: ${String(e).slice(0, 120)}`);
    }
  }

  onData(): void {}

  onEndOfAlgorithm(): void { this.debug('end'); }
}
