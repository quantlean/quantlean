// Port of Algorithm.Python/ManuallySetMarketHoursAndSymbolPropertiesDatabaseEntriesAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ManuallySetMarketHoursAndSymbolPropertiesDatabaseEntriesAlgorithm.cs.
import * as py from '../_prelude/py';

/**
 * Algorithm illustrating how to manually set market hours and symbol properties database entries to be picked up by the algorithm's securities.
 * This specific case illustrates how to do it for CFDs to match InteractiveBrokers brokerage, which has different market hours
 * depending on the CFD underlying asset.
 */
export class ManuallySetMarketHoursAndSymbolPropertiesDatabaseEntriesAlgorithm extends QCAlgorithm {
  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.setBrokerageModel(BrokerageName.InteractiveBrokersBrokerage);
    // Some brokerages like InteractiveBrokers make a difference on CFDs depending on the underlying (equity, index, metal, forex).
    // Depending on this, the market hours can be different. In order to be more specific with the market hours,
    // we can set the MarketHoursDatabase entry for the CFDs.
    // Equity CFDs are usually traded the same hours as the equity market.
    const equityMarketHoursEntry = this.marketHoursDatabase.getEntry(Market.USA, QCSymbol.Empty, SecurityType.Equity);
    this.marketHoursDatabase.setEntry(Market.InteractiveBrokers, "", SecurityType.Cfd, equityMarketHoursEntry.exchangeHours, equityMarketHoursEntry.dataTimeZone);
    // The same can be done for the symbol properties, in case they are different depending on the underlying
    const equitySymbolProperties = this.symbolPropertiesDatabase.getSymbolProperties(Market.USA, QCSymbol.Empty, SecurityType.Equity, Currencies.USD);
    this.symbolPropertiesDatabase.setEntry(Market.InteractiveBrokers, "", SecurityType.Cfd, equitySymbolProperties);
    const spyCfd = this.addCfd("SPY", undefined, Market.InteractiveBrokers);
    if (!py.eq(JSON.stringify(spyCfd.exchange.hours), JSON.stringify(equityMarketHoursEntry.exchangeHours))) {
      throw Object.assign(new Error("Expected the SPY CFD market hours to be the same as the underlying equity market hours."), { name: "AssertionError" });
    }
    if (!(py.truthy(this.symbolPropertiesAreEquivalent(spyCfd.symbolProperties, equitySymbolProperties)))) {
      throw Object.assign(new Error("Expected the SPY CFD symbol properties to be the same as the underlying equity symbol properties."), { name: "AssertionError" });
    }
    // We can also do it for a specific ticker
    const audUsdForexMarketHoursEntry = this.marketHoursDatabase.getEntry(Market.Oanda, QCSymbol.Empty, SecurityType.Forex);
    this.marketHoursDatabase.setEntry(Market.InteractiveBrokers, "AUDUSD", SecurityType.Cfd, audUsdForexMarketHoursEntry.exchangeHours, audUsdForexMarketHoursEntry.dataTimeZone);
    const audUsdForexSymbolProperties = this.symbolPropertiesDatabase.getSymbolProperties(Market.Oanda, "AUDUSD", SecurityType.Forex, Currencies.USD);
    this.symbolPropertiesDatabase.setEntry(Market.InteractiveBrokers, "AUDUSD", SecurityType.Cfd, audUsdForexSymbolProperties);
    const audUsdCfd = this.addCfd("AUDUSD", undefined, Market.InteractiveBrokers);
    if (!py.eq(JSON.stringify(audUsdCfd.exchange.hours), JSON.stringify(audUsdForexMarketHoursEntry.exchangeHours))) {
      throw Object.assign(new Error("Expected the AUDUSD CFD market hours to be the same as the underlying forex market hours."), { name: "AssertionError" });
    }
    if (!(py.truthy(this.symbolPropertiesAreEquivalent(audUsdCfd.symbolProperties, audUsdForexSymbolProperties)))) {
      throw Object.assign(new Error("Expected the AUDUSD CFD symbol properties to be the same as the underlying forex symbol properties."), { name: "AssertionError" });
    }
  }

  symbolPropertiesAreEquivalent(a: any, b: any) {
    return (py.eq(a.description, b.description) && py.eq(a.quoteCurrency, b.quoteCurrency) && py.eq(a.contractMultiplier, b.contractMultiplier) && py.eq(a.minimumPriceVariation, b.minimumPriceVariation) && py.eq(a.lotSize, b.lotSize) && py.eq(a.marketTicker, b.marketTicker) && py.eq(a.minimumOrderSize, b.minimumOrderSize) && py.eq(a.priceMagnifier, b.priceMagnifier) && py.eq(a.strikeMultiplier, b.strikeMultiplier));
  }
}
