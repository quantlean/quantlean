// Port of Algorithm.Python/HistoryAuxiliaryDataRegressionAlgorithm.py — py2ts: manual (pandas frames of the Python version → typed history lists,
// data_mapping_mode keyword → positional). Expected statistics: Algorithm.CSharp/HistoryAuxiliaryDataRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

/** Regression algorithm asserting the history of auxiliary data: dividends, splits, margin interest, delistings and symbol changes */
export class HistoryAuxiliaryDataRegressionAlgorithm extends QCAlgorithm {
  initialize() {
    this.setStartDate(2021, 1, 1);
    this.setEndDate(2021, 1, 5);
    const aapl = this.addEquity("AAPL", Resolution.Daily).symbol;

    // multi symbol request
    const spy = QCSymbol.create("SPY", SecurityType.Equity, Market.USA);
    const multiSymbolRequest = py.list(this.history(Dividend, [aapl, spy], 360, Resolution.Daily));
    if (multiSymbolRequest.length !== 12) {
      throw Object.assign(new Error(`Unexpected multi symbol dividend count: ${multiSymbolRequest.length}`), { name: "ValueError" });
    }

    // continuous future mapping requests
    const sp500 = QCSymbol.create(Futures.Indices.SP500EMini, SecurityType.Future, Market.CME);
    const continuousFutureOpenInterestMapping = py.list(this.history(SymbolChangedEvent, sp500, py.datetime(2007, 1, 1), py.datetime(2012, 1, 1),
      undefined, undefined, undefined, DataMappingMode.OpenInterest));
    if (continuousFutureOpenInterestMapping.length !== 9) {
      throw Object.assign(new Error(`Unexpected continuous future mapping event count: ${continuousFutureOpenInterestMapping.length}`), { name: "ValueError" });
    }
    const continuousFutureLastTradingDayMapping = py.list(this.history(SymbolChangedEvent, sp500, py.datetime(2007, 1, 1), py.datetime(2012, 1, 1),
      undefined, undefined, undefined, DataMappingMode.LastTradingDay));
    if (continuousFutureLastTradingDayMapping.length !== 9) {
      throw Object.assign(new Error(`Unexpected continuous future mapping event count: ${continuousFutureLastTradingDayMapping.length}`), { name: "ValueError" });
    }
    const openInterestTimes = continuousFutureOpenInterestMapping.map((x) => x.endTime.getTime());
    const lastTradingDayTimes = continuousFutureLastTradingDayMapping.map((x) => x.endTime.getTime());
    if (openInterestTimes.every((t, i) => t === lastTradingDayTimes[i])) {
      throw Object.assign(new Error("Unexpected continuous future mapping times"), { name: "ValueError" });
    }

    const dividends = py.list(this.history(Dividend, aapl, 360));
    this.debug(`dividends: ${dividends.length}`);
    if (dividends.length !== 6) {
      throw Object.assign(new Error(`Unexpected dividend count: ${dividends.length}`), { name: "ValueError" });
    }
    for (const dividend of dividends) {
      if (dividend.distribution === 0) {
        throw Object.assign(new Error(`Unexpected distribution: ${dividend.distribution}`), { name: "ValueError" });
      }
    }

    const splits = py.list(this.history(Split, aapl, 360));
    this.debug(`splits: ${splits.length}`);
    if (splits.length !== 2) {
      throw Object.assign(new Error(`Unexpected split count: ${splits.length}`), { name: "ValueError" });
    }
    for (const split of splits) {
      if (split.splitFactor === 0) {
        throw Object.assign(new Error(`Unexpected splitfactor: ${split.splitFactor}`), { name: "ValueError" });
      }
    }

    const cryptoFuture = QCSymbol.create("BTCUSD", SecurityType.CryptoFuture, Market.Binance);
    const marginInterests = py.list(this.history(MarginInterestRate, cryptoFuture, 24 * 3, Resolution.Hour));
    this.debug(`margin interest: ${marginInterests.length}`);
    if (marginInterests.length !== 8) {
      throw Object.assign(new Error(`Unexpected margin interest count: ${marginInterests.length}`), { name: "ValueError" });
    }
    for (const marginInterest of marginInterests) {
      if (marginInterest.interestRate === 0) {
        throw Object.assign(new Error(`Unexpected interestrate: ${marginInterest.interestRate}`), { name: "ValueError" });
      }
    }

    // last trading date on 2007-05-18
    const delistedSymbol = QCSymbol.create("AAA.1", SecurityType.Equity, Market.USA);
    const delistings = py.list(this.history(Delisting, delistedSymbol, py.datetime(2007, 5, 15), py.datetime(2007, 5, 21)));
    this.debug(`delistings: ${delistings.length}`);
    if (delistings.length !== 2) {
      throw Object.assign(new Error(`Unexpected delistings count: ${delistings.length}`), { name: "ValueError" });
    }
    if (delistings[0].type !== DelistingType.Warning) {
      throw Object.assign(new Error(`Unexpected delisting: ${delistings[0]}`), { name: "ValueError" });
    }
    if (delistings[1].type !== DelistingType.Delisted) {
      throw Object.assign(new Error(`Unexpected delisting: ${delistings[1]}`), { name: "ValueError" });
    }

    // gets remapped:
    // 2008-09-30 spwr -> spwra
    // 2011-11-17 spwra -> spwr
    const remappedSymbol = QCSymbol.create("SPWR", SecurityType.Equity, Market.USA);
    const symbolChangedEvents = py.list(this.history(SymbolChangedEvent, remappedSymbol, py.datetime(2007, 1, 1), py.datetime(2012, 1, 1)));
    this.debug(`symbol changed events: ${symbolChangedEvents.length}`);
    if (symbolChangedEvents.length !== 2) {
      throw Object.assign(new Error(`Unexpected SymbolChangedEvents count: ${symbolChangedEvents.length}`), { name: "ValueError" });
    }
    const firstEvent = symbolChangedEvents[0];
    if (firstEvent.oldSymbol !== "SPWR" || firstEvent.newSymbol !== "SPWRA" || !py.eq(firstEvent.endTime, py.datetime(2008, 9, 30))) {
      throw Object.assign(new Error(`Unexpected SymbolChangedEvents: ${firstEvent}`), { name: "ValueError" });
    }
    const secondEvent = symbolChangedEvents[1];
    if (secondEvent.newSymbol !== "SPWR" || secondEvent.oldSymbol !== "SPWRA" || !py.eq(secondEvent.endTime, py.datetime(2011, 11, 17))) {
      throw Object.assign(new Error(`Unexpected SymbolChangedEvents: ${secondEvent}`), { name: "ValueError" });
    }
  }

  /** on_data event is the primary entry point for your algorithm. Each new data point will be pumped in here. */
  onData(data: Slice) {
    if (!this.portfolio.invested) {
      this.setHoldings("AAPL", 1);
    }
  }
}
