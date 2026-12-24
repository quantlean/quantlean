// A local library (added with `quantlean library add . ./lib/trading-utils`): TypeScript is fine, the loader transpiles it.
export const pctChange = (from: number, to: number): number => (to - from) / from;

export class Streak {
  up = 0;
  down = 0;
  count = 0;

  push(change: number): void {
    this.count++;
    if (change > 0) { this.up++; this.down = 0; }
    else if (change < 0) { this.down++; this.up = 0; }
  }
}
