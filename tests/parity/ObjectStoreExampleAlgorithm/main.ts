// Port of Algorithm.Python/ObjectStoreExampleAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ObjectStoreExampleAlgorithm.cs.
import * as py from '../_prelude/py';
// py2ts: manual — pandas in the Python version; written by hand over py.list(history), see docs/08-parity-corpus.md
// TODO(py2ts) items: 3

/**
 * This algorithm showcases some features of the IObjectStore feature.
 * One use case is to make consecutive backtests run faster by caching the results of
 * potentially time consuming operations. In this example, we save the results of a
 * history call. This pattern can be equally applied to a machine learning model being
 * trained and then saving the model weights in the object store.
 */
export class ObjectStoreExampleAlgorithm extends QCAlgorithm {
  spyCloseObjectStoreKey: any = "spy_close";
  spyCloseHistory: any = new RollingWindow(252);
  spyCloseEma10History: any = new RollingWindow(252);
  spyCloseEma50History: any = new RollingWindow(252);
  declare SPY: any;
  declare spyClose: any;
  declare spyCloseEma10: any;
  declare spyCloseEma50: any;

  initialize() {
    let values: any;
    let history: any;
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.SPY = this.addEquity("SPY", Resolution.Minute).symbol;
    this.spyClose = this.identity(this.SPY, Resolution.Daily);
    this.spyCloseEma10 = IndicatorExtensions.ema(this.spyClose, 10);
    this.spyCloseEma50 = IndicatorExtensions.ema(this.spyClose, 50);
    // track last year of close and EMA10/EMA50
    this.spyClose.updated.add((_: any, args: any) => this.spyCloseHistory.add(args));
    this.spyCloseEma10.updated.add((_: any, args: any) => this.spyCloseEma10History.add(args));
    this.spyCloseEma50.updated.add((_: any, args: any) => this.spyCloseEma50History.add(args));
    if (py.truthy(this.objectStore.containsKey(this.spyCloseObjectStoreKey))) {
      values = this.objectStore.read(this.spyCloseObjectStoreKey);
      this.debug(`${this.spyCloseObjectStoreKey} key exists in object store.`);
      // Python: pd.read_csv(StringIO(values)) with a datetime index; the cache is "<end time ISO>,<close>" per line (see save below)
      for (const line of String(values).split("\n")) {
        if (!line) continue;
        const [time, close] = line.split(",");
        this.spyClose.update(new Date(time), Number(close));
      }
    } else {
      this.debug(`${this.spyCloseObjectStoreKey} key does not exist in object store. Fetching history...`);
      // if our object store doesn't have our data, fetch the history to initialize
      // we're pulling the last year's worth of SPY daily trade bars to feed into our indicators
      // Python: history(...).close.unstack(0).squeeze() → Series of closes by time; here the trade bars themselves (as in C#)
      history = py.list<any>(this.history(this.SPY, py.timedelta({ days: 365 }), Resolution.Daily));
      for (const tradeBar of history) {
        this.spyClose.update(tradeBar.endTime, tradeBar.close);
      }
      // save our warm up data so next time we don't need to issue the history request
      this.objectStore.save(this.spyCloseObjectStoreKey, py.list<any>(this.spyCloseHistory).map((x: any) => `${x.endTime.toISOString()},${x.value}`).reverse().join("\n"));
    }
  }

  // Can also use ObjectStore.save_bytes(key, byte[])
  // and to read  ObjectStore.read_bytes(key) => byte[]
  // we can also get a file path for our data. some ML libraries require model
  // weights to be loaded directly from a file path. The object store can provide
  // a file path for any key by: ObjectStore.get_file_path(key) => string (file path)
  onData(slice: Slice) {
    const close = this.spyClose;
    const ema10 = this.spyCloseEma10;
    const ema50 = this.spyCloseEma50;
    if ((ema10 > close && ema10 > ema50)) {
      this.setHoldings(this.SPY, 1);
    } else if ((ema10 < close && ema10 < ema50)) {
      this.setHoldings(this.SPY, -1);
    } else if ((ema10 < ema50 && py.getItem(this.portfolio, this.SPY).isLong)) {
      this.liquidate(this.SPY);
    } else if ((ema10 > ema50 && py.getItem(this.portfolio, this.SPY).isShort)) {
      this.liquidate(this.SPY);
    }
  }
}
