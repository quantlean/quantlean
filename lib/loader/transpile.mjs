/**
 * Babel transpilation of a strategy file (TypeScript, TSX, ESM, CommonJS, plain JS) into a CommonJS function body.
 * One path for every format, like @backtest-kit/cli: preset-env (current Node, modules → commonjs) + preset-typescript
 * (+ preset-react for .tsx/.jsx). Inline source maps keep stack traces and the inspector on the original lines.
 */
import path from 'node:path';
import { transformSync } from '@babel/core';
import presetEnv from '@babel/preset-env';
import presetTypescript from '@babel/preset-typescript';
import presetReact from '@babel/preset-react';

export const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.mjs', '.cjs', '.js', '.jsx'];

/** `import.meta` has no meaning in a CommonJS function: rewrite it to an object built from __filename */
function importMetaPlugin({ template }) {
  const build = template.expression(`({ url: require('node:url').pathToFileURL(__filename).href, filename: __filename, dirname: __dirname })`);
  return {
    name: 'quantlean-import-meta',
    visitor: {
      MetaProperty(p) {
        if (p.node.meta.name === 'import' && p.node.property.name === 'meta') p.replaceWith(build());
      },
    },
  };
}

/**
 * @param {string} source
 * @param {string} filename absolute path (decides TS/TSX handling and names the file in stack traces)
 * @returns {string} CommonJS code
 */
export function transpile(source, filename) {
  const ext = path.extname(filename).toLowerCase();
  const isTS = ext === '.ts' || ext === '.tsx' || ext === '.mts' || ext === '.cts';
  const isJSX = ext === '.tsx' || ext === '.jsx';
  const presets = [[presetEnv, { targets: { node: 'current' }, modules: 'commonjs' }]];
  if (isTS) presets.push([presetTypescript, { onlyRemoveTypeImports: false }]);
  if (isJSX) presets.push([presetReact, { runtime: 'classic' }]);
  const result = transformSync(source, {
    filename,
    presets,
    plugins: [importMetaPlugin],
    sourceType: 'unambiguous',
    sourceMaps: 'inline',
    babelrc: false,
    configFile: false,
    compact: false,
    comments: true,
  });
  return result.code;
}
