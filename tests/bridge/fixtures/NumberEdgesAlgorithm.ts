// Numbers at the edge of what a decimal holds (NaN, Infinity, 1e30) handed to members with a string or double overload: the
// binder must pick the overload that takes them (Debug(double), Log(string) as text), not fail on the decimal cast; plot(NaN)
// then meets LEAN's own refusal of a non-finite value, as a C# algorithm does.
import * as fs from 'node:fs';

export class NumberEdgesAlgorithm extends QCAlgorithm {
  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    this.addEquity('SPY', Resolution.Minute);
    const lines: string[] = [];
    const attempt = (label: string, fn: () => unknown) => {
      try {
        const result = fn();
        lines.push(`${label}: ok${result === undefined ? '' : ` ${String(result)}`}`);
      } catch (e: any) {
        lines.push(`${label}: ${String(e?.message ?? e).split('\n')[0]}`);
      }
    };
    attempt('debug(NaN)', () => this.debug(NaN));
    attempt('debug(Infinity)', () => this.debug(Infinity));
    attempt('debug(-Infinity)', () => this.debug(-Infinity));
    attempt('debug(1e30)', () => this.debug(1e30));
    attempt('log(NaN)', () => this.log(NaN as any));
    attempt('log(1e30)', () => this.log(1e30 as any));
    attempt('log(Number.MAX_VALUE)', () => this.log(Number.MAX_VALUE as any));
    attempt('plot(NaN)', () => this.plot('Edges', 'nan', NaN));
    attempt('setRuntimeStatistic(1e30)', () => this.setRuntimeStatistic('big', 1e30));
    attempt('timeRules.every(5)', () => this.timeRules.every(5 as any).toString());
    attempt('TimeSpan.fromMinutes(1e30)', () => TimeSpan.fromMinutes(1e30).toString());
    fs.writeFileSync(process.env.QC_NUMBER_EDGES_OUT!, lines.join('\n'));
  }
}
