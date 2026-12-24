// Port of Algorithm.Python/MarketHourAwareIntradayConsolidationRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/MarketHourAwareIntradayConsolidationRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class MarketHourAwareIntradayConsolidationRegressionAlgorithm extends QCAlgorithm {
  declare _consolidatedBarCount: any;
  declare _future: any;
  declare _hours: any;
  declare _period: any;

  initialize() {
    this.setStartDate(2013, 10, 6);
    this.setEndDate(2013, 10, 11);
    this._period = py.timedelta({ minutes: 7 });
    this._consolidatedBarCount = 0;
    this._future = this.addFuture(Futures.Indices.SP500EMini, Resolution.Minute, undefined, undefined, undefined, true);
    this._hours = this._future.exchange.hours;
    const consolidator = new MarketHourAwareConsolidator(false, this._period, TradeBar, TickType.Trade, true);
    consolidator.dataConsolidated.add(this._onSevenMinuteBar.bind(this));
    this.subscriptionManager.addConsolidator(this._future.symbol, consolidator);
  }

  _onSevenMinuteBar(sender: any, consolidated: any) {
    const bar = consolidated;
    const marketOpen = this._hours.getPreviousMarketOpen(py.add(bar.time, py.timedelta({ microseconds: 1 })), true);
    const marketClose = this._hours.getNextMarketClose(marketOpen, true);
    // the bar must be anchored to the market open
    if (!py.eq(py.mod(py.sub(bar.time, marketOpen), this._period), py.timedelta({ days: 0 }))) {
      throw new RegressionTestException(`Bar starting at ${py.str(bar.time)} is not anchored to the market open ${marketOpen}`);
    }
    // the bar must not extend past the market close
    if (bar.endTime > marketClose) {
      throw new RegressionTestException(`Bar ending at ${py.str(bar.endTime)} extends past the market close ${marketClose}`);
    }
    // bars span the full period unless the last one is clipped at the market close
    const barPeriod = py.sub(bar.endTime, bar.time);
    if ((!py.eq(barPeriod, this._period) && !py.eq(bar.endTime, marketClose))) {
      throw new RegressionTestException(`Bar from ${py.str(bar.time)} to ${py.str(bar.endTime)} has period ${barPeriod} instead of ${this._period}`);
    }
    this._consolidatedBarCount += 1;
  }

  onEndOfAlgorithm() {
    if (this._consolidatedBarCount === 0) {
      throw new RegressionTestException("The consolidator did not produce any bar");
    }
  }
}
