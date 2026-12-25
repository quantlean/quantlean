/**
 * `quantlean build`: argument checks always; the full dotnet publish + ApiGen only with QC_BUILD_TEST=1 (takes minutes and
 * needs the .NET SDK with the wasm-tools workload).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, test, expect } from 'vitest';
import { findDotnet } from '../../lib/cli/commands/build.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const bin = path.join(repoRoot, 'bin', 'quantlean.mjs');
const qc = (args, env = {}) => {
  const r = spawnSync(process.execPath, [bin, ...args], { cwd: repoRoot, env: { ...process.env, ...env }, encoding: 'utf8', timeout: 30 * 60 * 1000 });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, out: r.stdout + r.stderr };
};

describe('quantlean build', () => {
  test('--help and the source/SDK checks', () => {
    expect(qc(['build', '--help']).stdout).toMatch(/dotnet publish/);
    expect(qc(['build', '--help']).stdout).toMatch(/--interpreter/);
    const r = qc(['build', '--source', os.tmpdir()]);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/has no Lean.Node.csproj/);
    const r2 = qc(['build', '--output', path.join(os.tmpdir(), 'quantlean-never')], { QUANTLEAN_DOTNET: '/nonexistent/dotnet' });
    expect(r2.code).toBe(1);
    expect(r2.stderr).toMatch(/\.NET SDK was not found/);
    expect(findDotnet({ PATH: '', QUANTLEAN_DOTNET: '/nonexistent' })).toBeNull();
  });

  test.skipIf(!process.env.QC_BUILD_TEST)('full build into a custom output folder stores engine-runtime', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-home-'));
    const output = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-runtime-'));
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-api-'));
    try {
      const r = qc(['build', '--output', output, '--skip-api'], { QUANTLEAN_HOME: home, PATH: `/opt/dotnet:${process.env.PATH}` });
      expect(r.code, r.out).toBe(0);
      expect(fs.existsSync(path.join(output, '_framework', 'dotnet.js'))).toBe(true);
      expect(fs.readdirSync(path.join(output, 'docs')).some((n) => n.endsWith('.xml'))).toBe(true);
      expect(JSON.parse(fs.readFileSync(path.join(home, 'config'), 'utf8'))['engine-runtime']).toBe(output);
      const g = spawnSync(process.execPath, [path.join(repoRoot, 'scripts', 'gen-api.mjs'), '--runtime', output, '--out', out], { encoding: 'utf8' });
      expect(g.status, g.stdout + g.stderr).toBe(0);
      expect(fs.existsSync(path.join(out, 'types', 'globals.d.ts'))).toBe(true);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
      fs.rmSync(output, { recursive: true, force: true });
      fs.rmSync(out, { recursive: true, force: true });
    }
  });
});
