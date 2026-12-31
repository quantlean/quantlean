// Each slice creates and drops a plain indicator and an instance of a JS subclass; the test reads the live handle count after
// the final sweep. The plain ones are released; the subclass instances stay, one pair each, because the managed twin pins the
// JS object and the JS object's handle pins the managed twin (the cross-heap cycle described in docs/06-bridge.md).
class TinyDelay extends Delay {
  constructor() {
    super(1);
  }
}

export class SubclassLifetimeAlgorithm extends QCAlgorithm {
  private slices = 0;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 8);
    this.setCash(100000);
    this.addEquity('SPY', Resolution.Minute);
  }

  onData(data: Slice): void {
    this.slices++;
    const plain = new Delay(1);
    const sub = new TinyDelay();
    plain.update(this.time, this.slices);
    sub.update(this.time, this.slices);
  }

  onEndOfAlgorithm(): void {
    this.debug(`slices=${this.slices}`);
  }
}
