// Port of Algorithm.Python/IndicatorSelectorsWorkWithDifferentOptions.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/IndicatorSelectorsWorkWithDifferentOptions.cs.
import * as py from '../_prelude/py';

export class IndicatorSelectorWorksWithDifferentOptions extends QCAlgorithm {
  declare aapl: any;
  declare aaplLastDate: any;
  declare aaplPoints: any;
  declare askCloseIndicator: any;
  declare askHighIndicator: any;
  declare askLowIndicator: any;
  declare askOpenIndicator: any;
  declare bidCloseIndicator: any;
  declare bidHighIndicator: any;
  declare bidLowIndicator: any;
  declare bidOpenIndicator: any;
  declare equity: any;
  declare eurusd: any;
  declare eurusdLastDate: any;
  declare eurusdPoints: any;
  declare future: any;
  declare futureContract: any;
  declare futurePoints: any;
  declare option: any;
  declare optionIndicator: any;
  declare quotebarHistoryIndicator: any;
  declare quotebarsFound: any;
  declare tradebarHistoryIndicator: any;
  declare tradebarsFound: any;

  initialize() {
    this.setStartDate(2013, 6, 7);
    this.setEndDate(2013, 11, 8);
    this.equity = this.addEquity("SPY", Resolution.Minute).symbol;
    this.option = this.addOption("NWSA", Resolution.Minute).symbol;
    this.aapl = this.addEquity("AAPL", Resolution.Daily).symbol;
    this.aaplPoints = [];
    this.aaplLastDate = py.date(1, 1, 1);
    this.eurusd = this.addForex("EURUSD", Resolution.Daily).symbol;
    this.eurusdPoints = [];
    this.eurusdLastDate = py.date(1, 1, 1);
    const future = this.addFuture("GC", Resolution.Daily, Market.COMEX);
    this.future = future.symbol;
    this.futureContract = null;
    this.futurePoints = [];
    future.setFilter(0, 120);
    this.option = QCSymbol.createOption("NWSA", Market.USA, OptionStyle.American, OptionRight.Put, 33, py.datetime(2013, 7, 20));
    this.addOptionContract(this.option, Resolution.Minute);
    this.optionIndicator = this.identity(this.option, Resolution.Minute, Field.Volume, "Volume.");
    this.bidCloseIndicator = this.identity(this.equity, Resolution.Minute, Field.BidClose, "Bid.Close.");
    this.bidOpenIndicator = this.identity(this.equity, Resolution.Minute, Field.BidOpen, "Bid.Open.");
    this.bidLowIndicator = this.identity(this.equity, Resolution.Minute, Field.BidLow, "Bid.Low.");
    this.bidHighIndicator = this.identity(this.equity, Resolution.Minute, Field.BidHigh, "Bid.High.");
    this.askCloseIndicator = this.identity(this.equity, Resolution.Minute, Field.AskClose, "Ask.Close.");
    this.askOpenIndicator = this.identity(this.equity, Resolution.Minute, Field.AskOpen, "Ask.Open.");
    this.askLowIndicator = this.identity(this.equity, Resolution.Minute, Field.AskLow, "Ask.Low.");
    this.askHighIndicator = this.identity(this.equity, Resolution.Minute, Field.AskHigh, "Ask.High.");
    this.quotebarsFound = false;
    this.tradebarsFound = false;
    this.tradebarHistoryIndicator = this.identity(this.aapl, Resolution.Daily);
    this.quotebarHistoryIndicator = this.identity(this.eurusd, Resolution.Daily);
  }

  onData(slice: Slice) {
    let bars: any;
    let datapoint: any;
    let closeValue: any;
    let openValue: any;
    let lowValue: any;
    let highValue: any;
    let volume: any;
    let value: any;
    if (!py.eq(this.aaplLastDate, py.dateOf(this.time))) {
      bars = slice.get(TradeBar);
      if (py.contains(py.keys(bars), this.aapl)) {
        datapoint = py.getItem(bars, this.aapl);
        if ((py.truthy(datapoint) && datapoint.volume !== 0)) {
          this.aaplLastDate = py.dateOf(this.time);
          this.aaplPoints.push(datapoint.volume);
        }
      }
    }
    if ((!py.eq(this.eurusdLastDate, py.dateOf(this.time)) && py.contains(py.keys(slice.quoteBars), this.eurusd))) {
      this.eurusdLastDate = py.dateOf(this.time);
      this.eurusdPoints.push(py.getItem(slice.quoteBars, this.eurusd).bid.close);
    }
    if (py.contains(py.keys(slice.quoteBars), this.equity)) {
      this.quotebarsFound = true;
      if (!py.eq(py.getItem(slice.quoteBars, "SPY").bid.close, this.bidCloseIndicator.current.value)) {
        closeValue = py.getItem(slice.quoteBars, "SPY").bid.close;
        throw Object.assign(new Error(`${this.bidCloseIndicator.name} should have been ${closeValue}, but was ${this.bidCloseIndicator.current.value}`), { name: "AssertionError" });
      }
      if (!py.eq(py.getItem(slice.quoteBars, "SPY").bid.open, this.bidOpenIndicator.current.value)) {
        openValue = py.getItem(slice.quoteBars, "SPY").bid.open;
        throw Object.assign(new Error(`${this.bidOpenIndicator.name} should have been ${openValue}, but was ${this.bidOpenIndicator.current.value}`), { name: "AssertionError" });
      }
      if (!py.eq(py.getItem(slice.quoteBars, "SPY").bid.low, this.bidLowIndicator.current.value)) {
        lowValue = py.getItem(slice.quoteBars, "SPY").bid.low;
        throw Object.assign(new Error(`${this.bidLowIndicator.name} should have been ${lowValue}, but was ${this.bidLowIndicator.current.value}`), { name: "AssertionError" });
      }
      if (!py.eq(py.getItem(slice.quoteBars, "SPY").bid.high, this.bidHighIndicator.current.value)) {
        highValue = py.getItem(slice.quoteBars, "SPY").bid.high;
        throw Object.assign(new Error(`${this.bidHighIndicator.name} should have been ${highValue}, but was ${this.bidHighIndicator.current.value}`), { name: "AssertionError" });
      }
      if (!py.eq(py.getItem(slice.quoteBars, "SPY").ask.close, this.askCloseIndicator.current.value)) {
        closeValue = py.getItem(slice.quoteBars, "SPY").ask.close;
        throw Object.assign(new Error(`${this.askCloseIndicator.name} should have been ${closeValue}, but was ${this.askCloseIndicator.current.value}`), { name: "AssertionError" });
      }
      if (!py.eq(py.getItem(slice.quoteBars, "SPY").ask.open, this.askOpenIndicator.current.value)) {
        openValue = py.getItem(slice.quoteBars, "SPY").bid.open;
        throw Object.assign(new Error(`${this.askOpenIndicator.name} should have been ${openValue}, but was ${this.askOpenIndicator.current.value}`), { name: "AssertionError" });
      }
      if (!py.eq(py.getItem(slice.quoteBars, "SPY").ask.low, this.askLowIndicator.current.value)) {
        lowValue = py.getItem(slice.quoteBars, "SPY").bid.low;
        throw Object.assign(new Error(`${this.askLowIndicator.name} should have been ${lowValue}, but was ${this.askLowIndicator.current.value}`), { name: "AssertionError" });
      }
      if (!py.eq(py.getItem(slice.quoteBars, "SPY").ask.high, this.askHighIndicator.current.value)) {
        highValue = py.getItem(slice.quoteBars, "SPY").bid.high;
        throw Object.assign(new Error(`${this.askHighIndicator.name} should have been ${highValue}, but was ${this.askHighIndicator.current.value}`), { name: "AssertionError" });
      }
    }
    if ((py.contains(py.keys(slice.optionChains), this.option.canonical) && py.contains(py.keys(py.getItem(slice.optionChains, this.option.canonical).tradeBars), this.option))) {
      this.tradebarsFound = true;
      if (!py.eq(this.optionIndicator.current.value, py.getItem(py.getItem(slice.optionChains, this.option.canonical).tradeBars, this.option).volume)) {
        volume = py.getItem(py.getItem(slice.optionChains, this.option.canonical).tradeBars, this.option).volume;
        throw Object.assign(new Error(`${this.optionIndicator.name} should have been ${volume}, but was ${this.optionIndicator.current.value}`), { name: "AssertionError" });
      }
    }
    if (py.contains(py.keys(slice.futuresChains), this.future)) {
      if (this.futureContract === null) {
        this.futureContract = py.values(py.getItem(slice.futureChains, this.future).tradeBars)[0].symbol;
      }
      if (py.contains(py.getItem(slice.futureChains, this.future).tradeBars, this.futureContract)) {
        value = py.getItem(py.getItem(slice.futureChains, this.future).tradeBars, this.futureContract);
        if (value.volume !== 0) {
          this.futurePoints.push(value.volume);
        }
      }
    }
  }

  onEndOfAlgorithm() {
    let futureVolumeHistoryValues: any;
    if (!this.quotebarsFound) {
      throw Object.assign(new Error("At least one quote bar should have been found, but none was found"), { name: "AssertionError" });
    }
    if (!this.tradebarsFound) {
      throw Object.assign(new Error("At least one trade bar should have been found, but none was found"), { name: "AssertionError" });
    }
    const futureIndicator = new Identity("");
    const backtestDays = py.sub(this.endDate, this.startDate).days;
    const futureVolumeHistory = this.indicatorHistory(futureIndicator, this.futureContract, backtestDays, Resolution.Daily, Field.Volume).current;
    futureVolumeHistoryValues = py.list(py.list(futureVolumeHistory).map((x: any) => x.value));
    futureVolumeHistoryValues = py.list(py.list(futureVolumeHistoryValues).filter((x: any) => x !== 0));
    if (py.abs(((py.sum(futureVolumeHistoryValues) / py.len(futureVolumeHistoryValues)) - (py.sum(this.futurePoints) / py.len(this.futurePoints)))) > 0.001) {
      throw Object.assign(new Error(`No history indicator future data point was found using Field.Volume selector! ${this.futurePoints}`), { name: "AssertionError" });
    }
    const volumeHistory = this.indicatorHistory(this.tradebarHistoryIndicator, this.aapl, 109, Resolution.Daily, Field.Volume).current;
    const volumeHistoryValues = py.list(py.list(volumeHistory).map((x: any) => x.value));
    if (py.abs(((py.sum(volumeHistoryValues) / py.len(volumeHistoryValues)) - (py.sum(this.aaplPoints) / py.len(this.aaplPoints)))) > 0.001) {
      throw Object.assign(new Error("No history indicator data point was found using Field.Volume selector!"), { name: "AssertionError" });
    }
    const bidCloseHistory = this.indicatorHistory(this.quotebarHistoryIndicator, this.eurusd, 132, Resolution.Daily, Field.BidClose).current;
    const bidCloseHistoryValues = py.list(py.list(bidCloseHistory).map((x: any) => x.value));
    if (py.abs(((py.sum(bidCloseHistoryValues) / py.len(bidCloseHistoryValues)) - (py.sum(this.eurusdPoints) / py.len(this.eurusdPoints)))) > 0.001) {
      throw Object.assign(new Error("No history indicator data point was found using Field.BidClose selector!"), { name: "AssertionError" });
    }
  }
}
