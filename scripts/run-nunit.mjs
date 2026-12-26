#!/usr/bin/env node
/**
 * Runs LEAN's own NUnit tests inside the wasm runtime (lean/Lean.Node.Tests, see docs/03-testing.md "LEAN's NUnit suite in wasm").
 *
 *   node scripts/run-nunit.mjs [--publish] [--result <file.xml>] [--where <nunit filter>] [--labels] [-- <more NUnitLite args>]
 *
 * --publish runs "dotnet publish" of the test app first (interpreter mode, about two minutes; the AppBundle is reused otherwise).
 * The working directory of the tests is the upstream Tests folder (TestData/... paths are relative to it) and the LEAN config
 * is tests/nunit/config.json with the data folder resolved to lean/upstream/Data. Tests whose names contain "Python" are
 * excluded (no CPython in wasm) unless --where is given. Exit code: NUnitLite's (the number of failures, 0 when green).
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { findDotnet } from '../lib/cli/commands/build.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const projectDir = path.join(repoRoot, 'lean', 'Lean.Node.Tests');
const appBundle = path.join(projectDir, 'bin', 'Release', 'net10.0', 'browser-wasm', 'AppBundle');
const upstreamTests = path.join(repoRoot, 'lean', 'upstream', 'Tests');

const argv = process.argv.slice(2);
const extra = [];
let publish = false;
let result = null;
let where = null;
let labels = false;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--') { extra.push(...argv.slice(i + 1)); break; }
  else if (a === '--publish') publish = true;
  else if (a === '--result') result = path.resolve(argv[++i]);
  else if (a === '--where') where = argv[++i];
  else if (a === '--labels') labels = true;
  else extra.push(a);
}

if (!fs.existsSync(path.join(upstreamTests, 'Indicators'))) {
  console.error(`${upstreamTests} has no LEAN tests: run "node scripts/apply-patches.mjs" first`);
  process.exit(2);
}

if (publish || !fs.existsSync(path.join(appBundle, '_framework', 'dotnet.js'))) {
  const dotnet = findDotnet();
  if (!dotnet) { console.error('The .NET SDK was not found (QUANTLEAN_DOTNET, DOTNET_ROOT, PATH, ~/.dotnet, /opt/dotnet, ...)'); process.exit(2); }
  console.log(`Publishing ${path.relative(repoRoot, projectDir)} (browser-wasm, interpreter) with ${dotnet}...`);
  const started = Date.now();
  const r = spawnSync(dotnet, ['publish', '-c', 'Release', '-nologo', '-p:RunAOTCompilation=false', '-v', 'q'], { cwd: projectDir, stdio: 'inherit', env: { ...process.env, DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1' } });
  if (r.status !== 0) { console.error(`dotnet publish failed with exit code ${r.status}`); process.exit(2); }
  console.log(`Published in ${Math.round((Date.now() - started) / 1000)}s`);
}

// the LEAN config of the suite: the upstream Tests folder has none (its runner copies Launcher/config.json), the data folder is ours
const runDir = path.join(repoRoot, 'tests', '.runs', 'nunit');
fs.mkdirSync(runDir, { recursive: true });
const template = JSON.parse(fs.readFileSync(path.join(repoRoot, 'tests', 'nunit', 'config.json'), 'utf8'));
template['data-folder'] = path.join(repoRoot, 'lean', 'upstream', 'Data') + path.sep;
const configFile = path.join(runDir, 'config.json');
fs.writeFileSync(configFile, JSON.stringify(template, null, 2) + '\n');

const args = [...extra];
if (result) args.push(`--result=${result}`);
if (labels) args.push('--labels=Before');
args.push(`--where=${where ?? 'test !~ /Python/'}`);
args.push('--noheader', '--nocolor');

const { dotnet: runtime } = await import(pathToFileURL(path.join(appBundle, '_framework', 'dotnet.js')).href);
const { getAssemblyExports, getConfig } = await runtime.withDiagnosticTracing(false).create();
const exports = await getAssemblyExports(getConfig().mainAssemblyName);
process.chdir(upstreamTests);
const started = Date.now();
const failures = exports.QuantConnect.Node.Tests.Entry.Run(configFile, args);
console.log(`NUnit finished in ${Math.round((Date.now() - started) / 1000)}s with exit code ${failures}`);
process.exit(failures);
