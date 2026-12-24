// Exercises the naming rules of the bridge/typings: camelCase members, acronym methods (ema), constants with C# names,
// enum values, implicit string → Symbol, events with add(), ManagedList/Enumerable results, JS Map/object → Dictionary.

class MarketsBrokerageModel extends DefaultBrokerageModel {
  // a property override returning a JS Map (IReadOnlyDictionary<SecurityType, string> on the managed side)
  defaultMarkets: any = new Map([[SecurityType.Equity, Market.USA], [SecurityType.Crypto, Market.Binance]]);
}

export class MemberNamingAlgorithm extends QCAlgorithm {
  private emaIndicator!: ExponentialMovingAverage;
  private bars = 0;
  private updates = 0;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 8);
    this.setCash(100000);
    const spy = this.addEquity('SPY', Resolution.Minute, Market.USA).symbol;
    if (Market.USA !== 'usa') throw new Error(`Market.USA = ${Market.USA}`);
    if (Resolution.Minute !== 2) throw new Error(`Resolution.Minute = ${Resolution.Minute}`);
    this.emaIndicator = this.ema10(spy);
    this.emaIndicator.updated.add(() => { this.updates++; });
    const sma: SimpleMovingAverage = this.sma('SPY', 5);
    if (!(sma instanceof SimpleMovingAverage)) throw new Error('sma is not a SimpleMovingAverage');
    if (this.securities.count !== 1) throw new Error(`securities.count = ${this.securities.count}`);
    if (!this.securities.containsKey(spy)) throw new Error('securities.containsKey');
    const keys = this.securities.keys.toArray();
    if (keys.length !== 1 || !keys[0].equals(spy)) throw new Error(`securities.keys = ${keys}`);
    if (TimeSpan.fromMinutes(90).totalHours !== 1.5) throw new Error('TimeSpan.fromMinutes');
    if (!TimeSpan.Zero.equals(new TimeSpan(0))) throw new Error('TimeSpan.Zero');
    if (this.timeZone.toString() !== TimeZones.NewYork.toString()) throw new Error(`timeZone = ${this.timeZone}`);
    // a plain object / Map where a managed dictionary is expected
    this.setParameters({ 'from-object': '1' });
    if (this.getParameter('from-object') !== '1') throw new Error(`setParameters(object): ${this.getParameter('from-object')}`);
    this.setParameters(new Map([['from-map', '2']]));
    if (this.getParameter('from-map') !== '2') throw new Error(`setParameters(Map): ${this.getParameter('from-map')}`);
    this.setBrokerageModel(new MarketsBrokerageModel());
    if (this.brokerageModel.defaultMarkets.get(SecurityType.Crypto) !== Market.Binance) throw new Error('defaultMarkets override (Map → IReadOnlyDictionary) was not applied');
  }

  private ema10(symbol: QCSymbol): ExponentialMovingAverage {
    return this.ema(symbol, 10, Resolution.Minute);
  }

  onData(slice: Slice): void {
    this.bars++;
    if (slice.bars.containsKey('SPY')) {
      const bar: TradeBar = slice.bars.get('SPY');
      if (!(bar instanceof TradeBar)) throw new Error('bar is not a TradeBar');
      if (!(bar.endTime instanceof Date)) throw new Error('endTime is not a Date');
    }
    if (!this.portfolio.invested) this.setHoldings('SPY', 1);
  }

  onEndOfAlgorithm(): void {
    if (this.bars === 0) throw new Error('no data');
    if (this.updates === 0) throw new Error('ema.updated never fired');
    if (!this.emaIndicator.isReady) throw new Error('ema not ready');
    const tickets = this.transactions.getOrderTickets().toArray();
    if (tickets.length !== 1) throw new Error(`tickets = ${tickets.length}`);
    this.log(`bars ${this.bars}, ema updates ${this.updates}, ema ${this.emaIndicator.current.value}`);
  }
}
