// A research workbench: what a user does in a notebook, in TypeScript against a QuantBook (tests/cli/tools.test.mjs runs it
// with `quantlean research --script` on the full data folder). A QuantBook's clock is now: history by periods counts back
// from today, so dates are the way to ask; QuantBook.Indicator returns Python data frames and is not in the TypeScript API
// (indicatorHistory is); a future needs a contract filter before futureHistory finds contracts (the default is empty).
export default async function main(qb: QuantBook) {
  const out = (k: string, v: unknown) => console.log(`check ${k}=${v}`);
  const attempt = (fn: () => unknown): string => { try { return `ok:${fn()}`; } catch (e) { return `error:${String((e as Error).message).split('\n')[0].slice(0, 140)}`; } };
  const spy = qb.addEquity('SPY', Resolution.Daily).symbol;
  const ibm = qb.addEquity('IBM', Resolution.Minute).symbol;
  const start = new Date(Date.UTC(2013, 9, 7));
  const end = new Date(Date.UTC(2013, 9, 12));
  out('clock', `${qb.time.getUTCFullYear() >= 2024} liveMode=${qb.liveMode} securities=${qb.securities.count}`);
  // history in every form
  const daily = qb.history(spy, start, end, Resolution.Daily).toArray();
  out('dailyBars', `${daily.length}:${daily[0]?.endTime.toISOString().slice(0, 10)}..${daily.at(-1)?.endTime.toISOString().slice(0, 10)}`);
  const slices = qb.history([spy, ibm], start, end, Resolution.Daily).toArray();
  out('slices', `${slices.length} keys=${[...new Set(slices.flatMap((s) => [...s.bars.keys].map((k) => k.value)))].sort().join(',')}`);
  const minutes = qb.history(ibm, new Date(Date.UTC(2013, 9, 7, 9, 30)), new Date(Date.UTC(2013, 9, 7, 10, 0)), Resolution.Minute).toArray();
  out('minuteBars', `${minutes.length} first=${minutes[0]?.time.toISOString()} close=${minutes[0]?.close}`);
  out('periodsHistory', attempt(() => qb.history(spy, 5, Resolution.Daily).toArray().length)); // periods count back from the QuantBook's clock (now)
  out('quoteHistory', attempt(() => qb.history(QuoteBar, ibm, new Date(Date.UTC(2013, 9, 7, 9, 30)), new Date(Date.UTC(2013, 9, 7, 9, 35)), Resolution.Minute).toArray().length));
  out('tickHistory', attempt(() => qb.history(Tick, ibm, new Date(Date.UTC(2013, 9, 7, 9, 30)), new Date(Date.UTC(2013, 9, 7, 9, 31)), Resolution.Tick).toArray().length));
  // indicators over history
  const sma = new SimpleMovingAverage(3);
  for (const bar of daily) sma.update(bar.endTime, bar.close);
  out('indicatorManual', `${sma.isReady} ${sma.current.value.toFixed(2)}`);
  out('ibmDaily', attempt(() => qb.history(ibm, start, end, Resolution.Daily).toArray().length));
  out('ibmMinuteNoRes', attempt(() => qb.history(ibm, new Date(Date.UTC(2013, 9, 7, 9, 30)), new Date(Date.UTC(2013, 9, 7, 10, 0))).toArray().length));
  out('ibmMinuteWholeDay', attempt(() => qb.history(ibm, new Date(Date.UTC(2013, 9, 7)), new Date(Date.UTC(2013, 9, 8)), Resolution.Minute).toArray().length));
  out('spyMinuteWholeDay', attempt(() => qb.history(spy, new Date(Date.UTC(2013, 9, 7)), new Date(Date.UTC(2013, 9, 8)), Resolution.Minute).toArray().length));
  // indicators over history: QCAlgorithm's indicatorHistory (QuantBook.Indicator returns Python data frames and is not in the TypeScript API)
  out('indicatorHistoryDates', attempt(() => { const h = qb.indicatorHistory(new RelativeStrengthIndex(3), spy, start, end, Resolution.Daily); return `${h.count} last=${h.current.get(h.current.count - 1).value.toFixed(2)}`; }));
  out('indicatorHistoryPeriods', attempt(() => qb.indicatorHistory(new RelativeStrengthIndex(3), spy, 5, Resolution.Daily).count)); // periods count back from now: no data
  out('barIndicatorHistory', attempt(() => qb.indicatorHistory(new AverageTrueRange(3), spy, start, end, Resolution.Daily).count));
  // options and futures: the histories are enumerables of slices
  const goog = qb.addEquity('GOOG', Resolution.Minute).symbol;
  out('optionHistory', attempt(() => { const slices = qb.optionHistory(goog, new Date(Date.UTC(2015, 11, 24, 9, 30)), new Date(Date.UTC(2015, 11, 24, 10, 0)), Resolution.Minute).toArray(); const chains = slices.filter((x) => x.optionChains.count > 0); const first = chains[0]; const contracts = first ? [...first.optionChains.values][0].contracts.count : 0; return `slices=${slices.length} withChains=${chains.length} contracts=${contracts}`; }));
  const future = qb.addFuture(Futures.Indices.SP500EMini, Resolution.Minute);
  out('futureHistoryNoFilter', attempt(() => qb.futureHistory(future.symbol, new Date(Date.UTC(2013, 9, 7, 9, 30)), new Date(Date.UTC(2013, 9, 7, 10, 0)), Resolution.Minute).toArray().length));
  future.setFilter(0, 182);
  out('futureHistory', attempt(() => { const slices = qb.futureHistory(future.symbol, new Date(Date.UTC(2013, 9, 7, 9, 30)), new Date(Date.UTC(2013, 9, 7, 10, 0)), Resolution.Minute).toArray(); const chains = slices.filter((x) => x.futureChains.count > 0); return `slices=${slices.length} withChains=${chains.length} contracts=${chains[0] ? [...chains[0].futureChains.values][0].contracts.count : 0}`; }));
  out('contractList', [...qb.futureChainProvider.getFutureContractList(future.symbol, new Date(Date.UTC(2013, 9, 7)))].map((s) => s.value).join(','));
  // fundamentals and universes
  out('fundamental', attempt(() => { const rows = [...qb.getFundamental(spy, 'MarketCap', new Date(Date.UTC(2014, 2, 25)), new Date(Date.UTC(2014, 2, 27)))]; return `${rows.length}:${rows.map((r) => `${r.constructor?.name ?? typeof r}`).slice(0, 2).join(',')}`; }));
  out('universeHistory', attempt(() => { const u = qb.addUniverse((f: Enumerable<Fundamental>) => f.toArray().slice(0, 3).map((x) => x.symbol)); const h = qb.universeHistory(u, new Date(Date.UTC(2014, 2, 25)), new Date(Date.UTC(2014, 2, 27))).toArray(); return `${h.length} days first=${h[0]?.toArray().length} type=${h[0]?.toArray()[0]?.constructor?.name}`; }));
  // the object store and the portfolio exist in research too
  qb.objectStore.save('research/note.txt', 'from research');
  out('objectStore', `${qb.objectStore.read('research/note.txt')} contains=${qb.objectStore.containsKey('research/note.txt')}`);
  out('portfolio', `cash=${qb.portfolio.cash} invested=${qb.portfolio.invested}`);
  out('securityPrice', `${qb.securities.get(spy).price} hasData=${qb.securities.get(spy).hasData}`);
  // a proxy in console.log / a plain misuse
  console.log('symbol as text', `${spy}`, String(ibm), JSON.stringify(spy));
  out('orderInResearch', attempt(() => OrderStatus[qb.marketOrder(spy, 1).status]));
  out('setStartDate', attempt(() => { qb.setStartDate(2013, 10, 7); return qb.startDate.toISOString().slice(0, 10); }));
}
