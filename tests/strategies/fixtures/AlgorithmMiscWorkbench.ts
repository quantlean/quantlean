// The algorithm helpers no other fixture reaches, on GOOG and its options, 2015-12-24: an option universe chained to the
// underlying with addUniverseOptions, the optionChain() helper and its strategy filters, removeOptionContract, the Heikin-Ashi
// and filtered identity helpers, the static consolidator factory registered by hand, deregisterIndicator and
// unregisterIndicator, typed history through protected createDateRangeHistoryRequests and getDataTypedHistory, and link().
export class AlgorithmMiscWorkbench extends QCAlgorithm {
  private goog!: QCSymbol;
  private ha!: HeikinAshi;
  private filtered!: FilteredIdentity;
  private consolidator!: IDataConsolidator;
  private consolidated = 0;
  private haUpdates = 0;
  private fiUpdates = 0;
  private minute = 0;
  private contractsSeen = new Set<string>();
  private removed: string | null = null;
  private lines: string[] = [];
  private failures: string[] = [];

  private attempt(label: string, fn: () => unknown): void {
    try { this.lines.push(`${label}=${fn()}`); } catch (e) { this.failures.push(`${label}: ${String((e as Error).message).split('\n')[0].slice(0, 160)}`); }
  }

  initialize(): void {
    this.setStartDate(2015, 12, 24);
    this.setEndDate(2015, 12, 24);
    this.setCash(100_000);
    this.universeSettings.resolution = Resolution.Minute;
    this.goog = this.addEquity('GOOG', Resolution.Minute).symbol;
    // the symbol overload wants a universe symbol (it throws "Universe not found for underlying Symbol: GOOG" for an equity, as upstream): chain the option universe to a manual universe of the underlying instead
    this.attempt('addUniverseOptions', () => { const underlying = this.addUniverse('goog-only', Resolution.Minute, () => ['GOOG']); this.addUniverseOptions(underlying, (u: OptionFilterUniverse) => u.strikes(-1, 1).expiration(0, 30)); return `universe=${underlying.symbol.value.replace(/-[0-9A-F-]{36}$/i, '-<id>')} type=${underlying.constructor.name}`; });
    this.attempt('heikinAshi', () => { this.ha = this.heikinAshi(this.goog, Resolution.Minute); this.ha.updated.add(() => { this.haUpdates++; }); return `${this.ha.name} ready=${this.ha.isReady}`; });
    this.attempt('filteredIdentity', () => { this.filtered = this.filteredIdentity(this.goog, Resolution.Minute, null, (d: IBaseData) => d.price > 760); this.filtered.updated.add(() => { this.fiUpdates++; }); return `${this.filtered.name} ready=${this.filtered.isReady}`; });
    this.attempt('createConsolidator', () => { this.consolidator = QCAlgorithm.createConsolidator(TimeSpan.fromMinutes(5), TradeBar, TickType.Trade); this.consolidator.dataConsolidated.add(() => { this.consolidated++; }); this.subscriptionManager.addConsolidator(this.goog, this.consolidator); return `${this.consolidator.constructor.name} input=${this.consolidator.inputType.name} output=${this.consolidator.outputType.name}`; });
    this.attempt('link', () => { try { return this.link({ command: 'hello' }); } catch (e) { return `refused: ${String((e as Error).message).split('\n')[0]}`; } }); // a JS object crosses as a dictionary, not a Command
  }

  onData(slice: Slice): void {
    this.minute++;
    // a dictionary entry destructures with the key and the value typed apart (round 87 typings), and a skipped optional callback is `null` (the filtered identity above)
    for (const [, chain] of slice.optionChains) for (const c of chain) this.contractsSeen.add(c.symbol.value);
    if (this.minute === 5) {
      this.attempt('optionChain', () => { const chain = this.optionChain(this.goog); const contracts = [...chain]; const expiries = [...new Set(contracts.map((c) => c.expiry.toISOString().slice(0, 10)))].sort(); return `count=${contracts.length} underlying=${chain.underlying.symbol.value} expiries=${expiries.length}:${expiries[0]}..${expiries[expiries.length - 1]} calls=${contracts.filter((c) => c.right === OptionRight.Call).length} atm=${[...chain.atTheMoney()].length} butterflies=${[...chain.callButterfly(20, 10)].length} withGreeks=${contracts.filter((c) => c.greeks.delta !== 0).length}`; });
      this.attempt('typedHistory', () => { const requests = this.createDateRangeHistoryRequests([this.goog], new Date(Date.UTC(2015, 11, 24, 9, 31)), new Date(Date.UTC(2015, 11, 24, 9, 35)), Resolution.Minute); const slices = [...this.getDataTypedHistory(TradeBar, requests)]; return `slices=${slices.length} first=${slices[0]?.get(this.goog).close} keys=${[...slices[0].keys].map((k) => k.value).join(',')}`; });
    }
    if (this.minute === 10) {
      this.attempt('subscribedContracts', () => `seen=${this.contractsSeen.size} active=${[...this.activeSecurities.keys].filter((k) => k.securityType === SecurityType.Option).length}`);
      this.attempt('removeOptionContract', () => { const first = [...this.contractsSeen].sort()[0]; this.removed = first; const sym = [...this.activeSecurities.keys].find((k) => k.value === first)!; return `${first.replace(/\s+/, ' ')} removed=${this.removeOptionContract(sym, 'done with it')}`; });
      this.attempt('indicatorsBefore', () => `ha=${this.haUpdates} ready=${this.ha.isReady} open<close=${this.ha.open.current.value < this.ha.close.current.value} fi=${this.fiUpdates} fiValue=${this.filtered.current.value > 0} consolidated=${this.consolidated}`);
      this.attempt('deregister', () => { this.deregisterIndicator(this.ha); this.unregisterIndicator(this.filtered); this.subscriptionManager.removeConsolidator(this.goog, this.consolidator); return `ha=${this.haUpdates} fi=${this.fiUpdates} consolidated=${this.consolidated}`; });
    }
    if (this.minute === 20) {
      this.attempt('indicatorsAfter', () => `ha=${this.haUpdates} fi=${this.fiUpdates} consolidated=${this.consolidated} removedStillActive=${[...this.activeSecurities.keys].some((k) => k.value === this.removed)} removedListed=${[...this.securities.keys].some((k) => k.value === this.removed)}`);
    }
  }

  onEndOfAlgorithm(): void {
    for (const l of this.lines) this.debug(`misc ${l}`);
    for (const f of this.failures) this.debug(`failed ${f}`);
    this.debug(`end lines=${this.lines.length} failed=${this.failures.length} minutes=${this.minute} contracts=${this.contractsSeen.size}`);
  }
}
