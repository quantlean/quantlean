// Port of Algorithm.Python/RegisterIndicatorRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/RegisterIndicatorRegressionAlgorithm.cs.
import * as py from '../_prelude/py';
import { Bitcoin } from '../CustomDataRegressionAlgorithm/main';

export class RegisterIndicatorRegressionAlgorithm extends QCAlgorithm {
  declare _indicators: any;
  declare _selectorCalled: any;
  declare _symbol: any;

  // Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized.
  initialize() {
    let _symbol: any;
    let consolidator: any;
    this.setStartDate(2020, 1, 5);
    this.setEndDate(2020, 1, 10);
    const SP500 = QCSymbol.create(Futures.Indices.SP500EMini, SecurityType.Future, Market.CME);
    const _tmp1 = py.getItem(this.futureChainProvider.getFutureContractList(SP500, py.add(this.startDate, py.timedelta({ days: 1 }))), 0);
    this._symbol = _tmp1;
    _symbol = _tmp1;
    this.addFutureContract(_symbol);
    // this collection will hold all indicators and at the end of the algorithm we will assert that all of them are ready
    this._indicators = [];
    // this collection will be used to determine if the Selectors were called, we will assert so at the end of the algorithm
    this._selectorCalled = [false, false, false, false, false, false];
    // First we will test that we can register our custom indicator using a QuoteBar consolidator
    const indicator = new CustomIndicator();
    consolidator = this.resolveConsolidator(_symbol, Resolution.Minute, QuoteBar);
    this.registerIndicator(_symbol, indicator, consolidator);
    this._indicators.push(indicator);
    const indicator2 = new CustomIndicator();
    // We use the TimeDelta overload to fetch the consolidator
    consolidator = this.resolveConsolidator(_symbol, py.timedelta({ minutes: 1 }), QuoteBar);
    // We specify a custom selector to be used
    this.registerIndicator(_symbol, indicator2, consolidator, (bar: any): any => py.and_(this.setSelectorCalled(0), () => bar));
    this._indicators.push(indicator2);
    // We use an IndicatorBase<IndicatorDataPoint> with QuoteBar data and a custom selector
    const indicator3 = new SimpleMovingAverage(10);
    consolidator = this.resolveConsolidator(_symbol, py.timedelta({ minutes: 1 }), QuoteBar);
    this.registerIndicator(_symbol, indicator3, consolidator, (bar: any): any => py.and_(this.setSelectorCalled(1), () => (bar.ask.high - bar.bid.low)));
    this._indicators.push(indicator3);
    // We test default consolidator resolution works correctly
    const movingAverage = new SimpleMovingAverage(10);
    // Using Resolution, specifying custom selector and explicitly using TradeBar.volume
    this.registerIndicator(_symbol, movingAverage, Resolution.Minute, (bar: any): any => py.and_(this.setSelectorCalled(2), () => bar.volume));
    this._indicators.push(movingAverage);
    const movingAverage2 = new SimpleMovingAverage(10);
    // Using Resolution
    this.registerIndicator(_symbol, movingAverage2, Resolution.Minute);
    this._indicators.push(movingAverage2);
    const movingAverage3 = new SimpleMovingAverage(10);
    // Using timedelta
    this.registerIndicator(_symbol, movingAverage3, py.timedelta({ minutes: 1 }));
    this._indicators.push(movingAverage3);
    const movingAverage4 = new SimpleMovingAverage(10);
    // Using time_delta, specifying custom selector and explicitly using TradeBar.volume
    this.registerIndicator(_symbol, movingAverage4, py.timedelta({ minutes: 1 }), (bar: any): any => py.and_(this.setSelectorCalled(3), () => bar.volume));
    this._indicators.push(movingAverage4);
    // Test custom data is able to register correctly and indicators updated
    const symbolCustom = this.addData(Bitcoin, "BTC", Resolution.Minute).symbol;
    const smaCustomData = new SimpleMovingAverage(1);
    this.registerIndicator(symbolCustom, smaCustomData, py.timedelta({ minutes: 1 }), (bar: any): any => py.and_(this.setSelectorCalled(4), () => bar.volume));
    this._indicators.push(smaCustomData);
    const smaCustomData2 = new SimpleMovingAverage(1);
    this.registerIndicator(symbolCustom, smaCustomData2, Resolution.Minute);
    this._indicators.push(smaCustomData2);
    const smaCustomData3 = new SimpleMovingAverage(1);
    consolidator = this.resolveConsolidator(symbolCustom, py.timedelta({ minutes: 1 }));
    this.registerIndicator(symbolCustom, smaCustomData3, consolidator, (bar: any): any => py.and_(this.setSelectorCalled(5), () => bar.volume));
    this._indicators.push(smaCustomData3);
  }

  setSelectorCalled(position: any) {
    py.setItem(this._selectorCalled, position, true);
    return true;
  }

  // OnData event is the primary entry point for your algorithm. Each new data point will be pumped in here.
  onData(data: Slice) {
    if (!this.portfolio.invested) {
      this.setHoldings(this._symbol, 0.5);
    }
  }

  onEndOfAlgorithm() {
    if (py.any(py.gen(this._selectorCalled, (wasCalled: any) => !py.truthy(wasCalled)))) {
      throw Object.assign(new Error("All selectors should have been called"), { name: "ValueError" });
    }
    if (py.any(py.gen(this._indicators, (indicator: any) => !indicator.isReady))) {
      throw Object.assign(new Error("All indicators should be ready"), { name: "ValueError" });
    }
    this.log(`Total of ${py.len(this._indicators)} are ready`);
  }
}

export class CustomIndicator extends JsIndicator {
  declare value: any;

  constructor() {
    super();
    this.name = "Jose";
    this.value = 0;
  }

  update(input: any, _arg0?: any) {
    this.value = input.ask.high;
    return true;
  }
}
