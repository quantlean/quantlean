// Port of Algorithm.Python/CustomDataIconicTypesAddDataRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CustomDataIconicTypesAddDataRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class CustomDataIconicTypesAddDataRegressionAlgorithm extends QCAlgorithm {
  declare googlEquity: any;

  initialize() {
    let customDataNoCache: any;
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    const twxEquity = this.addEquity("TWX", Resolution.Daily).symbol;
    const customTwxSymbol = this.addData(LinkedData, twxEquity, Resolution.Daily).symbol;
    this.googlEquity = this.addEquity("GOOGL", Resolution.Daily).symbol;
    const customGooglSymbol = this.addData(LinkedData, "GOOGL", Resolution.Daily).symbol;
    const unlinkedDataSymbol = this.addData(UnlinkedData, "GOOGL", Resolution.Daily).symbol;
    const unlinkedDataSymbolUnderlyingEquity = QCSymbol.create("MSFT", SecurityType.Equity, Market.USA);
    const unlinkedDataSymbolUnderlying = this.addData(UnlinkedData, unlinkedDataSymbolUnderlyingEquity, Resolution.Daily).symbol;
    const optionSymbol = this.addOption("TWX", Resolution.Minute).symbol;
    const customOptionSymbol = this.addData(LinkedData, optionSymbol, Resolution.Daily).symbol;
    if (!py.eq(customTwxSymbol.underlying, twxEquity)) {
      throw Object.assign(new Error(`Underlying symbol for ${customTwxSymbol} is not equal to TWX equity. Expected ${twxEquity} got ${customTwxSymbol.underlying}`), { name: "AssertionError" });
    }
    if (!py.eq(customGooglSymbol.underlying, this.googlEquity)) {
      throw Object.assign(new Error(`Underlying symbol for ${customGooglSymbol} is not equal to GOOGL equity. Expected ${this.googlEquity} got ${customGooglSymbol.underlying}`), { name: "AssertionError" });
    }
    if (unlinkedDataSymbol.hasUnderlying) {
      throw Object.assign(new Error(`Unlinked data type (no underlying) has underlying when it shouldn't. Found ${unlinkedDataSymbol.underlying}`), { name: "AssertionError" });
    }
    if (!unlinkedDataSymbolUnderlying.hasUnderlying) {
      throw Object.assign(new Error("Unlinked data type (with underlying) has no underlying Symbol even though we added with Symbol"), { name: "AssertionError" });
    }
    if (!py.eq(unlinkedDataSymbolUnderlying.underlying, unlinkedDataSymbolUnderlyingEquity)) {
      throw Object.assign(new Error(`Unlinked data type underlying does not equal equity Symbol added. Expected ${unlinkedDataSymbolUnderlyingEquity} got ${unlinkedDataSymbolUnderlying.underlying}`), { name: "AssertionError" });
    }
    if (!py.eq(customOptionSymbol.underlying, optionSymbol)) {
      throw Object.assign(new Error(`Option symbol not equal to custom underlying symbol. Expected ${optionSymbol} got ${customOptionSymbol.underlying}`), { name: "AssertionError" });
    }
    try {
      customDataNoCache = this.addData(LinkedData, "AAPL", Resolution.Daily);
      throw Object.assign(new Error("AAPL was found in the SymbolCache, though it should be missing"), { name: "AssertionError" });
    } catch (e: any) {
      return;
    }
  }

  /**
   * OnData event is the primary entry point for your algorithm. Each new data point will be pumped in here.
   *
   * Arguments:
   *     data: Slice object keyed by symbol containing the stock data
   */
  onData(data: Slice) {
    if ((!this.portfolio.invested && py.len(this.transactions.getOpenOrders()) === 0)) {
      this.setHoldings(this.googlEquity, 0.5);
    }
  }
}
