// Port of Algorithm.Python/BasicTemplateIndexOptionsAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicTemplateIndexOptionsAlgorithm.cs.
import * as py from '../_prelude/py';

export class BasicTemplateIndexOptionsAlgorithm extends QCAlgorithm {
  declare emaFast: any;
  declare emaSlow: any;
  declare spx: any;

  initialize() {
    this.setStartDate(2021, 1, 4);
    this.setEndDate(2021, 2, 1);
    this.setCash(1000000);
    this.spx = this.addIndex("SPX", Resolution.Minute).symbol;
    const spxOptions = this.addIndexOption(this.spx, Resolution.Minute);
    spxOptions.setFilter((x: any) => x.callsOnly());
    this.emaSlow = this.ema(this.spx, 80);
    this.emaFast = this.ema(this.spx, 200);
  }

  onData(data: Slice) {
    if ((!py.contains(data.bars, this.spx) || !this.emaSlow.isReady)) {
      return;
    }
    for (const chain of py.values(data.optionChains)) {
      for (const contract of py.values(chain.contracts)) {
        if (this.portfolio.invested) {
          continue;
        }
        if (((this.emaFast > this.emaSlow && contract.right === OptionRight.Call) || (this.emaFast < this.emaSlow && contract.right === OptionRight.Put))) {
          this.liquidate(this.invertOption(contract.symbol));
          this.marketOrder(contract.symbol, 1);
        }
      }
    }
  }

  onEndOfAlgorithm() {
    if (py.getItem(this.portfolio, this.spx).totalSaleVolume > 0) {
      throw Object.assign(new Error("Index is not tradable."), { name: "AssertionError" });
    }
    if (this.portfolio.totalSaleVolume === 0) {
      throw Object.assign(new Error("Trade volume should be greater than zero by the end of this algorithm"), { name: "AssertionError" });
    }
  }

  invertOption(symbol: QCSymbol) {
    return QCSymbol.createOption(symbol.underlying, symbol.id.market, symbol.id.optionStyle, (symbol.id.optionRight === OptionRight.Call ? OptionRight.Put : OptionRight.Call), symbol.id.strikePrice, symbol.id.date);
  }
}
