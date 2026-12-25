# npm distribution (Phase 10)

Phase goal (PLAN.md §9, Phase 10): `npm pack` → tarball; `npm install -g` provides `quantlean`; `runtime/` is built by `quantlean build` on the package maintainer's machine; the bundle is platform-independent. Criterion: `npm install -g` + `quantlean init/create-project/backtest/live deploy` work on a clean machine without the .NET SDK.

## Package contents

`package.json` → `files`:

| Path | What | Size (unpacked) |
|---|---|---|
| `runtime/` (without `runtime/docs/`) | the published Lean.Node `AppBundle`: `_framework/dotnet.js`, `dotnet.boot.js`, `dotnet.native.wasm`, 214 `*.wasm` assemblies (LEAN + BCL), ICU `*.dat`, `main.mjs` | ~60 MB |
| `api-manifest.json`, `types/` | ApiGen: API manifest and `globals.d.ts` (6.7 MB) | ~15 MB |
| `lib/`, `bin/`, `index.mjs`, `types.d.ts` | engine (wasm loader, workers), bridge, strategy loader, CLI, live, optimizer | <1 MB |
| `sample-data/` | SPY minute/hour/daily 2013-10, map/factor files, market-hours, symbol-properties — copied by `init` into `data/` | 2 MB |
| `README.md`, `LICENSE` | | |

Tarball `quantlean-0.1.0.tgz`: **20.7 MB** compressed, 70 MB unpacked, 310 files. The package does not include `lean/` (the fork and patches), `scripts/`, `tests/`, `docs/`, `runtime/docs/*.xml` (needed only by ApiGen during `quantlean build`).

Runtime dependencies are only `@babel/*` (transpilation of TS strategies) and `dotenv`; the .NET SDK is not required: the wasm runtime is in the package, `dotnet.js` is executed by Node itself (`NODERAWFS`, see the ADR in 02).

## Release build

```bash
node scripts/apply-patches.mjs   # lean/upstream with patches
npm run build:runtime            # quantlean build: dotnet publish → runtime/ (+ runtime/docs/*.xml), ApiGen → api-manifest.json, types/globals.d.ts
npm run sample-data              # (when updating LEAN) data/ → sample-data/
npm test                         # fast suites
npm run test:dist                # pack → install -g into a temporary prefix → init/create-project/backtest/live deploy without dotnet in PATH
npm pack                         # prepack = scripts/check-dist.mjs
```

`scripts/check-dist.mjs` (the `prepack` hook) refuses to build the tarball without the runtime (`runtime/_framework/dotnet.js`, `dotnet.boot.js`, `dotnet.native.wasm`, the `Lean.Node.*.wasm` assembly), without `api-manifest.json`/`types/globals.d.ts`, `sample-data/`, `README.md`, and if `runtime/docs/` is not excluded from `files`. It writes to stderr: `npm pack --json` reads stdout.

`runtime/` is in `.gitignore`: a build artifact, it is not in the repository, it gets into the package from the machine where it was built — in a release that is CI (see below). `.npmignore` duplicates the exclusions of the `files` list (`docs/`, `scripts/`, `tests/`, `examples/`, `lean/`, `.github/`, `runtime/docs/`) so that an accidental widening of `files` does not drag them into the tarball. The package version and `quantlean --version` come from `package.json` (0.1.0 is the first installable distribution).

## CI: `.github/workflows/ci.yml` ([ADR-23](02-architecture-decisions.md))

Triggered by: push to `main`, `v*` tags, pull request, manually. Three jobs:

1. `build` — `actions/setup-node` 22, `actions/setup-dotnet` by `global.json`, `dotnet workload install wasm-tools`, a cache of `lean/upstream` keyed by the hash of `lean/patches/UPSTREAM` and the patches (on a miss — `node scripts/apply-patches.mjs`), `npm ci`, `npm run build:runtime`, `npm run check:dist`, `npm pack --pack-destination dist` → artifacts `runtime` (without `runtime/docs`) and `npm-tarball`.
2. `test` — all tests of the repository on every push, 15 parallel jobs: `cli`, `live`, `bridge` (`tests/bridge tests/typings tests/optimizer`), `dist`, `examples` (with `QC_EXAMPLES_NETWORK=1` — the network blocks for Yahoo Finance and Binance Vision too), the full C# regression corpus (`QC_REGRESSION=all`, 768 algorithms) in 6 shards and the full TS corpus (345 ports) in 4 shards — `QC_SHARD=i/n` in `tests/regression/helpers.mjs` splits the name-sorted selection round-robin, each algorithm lands in exactly one shard. Each job restores the `lean/upstream` cache and downloads the `runtime` artifact instead of rebuilding; the junit report `tests/.runs/junit.xml` is uploaded as an artifact. Job timeout is 320 min (GitHub's limit per job is 360 min on any plan); the full corpus took 43 (C#) and 26 (TS) min on 4 cores on a single machine, a shard is a sixth or a quarter of that.
3. `publish` — only on a `v*` tag, after `build` and `test`: `npm publish --provenance --access public dist/<tarball>` with the `NPM_TOKEN` secret (the `npm` environment). Exactly the tarball built in `build` is published — with the ready wasm; the package user does not need .NET.

A user installing the package from npm gets `runtime/` in the tarball; they do not need `quantlean build`, which remains a maintainer's tool.

## Locating the runtime in the installed package

`lib/engine/runtime-path.mjs`: `QUANTLEAN_RUNTIME` → `engine-runtime` of the user config → `lean/Lean.Node/bin/.../AppBundle` (checkout only: a fresh publish matters more than a stale copy of `runtime/`) → `<package>/runtime`. With a global install `<package>` = `<prefix>/lib/node_modules/quantlean`, `AppBundle` is absent and `runtime/` kicks in without configuration. `quantlean build --output DIR` on a machine with the SDK saves `engine-runtime` for a non-standard location.

## Types in the workspace

`quantlean init` makes `node_modules/quantlean` → a symlink (junction on Windows) to the installed package and a `tsconfig.json` with `"types": ["quantlean/types/globals"]`, so that `tsc`/the editor see the LEAN globals and `quantlean/live`, `quantlean/types/live`. At runtime the link is not needed: the globals are installed by the CLI itself (ClientLoader), `import ... from 'quantlean'` is resolved by the loader alias.

## Distribution test

`tests/dist/pack.test.mjs` (`npm run test:dist`, skipped with `QC_DIST_TEST=0`):

1. `npm pack --json` into a temporary folder: the file list contains `runtime/_framework/dotnet.js`, and does not contain `runtime/docs/`, `lean/`, `scripts/`, `tests/`, `docs/`.
2. `npm install -g --prefix <tmp>` of the tarball (Babel dependencies are installed from the registry) → `<prefix>/bin/quantlean`.
3. The installed CLI is launched with a `PATH` of a single temporary folder containing only links to `node`, `sh` and `env` (GitHub Actions images keep dotnet in `/usr/bin`, so filtering system folders is not enough), and with empty `QUANTLEAN_DOTNET`/`DOTNET_ROOT` — `command -v dotnet` finds nothing there: `--version`, `init` (lean.json, data/ with sample-data), `create-project`, `backtest` (`Total Orders 1`, `Purchased Stock`, `backtests/<ts>/` with summary and log), `tsc --noEmit` of the project against the types of the installed package, `live deploy --brokerage "Paper Trading" --data-provider-live replay -d` (replay fixture) until the first `Filled` in `live/<ts>/log.txt`, `live stop` removes the pid file.
4. The installed package contains `runtime/_framework/dotnet.native.wasm`, `types/globals.d.ts`, `api-manifest.json`, `sample-data/equity`; it does not contain `lean/` and `runtime/docs`.

## Deviations from the plan and limitations

- **AOT is not enabled** (plan: "AOT build as default, interpreter — `--debug local-platform`"). The runtime is the Mono interpreter (`RunAOTCompilation=false`): AOT of all LEAN assemblies lengthens publishing from ~2 minutes to tens of minutes, requires the Emscripten toolchain on the maintainer's machine and increases `dotnet.native.wasm` many times over (>100 MB before compression — npm has no hard limit, but installation and worker start-up for every backtest get noticeably heavier). The interpreter's figures are documented in 01/05 (start-up 250 ms, the regression corpus passes). Switching is `-p:RunAOTCompilation=true` in `quantlean build` (the flag is not exposed in the CLI until there are measurements of the gain on real strategies); `--debug local-platform` is not needed now — the interpreter is the only mode.
- Verified on Linux x64 (this container). macOS/Windows: the bundle is platform-independent (wasm + JS), paths in `lib/` are built with `path.join`, the types symlink on Windows is a junction; but `tests/dist` was not run on those OSes.
- `npm install -g` pulls `@babel/*` from the registry — an offline installation is impossible without a mirror.
- Publishing to the registry (`npm publish`) was not performed: it needs the maintainer's account.
