// The overload matrix probe: for every group of overloads a JS call cannot tell apart by argument kinds
// (tests/bridge/overload-matrix.json, from scripts/overload-matrix.mjs), asks the bridge which overload a call with
// sample arguments of those kinds would bind (bridge.bind, a dry run of MemberResolver.TryBind in strict mode) and
// writes the answers, ties and unbound calls to the file named by the `out` parameter. The test compares them with
// tests/bridge/overload-bindings.json.
import * as fs from 'node:fs';

type Group = { type: string; member: string; arity: number; jsSignature: string; hints: Record<string, { enum?: string; value?: number; elements?: string[] }>; overloads: string[] };
type Outcome = { type: string; member: string; arity: number; jsSignature: string; args: string; bound?: string; tie?: string; unbound?: string; error?: string };

export class OverloadMatrixAlgorithm extends QCAlgorithm {
  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    const spy = this.addEquity('SPY', Resolution.Minute).symbol; // a TradeBar subscription
    this.addForex('EURUSD', Resolution.Minute); // a QuoteBar subscription
    const bridge = (Lean as any).bridge;
    const groups: Group[] = JSON.parse(fs.readFileSync(this.getParameter('matrix'), 'utf8')).groups;
    const only = this.getParameter('only', '');
    const outcomes: Outcome[] = [];
    const sma = this.sma(spy, 5);

    const describe = (v: any): string => {
      if (v === null) return 'null';
      if (typeof v === 'function') return 'function';
      if (Array.isArray(v)) return `[${v.map(describe).join(', ')}]`;
      if (v instanceof Date) return 'Date';
      if (typeof v === 'object') return v.constructor?.name ?? 'object';
      return JSON.stringify(v);
    };

    /** the sample values a JS caller would pass for a kind (several when the kind has common spellings) */
    const samples = (kind: string, hint: { enum?: string; value?: number; elements?: string[] } | undefined, variant: number): any => {
      const base = kind.endsWith('?') ? kind.slice(0, -1) : kind;
      switch (base) {
        case 'number': return variant === 1 ? 10.5 : 10;
        case 'number(enum)': return hint?.value ?? 0;
        case 'string': return 'SPY';
        case 'string|Symbol': return variant === 2 ? 'SPY' : spy;
        case 'boolean': return true;
        case 'date': return new Date(2013, 9, 7);
        case 'timespan': return TimeSpan.fromMinutes(1);
        case 'type': return TradeBar;
        case 'any': return 1;
        case 'function': return () => undefined;
        case 'object': return {};
        case 'sequence': {
          const elements = hint?.elements ?? [];
          if (elements.includes('QuantConnect.Symbol')) return [spy];
          if (elements.includes('System.String')) return ['SPY'];
          if (elements.some((e) => e.startsWith('System.Int') || e === 'System.Decimal' || e === 'System.Double')) return [1, 2];
          if (elements.includes('QuantConnect.Securities.Security')) return [this.securities.get(spy)];
          if (elements.includes('QuantConnect.Data.Slice')) return [];
          return [];
        }
      }
      if (base.startsWith('proxy:')) {
        const name = base.slice(6);
        if (name === 'QuantConnect.Data.UniverseSelection.UniverseSettings') return this.universeSettings;
        if (name.startsWith('QuantConnect.Indicators.IndicatorBase')) return sma;
        if (name === 'QuantConnect.Securities.Security') return this.securities.get(spy);
        if (name === 'QuantConnect.Securities.SecurityHolding') return this.portfolio.get(spy);
        if (name === 'QuantConnect.Data.Market.TradeBar') return new TradeBar();
        if (name === 'QuantConnect.Data.Slice') return null;
        if (name === 'QuantConnect.Algorithm.QCAlgorithm' || name === 'QuantConnect.Interfaces.IAlgorithm') return this;
        return null; // null fits every reference type: a tie between proxy types at this position is expected
      }
      if (base.startsWith('generic:')) return 1;
      return null;
    };

    for (const group of groups) {
      if (only && !`${group.type}.${group.member}`.includes(only)) continue;
      const kinds = group.jsSignature === '' ? [] : group.jsSignature.split(', ');
      const variants = [0];
      if (kinds.some((k) => k.startsWith('number') && !k.startsWith('number(enum)'))) variants.push(1);
      if (kinds.includes('string|Symbol')) variants.push(2);
      for (const variant of variants) {
        const args = kinds.map((k, i) => samples(k, group.hints[String(i)], variant));
        const isAlgorithm = group.type === 'QuantConnect.Algorithm.QCAlgorithm';
        const target = isAlgorithm ? this : lookup(group.type);
        const outcome: Outcome = { type: group.type, member: group.member, arity: group.arity, jsSignature: group.jsSignature, args: describe(args) };
        if (/`\d+$/.test(group.type)) {
          outcome.bound = '(skipped: open generic type, no instance to bind against)';
        } else if (target === null) {
          outcome.error = 'no proxy class for the type';
        } else {
          try {
            outcome.bound = bridge.bind(target, group.member, args, { strict: true, isStatic: false });
          } catch (e: any) {
            const message = String(e?.message ?? e);
            if (message.includes('Ambiguous call')) outcome.tie = message;
            else if (message.includes('No overload') && variant === 1) outcome.bound = '(no overload takes a fraction at an integer position)';
            else if (message.includes('No overload')) outcome.unbound = message.split('\n')[0];
            else outcome.error = message.split('\n')[0];
          }
        }
        outcomes.push(outcome);
      }
    }
    fs.writeFileSync(this.getParameter('out'), JSON.stringify(outcomes, null, 1) + '\n');
    this.quit('overload matrix written');

    function lookup(fullName: string): any {
      try {
        return (Lean as any).type(fullName) ?? null;
      } catch {
        return null;
      }
    }
  }
}
