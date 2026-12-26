// Port of Algorithm.Python/BrokerageActivityEventHandlingAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BrokerageActivityEventHandlingAlgorithm.cs.

export class BrokerageActivityEventHandlingAlgorithm extends QCAlgorithm {
  // <summary>
  // Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized.
  // </summary>
  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.addEquity("SPY", Resolution.Minute);
  }

  // <summary>
  // on_data event is the primary entry point for your algorithm. Each new data point will be pumped in here.
  // </summary>
  // <param name="data">Slice object keyed by symbol containing the stock data</param>
  onData(data: Slice) {
    if (!this.portfolio.invested) {
      this.setHoldings("SPY", 1);
    }
  }

  // <summary>
  // Brokerage message event handler. This method is called for all types of brokerage messages.
  // </summary>
  onBrokerageMessage(messageEvent: BrokerageMessageEvent) {
    this.debug(`Brokerage message received - ${messageEvent.toString()}`);
  }

  // <summary>
  // Brokerage disconnected event handler. This method is called when the brokerage connection is lost.
  // </summary>
  onBrokerageDisconnect() {
    this.debug(`Brokerage disconnected!`);
  }

  // <summary>
  // Brokerage reconnected event handler. This method is called when the brokerage connection is restored after a disconnection.
  // </summary>
  onBrokerageReconnect() {
    this.debug(`Brokerage reconnected!`);
  }
}
