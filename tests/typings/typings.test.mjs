// The generated typings (types/globals.d.ts, api-manifest.json) must match the runtime globals and type-check the TS ports.
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { repoRoot } from '../regression/helpers.mjs';
import { bootRuntime } from '../../lib/engine/boot.mjs';
import { installGlobals } from '../../lib/bridge/globals.mjs';
import { resolveRuntimeDir } from '../../lib/engine/runtime-path.mjs';

describe('typings', () => {
  it('api-manifest.json lists exactly the names installGlobals puts on globalThis', async () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, 'api-manifest.json'), 'utf8'));
    const { bridge } = await bootRuntime(resolveRuntimeDir(), { log: () => {} });
    const target = {};
    const { names } = installGlobals(bridge, { target });
    const runtimeNames = new Set([...names, 'QCSymbol']);
    const manifestNames = new Set(manifest.globals.map((g) => g.name));
    const missing = [...manifestNames].filter((n) => !runtimeNames.has(n));
    const extra = [...runtimeNames].filter((n) => !manifestNames.has(n));
    expect({ missing, extra }).toEqual({ missing: [], extra: [] });
    expect(target.Lean.Symbol).toBe(target.QCSymbol);
  }, 120_000);

  it('types/globals.d.ts compiles under strict TypeScript together with the parity ports', () => {
    const tsc = path.join(repoRoot, 'node_modules', 'typescript', 'bin', 'tsc'); // through node: .bin/tsc is a shell script (a .cmd on Windows)
    let output = '';
    try {
      output = execFileSync(process.execPath, [tsc, '-p', path.join(repoRoot, 'tsconfig.json')], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      output = (e.stdout ?? '') + (e.stderr ?? '');
      throw new Error(`tsc failed:\n${output.split('\n').slice(0, 40).join('\n')}`);
    }
    expect(output.trim()).toBe('');
  }, 300_000);
});
