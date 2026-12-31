// Daily bars in a live deployment: the live feed builds them from the minute bars the provider pushes (the aggregation manager's
// MixedInputBarConsolidator over LEAN's MarketHourAwareConsolidator). With DailyPreciseEndTime, LEAN's default, a daily bar
// spans the session (09:30 to 16:00) and is handed out at the close, as the backtest hands out the daily file's bars.
export class LiveDailyBarsWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private bars = 0;

  initialize(): void {
    // the window, as the replay provider's (QC_REPLAY_START/END); a day without a minute file (2013-10-14 on) is served from
    // the daily file by the provider, as a bar feed delivers a completed bar
    const [sy, sm, sd] = this.getParameter('start', '2013-10-07').split('-').map(Number);
    const [ey, em, ed] = this.getParameter('end', '2013-10-08').split('-').map(Number);
    this.setStartDate(sy, sm, sd);
    this.setEndDate(ey, em, ed);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Daily, Market.USA, true, 0, false, DataNormalizationMode.Raw).symbol;
    this.debug(`settings dailyPreciseEndTime=${this.settings.dailyPreciseEndTime}`);
  }

  onData(data: Slice): void {
    if (!data.bars.containsKey(this.spy)) return;
    const bar = data.bars.get(this.spy);
    const at = (d: Date) => d.toISOString().slice(0, 16);
    const line = `time=${at(bar.time)} end=${at(bar.endTime)} at=${at(this.time)} o=${bar.open} h=${bar.high} l=${bar.low} c=${bar.close} v=${bar.volume}`;
    if (bar.isFillForward) { this.debug(`ff ${line}`); return; }
    this.bars++;
    this.debug(`daily ${line}`);
  }

  onEndOfAlgorithm(): void {
    this.debug(`end bars=${this.bars}`);
  }
}
