// A JS class extending a LEAN type whose constructor declares a default the CLI cannot store as a constant (a decimal:
// ArnaudLegouxMovingAverage.offset = 0.85m, MaximumDrawdownPercentPerSecurity.maximumDrawdownPercent = 0.05m). The emitted
// subclass constructor must hand the base the declared default, not the type's zero, when the JS constructor omits the argument.
import * as fs from 'node:fs';

class Alma extends ArnaudLegouxMovingAverage {
  constructor(name: string, period: number) {
    super(name, period);
  }
}

class SubclassRisk extends MaximumDrawdownPercentPerSecurity {
  constructor() {
    super();
  }
}

// two levels of JS classes above the LEAN type (review of round 110): the defaults must survive the second level too
class Alma2 extends Alma {
  constructor(name: string, period: number) {
    super(name, period);
  }
}

class SubclassRisk2 extends SubclassRisk {
  constructor() {
    super();
  }
}

export class SubclassDefaultsAlgorithm extends QCAlgorithm {
  private risk!: SubclassRisk;
  private risk2!: SubclassRisk2;
  private reference!: MaximumDrawdownPercentPerSecurity;
  private readonly lines: string[] = [];
  private checks = 0;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 8);
    this.setCash(100000);
    this.addEquity('SPY', Resolution.Minute);

    const bridge = (Lean as any).bridge;
    this.lines.push(`alma ctor: ${bridge.bind(ArnaudLegouxMovingAverage, '#ctor', ['alma', 9])}`);
    this.lines.push(`sub ctor: ${bridge.bind(new Alma('probe', 9), '#ctor', ['alma', 9])}`);

    // the same nine values through the plain indicator and the subclass: the same weights give the same value
    const plain = new ArnaudLegouxMovingAverage('plain', 9);
    const sub = new Alma('sub', 9);
    const sub2 = new Alma2('sub2', 9);
    for (let i = 0; i < 9; i++) {
      const time = new Date(Date.UTC(2013, 9, 7, 9, 31 + i));
      plain.update(time, 100 + i);
      sub.update(time, 100 + i);
      sub2.update(time, 100 + i);
    }
    this.lines.push(`alma plain=${plain.current.value} sub=${sub.current.value} sub2=${sub2.current.value}`);

    this.risk = new SubclassRisk();
    this.risk2 = new SubclassRisk2();
    this.reference = new MaximumDrawdownPercentPerSecurity();
  }

  onData(slice: Slice): void {
    if (!this.portfolio.invested) {
      this.setHoldings('SPY', 1);
      return;
    }
    // both models look at the same holdings: a drawdown under the default 5% liquidates nothing in either
    const fromSub = Array.from(this.risk.manageRisk(this, [])).length;
    const fromSub2 = Array.from(this.risk2.manageRisk(this, [])).length;
    const fromReference = Array.from(this.reference.manageRisk(this, [])).length;
    this.checks++;
    if (fromSub !== fromReference) {
      this.lines.push(`risk at ${this.time.toISOString()}: subclass liquidates ${fromSub}, reference ${fromReference}, pnl ${this.portfolio.get('SPY').unrealizedProfitPercent}`);
    }
    if (fromSub2 !== fromReference) {
      this.lines.push(`risk at ${this.time.toISOString()}: subclass2 liquidates ${fromSub2}, reference ${fromReference}, pnl ${this.portfolio.get('SPY').unrealizedProfitPercent}`);
    }
  }

  onEndOfAlgorithm(): void {
    this.lines.push(`risk checks ${this.checks}`);
    fs.writeFileSync(process.env.QC_SUBCLASS_DEFAULTS_OUT!, this.lines.join('\n'));
  }
}
