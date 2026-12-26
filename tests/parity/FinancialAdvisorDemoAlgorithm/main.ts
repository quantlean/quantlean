// Port of Algorithm.Python/FinancialAdvisorDemoAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/FinancialAdvisorDemoAlgorithm.cs. py2ts: manual
// The C# original is the reference (tests/regression/native-reference.json); where the Python twin diverges from it, this port follows the C#:
// AddEquity("SPY") at the default minute resolution (the Python twin subscribes at second resolution).

export class FinancialAdvisorDemoAlgorithm extends QCAlgorithm {
  declare _symbol: any;

  initialize() {
    this.setStartDate(2013, 10, 7); // Set Start Date
    this.setEndDate(2013, 10, 11); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    this._symbol = this.addEquity("SPY").symbol;
    // The default order properties can be set here to choose the FA settings
    // to be automatically used in any order submission method (such as SetHoldings, Buy, Sell and Order)
    // Use a default FA Account Group with an Allocation Method
    const properties = new InteractiveBrokersOrderProperties();
    // account group created manually in IB/TWS
    properties.faGroup = "TestGroupEQ";
    // supported allocation methods are: EqualQuantity, NetLiq, AvailableEquity, PctChange
    properties.faMethod = "EqualQuantity";
    this.defaultOrderProperties = properties;
  }

  // set a default FA Allocation Profile
  // DefaultOrderProperties = InteractiveBrokersOrderProperties()
  // allocation profile created manually in IB/TWS
  // self.default_order_properties.fa_profile = "TestProfileP"
  // send all orders to a single managed account
  // DefaultOrderProperties = InteractiveBrokersOrderProperties()
  // a sub-account linked to the Financial Advisor master account
  // self.default_order_properties.account = "DU123456"
  onData(data: Slice) {
    if (!this.portfolio.invested) {
      this.setHoldings("SPY", 1);
    }
  }
}
