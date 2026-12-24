import type { Signal } from './types.js'; // a .js extension pointing at a .ts file (TypeScript convention) also resolves
import { Ema } from '../util/ema';

export class SignalEngine {
  private readonly fast: Ema;
  private readonly slow: Ema;
  private wasAbove: boolean | null = null;

  constructor(fastPeriod: number, slowPeriod: number) {
    this.fast = new Ema(fastPeriod);
    this.slow = new Ema(slowPeriod);
  }

  update(price: number): Signal {
    const f = this.fast.update(price);
    const s = this.slow.update(price);
    if (!this.fast.ready || !this.slow.ready) return 'hold';
    const above = f > s;
    const signal: Signal = this.wasAbove === null || this.wasAbove === above ? 'hold' : above ? 'buy' : 'sell';
    this.wasAbove = above;
    return signal;
  }
}
