// A setTimeout armed during a step runs at that step's end, whichever step it is: the engine runs every step in the check
// phase of the event loop, so the timers phase of the next iteration comes before the next step (round 115). Before, the
// first step ran in the phase that resumed the boot and a timer armed there waited for the end of a run of two steps; and a
// step run from a timer turn pushed its timers past the step after it. One minute-resolution day is one step, so the timer
// armed at a day's first bar must read the clock at that day's last bar (16:00), never the next day's.
export class StepTimersWorkbench extends QCAlgorithm {
  private days = new Set<string>();
  private fired: string[] = [];

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.addEquity('SPY', Resolution.Minute);
  }

  onData(data: Slice): void {
    const day = this.time.toISOString().slice(0, 10);
    if (this.days.has(day)) return;
    this.days.add(day);
    setTimeout(() => { this.fired.push(`${day}@${this.time.toISOString().slice(0, 16)}`); }, 0);
    this.debug(`armed ${day} at ${this.time.toISOString()}`);
  }

  onEndOfAlgorithm(): void {
    this.debug(`end armed=${this.days.size} fired=${this.fired.join('|')}`);
  }
}
