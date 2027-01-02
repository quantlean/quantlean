/**
 * The engine host runs on UTC (ADR-31).
 *
 * Every `Date` the bridge hands a strategy carries the algorithm's wall clock in its UTC fields (docs/06-bridge.md), and every
 * `Date` a strategy hands the engine is read the same way. On a host whose zone is not UTC the *local* getters and the local
 * constructor then lie: `this.time.getHours()` of a 09:31 New York bar read 13:31 in Moscow and 14:31 in Berlin,
 * `getDay()` crossed into the next day east of Greenwich in the evening, `toString()` printed a shifted clock, and
 * `new Date(2013, 9, 8, 9, 30)` reached the engine as 05:30. A rule such as "trade after 10:00" or "not on Fridays"
 * silently moved with the machine, and nothing in the backtest said so (round 115).
 *
 * The cure is the same as lean-cli's: LEAN runs in a container whose clock is UTC. The process that hosts the engine sets
 * its zone to UTC before the engine thread starts, so the local and the UTC reading of a Date agree: `getHours()` is the
 * exchange clock, `new Date(2013, 9, 8, 9, 30)` is 09:30 of the exchange, and a backtest gives one answer on every machine.
 * `new Date()` in a strategy is then the UTC wall clock, as it is on a QuantConnect node.
 *
 * Node applies a change of `process.env.TZ` to the running process (it resets the date cache and the ICU default zone); a
 * worker thread cannot switch its own zone, it inherits the process', so this runs in the main thread before a worker is
 * created (lib/engine/backtest.mjs) and before the engine boots in-process (quantlean research).
 */
import { isMainThread } from 'node:worker_threads';

/**
 * Puts the host process on UTC; returns the zone the process had before (null when it already ran on UTC). Checked on every
 * call, not once: the zone can be moved again between two jobs (a test sets `process.env.TZ`, a REPL session changes it),
 * and a memo let the second job's worker start on that zone.
 */
export function useEngineClock() {
  if (!isMainThread) return null;
  const before = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (before === 'UTC' || before === 'Etc/UTC') return null;
  process.env.TZ = 'UTC';
  return before;
}
