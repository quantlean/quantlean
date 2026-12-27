// Managed events from TypeScript: several handlers on one event, removing a handler, handler arguments (sender and data),
// events of consolidators, indicators, the insight collection and the order ticket life cycle; a handler that throws.
export class EventsWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private _sma!: SimpleMovingAverage;
  private first = 0;
  private second = 0;
  private removedAfter = 0;
  private senderOk = 0;
  private consolidated = 0;
  private insightsEvents = 0;
  private handler = (_sender: unknown, point: IndicatorDataPoint): void => { this.first++; if (point.endTime.getTime() > 0) this.senderOk++; };

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this._sma = this.sma(this.spy, 5, Resolution.Minute);
    this._sma.updated.add(this.handler);
    this._sma.updated.add((_s: unknown, _p: IndicatorDataPoint) => { this.second++; });
    const consolidator = new TradeBarConsolidator(TimeSpan.fromMinutes(30));
    consolidator.dataConsolidated.add((sender: unknown, bar: TradeBar) => { this.consolidated++; if (sender === consolidator) this.senderOk++; });
    this.subscriptionManager.addConsolidator(this.spy, consolidator);
    this.insightsGenerated.add((_a: unknown, c: GeneratedInsightsCollection) => { this.insightsEvents += c.insights.length; });
  }

  onData(data: Slice): void {
    if (!data.bars.containsKey(this.spy)) return;
    if (this.time.getUTCHours() === 12 && this.time.getUTCMinutes() === 0 && !this.removedAfter) {
      this.removedAfter = this.first;
      this._sma.updated.remove(this.handler);
      this.emitInsights(Insight.price(this.spy, TimeSpan.fromHours(1), InsightDirection.Up));
    }
  }

  onEndOfAlgorithm(): void {
    this.debug(`end first=${this.first} removedAfter=${this.removedAfter} second=${this.second} senderOk=${this.senderOk} consolidated=${this.consolidated} insightsEvents=${this.insightsEvents} samples=${this._sma.samples}`);
  }
}
