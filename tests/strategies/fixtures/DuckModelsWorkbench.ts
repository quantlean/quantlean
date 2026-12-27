// Plain TypeScript classes standing in for LEAN interfaces (no managed base class, like a Python duck-typed model): a
// volatility model with a property, a risk-free rate model, a settlement model, a shortable provider and a margin interest
// model, installed through a security initializer; each counts its calls and the engine reads them back.

class RollingVolatility {
  public updates = 0;
  private readonly returns: number[] = [];
  private lastPrice = 0;
  get volatility(): number {
    if (this.returns.length < 2) return 0;
    const mean = this.returns.reduce((a, b) => a + b, 0) / this.returns.length;
    const variance = this.returns.reduce((a, b) => a + (b - mean) ** 2, 0) / (this.returns.length - 1);
    return Math.sqrt(variance * 252 * 390);
  }
  update(security: Security, data: BaseData): void {
    this.updates++;
    if (this.lastPrice > 0 && data.price > 0) { this.returns.push(data.price / this.lastPrice - 1); if (this.returns.length > 60) this.returns.shift(); }
    if (data.price > 0) this.lastPrice = data.price;
  }
  getHistoryRequirements(security: Security, utcTime: Date): HistoryRequest[] { return []; }
}

class FlatRate {
  public calls = 0;
  getInterestRate(date: Date): number { this.calls++; return 0.0425; }
}

class NextDaySettlement {
  public applied = 0;
  public scans = 0;
  private pending: { amount: number; currency: string; when: number }[] = [];
  applyFunds(p: ApplyFundsSettlementModelParameters): void {
    this.applied++;
    this.pending.push({ amount: p.cashAmount.amount, currency: p.cashAmount.currency, when: p.utcTime.getTime() + 86_400_000 });
  }
  scan(p: ScanSettlementModelParameters): void {
    this.scans++;
    const due = this.pending.filter((x) => x.when <= p.utcTime.getTime());
    this.pending = this.pending.filter((x) => x.when > p.utcTime.getTime());
    for (const x of due) p.portfolio.cashBook.get(x.currency).addAmount(x.amount);
  }
  getUnsettledCash(): CashAmount { return new CashAmount(this.pending.reduce((a, x) => a + x.amount, 0), 'USD'); }
}

class LimitedShortable {
  public asks = 0;
  shortableQuantity(symbol: QCSymbol, localTime: Date): number | null { this.asks++; return 50; }
  feeRate(symbol: QCSymbol, localTime: Date): number { return 0.01; }
  rebateRate(symbol: QCSymbol, localTime: Date): number { return 0.002; }
}

class CountingMarginInterest {
  public calls = 0;
  applyMarginInterestRate(p: MarginInterestRateParameters): void { this.calls++; }
}

export class DuckModelsWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private readonly vol = new RollingVolatility();
  private readonly rate = new FlatRate();
  private readonly settlement = new NextDaySettlement();
  private readonly _shortable = new LimitedShortable(); // `shortable` is a QCAlgorithm method
  private readonly interest = new CountingMarginInterest();
  private stage = 0;
  private refused = '';

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 9);
    this.setCash(100000);
    this.setRiskFreeInterestRateModel(this.rate);
    this.setSecurityInitializer((security: Security) => {
      security.volatilityModel = this.vol;
      security.settlementModel = this.settlement;
      security.setShortableProvider(this._shortable);
      security.marginInterestRateModel = this.interest;
    });
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    const s = this.securities.get(this.spy);
    this.debug(`installed vol=${s.volatilityModel.constructor.name} settlement=${s.settlementModel.constructor.name} shortable=${s.shortableProvider.constructor.name} interest=${s.marginInterestRateModel.constructor.name} rate=${this.riskFreeInterestRateModel.getInterestRate(this.time)} volAtStart=${s.volatilityModel.volatility}`);
  }

  onData(data: Slice): void {
    if (!data.bars.containsKey(this.spy)) return;
    const minute = this.time.getUTCHours() * 60 + this.time.getUTCMinutes();
    if (this.stage === 0 && minute === 10 * 60) {
      this.stage = 1;
      this.marketOrder(this.spy, 100, false, 'long');
      // more than the shortable provider allows
      const ticket = this.marketOrder(this.spy, -200, false, 'short too much');
      this.refused = `${OrderStatus[ticket.status]}:${ticket.submitRequest.response.errorCode}`;
    } else if (this.stage === 1 && minute === 11 * 60) {
      this.stage = 2;
      this.liquidate();
    } else if (this.stage === 2 && this.time.getUTCDate() === 8 && minute === 10 * 60) {
      this.stage = 3;
      const s = this.securities.get(this.spy);
      this.debug(`day2 volatility=${s.volatilityModel.volatility.toFixed(4)} securityVol=${s.volatilityModel.volatility === this.vol.volatility} updates=${this.vol.updates} settled=${this.portfolio.cashBook.get('USD').amount.toFixed(2)} unsettled=${this.portfolio.unsettledCashBook.get('USD').amount.toFixed(2)} shortableQty=${s.shortableProvider.shortableQuantity(this.spy, this.time)}`);
    }
  }

  onEndOfAlgorithm(): void {
    this.debug(`end volUpdates=${this.vol.updates} rateCalls=${this.rate.calls} applied=${this.settlement.applied} scans>0=${this.settlement.scans > 0} shortableAsks=${this._shortable.asks} interestCalls=${this.interest.calls} refused=${this.refused} cash=${this.portfolio.cash.toFixed(2)} orders=${this.transactions.ordersCount} invested=${this.portfolio.invested}`);
  }
}
