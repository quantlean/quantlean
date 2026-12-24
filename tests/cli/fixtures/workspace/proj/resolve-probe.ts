// every spelling TypeScript, CommonJS and ESM code uses for the same files
import helperJs from './lib/helper.js';        // tsc/ESM convention: .js in the source, .ts on disk
import helperTs from './lib/helper.ts';        // explicit .ts (allowImportingTsExtensions style)
import helperBare from './lib/helper';         // no extension
import { widgetName } from './widgets';        // folder barrel (index.tsx)
import { widgetName as w2 } from './widgets/index';
import { widgetName as w3 } from './widgets/index.js';
import { which } from './both';                // both.ts and both/index.ts
import { fromMjs } from './esm-only.mjs';
import { fromMjs as mjsBare } from './esm-only';
import { fromCjs } from './legacy.cjs';
import { fromCjs as cjsBare } from './legacy';
import { shout } from 'shared/util/strings.js'; // folder alias of the workspace with a .js suffix
import dataBare from './data';                 // data.json without the extension
import dataJson from './data.json';

export const resolved = {
  helperJs: helperJs(), helperTs: helperTs(), helperBare: helperBare(),
  widgetName, w2, w3, which, fromMjs, mjsBare, fromCjs, cjsBare, shout: shout('ok'), dataBare, dataJson,
  resolvedPath: require.resolve('./lib/helper.js'),
};

// dynamic import() is transpiled to a deferred require with the same resolution
export const loadDynamic = () => import('./lib/helper.js').then((m) => m.default());
