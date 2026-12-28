// Modern TypeScript and JavaScript in a strategy, within the erasable syntax the project template type-checks: private
// fields and methods (#name), static blocks, `as const` objects in place of enums, `satisfies`, `override`, getters,
// optional chaining on proxies, Array.at, structuredClone and JSON.stringify of managed objects, WeakMap/WeakRef on
// proxies, Symbol.iterator destructuring of a managed collection, a generic helper over proxies, an abstract base with
// `declare`.
const Side = { Long: 'long', Short: 'short' } as const;
type Side = (typeof Side)[keyof typeof Side];
const Steps = { Entry: 1, Exit: 2 } as const;
type Steps = (typeof Steps)[keyof typeof Steps];
const LIMITS = { maxPositions: 2, weights: [0.5, 0.25] } as const;
type Config = { ticker: string; resolution: Resolution };

abstract class Base extends QCAlgorithm {
  declare protected readonly config: Config;
  protected abstract pick(): Config;
  protected describe(): string { return `base ${this.pick().ticker}`; }
}

export class ModernSyntaxWorkbench extends Base {
  static #instances = 0;
  static readonly tag: string;
  static { ModernSyntaxWorkbench.#instances++; (ModernSyntaxWorkbench as { tag: string }).tag = `built#${ModernSyntaxWorkbench.#instances}`; }
  #spy!: QCSymbol;
  #side: Side = Side.Long;
  #step: Steps = Steps.Entry;
  readonly #cache = new WeakMap<object, string>();
  #lines: string[] = [];
  #attempt(fn: () => unknown): string { try { return `ok:${fn()}`; } catch (e) { return `error:${String((e as Error).message).split('\n')[0].slice(0, 90)}`; } }
  get #ready(): boolean { return this.#spy != null; }

  protected override pick(): Config { return { ticker: 'SPY', resolution: Resolution.Minute } satisfies Config; }
  protected override describe(): string { return `${super.describe()} / ${ModernSyntaxWorkbench.tag}`; }

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    const cfg = this.pick();
    this.#spy = this.addEquity(cfg.ticker, cfg.resolution).symbol;
    const security = this.securities.get(this.#spy);
    this.#cache.set(security, 'cached');
    const [first, ...rest] = this.securities.values; // Symbol.iterator destructuring of a managed collection
    this.#lines.push(`setup ready=${this.#ready} side=${this.#side} step=${this.#step} describe=${this.describe()} weights=${LIMITS.weights.join('/')} first=${first.symbol.value} rest=${rest.length}`);
    this.#lines.push(`cache weakMap=${this.#cache.get(this.securities.get(this.#spy))} weakRef=${new WeakRef(security).deref() === security} optional=${this.securities.get(this.#spy)?.exchange?.hours?.timeZone != null} nullish=${(this.portfolio.get(this.#spy).averagePrice || null) ?? 'none'}`);
    this.#lines.push(`clone structured=${this.#attempt(() => typeof structuredClone(security))} json=${this.#attempt(() => JSON.stringify(this.#spy))} spread=${this.#attempt(() => Object.keys({ ...security }).length)} entries=${this.#attempt(() => Object.entries(security).length)} proto=${Object.getPrototypeOf(security)?.constructor?.name}`);
    const grouped = [this.#spy, QCSymbol.create('IBM', SecurityType.Equity, Market.USA)].reduce<Record<string, QCSymbol[]>>((acc, s) => { (acc[SecurityType[s.securityType]] ??= []).push(s); return acc; }, {});
    this.#lines.push(`groupBy=${Object.keys(grouped).join(',')}:${grouped.Equity?.length} at=${[this.#spy].at(-1)?.value} generic=${this.#firstOf([this.#spy], (s) => s.value)}`);
  }

  #firstOf<T, R>(items: readonly T[], f: (t: T) => R): R { return f(items[0]); }

  onData(data: Slice): void {
    if (this.#step === Steps.Entry && data.bars.containsKey(this.#spy) && this.time.getUTCHours() === 10) {
      this.#step = Steps.Exit;
      this.#side = Side.Short;
      this.marketOrder(this.#spy, -10);
    }
  }

  onEndOfAlgorithm(): void {
    for (const l of this.#lines) this.debug(l);
    this.debug(`end side=${this.#side} step=${this.#step} invested=${this.portfolio.invested} instances=${ModernSyntaxWorkbench.#instances} tag=${ModernSyntaxWorkbench.tag}`);
  }
}
