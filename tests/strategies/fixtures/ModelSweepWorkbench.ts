// Every security model implementation the manifest lists as a global (fee, fill, slippage, buying power, settlement, price
// variation, margin interest rate, data filter) is constructed with manifest-derived arguments and assigned to the security,
// one model per minute; a small market order after each assignment makes the engine call the model during the fill. The
// model must read back as the type that was assigned and the order must reach a terminal state.
import manifest from '../../../api-manifest.json';

type TypeRef = { n?: string; a?: TypeRef[] };
type Param = { name: string; type: TypeRef; optional?: boolean };
type ManifestType = { fullName: string; name: string; ns: string; kind: string; base?: { n: string }; interfaces?: { n: string }[]; ctors?: { params: Param[]; protected?: boolean }[]; values?: Record<string, number> };
const m = manifest as { globals: { name: string; fullName: string }[]; types: ManifestType[] };
const byFullName = new Map(m.types.map((t) => [t.fullName, t]));
const globalNames = new Set(m.globals.map((g) => g.fullName));
const SLOTS: [string, string][] = [
  ['feeModel', 'QuantConnect.Orders.Fees.IFeeModel'],
  ['fillModel', 'QuantConnect.Orders.Fills.IFillModel'],
  ['slippageModel', 'QuantConnect.Orders.Slippage.ISlippageModel'],
  ['buyingPowerModel', 'QuantConnect.Securities.IBuyingPowerModel'],
  ['settlementModel', 'QuantConnect.Securities.ISettlementModel'],
  ['priceVariationModel', 'QuantConnect.Securities.IPriceVariationModel'],
  ['marginInterestRateModel', 'QuantConnect.Securities.IMarginInterestRateModel'],
  ['dataFilter', 'QuantConnect.Securities.Interfaces.ISecurityDataFilter'],
];
const BRIDGE_ERROR = /is not a function|Cannot read properties|is not a member|No overload|cannot be converted|could not be converted|Unable to cast|InvalidCast|handle|undefined is not|Marshal|MemberResolver/i;

export class ModelSweepWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private queue: { slot: string; type: ManifestType }[] = [];
  private pending: { slot: string; type: string; ticket: OrderTicket; assigned: string } | null = null;
  private rows: string[] = [];
  private failed: string[] = [];
  private skipped: string[] = [];
  private original = new Map<string, unknown>();

  private argumentFor(p: Param): unknown {
    const n = p.type.n === 'System.Nullable`1' ? p.type.a![0].n : p.type.n;
    switch (n) {
      case 'System.String': return 'USD';
      case 'System.Int32': case 'System.Int64': return 2;
      case 'System.Decimal': case 'System.Double': case 'System.Single': return /leverage|requiredFreeBuyingPowerPercent/i.test(p.name) ? 2 : /fee/i.test(p.name) ? 1 : 0.01;
      case 'System.Boolean': return true;
      case 'System.TimeSpan': return TimeSpan.fromDays(1);
      case 'QuantConnect.Securities.Security': return this.securities.get(this.spy);
    }
    const t = byFullName.get(n ?? '');
    if (t?.kind === 'enum' && t.values) return (globalThis as unknown as Record<string, Record<string, unknown>>)[t.name]?.[Object.keys(t.values)[0]];
    return undefined;
  }

  private preflight(slot: string, model: unknown, bar: TradeBar): void {
    const security = this.securities.get(this.spy);
    const order = new MarketOrder(this.spy, 1, this.utcTime, '');
    switch (slot) {
      case 'feeModel': {
        const fee = (model as IFeeModel).getOrderFee(new OrderFeeParameters(security, order));
        // a fee in a currency the cash book lacks ends the algorithm inside the fill in LEAN; the sweep records it instead
        if (fee.value.amount !== 0 && !this.portfolio.cashBook.containsKey(fee.value.currency)) throw new Error(`fee in ${fee.value.currency}, which the cash book lacks`);
        break;
      }
      case 'slippageModel': (model as ISlippageModel).getSlippageApproximation(security, order); break;
      case 'buyingPowerModel': (model as IBuyingPowerModel).getInitialMarginRequirement(new InitialMarginParameters(security, 1)); (model as IBuyingPowerModel).getLeverage(security); (model as IBuyingPowerModel).hasSufficientBuyingPowerForOrder(new HasSufficientBuyingPowerForOrderParameters(this.portfolio, security, order)); break;
      case 'priceVariationModel': (model as IPriceVariationModel).getMinimumPriceVariation(new GetMinimumPriceVariationParameters(security, bar.close)); break;
      case 'marginInterestRateModel': (model as IMarginInterestRateModel).applyMarginInterestRate(new MarginInterestRateParameters(security, this.utcTime)); break;
      case 'dataFilter': (model as ISecurityDataFilter).filter(security, bar); break;
    }
  }

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(1_000_000);
    const security = this.addEquity('SPY', Resolution.Minute);
    this.spy = security.symbol;
    for (const [slot, iface] of SLOTS) {
      this.original.set(slot, (security as unknown as Record<string, unknown>)[slot]);
      for (const t of m.types) {
        if (t.kind !== 'class' || !globalNames.has(t.fullName) || /PythonWrapper|Python/.test(t.name)) continue;
        const implementsIt = (t.interfaces ?? []).some((i) => i.n === iface) || t.base?.n === iface;
        if (!implementsIt) continue;
        this.queue.push({ slot, type: t });
      }
    }
    this.debug(`queue ${this.queue.length} models over ${SLOTS.length} slots`);
  }

  onData(data: Slice): void {
    if (!data.bars.containsKey(this.spy)) return;
    const security = this.securities.get(this.spy) as unknown as Record<string, unknown>;
    if (this.pending) {
      const { slot, type, ticket, assigned } = this.pending;
      this.rows.push(`${slot}=${type}: readBack=${assigned} order=${OrderStatus[ticket.status]} fee=${ticket.quantityFilled ? Math.round(ticket.orderEvents.toArray().reduce((s, e) => s + e.orderFee.value.amount, 0) * 100) / 100 : '-'}`);
      security[slot] = this.original.get(slot); // back to the default before the next model
      this.pending = null;
    }
    const next = this.queue.shift();
    if (!next) return;
    const ctors = (next.type.ctors ?? []).filter((c) => !c.protected).map((c) => c.params.filter((p) => !p.optional)).sort((a, b) => a.length - b.length);
    const required = ctors.find((ps) => ps.every((p) => this.argumentFor(p) !== undefined));
    if (!required) { this.skipped.push(`${next.slot}=${next.type.name}`); return; }
    try {
      const cls = (globalThis as unknown as Record<string, new (...a: unknown[]) => unknown>)[next.type.name];
      const model = new cls(...required.map((p) => this.argumentFor(p)));
      // a model made for another asset class refuses an equity in LEAN's words; asked directly first, so that the refusal
      // is recorded instead of ending the algorithm from inside the transaction handler
      this.preflight(next.slot, model, data.bars.get(this.spy));
      security[next.slot] = model;
      const assigned = (security[next.slot] as object)?.constructor?.name ?? 'undefined';
      const ticket = this.marketOrder(this.spy, 1, false, `${next.slot}=${next.type.name}`);
      this.pending = { slot: next.slot, type: next.type.name, ticket, assigned };
    } catch (e) {
      const message = String((e as Error).message).split('\n')[0];
      this.failed.push(`${BRIDGE_ERROR.test(message) ? 'bridge' : 'lean'} ${next.slot}=${next.type.name}: ${message.slice(0, 140)}`);
      security[next.slot] = this.original.get(next.slot);
    }
  }

  onEndOfAlgorithm(): void {
    for (const r of this.rows) this.debug(`row ${r}`);
    for (const f of this.failed) this.debug(f);
    this.debug(`skipped ${this.skipped.join(' ')}`);
    const mismatched = this.rows.filter((r) => { const [left, right] = r.split(': readBack='); return !right.startsWith(left.split('=')[1]); });
    this.debug(`end rows=${this.rows.length} failed=${this.failed.length} skipped=${this.skipped.length} left=${this.queue.length} readBackMismatch=${mismatched.length} filled=${this.rows.filter((r) => / order=Filled/.test(r)).length} invalid=${this.rows.filter((r) => / order=Invalid/.test(r)).length} holdings=${this.portfolio.get(this.spy).quantity}`);
  }
}
