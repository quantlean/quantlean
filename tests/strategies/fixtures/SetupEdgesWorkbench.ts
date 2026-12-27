// Set-ups at the edges, one per run (`edge` parameter): a ticker without data, an end date before the start, an unknown
// market, an account currency other than USD with cash in two currencies, a warm-up longer than the data, a start date in
// the future, an end date past the data, a benchmark by ticker, the same ticker added with another normalization mode,
// resolutions the sample data does not have. Logs what happened; the test reads the outcome of each.
export class SetupEdgesWorkbench extends QCAlgorithm {
  private edge = '';
  private slices = 0;
  private firstTime = '';
  private lastTime = '';
  private notes: string[] = [];
  private attempt(fn: () => unknown): string { try { return `ok:${fn()}`; } catch (e) { return `error:${String((e as Error).message).split('\n')[0].slice(0, 160)}`; } }

  initialize(): void {
    this.edge = this.getParameter('edge', 'none');
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 8);
    this.setCash(100000);
    switch (this.edge) {
      case 'noData':
        this.addEquity('ZZZZ', Resolution.Minute);
        this.addEquity('SPY', Resolution.Minute);
        break;
      case 'endBeforeStart':
        this.notes.push(`setEndDate=${this.attempt(() => { this.setEndDate(2013, 10, 1); return 'accepted'; })}`);
        this.addEquity('SPY', Resolution.Minute);
        break;
      case 'unknownMarket':
        this.notes.push(`addEquity=${this.attempt(() => this.addEquity('SPY', Resolution.Minute, 'nyse').symbol.id.market)}`);
        break;
      case 'accountCurrency':
        this.setAccountCurrency('EUR');
        this.setCash('EUR', 50000);
        this.setCash('USD', 10000);
        this.addEquity('SPY', Resolution.Minute);
        this.notes.push(`currency=${this.accountCurrency} cashBook=${[...this.portfolio.cashBook.keys].sort().join(',')} total=${this.portfolio.cashBook.totalValueInAccountCurrency}`);
        break;
      case 'longWarmUp':
        this.addEquity('SPY', Resolution.Hour);
        this.setWarmUp(TimeSpan.fromDays(400), Resolution.Daily);
        break;
      case 'futureStart':
        this.addEquity('SPY', Resolution.Minute);
        this.notes.push(`setStartDate=${this.attempt(() => { this.setStartDate(2999, 1, 1); return this.startDate.toISOString().slice(0, 10); })}`);
        break;
      case 'endPastData':
        this.setEndDate(2013, 10, 31); // the sample SPY minute data ends on the 11th
        this.addEquity('SPY', Resolution.Minute);
        break;
      case 'benchmarkTicker':
        this.addEquity('SPY', Resolution.Minute);
        this.setBenchmark('IBM');
        this.notes.push(`benchmark=${this.benchmark.constructor.name} securities=${[...this.securities.keys].map((k) => k.value).sort().join(',')}`);
        break;
      case 'normalizationClash':
        this.addEquity('SPY', Resolution.Minute, Market.USA, true, 1, false, DataNormalizationMode.Raw);
        this.notes.push(`again=${this.attempt(() => DataNormalizationMode[this.addEquity('SPY', Resolution.Minute, Market.USA, true, 1, false, DataNormalizationMode.Adjusted).dataNormalizationMode])}`);
        break;
      case 'badResolution':
        // accepted by LEAN; the sample data has no forex ticks and no daily crypto bars, so the run sees no data for them
        this.notes.push(`forexTick=${this.attempt(() => Resolution[this.addForex('EURUSD', Resolution.Tick, Market.Oanda).resolution])}`);
        this.notes.push(`cryptoDaily=${this.attempt(() => Resolution[this.addCrypto('BTCUSD', Resolution.Daily, Market.Coinbase).resolution])}`);
        this.notes.push(`equitySecond=${this.attempt(() => Resolution[this.addEquity('SPY', Resolution.Second).resolution])}`);
        break;
      default:
        this.addEquity('SPY', Resolution.Minute);
    }
  }

  onData(data: Slice): void {
    this.slices++;
    if (!this.firstTime) this.firstTime = this.time.toISOString();
    this.lastTime = this.time.toISOString();
    if (this.edge === 'accountCurrency' && !this.portfolio.invested && data.bars.count > 0) {
      this.setHoldings('SPY', 0.5);
      this.notes.push(`afterOrder cash=${[...this.portfolio.cashBook.values].map((c) => `${c.symbol}:${Math.round(c.amount)}@${c.conversionRate}`).sort().join(' ')} holdings=${this.portfolio.totalHoldingsValue.toFixed(0)}`);
    }
  }

  onEndOfAlgorithm(): void {
    for (const n of this.notes) this.debug(`note ${n}`);
    this.debug(`end edge=${this.edge} slices=${this.slices} first=${this.firstTime} last=${this.lastTime} warmedUp=${!this.isWarmingUp} securities=${[...this.securities.keys].map((k) => k.value).sort().join(',')}`);
  }
}
