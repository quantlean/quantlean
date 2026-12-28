// Trades BTCUSDT and ETHUSDT on Binance data: hourly klines downloaded from Binance Vision for the backtest, polled
// minute klines (data-api.binance.vision) for paper trading. modules/binance.data.ts is the adapter.
export class BinancePaper extends QCAlgorithm {
  private btc!: QCSymbol;
  private eth!: QCSymbol;
  private bars = 0;

  initialize(): void {
    this.setStartDate(2024, 1, 2);   // backtest window (ignored in live mode)
    this.setEndDate(2024, 1, 31);
    this.setAccountCurrency('USDT');
    this.setCash('USDT', 20000);
    this.setBrokerageModel(BrokerageName.Binance, AccountType.Cash);
    const resolution = this.liveMode ? Resolution.Minute : Resolution.Hour;
    this.btc = this.addCrypto('BTCUSDT', resolution, Market.Binance).symbol;
    this.eth = this.addCrypto('ETHUSDT', resolution, Market.Binance).symbol;
    this.debug(`Binance ${this.liveMode ? 'paper' : 'backtest'} at ${Resolution[resolution]}`);
  }

  onData(data: Slice): void {
    if (!data.bars.containsKey(this.btc)) return; // .get() of a missing key would give null, like dict.get
    const btc = data.bars.get(this.btc);
    this.bars++;
    if (this.liveMode || this.bars % 24 === 0) this.debug(`${btc.endTime.toISOString()} BTCUSDT C=${btc.close} V=${btc.volume}${data.bars.containsKey(this.eth) ? ` ETHUSDT C=${data.bars.get(this.eth).close}` : ''}`);
    if (!this.portfolio.get(this.btc).invested && this.bars >= 2) this.setHoldings(this.btc, 0.5);
  }

  onOrderEvent(orderEvent: OrderEvent): void {
    if (orderEvent.status === OrderStatus.Filled) this.debug(`fill ${orderEvent.symbol.value} ${orderEvent.fillQuantity} @ ${orderEvent.fillPrice} fee ${orderEvent.orderFee.value}`);
  }

  onEndOfAlgorithm(): void {
    this.debug(`End bars=${this.bars} equity=${this.portfolio.totalPortfolioValue.toFixed(2)} USDT BTC=${this.portfolio.get(this.btc).quantity}`);
  }
}
