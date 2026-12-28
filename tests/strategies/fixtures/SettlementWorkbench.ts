// A settlement model written in TypeScript, handed out by a brokerage model subclass (LEAN's CustomSettlementModelRegressionAlgorithm
// in TypeScript): applyFunds and scan through the parameter objects, the cash book by currency, getUnsettledCash returning null;
// then LEAN's own DelayedSettlementModel on a cash account to see unsettled funds appear and settle.
class CustomSettlementModel implements ISettlementModel {
  private currency = '';
  private amount = 0;
  applyFunds(parameters: ApplyFundsSettlementModelParameters): void {
    this.currency = parameters.cashAmount.currency;
    this.amount = parameters.cashAmount.amount;
    parameters.portfolio.cashBook.get(this.currency).addAmount(this.amount);
  }
  scan(parameters: ScanSettlementModelParameters): void {
    if (parameters.utcTime.getTime() === Date.UTC(2013, 9, 6)) parameters.portfolio.cashBook.get(this.currency).addAmount(-this.amount);
  }
  getUnsettledCash(): CashAmount { return null!; }
}

class CustomBrokerageModelWithCustomSettlementModel extends DefaultBrokerageModel {
  override getSettlementModel(security: Security): ISettlementModel { return new CustomSettlementModel(); }
}

export class SettlementWorkbench extends QCAlgorithm {
  private spy!: Equity;
  private mode = 'custom';
  private lines: string[] = [];
  private sold = false;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(10000);
    this.mode = this.getParameter('mode', 'custom');
    if (this.mode === 'custom') this.setBrokerageModel(new CustomBrokerageModelWithCustomSettlementModel());
    else this.setBrokerageModel(BrokerageName.Default, AccountType.Cash); // LEAN's delayed settlement of a cash account
    this.spy = this.addEquity('SPY', Resolution.Daily);
    this.lines.push(`model ${this.spy.settlementModel.constructor.name} cash=${this.portfolio.cashBook.get(Currencies.USD).amount}`);
  }

  onData(slice: Slice): void {
    if (this.mode === 'custom') {
      if (this.portfolio.cashBook.get(Currencies.USD).amount === 10000) {
        const parameters = new ApplyFundsSettlementModelParameters(this.portfolio, this.spy, this.time, new CashAmount(101, Currencies.USD), null!);
        this.spy.settlementModel.applyFunds(parameters);
        this.lines.push(`applied ${this.time.toISOString().slice(0, 10)} cash=${this.portfolio.cashBook.get(Currencies.USD).amount} unsettled=${this.spy.settlementModel.getUnsettledCash()}`);
      }
      return;
    }
    if (!this.portfolio.invested && !this.sold) { this.setHoldings(this.spy.symbol, 0.5); return; }
    if (this.portfolio.invested && !this.sold) {
      this.sold = true;
      this.liquidate();
    }
    this.lines.push(`${this.time.toISOString().slice(0, 10)} cash=${this.portfolio.cash.toFixed(2)} unsettled=${this.portfolio.unsettledCash.toFixed(2)} unsettledCashBook=${this.portfolio.unsettledCashBook.get(Currencies.USD).amount.toFixed(2)} invested=${this.portfolio.invested}`);
  }

  onEndOfAlgorithm(): void {
    if (this.mode === 'custom') {
      const before = this.portfolio.cashBook.get(Currencies.USD).amount;
      this.spy.settlementModel.scan(new ScanSettlementModelParameters(this.portfolio, this.spy, new Date(Date.UTC(2013, 9, 6))));
      this.lines.push(`scan before=${before} after=${this.portfolio.cashBook.get(Currencies.USD).amount}`);
    }
    for (const l of this.lines) this.debug(`line ${l}`);
    this.debug(`end cash=${this.portfolio.cash.toFixed(2)} unsettled=${this.portfolio.unsettledCash.toFixed(2)} orders=${this.transactions.ordersCount}`);
  }
}
