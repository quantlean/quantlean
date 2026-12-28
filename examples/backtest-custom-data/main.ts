// A custom data type extends JsData (LEAN's PythonData counterpart): getSource says where a day's data lives (a local file
// here; SubscriptionTransportMedium.RemoteFile for a URL) and reader parses one line into a data point with dynamic columns.
export class SentimentIndex extends JsData {
  [column: string]: any;

  getSource(config: SubscriptionDataConfig, date: Date, isLiveMode: boolean): SubscriptionDataSource {
    // one file for the whole series (the path is relative to the working directory of the run, the project folder)
    return new SubscriptionDataSource('custom/sentiment.csv', SubscriptionTransportMedium.LocalFile, FileFormat.Csv);
  }

  reader(config: SubscriptionDataConfig, line: string, date: Date, isLiveMode: boolean): BaseData {
    if (!line || line.startsWith('date')) return null!; // header or blank line → no data point
    const [day, score, mentions] = line.split(',');
    const point = new SentimentIndex();
    point.symbol = config.symbol;
    point.time = new Date(`${day}T00:00:00Z`);
    point.endTime = new Date(point.time.getTime() + 86_400_000);
    point.value = Number(score);
    point.score = Number(score);
    point.mentions = Number(mentions);
    return point;
  }
}

export class CustomDataStrategy extends QCAlgorithm {
  private spy!: QCSymbol;
  private sentiment!: QCSymbol;
  private points = 0;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Daily).symbol;
    this.sentiment = this.addData(SentimentIndex, 'SPYSENT', Resolution.Daily).symbol;
  }

  onData(data: Slice): void {
    const points = data.get(SentimentIndex);
    if (points.containsKey(this.sentiment)) { // .get() of a missing key would give undefined, like Map.get
      const point = points.get(this.sentiment) as SentimentIndex;
      this.points++;
      this.debug(`${this.time.toISOString().slice(0, 10)} sentiment ${point.score} (${point.mentions} mentions)`);
      if (point.score > 0.5 && !this.portfolio.invested) this.setHoldings(this.spy, 1);
      else if (point.score < 0 && this.portfolio.invested) this.liquidate(this.spy);
    }
  }

  onEndOfAlgorithm(): void {
    this.debug(`custom data end: ${this.points} sentiment points, orders=${this.transactions.ordersCount}`);
  }
}
