// What goes in and out of a run besides data: parameters in every form (string, integer and decimal defaults, a missing
// one, unicode, the parameters dictionary, setParameters), and the outputs (debug/log/error, console.log, a non-string to
// debug, a proxy to debug, a long line, many lines, runtime statistics, quit with a reason). The test reads the log file,
// the packets and the summary.
export class RuntimeIoWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private quitAt = 0;
  private emitted = 0;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 8);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    // parameters
    const text = this.getParameter('text', 'fallback');
    const count = this.getParameter('count', 7);
    const ratio = this.getParameter('ratio', 0.25);
    const missing = this.getParameter('missing');
    const missingTyped = this.getParameter('missing', 3);
    const unicode = this.getParameter('unicode', '');
    this.debug(`params text=${text} count=${count}:${typeof count} ratio=${ratio}:${typeof ratio} missing=${missing}:${missing === null} missingTyped=${missingTyped} unicode=${unicode} keys=${[...this.getParameters().keys].sort().join(',')}`);
    this.quitAt = this.getParameter('quitAtHour', 0);
    this.setParameters(new Map([['text', 'replaced'], ['added', '1']])); // replaces the whole dictionary
    this.debug(`after setParameters text=${this.getParameter('text')} added=${this.getParameter('added', 0)} count=${this.getParameter('count', -1)}`);
    // outputs
    this.log('a log line');
    this.error('a handled error line');
    console.log('console.log from the strategy');
    // not strings: an integer has its own overload; anything else becomes its text, as Python's str() does for LEAN's Debug(PyObject)
    this.debug(42 as unknown as string);
    this.debug(3.5 as unknown as string);
    this.debug(true as unknown as string);
    this.debug(this.spy as unknown as string);
    this.debug({ a: 1, when: 'now' } as unknown as string);
    this.debug([1, 2.5] as unknown as string);
    this.debug(['x', 'y'] as unknown as string);
    this.debug([this.spy, this.spy] as unknown as string);
    this.debug(new Date(Date.UTC(2013, 9, 7, 9, 31)) as unknown as string);
    this.debug(this.securities.get(this.spy) as unknown as string);
    this.debug('x'.repeat(5000));
    this.debug('unicode: \u00e9\u00e8 \u4e2d\u6587 \ud83d\ude80');
    this.debug('same line twice');
    this.debug('same line twice');
    this.setRuntimeStatistic('custom stat', '1.5');
    this.setRuntimeStatistic('another', 42 as unknown as string);
  }

  onData(data: Slice): void {
    if (this.quitAt && this.time.getUTCHours() === this.quitAt && this.time.getUTCMinutes() === 0) {
      this.quit(`stopping at ${this.time.toISOString()}`);
      return;
    }
    if (this.emitted === 0 && data.bars.containsKey(this.spy)) this.debug(data.bars.get(this.spy) as unknown as string);
    if (this.emitted < 600 && this.time.getUTCDate() === 7) { this.emitted++; this.debug(`line ${this.emitted}`); }
  }

  onEndOfAlgorithm(): void {
    this.setRuntimeStatistic('custom stat', '2.5');
    this.debug(`end quit=${this.quitAt} time=${this.time.toISOString()} stats=${[...this.runtimeStatistics.keys].sort().join(',')} customStat=${this.runtimeStatistics.get('custom stat')}`);
  }
}
