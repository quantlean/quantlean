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

process.env.QC_FS_TRACE = '1';
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataFolder = process.env.QC_DATA_FOLDER ?? path.join(repoRoot, 'lean', 'upstream', 'Data');
const outputDir = path.join(repoRoot, 'tests', '.runs', 'probe', 'BasicTemplateAlgorithm');
fs.rmSync(outputDir, { recursive: true, force: true });
fs.mkdirSync(outputDir, { recursive: true });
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
