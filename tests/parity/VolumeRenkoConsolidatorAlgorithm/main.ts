// Port of Algorithm.Python/VolumeRenkoConsolidatorAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/VolumeRenkoConsolidatorAlgorithm.cs.
import * as py from '../_prelude/py';

export class VolumeRenkoConsolidatorAlgorithm extends QCAlgorithm {
  declare _ibm: any;
  declare _sma: any;
  declare _spy: any;
  declare _tickConsolidated: any;
  declare _tickVolumeConsolidator: any;
  declare _tradebarVolumeConsolidator: any;

  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this._sma = new SimpleMovingAverage(10);
    this._tickConsolidated = false;
    this._spy = this.addEquity("SPY", Resolution.Minute).symbol;
    this._tradebarVolumeConsolidator = new VolumeRenkoConsolidator(1000000);
    this._tradebarVolumeConsolidator.dataConsolidated.add(this.onSpyDataConsolidated.bind(this));
    this._ibm = this.addEquity("IBM", Resolution.Tick).symbol;
    this._tickVolumeConsolidator = new VolumeRenkoConsolidator(1000000);
    this._tickVolumeConsolidator.dataConsolidated.add(this.onIbmDataConsolidated.bind(this));
    const history = this.history(TradeBar, this._spy, 1000, Resolution.Minute);
    for (const bar of py.iter(history)) {
      this._tradebarVolumeConsolidator.update(bar);
    }
  }

  onSpyDataConsolidated(sender: any, bar: any): void {
    this._sma.update(bar.endTime, bar.value);
    this.debug(`SPY ${py.str(bar.time)} to ${py.str(bar.endTime)} :: O:${bar.open} H:${bar.high} L:${bar.low} C:${bar.close} V:${bar.volume}`);
    if (bar.volume !== 1000000) {
      throw Object.assign(new Error("Volume of consolidated bar does not match set value!"), { name: "AssertionError" });
    }
  }

  onIbmDataConsolidated(sender: any, bar: any): void {
    this.debug(`IBM ${py.str(bar.time)} to ${py.str(bar.endTime)} :: O:${bar.open} H:${bar.high} L:${bar.low} C:${bar.close} V:${bar.volume}`);
    if (bar.volume !== 1000000) {
      throw Object.assign(new Error("Volume of consolidated bar does not match set value!"), { name: "AssertionError" });
    }
    this._tickConsolidated = true;
  }

  onData(slice: Slice) {
    if (py.truthy(slice.bars.containsKey(this._spy))) {
      this._tradebarVolumeConsolidator.update(py.getItem(slice.bars, this._spy));
    }
    // Update by Tick
    if (py.truthy(slice.ticks.containsKey(this._ibm))) {
      for (const tick of py.getItem(slice.ticks, this._ibm)) {
        this._tickVolumeConsolidator.update(tick);
      }
    }
    if ((this._sma.isReady && this._sma.current.value < py.getItem(this.securities, this._spy).price)) {
      this.setHoldings(this._spy, 1);
    } else {
      this.setHoldings(this._spy, 0);
    }
  }

  onEndOfAlgorithm() {
    if (!this._tickConsolidated) {
      throw Object.assign(new Error("Tick consolidator was never been called"), { name: "AssertionError" });
    }
  }
}
