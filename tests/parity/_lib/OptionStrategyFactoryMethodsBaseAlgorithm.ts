// Port of Algorithm.Python/OptionStrategyFactoryMethodsBaseAlgorithm.py (draft by scripts/py2ts.py, then hand edited).
import * as py from '../_prelude/py';

export class OptionStrategyFactoryMethodsBaseAlgorithm extends QCAlgorithm {
  declare _optionSymbol: any;

  initialize() {
    this.setStartDate(2015, 12, 24);
    this.setEndDate(2015, 12, 24);
    this.setCash(1000000);
    const option = this.addOption("GOOG");
    this._optionSymbol = option.symbol;
    option.setFilter((u: any) => u.standardsOnly().strikes(-2, +2).expiration(0, 180));
    this.setBenchmark("GOOG");
  }

  onData(slice: Slice) {
    let chain: any;
    let positionGroup: any;
    let buyingPowerModel: any;
    if (!this.portfolio.invested) {
      chain = py.get(slice.optionChains, this._optionSymbol);
      if (chain != null) {
        this.tradeStrategy(chain, this._optionSymbol);
      }
    } else {
      positionGroup = py.list(this.portfolio.positions.groups)[0];
      buyingPowerModel = positionGroup.buyingPowerModel;
      if (!((buyingPowerModel instanceof OptionStrategyPositionGroupBuyingPowerModel))) {
        throw Object.assign(new Error(`Expected position group buying power model type: OptionStrategyPositionGroupBuyingPowerModel. Actual: ${py.typeName(positionGroup.buyingPowerModel)}`), { name: "AssertionError" });
      }
      this.assertStrategyPositionGroup(positionGroup, this._optionSymbol);
      // Now we should be able to close the position
      this.liquidateStrategy();
      // We can quit now, no more testing required
      this.quit();
    }
  }

  onEndOfAlgorithm() {
    if (this.portfolio.invested) {
      throw Object.assign(new Error("Expected no holdings at end of algorithm"), { name: "AssertionError" });
    }
    const ordersCount = py.len(py.list(this.transactions.getOrders((order: any) => order.status === OrderStatus.Filled)));
    if (!py.eq(ordersCount, this.expectedOrdersCount())) {
      throw Object.assign(new Error(`Expected ${this.expectedOrdersCount()} orders to have been submitted and filled, half for buying the strategy and the other half for the liquidation. Actual ${ordersCount}`), { name: "AssertionError" });
    }
  }

  expectedOrdersCount() {
    throw Object.assign(new Error("ExpectedOrdersCount method is not implemented"), { name: "NotImplementedError" });
  }

  tradeStrategy(chain: OptionChain, optionSymbol: QCSymbol) {
    throw Object.assign(new Error("TradeStrategy method is not implemented"), { name: "NotImplementedError" });
  }

  assertStrategyPositionGroup(positionGroup: IPositionGroup, optionSymbol: QCSymbol) {
    throw Object.assign(new Error("AssertStrategyPositionGroup method is not implemented"), { name: "NotImplementedError" });
  }

  liquidateStrategy() {
    throw Object.assign(new Error("LiquidateStrategy method is not implemented"), { name: "NotImplementedError" });
  }
}
