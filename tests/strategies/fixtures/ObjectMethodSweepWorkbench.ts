// The method sweep (modules/api-sweep.ts) over the objects a strategy holds: every query method of the portfolio, the
// securities, the transactions, a security, a holding, the slice, a ticket, the exchange hours, the cash book, the date and
// time rules, called once per overload with arguments made from the symbol, numbers, dates, spans and enum members.
import { Sweeper } from './modules/api-sweep';

export class ObjectMethodSweepWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private sweeper!: Sweeper;
  private done = false;

  private supply = (type: { n?: string; a?: { n?: string }[] }, name: string): unknown => {
    const n = type.n === 'System.Nullable`1' ? type.a![0].n : type.n;
    switch (n) {
      case 'QuantConnect.Symbol': return this.spy;
      case 'System.String': return /currency/i.test(name) ? 'USD' : /ticker|symbol/i.test(name) ? 'SPY' : /tag/i.test(name) ? 'sweep' : 'SPY';
      case 'System.Int32': case 'System.Int64': return /hour/i.test(name) ? 10 : /minute/i.test(name) ? 30 : 2;
      case 'System.Decimal': case 'System.Double': return 100;
      case 'System.Boolean': return false;
      case 'System.DateTime': return /start|from/i.test(name) ? new Date(Date.UTC(2013, 9, 4)) : new Date(Date.UTC(2013, 9, 7, 10));
      case 'System.TimeSpan': return TimeSpan.fromMinutes(15);
      case 'System.DayOfWeek': return DayOfWeek.Wednesday;
      case 'QuantConnect.Resolution': return Resolution.Minute;
      case 'QuantConnect.Orders.OrderStatus': return OrderStatus.Filled;
      case 'QuantConnect.Securities.Security': return this.securities.get(this.spy);
      case 'System.Collections.Generic.IEnumerable`1': case 'System.Collections.Generic.List`1': return type.a?.[0]?.n === 'QuantConnect.Symbol' ? [this.spy] : undefined;
      case 'System.Func`2': return type.a?.[0]?.n === 'QuantConnect.Orders.Order' ? (o: Order) => o.quantity > 0 : undefined;
    }
    return undefined;
  };

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.sweeper = new Sweeper(this.spy);
  }

  onData(data: Slice): void {
    if (this.done || !data.bars.containsKey(this.spy) || this.time.getUTCHours() !== 10) return;
    this.done = true;
    const ticket = this.limitOrder(this.spy, 5, 100);
    const security = this.securities.get(this.spy);
    this.sweeper.sweepMethods('portfolio', this.portfolio, 'QuantConnect.Securities.SecurityPortfolioManager', this.supply);
    this.sweeper.sweepMethods('securities', this.securities, 'QuantConnect.Securities.SecurityManager', this.supply);
    this.sweeper.sweepMethods('transactions', this.transactions, 'QuantConnect.Securities.SecurityTransactionManager', this.supply);
    this.sweeper.sweepMethods('security', security, 'QuantConnect.Securities.Equity.Equity', this.supply);
    this.sweeper.sweepMethods('holding', this.portfolio.get(this.spy), 'QuantConnect.Securities.Equity.EquityHolding', this.supply);
    this.sweeper.sweepMethods('slice', data, 'QuantConnect.Data.Slice', this.supply);
    this.sweeper.sweepMethods('ticket', ticket, 'QuantConnect.Orders.OrderTicket', this.supply);
    this.sweeper.sweepMethods('hours', security.exchange.hours, 'QuantConnect.Securities.SecurityExchangeHours', this.supply);
    this.sweeper.sweepMethods('exchange', security.exchange, 'QuantConnect.Securities.Equity.EquityExchange', this.supply);
    this.sweeper.sweepMethods('cashBook', this.portfolio.cashBook, 'QuantConnect.Securities.CashBook', this.supply);
    this.sweeper.sweepMethods('dateRules', this.dateRules, 'QuantConnect.Scheduling.DateRules', this.supply);
    this.sweeper.sweepMethods('timeRules', this.timeRules, 'QuantConnect.Scheduling.TimeRules', this.supply);
    this.sweeper.sweepMethods('symbol', this.spy, 'QuantConnect.Symbol', this.supply);
    this.sweeper.sweepMethods('bar', data.bars.get(this.spy), 'QuantConnect.Data.Market.TradeBar', this.supply);
    ticket.cancel('sweep done');
  }

  onEndOfAlgorithm(): void { this.sweeper.print(this); }
}
