// Port of Algorithm.Python/ClassicRenkoConsolidatorAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ClassicRenkoConsolidatorAlgorithm.cs.
import * as py from '../_prelude/py';

/** Demonstration of how to initialize and use the RenkoConsolidator */
export class ClassicRenkoConsolidatorAlgorithm extends QCAlgorithm {
  initialize() {
    this.setStartDate(2012, 1, 1);
    this.setEndDate(2013, 1, 1);
    this.addEquity("SPY", Resolution.Daily);
    // this is the simple constructor that will perform the
    // renko logic on the Value property of the data it receives.
    // break SPY into $2.5 renko bricks and send that data to our 'OnRenkoBar' method
    const renkoClose = new ClassicRenkoConsolidator(2.5);
    renkoClose.dataConsolidated.add(this.handleRenkoClose.bind(this));
    this.subscriptionManager.addConsolidator("SPY", renkoClose);
    // this is the full constructor that can accept a value selector and a volume selector
    // this allows us to perform the renko logic on values other than Close, even computed values!
    // break SPY into (2*o + h + l + 3*c)/7
    const renko7bar = new ClassicRenkoConsolidator(2.5, (x: any) => (((((2 * x.open) + x.high) + x.low) + (3 * x.close)) / 7), (x: any) => x.volume);
    renko7bar.dataConsolidated.add(this.handleRenko7Bar.bind(this));
    this.subscriptionManager.addConsolidator("SPY", renko7bar);
  }

  // We're doing our analysis in the on_renko_bar method, but the framework verifies that this method exists, so we define it.
  onData(data: Slice) {}

  /**
   * This function is called by our renko_close consolidator defined in Initialize()
   * Args:
   *     data: The new renko bar produced by the consolidator
   */
  handleRenkoClose(sender: object, data: RenkoBar) {
    if (!this.portfolio.invested) {
      this.setHoldings(data.symbol, 1);
    }
    this.log(`CLOSE - ${py.str(data.time)} - ${data.open} ${data.close}`);
  }

  /**
   * This function is called by our renko7bar consolidator defined in Initialize()
   * Args:
   *     data: The new renko bar produced by the consolidator
   */
  handleRenko7Bar(sender: object, data: RenkoBar) {
    if (this.portfolio.invested) {
      this.liquidate(data.symbol);
    }
    this.log(`7BAR - ${py.str(data.time)} - ${data.open} ${data.close}`);
  }
}
