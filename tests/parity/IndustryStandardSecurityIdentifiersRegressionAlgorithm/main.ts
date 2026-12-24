// Port of Algorithm.Python/IndustryStandardSecurityIdentifiersRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/IndustryStandardSecurityIdentifiersRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class IndustryStandardSecurityIdentifiersRegressionAlgorithm extends QCAlgorithm {
  initialize() {
    this.setStartDate(2014, 6, 5);
    this.setEndDate(2014, 6, 5);
    const equity = this.addEquity("AAPL").symbol;
    const cusip = equity.cusip;
    const compositeFigi = equity.compositeFIGI;
    const sedol = equity.sedol;
    const isin = equity.isin;
    const cik = equity.cik;
    this.checkSymbolRepresentation(cusip, "CUSIP");
    this.checkSymbolRepresentation(compositeFigi, "Composite FIGI");
    this.checkSymbolRepresentation(sedol, "SEDOL");
    this.checkSymbolRepresentation(isin, "ISIN");
    this.checkSymbolRepresentation(`${cik}`, "CIK");
    // Check Symbol API vs QCAlgorithm API
    this.checkApIsSymbolRepresentations(cusip, this.cusip(equity), "CUSIP");
    this.checkApIsSymbolRepresentations(compositeFigi, this.compositeFIGI(equity), "Composite FIGI");
    this.checkApIsSymbolRepresentations(sedol, this.sedol(equity), "SEDOL");
    this.checkApIsSymbolRepresentations(isin, this.isin(equity), "ISIN");
    this.checkApIsSymbolRepresentations(`${cik}`, `${this.cik(equity)}`, "CIK");
    this.log(`
_aapl CUSIP: ${cusip}
_aapl Composite FIGI: ${compositeFigi}
_aapl SEDOL: ${sedol}
_aapl ISIN: ${isin}
_aapl CIK: ${cik}`);
  }

  checkSymbolRepresentation(symbol: string, standard: string) {
    if (!py.truthy(symbol)) {
      throw Object.assign(new Error(`${standard} symbol representation is null or empty`), { name: "AssertionError" });
    }
  }

  checkApIsSymbolRepresentations(symbolApiSymbol: string, algorithmApiSymbol: string, standard: string) {
    if (!py.eq(symbolApiSymbol, algorithmApiSymbol)) {
      throw Object.assign(new Error(`Symbol API ${standard} symbol representation (${symbolApiSymbol}) does not match QCAlgorithm API ${standard} symbol representation (${algorithmApiSymbol})`), { name: "AssertionError" });
    }
  }
}
