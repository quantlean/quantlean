// Port of Algorithm.Python/OptionChainProviderAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OptionChainProviderAlgorithm.cs.
import * as py from '../_prelude/py';

export class OptionChainProviderAlgorithm extends QCAlgorithm {
  declare contract: any;
  declare contractsAdded: any;
  declare equity: any;
  declare underlyingPrice: any;

  initialize() {
    this.setStartDate(2015, 12, 24);
    this.setEndDate(2015, 12, 24);
    this.setCash(100000);
    // add the underlying asset
    this.equity = this.addEquity("GOOG", Resolution.Minute);
    this.equity.setDataNormalizationMode(DataNormalizationMode.Raw);
    // initialize the option contract with empty string
    this.contract = "";
    this.contractsAdded = new Set();
  }

  onData(data: Slice) {
    if (!(py.getItem(this.portfolio, this.equity.symbol).invested)) {
      this.marketOrder(this.equity.symbol, 100);
    }
    if (!((py.truthy(this.securities.containsKey(this.contract)) && py.getItem(this.portfolio, this.contract).invested))) {
      this.contract = this.optionsFilter(data);
    }
    if ((py.truthy(this.securities.containsKey(this.contract)) && !(py.getItem(this.portfolio, this.contract).invested))) {
      this.marketOrder(this.contract, -1);
    }
  }

  /**
   * OptionChainProvider gets a list of option contracts for an underlying symbol at requested date.
   * Then you can manually filter the contract list returned by GetOptionContractList.
   * The manual filtering will be limited to the information included in the Symbol
   * (strike, expiration, type, style) and/or prices from a History call
   */
  optionsFilter(data: any) {
    let contract: any;
    const contracts = this.optionChainProvider.getOptionContractList(this.equity.symbol, data.time);
    this.underlyingPrice = py.getItem(this.securities, this.equity.symbol).price;
    // filter the out-of-money call options from the contract list which expire in 10 to 30 days from now on
    const otmCalls = py.list(contracts).filter((i: any) => (i.id.optionRight === OptionRight.Call && (i.id.strikePrice - this.underlyingPrice) > 0 && (10 < py.sub(i.id.date, data.time).days && py.sub(i.id.date, data.time).days < 30))).map((i: any) => i);
    if (py.len(otmCalls) > 0) {
      contract = py.sorted(py.sorted(otmCalls, (x: any) => x.id.date), (x: any) => (x.id.strikePrice - this.underlyingPrice))[0];
      if (!py.contains(this.contractsAdded, contract)) {
        this.contractsAdded.add(contract);
        // use AddOptionContract() to subscribe to the data for specified contract
        this.addOptionContract(contract, Resolution.Minute);
      }
      return contract;
    } else {
      return "";
    }
    return null as any; // Python falls through to None
  }
}
