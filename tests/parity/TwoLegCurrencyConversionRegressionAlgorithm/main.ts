// Port of Algorithm.Python/TwoLegCurrencyConversionRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/TwoLegCurrencyConversionRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class TwoLegCurrencyConversionRegressionAlgorithm extends QCAlgorithm {
  declare _ethUsdSymbol: any;
  declare _ltcUsdSymbol: any;

  initialize() {
    this.setStartDate(2018, 4, 4);
    this.setEndDate(2018, 4, 4);
    this.setBrokerageModel(BrokerageName.GDAX, AccountType.Cash);
    // GDAX doesn't have LTCETH or ETHLTC, but they do have ETHUSD and LTCUSD to form a path between ETH and LTC
    this.setAccountCurrency("ETH");
    this.setCash("ETH", 100000);
    this.setCash("LTC", 100000);
    this.setCash("USD", 100000);
    this._ethUsdSymbol = this.addCrypto("ETHUSD", Resolution.Minute).symbol;
    this._ltcUsdSymbol = this.addCrypto("LTCUSD", Resolution.Minute).symbol;
  }

  onData(data: Slice) {
    if (!this.portfolio.invested) {
      this.marketOrder(this._ltcUsdSymbol, 1);
    }
  }

  onEndOfAlgorithm() {
    const ltcCash = py.getItem(this.portfolio.cashBook, "LTC");
    const conversionSymbols = py.list(ltcCash.currencyConversion.conversionRateSecurities).map((x: any) => x.symbol);
    if (py.len(conversionSymbols) !== 2) {
      throw Object.assign(new Error(`Expected two conversion rate securities for LTC to ETH, is ${py.len(conversionSymbols)}`), { name: "ValueError" });
    }
    if (!py.eq(conversionSymbols[0], this._ltcUsdSymbol)) {
      throw Object.assign(new Error(`Expected first conversion rate security from LTC to ETH to be ${this._ltcUsdSymbol}, is ${conversionSymbols[0]}`), { name: "ValueError" });
    }
    if (!py.eq(conversionSymbols[1], this._ethUsdSymbol)) {
      throw Object.assign(new Error(`Expected second conversion rate security from LTC to ETH to be ${this._ethUsdSymbol}, is ${conversionSymbols[1]}`), { name: "ValueError" });
    }
    const ltcUsdValue = py.getItem(this.securities, this._ltcUsdSymbol).getLastData().value;
    const ethUsdValue = py.getItem(this.securities, this._ethUsdSymbol).getLastData().value;
    const expectedConversionRate = (ltcUsdValue / ethUsdValue);
    const actualConversionRate = ltcCash.conversionRate;
    if (!py.eq(actualConversionRate, expectedConversionRate)) {
      throw Object.assign(new Error(`Expected conversion rate from LTC to ETH to be ${expectedConversionRate}, is ${actualConversionRate}`), { name: "ValueError" });
    }
  }
}
