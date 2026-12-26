// Port of Algorithm.Python/MultipleSymbolConsolidationAlgorithm.py (draft by scripts/py2ts.py, then hand edited; py2ts: manual). Expected statistics: Algorithm.CSharp/MultipleSymbolConsolidationAlgorithm.cs.
// The Python twin follows the C# original; SymbolData is a plain class (the Python declares it as a subclass of object).
import * as py from '../_prelude/py';

export class MultipleSymbolConsolidationAlgorithm extends QCAlgorithm {
  declare _data: any;

  // Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized.
  initialize() {
    let equity: any;
    let forex: any;
    let tbConsolidator: any;
    let qbConsolidator: any;
    const barPeriod = TimeSpan.fromMinutes(10);
    // This is the period of our sma indicators
    const smaPeriod = 10;
    // This is the number of consolidated bars we'll hold in symbol data for reference
    const rollingWindowSize = 10;
    // Holds all of our data keyed by each symbol
    this._data = new Map<any, any>();
    // Contains all of our equity symbols
    const equitySymbols = ["AAPL", "SPY", "IBM"];
    // Contains all of our forex symbols
    const forexSymbols = ["EURUSD", "USDJPY", "EURGBP", "EURCHF", "USDCAD", "USDCHF", "AUDUSD", "NZDUSD"];
    this.setStartDate(2014, 12, 1);
    this.setEndDate(2015, 2, 1);
    // initialize our equity data
    for (const symbol of equitySymbols) {
      equity = this.addEquity(symbol);
      py.setItem(this._data, symbol, new SymbolData(equity.symbol, barPeriod, rollingWindowSize));
    }
    // initialize our forex data
    for (const symbol of forexSymbols) {
      forex = this.addForex(symbol);
      py.setItem(this._data, symbol, new SymbolData(forex.symbol, barPeriod, rollingWindowSize));
    }
    // loop through all our symbols and request data subscriptions and initialize indicator
    for (const [symbol, symbolData] of py.items(this._data)) {
      symbolData.sma = new SimpleMovingAverage(this.createIndicatorName(symbol, py.add("sma", py.str(smaPeriod)), Resolution.Minute), smaPeriod);
      // define a consolidator to consolidate data for this symbol on the requested period
      if (symbolData.symbol.securityType === SecurityType.Equity) {
        tbConsolidator = new TradeBarConsolidator(barPeriod);
        tbConsolidator.dataConsolidated.add(this.onTradeBarConsolidated.bind(this));
        // we need to add this consolidator so it gets auto updates
        this.subscriptionManager.addConsolidator(symbolData.symbol, tbConsolidator);
      } else {
        qbConsolidator = new QuoteBarConsolidator(barPeriod);
        qbConsolidator.dataConsolidated.add(this.onQuoteBarConsolidated.bind(this));
        // we need to add this consolidator so it gets auto updates
        this.subscriptionManager.addConsolidator(symbolData.symbol, qbConsolidator);
      }
    }
  }

  onTradeBarConsolidated(sender: any, bar: TradeBar): void {
    this._onDataConsolidated(sender, bar);
  }

  onQuoteBarConsolidated(sender: any, bar: QuoteBar): void {
    this._onDataConsolidated(sender, bar);
  }

  _onDataConsolidated(sender: any, bar: any) {
    py.getItem(this._data, bar.symbol.value).sma.update(bar.time, bar.close);
    py.getItem(this._data, bar.symbol.value).bars.add(bar);
  }

  // OnData event is the primary entry point for your algorithm. Each new data point will be pumped in here.
  // Argument "data": Slice object, dictionary object with your stock data
  onData(data: Slice) {
    let symbolData: any;
    for (const symbol of py.keys(this._data)) {
      symbolData = py.getItem(this._data, symbol);
      // this check proves that this symbol was JUST updated prior to this OnData function being called
      if ((py.truthy(symbolData.isReady()) && py.truthy(symbolData.wasJustUpdated(this.time)))) {
        if (!(py.getItem(this.portfolio, symbol).invested)) {
          this.marketOrder(symbol, 1);
        }
      }
    }
  }

  // End of a trading day event handler. This method is called at the end of the algorithm day (or multiple times if trading multiple assets).
  // Method is called 10 minutes before closing to allow user to close out position.
  onEndOfDay(symbol: QCSymbol) {
    let i: any;
    let symbolData: any;
    i = 0;
    for (const symbolKey of py.sorted(py.keys(this._data), null)) {
      symbolData = py.getItem(this._data, symbolKey);
      // we have too many symbols to plot them all, so plot every other
      i += 1;
      if ((py.truthy(symbolData.isReady()) && ((i % 2) + 2) % 2 === 0)) {
        this.plot(symbolKey, symbolKey, symbolData.sma.current.value);
      }
    }
  }
}

export class SymbolData {
  declare _symbol: any;
  get symbol() { return this._symbol; }
  declare barPeriod: any;
  declare bars: any;
  declare sma: any;

  constructor(symbol: QCSymbol, barPeriod: TimeSpan, windowSize: number) {
    this._symbol = symbol;
    // The period used when populating the Bars rolling window
    this.barPeriod = barPeriod;
    // A rolling window of data, data needs to be pumped into Bars by using Bars.update( trade_bar ) and can be accessed like:
    // my_symbol_data.bars[0] - most recent piece of data
    // my_symbol_data.bars[5] - the sixth most recent piece of data (zero based indexing)
    this.bars = new RollingWindow(windowSize);
    // The simple moving average indicator for our symbol
    this.sma = null;
  }

  // Returns true if all the data in this instance is ready (indicators, rolling windows, etc...)
  isReady() {
    return (this.bars.isReady && this.sma.isReady);
  }

  // Returns true if the most recent trade bar time matches the current time minus the bar's period, this
  // indicates that update was just called on this instance
  wasJustUpdated(current: Date) {
    return (this.bars.count > 0 && py.eq(py.getItem(this.bars, 0).time, py.sub(current, this.barPeriod)));
  }
}
