// Every consolidator the manifest lists as a global, constructed with manifest-shaped arguments (a span, a count, a bar
// size, a calendar function written in JS, a pair for the sequential one, the exchange hours for the session one) and
// attached to the SPY minute subscription, counting what each emits over two days; LEAN refuses the ones whose input type
// the subscription does not carry (ticks, open interest, dynamic data), in its words. The three volatility models are
// assigned to securities or driven by hand, including the indicator model with a three-argument update function.
export class ConsolidatorSweepWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private ibm!: QCSymbol;
  private attached: { name: string; consolidator: IDataConsolidator; emitted: number }[] = [];
  private refused: string[] = [];
  private failed: string[] = [];
  private calendarCalls = 0;
  private indicatorModel!: IndicatorVolatilityModel;
  private indicatorUpdates = 0;
  private baseModel = new BaseVolatilityModel();

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 8);
    // raw prices on request: the live feed is always raw, so a brick-sized consolidator only compares when the backtest is too
    const normalization = this.getParameter('normalization', 'adjusted') === 'raw' ? DataNormalizationMode.Raw : DataNormalizationMode.Adjusted;
    const spy = this.addEquity('SPY', Resolution.Minute, Market.USA, true, 1, false, normalization);
    const ibm = this.addEquity('IBM', Resolution.Minute, Market.USA, true, 1, false, normalization);
    this.spy = spy.symbol;
    this.ibm = ibm.symbol;
    const weekly = (dt: Date): CalendarInfo => { this.calendarCalls++; const start = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate() - ((dt.getUTCDay() + 6) % 7))); return new CalendarInfo(start, TimeSpan.fromDays(7)); };
    const candidates: [string, () => IDataConsolidator][] = [
      ['BaseDataConsolidator', () => new BaseDataConsolidator(TimeSpan.fromMinutes(15))],
      ['BaseDataConsolidator(count)', () => new BaseDataConsolidator(30)],
      ['ClassicRangeConsolidator', () => new ClassicRangeConsolidator(50)],
      ['ClassicRenkoConsolidator', () => new ClassicRenkoConsolidator(0.5)],
      ['ClassicRenkoConsolidator(type)', () => new ClassicRenkoConsolidator(0.5, RenkoType.Wicked)],
      ['DollarVolumeRenkoConsolidator', () => new DollarVolumeRenkoConsolidator(50_000_000)],
      ['DynamicDataConsolidator', () => new DynamicDataConsolidator(TimeSpan.fromMinutes(15))],
      ['MarketHourAwareConsolidator', () => new MarketHourAwareConsolidator(false, Resolution.Hour, TradeBar, TickType.Trade, false)],
      ['MarketHourAwareConsolidator(span)', () => new MarketHourAwareConsolidator(true, TimeSpan.fromMinutes(90), TradeBar, TickType.Trade, false)],
      ['OpenInterestConsolidator', () => new OpenInterestConsolidator(TimeSpan.fromMinutes(15))],
      ['QuoteBarConsolidator', () => new QuoteBarConsolidator(TimeSpan.fromMinutes(15))],
      ['QuoteBarConsolidator(count)', () => new QuoteBarConsolidator(30)],
      ['RangeConsolidator', () => new RangeConsolidator(50)],
      ['RenkoConsolidator', () => new RenkoConsolidator(0.5)],
      ['SequentialConsolidator', () => new SequentialConsolidator(new TradeBarConsolidator(TimeSpan.fromMinutes(5)), new TradeBarConsolidator(3))],
      // SessionConsolidator is the engine's own (Security.Session drives it with ValidateAndScan); attached like a user
      // consolidator its working bar starts at DateTime.MaxValue and the first Scan overflows NodaTime's Instant, natively too
      ['TickConsolidator', () => new TickConsolidator(TimeSpan.fromMinutes(15))],
      ['TickQuoteBarConsolidator', () => new TickQuoteBarConsolidator(TimeSpan.fromMinutes(15))],
      ['TradeBarConsolidator', () => new TradeBarConsolidator(TimeSpan.fromMinutes(15))],
      ['TradeBarConsolidator(count)', () => new TradeBarConsolidator(30)],
      ['TradeBarConsolidator(count,span)', () => new TradeBarConsolidator(10, TimeSpan.fromMinutes(1))],
      ['TradeBarConsolidator(calendar)', () => new TradeBarConsolidator(weekly)],
      ['VolumeRenkoConsolidator', () => new VolumeRenkoConsolidator(500_000)],
      ['WickedRenkoConsolidator', () => new WickedRenkoConsolidator(0.5)],
    ];
    const only = new RegExp(this.getParameter('only', '.'));
    for (const [name, make] of candidates) {
      if (!only.test(name)) continue;
      let consolidator: IDataConsolidator;
      try { consolidator = make(); } catch (e) { this.failed.push(`${name}: ${String((e as Error).message).split('\n')[0].slice(0, 120)}`); continue; }
      const entry = { name, consolidator, emitted: 0 };
      consolidator.dataConsolidated.add((sender: object, consolidated: IBaseData) => { entry.emitted++; });
      try {
        this.subscriptionManager.addConsolidator(this.spy, consolidator);
        this.attached.push(entry);
      } catch (e) {
        this.refused.push(`${name}: ${String((e as Error).message).split('\n')[0].slice(0, 110)}`);
      }
    }
    // volatility models: one assigned to each security, one driven by hand with a JS update function, and the base model
    if (this.getParameter('volatility', 'yes') === 'yes') {
      spy.volatilityModel = new StandardDeviationOfReturnsVolatilityModel(30, Resolution.Minute, TimeSpan.fromMinutes(1));
      ibm.volatilityModel = new RelativeStandardDeviationVolatilityModel(TimeSpan.fromMinutes(60), 30);
    }
    this.indicatorModel = new IndicatorVolatilityModel(new StandardDeviation('sd', 30), (security: Security, data: BaseData, indicator: IIndicator) => { this.indicatorUpdates++; (indicator as StandardDeviation).update(data.endTime, data.value); });
  }

  onData(data: Slice): void {
    const bar = data.bars.get(this.spy);
    if (bar) { this.indicatorModel.update(this.securities.get(this.spy), bar); this.baseModel.update(this.securities.get(this.spy), bar); }
  }

  onEndOfAlgorithm(): void {
    for (const a of this.attached) this.debug(`row ${a.name}: emitted=${a.emitted} consolidated=${a.consolidator.consolidated?.constructor.name ?? 'none'} working=${a.consolidator.workingData?.constructor.name ?? 'none'} input=${a.consolidator.inputType?.name} output=${a.consolidator.outputType?.name}`);
    for (const r of this.refused) this.debug(`refused ${r}`);
    for (const f of this.failed) this.debug(`failed ${f}`);
    const spyVol = this.securities.get(this.spy).volatilityModel, ibmVol = this.securities.get(this.ibm).volatilityModel;
    this.debug(`volatility spy=${spyVol.constructor.name}:${spyVol.volatility > 0} ibm=${ibmVol.constructor.name}:${ibmVol.volatility > 0} indicator=${this.indicatorModel.volatility > 0}:${this.indicatorUpdates} base=${this.baseModel.volatility} requirements=${[...this.indicatorModel.getHistoryRequirements(this.securities.get(this.spy), this.utcTime)].length}`);
    this.debug(`end attached=${this.attached.length} emitting=${this.attached.filter((a) => a.emitted > 0).length} refused=${this.refused.length} failed=${this.failed.length} calendarCalls=${this.calendarCalls}`);
  }
}
