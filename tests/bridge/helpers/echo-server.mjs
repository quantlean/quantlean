// echo HTTP server in a worker thread (the caller blocks its own thread while waiting for HTTP answers)
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import http from 'node:http';
import zlib from 'node:zlib';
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
      // the response headers HttpClient must see: a charset that is not UTF-8, a gzip body fetch undoes, a redirect it follows
      if (req.url === '/latin1') { res.setHeader('content-type', 'text/plain; charset=iso-8859-1'); return res.end(Buffer.from([0x63, 0x61, 0x66, 0xe9])); }
      if (req.url === '/gzip') { res.setHeader('content-type', 'text/plain; charset=utf-8'); res.setHeader('content-encoding', 'gzip'); res.setHeader('x-plain-length', '5'); return res.end(zlib.gzipSync('hello')); }
      if (req.url === '/redirect') { res.statusCode = 302; res.setHeader('location', '/csv'); return res.end(); }
      res.setHeader('content-type', 'application/json'); res.setHeader('x-echo', 'yes');
      res.end(JSON.stringify({ method: req.method, url: req.url, auth: req.headers.authorization ?? null, ctype: req.headers['content-type'] ?? null, ua: req.headers['user-agent'] ?? null, body }));
    });
  });
  server.listen(0, '127.0.0.1', () => parentPort.postMessage({ base: `http://127.0.0.1:${server.address().port}` }));
}
