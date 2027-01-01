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
    // a warm-up of two daily bars: live, LEAN adds the internal minute stream of a daily symbol only once the warm-up is over
    if (this.getParameter('warmup', '') === 'daily') this.setWarmUp(2, Resolution.Daily);
    // the price the internal minute stream of a daily symbol gives the security, an hour into the session and after the close
    const price = () => {
      if (this.isWarmingUp) return;
      const last = this.securities.get(this.spy).getLastData();
      this.debug(`price at=${this.time.toISOString().slice(0, 16)} price=${this.securities.get(this.spy).price} last=${last ? last.endTime.toISOString().slice(0, 16) : 'none'}`);
    };
    this.schedule.on(this.dateRules.everyDay(this.spy), this.timeRules.at(10, 30), price);
    this.schedule.on(this.dateRules.everyDay(this.spy), this.timeRules.at(16, 30), price);
    this.debug(`settings dailyPreciseEndTime=${this.settings.dailyPreciseEndTime}`);
  }

  onData(data: Slice): void {
    if (this.isWarmingUp) return;
    if (!data.bars.containsKey(this.spy)) return;
    const bar = data.bars.get(this.spy);
    const at = (d: Date) => d.toISOString().slice(0, 16);
    const line = `time=${at(bar.time)} end=${at(bar.endTime)} at=${at(this.time)} o=${bar.open} h=${bar.high} l=${bar.low} c=${bar.close} v=${bar.volume}`;
    if (bar.isFillForward) { this.debug(`ff ${line}`); return; }
    this.bars++;
    this.debug(`daily ${line}`);
  }

  onWarmupFinished(): void { this.debug(`warmup finished at ${this.time.toISOString().slice(0, 16)}`); }

  onEndOfAlgorithm(): void {
    this.debug(`end bars=${this.bars}`);
  }
}
