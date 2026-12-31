// A manual-clock data provider that pushes synthetic SPY minute bars for the first half hour of two sessions and, once, steps
// the engine twice at the same time (QC_TWICE_AT, minutes after the open of the second day, 30 by default: the 10:00 bar, the
// time of the scheduled universe of tests/live/fixtures/pulse-project/main.ts). A second step at one time is what the driver's
// own timer does during a replay, and what a provider stepping after every push does; it must return like any other step.
import { LeanDataProvider, zonedTimeToUtc } from 'quantlean/live';
import type { LiveEngine, LiveSubscription } from 'quantlean/types/live';

const MINUTE = 60_000;

export default class TwiceProvider extends LeanDataProvider {
  clock = 'manual' as const;
  steps = 0;
  days = [Date.UTC(2013, 9, 7), Date.UTC(2013, 9, 8)];
  twiceAt = Number(process.env.QC_TWICE_AT ?? 30);
  minutes = Number(process.env.QC_TWICE_MINUTES ?? 35);

  initialize(engine: LiveEngine): void {
    super.initialize(engine);
    engine.setTime(zonedTimeToUtc(this.days[0], 'America/New_York'));
  }

  async start(): Promise<void> {
    let price = 144;
    for (let d = 0; d < this.days.length; d++) {
      const open = zonedTimeToUtc(this.days[d] + 9.5 * 3_600_000, 'America/New_York');
      if (d > 0) {
        // the clock crosses midnight before the day's bars (a selection at midnight would subscribe here)
        this.engine.setTime(zonedTimeToUtc(this.days[d], 'America/New_York'));
        this.engine.step(); this.steps++;
      }
      for (let i = 1; i <= this.minutes; i++) {
        const end = open + i * MINUTE;
        price = Math.round((price + (i % 3 - 1) * 0.05) * 100) / 100;
        this.engine.setTime(end);
        for (const [id, configs] of this.subscriptions) {
          if ((configs[0] as LiveSubscription).securityType !== 'Equity') continue;
          this.pushTradeBars(id, [{ time: end - MINUTE, open: price, high: price + 0.1, low: price - 0.1, close: price, volume: 1000 }], { exchangeTime: false });
        }
        this.engine.step(); this.steps++;
        if (this.engine.state?.finished) return;
        if (d === this.days.length - 1 && i === this.twiceAt) {
          this.engine.log(`twice: stepping again at ${new Date(end).toISOString()}`);
          this.engine.step(); this.steps++;
          this.engine.log('twice: the second step returned');
          if (this.engine.state?.finished) return;
        }
        if (i % 10 === 0) await new Promise((r) => setImmediate(r));
      }
    }
    this.engine.log(`twice: ${this.steps} steps`);
    this.engine.stop();
  }
}
