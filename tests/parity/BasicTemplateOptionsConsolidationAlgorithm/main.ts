// Port of Algorithm.Python/BasicTemplateOptionsConsolidationAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicTemplateOptionsConsolidationAlgorithm.cs.
import * as py from '../_prelude/py';

export class BasicTemplateOptionsConsolidationAlgorithm extends QCAlgorithm {
  declare consolidators: any;

  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(1000000);
    // Subscribe and set our filter for the options chain
    const option = this.addOption("SPY");
    // set our strike/expiry filter for this option chain
    // SetFilter method accepts timedelta objects or integer for days.
    // The following statements yield the same filtering criteria
    option.setFilter(-2, +2, 0, 180);
    // option.set_filter(-2, +2, timedelta(0), timedelta(180))
    this.consolidators = new Map<any, any>();
  }

  onQuoteBarConsolidated(sender: any, quoteBar: any): void {
    this.log(py.add("OnQuoteBarConsolidated called on ", py.str(this.time)));
    this.log(py.str(quoteBar));
  }

  onTradeBarConsolidated(sender: any, tradeBar: any): void {
    this.log(py.add("OnTradeBarConsolidated called on ", py.str(this.time)));
    this.log(py.str(tradeBar));
  }

  onSecuritiesChanged(changes: SecurityChanges) {
    let tradeBarConsolidator: any;
    let quoteBarConsolidator: any;
    let consolidator: any;
    for (const security of py.iter(changes.addedSecurities)) {
      if (security.type === SecurityType.Equity) {
        tradeBarConsolidator = new TradeBarConsolidator(py.timedelta({ minutes: 5 }));
        tradeBarConsolidator.dataConsolidated.add(this.onTradeBarConsolidated.bind(this));
        this.subscriptionManager.addConsolidator(security.symbol, tradeBarConsolidator);
        py.setItem(this.consolidators, security.symbol, tradeBarConsolidator);
      } else {
        quoteBarConsolidator = new QuoteBarConsolidator(py.timedelta({ minutes: 5 }));
        quoteBarConsolidator.dataConsolidated.add(this.onQuoteBarConsolidated.bind(this));
        this.subscriptionManager.addConsolidator(security.symbol, quoteBarConsolidator);
        py.setItem(this.consolidators, security.symbol, quoteBarConsolidator);
      }
    }
    for (const security of py.iter(changes.removedSecurities)) {
      consolidator = py.pop(this.consolidators, security.symbol);
      this.subscriptionManager.removeConsolidator(security.symbol, consolidator);
      if (security.type === SecurityType.Equity) {
        consolidator.dataConsolidated.remove(this.onTradeBarConsolidated.bind(this));
      } else {
        consolidator.dataConsolidated.remove(this.onQuoteBarConsolidated.bind(this));
      }
    }
  }
}
