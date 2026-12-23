// Port of Algorithm.Python/BasicTemplateFutureRolloverAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicTemplateFutureRolloverAlgorithm.cs.
import * as py from '../_prelude/py';

export class BasicTemplateFutureRolloverAlgorithm extends QCAlgorithm {
  declare _symbolDataBySymbol: any;

  // <summary>
  // Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized.
  // </summary>
  initialize() {
    let continuousContract: any;
    let symbolData: any;
    this.setStartDate(2013, 10, 8);
    this.setEndDate(2013, 12, 10);
    this.setCash(1000000);
    this._symbolDataBySymbol = new Map<any, any>();
    const futures = [Futures.Indices.SP500EMini];
    for (const future of futures) {
      continuousContract = this.addFuture(future, Resolution.Daily, undefined, undefined, undefined, true, DataMappingMode.OpenInterest, DataNormalizationMode.BackwardsRatio, 0);
      symbolData = new SymbolData(this, continuousContract);
      py.setItem(this._symbolDataBySymbol, continuousContract.symbol, symbolData);
    }
  }

  // <summary>
  // on_data event is the primary entry point for your algorithm. Each new data point will be pumped in here.
  // </summary>
  // <param name="slice">Slice object keyed by symbol containing the stock data</param>
  onData(slice: Slice) {
    let emaCurrentValue: any;
    for (const [symbol, symbolData] of py.items(this._symbolDataBySymbol)) {
      symbolData.update(slice);
      // Check if information in SymbolData class and new slice data are ready for trading
      if ((!symbolData.isReady || !py.truthy(slice.bars.containsKey(symbol)))) {
        return;
      }
      emaCurrentValue = symbolData.EMA.current.value;
      if ((emaCurrentValue < symbolData.price && !symbolData.isLong)) {
        this.marketOrder(symbolData.mapped, 1);
      } else if ((emaCurrentValue > symbolData.price && !symbolData.isShort)) {
        this.marketOrder(symbolData.mapped, -1);
      }
    }
  }
}

export class SymbolData {
  declare EMA: any;
  declare _algorithm: any;
  declare _future: any;
  declare isLong: any;
  declare isShort: any;
  declare price: any;

  // <summary>
  // Constructor to instantiate the information needed to be held
  // </summary>
  constructor(algorithm: any, future: any) {
    this._algorithm = algorithm;
    this._future = future;
    this.EMA = algorithm.ema(future.symbol, 20, Resolution.Daily);
    this.price = 0;
    this.isLong = false;
    this.isShort = false;
    this.reset();
  }

  get symbol() {
    return this._future.symbol;
  }

  get mapped() {
    return this._future.mapped;
  }

  get isReady() {
    return (this.mapped != null && this.EMA.isReady);
  }

  // <summary>
  // Handler of new slice of data received
  // </summary>
  update(slice: any) {
    let changedEvent: any;
    let oldSymbol: any;
    let newSymbol: any;
    let tag: any;
    let quantity: any;
    if (py.truthy(slice.symbolChangedEvents.containsKey(this.symbol))) {
      changedEvent = py.getItem(slice.symbolChangedEvents, this.symbol);
      oldSymbol = changedEvent.oldSymbol;
      newSymbol = changedEvent.newSymbol;
      tag = `Rollover - Symbol changed at ${py.str(this._algorithm.time)}: ${oldSymbol} -> ${newSymbol}`;
      quantity = py.getItem(this._algorithm.portfolio, oldSymbol).quantity;
      // Rolling over: to liquidate any position of the old mapped contract and switch to the newly mapped contract
      this._algorithm.liquidate(oldSymbol, undefined, tag);
      this._algorithm.marketOrder(newSymbol, quantity, undefined, tag);
      this.reset();
    }
    this.price = (py.truthy(slice.bars.containsKey(this.symbol)) ? py.getItem(slice.bars, this.symbol).price : this.price);
    this.isLong = py.getItem(this._algorithm.portfolio, this.mapped).isLong;
    this.isShort = py.getItem(this._algorithm.portfolio, this.mapped).isShort;
  }

  // <summary>
  // reset RollingWindow/indicator to adapt to newly mapped contract, then warm up the RollingWindow/indicator
  // </summary>
  reset() {
    this.EMA.reset();
    this._algorithm.warmUpIndicator(this.symbol, this.EMA, Resolution.Daily);
  }

  // <summary>
  // disposal method to remove consolidator/update method handler, and reset RollingWindow/indicator to free up memory and speed
  // </summary>
  dispose() {
    this.EMA.reset();
  }
}
