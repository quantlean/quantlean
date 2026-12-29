// Universe settings the way a user tunes them: a coarse universe whose members get raw prices, extended hours, no fill forward,
// a leverage of three and a minimum stay of two days; a selection schedule limited to the start of the week; a security
// initializer added to the brokerage one that sets a fee model and a slippage model on everything the universe adds; the
// settings read back from the universe and from each member's subscriptions. Coarse files 2014-03-24..2014-04-07.
export class UniverseSettingsWorkbench extends QCAlgorithm {
  private readonly wanted = ['AAPL', 'IBM', 'BAC', 'SPY'];
  private selections: string[] = [];
  private changes: string[] = [];
  private initialized: string[] = [];
  private lines: string[] = [];
  private failures: string[] = [];
  private inspected = new Set<string>();

  private attempt(label: string, fn: () => unknown): void {
    try { this.lines.push(`${label}=${fn()}`); } catch (e) { this.failures.push(`${label}: ${String((e as Error).message).split('\n')[0].slice(0, 160)}`); }
  }

  initialize(): void {
    this.setStartDate(2014, 3, 25);
    this.setEndDate(2014, 4, 4);
    this.setCash(100_000);
    const u = this.universeSettings;
    u.resolution = Resolution.Daily;
    u.extendedMarketHours = true;
    u.dataNormalizationMode = DataNormalizationMode.Raw;
    u.fillForward = false;
    u.leverage = 3;
    u.minimumTimeInUniverse = TimeSpan.fromDays(2);
    u.asynchronous = false;
    u.schedule.on(this.dateRules.weekStart());
    this.attempt('settings', () => `res=${Resolution[u.resolution]} ext=${u.extendedMarketHours} norm=${DataNormalizationMode[u.dataNormalizationMode]} ff=${u.fillForward} lev=${u.leverage} min=${u.minimumTimeInUniverse.totalDays} async=${u.asynchronous} mapping=${DataMappingMode[u.dataMappingMode]} depth=${u.contractDepthOffset} types=${u.subscriptionDataTypes?.count ?? 'null'} scheduled=${u.schedule.initialized}`);
    this.attempt('scheduleDates', () => [...u.schedule.get(new Date(Date.UTC(2014, 2, 25)), new Date(Date.UTC(2014, 3, 4)))].map((d) => d.toISOString().slice(0, 10)).join(','));
    // an initializer on top of the brokerage one: it sees every security the universe adds
    this.addSecurityInitializer((security: Security) => {
      security.setFeeModel(new ConstantFeeModel(1.25));
      security.setSlippageModel(new ConstantSlippageModel(0.001));
      this.initialized.push(`${security.symbol.value}:${security.leverage}:${security.price > 0}`);
    });
    this.addUniverse((coarse: Iterable<CoarseFundamental>) => {
      const all = [...coarse];
      const rows = all.filter((c) => this.wanted.includes(c.symbol.value) && c.price > 0).sort((a, b) => a.symbol.value.localeCompare(b.symbol.value));
      // drop one name from the second week on so the minimum stay has something to hold
      const picked = this.time.getTime() >= Date.UTC(2014, 2, 30) ? rows.filter((c) => c.symbol.value !== 'BAC') : rows;
      this.selections.push(`${this.time.toISOString().slice(0, 10)}:${picked.map((c) => c.symbol.value).join('+')}/${all.length}`);
      return picked.map((c) => c.symbol);
    });
  }

  onSecuritiesChanged(changes: SecurityChanges): void {
    const added = [...changes.addedSecurities].map((s) => s.symbol.value).sort();
    const removed = [...changes.removedSecurities].map((s) => s.symbol.value).sort();
    this.changes.push(`${this.time.toISOString().slice(0, 10)}:+${added.join('+')}-${removed.join('-')}`);
    for (const s of changes.addedSecurities) {
      if (this.inspected.has(s.symbol.value)) continue;
      this.inspected.add(s.symbol.value);
      this.attempt(`member${s.symbol.value}`, () => {
        const configs = [...this.subscriptionManager.subscriptionDataConfigService.getSubscriptionDataConfigs(s.symbol)];
        const c = configs[0];
        return `configs=${configs.length} res=${Resolution[c.resolution]} ext=${c.extendedMarketHours} norm=${DataNormalizationMode[c.dataNormalizationMode]} ff=${c.fillDataForward} mapping=${DataMappingMode[c.dataMappingMode]} depth=${c.contractDepthOffset} lev=${s.leverage} fee=${s.feeModel.constructor.name}/${s.feeModel.getOrderFee(new OrderFeeParameters(s, new MarketOrder(s.symbol, 1, this.utcTime))).value.amount} slip=${s.slippageModel.constructor.name} ext2=${s.isExtendedMarketHours} tradable=${s.isTradable}`;
      });
    }
  }

  onEndOfAlgorithm(): void {
    const universes = [...this.universeManager.values];
    const universe = universes[0];
    this.attempt('universe', () => `count=${universes.length} symbol=${universe.symbol.value.replace(/-[0-9A-F-]{36}$/i, "-<id>")} res=${Resolution[universe.universeSettings.resolution]} lev=${universe.universeSettings.leverage} members=${[...universe.members.keys].map((k) => k.value).sort().join('+')} selected=${[...universe.selected].map((k) => k.value).sort().join('+')} configRes=${Resolution[universe.configuration.resolution]} type=${universe.dataType.name}`);
    this.lines.push(`selections=${this.selections.join(' ')}`);
    this.lines.push(`changes=${this.changes.join(' ')}`);
    this.lines.push(`initialized=${this.initialized.join(' ')}`);
    for (const l of this.lines) this.debug(`us ${l}`);
    for (const f of this.failures) this.debug(`failed ${f}`);
    this.debug(`end lines=${this.lines.length} failed=${this.failures.length} securities=${[...this.securities.keys].map((k) => k.value).sort().join('+')} active=${[...this.activeSecurities.keys].map((k) => k.value).sort().join('+')}`);
  }
}
