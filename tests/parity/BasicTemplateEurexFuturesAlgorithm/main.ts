// Port of Algorithm.Python/BasicTemplateEurexFuturesAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicTemplateEurexFuturesAlgorithm.cs.
import * as py from '../_prelude/py';

export class BasicTemplateEurexFuturesAlgorithm extends QCAlgorithm {
  declare _boughtQuantity: any;
  declare _continuousContract: any;
  declare _contractToTrade: any;
  declare _delisted: any;
  declare _liquidatedQuantity: any;
  declare _mappedSymbol: any;
  declare _mappingsCount: any;

  constructor() {
    super();
    this._continuousContract = null;
    this._mappedSymbol = null;
    this._contractToTrade = null;
    this._mappingsCount = 0;
    this._boughtQuantity = 0;
    this._liquidatedQuantity = 0;
    this._delisted = false;
  }

  initialize() {
    this.setStartDate(2024, 5, 30);
    this.setEndDate(2024, 6, 23);
    this.setAccountCurrency(Currencies.EUR);
    this.setCash(1000000);
    this._continuousContract = this.addFuture(Futures.Indices.EuroStoxx50, Resolution.Minute, undefined, undefined, undefined, undefined, DataMappingMode.FirstDayMonth, DataNormalizationMode.BackwardsRatio, 0);
    this._continuousContract.setFilter(py.timedelta({ days: 0 }), py.timedelta({ days: 180 }));
    this._mappedSymbol = this._continuousContract.mapped;
    const benchmark = this.addIndex("SX5E");
    this.setBenchmark(benchmark.symbol);
    const funcSeeder = new FuncSecuritySeeder(this.getLastKnownPrices.bind(this));
    this.setSecurityInitializer((security: any) => funcSeeder.seedSecurity(security));
  }

  onData(slice: Slice) {
    let delisting: any;
    for (const changedEvent of py.values(slice.symbolChangedEvents)) {
      this._mappingsCount += 1;
      if (this._mappingsCount > 1) {
        throw Object.assign(new Error(`${py.str(this.time)} - Unexpected number of symbol changed events (mappings): ${this._mappingsCount}. Expected only 1.`), { name: "AssertionError" });
      }
      this.debug(`${py.str(this.time)} - SymbolChanged event: ${changedEvent}`);
      if (changedEvent.oldSymbol !== py.str(this._mappedSymbol.id)) {
        throw Object.assign(new Error(`${py.str(this.time)} - Unexpected symbol changed event old symbol: ${changedEvent}`), { name: "AssertionError" });
      }
      if (changedEvent.newSymbol !== py.str(this._continuousContract.mapped.id)) {
        throw Object.assign(new Error(`${py.str(this.time)} - Unexpected symbol changed event new symbol: ${changedEvent}`), { name: "AssertionError" });
      }
      // Let's trade the previous mapped contract, so we can hold it until expiration for testing
      // (will be sooner than the new mapped contract)
      this._contractToTrade = this._mappedSymbol;
      this._mappedSymbol = this._continuousContract.mapped;
    }
    // Let's trade after the mapping is done
    if ((this._contractToTrade != null && this._boughtQuantity === 0 && py.getItem(this.securities, this._contractToTrade).exchange.exchangeOpen)) {
      this.buy(this._contractToTrade, 1);
    }
    if ((this._contractToTrade != null && py.truthy(slice.delistings.containsKey(this._contractToTrade)))) {
      delisting = py.getItem(slice.delistings, this._contractToTrade);
      if (delisting.type === DelistingType.Delisted) {
        this._delisted = true;
        if (this.portfolio.invested) {
          throw Object.assign(new Error(`${py.str(this.time)} - Portfolio should not be invested after the traded contract is delisted.`), { name: "AssertionError" });
        }
      }
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    if (!py.eq(orderEvent.symbol, this._contractToTrade)) {
      throw Object.assign(new Error(`${py.str(this.time)} - Unexpected order event symbol: ${orderEvent.symbol}. Expected ${this._contractToTrade}`), { name: "AssertionError" });
    }
    if (orderEvent.direction === OrderDirection.Buy) {
      if (orderEvent.status === OrderStatus.Filled) {
        if ((this._boughtQuantity !== 0 && this._liquidatedQuantity !== 0)) {
          throw Object.assign(new Error(`${py.str(this.time)} - Unexpected buy order event status: ${orderEvent.status}`), { name: "AssertionError" });
        }
        this._boughtQuantity = orderEvent.quantity;
      }
    } else if (orderEvent.direction === OrderDirection.Sell) {
      if (orderEvent.status === OrderStatus.Filled) {
        if ((this._boughtQuantity <= 0 && this._liquidatedQuantity !== 0)) {
          throw Object.assign(new Error(`${py.str(this.time)} - Unexpected sell order event status: ${orderEvent.status}`), { name: "AssertionError" });
        }
        this._liquidatedQuantity = orderEvent.quantity;
        if (!py.eq(this._liquidatedQuantity, -this._boughtQuantity)) {
          throw Object.assign(new Error(`${py.str(this.time)} - Unexpected liquidated quantity: ${py.str(this._liquidatedQuantity)}. Expected: ${-this._boughtQuantity}`), { name: "AssertionError" });
        }
      }
    }
  }

  onSecuritiesChanged(changes: SecurityChanges) {
    for (const addedSecurity of py.iter(changes.addedSecurities)) {
      if ((addedSecurity.symbol.securityType === SecurityType.Future && py.truthy(addedSecurity.symbol.isCanonical()))) {
        this._mappedSymbol = this._continuousContract.mapped;
      }
    }
  }

  onEndOfAlgorithm() {
    if (this._mappingsCount === 0) {
      throw Object.assign(new Error(`Unexpected number of symbol changed events (mappings): ${this._mappingsCount}. Expected 1.`), { name: "AssertionError" });
    }
    if (!this._delisted) {
      throw Object.assign(new Error("Contract was not delisted"), { name: "AssertionError" });
    }
    // Make sure we traded and that the position was liquidated on delisting
    if ((this._boughtQuantity <= 0 || this._liquidatedQuantity >= 0)) {
      throw Object.assign(new Error(`Unexpected sold quantity: ${this._boughtQuantity} and liquidated quantity: ${py.str(this._liquidatedQuantity)}`), { name: "AssertionError" });
    }
  }
}
