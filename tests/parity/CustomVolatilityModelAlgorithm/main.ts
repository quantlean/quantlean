// Port of Algorithm.Python/CustomVolatilityModelAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CustomVolatilityModelAlgorithm.cs. py2ts: manual
// The C# original is the reference (tests/regression/native-reference.json); where the Python twin diverges from it, this port follows the C#:
// it buys while the model reports no volatility yet, `!(Volatility > 0)` (the Python twin waits for `volatility > 0`).
import * as py from '../_prelude/py';

export class CustomVolatilityModelAlgorithm extends QCAlgorithm {
  declare equity: any;

  initialize() {
    this.setStartDate(2013, 10, 7); // Set Start Date
    this.setEndDate(2015, 7, 15); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    // Find more symbols here: http://quantconnect.com/data
    this.equity = this.addEquity("SPY", Resolution.Daily);
    this.equity.setVolatilityModel(new CustomVolatilityModel(10));
  }

  onData(data: Slice) {
    if (!this.portfolio.invested && !(this.equity.volatilityModel.volatility > 0)) {
      this.setHoldings("SPY", 1);
    }
  }
}

export class CustomVolatilityModel {
  declare lastPrice: any;
  declare lastUpdate: any;
  declare needsUpdate: any;
  declare periodSpan: any;
  declare volatility: any;
  declare window: any;

  constructor(periods: any) {
    this.lastUpdate = py.datetime(1, 1, 1);
    this.lastPrice = 0;
    this.needsUpdate = false;
    this.periodSpan = py.timedelta({ days: 1 });
    this.window = new RollingWindow(periods);
    // Volatility is a mandatory attribute
    this.volatility = 0;
  }

  // Updates this model using the new price information in the specified security instance
  // Update is a mandatory method
  update(security: any, data: any) {
    let std: any;
    const timeSinceLastUpdate = py.sub(data.endTime, this.lastUpdate);
    if ((timeSinceLastUpdate >= this.periodSpan && data.price > 0)) {
      if (this.lastPrice > 0) {
        this.window.add((py.float((data.price / this.lastPrice)) - 1.0));
        this.needsUpdate = this.window.isReady;
      }
      this.lastUpdate = data.endTime;
      this.lastPrice = data.price;
    }
    if (this.window.count < 2) {
      this.volatility = 0;
      return;
    }
    if (this.needsUpdate) {
      this.needsUpdate = false;
      std = py.np.std(py.list(this.window).map((x: any) => x));
      this.volatility = (std * Math.sqrt(252.0));
    }
  }

  // Returns history requirements for the volatility model expressed in the form of history request
  // GetHistoryRequirements is a mandatory method
  getHistoryRequirements(security: any, utcTime: any) {
    return null as any;
  }
}
