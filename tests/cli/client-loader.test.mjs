/**
 * ClientLoader: the strategy code path of the CLI (Babel → CommonJS function with a custom require) exercised without the wasm
 * runtime, with a fake `Lean` library.
 */
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describe, test, expect, beforeAll } from 'vitest';
import { ClientLoader, pickAlgorithmClass, readTsPaths } from '../../lib/loader/client-loader.mjs';
import { loadDotEnv, applyWorkspaceConfigs, findConfigFile } from '../../lib/loader/project-env.mjs';
import { overrideModule, registerTypeScriptRequire } from '../../lib/loader/override-module.mjs';
import { extensionVariants, resolveModulePath, looksLikePath } from '../../lib/loader/resolve.mjs';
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

  test("'quantlean' / 'AlgorithmImports' resolve to the single library instance", () => {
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

  test('tsconfig.json paths (with comments and trailing commas): a wildcard alias, an exact alias to a file, a first-existing-target list; the same module instances', () => {
    expect(exportsOfMain.probe.paths).toEqual({ sameWidget: true, sameHelper: true, shout: 'Y' });
    const paths = readTsPaths(projectDir);
    expect(paths.baseDir).toBe(projectDir);
    expect(paths.entries.map(([p]) => p)).toEqual(['@helper', '@widgets/*', '#shared/*', '*']); // exact patterns first
    expect(readTsPaths(workspaceDir)).toBeNull(); // no tsconfig there
    const loader = new ClientLoader({ projectDir, workspaceDir, library });
    expect(loader.resolveTsPaths('@widgets/index')).toBe(path.join(projectDir, 'widgets', 'index.tsx'));
    expect(loader.resolveTsPaths('@nothing/x')).toBeNull();
    expect(() => loader.requireFrom(path.join(projectDir, 'main.ts'))('@widgets/absent')).toThrow(/Cannot find module '@widgets\/absent'/);
  });

  test('extensionVariants lists folder/index.*, the name as written and the name without its extension (GET_EXT_VARIANTS_FN order)', () => {
    const v = extensionVariants('/p/x.js');
    const exts = ['.cjs', '.mjs', '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.json'];
    // folder/index.* is built with path.join, so the separator is the platform's (Windows gives \p\x.js\index.cjs)
    expect(v.slice(0, 9)).toEqual(exts.map((e) => path.join('/p/x.js', `index${e}`)));
    expect(v[9]).toBe('/p/x.js');
    expect(v.slice(10, 19)).toEqual(exts.map((e) => `/p/x.js${e}`));
    expect(v[19]).toBe('/p/x');
    expect(v.slice(20)).toEqual(exts.filter((e) => e !== '.js').map((e) => `/p/x${e}`)); // /p/x.js already listed
    expect(extensionVariants('/p/data.v2')).not.toContain('/p/data'); // only a known extension is stripped
    expect(resolveModulePath(path.join(projectDir, 'lib', 'helper.js'))).toBe(path.join(projectDir, 'lib', 'helper.ts'));
    expect(resolveModulePath(path.join(projectDir, 'widgets'))).toBe(path.join(projectDir, 'widgets', 'index.tsx'));
    expect(resolveModulePath(path.join(projectDir, 'nothing'))).toBe(null);
    expect(looksLikePath('./x')).toBe(true); expect(looksLikePath('x.ts')).toBe(true); expect(looksLikePath('Sim Exchange')).toBe(false);
  });

  test('every import spelling reaches the same files: .js → .ts, explicit .ts, no extension, folder barrels, .mjs/.cjs, json, dynamic import()', async () => {
    const loader = new ClientLoader({ projectDir, workspaceDir, library });
    const m = loader.load('resolve-probe.ts');
    const r = m.resolved;
    expect(r.helperJs).toBe('helper'); expect(r.helperTs).toBe('helper'); expect(r.helperBare).toBe('helper');
    expect(r.widgetName).toBe('widgets-barrel'); expect(r.w2).toBe('widgets-barrel'); expect(r.w3).toBe('widgets-barrel');
    expect(r.which).toBe('index'); // both.ts and both/index.ts: the barrel wins, like @backtest-kit/cli
    expect(r.fromMjs).toBe('mjs'); expect(r.mjsBare).toBe('mjs');
    expect(r.fromCjs).toBe('cjs'); expect(r.cjsBare).toBe('cjs');
    expect(r.shout).toBe('OK');
    expect(r.dataBare).toEqual({ answer: 42 }); expect(r.dataJson).toEqual({ answer: 42 });
    expect(r.resolvedPath).toBe(path.join(projectDir, 'lib', 'helper.ts'));
    expect(loader.cache.get(path.join(projectDir, 'lib', 'helper.ts'))).toBeTruthy(); // one module instance for all spellings
    await expect(m.loadDynamic()).resolves.toBe('helper');
  });

  test("Node's own require loads .ts files and resolves .js → .ts once a ClientLoader exists", () => {
    registerTypeScriptRequire();
    const req = createRequire(path.join(projectDir, 'package.json'));
    const dep = req('./plain-dep.ts');
    expect(dep.plain).toBe('plain-ts');
    expect(dep.default('x')).toBe('hi x');
    expect(req('./plain-dep.js').plain).toBe('plain-ts'); // tsc style specifier through the resolve hook
    expect(req('./widgets').widgetName).toBe('widgets-barrel'); // barrel index.tsx
    expect(() => req('./missing-dep.js')).toThrow(/Cannot find module/);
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
    // CommonJS `module.exports = Strategy`: the module object is the class
    expect(pickAlgorithmClass(A, { QCAlgorithm: Q })).toBe(A);
    expect(pickAlgorithmClass(A, { QCAlgorithm: Q, className: 'A' })).toBe(A);
    expect(() => pickAlgorithmClass(A, { QCAlgorithm: Q, className: 'B' })).toThrow(/does not export a class named 'B'/);
  });

  test('missing module error names the importer', () => {
    const loader = new ClientLoader({ projectDir, workspaceDir, library });
    expect(() => loader.requireFrom(path.join(projectDir, 'main.ts'))('./nope')).toThrow(/Cannot find module '.\/nope'.*main\.ts/);
  });

  test('findConfigFile prefers the project over the workspace', () => {
    expect(findConfigFile('alias', { projectDir, workspaceDir })).toBe(path.join(workspaceDir, 'config', 'alias.config.ts'));
    expect(findConfigFile('missing', { projectDir, workspaceDir })).toBe(null);
  });

  test('overrideModule: require("quantlean") from plain CommonJS returns the library', () => {
    overrideModule('quantlean', library);
    const req = createRequire(import.meta.url);
    expect(req('quantlean')).toBe(library);
  });

  test('transpile keeps the file name and inline source map for stack traces', () => {
    const code = transpile('export const x: number = 1;\nthrow new Error("boom");', '/virtual/t.ts');
    expect(code).toMatch(/exports\.x = /);
    expect(code).toMatch(/sourceMappingURL=data:application\/json;/);
  });
});
