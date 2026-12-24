// Run with `quantlean research . --script`: the default export receives a QuantBook (the LEAN API is global).
// A QuantBook has no clock of its own: ask for history by dates.
export default async function main(qb: QuantBook) {
  const spy = qb.addEquity('SPY', Resolution.Daily).symbol;
  const start = new Date(Date.UTC(2013, 9, 1));
  const end = new Date(Date.UTC(2013, 9, 12));
  const bars = [...qb.history(spy, start, end, Resolution.Daily)];
  console.log(`research: ${bars.length} daily bars of ${spy.value}`);
  const closes = bars.map((b) => b.close);
  const mean = closes.reduce((a, b) => a + b, 0) / closes.length;
  console.log(`mean close ${mean.toFixed(2)}, range ${Math.min(...closes)}..${Math.max(...closes)}`);

  // indicators over history: an SMA warmed up with the bars
  const sma = new SimpleMovingAverage(3);
  for (const bar of bars) sma.update(bar.endTime, bar.close);
  console.log(`SMA(3) ${sma.current.value.toFixed(2)} ready=${sma.isReady}`);

  // minute bars of one day, then a 15 minute aggregation with a consolidator
  const day = new Date(Date.UTC(2013, 9, 8));
  const minute = [...qb.history(spy, day, new Date(Date.UTC(2013, 9, 9)), Resolution.Minute)];
  let consolidated = 0;
  const consolidator = new TradeBarConsolidator(TimeSpan.fromMinutes(15));
  consolidator.dataConsolidated.add(() => { consolidated++; });
  for (const bar of minute) consolidator.update(bar);
  console.log(`${minute.length} minute bars → ${consolidated} fifteen-minute bars`);
}
