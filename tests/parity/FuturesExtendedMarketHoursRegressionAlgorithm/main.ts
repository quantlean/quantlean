// Port of Algorithm.Python/FuturesExtendedMarketHoursRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/FuturesExtendedMarketHoursRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class FuturesExtendedMarketHoursRegressionAlgorithm extends QCAlgorithm {
  declare _es: any;
  declare _esRanOnExtendedHours: any;
  declare _esRanOnRegularHours: any;
  declare _gc: any;
  declare _gcRanOnExtendedHours: any;
  declare _gcRanOnRegularHours: any;

  initialize() {
    this.setStartDate(2013, 10, 6);
    this.setEndDate(2013, 10, 11);
    this._es = this.addFuture(Futures.Indices.SP500EMini, Resolution.Hour, undefined, true, undefined, true);
    this._es.setFilter(0, 180);
    this._gc = this.addFuture(Futures.Metals.Gold, Resolution.Hour, undefined, true, undefined, false);
    this._gc.setFilter(0, 180);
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
    const sliceHasESData = py.contains(sliceSymbols, this._es.symbol);
    this._esRanOnRegularHours = this._esRanOnRegularHours || ((esIsInRegularHours && sliceHasESData));
    this._esRanOnExtendedHours = this._esRanOnExtendedHours || ((esIsInExtendedHours && sliceHasESData));
    const gcIsInRegularHours = this._gc.exchange.hours.isOpen(this.time, false);
    const gcIsInExtendedHours = (!gcIsInRegularHours && py.truthy(this._gc.exchange.hours.isOpen(this.time, true)));
    const sliceHasGCData = py.contains(sliceSymbols, this._gc.symbol);
    this._gcRanOnRegularHours = this._gcRanOnRegularHours || ((gcIsInRegularHours && sliceHasGCData));
    this._gcRanOnExtendedHours = this._gcRanOnExtendedHours || ((gcIsInExtendedHours && sliceHasGCData));
    const timeOfDay = py.timeOfDay(this.time);
    const currentTimeIsRegularHours = ((timeOfDay >= new TimeSpan(9, 30, 0) && timeOfDay < new TimeSpan(16, 15, 0)) || (timeOfDay >= new TimeSpan(16, 30, 0) && timeOfDay < new TimeSpan(17, 0, 0)));
    const currentTimeIsExtendedHours = (!currentTimeIsRegularHours && (timeOfDay < new TimeSpan(9, 30, 0) || timeOfDay >= new TimeSpan(18, 0, 0)));
    if ((!py.eq(esIsInRegularHours, currentTimeIsRegularHours) || !py.eq(esIsInExtendedHours, currentTimeIsExtendedHours))) {
      throw Object.assign(new Error("At {Time}, {_es.symbol} is either in regular hours but current time is in extended hours, or vice versa"), { name: "AssertionError" });
    }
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
