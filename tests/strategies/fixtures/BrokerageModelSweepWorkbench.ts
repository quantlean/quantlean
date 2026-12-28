// Every brokerage model the manifest lists as a global is constructed (with the margin account type where the constructor
// takes one), asked every query of IBrokerageModel for the equity and a market order (fee, fill, slippage, buying power,
// settlement, margin interest, shortable provider, leverage, benchmark, can-submit, can-execute, can-update with their out
// message), then installed with setBrokerageModel so the security's models are swapped by the engine; the installed fee
// model must be the one the brokerage model answers with.
import manifest from '../../../api-manifest.json';

type ManifestType = { fullName: string; name: string; kind: string; interfaces?: { n: string }[]; ctors?: { params: { name: string; type: { n?: string }; optional?: boolean }[]; protected?: boolean }[] };
const m = manifest as { globals: { name: string; fullName: string }[]; types: ManifestType[] };
const globalNames = new Set(m.globals.map((g) => g.fullName));
const BRIDGE_ERROR = /is not a function|Cannot read properties|is not a member|No overload|cannot be converted|could not be converted|Unable to cast|handle|undefined is not|Marshal|MemberResolver/i;

export class BrokerageModelSweepWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private rows: string[] = [];
  private failed: string[] = [];

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(1_000_000);
    const security = this.addEquity('SPY', Resolution.Minute);
    this.spy = security.symbol;
    const order = new MarketOrder(this.spy, 1, this.utcTime, '');
    const limit = new LimitOrder(this.spy, 1, 100, this.utcTime, '');
    const update = new UpdateOrderRequest(this.utcTime, 1, new UpdateOrderFields());
    const models = m.types.filter((t) => t.kind === 'class' && globalNames.has(t.fullName) && !/Python/.test(t.name) && (t.interfaces ?? []).some((i) => i.n === 'QuantConnect.Brokerages.IBrokerageModel')).sort((a, b) => a.name.localeCompare(b.name));
    for (const t of models) {
      const ctor = (t.ctors ?? []).filter((c) => !c.protected).map((c) => c.params.filter((p) => !p.optional)).sort((a, b) => a.length - b.length)[0];
      if (!ctor || ctor.some((p) => p.type.n !== 'QuantConnect.AccountType')) { this.failed.push(`skipped ${t.name}: constructor wants ${ctor?.map((p) => p.type.n).join(',')}`); continue; }
      const parts: string[] = [];
      const ask = (label: string, fn: () => unknown) => {
        try { parts.push(`${label}=${fn()}`); } catch (e) {
          const message = String((e as Error).message).split('\n')[0];
          parts.push(`${label}=!`);
          this.failed.push(`${BRIDGE_ERROR.test(message) ? 'bridge' : 'lean'} ${t.name}.${label}: ${message.slice(0, 120)}`);
        }
      };
      try {
        const cls = (globalThis as unknown as Record<string, new (...a: unknown[]) => IBrokerageModel>)[t.name];
        const takesAccountType = (t.ctors ?? []).some((c) => c.params.some((p) => p.type.n === 'QuantConnect.AccountType'));
        let model: IBrokerageModel;
        try { model = takesAccountType ? new cls(AccountType.Margin) : new cls(); } catch (e) {
          if (!/margin/i.test(String((e as Error).message))) throw e;
          model = new cls(AccountType.Cash); // a cash-only brokerage says so in LEAN's words; the sweep goes on with a cash account
        }
        ask('account', () => AccountType[model.accountType]);
        ask('fee', () => model.getFeeModel(security).constructor.name);
        ask('fill', () => model.getFillModel(security).constructor.name);
        ask('slippage', () => model.getSlippageModel(security).constructor.name);
        ask('buyingPower', () => model.getBuyingPowerModel(security).constructor.name);
        ask('settlement', () => model.getSettlementModel(security).constructor.name);
        ask('interest', () => model.getMarginInterestRateModel(security).constructor.name);
        ask('shortable', () => model.getShortableProvider(security).constructor.name);
        ask('leverage', () => model.getLeverage(security));
        ask('requiredFree', () => model.requiredFreeBuyingPowerPercent);
        ask('benchmark', () => model.getBenchmark(this.securities).constructor.name);
        ask('submit', () => { const [ok, message] = model.canSubmitOrder(security, order, null); return `${ok}${message ? ':' + message.code : ''}`; });
        ask('submitLimit', () => { const [ok, message] = model.canSubmitOrder(security, limit, null); return `${ok}${message ? ':' + message.code : ''}`; });
        ask('execute', () => model.canExecuteOrder(security, order));
        ask('update', () => { const [ok, message] = model.canUpdateOrder(security, limit, update, null); return `${ok}${message ? ':' + message.code : ''}`; });
        ask('defaultMarkets', () => model.defaultMarkets.count);
        // installed: the engine swaps the security's models through the brokerage model
        ask('install', () => { this.setBrokerageModel(model); return true; });
        ask('installedFee', () => `${security.feeModel.constructor.name}:${this.brokerageModel.constructor.name === t.name}`);
        this.rows.push(`${t.name} ${parts.join(' ')}`);
      } catch (e) {
        const message = String((e as Error).message).split('\n')[0];
        this.failed.push(`${BRIDGE_ERROR.test(message) ? 'bridge' : 'lean'} ${t.name}: ${message.slice(0, 140)}`);
      }
    }
    this.setBrokerageModel(BrokerageName.Default, AccountType.Margin);
  }

  onEndOfAlgorithm(): void {
    for (const r of this.rows) this.debug(`row ${r}`);
    for (const f of this.failed) this.debug(f);
    const installedMismatch = this.rows.filter((r) => / install=true/.test(r)).filter((r) => { const fee = /\bfee=(\w+)/.exec(r)?.[1]; const installed = /installedFee=(\w+):(\w+)/.exec(r); return !installed || installed[1] !== fee || installed[2] !== 'true'; }).length;
    this.debug(`end models=${this.rows.length} failed=${this.failed.filter((f) => !f.startsWith('skipped')).length} skipped=${this.failed.filter((f) => f.startsWith('skipped')).length} bridge=${this.failed.filter((f) => f.startsWith('bridge')).length} installedMismatch=${installedMismatch} submitRefused=${this.rows.filter((r) => / submit=false/.test(r)).length}`);
  }
}
