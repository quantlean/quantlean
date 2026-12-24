// Research script: run it with `quantlean research "PROJECT_NAME" --script` (the REPL is `quantlean research "PROJECT_NAME"`).
// The LEAN API is global and `qb` is a QuantBook; a default export is called with it.
// A QuantBook's clock is "now": ask history by dates (periods count back from today).
export default async function main(qb: QuantBook) {
  const spy = qb.addEquity('SPY', Resolution.Daily).symbol;
  const start = new Date(Date.UTC(2013, 9, 1));
  const end = new Date(Date.UTC(2013, 9, 12));
  const bars = [...qb.history(spy, start, end, Resolution.Daily)];
  console.log(`PROJECT_NAME research: ${bars.length} daily bars of ${spy}`);
  for (const bar of bars) console.log(`${bar.endTime}  close=${bar.close}`);
}
