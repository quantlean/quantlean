// A stand-in for a paid sentiment API, so the example runs offline. One request per ticker and date:
//   GET  /sentiment/<TICKER>/<YYYY-MM-DD>   -> {"ticker","date","zscore"}   (header X-Api-Key must match MOCK_API_KEY, default "demo")
//                                               404 when the date is after the API's "today" (the row is not formed yet)
//   GET  /stats                              -> {"requests","served","notFound","unauthorized"}  every request is counted: this is what a bill would be
//   POST /admin/today?date=YYYY-MM-DD        -> moves the API's "today" (simulates the day's row becoming available)
//   POST /admin/publish-after?misses=N       -> a date after "today" becomes available once it has been asked N times (a row
//                                               that forms later, without racing the clock of a replayed deployment)
// The z-score is a deterministic function of ticker and date, in [-1, 1).
import http from 'node:http';

const port = Number(process.env.MOCK_API_PORT ?? 8787);
const apiKey = process.env.MOCK_API_KEY ?? 'demo';
let today = process.env.MOCK_TODAY ?? '9999-12-31';
let publishAfter = Number(process.env.MOCK_PUBLISH_AFTER ?? 0);
const misses = new Map();
const stats = { requests: 0, served: 0, notFound: 0, unauthorized: 0 };

function zscore(ticker, date) {
  let h = 2166136261;
  for (const c of `${ticker}:${date}`) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return Math.round(((h % 2000) / 1000 - 1) * 1000) / 1000;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (url.pathname === '/stats') return json(200, stats);
  if (req.method === 'POST' && url.pathname === '/admin/today') { today = url.searchParams.get('date') ?? today; return json(200, { today }); }
  if (req.method === 'POST' && url.pathname === '/admin/publish-after') { publishAfter = Number(url.searchParams.get('misses') ?? 0); return json(200, { publishAfter }); }
  const m = /^\/sentiment\/([A-Za-z.]+)\/(\d{4}-\d{2}-\d{2})$/.exec(url.pathname);
  if (!m) return json(404, { error: 'unknown route' });
  stats.requests++;
  if (req.headers['x-api-key'] !== apiKey) { stats.unauthorized++; return json(401, { error: 'invalid api key' }); }
  const [, ticker, date] = m;
  if (date > today) {
    const asked = (misses.get(date) ?? 0) + 1;
    misses.set(date, asked);
    if (!publishAfter || asked <= publishAfter) { stats.notFound++; return json(404, { error: `no row for ${date} yet (today is ${today}, asked ${asked} time(s))` }); }
    today = date; // the row has formed
  }
  stats.served++;
  json(200, { ticker: ticker.toUpperCase(), date, zscore: zscore(ticker.toUpperCase(), date) });
});
server.listen(port, '127.0.0.1', () => console.log(`mock sentiment api on http://127.0.0.1:${port} (today ${today})`));
