// Writes the sample dataset files imported by the README (a random walk, deterministic): datasets/acme-daily.csv,
// datasets/acme-hourly.json, datasets/eurusd-quotes.csv (semicolon, Unix seconds), datasets/acme-ticks.jsonl.gz,
// datasets/daily/BETA.csv (a directory import, the ticker from the file name) and datasets/euro-dates.tsv (dd.MM.yyyy).
import fs from 'node:fs';
import zlib from 'node:zlib';

let seed = 42;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const bar = (prev) => {
  const open = prev, close = +(prev * (1 + (rnd() - 0.5) * 0.02)).toFixed(2);
  const high = +(Math.max(open, close) * (1 + rnd() * 0.005)).toFixed(2), low = +(Math.min(open, close) * (1 - rnd() * 0.005)).toFixed(2);
  return { open, high, low, close, volume: Math.round(1e5 + rnd() * 1e6) };
};
const pad = (n) => String(n).padStart(2, '0');
const isoDay = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
fs.mkdirSync('datasets/daily', { recursive: true });

// daily CSV with a header, one row per week day of 2023, a column the importer ignores (Adj Close) and a renamed close column
let price = 100, rows = ['Date,Open,High,Low,Last,Volume,Adj Close'];
let beta = ['date,open,high,low,close,volume'];
let p2 = 50;
for (let d = new Date(Date.UTC(2023, 0, 2)); d < new Date(Date.UTC(2024, 0, 1)); d.setUTCDate(d.getUTCDate() + 1)) {
  if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
  const b = bar(price); price = b.close;
  rows.push(`${isoDay(d)},${b.open},${b.high},${b.low},${b.close},${b.volume},${(b.close * 0.98).toFixed(2)}`);
  const c = bar(p2); p2 = c.close;
  beta.push(`${isoDay(d)},${c.open},${c.high},${c.low},${c.close},${c.volume}`);
}
fs.writeFileSync('datasets/acme-daily.csv', rows.join('\n') + '\n');
fs.writeFileSync('datasets/daily/BETA.csv', beta.join('\n') + '\n');

// hourly JSON array of records with ISO times (UTC offsets), one trading week
const hourly = [];
price = 100;
for (let t = Date.UTC(2023, 5, 5, 13); t < Date.UTC(2023, 5, 10); t += 3600_000) {
  const d = new Date(t);
  if (d.getUTCHours() < 13 || d.getUTCHours() > 20 || d.getUTCDay() === 6) continue;
  const b = bar(price); price = b.close;
  hourly.push({ time: d.toISOString(), symbol: 'ACME', ...b });
}
fs.writeFileSync('datasets/acme-hourly.json', JSON.stringify(hourly, null, 1));

// minute quote bars of EURUSD: semicolon separated, Unix seconds, bid/ask columns
let bid = 1.08;
const quotes = ['time;bid_open;bid_high;bid_low;bid_close;ask_open;ask_high;ask_low;ask_close;bid_size;ask_size'];
for (let t = Date.UTC(2023, 5, 5, 0); t < Date.UTC(2023, 5, 5, 6); t += 60_000) {
  const b = bar(bid * 10000); bid = b.close / 10000;
  const f = (x) => (x / 10000).toFixed(5), a = (x) => (x / 10000 + 0.0002).toFixed(5);
  quotes.push(`${t / 1000};${f(b.open)};${f(b.high)};${f(b.low)};${f(b.close)};${a(b.open)};${a(b.high)};${a(b.low)};${a(b.close)};1000000;1000000`);
}
fs.writeFileSync('datasets/eurusd-quotes.csv', quotes.join('\n') + '\n');

// ticks as gzipped JSON lines: Unix milliseconds, price and quantity
const ticks = [];
price = 100;
for (let t = Date.UTC(2023, 5, 5, 14, 30); t < Date.UTC(2023, 5, 5, 15, 0); t += 1000) {
  price = +(price * (1 + (rnd() - 0.5) * 0.001)).toFixed(2);
  ticks.push(JSON.stringify({ timestamp: t, price, quantity: Math.round(100 + rnd() * 900) }));
}
fs.writeFileSync('datasets/acme-ticks.jsonl.gz', zlib.gzipSync(ticks.join('\n') + '\n'));

// daily bars with European dates and a ticker column (two symbols in one tab separated file)
const euro = ['datum\tticker\topen\thigh\tlow\tclose\tvolume'];
const prices = { GAMMA: 20, DELTA: 80 };
for (let d = new Date(Date.UTC(2023, 0, 2)); d < new Date(Date.UTC(2023, 3, 1)); d.setUTCDate(d.getUTCDate() + 1)) {
  if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
  for (const ticker of Object.keys(prices)) {
    const b = bar(prices[ticker]); prices[ticker] = b.close;
    euro.push(`${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}\t${ticker}\t${b.open}\t${b.high}\t${b.low}\t${b.close}\t${b.volume}`);
  }
}
fs.writeFileSync('datasets/euro-dates.tsv', euro.join('\n') + '\n');
console.log('datasets written:', fs.readdirSync('datasets').join(', '));
