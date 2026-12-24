// Port of Algorithm.Python/Collective2PortfolioSignalExportDemonstrationAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/Collective2PortfolioSignalExportDemonstrationAlgorithm.cs.
import * as py from '../_prelude/py';

export class Collective2PortfolioSignalExportDemonstrationAlgorithm extends QCAlgorithm {
  declare _symbols: any;
  declare collective2Apikey: any;
  declare collective2SystemId: any;
  declare emaFastIsNotSet: any;
  declare emaFastWasAbove: any;
  declare fast: any;
  declare firstCall: any;
  declare slow: any;

  /** Initialize the date and add all equity symbols present in list _symbols */
  initialize() {
    this.setStartDate(2013, 10, 7); // Set Start Date
    this.setEndDate(2013, 10, 11); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    // Symbols accepted by Collective2. Collective2 accepts stock, future, forex and US stock option symbols
    this.addEquity("GOOG");
    this._symbols = [QCSymbol.create("SPY", SecurityType.Equity, Market.USA, null!, null!), QCSymbol.create("EURUSD", SecurityType.Forex, Market.Oanda, null!, null!), QCSymbol.createFuture("ES", Market.CME, py.datetime(2023, 12, 15), null!), QCSymbol.createOption("GOOG", Market.USA, OptionStyle.American, OptionRight.Call, 130, py.datetime(2023, 9, 1))];
    for (const item of this._symbols) {
      this.addSecurity(item);
    }
    this.fast = this.ema("SPY", 10);
    this.slow = this.ema("SPY", 100);
    // Initialize these flags, to check when the ema indicators cross between themselves
    this.emaFastIsNotSet = true;
    this.emaFastWasAbove = false;
    // Collective2 APIv4 KEY: This value is provided by Collective2 on their webpage in your account section (See https://collective2.com/account-info)
    // See API documentation at https://trade.collective2.com/c2-api
    this.collective2Apikey = "YOUR APIV4 KEY";
    // Collective2 System ID: This value is found beside the system's name (strategy's name) on the main system page
    this.collective2SystemId = 0;
    // Disable automatic exports as we manually set them
    this.signalExport.automaticExportTimeSpan = null;
    // Set Collective2 signal export provider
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
      this.signalExport.setTargetPortfolioFromPortfolio();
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
    // or reduce its holdings, and send signals to Collective2 API from your Portfolio
    if ((fast > (slow * 1.001) && !this.emaFastWasAbove)) {
      this.setHoldings("SPY", 0.1);
      this.signalExport.setTargetPortfolioFromPortfolio();
    } else if ((fast < (slow * 0.999) && this.emaFastWasAbove)) {
      this.setHoldings("SPY", 0.01);
      this.signalExport.setTargetPortfolioFromPortfolio();
    }
  }
}
