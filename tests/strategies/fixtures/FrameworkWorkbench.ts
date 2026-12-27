// The Algorithm Framework with every model written in TypeScript: a universe selection model, an alpha model with
// per-symbol state, a portfolio construction model, a risk model and an execution model, plus the insight collection
// and the framework's own events. Logs the counts the test checks.

class WeeklyUniverse extends UniverseSelectionModel {
  private calls = 0;
  constructor() { super(); }

  createUniverses(algorithm: QCAlgorithm): Universe[] {
    this.calls++;
    const symbols = ['SPY', 'IBM', 'BAC'].map((t) => QCSymbol.create(t, SecurityType.Equity, Market.USA));
    // LEAN's manual model builds the universe object; this model decides what goes in
    return [...new ManualUniverseSelectionModel(symbols).createUniverses(algorithm)];
  }
}

class MomentumAlpha extends AlphaModel {
  private readonly state = new Map<string, { symbol: QCSymbol; mom: Momentum; emitted: number }>();
  public updates = 0;
  public insightsEmitted = 0;
  private readonly period: number;

  constructor(period: number) {
    super();
    this.period = period;
    this.name = `MomentumAlpha(${period})`;
  }

  update(algorithm: QCAlgorithm, data: Slice): Insight[] {
    this.updates++;
    const insights: Insight[] = [];
    if (algorithm.isWarmingUp) return insights;
    for (const entry of this.state.values()) {
      if (!entry.mom.isReady || !data.bars.containsKey(entry.symbol)) continue;
      const direction = entry.mom.current.value > 0 ? InsightDirection.Up : entry.mom.current.value < 0 ? InsightDirection.Down : InsightDirection.Flat;
      if (direction === InsightDirection.Flat) continue;
      if (algorithm.time.getUTCMinutes() % 30 !== 0) continue;
      insights.push(Insight.price(entry.symbol, TimeSpan.fromMinutes(60), direction, 0.001, 0.6, this.name, 0.5));
      entry.emitted++;
      this.insightsEmitted++;
    }
    return insights;
  }

  onSecuritiesChanged(algorithm: QCAlgorithm, changes: SecurityChanges): void {
    for (const security of changes.addedSecurities) {
      const mom = algorithm.mom(security.symbol, this.period, Resolution.Minute);
      algorithm.warmUpIndicator(security.symbol, mom, Resolution.Minute);
      this.state.set(security.symbol.toString(), { symbol: security.symbol, mom, emitted: 0 });
    }
    for (const security of changes.removedSecurities) this.state.delete(security.symbol.toString());
    algorithm.debug(`alpha securities changed: +${changes.addedSecurities.count} -${changes.removedSecurities.count} tracked=${this.state.size}`);
  }
}

class CappedEqualWeight extends PortfolioConstructionModel {
  public calls = 0;
  private readonly maxWeight: number;
  constructor(maxWeight: number) { super(); this.maxWeight = maxWeight; }

  createTargets(algorithm: QCAlgorithm, insights: Insight[]): IPortfolioTarget[] {
    this.calls++;
    const active = algorithm.insights.getActiveInsights(algorithm.utcTime).toArray();
    if (active.length === 0) return [];
    const weight = Math.min(this.maxWeight, 1 / active.length);
    const targets: IPortfolioTarget[] = [];
    const seen = new Set<string>();
    for (const insight of active) {
      const key = insight.symbol.toString();
      if (seen.has(key)) continue;
      seen.add(key);
      const sign = insight.direction === InsightDirection.Up ? 1 : insight.direction === InsightDirection.Down ? -1 : 0;
      const target = PortfolioTarget.percent(algorithm, insight.symbol, sign * weight);
      if (target) targets.push(target);
    }
    // flatten what is held but no longer wanted
    for (const holding of algorithm.portfolio.values) {
      if (holding.invested && !seen.has(holding.symbol.toString())) targets.push(new PortfolioTarget(holding.symbol, 0));
    }
    return targets;
  }
}

class DrawdownGuard extends RiskManagementModel {
  public triggered = 0;
  private readonly maxLoss: number;
  constructor(maxLoss: number) { super(); this.maxLoss = maxLoss; }

  manageRisk(algorithm: QCAlgorithm, targets: IPortfolioTarget[]): IPortfolioTarget[] {
    const out: IPortfolioTarget[] = [];
    for (const kvp of algorithm.securities) {
      const security = kvp.value;
      if (!security.invested) continue;
      const pnl = security.holdings.unrealizedProfitPercent;
      if (pnl < -this.maxLoss) {
        this.triggered++;
        out.push(new PortfolioTarget(security.symbol, 0));
      }
    }
    return out;
  }
}

class ThrottledExecution extends ExecutionModel {
  private readonly pending = new PortfolioTargetCollection();
  public orders = 0;

  execute(algorithm: QCAlgorithm, targets: IPortfolioTarget[]): void {
    this.pending.addRange(targets);
    if (this.pending.count === 0) return;
    for (const target of this.pending.orderByMarginImpact(algorithm)) {
      const security = algorithm.securities.get(target.symbol);
      const quantity = OrderSizing.getUnorderedQuantity(algorithm, target, security, true);
      if (quantity !== 0) {
        algorithm.marketOrder(security.symbol, quantity, false, 'throttled');
        this.orders++;
      }
    }
    this.pending.clearFulfilled(algorithm);
  }

  onSecuritiesChanged(algorithm: QCAlgorithm, changes: SecurityChanges): void {
    for (const removed of changes.removedSecurities) this.pending.remove(removed.symbol);
  }
}

export class FrameworkWorkbench extends QCAlgorithm {
  private alphaModel!: MomentumAlpha; // `alpha` is a QCAlgorithm property
  private pcm!: CappedEqualWeight;
  private risk!: DrawdownGuard;
  private executionModel!: ThrottledExecution; // `execution` is a QCAlgorithm property
  private insightsSeen = 0;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.universeSettings.resolution = Resolution.Minute;
    this.settings.rebalancePortfolioOnInsightChanges = true;
    this.settings.rebalancePortfolioOnSecurityChanges = false;

    this.alphaModel = new MomentumAlpha(30);
    this.pcm = new CappedEqualWeight(0.4);
    this.risk = new DrawdownGuard(0.02);
    this.executionModel = new ThrottledExecution();
    this.setUniverseSelection(new WeeklyUniverse());
    this.setAlpha(this.alphaModel);
    this.setPortfolioConstruction(this.pcm);
    this.addRiskManagement(this.risk);
    this.setExecution(this.executionModel);
    this.setWarmUp(TimeSpan.fromMinutes(60));

    // Insights is an Insight[]: a JS array on this side
    this.insightsGenerated.add((_algorithm: any, collection: GeneratedInsightsCollection) => { this.insightsSeen += collection.insights.length; });
  }

  onEndOfAlgorithm(): void {
    const active = this.insights.getActiveInsights(this.utcTime).count;
    this.debug(`end alphaUpdates=${this.alphaModel.updates} emitted=${this.alphaModel.insightsEmitted} seen=${this.insightsSeen} total=${this.insights.totalCount} active=${active} pcmCalls=${this.pcm.calls} riskTriggered=${this.risk.triggered} executionOrders=${this.executionModel.orders} orders=${this.transactions.ordersCount} securities=${this.securities.count} invested=${this.portfolio.invested}`);
  }
}
