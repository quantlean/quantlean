// Every setup overload of QCAlgorithm called once in initialize: adding each security type in each form (ticker, symbol,
// addSecurity by type), contracts by symbol, every benchmark, cash, warm-up, naming, statistic, plot, record, consolidate and
// chart form, the account currency, the time zone, the risk-free rate model, the maximum orders; then one minute bar so
// that the plots and consolidators fire. Each call is recorded as ok or as a refusal (LEAN's words or a bridge failure).
export class SetupSweepWorkbench extends QCAlgorithm {
  private rows: string[] = [];
  private consolidated = 0;
  private trained = 0;
  private plotted = false;
  private spy!: QCSymbol;

  private attempt(label: string, fn: () => unknown): void {
    try { const v = fn(); this.rows.push(`ok ${label}${v === undefined || v === null ? '' : `=${String((v as { constructor?: { name: string } })?.constructor?.name ?? v).slice(0, 40)}`}`); } catch (e) {
      const message = String((e as Error).message).split('\n')[0];
      this.rows.push(`${/is not a function|No overload|cannot be converted|could not be converted|Unable to cast|undefined is not|Marshal|MemberResolver/i.test(message) ? 'bridge' : 'lean'} ${label}: ${message.slice(0, 120)}`);
    }
  }

  initialize(): void {
    this.attempt('setStartDate(y,m,d)', () => this.setStartDate(2013, 10, 7));
    this.attempt('setEndDate(date)', () => this.setEndDate(new Date(Date.UTC(2013, 9, 7))));
    this.attempt('setCash(int)', () => this.setCash(100000));
    this.attempt('setCash(double)', () => this.setCash(100000.5));
    this.attempt('setCash(currency)', () => this.setCash('EUR', 1000, 1.3));
    this.attempt('setAccountCurrency', () => this.setAccountCurrency('USD', 100000));
    this.attempt('setTimeZone(string)', () => this.setTimeZone('America/New_York'));
    this.attempt('setTimeZone(zone)', () => this.setTimeZone(TimeZones.NewYork));
    this.attempt('setName', () => this.setName('setup sweep'));
    this.attempt('setTags', () => this.setTags(['sweep', 'setup']));
    this.attempt('addTag', () => this.addTag('third'));
    this.attempt('setMaximumOrders', () => this.setMaximumOrders(1000));
    this.attempt('setAlgorithmMode', () => this.setAlgorithmMode(AlgorithmMode.Backtesting));
    this.attempt('setDeploymentTarget', () => this.setDeploymentTarget(DeploymentTarget.LocalPlatform));
    this.attempt('setRiskFreeInterestRateModel', () => this.setRiskFreeInterestRateModel(new ConstantRiskFreeRateInterestRateModel(0.02)));
    this.attempt('setBrokerageModel(name,account)', () => this.setBrokerageModel(BrokerageName.InteractiveBrokersBrokerage, AccountType.Margin));
    this.attempt('setBrokerageModel(model)', () => this.setBrokerageModel(new DefaultBrokerageModel()));
    // securities in every form
    this.attempt('addEquity(full)', () => { const e = this.addEquity('SPY', Resolution.Minute, Market.USA, true, 2, false, DataNormalizationMode.Adjusted); this.spy = e.symbol; return e; });
    this.attempt('addEquity(ticker)', () => this.addEquity('IBM'));
    this.attempt('addForex', () => this.addForex('EURUSD', Resolution.Minute, Market.Oanda, true, 10));
    this.attempt('addCfd', () => this.addCfd('XAUUSD', Resolution.Minute, Market.Oanda));
    this.attempt('addCrypto', () => this.addCrypto('BTCUSD', Resolution.Minute, Market.Coinbase));
    this.attempt('addCryptoFuture', () => this.addCryptoFuture('BTCUSDT', Resolution.Minute, Market.Binance));
    this.attempt('addIndex', () => this.addIndex('SPX', Resolution.Minute));
    let future: Future | null = null;
    this.attempt('addFuture', () => { future = this.addFuture(Futures.Indices.SP500EMini, Resolution.Minute, Market.CME, true, 1, false, DataMappingMode.OpenInterest, DataNormalizationMode.BackwardsRatio, 0); return future; });
    this.attempt('addOption(ticker)', () => this.addOption('GOOG', Resolution.Minute, Market.USA));
    this.attempt('addIndexOption(ticker)', () => this.addIndexOption('SPX', Resolution.Minute));
    this.attempt('addIndexOption(symbol,target)', () => this.addIndexOption(QCSymbol.create('SPX', SecurityType.Index, Market.USA), 'SPXW', Resolution.Minute));
    this.attempt('addSecurity(type,ticker)', () => this.addSecurity(SecurityType.Equity, 'BAC', Resolution.Minute));
    this.attempt('addSecurity(type,ticker,full)', () => this.addSecurity(SecurityType.Equity, 'AIG', Resolution.Minute, Market.USA, true, 1, false));
    this.attempt('addSecurity(symbol)', () => this.addSecurity(QCSymbol.create('MSFT', SecurityType.Equity, Market.USA), Resolution.Minute, true, 1, false));
    this.attempt('addOptionContract', () => this.addOptionContract(QCSymbol.createOption('GOOG', Market.USA, OptionStyle.American, OptionRight.Call, 500, new Date(Date.UTC(2015, 11, 24))), Resolution.Minute));
    this.attempt('addFutureContract', () => this.addFutureContract(QCSymbol.createFuture(Futures.Indices.SP500EMini, Market.CME, new Date(Date.UTC(2013, 11, 20))), Resolution.Minute));
    this.attempt('addIndexOptionContract', () => this.addIndexOptionContract(QCSymbol.createOption(QCSymbol.create('SPX', SecurityType.Index, Market.USA), Market.USA, OptionStyle.European, OptionRight.Put, 1800, new Date(Date.UTC(2013, 11, 20))), Resolution.Minute));
    this.attempt('addFutureOption', () => this.addFutureOption(future!.symbol, (u: OptionFilterUniverse) => u.strikes(-1, 1))); // the canonical future symbol
    this.attempt('removeSecurity', () => this.removeSecurity(QCSymbol.create('AIG', SecurityType.Equity, Market.USA)));
    // benchmarks
    this.attempt('setBenchmark(symbol)', () => this.setBenchmark(this.spy));
    this.attempt('setBenchmark(type,ticker)', () => this.setBenchmark(SecurityType.Equity, 'IBM'));
    this.attempt('setBenchmark(ticker)', () => this.setBenchmark('SPY'));
    this.attempt('setBenchmark(func)', () => this.setBenchmark((dt: Date) => 1 + dt.getUTCDate()));
    // warm-up in every form
    this.attempt('setWarmUp(count)', () => this.setWarmUp(20));
    this.attempt('setWarmUp(count,res)', () => this.setWarmUp(20, Resolution.Minute));
    this.attempt('setWarmUp(span)', () => this.setWarmUp(TimeSpan.fromHours(1)));
    this.attempt('setWarmUp(span,res)', () => this.setWarmUp(TimeSpan.fromHours(1), Resolution.Minute));
    this.attempt('setWarmup(alias)', () => this.setWarmup(5));
    // statistics, charts and consolidators
    this.attempt('setRuntimeStatistic(string)', () => this.setRuntimeStatistic('a', 'text'));
    this.attempt('setRuntimeStatistic(number)', () => this.setRuntimeStatistic('b', 1.5));
    this.attempt('setSummaryStatistic(string)', () => this.setSummaryStatistic('c', 'text'));
    this.attempt('setSummaryStatistic(number)', () => this.setSummaryStatistic('d', 2.5));
    this.attempt('addChart', () => this.addChart(new Chart('Custom')));
    this.attempt('addSeries', () => this.addSeries('Custom', 'line', SeriesType.Line, '$'));
    this.attempt('consolidate(res)', () => this.consolidate(this.spy, Resolution.Hour, (bar: TradeBar) => { this.consolidated++; }));
    this.attempt('consolidate(span)', () => this.consolidate(this.spy, TimeSpan.fromMinutes(15), (bar: TradeBar) => { this.consolidated++; }));
    this.attempt('consolidate(res,tickType)', () => this.consolidate(this.spy, Resolution.Hour, TickType.Quote, (bar: QuoteBar) => { this.consolidated++; }));
    this.attempt('consolidate(span,tickType)', () => this.consolidate(this.spy, TimeSpan.fromMinutes(30), TickType.Trade, (bar: TradeBar) => { this.consolidated++; }));
    this.attempt('consolidate(calendar)', () => this.consolidate(this.spy, (dt: Date) => new CalendarInfo(new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate())), TimeSpan.fromDays(1)), (bar: TradeBar) => { this.consolidated++; }));
    this.attempt('consolidate(calendar,tickType)', () => this.consolidate(this.spy, (dt: Date) => new CalendarInfo(new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate())), TimeSpan.fromDays(1)), TickType.Trade, (bar: TradeBar) => { this.consolidated++; }));
    this.attempt('consolidate(count)', () => this.consolidate(this.spy, 10, TickType.Trade, (bar: TradeBar) => { this.consolidated++; }));
    this.attempt('train(action)', () => this.train(() => { this.trained++; }));
    this.attempt('train(rules)', () => this.train(this.dateRules.everyDay(), this.timeRules.at(10, 0), () => { this.trained++; }));
    this.attempt('setAvailableDataTypes', () => this.setAvailableDataTypes(new Map([[SecurityType.Equity, [TickType.Trade, TickType.Quote]]]) as unknown as ManagedDictionary<SecurityType, ManagedList<TickType>>));
  }

  onData(data: Slice): void {
    if (this.plotted || !data.bars.containsKey(this.spy)) return;
    this.plotted = true;
    const bar = data.bars.get(this.spy);
    const sma = this.sma(this.spy, 2);
    this.attempt('plot(series,value)', () => this.plot('Custom', 'line', 1));
    this.attempt('plot(chart,series,value)', () => this.plot('Custom', 'line', 2.5));
    this.attempt('plot(chart,series,ohlc)', () => this.plot('Custom', 'candles', 1, 2, 0.5, 1.5));
    this.attempt('plot(series,ohlc)', () => this.plot('OHLC', 1, 2, 0.5, 1.5));
    this.attempt('plot(series,bar)', () => this.plot('Bars', bar));
    this.attempt('plot(chart,series,bar)', () => this.plot('Custom', 'spyBar', bar));
    this.attempt('plot(chart,indicator)', () => this.plot('Indicators', sma));
    this.attempt('plotIndicator', () => this.plotIndicator('Indicators2', sma));
    this.attempt('plotIndicator(wait)', () => this.plotIndicator('Indicators3', true, sma));
    this.attempt('record(int)', () => this.record('r1', 1));
    this.attempt('record(double)', () => this.record('r2', 1.5));
  }

  onEndOfAlgorithm(): void {
    for (const r of this.rows) this.debug(`row ${r}`);
    this.debug(`end rows=${this.rows.length} ok=${this.rows.filter((r) => r.startsWith('ok ')).length} lean=${this.rows.filter((r) => r.startsWith('lean ')).length} bridge=${this.rows.filter((r) => r.startsWith('bridge ')).length} securities=${this.securities.count} consolidated=${this.consolidated} trained=${this.trained} tags=${[...this.tags].sort().join(',')} name=${this.name}`);
  }
}
