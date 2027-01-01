/**
 * lean/patches/lean-browser.patch is what `quantlean build` lays over the pinned LEAN commit: it must carry the engine's
 * changes and nothing else. Round 112 found six `Tests/failed-data-requests-<stamp>.txt` files in it, the debris of a run of
 * LEAN's own test suite swept up by scripts/export-patches.mjs (which adds every untracked file of the checkout), four of them
 * empty, created on every fresh apply.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test, expect } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const patch = fs.readFileSync(path.join(repoRoot, 'lean', 'patches', 'lean-browser.patch'), 'utf8');

/** the files a unified diff touches, with whether each hunk adds an empty file */
function touchedFiles(text) {
  const files = [];
  for (const block of text.split(/^diff --git /m).slice(1)) {
    const header = block.split('\n')[0];
    const file = /^a\/(\S+) b\//.exec(header)?.[1] ?? header;
    files.push({ file, newFile: /^new file mode/m.test(block), empty: /^new file mode/m.test(block) && !/^@@ /m.test(block) });
  }
  return files;
}

describe('the LEAN patch', () => {
  test('touches source, project and data files of the engine only: no test-run debris, no empty files', () => {
    const files = touchedFiles(patch);
    expect(files.length).toBeGreaterThan(30);
    expect(files.filter((f) => /^Tests\//.test(f.file)).map((f) => f.file)).toEqual([]);
    expect(files.filter((f) => /failed-data-requests/.test(f.file)).map((f) => f.file)).toEqual([]);
    expect(files.filter((f) => f.empty).map((f) => f.file)).toEqual([]);
    expect(files.filter((f) => !/\.(cs|csproj|props|targets|json|xml|txt|md|mjs|js|ts)$/.test(f.file)).map((f) => f.file)).toEqual([]);
  });

  test('the pinned commit is a full SHA', () => {
    expect(fs.readFileSync(path.join(repoRoot, 'lean', 'patches', 'UPSTREAM'), 'utf8').trim()).toMatch(/^[0-9a-f]{40}$/);
  });
});
