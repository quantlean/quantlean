// A small "paid API" for the external-API tests, in a worker thread (the engine blocks its own thread while a synchronous
// download waits). Every route counts its requests; /__stats reports the counts, /__reset clears them. Bodies carry the
// request count (`served`) so that a strategy can tell a cached answer from a fresh one; /big.csv?rows=N is a large file.
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import http from 'node:http';
import zlib from 'node:zlib';

export function startApiServer() {
  return new Promise((resolve) => {
    const w = new Worker(new URL(import.meta.url));
    w.once('message', (m) => resolve({
      base: m.base,
      close: () => w.terminate(),
      stats: async () => (await fetch(`${m.base}/__stats`)).json(),
      reset: async () => { await fetch(`${m.base}/__reset`); },
    }));
  });
}

if (!isMainThread) {
  const counts = new Map();
  const count = (key) => { const n = (counts.get(key) ?? 0) + 1; counts.set(key, n); return n; };
  const weekend = (iso) => [0, 6].includes(new Date(`${iso}T00:00:00Z`).getUTCDay());
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const path = url.pathname;
    // every answer closes its connection: a test that asks /__stats minutes after /__reset would otherwise reuse a keep-alive
    // socket the server has meanwhile closed ("other side closed")
    const json = (status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', connection: 'close', ...headers }); res.end(JSON.stringify(body)); };
    const text = (status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'text/csv', connection: 'close', ...headers }); res.end(body); };
    if (path === '/__stats') { const paths = Object.fromEntries([...counts].sort()); return json(200, { paths, total: [...counts.values()].reduce((a, b) => a + b, 0) }); }
    if (path === '/__reset') { counts.clear(); return json(200, { ok: true }); }
    const served = count(path + url.search);
    const total = count('*');
    let m;
    if ((m = /^\/quote\/(\w+)\/(\d{4}-\d{2}-\d{2})$/.exec(path))) {
      const [, ticker, iso] = m;
      if (iso > '2013-10-11' || weekend(iso)) return json(404, { error: 'no row yet' });
      return json(200, { ticker, date: iso, price: 100 + ticker.length + Number(iso.slice(8)), served });
    }
    if (path === '/latest.csv') return text(200, `time,value\n2013-10-04,${served}\n2013-10-07,${served}\n2013-10-08,${served}\n2013-10-09,${served}\n2013-10-10,${served}\n2013-10-11,${served}\n`);
    if (path === '/big.csv') {
      // a large remote file: rows of a daily series from 1990 on, so that a torn read by a parallel backtest would show as fewer rows
      const rows = Number(url.searchParams.get('rows') ?? 10000);
      const lines = ['time,value'];
      for (let i = 0; i < rows; i++) { const d = new Date(Date.UTC(1990, 0, 1) + i * 86_400_000); lines.push(`${d.toISOString().slice(0, 10)},${(i % 1000) / 10}`); }
      return text(200, lines.join('\n') + '\n');
    }
    if (path === '/daily.csv') { const iso = url.searchParams.get('date'); return text(200, `time,value\n${iso},${served}\n`); }
    if ((m = /^\/rest\/(\w+)$/.exec(path))) { const iso = url.searchParams.get('date'); return json(200, { ticker: m[1], time: iso, value: served, total }); }
    if (path === '/etag') {
      const version = Math.ceil(served / 3); // the resource changes every third request
      const etag = `"v${version}"`;
      if (req.headers['if-none-match'] === etag) { res.writeHead(304, { etag }); return res.end(); }
      return json(200, { version, served }, { etag });
    }
    if (path === '/secure') {
      if (req.headers.authorization !== 'Bearer k') return json(401, { error: 'unauthorized' });
      return json(200, { ok: true, served, apiKey: req.headers['x-api-key'] ?? null });
    }
    if (path === '/fail') return json(500, { error: 'boom' });
    if (path === '/redirect') { res.writeHead(302, { location: `/quote/SPY/2013-10-07` }); return res.end(); }
    if (path === '/gzip') { const body = zlib.gzipSync(JSON.stringify({ gzip: true, served })); res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip' }); return res.end(body); }
    if (path === '/unicode') return text(200, 'name,note\nSPY,caf\u00e9 \u65e5\u672c \ud83d\ude80\n', { 'content-type': 'text/csv; charset=utf-8' });
    if (path === '/empty') { res.writeHead(204); return res.end(); }
    if (path === '/binary') { res.writeHead(200, { 'content-type': 'application/octet-stream' }); return res.end(Buffer.from([0, 255, 1, 254, 10, 13])); }
    if (path === '/slow') return setTimeout(() => json(200, { late: true }), 2000);
    return json(404, { error: 'no such route' });
  });
  server.listen(0, '127.0.0.1', () => parentPort.postMessage({ base: `http://127.0.0.1:${server.address().port}` }));
}
