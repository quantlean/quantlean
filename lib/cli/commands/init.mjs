import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packageRoot } from '../../engine/runtime-path.mjs';
import { DEFAULT_LEAN_CONFIG_FILE } from '../workspace.mjs';
import { debugLogger, verboseOption } from '../verbose.mjs';

const templates = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'templates');
export const sampleDataDir = path.join(packageRoot, 'sample-data');

/**
 * Makes `quantlean` resolvable from the workspace for the TypeScript compiler and editors (tsconfig "types": ["quantlean/types/globals"]):
 * a `node_modules/quantlean` link to the installed package, unless the workspace already resolves the package (local install).
 * Nothing is needed at run time: the CLI itself provides the globals.
 */
export function linkPackageForTypes(workspaceDir) {
  const target = path.join(workspaceDir, 'node_modules', 'quantlean');
  try {
    const existing = fs.realpathSync(target);
    if (existing === fs.realpathSync(packageRoot)) return 'exists';
    return 'other';
  } catch {}
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.symlinkSync(packageRoot, target, process.platform === 'win32' ? 'junction' : 'dir');
    return 'linked';
  } catch (e) {
    return `failed: ${e.message}`;
  }
}

/** copies a tree; returns the number of files copied */
export function copyDir(from, to) {
  let files = 0;
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    const dst = path.join(to, entry.name);
    if (entry.isDirectory()) files += copyDir(src, dst);
    else { fs.copyFileSync(src, dst); files++; }
  }
  return files;
}

export const initCommand = {
  name: 'init',
  summary: 'Scaffold a Lean configuration file and data directory.',
  description: `Scaffold a Lean configuration file and data directory.

  The following steps are performed: a lean.json configuration file is created in the current directory and a data/ folder is
  filled with the sample data shipped in the quantlean package (SPY minute and daily bars, market hours and symbol properties).`,
  options: [
    { flags: ['-l', '--language'], type: 'choice', choices: ['typescript'], default: 'typescript', help: 'The default language to use for new projects' },
    verboseOption,
  ],
  action({ options, stdout, cwd = process.cwd() }) {
    const debug = debugLogger(options, stdout);
    const target = path.join(cwd, DEFAULT_LEAN_CONFIG_FILE);
    if (fs.existsSync(target)) throw new Error(`${DEFAULT_LEAN_CONFIG_FILE} already exists in ${cwd}; run "quantlean init" in an empty directory`);
    if (fs.existsSync(path.join(cwd, 'data'))) throw new Error(`A data directory already exists in ${cwd}; run "quantlean init" in an empty directory`);
    const template = fs.readFileSync(path.join(templates, 'lean.json'), 'utf8');
    fs.writeFileSync(target, template);
    debug(`Wrote ${target} from the template ${path.join(templates, 'lean.json')} (${Buffer.byteLength(template)} bytes)`);
    if (fs.existsSync(sampleDataDir)) debug(`Copied ${copyDir(sampleDataDir, path.join(cwd, 'data'))} sample data file(s) from ${sampleDataDir} to ${path.join(cwd, 'data')}`);
    else { fs.mkdirSync(path.join(cwd, 'data'), { recursive: true }); debug(`No sample data at ${sampleDataDir}: created an empty ${path.join(cwd, 'data')}`); }
    fs.mkdirSync(path.join(cwd, 'storage'), { recursive: true });
    debug(`Created the object store folder ${path.join(cwd, 'storage')}`);
    const link = linkPackageForTypes(cwd);
    debug(`Typings link node_modules/quantlean → ${packageRoot}: ${link}`);
    if (link.startsWith('failed')) stdout.write(`Warning: could not link quantlean into node_modules for TypeScript typings (${link}); run "npm install quantlean" in the workspace to get them\n`);
    stdout.write(`Successfully created a workspace in ${cwd}\n`);
    stdout.write(`Default language: ${options.language}\n\n`);
    stdout.write(`Next steps:\n  quantlean create-project "My Project"\n  quantlean backtest "My Project"\n`);
    return 0;
  },
};
