// A throw inside user code that the engine calls from its own loops: a fee model, an alpha model, a custom data reader (one
// bad row), a universe selector, a security initializer, a benchmark function. Which one throws is the `throwIn` parameter;
// the test reads how the engine reports it (a runtime error with the TypeScript location, or a logged and skipped row).
class ExplodingFeeModel extends FeeModel {
  getOrderFee(parameters: OrderFeeParameters): OrderFee {
    throw new Error('boom in fee model');
  }
}

class ExplodingAlpha extends AlphaModel {
  update(algorithm: QCAlgorithm, data: Slice): Insight[] {
    throw new Error('boom in alpha model');
  }
}

class RowData extends JsData {
  declare level: number;
  getSource(config: SubscriptionDataConfig, date: Date, isLiveMode: boolean): SubscriptionDataSource {
    return new SubscriptionDataSource('rows/levels.csv', SubscriptionTransportMedium.ObjectStore, FileFormat.Csv);
  }
  reader(config: SubscriptionDataConfig, line: string, date: Date, isLiveMode: boolean): BaseData {
    if (!line || line.startsWith('date')) return null!;
    const [day, level] = line.split(',');
    if (level === 'bad') throw new Error(`boom in reader at ${day}`);
    const point = new RowData();
    point.symbol = config.symbol;
    point.time = new Date(`${day}T00:00:00Z`);
    point.endTime = new Date(point.time.getTime() + 24 * 3600 * 1000);
    point.level = Number(level);
    point.value = point.level;
    return point;
  }
}

export class ModelErrorsWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private site = '';
  private rows: string[] = [];

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 9);
    this.setCash(100000);
    this.site = this.getParameter('throwIn', 'none');
    if (this.site === 'initializer') this.setSecurityInitializer((security: Security) => { throw new Error(`boom in security initializer for ${security.symbol.value}`); });
    this.spy = this.addEquity('SPY', Resolution.Hour).symbol;
    if (this.site === 'fee') this.securities.get(this.spy).setFeeModel(new ExplodingFeeModel());
    if (this.site === 'alpha') this.setAlpha(new ExplodingAlpha());
    if (this.site === 'benchmark') this.setBenchmark((time: Date) => { throw new Error('boom in benchmark'); });
    if (this.site === 'selector') this.addUniverse((coarse: Enumerable<Fundamental>) => { throw new Error('boom in universe selector'); });
    if (this.site === 'reader') {
      this.objectStore.save('rows/levels.csv', 'date,level\n2013-10-06,1\n2013-10-07,bad\n2013-10-08,3\n2013-10-09,4\n');
      this.addData(RowData, 'ROWS', Resolution.Daily);
    }
  }

  onData(data: Slice): void {
    for (const point of data.get(RowData).values) this.rows.push(`${point.endTime.toISOString().slice(0, 10)}=${(point as RowData).level}`);
    if (!this.portfolio.invested && this.time.getUTCHours() === 10) this.marketOrder(this.spy, 10);
  }

  onEndOfAlgorithm(): void {
    this.debug(`end site=${this.site} rows=${this.rows.join(',') || 'none'} invested=${this.portfolio.invested}`);
  }
}
