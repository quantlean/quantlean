/**
 * The examples are executable documentation: every ```bash block of examples/<name>/README.md is run, in order, in a scratch
 * copy of the example (`npm install` there links the quantlean checkout), with the exit code checked. Blocks that need the
 * network are marked `<!-- test: network -->` (run with QC_EXAMPLES_NETWORK=1), interactive or long running ones
 * `<!-- test: skip -->`; `<!-- test: expect /regex/ -->` asserts on the output of the next block.
 * A second test checks that every command and every option of the CLI appears in at least one README, so the examples
 * stay a complete reference of the command line (docs are written from them).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, test, expect } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const examplesDir = path.join(repoRoot, 'examples');
const bin = path.join(repoRoot, 'bin', 'quantlean.mjs');
const names = fs.readdirSync(examplesDir).filter((n) => fs.existsSync(path.join(examplesDir, n, 'README.md')) && fs.existsSync(path.join(examplesDir, n, 'package.json'))).sort();
const only = process.env.QC_EXAMPLES ? new Set(process.env.QC_EXAMPLES.split(',')) : null;
const network = process.env.QC_EXAMPLES_NETWORK === '1';

/** ```bash blocks with the `<!-- test: ... -->` directives right above them */
export function readmeBlocks(markdown) {
  const blocks = [];
  const lines = markdown.split('\n');
  let pending = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^<!--\s*test:\s*(.*?)\s*-->$/.exec(lines[i].trim());
    if (m) { pending.push(m[1]); continue; }
    if (/^```bash\s*$/.test(lines[i])) {
      const start = i + 1;
      let end = start;
      while (end < lines.length && !/^```\s*$/.test(lines[end])) end++;
      const code = lines.slice(start, end).join('\n');
      const directives = pending;
      pending = [];
      const expects = directives.filter((d) => d.startsWith('expect ')).map((d) => { const r = /^expect\s+\/(.*)\/([a-z]*)$/.exec(d); return new RegExp(r[1], r[2]); });
      blocks.push({ code, line: start + 1, skip: directives.includes('skip'), network: directives.includes('network'), expects });
      i = end;
      continue;
    }
    if (lines[i].trim() !== '') pending = [];
  }
  return blocks;
}

function run(cmd, args, opts) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  return { code: r.status, out: (r.stdout ?? '') + (r.stderr ?? ''), stdout: r.stdout ?? '' };
}

describe('examples: the README instructions run', () => {
  for (const name of names) {
    if (only && !only.has(name)) continue;
    test(name, () => {
      const scratch = fs.mkdtempSync(path.join(os.tmpdir(), `quantlean-example-${name}-`));
      const dir = path.join(scratch, name);
      const generated = new Set(['node_modules', 'backtests', 'live', 'optimizations', 'storage', 'lean.json', 'data', 'package-lock.json']);
      fs.cpSync(path.join(examplesDir, name), dir, { recursive: true, filter: (src) => !generated.has(path.relative(path.join(examplesDir, name), src).split(path.sep)[0]) });
      // `"quantlean": "file:../.."` points at the checkout from examples/<name>; in the scratch copy it must be absolute
      const pkgFile = path.join(dir, 'package.json');
      const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
      expect(pkg.dependencies?.quantlean, `${name}/package.json must depend on quantlean (file:../..)`).toBe('file:../..');
      pkg.dependencies.quantlean = `file:${repoRoot}`;
      fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2));
      const env = {
        ...process.env,
        QUANTLEAN_HOME: path.join(scratch, 'home'),
        PATH: `${path.join(dir, 'node_modules', '.bin')}${path.delimiter}${process.env.PATH}`,
        npm_config_update_notifier: 'false',
        QC_EXAMPLE_SCRATCH: scratch,
      };
      const blocks = readmeBlocks(fs.readFileSync(path.join(examplesDir, name, 'README.md'), 'utf8'));
      expect(blocks.length, `${name}/README.md has no \`\`\`bash blocks`).toBeGreaterThan(0);
      let ran = 0;
      for (const block of blocks) {
        if (block.skip) continue;
        if (block.network && !network) continue;
        // `npm install` of the README is replaced by an install against the checkout
        const code = block.code.replace(/^npm install\s*$/m, 'npm install --no-fund --no-audit --loglevel error');
        const r = run('bash', ['-e', '-c', code], { cwd: dir, env, timeout: 15 * 60 * 1000 });
        expect(r.code, `${name}/README.md block at line ${block.line} failed:\n${code}\n--- output ---\n${r.out.slice(-6000)}`).toBe(0);
        for (const re of block.expects) expect(r.out, `${name}/README.md block at line ${block.line}: output does not match ${re}\n${r.out.slice(-4000)}`).toMatch(re);
        ran++;
      }
      expect(ran, `${name}: nothing ran`).toBeGreaterThan(0);
      // stop any deployment the README left running
      const live = path.join(dir, 'live');
      if (fs.existsSync(live)) for (const d of fs.readdirSync(live)) { const pid = path.join(live, d, 'pid'); if (fs.existsSync(pid)) { try { process.kill(Number(fs.readFileSync(pid, 'utf8')), 'SIGKILL'); } catch {} } }
    }, 20 * 60 * 1000);
  }
});

/** Every command path of the CLI with its option flags, from the --help output */
function cliSurface() {
  const commands = [];
  const visit = (pathParts) => {
    const r = run(process.execPath, [bin, ...pathParts, '--help'], { cwd: repoRoot, env: { ...process.env, QUANTLEAN_HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-home-')) } });
    expect(r.code, r.out).toBe(0);
    const help = r.stdout;
    const options = [...help.matchAll(/^\s+((?:-\w, )?--[a-z][\w-]*)/gm)].map((m) => m[1].split(', ').pop()).filter((f) => f !== '--help');
    const subcommands = /^Commands:\n((?:\s+\S.*\n?)+)/m.exec(help)?.[1]?.split('\n').map((l) => l.trim().split(/\s+/)[0]).filter(Boolean) ?? [];
    commands.push({ path: pathParts.join(' '), options });
    for (const sub of subcommands) visit([...pathParts, sub]);
  };
  visit([]);
  return commands;
}

describe('examples: complete reference of the command line', () => {
  const readmes = Object.fromEntries(names.map((n) => [n, fs.readFileSync(path.join(examplesDir, n, 'README.md'), 'utf8')]));
  const indexReadme = path.join(examplesDir, 'README.md');
  const all = [...Object.values(readmes), fs.existsSync(indexReadme) ? fs.readFileSync(indexReadme, 'utf8') : ''].join('\n');
  const indexFile = path.join(examplesDir, 'README.md');
  const index = fs.existsSync(indexFile) ? fs.readFileSync(indexFile, 'utf8') : '';

  test('every command and every option appears in a README', () => {
    const missing = [];
    for (const c of cliSurface()) {
      if (c.path && !all.includes(`quantlean ${c.path}`)) missing.push(`command: quantlean ${c.path}`);
      for (const o of c.options) if (!all.includes(o)) missing.push(`${c.path || 'quantlean'} ${o}`);
    }
    expect(missing, `not shown by any example README:\n${missing.join('\n')}`).toEqual([]);
  });

  test('the index lists every example and every example names its prefix category', () => {
    for (const n of names) {
      expect(index, `examples/README.md does not link ${n}`).toContain(`${n}/`);
      expect(n, 'examples are named <kind>-<topic>').toMatch(/^(backtest|paper|live)-[a-z0-9-]+$/);
    }
  });
});
