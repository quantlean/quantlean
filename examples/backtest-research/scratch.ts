// Another script: `quantlean research . --script --file scratch.ts`
export default function (qb: QuantBook) {
  const spy = qb.addEquity('SPY', Resolution.Daily).symbol;
  const bars = [...qb.history(spy, new Date(Date.UTC(2013, 9, 7)), new Date(Date.UTC(2013, 9, 12)), Resolution.Daily)];
  for (const bar of bars) console.log(`${bar.endTime.toISOString().slice(0, 10)} O=${bar.open} H=${bar.high} L=${bar.low} C=${bar.close} V=${bar.volume}`);
}
