// Port of Algorithm.Python/FutureContractsExtendedMarketHoursRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/FutureContractsExtendedMarketHoursRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class FutureContractsExtendedMarketHoursRegressionAlgorithm extends QCAlgorithm {
  declare _es: any;
  declare _esRanOnExtendedHours: any;
  declare _esRanOnRegularHours: any;
  declare _gc: any;
  declare _gcRanOnExtendedHours: any;
  declare _gcRanOnRegularHours: any;

  initialize() {
    this.setStartDate(2013, 10, 6);
    this.setEndDate(2013, 10, 11);
    const esFutureSymbol = QCSymbol.createFuture(Futures.Indices.SP500EMini, Market.CME, py.datetime(2013, 12, 20));
    this._es = this.addFutureContract(esFutureSymbol, Resolution.Hour, true, undefined, true);
    const gcFutureSymbol = QCSymbol.createFuture(Futures.Metals.Gold, Market.COMEX, py.datetime(2013, 10, 29));
    this._gc = this.addFutureContract(gcFutureSymbol, Resolution.Hour, true, undefined, false);
    this._esRanOnRegularHours = false;
    this._esRanOnExtendedHours = false;
    this._gcRanOnRegularHours = false;
    this._gcRanOnExtendedHours = false;
  }

  onData(slice: Slice) {
    const sliceSymbols = new Set(py.keys(slice));
    py.update(sliceSymbols, py.keys(slice.bars));
    py.update(sliceSymbols, py.keys(slice.ticks));
    py.update(sliceSymbols, py.keys(slice.quoteBars));
    py.update(sliceSymbols, py.list(sliceSymbols).map((x: any) => x.canonical));
    const esIsInRegularHours = this._es.exchange.hours.isOpen(this.time, false);
    const esIsInExtendedHours = (!esIsInRegularHours && py.truthy(this._es.exchange.hours.isOpen(this.time, true)));
    const sliceHasEsData = py.contains(sliceSymbols, this._es.symbol);
    this._esRanOnRegularHours = this._esRanOnRegularHours || ((esIsInRegularHours && sliceHasEsData));
    this._esRanOnExtendedHours = this._esRanOnExtendedHours || ((esIsInExtendedHours && sliceHasEsData));
    const gcIsInRegularHours = this._gc.exchange.hours.isOpen(this.time, false);
    const gcIsInExtendedHours = (!gcIsInRegularHours && py.truthy(this._gc.exchange.hours.isOpen(this.time, true)));
    const sliceHasGcData = py.contains(sliceSymbols, this._gc.symbol);
    this._gcRanOnRegularHours = this._gcRanOnRegularHours || ((gcIsInRegularHours && sliceHasGcData));
    this._gcRanOnExtendedHours = this._gcRanOnExtendedHours || ((gcIsInExtendedHours && sliceHasGcData));
  }

  onEndOfAlgorithm() {
    if (!this._esRanOnRegularHours) {
      throw Object.assign(new Error(`Algorithm should have run on regular hours for ${this._es.symbol} future, which enabled extended market hours`), { name: "AssertionError" });
    }
    if (!this._esRanOnExtendedHours) {
      throw Object.assign(new Error(`Algorithm should have run on extended hours for ${this._es.symbol} future, which enabled extended market hours`), { name: "AssertionError" });
    }
    if (!this._gcRanOnRegularHours) {
      throw Object.assign(new Error(`Algorithm should have run on regular hours for ${this._gc.symbol} future, which did not enable extended market hours`), { name: "AssertionError" });
    }
    if (this._gcRanOnExtendedHours) {
      throw Object.assign(new Error(`Algorithm should have not run on extended hours for ${this._gc.symbol} future, which did not enable extended market hours`), { name: "AssertionError" });
    }
  }
}
