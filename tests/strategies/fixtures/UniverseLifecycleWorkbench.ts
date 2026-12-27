// The per-symbol state pattern over a changing universe: a Map of SymbolData keyed by the symbol's string, indicators
// warmed from a multi-symbol history request inside onSecuritiesChanged, a consolidator per symbol, liquidation and the
// removal of the consolidator and the state when a security leaves; the state of a symbol that comes back is fresh.
// Coarse fundamentals of 2014-03-24 .. 28 drive the selection.
class SymbolData {
  public readonly fast: ExponentialMovingAverage;
  public readonly slow: ExponentialMovingAverage;
  public readonly consolidator: TradeBarConsolidator;
  public consolidated = 0;
  public bars = 0;
  public readonly symbol: QCSymbol;
  constructor(symbol: QCSymbol, algorithm: QCAlgorithm) {
    this.symbol = symbol;
    this.fast = new ExponentialMovingAverage(`${symbol.value} fast`, 3);
    this.slow = new ExponentialMovingAverage(`${symbol.value} slow`, 6);
    this.consolidator = new TradeBarConsolidator(TimeSpan.fromDays(1));
    this.consolidator.dataConsolidated.add((_s: unknown, bar: TradeBar) => { this.consolidated++; this.fast.update(bar.endTime, bar.close); this.slow.update(bar.endTime, bar.close); });
    algorithm.subscriptionManager.addConsolidator(symbol, this.consolidator);
  }
  get ready(): boolean { return this.fast.isReady && this.slow.isReady; }
}

export class UniverseLifecycleWorkbench extends QCAlgorithm {
  private readonly data = new Map<string, SymbolData>();
  private readonly selections = ['AAPL,SPY', 'AAPL,IBM', 'IBM,BAC', 'AAPL,BAC'];
  private day = 0;
  private lines: string[] = [];
  private removedState: string[] = [];

  initialize(): void {
    this.setStartDate(2014, 3, 25);
    this.setEndDate(2014, 3, 28);
    this.setCash(100000);
    this.universeSettings.resolution = Resolution.Daily;
    this.addUniverse((coarse: Enumerable<Fundamental>) => {
      const wanted = new Set(this.selections[Math.min(this.day++, this.selections.length - 1)].split(','));
      return coarse.toArray().filter((c) => wanted.has(c.symbol.value)).map((c) => c.symbol);
    });
  }

  onSecuritiesChanged(changes: SecurityChanges): void {
    const added = [...changes.addedSecurities].map((s) => s.symbol);
    if (added.length > 0) {
      // one history request for every new symbol: a sequence of slices, read per symbol
      const history = this.history(added, 10, Resolution.Daily).toArray();
      for (const symbol of added) {
        const state = new SymbolData(symbol, this);
        let fed = 0;
        for (const slice of history) {
          if (!slice.bars.containsKey(symbol)) continue;
          const bar = slice.bars.get(symbol);
          state.fast.update(bar.endTime, bar.close);
          state.slow.update(bar.endTime, bar.close);
          fed++;
        }
        this.data.set(symbol.id.toString(), state);
        this.lines.push(`${this.time.toISOString().slice(0, 10)} added ${symbol.value} slices=${history.length} fed=${fed} ready=${state.ready} fast=${state.fast.current.value.toFixed(2)}`);
      }
    }
    for (const security of changes.removedSecurities) {
      const key = security.symbol.id.toString();
      const state = this.data.get(key);
      if (!state) continue;
      this.subscriptionManager.removeConsolidator(security.symbol, state.consolidator);
      this.data.delete(key);
      if (this.portfolio.get(security.symbol).invested) this.liquidate(security.symbol, false, 'left the universe');
      this.removedState.push(`${this.time.toISOString().slice(0, 10)} removed ${security.symbol.value} consolidated=${state.consolidated} bars=${state.bars} invested=${security.invested}`);
    }
  }

  onData(slice: Slice): void {
    for (const state of this.data.values()) {
      if (!slice.bars.containsKey(state.symbol)) continue;
      state.bars++;
      if (!state.ready || this.portfolio.get(state.symbol).invested) continue;
      if (state.fast.current.value > state.slow.current.value) this.setHoldings(state.symbol, 0.4, false, false, 'entered');
    }
  }

  onEndOfAlgorithm(): void {
    for (const l of this.lines) this.debug(l);
    for (const l of this.removedState) this.debug(l);
    const held = [...this.portfolio.values].filter((h) => h.invested).map((h) => `${h.symbol.value}:${h.quantity}`).sort().join(',');
    const orders = [...this.transactions.getOrders((_o: Order) => true)].map((o) => `${o.symbol.value}:${o.quantity}:${o.tag}`).join(' ');
    this.debug(`end states=${[...this.data.values()].map((s) => s.symbol.value).sort().join(',')} consolidators=${[...this.data.values()].map((s) => `${s.symbol.value}:${s.consolidated}`).sort().join(',')} held=${held} orders=${orders}`);
  }
}
