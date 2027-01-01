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
 * @param {(level: string, message: string) => void} [o.log] the job's log (the deployment's log.txt); console.warn without one
 * @returns {Promise<{instance: object, cls: Function, loader: ClientLoader}>}
 */
export async function bindJsAlgorithm({ bridge, interop, entry, className, projectDir, workspaceDir, log }) {
  const { Lean } = installGlobals(bridge);
  overrideModule('quantlean', Lean);
  entry = path.resolve(entry);
  projectDir = projectDir ? path.resolve(projectDir) : path.dirname(entry);
  loadDotEnv({ workspaceDir, projectDir });
  const loader = new ClientLoader({ projectDir, workspaceDir, library: Lean });
  await applyWorkspaceConfigs(loader);
  const moduleExports = loader.load(entry);
  const cls = pickAlgorithmClass(moduleExports, { className, QCAlgorithm: globalThis.QCAlgorithm, source: fs.readFileSync(entry, 'utf8'), file: entry });
  const instance = new cls();
  warnShadowedMembers(instance, entry, log ?? ((level, message) => console.warn(message)));
  interop.CreateAlgorithm(instance, instance[bridge.HANDLE]);
  return { instance, cls, loader };
}

/**
 * A class field named like a QCAlgorithm method (`private sma!: SimpleMovingAverage;` next to `this.sma(symbol, 10)`) is defined
 * as an own property (undefined) before initialize runs and hides the method: `this.sma(...)` fails with "this.sma is not a
 * function". tsc reports it, the loader does not type-check, so say what happened here, in the job's log. A field whose value
 * is a function is the member's implementation (an arrow-function hook, `onData = (slice) => {...}`, binds `this`): calling it
 * works, so it is not reported (round 113: the warning claimed it would fail).
 */
function warnShadowedMembers(instance, entry, log) {
  const managedProto = Object.getPrototypeOf(Object.getPrototypeOf(instance));
  if (!managedProto) return;
  for (const key of Object.keys(instance)) {
    let member;
    try { member = Reflect.get(managedProto, key, instance); } catch { continue; }
    if (member === undefined) continue;
    let own;
    try { own = instance[key]; } catch { continue; }
    if (typeof own === 'function') continue;
    const where = `the field '${key}' of ${instance.constructor.name} (${path.basename(entry)})`;
    if (typeof member === 'function') {
      log('Error', `quantlean: ${where} hides the QCAlgorithm method ${key}(): calling this.${key}(...) will fail with "this.${key} is not a function"; rename the field (for example _${key})`);
    } else {
      // a field named like a managed property (time, portfolio, alpha, ...) hides the engine's value with the JS one
      log('Error', `quantlean: ${where} hides the QCAlgorithm property ${key}: this.${key} will read the field, not the engine's value; rename the field (for example _${key})`);
    }
  }
}
