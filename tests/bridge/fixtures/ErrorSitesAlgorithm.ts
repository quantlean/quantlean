// Not a regression port: throws from the handler named by the 'error-site' parameter, the backtest must end with a
// runtime error that carries the message of the JS error and its stack (this file's name), whatever the site
export class ErrorSitesAlgorithm extends QCAlgorithm {
  private site = '';
  private caught = 0;
  private spy!: QCSymbol;
  private fast!: SimpleMovingAverage;

  initialize(): void {
    this.site = this.getParameter('error-site', 'none');
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 9);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.universeSettings.resolution = Resolution.Daily;
    this.addUniverse((coarse: Iterable<CoarseFundamental>) => {
      this.fail('universe');
      return [this.spy];
    });
    this.fast = this.sma(this.spy, 5, Resolution.Minute);
    this.fast.updated.add((_sender: any, _point: IndicatorDataPoint) => this.fail('indicator-updated'));
    this.consolidate(this.spy, TimeSpan.fromMinutes(15), (bar: TradeBar) => this.fail('consolidator'));
    this.schedule.on(this.dateRules.everyDay(this.spy), this.timeRules.afterMarketOpen(this.spy, 30), () => this.fail('scheduled'));
    this.fail('initialize');
  }

  onData(data: Slice): void {
    this.fail('onData');
    if (this.site === 'caught-managed' && this.caught === 0) {
      // a managed exception is an ordinary JS exception for the strategy: catch it and carry on (an unknown market; a
      // dictionary's get() of a missing key answers null, like dict.get, so it is no longer the example)
      try {
        this.addEquity('ZZZ', Resolution.Minute, 'nyse');
      } catch (e) {
        this.caught++;
        this.debug(`caught: ${(e as Error).message.split('\n')[0]}`);
      }
    }
    if (!this.portfolio.invested && data.bars.containsKey(this.spy)) this.setHoldings(this.spy, 0.5);
  }

  onOrderEvent(orderEvent: OrderEvent): void {
    if (orderEvent.status === OrderStatus.Filled) this.fail('onOrderEvent');
  }

  onSecuritiesChanged(changes: SecurityChanges): void {
    this.fail('onSecuritiesChanged');
  }

  onEndOfDay(symbol: QCSymbol): void {
    this.fail('onEndOfDay');
  }

  onEndOfAlgorithm(): void {
    this.fail('onEndOfAlgorithm');
    this.debug(`caught=${this.caught} invested=${this.portfolio.invested}`);
  }

  private fail(site: string): void {
    if (site !== this.site) return;
    if (this.getParameter('error-kind', 'error') === 'string') throw `plain string thrown from ${site}`;
    if (this.getParameter('error-kind', 'error') === 'object') throw { code: 42, site };
    throw new RangeError(`boom from ${site}`);
  }
}
