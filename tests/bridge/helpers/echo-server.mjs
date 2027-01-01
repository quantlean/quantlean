// echo HTTP server in a worker thread (the caller blocks its own thread while waiting for HTTP answers)
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import http from 'node:http';
export function startEchoServer() {
  return new Promise((resolve) => {
    const w = new Worker(new URL(import.meta.url));
    w.once('message', (m) => resolve({ base: m.base, close: () => w.terminate() }));
  });
}
if (!isMainThread) {
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString();
      if (req.url === '/slow') return setTimeout(() => res.end('late'), 3000);
      if (req.url.startsWith('/status/')) { res.statusCode = Number(req.url.slice(8)); return res.end('status body'); }
      if (req.url === '/csv') { res.setHeader('content-type', 'text/csv'); return res.end('a,b\n1,2\n3,4\n'); }
      res.setHeader('content-type', 'application/json'); res.setHeader('x-echo', 'yes');
      res.end(JSON.stringify({ method: req.method, url: req.url, auth: req.headers.authorization ?? null, ctype: req.headers['content-type'] ?? null, ua: req.headers['user-agent'] ?? null, body }));
    });
  });
  server.listen(0, '127.0.0.1', () => parentPort.postMessage({ base: `http://127.0.0.1:${server.address().port}` }));
}
