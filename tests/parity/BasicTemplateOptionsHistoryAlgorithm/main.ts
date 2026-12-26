// Port of Algorithm.Python/BasicTemplateOptionsHistoryAlgorithm.py (draft by scripts/py2ts.py, then hand edited; py2ts: manual). Expected statistics: Algorithm.CSharp/BasicTemplateOptionsHistoryAlgorithm.cs.
// Where the Python twin diverges from the C# original, this port follows the C#: OnSecuritiesChanged skips GOOG with
// continue (the Python returns) and reads the typed History of the contract (the Python uses a pandas frame).
import * as py from '../_prelude/py';

/** This example demonstrates how to get access to options history for a given underlying equity security. */
export class BasicTemplateOptionsHistoryAlgorithm extends QCAlgorithm {
  initialize() {
    this.setStartDate(2015, 12, 24);
    this.setEndDate(2015, 12, 24);
    this.setCash(1000000);
    const option = this.addOption("GOOG");
    // add the initial contract filter
    // SetFilter method accepts timedelta objects or integer for days.
    // The following statements yield the same filtering criteria
    option.setFilter(-2, +2, 0, 180);
    // option.set_filter(-2,2, timedelta(0), timedelta(180))
    // set the pricing model for Greeks and volatility
    // find more pricing models https://www.quantconnect.com/lean/documentation/topic27704.html
    option.priceModel = OptionPriceModels.blackScholes();
    // set the warm-up period for the pricing model
    this.setWarmUp(TimeSpan.fromDays(4));
    // set the benchmark to be the initial cash
    this.setBenchmark((x: any) => 1000000);
  }

  onData(slice: Slice) {
    let volatility: any;
    if (this.isWarmingUp) {
      return;
    }
    if (!this.portfolio.invested) {
      for (const chain of py.iter(slice.optionChains)) {
        volatility = py.getItem(this.securities, chain.key.underlying).volatilityModel.volatility;
        for (const contract of py.iter(chain.value)) {
          this.log(py.format("{0},Bid={1} Ask={2} Last={3} OI={4} sigma={5:.3f} NPV={6:.3f}                               delta={7:.3f} gamma={8:.3f} vega={9:.3f} beta={10:.2f} theta={11:.2f} IV={12:.2f}", contract.symbol.value, contract.bidPrice, contract.askPrice, contract.lastPrice, contract.openInterest, volatility, contract.theoreticalPrice, contract.greeks.delta, contract.greeks.gamma, contract.greeks.vega, contract.greeks.rho, (contract.greeks.theta / 365), contract.impliedVolatility));
        }
      }
    }
  }

  onSecuritiesChanged(changes: SecurityChanges) {
    for (const change of py.iter(changes.addedSecurities)) {
      if (change.symbol.value === "GOOG") continue;
      const history = this.history(change.symbol, 10, Resolution.Minute);
      for (const data of py.sorted(py.list(history), (x: any) => x.time, true).slice(0, 3)) {
        this.log(`History: ${data.symbol.value}: ${py.str(data.time)} > ${data.close}`);
      }
    }
  }
}
