// Diagnostics for the Windows runners (the `probe` input of the CI workflow): runs one C# regression algorithm in the
// wasm engine with QC_FS_TRACE=1, so every file system call the runtime makes through the host path layer is printed
// with the path it was given, the path it reached Windows with and the error code when it failed. Prints the engine
// log and the result at the end. Works on every platform; on Linux/macOS the path layer is not installed and only the
// result is printed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runBacktest } from '../lib/engine/backtest.mjs';
import { buildEngineConfig } from '../lib/engine/config.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataFolder = process.env.QC_DATA_FOLDER ?? path.join(repoRoot, 'lean', 'upstream', 'Data');
const outputDir = path.join(repoRoot, 'tests', '.runs', 'probe', 'BasicTemplateAlgorithm');
fs.rmSync(outputDir, { recursive: true, force: true });
fs.mkdirSync(outputDir, { recursive: true });
const traceFile = path.join(repoRoot, 'tests', '.runs', 'probe', 'fs-trace.log');
fs.rmSync(traceFile, { force: true });
process.env.QC_FS_TRACE = traceFile;

// Node itself, on this platform: which spellings of a path does fs accept, and what does mkdir say about each
console.log('--- node fs behaviour');
const attempt = (label, fn) => { try { const r = fn(); console.log(`${label}: ok${r === undefined ? '' : ' ' + JSON.stringify(r)}`); } catch (e) { console.log(`${label}: ${e.code ?? e.message}`); } };
const runtimeSpelling = '/' + outputDir.replace(/\\/g, '/');
attempt(`statSync(${outputDir})`, () => fs.statSync(outputDir).isDirectory());
attempt(`statSync(${runtimeSpelling})`, () => fs.statSync(runtimeSpelling).isDirectory());
attempt(`mkdirSync(${path.join(outputDir, 'a')}, 511, 0)`, () => fs.mkdirSync(path.join(outputDir, 'a'), 511, 0));
attempt(`mkdirSync(${path.join(outputDir, 'b')}, 511)`, () => fs.mkdirSync(path.join(outputDir, 'b'), 511));
attempt(`mkdirSync(${runtimeSpelling}/c, 511)`, () => fs.mkdirSync(`${runtimeSpelling}/c`, 511));
attempt(`readdirSync(${outputDir})`, () => fs.readdirSync(outputDir));
const { createRequire } = await import('node:module');
console.log('createRequire(fs) === import fs:', createRequire(import.meta.url)('fs') === fs);
const config = buildEngineConfig({ dataFolder, outputDir, algorithmTypeName: 'BasicTemplateAlgorithm', overrides: { 'debug-mode': false } });
const log = [];
const result = await runBacktest({
  config,
  onLog: (level, message) => log.push(`${level}: ${message}`),
  onPacket: () => {},
}).catch((e) => ({ error: String(e?.stack ?? e) }));
console.log('--- engine log');
console.log(log.join('\n'));
console.log('--- result');
console.log(JSON.stringify({ ...result, statistics: result.statistics && Object.keys(result.statistics).length }, null, 1).slice(0, 4000));
console.log('--- output files');
console.log(fs.readdirSync(outputDir).join('\n'));
console.log('--- fs trace (the last 64 KB of the file)');
if (!fs.existsSync(traceFile)) {
  console.log('(no trace file: the path layer was not installed, or nothing went through it)');
} else {
  const size = fs.statSync(traceFile).size;
  const fd = fs.openSync(traceFile, 'r');
  const length = Math.min(size, 64 * 1024);
  const buffer = Buffer.alloc(length);
  fs.readSync(fd, buffer, 0, length, size - length);
  fs.closeSync(fd);
  console.log(`${size} bytes in all`);
  console.log(buffer.toString('utf8'));
}
