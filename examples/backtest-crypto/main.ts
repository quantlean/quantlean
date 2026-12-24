// Crypto pairs are quoted in another crypto or a fiat currency: the account currency and the cash book matter. The data is
// generated hourly BTCUSDT/ETHUSDT on the binance market (see README); the strategy rotates between the two by momentum.
export class CryptoMomentum extends QCAlgorithm {
  private btc!: QCSymbol;
  private eth!: QCSymbol;
  private btcRoc!: RateOfChange;
  private ethRoc!: RateOfChange;

  initialize(): void {
    this.setStartDate(2024, 1, 3);
    this.setEndDate(2024, 1, 31);
    this.setAccountCurrency('USDT');
    this.setCash('USDT', 50000);
    this.setBrokerageModel(BrokerageName.Binance, AccountType.Cash); // Binance fees and a cash account (no shorting)

    this.btc = this.addCrypto('BTCUSDT', Resolution.Hour, Market.Binance).symbol;
    this.eth = this.addCrypto('ETHUSDT', Resolution.Hour, Market.Binance).symbol;
    this.btcRoc = this.roc(this.btc, 24, Resolution.Hour);
    this.ethRoc = this.roc(this.eth, 24, Resolution.Hour);
    this.setWarmUp(24, Resolution.Hour);
  }

  onData(data: Slice): void {
    if (this.isWarmingUp || !this.btcRoc.isReady || !this.ethRoc.isReady) return;
    if (this.time.getUTCHours() !== 0) return; // rebalance once a day at midnight UTC
    const pick = this.btcRoc.current.value >= this.ethRoc.current.value ? this.btc : this.eth;
    const other = pick === this.btc ? this.eth : this.btc;
    if (this.portfolio.get(other).invested) this.liquidate(other);
    if (!this.portfolio.get(pick).invested) this.setHoldings(pick, 0.95);
  }

  onEndOfAlgorithm(): void {
    const usdt = this.portfolio.cashBook.get('USDT').amount;
    this.debug(`crypto end: equity=${this.portfolio.totalPortfolioValue.toFixed(2)} USDT cash=${usdt.toFixed(2)} fees=${this.portfolio.totalFees.toFixed(2)} orders=${this.transactions.ordersCount}`);
  }
}
