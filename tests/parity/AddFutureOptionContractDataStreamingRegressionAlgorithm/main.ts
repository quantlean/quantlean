// Port of Algorithm.Python/AddFutureOptionContractDataStreamingRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/AddFutureOptionContractDataStreamingRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class AddFutureOptionContractDataStreamingRegressionAlgorithm extends QCAlgorithm {
  declare dataReceived: any;
  declare es19m20: any;
  declare es20h20: any;
  declare expectedSymbolsReceived: any;
  declare invested: any;
  declare onDataReached: any;
  declare symbolsReceived: any;

  initialize() {
    let optionChains: any;
    this.onDataReached = false;
    this.invested = false;
    this.symbolsReceived = [];
    this.expectedSymbolsReceived = [];
    this.dataReceived = new Map<any, any>();
    this.setStartDate(2020, 1, 4);
    this.setEndDate(2020, 1, 8);
    this.es20h20 = this.addFutureContract(QCSymbol.createFuture(Futures.Indices.SP500EMini, Market.CME, py.datetime(2020, 3, 20)), Resolution.Minute).symbol;
    this.es19m20 = this.addFutureContract(QCSymbol.createFuture(Futures.Indices.SP500EMini, Market.CME, py.datetime(2020, 6, 19)), Resolution.Minute).symbol;
    // Get option contract lists for 2020/01/05 (timedelta(days=1)) because Lean has local data for that date
    optionChains = py.list(this.optionChainProvider.getOptionContractList(this.es20h20, py.add(this.time, py.timedelta({ days: 1 }))));
    optionChains.push(...py.list(this.optionChainProvider.getOptionContractList(this.es19m20, py.add(this.time, py.timedelta({ days: 1 })))));
    for (const optionContract of optionChains) {
      this.expectedSymbolsReceived.push(this.addFutureOptionContract(optionContract, Resolution.Minute).symbol);
    }
  }

  onData(data: Slice) {
    let hasOptionQuoteBars: any;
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
    if ((py.truthy(data.containsKey(this.es20h20)) && py.truthy(data.containsKey(this.es19m20)))) {
      this.setHoldings(this.es20h20, 0.2);
      this.setHoldings(this.es19m20, 0.2);
      this.invested = true;
    }
  }

  onEndOfAlgorithm() {
    let data: any;
    let nonDupeDataCount: any;
    this.symbolsReceived = py.list(new Set(this.symbolsReceived));
    this.expectedSymbolsReceived = py.list(new Set(this.expectedSymbolsReceived));
    if (!this.onDataReached) {
      throw Object.assign(new Error("OnData() was never called."), { name: "AssertionError" });
    }
    if (py.len(this.symbolsReceived) !== py.len(this.expectedSymbolsReceived)) {
      throw Object.assign(new Error(`Expected ${py.len(this.expectedSymbolsReceived)} option contracts Symbols, found ${py.len(this.symbolsReceived)}`), { name: "AssertionError" });
    }
    const missingSymbols = py.list(this.expectedSymbolsReceived).filter((expectedSymbol: any) => !py.contains(this.symbolsReceived, expectedSymbol)).map((expectedSymbol: any) => expectedSymbol.value);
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
