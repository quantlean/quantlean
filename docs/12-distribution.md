# npm distribution (Phase 10)

Phase goal (PLAN.md §9, Phase 10): `npm pack` → tarball; `npm install -g` provides `quantlean`; `runtime/` is built by `quantlean build` on the package maintainer's machine; the bundle is platform-independent. Criterion: `npm install -g` + `quantlean init/create-project/backtest/live deploy` work on a clean machine without the .NET SDK.

## Package contents

`package.json` → `files`:

| Path | What | Size (unpacked) |
|---|---|---|
| `runtime/` (without `runtime/docs/`) | the published Lean.Node `AppBundle`: `_framework/dotnet.js`, `dotnet.boot.js`, `dotnet.native.wasm`, 214 `*.wasm` assemblies (LEAN + BCL), ICU `*.dat`, `main.mjs` | ~60 MB |
| `api-manifest.json`, `types/` | ApiGen: API manifest and `globals.d.ts` (6.7 MB) | ~15 MB |
| `lib/`, `bin/`, `index.mjs`, `types.d.ts` | engine (wasm loader, workers), bridge, strategy loader, CLI, live, optimizer | <1 MB |
| `sample-data/` | SPY minute/hour/daily 2013-10, map/factor files, market-hours, symbol-properties, US interest rates — copied by `init` into `data/` | 2 MB |
| `README.md`, `LICENSE` | | |

Tarball `quantlean-1.1.0.tgz`: **34.1 MB** compressed, 119.0 MB unpacked, 327 files (with the AOT runtime, [ADR-26](02-architecture-decisions.md); the interpreter runtime gave 20.7 / 70 MB). The package does not include `lean/` (the fork and patches), `scripts/`, `tests/`, `docs/`, `runtime/docs/*.xml` (needed only by ApiGen during `quantlean build`).

Runtime dependencies are only `@babel/*` (transpilation of TS strategies) and `dotenv`; the .NET SDK is not required: the wasm runtime is in the package, `dotnet.js` is executed by Node itself (`NODERAWFS`, see the ADR in 02).

## Release build

```bash
node scripts/apply-patches.mjs   # lean/upstream with patches
npm run build:runtime            # quantlean build: dotnet publish (AOT, ADR-26) → runtime/ (+ runtime/docs/*.xml, build.json), ApiGen → api-manifest.json, types/globals.d.ts
npm run sample-data              # (when updating LEAN) data/ → sample-data/
npm test                         # fast suites
npm run test:dist                # pack → install -g into a temporary prefix → init/create-project/backtest/live deploy without dotnet in PATH
npm pack                         # prepack = scripts/check-dist.mjs
```

`scripts/check-dist.mjs` (the `prepack` hook) refuses to build the tarball without the runtime (`runtime/_framework/dotnet.js`, `dotnet.boot.js`, `dotnet.native.wasm`, the `Lean.Node.*.wasm` assembly), without `api-manifest.json`/`types/globals.d.ts`, `sample-data/`, `README.md`, and if `runtime/docs/` is not excluded from `files`. It writes to stderr: `npm pack --json` reads stdout.

`runtime/` is in `.gitignore`: a build artifact, it is not in the repository, it gets into the package from the machine where it was built — in a release that is CI (see below). `.npmignore` duplicates the exclusions of the `files` list (`docs/`, `scripts/`, `tests/`, `examples/`, `lean/`, `.github/`, `runtime/docs/`) so that an accidental widening of `files` does not drag them into the tarball. The package version and `quantlean --version` come from `package.json` (0.1.0 is the first installable distribution).

## CI: `.github/workflows/ci.yml` ([ADR-23](02-architecture-decisions.md))

Triggered by: push to `main`, `v*` tags, pull request, manually (`workflow_dispatch`, with `os_only` to run just the Windows/macOS job after the build, or `probe` to run only the Windows file system probe, `scripts/windows-fs-probe.mjs`: one traced engine run on `windows-latest`, see 07-cli.md "Windows paths"). Six jobs, of which the two on macOS/Windows runners are commented out (below):

1. `build` — `actions/setup-node` 22, `actions/setup-dotnet` by `global.json`, `dotnet workload install wasm-tools`, a cache of `lean/upstream` keyed by the hash of `lean/patches/UPSTREAM` and the patches (on a miss — `node scripts/apply-patches.mjs`), `npm ci`, `npm run build:runtime`, `npm run check:dist`, `npm pack --pack-destination dist` → artifacts `runtime` (without `runtime/docs`) and `npm-tarball`.
2. `test` — all tests of the repository on every push, 15 parallel jobs: `cli`, `live`, `bridge` (`tests/bridge tests/typings tests/optimizer`), `dist`, `examples` (with `QC_EXAMPLES_NETWORK=1` — the network blocks for Yahoo Finance and Binance Vision too), the full C# regression corpus (`QC_REGRESSION=all`, 768 algorithms) in 6 shards and the full TS corpus (345 ports) in 4 shards — `QC_SHARD=i/n` in `tests/regression/helpers.mjs` splits the name-sorted selection round-robin, each algorithm lands in exactly one shard. Each job restores the `lean/upstream` cache and downloads the `runtime` artifact instead of rebuilding; the junit report `tests/.runs/junit.xml` is uploaded as an artifact. Job timeout is 320 min (GitHub's limit per job is 360 min on any plan); the full corpus took 43 (C#) and 26 (TS) min on 4 cores on a single machine, a shard is a sixth or a quarter of that.
3. `test-os` — **commented out in the workflow** (December 2026): the macOS and Windows runners of this plan are often not provisioned, GitHub starts the job, runs no step and cancels it after 15 minutes, which failed otherwise green runs. The job is kept in `ci.yml` as a comment block together with the Windows `probe` job, to re-enable by uncommenting (and adding it back to `publish.needs`). What it ran: the package on the other operating systems users install it on: `windows-latest` and `macos-latest` × `cli`, `bridge`, `live`, `dist`, `examples` and a `regression-smoke` of eight algorithms in both corpora (`QC_REGRESSION=BasicTemplate…`). Every step runs in bash (Git Bash on Windows) so the commands are the same as on Linux; `git config --global core.autocrlf false` precedes the checkout and `scripts/apply-patches.mjs` sets it on the LEAN clone, because the patches and LEAN's CSV data files are LF. The `lean/upstream` cache is keyed by `runner.os` as well.
4. `nunit` — LEAN's own NUnit suites inside the wasm runtime (`lean/Lean.Node.Tests`, published in interpreter mode on the runner: `scripts/run-nunit.mjs --publish`, then `npx vitest run tests/nunit`, which drives `scripts/nunit-suite.mjs`: one fixture per process with a watchdog, the outcomes compared with `tests/nunit/expectations.json`; see 03-testing.md "LEAN's NUnit suites in wasm"). Does not need the `build` job (its own publish is the interpreter build of a different project). `results.json` and the per-fixture NUnit3 XML files are uploaded as the `nunit-results` artifact.
5. `publish` — only on a `v*` tag, after `build`, `test` and `nunit` (`test-os` while it is enabled): `npm publish --provenance --access public dist/<tarball>` with the `NPM_TOKEN` secret (the `npm` environment). Exactly the tarball built in `build` is published — with the ready wasm; the package user does not need .NET.

A user installing the package from npm gets `runtime/` in the tarball; they do not need `quantlean build`, which remains a maintainer's tool.

## The runtime and the JavaScript must match

The package ships the runtime built from the same checkout; a runtime kept from an older build (`quantlean config set engine-runtime DIR`) does not work with newer JavaScript when an export changed its signature: round 97 gave `Init` a second argument (the translated configuration), so the JavaScript of 1.1.0 needs a runtime of build 54 or later, and the first backtest of the distribution test exercises that call. `quantlean build` writes `runtime/build.json` (mode, configuration, time) next to the runtime.

## Locating the runtime in the installed package

`lib/engine/runtime-path.mjs`: `QUANTLEAN_RUNTIME` → `engine-runtime` of the user config → `lean/Lean.Node/bin/.../AppBundle` (checkout only: a fresh publish matters more than a stale copy of `runtime/`) → `<package>/runtime`. With a global install `<package>` = `<prefix>/lib/node_modules/quantlean`, `AppBundle` is absent and `runtime/` kicks in without configuration. `quantlean build --output DIR` on a machine with the SDK saves `engine-runtime` for a non-standard location.

## Types in the workspace

`quantlean init` makes `node_modules/quantlean` → a symlink (junction on Windows) to the installed package, the bin entries `node_modules/.bin/quantlean` (`.cmd`/`.ps1` on Windows) that `npm install` would create — npx treats the linked package as installed and runs the workspace's `.bin` executable, so without them `npx quantlean create-project` in an initialised workspace failed with `sh: quantlean: command not found` — and a `tsconfig.json` with `"types": ["quantlean/types/globals"]`, so that `tsc`/the editor see the LEAN globals and `quantlean/live`, `quantlean/types/live`. At runtime the link is not needed: the globals are installed by the CLI itself (ClientLoader), `import ... from 'quantlean'` is resolved by the loader alias.

## Distribution test

`tests/dist/pack.test.mjs` (`npm run test:dist`, skipped with `QC_DIST_TEST=0`):

1. `npm pack --json` into a temporary folder: the file list contains `runtime/_framework/dotnet.js`, and does not contain `runtime/docs/`, `lean/`, `scripts/`, `tests/`, `docs/`.
2. `npm install -g --prefix <tmp>` of the tarball (Babel dependencies are installed from the registry) → `<prefix>/bin/quantlean` (`<prefix>/quantlean.cmd` on Windows, where the test's clean `PATH` is node's folder and `System32`).
3. The installed CLI is launched with a `PATH` of a single temporary folder containing only links to `node`, `sh` and `env` (GitHub Actions images keep dotnet in `/usr/bin`, so filtering system folders is not enough), and with empty `QUANTLEAN_DOTNET`/`DOTNET_ROOT` — `command -v dotnet` finds nothing there: `--version`, `init` (lean.json, data/ with sample-data), `create-project`, `backtest` (`Total Orders 1`, `Purchased Stock`, `backtests/<ts>/` with summary and log), `tsc --noEmit` of the project against the types of the installed package, `live deploy --brokerage "Paper Trading" --data-provider-live replay -d` (replay fixture) until the first `Filled` in `live/<ts>/log.txt`, `live stop` removes the pid file.
4a. No install at all: `npx --yes --package <tarball> -- quantlean init` in an empty folder runs the package from the npm cache; init links `node_modules/quantlean` and the bin entries, so the following `npx quantlean create-project` and `npx quantlean backtest` are served from the workspace (the `sh: quantlean: command not found` report).
4. The installed package contains `runtime/_framework/dotnet.native.wasm`, `types/globals.d.ts`, `api-manifest.json`, `sample-data/equity`; it does not contain `lean/` and `runtime/docs`.

## Deviations from the plan and limitations

- **AOT is on for the hot assemblies, not for everything** ([ADR-26](02-architecture-decisions.md)). The plan wanted "AOT by default, the interpreter under `--debug local-platform`"; the shipped runtime AOT-compiles 26 assemblies (LEAN core, bridge, CoreLib, collections, zip, JSON) and interprets the other 188: AOT of all of them produced 294 MB of object code and the link-time `wasm-opt` ran out of memory. Measured gain on backtests 1.5–4× (ADR-26), `dotnet.native.wasm` 49 MB, tarball 32.4 MB (20.7 MB with the interpreter), a clean build 7.3 minutes on 4 cores (2 minutes for the interpreter). `quantlean build --interpreter` is the development build (2 minutes, 3 MB wasm; it keeps the framework's exception messages like the AOT build, `UseSystemResourceKeys` being off for every build since round 115, where the wasm SDK's default gave `Arg_InvalidCastException` for `Specified cast is not valid.`); `--debug local-platform` does not exist — the mode is chosen at build time, not per run, and `build.json` in the runtime folder says which one is installed (`backtest --verbose` prints it).
- **C# `dynamic` under AOT** ([ADR-26](02-architecture-decisions.md)). A C# algorithm compiled into the bundle (the parity corpus, or a custom build) that applies an operator, method or conversion to a `dynamic` value runs through a runtime-compiled call site; the AOT runtime can create its delegate only if some AOT image holds an entry wrapper for the call site's exact signature. Reference-type-only shapes always have one, `Bridge/AotWrapperSeeds.cs` seeds the common shapes with a `decimal`/`int`/`long`/`bool`/`double`/`float`/`DateTime`/`TimeSpan` operand, and a call site with more than 8 parameters (a dynamic call with 7+ arguments) never has one. An unseeded shape aborts the run with `Program terminated with exit(1)` and `[MONO] Assertion at interp.c:3420` in the engine log. Cast the dynamic operand to a static type, add the shape to the seeds, or use the interpreter build. TypeScript strategies are not affected.
- Verified on Linux x64 (this container). macOS/Windows: the bundle is platform-independent (wasm + JS), paths in `lib/` are built with `path.join`, the types symlink on Windows is a junction; but `tests/dist` was not run on those OSes.
- `npm install -g` pulls `@babel/*` from the registry — an offline installation is impossible without a mirror.
- Publishing to the registry (`npm publish`) was not performed: it needs the maintainer's account.

The workflow's concurrency group is the ref with `cancel-in-progress: true`: dispatching a run while one is in progress on the same branch cancels the earlier one, so wait for a run to finish before dispatching the next.
