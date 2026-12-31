/**
 * Workspace (folder of lean.json) and project (folder with main.ts + config.json) resolution, following lean-cli:
 *   - `--lean-config FILE` or the nearest lean.json walking up from the current directory;
 *   - PROJECT is a folder (its entry is main.ts|tsx|mts|js|mjs|cjs) or a file;
 *   - project config.json: parameters, description, local-id, algorithm-type-name;
 *   - output folders PROJECT/backtests/<yyyy-MM-dd_HH-mm-ss> (OUTPUT_DIRECTORY_NAME_FORMAT).
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { resolveModulePath } from '../loader/resolve.mjs';

export const DEFAULT_LEAN_CONFIG_FILE = 'lean.json';
export const ENTRY_CANDIDATES = ['main.ts', 'main.tsx', 'main.mts', 'main.js', 'main.mjs', 'main.cjs'];

/** JSON with // and /* comments (lean.json has them, like Launcher/config.json) and trailing commas */
export function parseJsonWithComments(text, file = 'lean.json') {
  let out = '';
  let i = 0;
  let inString = false;
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];
    if (inString) {
      out += c;
      if (c === '\\') { out += next ?? ''; i += 2; continue; }
      if (c === '"') inString = false;
      i++;
      continue;
    }
    if (c === '"') { inString = true; out += c; i++; continue; }
    if (c === '/' && next === '/') { while (i < text.length && text[i] !== '\n') i++; continue; }
    if (c === '/' && next === '*') { i += 2; while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++; i += 2; continue; }
    out += c;
    i++;
  }
  out = out.replace(/,(\s*[}\]])/g, '$1');
  try {
    return JSON.parse(out);
  } catch (e) {
    throw new Error(`${file} is not valid JSON: ${e.message}`);
  }
}

export function findLeanConfig(startDir = process.cwd(), explicit) {
  if (explicit) {
    const file = path.resolve(explicit);
    if (!fs.existsSync(file)) throw new Error(`Lean configuration file '${explicit}' does not exist`);
    return file;
  }
  let dir = path.resolve(startDir);
  for (;;) {
    const candidate = path.join(dir, DEFAULT_LEAN_CONFIG_FILE);
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * @returns {{ file: string, dir: string, config: object }}
 */
export function loadWorkspace({ cwd = process.cwd(), leanConfig } = {}) {
  const file = findLeanConfig(cwd, leanConfig);
  if (!file) {
    throw new Error(`This command requires a Lean configuration file, run "quantlean init" in the directory you want to use as the workspace or pass --lean-config`);
  }
  return { file, dir: path.dirname(file), config: parseJsonWithComments(fs.readFileSync(file, 'utf8'), file) };
}

export function resolveDataFolder(workspace) {
  const configured = workspace.config['data-folder'] ?? 'data';
  return path.resolve(workspace.dir, configured);
}

/**
 * PROJECT argument → { dir, entry, name, config }. A file argument makes its folder the project.
 */
export function resolveProject(projectArg, { cwd = process.cwd() } = {}) {
  let target = path.resolve(cwd, projectArg);
  if (!fs.existsSync(target)) {
    // a file spelled another way (main.js for main.ts, no extension): the loader's extension variants
    const variant = fs.existsSync(path.dirname(target)) ? resolveModulePath(target) : null;
    if (!variant) throw new Error(`Project '${projectArg}' does not exist`);
    target = variant;
  }
  let dir;
  let entry;
  if (fs.statSync(target).isDirectory()) {
    dir = target;
    entry = ENTRY_CANDIDATES.map((c) => path.join(dir, c)).find((f) => fs.existsSync(f)) ?? null;
    if (!entry) throw new Error(`Project '${projectArg}' has no main.ts (or main.tsx/main.js); a project folder needs an entry file`);
  } else {
    entry = target;
    dir = path.dirname(target);
  }
  const configFile = path.join(dir, 'config.json');
  const config = fs.existsSync(configFile) ? parseJsonWithComments(fs.readFileSync(configFile, 'utf8'), configFile) : {};
  return { dir, entry, name: path.basename(dir), config, configFile };
}

/** lean-cli OUTPUT_DIRECTORY_NAME_FORMAT: yyyy-MM-dd_HH-mm-ss (local time) */
export function outputDirectoryName(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}_${p(date.getHours())}-${p(date.getMinutes())}-${p(date.getSeconds())}`;
}

export function uniqueOutputDir(projectDir, kind, explicit) {
  if (explicit) return path.resolve(explicit);
  let dir = path.join(projectDir, kind, outputDirectoryName());
  for (let i = 1; fs.existsSync(dir); i++) dir = path.join(projectDir, kind, `${outputDirectoryName()}-${i}`);
  return dir;
}

/**
 * Where a project's runs live: PROJECT/<kind>/... by default, <default-output-folder>/<project name>/<kind>/... when the user
 * config (`quantlean config set default-output-folder DIR`) names a folder. One function for the commands that write a run
 * (backtest, live deploy, optimize) and for the ones that read it back (logs, report, live stop and the other live commands,
 * the optimizer's estimate): the readers used to look under PROJECT only, so with the option set `live stop` found no
 * deployment to stop, `logs` no log and `report` no backtest.
 * @param {{dir: string, name: string}} project
 * @param {object} [userConfig] the user config (read when omitted)
 */
export function projectOutputRoot(project, userConfig = readUserConfig()) {
  const folder = userConfig?.['default-output-folder'];
  return folder ? path.join(path.resolve(String(folder)), project.name) : project.dir;
}

/** Latest run folder of a project: PROJECT/<kind>/<newest name> */
export function latestOutputDir(projectDir, kind) {
  const root = path.join(projectDir, kind);
  if (!fs.existsSync(root)) return null;
  const names = fs.readdirSync(root).filter((n) => fs.statSync(path.join(root, n)).isDirectory()).sort();
  return names.length ? path.join(root, names[names.length - 1]) : null;
}

/** ~/.quantlean/config: CLI preferences (default-language, engine-runtime, default-output-folder, file-permissions) */
export const USER_CONFIG_DIR = process.env.QUANTLEAN_HOME ?? path.join(os.homedir(), '.quantlean');
export const USER_CONFIG_FILE = path.join(USER_CONFIG_DIR, 'config');
export const USER_CONFIG_KEYS = {
  'default-language': { description: 'The default language used when creating new projects', choices: ['typescript'], default: 'typescript' },
  'engine-runtime': { description: 'Path of a locally built engine runtime (folder with _framework/dotnet.js) used instead of the one shipped in the package' },
  'file-permissions': { description: 'The permissions (octal, e.g. 644) for files created by the CLI (defaults to the process umask)' },
  'default-output-folder': { description: 'Folder where backtest/live/optimization results are stored instead of PROJECT/backtests etc.' },
};

export function readUserConfig() {
  try { return JSON.parse(fs.readFileSync(USER_CONFIG_FILE, 'utf8')); } catch { return {}; }
}

export function writeUserConfig(config) {
  fs.mkdirSync(USER_CONFIG_DIR, { recursive: true });
  fs.writeFileSync(USER_CONFIG_FILE, JSON.stringify(config, null, 2) + '\n');
}
