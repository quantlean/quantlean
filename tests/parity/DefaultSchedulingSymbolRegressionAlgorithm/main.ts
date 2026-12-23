// Port of Algorithm.Python/DefaultSchedulingSymbolRegressionAlgorithm.py
export class DefaultSchedulingSymbolRegressionAlgorithm extends QCAlgorithm {
  private implicitChecked = false;
  private explicitChecked = false;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);

    // implicitly figured usa equity
    this.schedule.on(this.dateRules.tomorrow, this.timeRules.afterMarketOpen('AAPL'), () => this.implicitCheck());

    // picked up from cache
    this.addIndex('SPX');
    this.schedule.on(this.dateRules.tomorrow, this.timeRules.beforeMarketClose('SPX', 0, true), () => this.explicitCheck());
  }

  private implicitCheck(): void {
    this.implicitChecked = true;
    if (!this.isTimeOfDay(9, 30)) throw new RegressionTestException(`Unexpected time of day ${this.time.toISOString()}`);
  }

  private explicitCheck(): void {
    this.explicitChecked = true;
    if (!this.isTimeOfDay(16, 15)) throw new RegressionTestException(`Unexpected time of day ${this.time.toISOString()}`);
  }

  /** algorithm time comes as a JS Date whose UTC fields hold the LEAN wall clock */
  private isTimeOfDay(hour: number, minute: number): boolean {
    const t = this.time;
    return t.getUTCHours() === hour && t.getUTCMinutes() === minute && t.getUTCSeconds() === 0;
  }

  onEndOfAlgorithm(): void {
    if (!this.explicitChecked || !this.implicitChecked) throw new RegressionTestException('Failed to run expected checks!');
  }
}
