// Port of Algorithm.Python/CustomConsolidatorRegressionAlgorithm.py: three ways to build a consolidator from user code.
//  1. a LEAN consolidator used as is (QuoteBarConsolidator over 5 days),
//  2. a subclass of a LEAN consolidator (DailyTimeQuoteBarConsolidator extends QuoteBarConsolidator) that overrides update/scan
//     and calls the protected members aggregateBar (a ref parameter: the bar comes back in the result tuple) and onDataConsolidated,
//  3. a consolidator written from scratch on JsConsolidator (the PythonConsolidator of LEAN), also registered on an indicator.

/** Emits one quote bar per day at a fixed close time, aggregating with QuoteBarConsolidator.aggregateBar */
class DailyTimeQuoteBarConsolidator extends QuoteBarConsolidator {
  private pending: QuoteBar | null = null;
  private readonly closeHour: number;
  private readonly closeMinute: number;

  constructor(closeHour: number, closeMinute: number) {
    super(TimeSpan.fromDays(1));
    this.closeHour = closeHour;
    this.closeMinute = closeMinute;
  }

  update(data: QuoteBar): void {
    if (this.pending == null) {
      this.pending = new QuoteBar(data.time, data.symbol, data.bid, data.lastBidSize, data.ask, data.lastAskSize);
    }
    [this.pending] = this.aggregateBar(this.pending, data);
  }

  scan(time: Date): void {
    if (this.pending == null) return;
    if (time.getUTCHours() === this.closeHour && time.getUTCMinutes() === this.closeMinute) {
      this.pending.endTime = time;
      this.onDataConsolidated(this.pending);
      this.pending = null;
    }
  }
}

/** A quote bar consolidator implemented entirely in TypeScript */
class CustomQuoteBarConsolidator extends JsConsolidator {
  readonly period: TimeSpan;

  constructor(period: TimeSpan) {
    super();
    this.period = period;
    this.inputType = QuoteBar;
    this.outputType = QuoteBar;
  }

  update(data: QuoteBar): void {
    if (this.workingData == null) {
      this.workingData = new QuoteBar(data.time, data.symbol, data.bid, data.lastBidSize, data.ask, data.lastAskSize, this.period);
    }
    (this.workingData as QuoteBar).update(data.value, data.bid.close, data.ask.close, 0, data.lastBidSize, data.lastAskSize);
  }

  scan(time: Date): void {
    if (this.workingData == null) return;
    if (time.getTime() - this.workingData.time.getTime() >= this.period.totalMilliseconds) {
      this.onDataConsolidated(this.workingData);
      this.workingData = null!; // the typings do not know reference types are nullable
    }
  }
}

export class CustomConsolidatorAlgorithm extends QCAlgorithm {
  private custom!: CustomQuoteBarConsolidator;
  private movingAverage!: SimpleMovingAverage;
  private readonly counts = new Map<string, number>();
  private firstHandlerSawWindow = false;

  initialize(): void {
    this.setStartDate(2013, 10, 4);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.addEquity('SPY', Resolution.Minute);

    const fiveDay = new QuoteBarConsolidator(TimeSpan.fromDays(5));
    fiveDay.dataConsolidated.add((sender, bar) => this.onQuoteBarConsolidated(sender, bar));
    this.subscriptionManager.addConsolidator('SPY', fiveDay);

    const timed = new DailyTimeQuoteBarConsolidator(15, 10);
    timed.dataConsolidated.add((sender, bar) => this.onQuoteBarConsolidated(sender, bar));
    this.subscriptionManager.addConsolidator('SPY', timed);

    this.custom = new CustomQuoteBarConsolidator(TimeSpan.fromDays(2));
    this.custom.dataConsolidated.add((sender, bar) => {
      // the rolling window of the consolidator already holds the new bar when the event fires
      if (this.custom.window.count > 0 && this.custom.current.endTime.getTime() === bar.endTime.getTime()) this.firstHandlerSawWindow = true;
      this.onQuoteBarConsolidated(sender, bar);
    });
    this.subscriptionManager.addConsolidator('SPY', this.custom);

    this.movingAverage = new SimpleMovingAverage(5);
    const hourly = new CustomQuoteBarConsolidator(TimeSpan.fromHours(1));
    hourly.dataConsolidated.add((sender, bar) => this.onQuoteBarConsolidated(sender, bar));
    this.registerIndicator('SPY', this.movingAverage, hourly);
  }

  onQuoteBarConsolidated(sender: any, bar: IBaseData): void {
    const info = `${sender.constructor.name}${sender.period}`;
    this.counts.set(info, (this.counts.get(info) ?? 0) + 1);
    this.debug(`Bar Type: ${info}`);
    this.debug(`Bar Range: ${bar.time.toISOString()} - ${bar.endTime.toISOString()}`);
    this.debug(`Bar value: ${(bar as QuoteBar).close}`);
  }

  onData(slice: Slice): void {
    if (this.custom.consolidated && slice.containsKey('SPY')) {
      const data = slice.get('SPY');
      if (this.movingAverage.isReady) {
        if (data.value > this.movingAverage.current.price) this.setHoldings('SPY', 0.5);
        else this.setHoldings('SPY', 0);
      }
    }
  }

  onEndOfAlgorithm(): void {
    const counts = [...this.counts].map(([k, v]) => `${k}=${v}`).sort().join('; ');
    this.log(`consolidated: ${counts}`);
    this.log(`sma ready ${this.movingAverage.isReady} samples ${this.movingAverage.samples} value ${this.movingAverage.current.value}`);
    this.log(`custom window ${this.custom.window.count} handlerSawWindow ${this.firstHandlerSawWindow} inputTypeIsQuoteBar ${this.custom.inputType === QuoteBar} previous ${this.custom.previous?.endTime.toISOString()} consolidated ${this.custom.consolidated?.endTime.toISOString()}`);
    this.log(`orders ${this.transactions.ordersCount}`);
  }
}
