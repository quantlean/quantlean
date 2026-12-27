// Subscriptions: adding the same ticker twice (and at another resolution), extended market hours and fill-forward switched
// off, a leverage argument, removing a security and adding it back, the subscription manager's view, the data normalization
// argument. SPY and IBM, 2013-10-07 .. 2013-10-08.
export class SubscriptionsWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private ibm!: QCSymbol;
  private bac!: QCSymbol;
  private spyBars = 0;
  private ibmBars = 0;
  private bacBars = 0;
  private preMarket = 0;
  private removedAt = '';
  private readdedAt = '';
  private barsAfterRemoval = 0;
  private checks: string[] = [];

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 8);
    this.setCash(100000);
    const first = this.addEquity('SPY', Resolution.Minute);
    const again = this.addEquity('SPY', Resolution.Minute);
    this.spy = first.symbol;
    this.checks.push(`sameSecurity=${first === again}`);
    const hourly = this.addEquity('SPY', Resolution.Hour); // a second subscription of the same security
    this.checks.push(`resolutionChange=${Resolution[hourly.resolution]} subscriptions=${this.subscriptionManager.subscriptions.toArray().filter((s) => s.symbol.equals(this.spy)).map((s) => Resolution[s.resolution]).sort().join(',')}`);
    // extended hours and no fill-forward, with a leverage argument
    this.ibm = this.addEquity('IBM', Resolution.Minute, Market.USA, false, 3, true).symbol;
    const ibm = this.securities.get(this.ibm);
    this.checks.push(`ibm leverage=${ibm.leverage} fillForward=${this.subscriptionManager.subscriptions.toArray().filter((s) => s.symbol.equals(this.ibm)).map((s) => s.fillDataForward).join(',')} extended=${this.subscriptionManager.subscriptions.toArray().filter((s) => s.symbol.equals(this.ibm)).map((s) => s.extendedMarketHours).join(',')}`);
    this.bac = this.addEquity('BAC', Resolution.Minute, Market.USA, true, 1, false, DataNormalizationMode.TotalReturn).symbol;
    this.checks.push(`bac normalization=${DataNormalizationMode[this.securities.get(this.bac).dataNormalizationMode]}`);
    this.checks.push(`count=${this.securities.count} total=${this.subscriptionManager.count}`);
  }

  onData(data: Slice): void {
    if (data.bars.containsKey(this.spy)) this.spyBars++;
    if (data.bars.containsKey(this.ibm)) {
      this.ibmBars++;
      const minute = this.time.getUTCHours() * 60 + this.time.getUTCMinutes();
      if (minute < 9 * 60 + 31) this.preMarket++;
    }
    if (data.bars.containsKey(this.bac)) { this.bacBars++; if (this.removedAt && !this.readdedAt) this.barsAfterRemoval++; }
    const minute = this.time.getUTCHours() * 60 + this.time.getUTCMinutes();
    if (!this.removedAt && this.time.getUTCDate() === 7 && minute === 12 * 60) {
      const removed = this.removeSecurity(this.bac);
      this.removedAt = `${this.time.toISOString()} removed=${removed} stillListed=${this.securities.containsKey(this.bac)} active=${[...this.activeSecurities.keys].map((k) => k.value).sort().join(',')}`;
    }
    if (this.removedAt && !this.readdedAt && this.time.getUTCDate() === 8 && minute === 10 * 60) {
      const back = this.addEquity('BAC', Resolution.Minute);
      this.readdedAt = `${this.time.toISOString()} same=${back.symbol.equals(this.bac)} active=${[...this.activeSecurities.keys].map((k) => k.value).sort().join(',')}`;
    }
  }

  onEndOfAlgorithm(): void {
    for (const c of this.checks) this.debug(`check ${c}`);
    this.debug(`end spyBars=${this.spyBars} ibmBars=${this.ibmBars} preMarket=${this.preMarket} bacBars=${this.bacBars} barsAfterRemoval=${this.barsAfterRemoval} removedAt=${this.removedAt} readdedAt=${this.readdedAt}`);
  }
}
