// Port of Algorithm.Python/AddFutureOptionSingleOptionChainSelectedInUniverseFilterRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/AddFutureOptionSingleOptionChainSelectedInUniverseFilterRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class AddFutureOptionSingleOptionChainSelectedInUniverseFilterRegressionAlgorithm extends QCAlgorithm {
  declare dataReceived: any;
  declare es: any;
  declare expectedSymbolsReceived: any;
  declare invested: any;
  declare onDataReached: any;
  declare optionFilterRan: any;
  declare symbolsReceived: any;

  initialize() {
    this.invested = false;
    this.onDataReached = false;
    this.optionFilterRan = false;
    this.symbolsReceived = [];
    this.expectedSymbolsReceived = [];
    this.dataReceived = new Map<any, any>();
    this.setStartDate(2020, 1, 4);
    this.setEndDate(2020, 1, 8);
    this.es = this.addFuture(Futures.Indices.SP500EMini, Resolution.Minute, Market.CME);
    this.es.setFilter((futureFilter: any) => futureFilter.expiration(0, 365).expirationCycle([3, 6]));
    this.addFutureOption(this.es.symbol, this.optionContractUniverseFilterFunction.bind(this));
  }

  optionContractUniverseFilterFunction(optionContracts: OptionFilterUniverse) {
    this.optionFilterRan = true;
    const expiryDates = py.list(new Set(py.list(optionContracts).map((x: any) => x.symbol.underlying.id.date)));
    const expiry = (!py.any(expiryDates) ? null : expiryDates[0]);
    const symbols = py.list(optionContracts).map((x: any) => x.symbol.underlying);
    const symbol = (!py.any(symbols) ? null : symbols[0]);
    if ((expiry == null || symbol == null)) {
      throw Object.assign(new Error("Expected a single Option contract in the chain, found 0 contracts"), { name: "AssertionError" });
    }
    this.expectedSymbolsReceived.push(...py.list(py.list(optionContracts).map((x: any) => x.symbol)));
    return optionContracts;
  }

  onData(data: Slice) {
    let hasOptionQuoteBars: any;
    let futureInvested: any;
    let optionInvested: any;
    let future: any;
    if (!data.hasData) {
      return;
    }
    this.onDataReached = true;
    hasOptionQuoteBars = false;
    for (const qb of py.values(data.quoteBars)) {
      if (qb.symbol.securityType !== SecurityType.FutureOption) {
        continue;
      }
      hasOptionQuoteBars = true;
      this.symbolsReceived.push(qb.symbol);
      if (!py.contains(this.dataReceived, qb.symbol)) {
        py.setItem(this.dataReceived, qb.symbol, []);
      }
      py.getItem(this.dataReceived, qb.symbol).push(qb);
    }
    if ((this.invested || !py.truthy(hasOptionQuoteBars))) {
      return;
    }
    for (const chain of py.sorted(py.values(data.optionChains), (chain: any) => chain.symbol.underlying.id.date)) {
      futureInvested = false;
      optionInvested = false;
      for (const option of py.keys(chain.contracts)) {
        if ((py.truthy(futureInvested) && py.truthy(optionInvested))) {
          return;
        }
        future = option.underlying;
        if ((!py.truthy(optionInvested) && py.truthy(data.containsKey(option)))) {
          this.marketOrder(option, 1);
          this.invested = true;
          optionInvested = true;
        }
        if ((!py.truthy(futureInvested) && py.truthy(data.containsKey(future)))) {
          this.marketOrder(future, 1);
          this.invested = true;
          futureInvested = true;
        }
      }
    }
  }

  onEndOfAlgorithm() {
    let data: any;
    let nonDupeDataCount: any;
    super.onEndOfAlgorithm();
    this.symbolsReceived = py.list(new Set(this.symbolsReceived));
    this.expectedSymbolsReceived = py.list(new Set(this.expectedSymbolsReceived));
    if (!this.optionFilterRan) {
      throw Object.assign(new Error("Option chain filter was never ran"), { name: "AssertionError" });
    }
    if (!this.onDataReached) {
      throw Object.assign(new Error("OnData() was never called."), { name: "AssertionError" });
    }
    if (py.len(this.symbolsReceived) !== py.len(this.expectedSymbolsReceived)) {
      throw Object.assign(new Error(`Expected ${py.len(this.expectedSymbolsReceived)} option contracts Symbols, found ${py.len(this.symbolsReceived)}`), { name: "AssertionError" });
    }
    const missingSymbols = py.list(this.expectedSymbolsReceived).filter((expectedSymbol: any) => !py.contains(this.symbolsReceived, expectedSymbol)).map((expectedSymbol: any) => expectedSymbol);
    if (py.any(missingSymbols)) {
      throw Object.assign(new Error(`Symbols: "${py.list(missingSymbols).join(", ")}" were not found in OnData`), { name: "AssertionError" });
    }
    for (const expectedSymbol of this.expectedSymbolsReceived) {
      data = py.getItem(this.dataReceived, expectedSymbol);
      for (const dataPoint of py.iter(data)) {
        dataPoint.endTime = py.datetime(1970, 1, 1);
      }
      nonDupeDataCount = py.len(new Set(data));
      if (nonDupeDataCount < 1000) {
        throw Object.assign(new Error(`Received too few data points. Expected >=1000, found ${nonDupeDataCount} for ${expectedSymbol}`), { name: "AssertionError" });
      }
    }
  }
}
