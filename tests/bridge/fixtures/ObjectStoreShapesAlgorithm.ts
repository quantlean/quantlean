// What objectStore.saveJson<T> stores for the shapes a strategy hands it (a plain object, a Map, arrays, an instance of a
// plain class, a Date, a managed object, scalars) and what debug() prints for a class instance: a class instance is data,
// its own fields, as JSON.stringify would have it, not the bridge's wrapper around it.
import * as fs from 'node:fs';

class Counter {
  count = 3;
  label = 'x';
  nested = { ok: true };
  inner = new Inner();
  private secret = 1;
  method(): number {
    return 1;
  }
}

class Inner {
  depth = 2;
}

export class ObjectStoreShapesAlgorithm extends QCAlgorithm {
  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    const spy = this.addEquity('SPY', Resolution.Minute).symbol;
    const lines: string[] = [];
    const probe = (label: string, value: unknown) => {
      try {
        this.objectStore.saveJson('probe', value as any);
        lines.push(`${label}: ${this.objectStore.read('probe')}`);
      } catch (e: any) {
        lines.push(`${label}: threw ${String(e?.message ?? e).split('\n')[0]}`);
      }
    };
    probe('plain object', { count: 3, label: 'x', nested: { ok: true } });
    probe('Map', new Map<string, unknown>([['count', 3], ['label', 'x']]));
    probe('array of numbers', [1, 2, 3]);
    probe('array of strings', ['a', 'b']);
    probe('class instance', new Counter());
    probe('class instance in a plain object', { state: new Counter() });
    probe('Date', new Date(Date.UTC(2013, 9, 7, 9, 31)));
    probe('managed Symbol', spy);
    probe('number', 42);
    probe('string', 'text');
    try {
      this.debug(new Counter() as any);
      lines.push('debug(class instance): ok');
    } catch (e: any) {
      lines.push(`debug(class instance): threw ${String(e?.message ?? e).split('\n')[0]}`);
    }
    fs.writeFileSync(process.env.QC_STORE_SHAPES_OUT!, lines.join('\n'));
  }
}
