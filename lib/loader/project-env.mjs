/**
 * Workspace/project environment, like ResolveService in @backtest-kit/cli:
 *   - .env of the workspace (folder of lean.json), then .env of the project with override;
 *   - config/setup.config.* (side effects, once), config/loader.config.* (exports an async function the CLI awaits before the
 *     strategy), config/alias.config.* (default export: a module-name → exports map, or an async factory of one);
 *     each is looked up in the project, then in the workspace.
 */
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { RESOLVE_EXTENSIONS } from './client-loader.mjs';

export const CONFIG_NAMES = ['setup', 'loader', 'alias'];

export function loadDotEnv({ workspaceDir, projectDir, env = process.env, quiet = true }) {
  const loaded = [];
  for (const [dir, override] of [[workspaceDir, false], [projectDir, true]]) {
    if (!dir) continue;
    const file = path.join(dir, '.env');
    if (!fs.existsSync(file)) continue;
    dotenv.config({ path: file, override, processEnv: env, quiet });
    loaded.push(file);
  }
  return loaded;
}

/** <dir>/config/<name>.config.<ext> in the project, then in the workspace */
export function findConfigFile(name, { projectDir, workspaceDir }) {
  for (const root of [projectDir, workspaceDir]) {
    if (!root) continue;
    for (const ext of RESOLVE_EXTENSIONS) {
      const file = path.join(root, 'config', `${name}.config${ext}`);
      if (fs.existsSync(file)) return file;
    }
  }
  return null;
}

/**
 * Runs setup → loader → alias through the given ClientLoader and returns the alias table (also installed into the loader).
 * @param {import('./client-loader.mjs').ClientLoader} loader
 */
export async function applyWorkspaceConfigs(loader, { projectDir = loader.projectDir, workspaceDir = loader.workspaceDir } = {}) {
  const where = { projectDir, workspaceDir };
  const used = {};
  const setup = findConfigFile('setup', where);
  if (setup) { loader.loadFile(setup); used.setup = setup; }

  const loaderConfig = findConfigFile('loader', where);
  if (loaderConfig) {
    const fn = defaultExport(loader.loadFile(loaderConfig));
    if (typeof fn === 'function') await fn();
    used.loader = loaderConfig;
  }

  const aliasConfig = findConfigFile('alias', where);
  if (aliasConfig) {
    let aliases = defaultExport(loader.loadFile(aliasConfig));
    if (typeof aliases === 'function') aliases = await aliases();
    if (aliases && typeof aliases === 'object') Object.assign(loader.aliases, aliases);
    used.alias = aliasConfig;
  }
  return { aliases: loader.aliases, used };
}

function defaultExport(moduleExports) {
  return moduleExports && typeof moduleExports === 'object' && 'default' in moduleExports ? moduleExports.default : moduleExports;
}
