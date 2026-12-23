// Port of Algorithm.Python/IndexOptionCallITMGreeksExpiryRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/IndexOptionCallITMGreeksExpiryRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class IndexOptionCallITMGreeksExpiryRegressionAlgorithm extends QCAlgorithm {
  declare expectedOptionContract: any;
  declare invested: any;
  declare onDataCalls: any;
  declare spx: any;
  declare spxOption: any;
  declare spxOptionContract: any;
  declare spxOptions: any;

  initialize() {
    this.onDataCalls = 0;
    this.invested = false;
    this.setStartDate(2021, 1, 4);
    this.setEndDate(2021, 1, 31);
    const spx = this.addIndex("SPX", Resolution.Minute);
    spx.volatilityModel = new StandardDeviationOfReturnsVolatilityModel(60, Resolution.Minute, py.timedelta({ minutes: 1 }));
    this.spx = spx.symbol;
    // Select an index option call expiring ITM, and add it to the algorithm.
    this.spxOptions = py.list(this.optionChain(this.spx));
    this.spxOptions = py.list(this.spxOptions).filter((i: any) => (i.id.strikePrice <= 3200 && i.id.optionRight === OptionRight.Call && py.year(i.id.date) === 2021 && py.month(i.id.date) === 1)).map((i: any) => i);
    this.spxOptionContract = py.list(py.sorted(this.spxOptions, (x: any) => x.id.strikePrice, true))[0];
    this.spxOption = this.addIndexOptionContract(this.spxOptionContract, Resolution.Minute);
    this.spxOption.priceModel = OptionPriceModels.blackScholes();
    this.expectedOptionContract = QCSymbol.createOption(this.spx, Market.USA, OptionStyle.European, OptionRight.Call, 3200, py.datetime(2021, 1, 15));
    if (!py.eq(this.spxOption.symbol, this.expectedOptionContract)) {
      throw Object.assign(new Error(`Contract ${this.expectedOptionContract} was not found in the chain`), { name: "AssertionError" });
    }
  }

  onData(data: Slice) {
    if ((this.invested || this.onDataCalls < 40)) {
      this.onDataCalls += 1;
      return;
    }
    this.onDataCalls += 1;
    if (data.optionChains.count === 0) {
      return;
    }
    if (py.all(py.list(py.values(data.optionChains)).map((o: any) => py.any(py.list(py.values(o.contracts)).map((c: any) => !py.contains(data, c.symbol)))))) {
      return;
    }
    if (py.len(py.list(py.values(py.list(py.values(data.optionChains))[0].contracts))) === 0) {
      throw Object.assign(new Error(`No contracts found in the option ${py.list(py.keys(data.optionChains))[0]}`), { name: "AssertionError" });
    }
    const deltas = py.list(this.sortByMaxVolume(data)).map((i: any) => i.greeks.delta);
    const gammas = py.list(this.sortByMaxVolume(data)).map((i: any) => i.greeks.gamma); // data.option_chains.values().order_by_descending(y => y.contracts.values().sum(x => x.volume)).first().contracts.values().select(x => x.greeks.gamma).to_list()
    const rho = py.list(this.sortByMaxVolume(data)).map((i: any) => i.greeks.rho); // data.option_chains.values().order_by_descending(y => y.contracts.values().sum(x => x.volume)).first().contracts.values().select(x => x.greeks.rho).to_list()
    const theta = py.list(this.sortByMaxVolume(data)).map((i: any) => i.greeks.theta); // data.option_chains.values().order_by_descending(y => y.contracts.values().sum(x => x.volume)).first().contracts.values().select(x => x.greeks.theta).to_list()
    const vega = py.list(this.sortByMaxVolume(data)).map((i: any) => i.greeks.vega); // data.option_chains.values().order_by_descending(y => y.contracts.values().sum(x => x.volume)).first().contracts.values().select(x => x.greeks.vega).to_list()
    // The commented out test cases all return zero.
    // This is because of failure to evaluate the greeks in the option pricing model, most likely
    // due to us not clearing the default 30 day requirement for the volatility model to start being updated.
    if (py.any(py.list(deltas).filter((i: any) => i === 0).map((i: any) => i))) {
      throw Object.assign(new Error("Option contract Delta was equal to zero"), { name: "AssertionError" });
    }
    // Delta is 1, therefore we expect a gamma of 0
    if (py.any(py.list(gammas).filter((i: any) => i === 0).map((i: any) => i))) {
      throw Object.assign(new Error("Option contract Gamma was equal to zero"), { name: "AssertionError" });
    }
    if (py.any(py.list(rho).filter((i: any) => i === 0).map((i: any) => i))) {
      throw Object.assign(new Error("Option contract Rho was equal to zero"), { name: "AssertionError" });
    }
    if (py.any(py.list(theta).filter((i: any) => i === 0).map((i: any) => i))) {
      throw Object.assign(new Error("Option contract Theta was equal to zero"), { name: "AssertionError" });
    }
    // The strike is far away from the underlying asset's price, and we're very close to expiry.
    // Zero is an expected value here.
    if (py.any(py.list(vega).filter((i: any) => py.eq(vega, 0)).map((i: any) => i))) {
      throw Object.assign(new Error("Option contract Vega was equal to zero"), { name: "AggregateException" });
    }
    if (!this.invested) {
      this.setHoldings(py.list(py.values(py.list(py.values(data.optionChains))[0].contracts))[0].symbol, 1);
      this.invested = true;
    }
  }

  // <summary>
  // Run at the end of the algorithm to ensure the algorithm has no holdings
  // </summary>
  // <exception cref="Exception">The algorithm has holdings</exception>
  onEndOfAlgorithm() {
    if (this.portfolio.invested) {
      throw Object.assign(new Error(`Expected no holdings at end of algorithm, but are invested in: ${py.list(py.keys(this.portfolio)).join(", ")}`), { name: "AssertionError" });
    }
    if (!this.invested) {
      throw Object.assign(new Error(`Never checked greeks, maybe we have no option data?`), { name: "AssertionError" });
    }
  }

  sortByMaxVolume(data: Slice) {
    const chain = py.list(py.sorted(py.list(py.values(data.optionChains)), (x: any) => py.sum(py.list(py.values(x.contracts)).map((j: any) => j.volume)), true)).map((i: any) => i)[0];
    return py.values(chain.contracts);
  }
}
