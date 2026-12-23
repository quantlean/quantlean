// Port of Algorithm.Python/CustomModelsAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CustomModelsAlgorithm.cs.
import * as py from '../_prelude/py';

/**
 * Demonstration of using custom fee, slippage, fill, and buying power models for modelling transactions in backtesting.
 * QuantConnect allows you to model all orders as deeply and accurately as you need.
 */
export class CustomModelsAlgorithm extends QCAlgorithm {
  declare security: any;
  declare spy: any;

  initialize() {
    this.setStartDate(2013, 10, 1); // Set Start Date
    this.setEndDate(2013, 10, 31); // Set End Date
    this.security = this.addEquity("SPY", Resolution.Hour);
    this.spy = this.security.symbol;
    // set our models
    this.security.setFeeModel(new CustomFeeModel(this));
    this.security.setFillModel(new CustomFillModel(this));
    this.security.setSlippageModel(new CustomSlippageModel(this));
    this.security.setBuyingPowerModel(new CustomBuyingPowerModel(this));
  }

  onData(data: Slice) {
    let quantity: any;
    const openOrders = this.transactions.getOpenOrders(this.spy);
    if (py.len(openOrders) !== 0) {
      return;
    }
    if ((py.day(this.time) > 10 && this.security.holdings.quantity <= 0)) {
      quantity = this.calculateOrderQuantity(this.spy, 0.5);
      this.log(`MarketOrder: ${quantity}`);
      this.marketOrder(this.spy, quantity, true); // async needed for partial fill market orders
    } else if ((py.day(this.time) > 20 && this.security.holdings.quantity >= 0)) {
      quantity = this.calculateOrderQuantity(this.spy, -0.5);
      this.log(`MarketOrder: ${quantity}`);
      this.marketOrder(this.spy, quantity, true); // async needed for partial fill market orders
    }
  }
}

export class CustomFillModel extends ImmediateFillModel {
  declare absoluteRemainingByOrderId: any;
  declare algorithm: any;
  declare random: any;

  constructor(algorithm: any) {
    super();
    this.algorithm = algorithm;
    this.absoluteRemainingByOrderId = new Map<any, any>();
    this.random = new py.Random(387510346);
  }

  marketFill(asset: Security, order: MarketOrder) {
    let absoluteRemaining: any;
    absoluteRemaining = order.absoluteQuantity;
    if (py.contains(py.keys(this.absoluteRemainingByOrderId), order.id)) {
      absoluteRemaining = py.getItem(this.absoluteRemainingByOrderId, order.id);
    }
    const fill = super.marketFill(asset, order);
    const absoluteFillQuantity = py.int(Math.min(absoluteRemaining, this.random.next(0, (2 * py.int(order.absoluteQuantity)))));
    fill.fillQuantity = (Math.sign(order.quantity) * absoluteFillQuantity);
    if (py.eq(absoluteRemaining, absoluteFillQuantity)) {
      fill.status = OrderStatus.Filled;
      if (py.truthy(py.get(this.absoluteRemainingByOrderId, order.id))) {
        py.pop(this.absoluteRemainingByOrderId, order.id);
      }
    } else {
      absoluteRemaining = (absoluteRemaining - absoluteFillQuantity);
      py.setItem(this.absoluteRemainingByOrderId, order.id, absoluteRemaining);
      fill.status = OrderStatus.PartiallyFilled;
    }
    this.algorithm.log(`CustomFillModel: ${fill}`);
    return fill;
  }
}

export class CustomFeeModel extends FeeModel {
  declare algorithm: any;

  constructor(algorithm: any) {
    super();
    this.algorithm = algorithm;
  }

  getOrderFee(parameters: OrderFeeParameters) {
    const fee = Math.max(1, ((parameters.security.price * parameters.order.absoluteQuantity) * 1e-05));
    this.algorithm.log(`CustomFeeModel: ${fee}`);
    return new OrderFee(new CashAmount(fee, "USD"));
  }
}

export class CustomSlippageModel {
  declare algorithm: any;

  constructor(algorithm: any) {
    this.algorithm = algorithm;
  }

  getSlippageApproximation(asset: any, order: any) {
    const slippage = ((asset.price * 0.0001) * Math.log10((2 * py.float(order.absoluteQuantity))));
    this.algorithm.log(`CustomSlippageModel: ${slippage}`);
    return slippage;
  }
}

export class CustomBuyingPowerModel extends BuyingPowerModel {
  declare algorithm: any;

  constructor(algorithm: any) {
    super();
    this.algorithm = algorithm;
  }

  hasSufficientBuyingPowerForOrder(parameters: HasSufficientBuyingPowerForOrderParameters) {
    const hasSufficientBuyingPowerForOrderResult = new HasSufficientBuyingPowerForOrderResult(true);
    this.algorithm.log(`CustomBuyingPowerModel: ${hasSufficientBuyingPowerForOrderResult.isSufficient}`);
    return hasSufficientBuyingPowerForOrderResult;
  }
}

export class SimpleCustomFillModel extends FillModel {
  constructor() {
    super();
  }

  _createOrderEvent(asset: any, order: any) {
    const utcTime = Extensions.convertToUtc(asset.localTime, asset.exchange.timeZone);
    return new OrderEvent(order, utcTime, OrderFee.Zero);
  }

  _setOrderEventToFilled(fill: any, fillPrice: any, fillQuantity: any) {
    fill.status = OrderStatus.Filled;
    fill.fillQuantity = fillQuantity;
    fill.fillPrice = fillPrice;
    return fill;
  }

  _getTradeBar(asset: any, orderDirection: any) {
    const tradeBar = asset.cache.getData(TradeBar);
    if (tradeBar) {
      return tradeBar;
    }
    // Tick-resolution data doesn't have TradeBar, use the asset price
    const price = asset.price;
    return new TradeBar(asset.localTime, asset.symbol, price, price, price, price, 0);
  }

  marketFill(asset: Security, order: MarketOrder) {
    const fill = this._createOrderEvent(asset, order);
    if (order.status === OrderStatus.Canceled) {
      return fill;
    }
    return this._setOrderEventToFilled(fill, (order.direction === OrderDirection.Buy ? asset.cache.askPrice : asset.cache.bidPrice), order.quantity);
  }

  stopMarketFill(asset: Security, order: StopMarketOrder) {
    const fill = this._createOrderEvent(asset, order);
    if (order.status === OrderStatus.Canceled) {
      return fill;
    }
    const stopPrice = order.stopPrice;
    const tradeBar = this._getTradeBar(asset, order.direction);
    if ((order.direction === OrderDirection.Sell && tradeBar.low < stopPrice)) {
      return this._setOrderEventToFilled(fill, stopPrice, order.quantity);
    }
    if ((order.direction === OrderDirection.Buy && tradeBar.high > stopPrice)) {
      return this._setOrderEventToFilled(fill, stopPrice, order.quantity);
    }
    return fill;
  }

  limitFill(asset: Security, order: LimitOrder) {
    const fill = this._createOrderEvent(asset, order);
    if (order.status === OrderStatus.Canceled) {
      return fill;
    }
    const limitPrice = order.limitPrice;
    const tradeBar = this._getTradeBar(asset, order.direction);
    if ((order.direction === OrderDirection.Sell && tradeBar.high > limitPrice)) {
      return this._setOrderEventToFilled(fill, limitPrice, order.quantity);
    }
    if ((order.direction === OrderDirection.Buy && tradeBar.low < limitPrice)) {
      return this._setOrderEventToFilled(fill, limitPrice, order.quantity);
    }
    return fill;
  }
}
