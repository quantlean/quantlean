// News sentiment z-scores from a paid API, cached on disk (modules/sentiment.ts). The strategy is the same for the backtest
// and for paper trading: it subscribes to the sentiment linked to SPY, logs every point with where it came from, and holds
// SPY while the z-score is positive.
import { SentimentScore, SentimentFeed } from './modules/sentiment';

export class CachedSentiment extends QCAlgorithm {
  private spy!: QCSymbol;
  private sentiment!: QCSymbol;
  private feed!: SentimentFeed;
  private points = 0;

  initialize(): void {
    this.setStartDate(2013, 10, 4);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    this.feed = SentimentFeed.attach(this, {
      baseUrl: process.env.SENTIMENT_API_URL ?? 'http://127.0.0.1:8787',
      apiKey: process.env.SENTIMENT_API_KEY ?? 'demo',
    });
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    // hourly: in live mode the source is refreshed every hour, so a row the API publishes during the day arrives within the hour
    this.sentiment = this.addData(SentimentScore, this.spy, Resolution.Hour).symbol;
  }

  onData(data: Slice): void {
    const scores = data.get(SentimentScore);
    if (scores.containsKey(this.sentiment)) {
      const point = scores.get(this.sentiment) as SentimentScore;
      this.points++;
      this.debug(`sentiment ${point.time.toISOString().slice(0, 10)} z=${point.zscore} fetchedAt=${String(point.fetchedAt).slice(0, 19)} ${this.liveMode ? '(live)' : '(backtest)'}`);
      if (point.zscore > 0 && !this.portfolio.invested) this.setHoldings(this.spy, 0.5);
      else if (point.zscore <= 0 && this.portfolio.invested) this.liquidate(this.spy);
    }
  }

  onEndOfAlgorithm(): void {
    this.debug(`End points=${this.points} apiRequestsThisRun=${this.feed.requests} cacheHits=${this.feed.hits} notYet=${[...new Set(this.feed.notYet)].join(',') || 'none'} orders=${this.transactions.ordersCount}`);
  }
}
