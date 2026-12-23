// Port of Algorithm.Python/CustomBuyingPowerModelAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CustomBuyingPowerModelAlgorithm.cs.

/**
 * Demonstration of using custom buying power model in backtesting.
 * QuantConnect allows you to model all orders as deeply and accurately as you need.
 */
export class CustomBuyingPowerModelAlgorithm extends QCAlgorithm {
  declare spy: any;

  initialize() {
    this.setStartDate(2013, 10, 1); // Set Start Date
    this.setEndDate(2013, 10, 31); // Set End Date
    const security = this.addEquity("SPY", Resolution.Hour);
    this.spy = security.symbol;
    // set the buying power model
    security.setBuyingPowerModel(new CustomBuyingPowerModel());
  }

  onData(slice: Slice) {
    if (this.portfolio.invested) {
      return;
    }
    const quantity = this.calculateOrderQuantity(this.spy, 1);
    if (((quantity % 100) + 100) % 100 !== 0) {
      throw Object.assign(new Error(`CustomBuyingPowerModel only allow quantity that is multiple of 100 and ${quantity} was found`), { name: "AssertionError" });
    }
    // We normally get insufficient buying power model, but the
    // CustomBuyingPowerModel always says that there is sufficient buying power for the orders
    this.marketOrder(this.spy, (quantity * 10));
  }
}

export class CustomBuyingPowerModel extends BuyingPowerModel {
  getMaximumOrderQuantityForTargetBuyingPower(parameters: any) {
    let quantity: any;
    quantity = super.getMaximumOrderQuantityForTargetBuyingPower(parameters).quantity;
    quantity = (Math.floor((quantity / 100)) * 100);
    return new GetMaximumOrderQuantityResult(quantity);
  }

  hasSufficientBuyingPowerForOrder(parameters: any) {
    return new HasSufficientBuyingPowerForOrderResult(true);
  }

  // Let's always return 0 as the maintenance margin so we avoid margin call orders
  getMaintenanceMargin(parameters: any) {
    return new MaintenanceMargin(0);
  }

  // Override this as well because the base implementation calls GetMaintenanceMargin (overridden)
  // because in C# it wouldn't resolve the overridden Python method
  getReservedBuyingPowerForPosition(parameters: any) {
    return parameters.resultInAccountCurrency(0);
  }
}
