// Port of Algorithm.Python/BasicSetAccountCurrencyAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicSetAccountCurrencyAlgorithm.cs.

export class BasicSetAccountCurrencyAlgorithm extends QCAlgorithm {
  declare _btcEur: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2018, 4, 4); // Set Start Date
    this.setEndDate(2018, 4, 4); // Set End Date
    this.setBrokerageModel(BrokerageName.GDAX, AccountType.Cash);
    this.setAccountCurrencyAndAmount();
    this._btcEur = this.addCrypto("BTCEUR").symbol;
  }

  setAccountCurrencyAndAmount() {
    this.setAccountCurrency("EUR");
    this.setCash(100000); // Set Strategy Cash
  }

  /**
   * OnData event is the primary entry point for your algorithm. Each new data point will be pumped in here.
   *
   * Arguments:
   *     data: Slice object keyed by symbol containing the stock data
   */
  onData(data: Slice) {
    if (!this.portfolio.invested) {
      this.setHoldings(this._btcEur, 1);
    }
  }
}
