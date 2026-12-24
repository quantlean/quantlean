# backtest-multi-file-typescript

A strategy split over several files, showing everything the module loader resolves:

| Import | Resolves to |
|---|---|
| `./signals` | `signals/index.ts` (barrel) |
| `./util/format.ts`, `./types.js` | explicit `.ts`, or `.js` pointing at a `.ts` file |
| `./ui/Dashboard.tsx` | TSX (JSX with a custom factory) |
| `./settings.json` | JSON |
| `shared/meta` | the `shared/` folder of the workspace (next to `lean.json`) |
| `./legacy/tagger.cjs`, `./legacy/banner.mjs` | CommonJS and ESM modules |

`.env` of the workspace and of the project are loaded before the strategy; `config/setup.config.ts`, `config/loader.config.ts`
and `config/alias.config.ts` (in the project or the workspace) run before it: side effects, an awaited async hook and a
module alias table.

Note: this example is its own workspace (`lean.json` is created in this folder by `quantlean init`), so `shared/` and
`config/` sit next to the strategy.

## Run

```bash
npm install
npx quantlean init --language typescript
```

<!-- test: expect /\[multi-file\] v1.2.0 env=demo secret=loaded/ -->
<!-- test: expect /<section>equity \$[\d,.]+, orders \d+<\/section>/ -->
```bash
npx quantlean backtest .
```

Type checking with the TypeScript compiler uses the same resolution (`tsconfig.json`: `allowImportingTsExtensions`, `allowJs`
for the .cjs/.mjs files, `types: ["quantlean/types/globals", "node"]`):

```bash
npx tsc --noEmit -p tsconfig.json
```

## CLI reference used

- `quantlean backtest PROJECT`
