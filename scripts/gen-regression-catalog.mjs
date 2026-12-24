// Regenerates tests/regression/catalog.json from the regression algorithms of QuantConnect.Algorithm.CSharp (via the wasm engine).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { runEngineJob } from '../lib/engine/backtest.mjs';
import { buildEngineConfig } from '../lib/engine/config.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-catalog-'));
const config = buildEngineConfig({ dataFolder: path.resolve('lean/upstream/Data'), outputDir: tmp, algorithmTypeName: 'BasicTemplateAlgorithm' });
const catalog = await runEngineJob({ config, job: 'regression-catalog', onLog: (l, m) => { if (l === 'error') console.error(m); } });
const out = path.resolve('tests/regression/catalog.json');
fs.writeFileSync(out, JSON.stringify(catalog, null, 1) + '\n');
const local = catalog.filter(a => a.canRunLocally);
console.log(`${catalog.length} regression algorithms, ${local.length} can run locally, ` +
  `${local.filter(a => a.languages.includes('Python')).length} also have a Python version; errors: ${catalog.filter(a => a.error).length}`);
fs.rmSync(tmp, { recursive: true, force: true });
