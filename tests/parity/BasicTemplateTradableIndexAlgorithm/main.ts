// Port of Algorithm.Python/BasicTemplateTradableIndexAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicTemplateTradableIndexAlgorithm.cs.
import * as py from '../_prelude/py';
import { BasicTemplateIndexAlgorithm } from '../BasicTemplateIndexAlgorithm/main';

export class BasicTemplateTradableIndexAlgorithm extends BasicTemplateIndexAlgorithm {
  ticket: any = null;

  initialize() {
    super.initialize();
    py.getItem(this.securities, this.spx).isTradable = true;
  }

  onData(data: Slice): void {
    super.onData(data);
    if (!this.ticket) {
      this.ticket = this.marketOrder(this.spx, 1);
    }
  }

  onEndOfAlgorithm(): void {
    if ((this.ticket && this.ticket.status !== OrderStatus.Filled)) {
      throw Object.assign(new Error("Index is tradable."), { name: "AssertionError" });
    }
  }
}
