# Окружение и сборка

## Инструменты

| Инструмент | Версия | Зачем |
|---|---|---|
| Node.js | ≥ 20 (проверено на 22.24) | хост wasm-рантайма, CLI, тесты |
| .NET SDK | 10.0.405 (`global.json` фиксирует patch) | сборка `Lean.Node` в `browser-wasm` |
| workload `wasm-tools` | из SDK 10.0.4xx (Emscripten 3.1.56, runtime pack 10.0.16) | `dotnet publish -r browser-wasm` с перелинковкой нативной части |
| LEAN upstream | `QuantConnect/Lean` @ `b07eecfc0dfcb1cf375acface16fa080288327cb` | ядро движка, данные `Data/`, регрессионный корпус |

Установка .NET на чистой Linux-машине:

```bash
curl -sSL https://dot.net/v1/dotnet-install.sh | bash -s -- --channel 10.0 --install-dir /opt/dotnet
export PATH=/opt/dotnet:$PATH
dotnet workload install wasm-tools
```

## Раскладка репозитория

```
leanjs/                      # npm-пакет quantlean (корень)
  lib/engine/                # boot.mjs (старт wasm), worker.mjs (один экземпляр движка на worker_thread),
                             # backtest.mjs (запуск задания и сбор результата), config.mjs (ключи конфигурации LEAN)
  lean/
    upstream/                # клон LEAN на закреплённом коммите (gitignored; см. ниже) с применёнными патчами
    Lean.Node/               # C#-проект browser-wasm: мост JS↔C#, Node*-обработчики, тестовые провайдеры
    patches/                 # патчи к upstream (git diff относительно node-base), применяются скриптом
  scripts/                   # dev-backtest.mjs, regression.mjs, gen-regression-catalog.mjs
  tests/regression/          # vitest-харнес регрессионного корпуса LEAN (см. 03-testing.md)
  docs/
```

`lean/upstream/` не хранится в git: это 500 МБ, из которых большая часть — `Data/`. Он воспроизводится так:

```bash
mkdir -p lean/upstream && cd lean/upstream
git init && git remote add origin https://github.com/QuantConnect/Lean.git
git fetch --depth 1 origin b07eecfc0dfcb1cf375acface16fa080288327cb && git checkout FETCH_HEAD
git apply ../patches/*.patch
```

## Сборка wasm-рантайма

```bash
cd lean/Lean.Node
dotnet publish -c Release
# → bin/Release/net10.0/browser-wasm/AppBundle/  (dotnet.js, dotnet.native.wasm, *.wasm сборок, icu, ~51 МБ)
```

Полная сборка с перелинковкой Emscripten — около 2 минут; инкрементальная (только C#) — 10–20 секунд.

Ключевые свойства `Lean.Node.csproj`:

- `RuntimeIdentifier=browser-wasm`, `OutputType=Exe`, `PublishTrimmed=false`, `RunAOTCompilation=false` (интерпретатор; обоснование — ADR-16 в 02-architecture-decisions.md).
- `WasmBuildNative=true` + `EmccExtraLDFlags=-sNODERAWFS=1` — Emscripten работает напрямую с файловой системой Node (см. 02-architecture-decisions.md).
- `EmccMaximumHeapSize=4294967296`, `WasmEnableSIMD=true`, ICU включён (`InvariantGlobalization=false`).

## Запуск движка под Node

Рантайм ищется в порядке: `QUANTLEAN_RUNTIME` → ключ `engine-runtime` пользовательского конфига → `lean/Lean.Node/bin/Release/net10.0/browser-wasm/AppBundle` (свежая публикация в checkout) → `<пакет>/runtime/` (npm-пакет) (см. `lib/engine/runtime-path.mjs`).

Быстрая проверка одного C#-алгоритма на данных репозитория LEAN:

```bash
node scripts/dev-backtest.mjs BasicTemplateAlgorithm /tmp/bt1
```

В `/tmp/bt1` появляются файлы в формате LEAN: `BasicTemplateAlgorithm.json`, `-summary.json`, `-order-events.json`, `-log.txt`, `config`.

## Зависимости пакета (runtime)

`@babel/core`, `@babel/preset-env`, `@babel/preset-typescript`, `@babel/preset-react` (транспиляция стратегий в ClientLoader), `dotenv` (`.env` workspace/проекта). Парсер командной строки и всё остальное — без зависимостей. Dev: `typescript`, `vitest`.

## Запуск CLI из репозитория

```bash
node bin/quantlean.mjs --help
mkdir /tmp/ws && cd /tmp/ws && node /path/to/leanjs/bin/quantlean.mjs init && node /path/to/leanjs/bin/quantlean.mjs create-project T && node /path/to/leanjs/bin/quantlean.mjs backtest T
```

Рантайм ищется как и раньше (`QUANTLEAN_RUNTIME` → `quantlean config set engine-runtime …` → `<пакет>/runtime` → `lean/Lean.Node/bin/Release/.../AppBundle`).
