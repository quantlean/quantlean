/**
 * ClientLoader: the strategy code path of the CLI (Babel → CommonJS function with a custom require) exercised without the wasm
 * runtime, with a fake `Lean` library.
 */
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describe, test, expect, beforeAll } from 'vitest';
import { ClientLoader, pickAlgorithmClass } from '../../lib/loader/client-loader.mjs';
import { loadDotEnv, applyWorkspaceConfigs, findConfigFile } from '../../lib/loader/project-env.mjs';
import { overrideModule } from '../../lib/loader/override-module.mjs';
import { transpile } from '../../lib/loader/transpile.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const workspaceDir = path.join(here, 'fixtures', 'workspace');
const projectDir = path.join(workspaceDir, 'proj');

class FakeQCAlgorithm {}
const library = { QCAlgorithm: FakeQCAlgorithm, Resolution: { Minute: 2 } };

describe('ClientLoader', () => {
  let exportsOfMain;
  beforeAll(async () => {
    const env = {};
    loadDotEnv({ workspaceDir, projectDir, env });
    Object.assign(process.env, env);
    const loader = new ClientLoader({ projectDir, workspaceDir, library });
    const { used } = await applyWorkspaceConfigs(loader);
    expect(Object.keys(used).sort()).toEqual(['alias', 'loader', 'setup']);
    exportsOfMain = loader.load('main.ts');
  });

  test('.env: workspace first, project overrides', () => {
    expect(exportsOfMain.probe.ws).toBe('ws');
    expect(exportsOfMain.probe.env).toBe('proj');
    expect(exportsOfMain.probe.shared).toBe('proj');
  });

  test('setup/loader/alias configs ran in order and the alias table is honoured', () => {
    expect(globalThis.__qcSetupRuns).toBe(1);
    expect(globalThis.__qcLoaderRan).toBe(true);
    expect(exportsOfMain.probe.hello).toBe('from alias');
  });

  test("'qc-lean' / 'AlgorithmImports' resolve to the single library instance", () => {
    expect(exportsOfMain.default.prototype instanceof FakeQCAlgorithm).toBe(true);
    expect(exportsOfMain.probe.sameLibrary).toBe(true);
  });

  test('folder aliases of the workspace (index and sub paths), relative imports, json, cycles, node_modules, builtins', () => {
    const p = exportsOfMain.probe;
    expect(p.sharedName).toBe('shared-index');
    expect(p.twice).toBe(42);
    expect(p.shout).toBe('X');
    expect(p.helper).toBe('helper');
    expect(p.counter).toBe(1);
    expect(p.data).toEqual({ answer: 42 });
    expect(p.cycle).toBe('ab');
    expect(Array.isArray(p.partialA)).toBe(true); // cycle-b saw cycle-a's (hoisted, still undefined) exports before it finished, like CommonJS
    expect(p.tsVersion).toBe('string');
    expect(p.file).toBe('main.ts');
    expect(p.meta).toBe('main.ts'); // import.meta.url rewritten from __filename
  });

  test('full TypeScript through Babel: enums, parameter properties, TSX', () => {
    expect(exportsOfMain.probe.mode).toBe(2);
    expect(exportsOfMain.probe.thing).toBe('t:3');
    expect(exportsOfMain.probe.view).toBe('div');
  });

  test('a strategy class that is not exported gives an actionable error', () => {
    const loader = new ClientLoader({ projectDir, workspaceDir, library });
    globalThis.QCAlgorithm = FakeQCAlgorithm;
    try {
      const m = loader.load('unexported.ts');
      const source = 'class Hidden extends QCAlgorithm {}';
      expect(() => pickAlgorithmClass(m, { QCAlgorithm: FakeQCAlgorithm, source, file: 'unexported.ts' })).toThrow(/export the class.*Hidden|Hidden.*export/);
    } finally {
      delete globalThis.QCAlgorithm;
    }
  });

  test('pickAlgorithmClass: default export, single export, algorithm-type-name, ambiguity', () => {
    class A extends FakeQCAlgorithm {}
    class B extends FakeQCAlgorithm {}
    const Q = FakeQCAlgorithm;
    expect(pickAlgorithmClass({ default: A }, { QCAlgorithm: Q })).toBe(A);
    expect(pickAlgorithmClass({ A, x: 1 }, { QCAlgorithm: Q })).toBe(A);
    expect(pickAlgorithmClass({ A, B }, { QCAlgorithm: Q, className: 'B' })).toBe(B);
    expect(() => pickAlgorithmClass({ A, B }, { QCAlgorithm: Q })).toThrow(/algorithm-type-name/);
  });

  test('missing module error names the importer', () => {
    const loader = new ClientLoader({ projectDir, workspaceDir, library });
    expect(() => loader.requireFrom(path.join(projectDir, 'main.ts'))('./nope')).toThrow(/Cannot find module '.\/nope'.*main\.ts/);
  });

  test('findConfigFile prefers the project over the workspace', () => {
    expect(findConfigFile('alias', { projectDir, workspaceDir })).toBe(path.join(workspaceDir, 'config', 'alias.config.ts'));
    expect(findConfigFile('missing', { projectDir, workspaceDir })).toBe(null);
  });

  test('overrideModule: require("qc-lean") from plain CommonJS returns the library', () => {
    overrideModule('qc-lean', library);
    const req = createRequire(import.meta.url);
    expect(req('qc-lean')).toBe(library);
  });

  test('transpile keeps the file name and inline source map for stack traces', () => {
    const code = transpile('export const x: number = 1;\nthrow new Error("boom");', '/virtual/t.ts');
    expect(code).toMatch(/exports\.x = /);
    expect(code).toMatch(/sourceMappingURL=data:application\/json;/);
  });
});
