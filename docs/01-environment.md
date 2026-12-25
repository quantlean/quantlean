# Environment and build

## Tools

| Tool | Version | Purpose |
|---|---|---|
| Node.js | ≥ 20 (verified on 22.24) | host of the wasm runtime, CLI, tests |
| .NET SDK | 10.0.405 (`global.json` pins the patch) | building `Lean.Node` for `browser-wasm` |
| workload `wasm-tools` | from SDK 10.0.4xx (Emscripten 3.1.56, runtime pack 10.0.16) | `dotnet publish -r browser-wasm` with relinking of the native part |
| LEAN upstream | `QuantConnect/Lean` @ `b07eecfc0dfcb1cf375acface16fa080288327cb` | engine core, `Data/` data, regression corpus |

Installing .NET on a clean Linux machine:

```bash
curl -sSL https://dot.net/v1/dotnet-install.sh | bash -s -- --channel 10.0 --install-dir /opt/dotnet
export PATH=/opt/dotnet:$PATH
dotnet workload install wasm-tools
```

## Repository layout

```
leanjs/                      # npm package quantlean (root)
  lib/engine/                # boot.mjs (wasm startup), worker.mjs (one engine instance per worker_thread),
                             # backtest.mjs (running a job and collecting the result), config.mjs (LEAN configuration keys)
  lean/
    upstream/                # clone of LEAN at the pinned commit (gitignored; see below) with patches applied
    Lean.Node/               # browser-wasm C# project: JS↔C# bridge, Node* handlers, test providers
    patches/                 # patches to upstream (git diff against node-base), applied by a script
  scripts/                   # dev-backtest.mjs, regression.mjs, gen-regression-catalog.mjs
  tests/regression/          # vitest harness for the LEAN regression corpus (see 03-testing.md)
  docs/
```

`lean/upstream/` is not stored in git: it is 500 MB, most of which is `Data/`. It is reproduced as follows:

```bash
mkdir -p lean/upstream && cd lean/upstream
git init && git remote add origin https://github.com/QuantConnect/Lean.git
git fetch --depth 1 origin b07eecfc0dfcb1cf375acface16fa080288327cb && git checkout FETCH_HEAD
git apply ../patches/*.patch
```

## Building the wasm runtime

```bash
node bin/quantlean.mjs build                 # AOT (the default): dotnet publish -p:RunAOTCompilation=true → runtime/, ApiGen
node bin/quantlean.mjs build --interpreter   # pure Mono interpreter: a 2-minute build for development
cd lean/Lean.Node && dotnet publish -c Release [-p:RunAOTCompilation=true]
# → bin/Release/net10.0/browser-wasm/AppBundle/  (dotnet.js, dotnet.native.wasm, *.wasm of the assemblies, icu)
```

The interpreter build with Emscripten relinking takes about 2 minutes (an incremental one, C# only, 10–20 seconds); the AOT build compiles 26 hot assemblies with the Mono LLVM AOT compiler and links a 49 MB `dotnet.native.wasm` (the figures are in [12-distribution.md](12-distribution.md), the decision in ADR-26). `quantlean build` writes `build.json` (`mode`, `builtAt`, `publishSeconds`) next to `_framework`; `backtest --verbose` and `live deploy --verbose` print it as `Debug: engine runtime DIR (aot, built …)`.

Key properties of `Lean.Node.csproj`:

- `RuntimeIdentifier=browser-wasm`, `OutputType=Exe`, `RunAOTCompilation=false` by default (a plain `dotnet publish` is the interpreter; `quantlean build` passes `-p:RunAOTCompilation=true`). With AOT on: `PublishTrimmed=true` (the wasm SDK refuses AOT without it) in `TrimMode=partial` with every framework assembly rooted whole (`LeanRootFrameworkAssemblies`), so nothing is trimmed and the bridge's reflection keeps seeing every member; `WasmStripILAfterAOT=false`; `LeanAotAssembly` lists the hot assemblies, the `LeanInterpretColdAssemblies` target hands the rest to the interpreter through the SDK's `_AOT_InternalForceInterpretAssemblies` hook (ADR-26).
- `WasmBuildNative=true` + `EmccExtraLDFlags=-sNODERAWFS=1` — Emscripten works directly with the Node file system (see 02-architecture-decisions.md).
- `EmccMaximumHeapSize=4294967296`, `WasmEnableSIMD=true`, ICU enabled (`InvariantGlobalization=false`).

## Running the engine under Node

The runtime is looked up in this order: `QUANTLEAN_RUNTIME` → the `engine-runtime` key of the user config → `lean/Lean.Node/bin/Release/net10.0/browser-wasm/AppBundle` (a fresh publish in the checkout) → `<package>/runtime/` (npm package) (see `lib/engine/runtime-path.mjs`).

Quick check of a single C# algorithm on the LEAN repository data:

```bash
node scripts/dev-backtest.mjs BasicTemplateAlgorithm /tmp/bt1
```

Files in LEAN format appear in `/tmp/bt1`: `BasicTemplateAlgorithm.json`, `-summary.json`, `-order-events.json`, `-log.txt`, `config`.

## Package dependencies (runtime)

`@babel/core`, `@babel/preset-env`, `@babel/preset-typescript`, `@babel/preset-react` (transpiling strategies in ClientLoader), `dotenv` (workspace/project `.env`). The command-line parser and everything else have no dependencies. Dev: `typescript`, `vitest`.

## Running the CLI from the repository

```bash
node bin/quantlean.mjs --help
mkdir /tmp/ws && cd /tmp/ws && node /path/to/leanjs/bin/quantlean.mjs init && node /path/to/leanjs/bin/quantlean.mjs create-project T && node /path/to/leanjs/bin/quantlean.mjs backtest T
```

The runtime is looked up as before (`QUANTLEAN_RUNTIME` → `quantlean config set engine-runtime …` → `<package>/runtime` → `lean/Lean.Node/bin/Release/.../AppBundle`).
