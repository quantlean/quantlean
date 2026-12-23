// Port of Algorithm.Python/IndicatorWithRenkoBarsRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/IndicatorWithRenkoBarsRegressionAlgorithm.cs.

export class IndicatorWithRenkoBarsRegressionAlgorithm extends QCAlgorithm {
  declare _b: any;
  declare _indicators: any;
  declare _mi: any;
  declare _wasi: any;
  declare _wsi: any;

  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 9);
    this.addEquity("SPY");
    this.addEquity("AIG");
    const spyRenkoConsolidator = new RenkoConsolidator(0.1);
    spyRenkoConsolidator.dataConsolidated.add(this.onSpyDataConsolidated.bind(this));
    const aigRenkoConsolidator = new RenkoConsolidator(0.05);
    aigRenkoConsolidator.dataConsolidated.add(this.onAigDataConsolidated.bind(this));
    this.subscriptionManager.addConsolidator("SPY", spyRenkoConsolidator);
    this.subscriptionManager.addConsolidator("AIG", aigRenkoConsolidator);
    this._mi = new MassIndex("MassIndex", 9, 25);
    this._wasi = new WilderAccumulativeSwingIndex("WilderAccumulativeSwingIndex", 8);
    this._wsi = new WilderSwingIndex("WilderSwingIndex", 8);
    this._b = new Beta("Beta", 3, "AIG", "SPY");
    this._indicators = [this._mi, this._wasi, this._wsi, this._b];
  }

  onSpyDataConsolidated(sender: object, renkoBar: RenkoBar): void {
    this._mi.update(renkoBar);
    this._wasi.update(renkoBar);
    this._wsi.update(renkoBar);
    this._b.update(renkoBar);
  }

  onAigDataConsolidated(sender: object, renkoBar: RenkoBar): void {
    this._b.update(renkoBar);
  }

  onEndOfAlgorithm() {
    for (const indicator of this._indicators) {
      if (!indicator.isReady) {
        throw Object.assign(new Error(`${indicator.name} indicator should be ready`), { name: "AssertionError" });
      } else if (indicator.current.value === 0) {
        throw Object.assign(new Error(`The current value of the ${indicator.name} indicator should be different than zero`), { name: "AssertionError" });
      }
    }
  }
}
