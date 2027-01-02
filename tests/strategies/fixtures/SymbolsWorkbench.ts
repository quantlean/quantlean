// Symbols as values: creating equity, option, future and crypto symbols by hand, parsing a security identifier, the
// fields of an option symbol, canonical symbols, string forms and round trips, equality against identity, a Map keyed by
// symbols, symbols as dictionary keys of the API, the symbol of a security against a created one.
export class SymbolsWorkbench extends QCAlgorithm {
  private checks: string[] = [];
  private check(name: string, value: unknown): void { this.checks.push(`${name}=${value}`); }
  private attempt(fn: () => unknown): string { try { return `ok:${fn()}`; } catch (e) { return `error:${String((e as Error).message).split('\n')[0].slice(0, 120)}`; } }

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    const spy = this.addEquity('SPY', Resolution.Hour).symbol;
    const created = QCSymbol.create('SPY', SecurityType.Equity, Market.USA);
    this.check('equity', `${spy.value}|${spy.id}|${SecurityType[spy.securityType]}|${spy.id.market}|${spy.id.date.toISOString().slice(0, 10)}`);
    this.check('createdEqualsSubscribed', `${created.equals(spy)}:${created === spy}:${String(created) === String(spy)}:${created.id.toString() === spy.id.toString()}`);
    this.check('parsed', this.attempt(() => { const sid = SecurityIdentifier.parse(spy.id.toString()); return `${sid.symbol}|${sid.equals(spy.id)}|${new QCSymbol(sid, 'SPY').equals(spy)}`; }));
    const expiry = new Date(Date.UTC(2014, 0, 18));
    const call = QCSymbol.createOption(spy, Market.USA, OptionStyle.American, OptionRight.Call, 170, expiry);
    this.check('option', `${call.value}|${SecurityType[call.securityType]}|${OptionRight[call.id.optionRight]}|${call.id.strikePrice}|${call.id.date.toISOString().slice(0, 10)}|${OptionStyle[call.id.optionStyle]}|underlying=${call.underlying.value}|hasUnderlying=${call.hasUnderlying}|canonical=${call.isCanonical()}`);
    const canonical = QCSymbol.createCanonicalOption(spy);
    this.check('canonicalOption', `${canonical.value}|${canonical.isCanonical()}|${canonical.id.date.toISOString().slice(0, 10)}|${canonical.underlying.equals(spy)}`);
    const es = QCSymbol.createFuture(Futures.Indices.SP500EMini, Market.CME, new Date(Date.UTC(2013, 11, 20)));
    this.check('future', `${es.value}|${es.id.symbol}|${es.id.market}|${es.id.date.toISOString().slice(0, 10)}|canonical=${es.isCanonical()}`);
    const btc = QCSymbol.create('BTCUSD', SecurityType.Crypto, Market.Coinbase);
    this.check('crypto', `${btc.value}|${btc.id.market}|${SecurityType[btc.securityType]}`);
    // string forms and round trips
    this.check('strings', `${spy}|${spy.toString()}|${JSON.stringify(spy)}|${`${spy.id}`.length}`);
    this.check('fromString', this.attempt(() => QCSymbol.create(spy.id.toString(), SecurityType.Equity, Market.USA).equals(spy))); // a SID string is not a ticker: LEAN refuses it
    this.check('bySid', this.attempt(() => this.securities.get(spy.id.toString()).symbol.value));
    this.check('byTicker', this.attempt(() => this.securities.get('spy').symbol.value));
    this.check('containsKeyString', `${this.securities.containsKey('SPY')}:${this.securities.containsKey('MSFT')}`);
    // JS collections keyed by symbols: identity, which the bridge's Symbol interning makes equality for an equal symbol
    const byProxy = new Map<QCSymbol, number>([[spy, 1]]);
    const byKey = new Map<string, number>([[spy.id.toString(), 1]]);
    this.check('mapKeys', `proxy:${byProxy.has(spy)}/${byProxy.has(created)} string:${byKey.has(created.id.toString())}`);
    const set = new Set([spy, created, QCSymbol.create('SPY', SecurityType.Equity, Market.USA)]);
    this.check('setSize', set.size);
    // the API's own dictionaries compare by value
    this.check('apiLookup', `${this.securities.get(created).symbol === spy}:${this.securities.get(created).symbol.equals(spy)}:${this.portfolio.get(created).symbol.value}`);
    this.check('comparison', `${spy.compareTo(btc) !== 0}:${spy.compareTo(created)}:${spy.getHashCode() === created.getHashCode()}`);
    this.check('empty', `${QCSymbol.Empty.value === ''}:${QCSymbol.None.value}:${QCSymbol.Empty.equals(QCSymbol.Empty)}`);
    this.check('sidFields', `${spy.id.securityType === SecurityType.Equity}:${this.attempt(() => spy.id.strikePrice)}:${this.attempt(() => spy.id.optionRight)}`);
  }

  onEndOfAlgorithm(): void {
    for (const c of this.checks) this.debug(`check ${c}`);
  }
}
