// The API sweep (modules/api-sweep.ts) over derivative and multi-currency objects: a GOOG option chain, a contract and its
// Greeks, the option security and its symbol properties, an option strategy; an ES futures chain and contract; a crypto
// security with its cash book entries. Dated by the data: 2015-12-24 for the options (the futures and crypto are added by
// explicit contract symbols so the one day serves all three).
import { Sweeper } from './modules/api-sweep';

export class ApiSweepDerivativesWorkbench extends QCAlgorithm {
  private option!: QCSymbol;
  private sweeper!: Sweeper;
  private done = false;

  initialize(): void {
    this.setStartDate(2015, 12, 24);
    this.setEndDate(2015, 12, 24);
    this.setCash(1_000_000);
    const option = this.addOption('GOOG', Resolution.Minute);
    option.setFilter((u: OptionFilterUniverse) => u.strikes(-2, 2).expiration(0, 10));
    this.option = option.symbol;
    this.setSecurityInitializer((s: Security) => { s.setMarketPrice(this.getLastKnownPrice(s)); });
    this.sweeper = new Sweeper(this.option.underlying);
  }

  onData(slice: Slice): void {
    if (this.done || !slice.optionChains.containsKey(this.option)) return;
    const chain = slice.optionChains.get(this.option);
    const contract = [...chain].find((c) => c.right === OptionRight.Call);
    if (!contract) return;
    this.done = true;
    const optionSecurity = this.securities.get(contract.symbol) as Option;
    const canonical = this.securities.get(this.option) as Option;
    this.sweeper.sweep('optionChains', slice.optionChains);
    this.sweeper.sweep('chain', chain);
    this.sweeper.sweep('contract', contract);
    this.sweeper.sweep('greeks', contract.greeks);
    this.sweeper.sweep('contractSymbol', contract.symbol);
    this.sweeper.sweep('contractId', contract.symbol.id);
    this.sweeper.sweep('optionSecurity', optionSecurity);
    this.sweeper.sweep('canonicalOption', canonical);
    this.sweeper.sweep('optionProperties', optionSecurity.symbolProperties);
    this.sweeper.sweep('optionHolding', this.portfolio.get(contract.symbol));
    this.sweeper.sweep('priceModel', optionSecurity.priceModel);
    this.sweeper.sweep('underlying', this.securities.get(this.option.underlying));
    const expiry = contract.expiry;
    const strikes = [...chain].filter((c) => c.right === OptionRight.Call && c.expiry.getTime() === expiry.getTime()).map((c) => c.strike).sort((a, b) => a - b);
    const strategy = OptionStrategies.bullCallSpread(this.option, strikes[0], strikes[strikes.length - 1], expiry);
    this.sweeper.sweep('strategy', strategy);
    this.sweeper.sweep('strategyLeg', strategy.optionLegs.get(0));
    this.sweeper.sweep('universeSettings', this.universeSettings);
    // a futures contract and a crypto pair added by symbol, so their security types are swept on the same day
    const es = this.addFutureContract(QCSymbol.createFuture(Futures.Indices.SP500EMini, Market.CME, new Date(Date.UTC(2016, 2, 18))), Resolution.Minute);
    this.sweeper.sweep('futureContract', es);
    this.sweeper.sweep('futureSymbol', es.symbol);
    this.sweeper.sweep('futureProperties', es.symbolProperties);
    const btc = this.addCrypto('BTCUSD', Resolution.Minute, Market.Coinbase);
    this.sweeper.sweep('crypto', btc);
    this.sweeper.sweep('cryptoCash', this.portfolio.cashBook.get('BTC'));
    this.sweeper.sweep('cashBook', this.portfolio.cashBook);
  }

  onEndOfAlgorithm(): void { this.sweeper.print(this); }
}
