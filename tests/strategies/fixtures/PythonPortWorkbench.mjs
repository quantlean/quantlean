// A strategy ported from Python line by line, keeping the Python spellings of LEAN's members and enum members: snake_case
// methods and properties on the algorithm and on every object it reaches (portfolio, securities, holdings, settings,
// schedule rules, tickets, slices), UPPER_SNAKE enum members, and the Python-named hooks. Plain JavaScript, as a port
// without types would be. The camelCase spelling is used once per line below to show both read the same member.
export class PythonPortWorkbench extends QCAlgorithm {
  initialize() {
    this.set_start_date(2013, 10, 7);
    this.set_end_date(2013, 10, 8);
    this.set_cash(100000);
    this.universe_settings.resolution = Resolution.MINUTE;
    this.settings.free_portfolio_value_percentage = 0.05;
    this.set_brokerage_model(BrokerageName.INTERACTIVE_BROKERS_BROKERAGE, AccountType.MARGIN);
    this.spy = this.add_equity('SPY', Resolution.MINUTE, Market.USA).symbol;
    this.ibm = this.add_equity('IBM', Resolution.MINUTE).symbol;
    this.fast = this.ema(this.spy, 5, Resolution.MINUTE);
    this.slow = this.ema(this.spy, 20, Resolution.MINUTE);
    this.set_warm_up(20, Resolution.MINUTE);
    this.fired = 0;
    this.events = [];
    this.schedule.on(this.date_rules.every_day(this.spy), this.time_rules.after_market_open(this.spy, 30), () => { this.fired++; });
    this.default_order_properties.time_in_force = TimeInForce.GOOD_TIL_CANCELED;
    this.checks = [];
    this.checks.push(`enums ${Resolution.MINUTE === Resolution.Minute} ${OrderStatus.FILLED === OrderStatus.Filled} ${TimeInForce.GOOD_TIL_CANCELED === TimeInForce.GoodTilCanceled} ${SecurityType.EQUITY === SecurityType.Equity} ${DataNormalizationMode.SPLIT_ADJUSTED === DataNormalizationMode.SplitAdjusted} ${Object.keys(Resolution).includes('MINUTE')}`);
    this.checks.push(`settings ${this.settings.freePortfolioValuePercentage} ${this.universe_settings.resolution === this.universeSettings.resolution} tif=${this.default_order_properties.time_in_force.constructor.name} same=${TimeInForce.GOOD_TIL_CANCELED === TimeInForce.GoodTilCanceled}`);
    this.checks.push(`start ${this.start_date.toISOString().slice(0, 10)} ${this.startDate.toISOString().slice(0, 10)} brokerage=${this.brokerage_model.constructor.name} warming=${this.is_warming_up}`);
  }

  on_warmup_finished() { this.checks.push(`warmup finished at ${this.time.toISOString()} fast_ready=${this.fast.is_ready}`); }

  on_data(data) {
    if (this.is_warming_up) return;
    if (!data.bars.contains_key(this.spy)) return;
    if (!this.portfolio.invested && this.fast.current.value > this.slow.current.value && this.time.getUTCHours() === 10) {
      this.set_holdings(this.spy, 0.5);
      this.market_order(this.ibm, 10, false, 'py');
      this.checks.push(`ordered at ${this.time.toISOString()} open=${this.transactions.get_open_orders().length} is_open=${this.is_market_open(this.spy)}`);
    }
    if (this.portfolio.invested && this.time.getUTCHours() === 15 && this.time.getUTCMinutes() === 30 && !this.liquidated) {
      this.liquidated = true;
      const tickets = this.liquidate(this.spy, 'py-liquidate');
      this.checks.push(`liquidated tickets=${tickets.length} holdings=${this.portfolio.get(this.spy).quantity} avg=${this.portfolio.get(this.spy).average_price > 0}`);
    }
  }

  on_order_event(order_event) {
    if (order_event.status === OrderStatus.FILLED) this.events.push(`${order_event.symbol.value}:${order_event.fill_quantity}:${order_event.direction === OrderDirection.BUY ? 'buy' : 'sell'}`);
  }

  on_end_of_day(symbol) { this.checks.push(`end of day ${symbol.value} ${this.time.toISOString().slice(0, 10)}`); }

  on_end_of_algorithm() {
    for (const c of this.checks) this.debug(`check ${c}`);
    this.debug(`fills ${this.events.join(' ')}`);
    const history = this.history([this.spy], 5, Resolution.MINUTE);
    this.debug(`end fired=${this.fired} invested=${this.portfolio.invested} value=${this.portfolio.total_portfolio_value > 0} cash=${this.portfolio.cash > 0} fees=${this.portfolio.total_fees > 0} history=${history.toArray().length} securities=${this.securities.count} ibm=${this.portfolio.get(this.ibm).quantity} total_fees_same=${this.portfolio.total_fees === this.portfolio.totalFees}`);
  }
}
