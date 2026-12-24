// Three ways to aggregate minute bars: the consolidate() helper, a LEAN consolidator object registered with the subscription
// manager (and used to feed an indicator), and a consolidator written from scratch in TypeScript (JsConsolidator).

/** Emits a bar every time the accumulated volume crosses a threshold ("volume bars") */
class VolumeBarConsolidator extends JsConsolidator {
  private readonly threshold: number;

  constructor(threshold: number) {
    super();
    this.threshold = threshold;
    this.inputType = TradeBar;
    this.outputType = TradeBar;
  }

  update(data: TradeBar): void {
    if (this.workingData == null) {
      this.workingData = new TradeBar(data.time, data.symbol, data.open, data.high, data.low, data.close, 0);
    }
    const bar = this.workingData as TradeBar;
    bar.update(data.close, 0, 0, data.volume, 0, 0);
    bar.endTime = data.endTime;
    if (bar.volume >= this.threshold) {
      this.onDataConsolidated(bar);
      this.workingData = null!;
    }
  }

  scan(_time: Date): void {}
}

export class Consolidators extends QCAlgorithm {
  private spy!: QCSymbol;
  private hourlySma!: SimpleMovingAverage;
  private counts = { fifteen: 0, hourly: 0, volume: 0 };

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;

    // 1. the helper: a 15 minute trade bar handler
    this.consolidate(this.spy, TimeSpan.fromMinutes(15), (bar: TradeBar) => {
      this.counts.fifteen++;
      if (this.counts.fifteen % 8 === 0) this.debug(`15m bar ${bar.endTime.toISOString()} close=${bar.close}`);
    });

    // 2. a LEAN consolidator object: hourly bars feeding an SMA (registerIndicator ties them together)
    const hourly = new TradeBarConsolidator(TimeSpan.fromHours(1));
    hourly.dataConsolidated.add((_sender: any, bar: TradeBar) => { this.counts.hourly++; });
    this.subscriptionManager.addConsolidator(this.spy, hourly);
    this.hourlySma = new SimpleMovingAverage('SPY hourly SMA(4)', 4);
    this.registerIndicator(this.spy, this.hourlySma, hourly);

    // 3. a consolidator written in TypeScript
    const volumeBars = new VolumeBarConsolidator(1_000_000);
    volumeBars.dataConsolidated.add((_sender: any, bar: TradeBar) => {
      this.counts.volume++;
      if (this.counts.volume === 1) this.debug(`first volume bar ${bar.time.toISOString()}..${bar.endTime.toISOString()} volume=${bar.volume}`);
    });
    this.subscriptionManager.addConsolidator(this.spy, volumeBars);
  }

  onData(data: Slice): void {
    if (!this.hourlySma.isReady) return;
    const price = data.bars.get(this.spy)?.close;
    if (price === undefined) return;
    if (!this.portfolio.invested && price > this.hourlySma.current.value) this.setHoldings(this.spy, 1);
    else if (this.portfolio.invested && price < this.hourlySma.current.value) this.liquidate(this.spy);
  }

  onEndOfAlgorithm(): void {
    this.debug(`consolidated bars: 15m=${this.counts.fifteen} hourly=${this.counts.hourly} volume=${this.counts.volume}`);
  }
}
