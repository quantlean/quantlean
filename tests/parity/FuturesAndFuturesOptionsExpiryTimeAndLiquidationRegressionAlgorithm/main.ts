// Port of Algorithm.Python/FuturesAndFuturesOptionsExpiryTimeAndLiquidationRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/FuturesAndFuturesOptionsExpiryTimeAndLiquidationRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class FuturesAndFutures_optionsExpiryTimeAndLiquidationRegressionAlgorithm extends QCAlgorithm {
  declare delistingsReceived: any;
  declare esFuture: any;
  declare esFutureOption: any;
  declare expectedExpiryDelistingTime: any;
  declare expectedExpiryWarningTime: any;
  declare expectedLiquidationTime: any;
  declare invested: any;
  declare liquidated: any;

  initialize() {
    this.invested = false;
    this.liquidated = 0;
    this.delistingsReceived = 0;
    this.expectedExpiryWarningTime = py.datetime(2020, 6, 19);
    this.expectedExpiryDelistingTime = py.datetime(2020, 6, 20);
    this.expectedLiquidationTime = py.datetime(2020, 6, 20);
    this.setStartDate(2020, 1, 5);
    this.setEndDate(2020, 12, 1);
    this.setCash(100000);
    const es = QCSymbol.createFuture("ES", Market.CME, py.datetime(2020, 6, 19));
    const esOption = QCSymbol.createOption(es, Market.CME, OptionStyle.American, OptionRight.Put, 3400.0, py.datetime(2020, 6, 19));
    this.esFuture = this.addFutureContract(es, Resolution.Minute).symbol;
    this.esFutureOption = this.addFutureOptionContract(esOption, Resolution.Minute).symbol;
  }

  onData(data: Slice) {
    for (const delisting of py.values(data.delistings)) {
      this.delistingsReceived += 1;
      if ((delisting.type === DelistingType.Warning && !py.eq(delisting.time, this.expectedExpiryWarningTime))) {
        throw Object.assign(new Error(`Expiry warning with time ${py.str(delisting.time)} but is expected to be ${this.expectedExpiryWarningTime}`), { name: "AssertionError" });
      }
      if ((delisting.type === DelistingType.Warning && !py.eq(delisting.time, py.datetime(py.year(this.time), py.month(this.time), py.day(this.time))))) {
        throw Object.assign(new Error(`Delisting warning received at an unexpected date: ${py.str(this.time)} - expected ${py.str(delisting.time)}`), { name: "AssertionError" });
      }
      if ((delisting.type === DelistingType.Delisted && !py.eq(delisting.time, this.expectedExpiryDelistingTime))) {
        throw Object.assign(new Error(`Delisting occurred at unexpected time: ${py.str(delisting.time)} - expected: ${this.expectedExpiryDelistingTime}`), { name: "AssertionError" });
      }
      if ((delisting.type === DelistingType.Delisted && !py.eq(delisting.time, py.datetime(py.year(this.time), py.month(this.time), py.day(this.time))))) {
        throw Object.assign(new Error(`Delisting notice received at an unexpected date: ${py.str(this.time)} - expected ${py.str(delisting.time)}`), { name: "AssertionError" });
      }
    }
    if ((!this.invested && (py.contains(data.bars, this.esFuture) || py.contains(data.quoteBars, this.esFuture)) && (py.contains(data.bars, this.esFutureOption) || py.contains(data.quoteBars, this.esFutureOption)))) {
      this.invested = true;
      this.marketOrder(this.esFuture, 1);
      this.marketOrder(this.esFutureOption, 1);
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    if ((orderEvent.direction !== OrderDirection.Sell || orderEvent.status !== OrderStatus.Filled)) {
      return;
    }
    // * Future Liquidation
    // * Future Option Exercise
    // * We expect NO Underlying Future Liquidation because we already hold a Long future position so the FOP Put selling leaves us breakeven
    this.liquidated += 1;
    if ((orderEvent.symbol.securityType === SecurityType.FutureOption && !py.eq(this.expectedLiquidationTime, this.time))) {
      throw Object.assign(new Error(`Expected to liquidate option ${orderEvent.symbol} at ${this.expectedLiquidationTime}, instead liquidated at ${py.str(this.time)}`), { name: "AssertionError" });
    }
    if ((orderEvent.symbol.securityType === SecurityType.Future && !py.eq(py.sub(this.expectedLiquidationTime, py.timedelta({ minutes: 1 })), this.time) && !py.eq(this.expectedLiquidationTime, this.time))) {
      throw Object.assign(new Error(`Expected to liquidate future ${orderEvent.symbol} at ${this.expectedLiquidationTime} (+1 minute), instead liquidated at ${py.str(this.time)}`), { name: "AssertionError" });
    }
  }

  onEndOfAlgorithm() {
    if (!this.invested) {
      throw Object.assign(new Error("Never invested in ES futures and FOPs"), { name: "AssertionError" });
    }
    if (this.delistingsReceived !== 4) {
      throw Object.assign(new Error(`Expected 4 delisting events received, found: ${this.delistingsReceived}`), { name: "AssertionError" });
    }
    if (this.liquidated !== 2) {
      throw Object.assign(new Error(`Expected 3 liquidation events, found ${py.str(this.liquidated)}`), { name: "AssertionError" });
    }
  }
}
