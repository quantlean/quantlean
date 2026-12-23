// Port of Algorithm.Python/OptionAssignmentRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OptionAssignmentRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class OptionAssignmentRegressionAlgorithm extends QCAlgorithm {
  declare callOption: any;
  declare callOptionSymbol: any;
  declare putOption: any;
  declare putOptionSymbol: any;
  declare stock: any;

  initialize() {
    let contracts: any;
    this.setStartDate(2015, 12, 23);
    this.setEndDate(2015, 12, 28);
    this.setCash(100000);
    this.stock = this.addEquity("GOOG", Resolution.Minute);
    contracts = py.list(this.optionChain(this.stock.symbol));
    this.putOptionSymbol = py.sorted(py.list(contracts).filter((c: any) => (c.id.optionRight === OptionRight.Put && c.id.strikePrice === 800)).map((c: any) => c), (c: any) => c.id.date)[0];
    this.callOptionSymbol = py.sorted(py.list(contracts).filter((c: any) => (c.id.optionRight === OptionRight.Call && c.id.strikePrice === 600)).map((c: any) => c), (c: any) => c.id.date)[0];
    this.putOption = this.addOptionContract(this.putOptionSymbol);
    this.callOption = this.addOptionContract(this.callOptionSymbol);
  }

  onData(data: Slice) {
    if ((!this.portfolio.invested && this.stock.price !== 0 && this.putOption.price !== 0 && this.callOption.price !== 0)) {
      if (this.time < this.putOptionSymbol.id.date) {
        this.marketOrder(this.putOptionSymbol, -1);
      }
      if (this.time < this.callOptionSymbol.id.date) {
        this.marketOrder(this.callOptionSymbol, -1);
      }
    }
  }

  getSecurity(symbol: any) {
    if (py.eq(symbol, this.stock.symbol)) {
      return this.stock;
    }
    if (py.eq(symbol, this.callOptionSymbol)) {
      return this.callOption;
    }
    if (py.eq(symbol, this.putOptionSymbol)) {
      return this.putOption;
    }
    throw new RegressionTestException(`Unexpected symbol: ${symbol}`);
  }

  onEndOfAlgorithm() {
    let symbol: any;
    let direction: any;
    let multiplier: any;
    let expectedProfitLoss: any;
    for (const trade of this.tradeBuilder.closedTrades) {
      [symbol] = trade.symbols;
      direction = (trade.direction === TradeDirection.Long ? 1 : -1);
      multiplier = this.getSecurity(symbol).symbolProperties.contractMultiplier;
      expectedProfitLoss = py.round(((((trade.exitPrice - trade.entryPrice) * trade.quantity) * direction) * multiplier), 2);
      if (!py.eq(trade.profitLoss, expectedProfitLoss)) {
        throw new RegressionTestException(`Expected underlying trade profit/loss to be ${expectedProfitLoss}. Actual: ${trade.profitLoss}`);
      }
    }
  }
}
