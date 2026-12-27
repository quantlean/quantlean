// How a managed proxy behaves as a JavaScript value: String(), template literals, JSON.stringify, console-style inspection,
// instanceof across the hierarchy, identity and equals, property enumeration, the `in` operator, Array.isArray on a list,
// indexing by [] (not an indexer), typeof, spread of dictionaries.
export class ProxyProtocolWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private checks: string[] = [];
  private done = false;
  private check(name: string, value: unknown): void { this.checks.push(`${name}=${String(value).replace(/\s+/g, ' ').slice(0, 160)}`); }
  private attempt(fn: () => unknown): string { try { return `ok:${fn()}`; } catch (e) { return `error:${String((e as Error).message).split('\n')[0].slice(0, 100)}`; } }

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    const equity = this.addEquity('SPY', Resolution.Minute);
    this.spy = equity.symbol;
    this.check('string', String(this.spy));
    this.check('template', `${equity}`);
    this.check('json', this.attempt(() => JSON.stringify(this.spy)));
    this.check('jsonSecurity', this.attempt(() => JSON.stringify(equity).slice(0, 60)));
    this.check('typeof', typeof this.spy);
    this.check('instanceofEquity', equity instanceof Equity);
    this.check('instanceofSecurity', equity instanceof Security);
    this.check('instanceofQCSymbol', this.spy instanceof QCSymbol);
    this.check('notInstanceofOption', equity instanceof Option);
    this.check('sameProxy', this.securities.get(this.spy) === equity);
    this.check('equalsOther', this.spy.equals(QCSymbol.create('SPY', SecurityType.Equity, Market.USA)));
    this.check('tripleEqualsCreated', this.spy === QCSymbol.create('SPY', SecurityType.Equity, Market.USA));
    this.check('inOperator', 'price' in equity);
    this.check('inUnknown', 'noSuchMember' in equity);
    this.check('unknownMember', (equity as unknown as Record<string, unknown>).noSuchMember);
    this.check('keys', this.attempt(() => Object.keys(equity).length));
    this.check('isArrayList', Array.isArray(this.transactions.getOpenOrders()));
    this.check('indexBracket', (this.securities as unknown as Record<string, unknown>)['SPY']);
    this.check('getByString', this.securities.get('SPY').symbol.value);
    this.check('hasSecurity', this.securities.containsKey(this.spy));
    this.check('spreadDictionary', [...this.securities].length);
    this.check('valuesArray', this.securities.values.toArray().length);
    this.check('constructorName', equity.constructor.name);
    this.check('symbolProps', `${this.spy.value}/${this.spy.id.market}/${SecurityType[this.spy.securityType]}/${this.spy.id.date.toISOString().slice(0, 10)}`);
    this.check('dateIsDate', this.time instanceof Date);
    this.check('timeSpanType', TimeSpan.fromMinutes(1).constructor.name);
    this.check('enumValue', `${Resolution.Minute}:${typeof Resolution.Minute}`);
    this.check('staticConst', `${Market.USA}:${typeof Market.USA}`);
    this.check('nullReturn', `${this.securities.get(this.spy).holdings.symbol === null}`);
  }

  onData(data: Slice): void {
    if (this.done || !data.bars.containsKey(this.spy)) return;
    this.done = true;
    const bar = data.bars.get(this.spy);
    this.check('barString', String(bar));
    this.check('barJson', this.attempt(() => JSON.stringify(bar).slice(0, 80)));
    this.check('sliceInstance', data instanceof Slice);
    this.check('barsType', data.bars.constructor.name);
    this.check('sameBarTwice', data.bars.get(this.spy) === bar);
    this.check('orderEventString', String(this.marketOrder(this.spy, 1)).slice(0, 60));
  }

  onEndOfAlgorithm(): void {
    for (const c of this.checks) this.debug(`check ${c}`);
  }
}
