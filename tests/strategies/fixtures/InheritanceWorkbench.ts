// Inheritance the way users structure code: an exported abstract base strategy with shared behaviour and the concrete
// strategy on top (the loader must pick the leaf), framework models subclassed twice (JS over JS over managed) calling
// super at each level, a protected hook (determineTargetPercent) overridden with a Map result, and a managed base method
// reached through a JS middle class.

export abstract class BaseStrategy extends QCAlgorithm {
  protected readonly notes: string[] = [];
  protected barsSeen = 0;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 9);
    this.setCash(100000);
    this.universeSettings.resolution = Resolution.Minute;
    this.configure();
    this.notes.push(`configured by ${this.constructor.name}`);
  }

  protected abstract configure(): void;

  onData(data: Slice): void {
    this.barsSeen++;
  }

  onEndOfAlgorithm(): void {
    this.notes.push(`base end bars=${this.barsSeen}`);
  }
}

class MomentumAlpha extends AlphaModel {
  public updates = 0;
  protected readonly momentum = new Map<string, Momentum>();
  protected readonly period: number;
  constructor(period: number) { super(); this.period = period; this.name = `MomentumAlpha(${period})`; }

  update(algorithm: QCAlgorithm, data: Slice): Insight[] {
    this.updates++;
    const insights: Insight[] = [];
    if (algorithm.time.getUTCMinutes() !== 0) return insights;
    for (const [key, mom] of this.momentum) {
      if (mom.isReady && +mom !== 0) insights.push(Insight.price(algorithm.securities.get(key).symbol, TimeSpan.fromHours(2), +mom > 0 ? InsightDirection.Up : InsightDirection.Down));
    }
    return insights;
  }

  onSecuritiesChanged(algorithm: QCAlgorithm, changes: SecurityChanges): void {
    for (const s of changes.addedSecurities) this.momentum.set(s.symbol.toString(), algorithm.mom(s.symbol, this.period, Resolution.Minute));
  }
}

/** a JS subclass of a JS subclass: rebuilds what the parent emits with a confidence (Insight.confidence is read-only) and counts both levels */
class ConfidentMomentumAlpha extends MomentumAlpha {
  public decorated = 0;
  update(algorithm: QCAlgorithm, data: Slice): Insight[] {
    const insights = super.update(algorithm, data);
    this.decorated += insights.length;
    return insights.map((i) => Insight.price(i.symbol, i.period, i.direction, null, 0.75, this.name));
  }
}

/** overrides the protected hook of LEAN's equal weighting model: half weights, as a JS Map */
class HalfWeighting extends EqualWeightingPortfolioConstructionModel {
  public hookCalls = 0;
  protected determineTargetPercent(activeInsights: Iterable<Insight>): Map<Insight, number> {
    this.hookCalls++;
    const list = [...activeInsights];
    const result = new Map<Insight, number>();
    for (const insight of list) result.set(insight, (insight.direction === InsightDirection.Up ? 0.5 : -0.5) / Math.max(1, list.length));
    return result;
  }
}

/** a second JS level over it: createTargets reaches the managed base through the JS middle class */
class LoggedHalfWeighting extends HalfWeighting {
  public targetsSeen = 0;
  createTargets(algorithm: QCAlgorithm, insights: Insight[]): IPortfolioTarget[] {
    const targets = [...super.createTargets(algorithm, insights)];
    this.targetsSeen += targets.length;
    return targets;
  }
}

export class InheritanceWorkbench extends BaseStrategy {
  private alphaModel!: ConfidentMomentumAlpha;
  private pcm!: LoggedHalfWeighting;

  protected configure(): void {
    this.alphaModel = new ConfidentMomentumAlpha(30);
    this.pcm = new LoggedHalfWeighting();
    this.setUniverseSelection(new ManualUniverseSelectionModel([QCSymbol.create('SPY', SecurityType.Equity, Market.USA), QCSymbol.create('IBM', SecurityType.Equity, Market.USA)]));
    this.setAlpha(this.alphaModel);
    this.setPortfolioConstruction(this.pcm);
    this.setExecution(new ImmediateExecutionModel());
    this.notes.push(`configure ran, alpha=${this.alphaModel.name} isMomentum=${this.alphaModel instanceof MomentumAlpha} isAlphaModel=${this.alphaModel instanceof AlphaModel} pcmIsEqualWeighting=${this.pcm instanceof EqualWeightingPortfolioConstructionModel}`);
  }

  onData(data: Slice): void {
    super.onData(data);
  }

  onEndOfAlgorithm(): void {
    super.onEndOfAlgorithm();
    const weights = [...this.portfolio.values].filter((h) => h.invested).map((h) => `${h.symbol.value}=${(h.holdingsValue / this.portfolio.totalPortfolioValue).toFixed(2)}`).sort().join(',');
    this.debug(`end notes=${this.notes.join(' | ')} updates=${this.alphaModel.updates} decorated=${this.alphaModel.decorated} hookCalls=${this.pcm.hookCalls} targetsSeen=${this.pcm.targetsSeen} insights=${this.insights.totalCount} weights=${weights} orders=${this.transactions.ordersCount}`);
  }
}
