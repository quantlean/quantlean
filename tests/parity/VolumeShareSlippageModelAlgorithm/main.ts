// Port of Algorithm.Python/VolumeShareSlippageModelAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/VolumeShareSlippageModelAlgorithm.cs.
import * as py from '../_prelude/py';

export class VolumeShareSlippageModelAlgorithm extends QCAlgorithm {
  _longs: any = [];
  _shorts: any = [];

  initialize() {
    this.setStartDate(2020, 11, 29);
    this.setEndDate(2020, 12, 2);
    // To set the slippage model to limit to fill only 30% volume of the historical volume, with 5% slippage impact.
    this.setSecurityInitializer((security: any) => security.setSlippageModel(new VolumeShareSlippageModel(0.3, 0.05)));
    this.universeSettings.resolution = Resolution.Daily;
    // Add universe to trade on the most and least weighted stocks among SPY constituents.
    this.addUniverse(this.universe.etf("SPY", this.selection.bind(this)));
  }

  selection(constituents: any) {
    const sortedByWeight = py.sorted(constituents, (c: any) => c.weight);
    // Add the 10 most weighted stocks to the universe to long later.
    this._longs = py.list(py.slice(sortedByWeight, -10)).map((c: any) => c.symbol);
    // Add the 10 least weighted stocks to the universe to short later.
    this._shorts = py.list(py.slice(sortedByWeight, null, 10)).map((c: any) => c.symbol);
    return py.add(this._longs, this._shorts);
  }

  onData(slice: Slice) {
    let targets: any;
    targets = py.list(this._longs).map((symbol: any) => new PortfolioTarget(symbol, 0.05));
    targets.push(...py.list(py.list(this._shorts).map((symbol: any) => new PortfolioTarget(symbol, -0.05))));
    // Liquidate the ones not being the most and least popular stocks to release funds for higher expected return trades.
    this.setHoldings(targets, true);
  }
}
