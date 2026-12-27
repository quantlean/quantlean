// Insights without the framework's portfolio construction: emitting them by hand, reading the manager with JS predicates,
// active and expired ones, cancelling, grouping, scores after close, the generated-insight event, and what
// rebalancePortfolioOnInsightChanges does with a manual model. SPY and IBM, 2013-10-07 .. 2013-10-09.
export class InsightsWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private ibm!: QCSymbol;
  private lines: string[] = [];
  private generated = 0;
  private day = 0;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 9);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Hour).symbol;
    this.ibm = this.addEquity('IBM', Resolution.Hour).symbol;
    this.setPortfolioConstruction(new NullPortfolioConstructionModel());
    this.insightsGenerated.add((_s: unknown, e: GeneratedInsightsCollection) => {
      // Insights is a C# array: a JS array here
      if (this.generated === 0) this.lines.push(`event isArray=${Array.isArray(e.insights)} length=${e.insights.length} time=${e.dateTimeUtc.toISOString()}`);
      this.generated += e.insights.length;
    });
    this.schedule.on(this.dateRules.everyDay(this.spy), this.timeRules.at(10, 0), () => this.act());
  }

  private act(): void {
    this.day++;
    const utc = this.utcTime;
    if (this.day === 1) {
      const up = Insight.price(this.spy, TimeSpan.fromDays(1), InsightDirection.Up, 0.01, 0.8, 'manual', 0.5);
      const down = Insight.price(this.ibm, TimeSpan.fromHours(2), InsightDirection.Down);
      const flat = Insight.price(this.spy, TimeSpan.fromDays(5), InsightDirection.Flat);
      this.emitInsights(up, down);
      this.emitInsights(...Insight.group(flat, Insight.price(this.ibm, TimeSpan.fromDays(5), InsightDirection.Up)).toArray()); // group() returns an enumerable
      this.lines.push(`day1 emitted total=${this.insights.totalCount} active=${this.insights.getActiveInsights(utc).count} up=${up.magnitude}/${up.confidence}/${up.sourceModel}/${up.weight}/${up.period.totalDays} groupId=${flat.groupId != null} id=${typeof up.id}`);
      this.lines.push(`day1 bySymbol spy=${this.insights.getInsights((i: Insight) => i.symbol.equals(this.spy)).count} down=${this.insights.getInsights((i: Insight) => i.direction === InsightDirection.Down).count} hasActive=${this.insights.hasActiveInsights(this.spy, utc)}/${this.insights.hasActiveInsights(QCSymbol.create('MSFT', SecurityType.Equity, Market.USA), utc)}`);
    } else if (this.day === 2) {
      const active = [...this.insights.getActiveInsights(utc)].map((i) => `${i.symbol.value}:${InsightDirection[i.direction]}:${i.period.totalDays}`).sort();
      const expired = [...this.insights.getInsights((i: Insight) => i.isExpired(utc))].map((i) => `${i.symbol.value}:${InsightDirection[i.direction]}`).sort();
      this.lines.push(`day2 active=${active.join(',')} expired=${expired.join(',')} total=${this.insights.totalCount}`);
      const scored = [...this.insights.getInsights((i: Insight) => i.score.isFinalScore)].map((i) => `${i.symbol.value}:${InsightDirection[i.direction]}:dir=${i.score.direction.toFixed(2)}:mag=${i.score.magnitude.toFixed(2)}`).sort();
      this.lines.push(`day2 scored=${scored.join(',') || 'none'}`);
      this.insights.cancel([this.spy]);
      this.lines.push(`day2 afterCancel active=${[...this.insights.getActiveInsights(utc)].map((i) => i.symbol.value).sort().join(',')} spyClose=${[...this.insights.getInsights((i: Insight) => i.symbol.equals(this.spy))].map((i) => i.closeTimeUtc.toISOString().slice(0, 16)).sort().join('|')}`);
    } else {
      const removed = this.insights.removeExpiredInsights(utc);
      this.lines.push(`day3 removedExpired=${removed.count} left=${this.insights.totalCount} active=${this.insights.getActiveInsights(utc).count}`);
      this.insights.clear([this.spy, this.ibm]);
      this.lines.push(`day3 afterClear=${this.insights.totalCount}`);
    }
  }

  onEndOfAlgorithm(): void {
    for (const l of this.lines) this.debug(l);
    this.debug(`end generated=${this.generated} orders=${this.transactions.ordersCount}`);
  }
}
