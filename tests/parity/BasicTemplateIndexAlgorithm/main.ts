// Port of Algorithm.Python/BasicTemplateIndexAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicTemplateIndexAlgorithm.cs.
import * as py from '../_prelude/py';

export class BasicTemplateIndexAlgorithm extends QCAlgorithm {
  declare emaFast: any;
  declare emaSlow: any;
  declare spx: any;
  declare spxOption: any;

  initialize() {
    this.setStartDate(2021, 1, 4);
    this.setEndDate(2021, 1, 18);
    this.setCash(1000000);
    // Use indicator for signal; but it cannot be traded
    this.spx = this.addIndex("SPX", Resolution.Minute).symbol;
    // Trade on SPX ITM calls
    this.spxOption = QCSymbol.createOption(this.spx, Market.USA, OptionStyle.European, OptionRight.Call, 3200, py.datetime(2021, 1, 15));
    this.addIndexOptionContract(this.spxOption, Resolution.Minute);
    this.emaSlow = this.ema(this.spx, 80);
    this.emaFast = this.ema(this.spx, 200);
  }

  onData(data: Slice) {
    if ((!py.contains(data.bars, this.spx) || !py.contains(data.bars, this.spxOption))) {
      return;
    }
    if (!this.emaSlow.isReady) {
      return;
    }
    if (this.emaFast > this.emaSlow) {
      this.setHoldings(this.spxOption, 1);
    } else {
      this.liquidate();
    }
  }

  onEndOfAlgorithm() {
    if (py.getItem(this.portfolio, this.spx).totalSaleVolume > 0) {
      throw Object.assign(new Error("Index is not tradable."), { name: "AssertionError" });
    }
  }
}
