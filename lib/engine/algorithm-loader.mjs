/**
 * Binds a JavaScript/TypeScript strategy to the engine: installs the globals, runs the project environment (.env,
 * config/*.config), loads the entry through the ClientLoader (Babel) and registers the algorithm instance.
 */
import fs from 'node:fs';
import path from 'node:path';
import { installGlobals } from '../bridge/globals.mjs';
import { ClientLoader, pickAlgorithmClass } from '../loader/client-loader.mjs';
import { loadDotEnv, applyWorkspaceConfigs } from '../loader/project-env.mjs';
import { overrideModule } from '../loader/override-module.mjs';

export { pickAlgorithmClass };

/**
 * @param {object} o
 * @param {object} o.bridge
 * @param {object} o.interop
 * @param {string} o.entry          strategy file (main.ts)
 * @param {string} [o.className]    algorithm-type-name when the module exports several classes
 * @param {string} [o.projectDir]   defaults to the entry's folder
 * @param {string} [o.workspaceDir] folder of lean.json
 * @returns {Promise<{instance: object, cls: Function, loader: ClientLoader}>}
 */
export async function bindJsAlgorithm({ bridge, interop, entry, className, projectDir, workspaceDir }) {
  const { Lean } = installGlobals(bridge);
  overrideModule('quantlean', Lean);
  overrideModule('qc-lean', Lean); // the former package name keeps working
  entry = path.resolve(entry);
  projectDir = projectDir ? path.resolve(projectDir) : path.dirname(entry);
  loadDotEnv({ workspaceDir, projectDir });
  const loader = new ClientLoader({ projectDir, workspaceDir, library: Lean });
  await applyWorkspaceConfigs(loader);
  const moduleExports = loader.load(entry);
  const cls = pickAlgorithmClass(moduleExports, { className, QCAlgorithm: globalThis.QCAlgorithm, source: fs.readFileSync(entry, 'utf8'), file: entry });
  const instance = new cls();
  interop.CreateAlgorithm(instance, instance[bridge.HANDLE]);
  return { instance, cls, loader };
}
