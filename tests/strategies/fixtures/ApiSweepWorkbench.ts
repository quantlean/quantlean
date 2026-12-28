// Reads every property and field, and calls every argument-less query method (get*/is*/has*/to*/can*) and every query
// taking one Symbol (isMarketOpen, shortable, CUSIP, fundamentals, the last known price), of the objects a strategy holds, as the API manifest lists them, and sorts what throws into LEAN's own exceptions (fine: an equity has
// no strike price) and bridge failures (not fine: a member missing on the proxy, a conversion that fails, a bad handle).
import { Sweeper } from './modules/api-sweep';

export class ApiSweepWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private ibm!: QCSymbol;
  private _sma!: SimpleMovingAverage;
  private ticket: OrderTicket | null = null;
  private lastEvent: OrderEvent | null = null;
  private done = false;
  private sweeper!: Sweeper;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.ibm = this.addEquity('IBM', Resolution.Minute).symbol;
    this._sma = this.sma(this.spy, 5, Resolution.Minute);
    this.sweeper = new Sweeper(this.spy);
  }

  onData(data: Slice): void {
    if (this.done || !data.bars.containsKey(this.spy) || this.time.getUTCHours() !== 10) return;
    this.done = true;
    this.ticket = this.marketOrder(this.spy, 10, false, 'sweep');
    const security = this.securities.get(this.spy);
    const bar = data.bars.get(this.spy);
    this.sweeper.sweep('algorithm', this, 'QuantConnect.Algorithm.QCAlgorithm'); // the strategy's own class is not in the manifest: its base is
    this.sweeper.sweep('slice', data);
    this.sweeper.sweep('tradeBar', bar);
    this.sweeper.sweep('quoteBar', data.quoteBars.get(this.spy));
    this.sweeper.sweep('symbol', this.spy);
    this.sweeper.sweep('securityIdentifier', this.spy.id);
    this.sweeper.sweep('security', security);
    this.sweeper.sweep('holding', this.portfolio.get(this.spy));
    this.sweeper.sweep('portfolio', this.portfolio);
    this.sweeper.sweep('cashBook', this.portfolio.cashBook);
    this.sweeper.sweep('cash', this.portfolio.cashBook.get('USD'));
    this.sweeper.sweep('securities', this.securities);
    this.sweeper.sweep('transactions', this.transactions);
    this.sweeper.sweep('ticket', this.ticket);
    this.sweeper.sweep('order', this.transactions.getOrderById(this.ticket.orderId));
    this.sweeper.sweep('orderEvent', this.lastEvent);
    this.sweeper.sweep('exchange', security.exchange);
    this.sweeper.sweep('hours', security.exchange.hours);
    this.sweeper.sweep('symbolProperties', security.symbolProperties);
    this.sweeper.sweep('cache', security.cache);
    this.sweeper.sweep('sma', this._sma);
    this.sweeper.sweep('point', this._sma.current);
    this.sweeper.sweep('schedule', this.schedule);
    this.sweeper.sweep('dateRules', this.dateRules);
    this.sweeper.sweep('timeRules', this.timeRules);
    this.sweeper.sweep('subscriptionManager', this.subscriptionManager);
    this.sweeper.sweep('settings', this.settings);
    this.sweeper.sweep('brokerageModel', this.brokerageModel);
    this.sweeper.sweep('universeSettings', this.universeSettings);
    this.sweeper.sweep('timeKeeper', this.timeKeeper);
    this.sweeper.sweep('insight', Insight.price(this.spy, TimeSpan.fromDays(1), InsightDirection.Up));
  }

  onOrderEvent(e: OrderEvent): void { this.lastEvent = e; }

  onEndOfAlgorithm(): void { this.sweeper.print(this); }
}
