/**
 * Loads a JavaScript/TypeScript algorithm module, finds the algorithm class and binds an instance to the engine.
 * Phase 3 loader: native ESM import (Node strips TypeScript types itself); the Babel based ClientLoader of the CLI comes later.
 */
import { pathToFileURL } from 'node:url';
import { installGlobals } from '../bridge/globals.mjs';

/**
 * Picks the algorithm class from a module's exports: `default`, else the only export extending QCAlgorithm, else by name.
 */
export function pickAlgorithmClass(moduleExports, { className, QCAlgorithm } = {}) {
  const isAlgorithm = (value) => typeof value === 'function' && QCAlgorithm && (value === QCAlgorithm || value.prototype instanceof QCAlgorithm);
  if (className && typeof moduleExports[className] === 'function') return moduleExports[className];
  if (isAlgorithm(moduleExports.default)) return moduleExports.default;
  const candidates = Object.values(moduleExports).filter(isAlgorithm);
  if (candidates.length === 1) return candidates[0];
  if (candidates.length === 0) throw new Error('The algorithm module exports no class extending QCAlgorithm (export the class)');
  throw new Error(`The algorithm module exports several QCAlgorithm classes (${candidates.map((c) => c.name).join(', ')}); set algorithm-type-name`);
}

/**
 * Installs the globals, imports the entry module and registers the algorithm instance with the engine.
 * @returns {Promise<{instance: object, cls: Function}>}
 */
export async function bindJsAlgorithm({ bridge, interop, entry, className }) {
  installGlobals(bridge);
  const moduleExports = await import(pathToFileURL(entry).href);
  const cls = pickAlgorithmClass(moduleExports, { className, QCAlgorithm: globalThis.QCAlgorithm });
  const instance = new cls();
  interop.CreateAlgorithm(instance, instance[bridge.HANDLE]);
  return { instance, cls };
}
