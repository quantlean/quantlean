// A strategy with a scheduled universe (round 108): LEAN delivers a ScheduledUniverse through its custom data exchange, which
// the live step pumps after the loop has run (LiveRuntime.Step item 4), so the universe's tick is consumed by the next step.
// The selection returns the same symbol every day: from the second day on it changes nothing. Used by the test of the
// synchronizer's time pulse: a second step at the same manual time, right after the tick was pumped, must not spin forever.
export class PulseLive extends QCAlgorithm {
  private spy!: QCSymbol;
  private bars = 0;
  private selections = 0;

  initialize(): void {
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute, Market.USA, true, 0, false, DataNormalizationMode.Raw).symbol;
    this.addUniverse(new ScheduledUniverse(this.dateRules.everyDay(), this.timeRules.at(10, 0), (dt: Date) => {
      this.selections++;
      this.debug(`Selection ${this.selections} ${dt.toISOString()}`);
      return [this.spy];
    }));
  }

  onData(data: Slice): void {
    if (data.bars.containsKey(this.spy)) this.bars++;
  }

  onEndOfAlgorithm(): void {
    this.debug(`End bars=${this.bars} selections=${this.selections}`);
  }
}
