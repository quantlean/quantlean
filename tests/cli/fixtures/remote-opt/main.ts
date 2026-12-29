// Remote custom data under the optimizer: a large remote file (30,000 rows) and a dated one per day, both cached by LEAN in
// the workspace's cache folder that every backtest of the grid shares; each backtest counts the rows it parsed and the
// points it received, so a half-written cache file read by a parallel backtest would show as fewer rows.
const BASE = process.env.QC_TEST_API_BASE ?? 'http://127.0.0.1:1';
const iso = (d: Date) => d.toISOString().slice(0, 10);
let parsedBig = 0;
let parsedDaily = 0;

class BigCsv extends JsData {
  getSource(config: SubscriptionDataConfig, date: Date, isLiveMode: boolean): SubscriptionDataSource {
    return new SubscriptionDataSource(`${BASE}/big.csv?rows=30000`, SubscriptionTransportMedium.RemoteFile, FileFormat.Csv);
  }
  reader(config: SubscriptionDataConfig, line: string, date: Date, isLiveMode: boolean): BaseData {
    if (!line || line.startsWith('time')) return null!;
    parsedBig++;
    const [stamp, value] = line.split(',');
    const point = new BigCsv(); point.symbol = config.symbol; point.time = new Date(`${stamp}T00:00:00Z`); point.value = Number(value); return point;
  }
  defaultResolution(): Resolution { return Resolution.Daily; }
}

class DailyCsv extends JsData {
  getSource(config: SubscriptionDataConfig, date: Date, isLiveMode: boolean): SubscriptionDataSource {
    return new SubscriptionDataSource(`${BASE}/daily.csv?date=${iso(date)}`, SubscriptionTransportMedium.RemoteFile, FileFormat.Csv);
  }
  reader(config: SubscriptionDataConfig, line: string, date: Date, isLiveMode: boolean): BaseData {
    if (!line || line.startsWith('time')) return null!;
    parsedDaily++;
    const [stamp, value] = line.split(',');
    const point = new DailyCsv(); point.symbol = config.symbol; point.time = new Date(`${stamp}T00:00:00Z`); point.value = Number(value); return point;
  }
  defaultResolution(): Resolution { return Resolution.Daily; }
}

export class RemoteOpt extends QCAlgorithm {
  private spy!: QCSymbol;
  private big!: QCSymbol;
  private daily!: QCSymbol;
  private avg!: SimpleMovingAverage;
  private bigPoints = 0;
  private dailyPoints = 0;
  initialize(): void {
    this.setStartDate(2013, 10, 7); this.setEndDate(2013, 10, 11); this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.big = this.addData(BigCsv, 'BIG', Resolution.Daily).symbol;
    this.daily = this.addData(DailyCsv, 'DAILY', Resolution.Daily).symbol;
    this.avg = this.sma(this.spy, parseInt(this.getParameter('period') ?? '10'));
  }
  onData(data: Slice): void {
    if (data.containsKey(this.big)) this.bigPoints++;
    if (data.containsKey(this.daily)) this.dailyPoints++;
    if (!this.avg.isReady || !data.bars.containsKey(this.spy)) return;
    const price = data.bars.get(this.spy).close;
    if (price > this.avg.current.value && !this.portfolio.invested) this.setHoldings(this.spy, 1);
    else if (price < this.avg.current.value && this.portfolio.invested) this.liquidate();
  }
  onEndOfAlgorithm(): void { this.debug(`end parsedBig=${parsedBig} bigPoints=${this.bigPoints} parsedDaily=${parsedDaily} dailyPoints=${this.dailyPoints}`); }
}
