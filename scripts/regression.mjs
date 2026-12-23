// Runs C# regression algorithms from the LEAN repository in the wasm engine and compares statistics
// with the ExpectedStatistics declared in the algorithm source.
// usage: node scripts/regression.mjs [--jobs N] Name1 Name2 ...
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';

const args = process.argv.slice(2);
let jobs = Math.max(1, Math.min(os.cpus().length, 4));
const names = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--jobs') jobs = Number(args[++i]);
  else names.push(args[i]);
}
const leanRoot = path.resolve('lean/upstream');
const scratch = process.env.REGRESSION_OUT ?? path.join(os.tmpdir(), 'qc-lean-regression');
fs.mkdirSync(scratch, { recursive: true });

function expectedStatistics(name) {
  const src = fs.readFileSync(path.join(leanRoot, 'Algorithm.CSharp', `${name}.cs`), 'utf8');
  const block = src.match(/ExpectedStatistics\s*=>\s*new Dictionary<string, string>\s*\{([\s\S]*?)\};/);
  if (!block) return null;
  const result = {};
  for (const m of block[1].matchAll(/\{\s*"([^"]+)"\s*,\s*"([^"]*)"\s*\}/g)) result[m[1]] = m[2];
  return result;
}

function runOne(name) {
  return new Promise((resolve) => {
    const out = path.join(scratch, name);
    fs.rmSync(out, { recursive: true, force: true });
    const t0 = Date.now();
    const child = spawn(process.execPath, ['scripts/dev-backtest.mjs', name, out, leanRoot], { stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    child.stdout.on('data', (d) => (log += d));
    child.stderr.on('data', (d) => (log += d));
    child.on('exit', (code) => {
      const ms = Date.now() - t0;
      const expected = expectedStatistics(name);
      let actual = null;
      try { actual = JSON.parse(fs.readFileSync(path.join(out, `${name}.json`), 'utf8')).statistics; } catch {}
      const diffs = [];
      if (expected && actual) {
        for (const [k, v] of Object.entries(expected)) {
          if (k === 'OrderListHash') continue;
          if (actual[k] !== v) diffs.push(`${k}: expected ${v}, got ${actual[k]}`);
        }
      }
      const status = log.match(/^status (\w+)/m)?.[1] ?? `exit ${code}`;
      const ok = code === 0 && status === 'Completed' && expected && actual && diffs.length === 0;
      fs.writeFileSync(path.join(out, 'run.log'), log);
      resolve({ name, ok, status, ms, diffs, expected: !!expected, actual: !!actual, log });
    });
  });
}

const queue = [...names];
const results = [];
await Promise.all(Array.from({ length: jobs }, async () => {
  while (queue.length) {
    const name = queue.shift();
    const r = await runOne(name);
    results.push(r);
    const tag = r.ok ? 'PASS' : 'FAIL';
    console.log(`${tag} ${name.padEnd(48)} ${String(r.ms).padStart(7)} ms  ${r.status}${r.diffs.length ? '\n    ' + r.diffs.join('\n    ') : ''}${!r.expected ? ' (no ExpectedStatistics)' : ''}${!r.actual ? ' (no result file)' : ''}`);
    if (!r.ok && !r.actual) console.log(r.log.split('\n').filter(l => /error|Error|exception/i.test(l)).slice(0, 6).map(l => '    ' + l.slice(0, 300)).join('\n'));
  }
}));
const failed = results.filter(r => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
