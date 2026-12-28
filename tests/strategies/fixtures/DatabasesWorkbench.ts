// LEAN's static databases read from a strategy: the market hours database (every entry iterated as a dictionary of struct
// keys, exchange hours, holidays, early closes, the always-open hours), the symbol properties database (lot sizes, tick
// sizes, contract multipliers for an equity, a future, a crypto pair, a forex pair; the list of a market) and the globals.
export class DatabasesWorkbench extends QCAlgorithm {
  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    const mhdb = MarketHoursDatabase.fromDataFolder();
    const entries = [...mhdb.exchangeHoursListing];
    const byType = new Map<string, number>();
    let holidays = 0, earlyCloses = 0, lateOpens = 0, bad = 0;
    for (const kv of entries) {
      const key = kv.key;
      const entry = kv.value;
      byType.set(SecurityType[key.securityType], (byType.get(SecurityType[key.securityType]) ?? 0) + 1);
      const hours = entry.exchangeHours;
      holidays += hours.holidays.count;
      earlyCloses += hours.earlyCloses.count;
      lateOpens += hours.lateOpens.count;
      if (!hours.timeZone || hours.regularMarketDuration.totalHours <= 0 && !hours.isMarketAlwaysOpen) bad++;
    }
    const spy = mhdb.getExchangeHours(Market.USA, QCSymbol.create('SPY', SecurityType.Equity, Market.USA), SecurityType.Equity);
    const es = mhdb.getEntry(Market.CME, Futures.Indices.SP500EMini, SecurityType.Future);
    const always = SecurityExchangeHours.alwaysOpen(TimeZones.Utc);
    const firstKey = entries[0].key;
    this.debug(`mhdb entries=${entries.length} types=${[...byType].sort().map(([k, v]) => `${k}:${v}`).join(',')} holidays=${holidays} earlyCloses=${earlyCloses} lateOpens=${lateOpens} bad=${bad} firstKey=${firstKey.market}/${SecurityType[firstKey.securityType]}/${firstKey.symbol} keyString=${firstKey}`);
    this.debug(`spy tz=${spy.timeZone} regular=${spy.regularMarketDuration.totalHours} openMonday=${spy.isOpen(new Date(Date.UTC(2013, 9, 7, 10)), false)} openSaturday=${spy.isOpen(new Date(Date.UTC(2013, 9, 5, 10)), false)} thanksgiving=${spy.isDateOpen(new Date(Date.UTC(2013, 10, 28)))} earlyClose=${spy.getNextMarketClose(new Date(Date.UTC(2013, 10, 29, 10)), false).toISOString()} es tz=${es.exchangeHours.timeZone} dataTz=${es.dataTimeZone} alwaysOpen=${always.isMarketAlwaysOpen}`);
    const spdb = SymbolPropertiesDatabase.fromDataFolder();
    const equity = spdb.getSymbolProperties(Market.USA, QCSymbol.create('SPY', SecurityType.Equity, Market.USA), SecurityType.Equity, Currencies.USD);
    const future = spdb.getSymbolProperties(Market.CME, QCSymbol.create(Futures.Indices.SP500EMini, SecurityType.Future, Market.CME), SecurityType.Future, Currencies.USD);
    const crypto = spdb.getSymbolProperties(Market.Coinbase, QCSymbol.create('BTCUSD', SecurityType.Crypto, Market.Coinbase), SecurityType.Crypto, Currencies.USD);
    const forex = spdb.getSymbolProperties(Market.Oanda, QCSymbol.create('EURUSD', SecurityType.Forex, Market.Oanda), SecurityType.Forex, Currencies.USD);
    const coinbase = [...spdb.getSymbolPropertiesList(Market.Coinbase)];
    const [baseCurrency, quoteCurrency] = ((): [string, string] => { const pair = coinbase.find((kv) => kv.key.symbol === 'ETHBTC'); if (!pair) return ['?', '?']; const r = Crypto.decomposeCurrencyPair(QCSymbol.create('ETHBTC', SecurityType.Crypto, Market.Coinbase), pair.value, null!, null!) as unknown as [string, string]; return [r[0], r[1]]; })(); // two out parameters: placeholders in, [base, quote] back
    this.debug(`spdb equity lot=${equity.lotSize} tick=${equity.minimumPriceVariation} mult=${equity.contractMultiplier} desc=${equity.description} | future lot=${future.lotSize} tick=${future.minimumPriceVariation} mult=${future.contractMultiplier} quote=${future.quoteCurrency} | crypto lot=${crypto.lotSize} tick=${crypto.minimumPriceVariation} market=${crypto.marketTicker} | forex lot=${forex.lotSize} tick=${forex.minimumPriceVariation} pip=${forex.minimumPriceVariation * 10} | coinbasePairs=${coinbase.length} ethbtc=${baseCurrency}/${quoteCurrency}`);
    this.debug(`globals dataFolder=${Globals.DataFolder.length > 0} version=${Globals.Version} cache=${Globals.Cache.length > 0}`); // static properties of a static class keep their C# names in the typings
  }
}
