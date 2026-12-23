// Port of Algorithm.Python/Collective2SignalExportDemonstrationAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/Collective2SignalExportDemonstrationAlgorithm.cs.
import * as py from '../_prelude/py';

export class Collective2SignalExportDemonstrationAlgorithm extends QCAlgorithm {
  declare _symbols: any;
  declare collective2Apikey: any;
  declare collective2SystemId: any;
  declare emaFastIsNotSet: any;
  declare emaFastWasAbove: any;
  declare fast: any;
  declare firstCall: any;
  declare slow: any;
  declare targets: any;

  /** Initialize the date and add all equity symbols present in list _symbols */
  initialize() {
    let symbol: any;
    this.setStartDate(2013, 10, 7); // Set Start Date
    this.setEndDate(2013, 10, 11); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    // Symbols accepted by Collective2. Collective2 accepts stock, future, forex and US stock option symbols
    this.addEquity("GOOG");
    this._symbols = [QCSymbol.create("SPY", SecurityType.Equity, Market.USA), QCSymbol.create("EURUSD", SecurityType.Forex, Market.Oanda), QCSymbol.createFuture("ES", Market.CME, py.datetime(2023, 12, 15)), QCSymbol.createOption("GOOG", Market.USA, OptionStyle.American, OptionRight.Call, 130, py.datetime(2023, 9, 1))];
    this.targets = [];
    // Create a new PortfolioTarget for each symbol, assign it an initial amount of 0.05 and save it in self.targets list
    for (const item of this._symbols) {
      symbol = this.addSecurity(item).symbol;
      if ((symbol.securityType === SecurityType.Equity || symbol.securityType === SecurityType.Forex)) {
        this.targets.push(new PortfolioTarget(symbol, 0.05));
      } else {
        this.targets.push(new PortfolioTarget(symbol, 1));
      }
    }
    this.fast = this.ema("SPY", 10);
    this.slow = this.ema("SPY", 100);
    // Initialize these flags, to check when the ema indicators cross between themselves
    this.emaFastIsNotSet = true;
    this.emaFastWasAbove = false;
    // Set Collective2 export provider
    // Collective2 APIv4 KEY: This value is provided by Collective2 in your account section (See https://collective2.com/account-info)
    // See API documentation at https://trade.collective2.com/c2-api
    this.collective2Apikey = "YOUR APIV4 KEY";
    // Collective2 System ID: This value is found beside the system's name (strategy's name) on the main system page
    this.collective2SystemId = 0;
    // Disable automatic exports as we manually set them
    this.signalExport.automaticExportTimeSpan = null;
    // If using the Collective2 white-label API, you can specify it in the constructor with the optional parameter `use_white_label_api`:
    // e.g. Collective2SignalExport(self.collective2_apikey, self.collective2_system_id, use_white_label_api=True)
    // The API url can also be overridden by setting the Destination property:
    // e.g. Collective2SignalExport(self.collective2_apikey, self.collective2_system_id) { Destination = new Uri("your url") }
    this.signalExport.addSignalExportProvider(new Collective2SignalExport(this.collective2Apikey, this.collective2SystemId));
    this.firstCall = true;
    this.setWarmUp(100);
  }

  /**
   * Reduce the quantity of holdings for one security and increase the holdings to another
   * one when the EMA indicators cross between themselves, then send a signal to Collective2 API
   */
  onData(data: Slice) {
    if (this.isWarmingUp) {
      return;
    }
    // Place an order as soon as possible to send a signal.
    if (this.firstCall) {
      this.setHoldings("SPY", 0.1);
      this.targets[0] = new PortfolioTarget(py.getItem(this.portfolio, "SPY").symbol, 0.1);
      this.signalExport.setTargetPortfolio(this.targets);
      this.firstCall = false;
    }
    const fast = this.fast.current.value;
    const slow = this.slow.current.value;
    // Set the value of flag _ema_fast_was_above, to know when the ema indicators cross between themselves
    if (this.emaFastIsNotSet === true) {
      if (fast > (slow * 1.001)) {
        this.emaFastWasAbove = true;
      } else {
        this.emaFastWasAbove = false;
      }
      this.emaFastIsNotSet = false;
    }
    // Check whether ema fast and ema slow cross. If they do, set holdings to SPY
    // or reduce its holdings, change its value in self.targets list and send signals
    // to Collective2 API from self.targets
    if ((fast > (slow * 1.001) && !this.emaFastWasAbove)) {
      this.setHoldings("SPY", 0.1);
      this.targets[0] = new PortfolioTarget(py.getItem(this.portfolio, "SPY").symbol, 0.1);
      this.signalExport.setTargetPortfolio(this.targets);
    } else if ((fast < (slow * 0.999) && this.emaFastWasAbove)) {
      this.setHoldings("SPY", 0.01);
      this.targets[0] = new PortfolioTarget(py.getItem(this.portfolio, "SPY").symbol, 0.01);
      this.signalExport.setTargetPortfolio(this.targets);
    }
  }
}
