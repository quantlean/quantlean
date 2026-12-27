// The state of a security as the run goes: price and hasData before the first bar, the cache (getData, bid/ask), market
// open checks against the exchange hours, isTradable, the holdings' bookkeeping (unrealized and realized profit, fees,
// average price) through a round trip, setMarketPrice by hand, the portfolio totals; SPY minute, 2013-10-07.
export class SecurityStateWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private security!: Security;
  private lines: string[] = [];
  private stage = 0;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    this.security = this.addEquity('SPY', Resolution.Minute);
    this.spy = this.security.symbol;
    const s = this.security;
    this.lines.push(`init price=${s.price} hasData=${s.hasData} isTradable=${s.isTradable} marketOpen=${this.isMarketOpen(this.spy)} exchangeOpen=${s.exchange.exchangeOpen} cacheData=${s.cache.getData() === null} localTime=${s.localTime.toISOString()}`);
    // a price by hand before any data (the Python warm-up idiom): the security reports it
    s.setMarketPrice(new TradeBar(new Date(Date.UTC(2013, 9, 4, 15, 59)), this.spy, 167, 168, 166, 167.5, 1000, TimeSpan.fromMinutes(1)));
    this.lines.push(`seeded price=${s.price} open=${s.open} high=${s.high} close=${s.close} volume=${s.volume} hasData=${s.hasData} cacheType=${s.cache.getData()?.constructor.name}`);
    this.lines.push(`hours nextOpen=${s.exchange.hours.getNextMarketOpen(new Date(Date.UTC(2013, 9, 7)), false).toISOString()} nextClose=${s.exchange.hours.getNextMarketClose(new Date(Date.UTC(2013, 9, 7, 10)), false).toISOString()} isOpenAt=${s.exchange.hours.isOpen(new Date(Date.UTC(2013, 9, 7, 12)), false)}/${s.exchange.hours.isOpen(new Date(Date.UTC(2013, 9, 7, 20)), false)} dateIsOpen=${s.exchange.hours.isDateOpen(new Date(Date.UTC(2013, 9, 5)))}`);
  }

  onData(data: Slice): void {
    if (!data.bars.containsKey(this.spy)) return;
    const s = this.security;
    const h = this.portfolio.get(this.spy);
    const minute = this.time.getUTCHours() * 60 + this.time.getUTCMinutes();
    if (this.stage === 0) {
      this.stage = 1;
      this.lines.push(`firstBar time=${this.time.toISOString()} price=${s.price} bid=${s.bidPrice} ask=${s.askPrice} bidSize=${s.bidSize} marketOpen=${this.isMarketOpen(this.spy)} exchangeOpen=${s.exchange.exchangeOpen} invested=${h.invested} quantity=${h.quantity} avg=${h.averagePrice}`);
      this.marketOrder(this.spy, 100);
      this.lines.push(`bought invested=${h.invested} quantity=${h.quantity} avg=${h.averagePrice} cost=${h.holdingsCost.toFixed(2)} value=${h.holdingsValue.toFixed(2)} fees=${h.totalFees} unrealized=${h.unrealizedProfit.toFixed(2)} isLong=${h.isLong} absoluteQuantity=${h.absoluteQuantity} cash=${this.portfolio.cash.toFixed(2)}`);
    } else if (this.stage === 1 && minute === 12 * 60) {
      this.stage = 2;
      this.lines.push(`noon unrealized=${h.unrealizedProfit.toFixed(2)} percent=${h.unrealizedProfitPercent.toFixed(5)} price=${h.price} lastTrade=${h.lastTradeProfit} totalUnrealized=${this.portfolio.totalUnrealizedProfit.toFixed(2)} holdingsValue=${this.portfolio.totalHoldingsValue.toFixed(2)} equity=${this.portfolio.totalPortfolioValue.toFixed(2)}`);
      this.marketOrder(this.spy, -100);
      this.lines.push(`sold invested=${h.invested} quantity=${h.quantity} realized=${h.netProfit.toFixed(2)} lastTrade=${h.lastTradeProfit.toFixed(2)} profit=${h.profit.toFixed(2)} fees=${h.totalFees} saleVolume=${h.totalSaleVolume.toFixed(0)} avg=${h.averagePrice} totalProfit=${this.portfolio.totalProfit.toFixed(2)} totalFees=${this.portfolio.totalFees} cash=${this.portfolio.cash.toFixed(2)}`);
    }
  }

  onEndOfAlgorithm(): void {
    for (const l of this.lines) this.debug(l);
    const s = this.security;
    this.debug(`end price=${s.price} hasData=${s.hasData} marketOpen=${this.isMarketOpen(this.spy)} exchangeOpen=${s.exchange.exchangeOpen} localTime=${s.localTime.toISOString()} lastData=${s.getLastData()?.endTime.toISOString()} equity=${this.portfolio.totalPortfolioValue.toFixed(2)}`);
  }
}
