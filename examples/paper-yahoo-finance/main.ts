// Paper trades SPY and AAPL on minute bars polled from Yahoo Finance (modules/yahoo.data.ts). In a backtest the same code
// runs on the data folder (fill it with `quantlean data download --data-provider-historical yahoo ...`, see README).
export class YahooPaper extends QCAlgorithm {
  private symbols: QCSymbol[] = [];
  private bars = 0;

  initialize(): void {
    this.setStartDate(2024, 1, 2);   // backtest window (ignored in live mode)
    this.setEndDate(2024, 1, 31);
    this.setCash(100000);
    const resolution = this.liveMode ? Resolution.Minute : Resolution.Daily;
    for (const ticker of ['SPY', 'AAPL']) this.symbols.push(this.addEquity(ticker, resolution, Market.USA, true, 1, false, DataNormalizationMode.Raw).symbol);
    this.debug(`Yahoo ${this.liveMode ? 'paper' : 'backtest'}: ${this.symbols.map((s) => s.value).join(', ')}`);
  }

  onData(data: Slice): void {
    for (const symbol of this.symbols) {
      if (!data.bars.containsKey(symbol)) continue; // .get() of a missing key would give null, like dict.get
      const bar = data.bars.get(symbol);
      this.bars++;
      if (this.liveMode || this.bars % 10 === 0) this.debug(`${bar.endTime.toISOString()} ${symbol.value} O=${bar.open} H=${bar.high} L=${bar.low} C=${bar.close} V=${bar.volume}`);
      if (!this.portfolio.get(symbol).invested && this.bars >= this.symbols.length) this.setHoldings(symbol, 0.45);
    }
  }

  onOrderEvent(orderEvent: OrderEvent): void {
    if (orderEvent.status === OrderStatus.Filled) this.debug(`fill ${orderEvent.symbol.value} ${orderEvent.fillQuantity} @ ${orderEvent.fillPrice}`);
  }

  onEndOfAlgorithm(): void {
    this.debug(`End bars=${this.bars} equity=${this.portfolio.totalPortfolioValue.toFixed(2)}`);
  }
}
