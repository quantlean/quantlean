# CLI `quantlean` и загрузчик стратегий (фаза 5)

Команды повторяют [lean-cli](https://github.com/QuantConnect/lean-cli) по именам, аргументам и форме `--help` (click), но вместо Docker-контейнера с LEAN запускают wasm-движок из пакета. Стратегии — TypeScript без импортов LEAN: API приходит из `globalThis`, как в Python после `from AlgorithmImports import *`.

## Состав

```
bin/quantlean.mjs             точка входа (#!/usr/bin/env node)
lib/cli/main.mjs            таблица команд → парсер и --help
lib/cli/args.mjs            декларативный парсер в стиле click (Usage/Options/Commands, ошибки использования, exit 2)
lib/cli/workspace.mjs       поиск lean.json, разбор JSON с комментариями, проект (main.ts + config.json), имена папок результатов, ~/.quantlean/config
lib/cli/engine-config.mjs   lean.json + environments → конфигурация движка (поверх lib/engine/config.mjs)
lib/cli/commands/*.mjs      init, create-project/delete-project, backtest, logs, config
lib/cli/templates/          lean.json, main.ts, research.ts, tsconfig.json, .vscode/launch.json
lib/loader/transpile.mjs    Babel: TS/TSX/ESM/CJS → CommonJS-функция, inline source maps
lib/loader/resolve.mjs      варианты имени файла (index.*, как написано, без расширения) — единое разрешение путей загрузчика и CLI
lib/loader/client-loader.mjs ClientLoader: eval с собственным require, алиасы, кэш модулей, выбор класса стратегии
lib/loader/project-env.mjs  .env (workspace → project), config/{setup,loader,alias}.config.*
lib/loader/override-module.mjs require('quantlean') из обычного CommonJS → экземпляр библиотеки CLI; хук Node для require .ts/.tsx
lib/engine/job.mjs          общий исполнитель задания движка для worker_threads (worker.mjs) и child_process (process-host.mjs)
sample-data/                минимальные данные для `init` (SPY minute/hour/daily 2013-10, market-hours.json, symbol-properties); сборка — scripts/build-sample-data.mjs
```

## Примеры

`examples/` — по проекту на каждую группу возможностей (`backtest-*`, `paper-*`, `live-*`), README на английском с командами; индекс и таблица «команда/флаг → пример» — [examples/README.md](../examples/README.md). README примеров исполняются тестом `tests/examples` ([03-testing.md](03-testing.md)), поэтому каждый новый флаг CLI должен появиться в каком-нибудь примере.

## Сценарий приёмки (PLAN §9, фаза 5)

```bash
quantlean init                      # lean.json + data/ (sample-data) + storage/ + node_modules/quantlean → типы для tsc
quantlean create-project "My Project"
quantlean backtest "My Project"     # результаты в "My Project/backtests/<yyyy-MM-dd_HH-mm-ss>/" в формате LEAN
```

Проверяется end-to-end в `tests/cli/cli.test.mjs` во временной пустой папке: файлы результата (`<Class>.json`, `<Class>-order-events.json`, `<Class>-summary.json`, `log.txt`, `config`), статистика стартового проекта равна `BasicTemplateAlgorithm` (End Equity 101691.92, 1 ордер), `tsc -p tsconfig.json` стартового проекта = 0 ошибок, `--debug inspector` поднимает инспектор на 9229.

## Команды

| Команда | Что делает | Отличия от lean-cli |
|---|---|---|
| `init [-l typescript]` | `lean.json` (шаблон — формат `Launcher/config.json`, с комментариями), `data/` из `sample-data`, `storage/`, ссылка `node_modules/quantlean` → установленный пакет (для `"types": ["quantlean/types/globals"]` в tsconfig) | нет логина в QuantConnect, нет выбора Python |
| `create-project NAME` (алиас `project-create`) | `main.ts` (класс `<Name>` extends QCAlgorithm, без импортов), `config.json` `{"algorithm-language":"TypeScript","parameters":{},"description":"","local-id":N}`, `research.ts`, `tsconfig.json`, `.vscode/launch.json` (attach к 9229) | язык только TypeScript; `research.ts` вместо `research.ipynb` |
| `delete-project PROJECT` | удаляет папку проекта (только с `config.json`) | без облачной части |
| `backtest PROJECT [--output DIR] [-d/--detach] [--debug inspector] [--parameter NAME VALUE]… [--backtest-name TEXT] [--data-provider-historical Local] [--lean-config FILE] [--verbose]` | строит конфиг движка, грузит `main.ts` через ClientLoader, печатает Debug-сообщения алгоритма и `STATISTICS::` как LEAN, пишет `log.txt`; код выхода 1 при runtime error; `--verbose` — строки `Backtest step` (прогресс движка, из C#) и `bridge sweep` (шаги, gc, освобождённые handle'ы, из JS) раз в секунду ([09-live.md](09-live.md)) | `--debug inspector` вместо `pycharm/ptvsd/vsdbg/rider`; `--detach` — отдельный процесс Node с файлом `pid`, а не контейнер |
| `logs [--backtest\|--live\|--optimization] [--project P] [-f]` | `log.txt` последнего прогона (по всему workspace или проекту), `-f` — пока жив процесс из `pid` | |
| `config get/set/unset/list` | `~/.quantlean/config` (переопределяется `QUANTLEAN_HOME`): `default-language`, `engine-runtime`, `file-permissions`, `default-output-folder` | ключи свои, формат lean-cli |

Команды `object-store *`, `library add/remove`, `report`, `research` (REPL + `--script`) сделаны после фаз 7–10 — см. [13-research-report-tools.md](13-research-report-tools.md) и пойдут вместе с фазами 7–9.

## Конфигурация движка

`lean.json` читается как JSON с комментариями. Ключи верхнего уровня и выбранного `environments.<env>` сливаются в плоский словарь (блок `environments` самого LEAN не передаётся: C#-Config наложил бы Docker-набор обработчиков). Ключи, принадлежащие Node-движку (`*-handler`, `algorithm-*`, `data-folder`, `results-destination-folder`, `object-store-root`, `cache-location`, `parameters`), из `lean.json` игнорируются — их задаёт CLI. Параметры: `config.json` проекта (`parameters`) + `--parameter NAME VALUE` (строковая карта в JSON, как читает LEAN). `object-store-root` = `<workspace>/storage`, кэш скачиваний — `<workspace>/storage/cache`.

Результат записывается в `PROJECT/backtests/<yyyy-MM-dd_HH-mm-ss>/` (формат имени lean-cli; при коллизии суффикс `-N`); `--output` задаёт папку явно; `default-output-folder` из `quantlean config` переносит результаты в `<folder>/<project>/backtests/...`.

## ClientLoader

Порт загрузчика `@backtest-kit/cli` на домен LEAN:

1. Файл читается с диска и транспилируется Babel (`preset-env` под текущий Node, `modules: commonjs`; `preset-typescript`; `preset-react` для `.tsx/.jsx`; `import.meta` переписывается через `__filename`). Inline source maps + `process.setSourceMapsEnabled(true)` в движке → стек-трейсы и точки останова по исходным строкам.
2. Код исполняется `vm.compileFunction(code, ['exports','require','module','__filename','__dirname'])` — обычная CommonJS-обёртка, модули кэшируются по абсолютному пути, циклы получают частично заполненный `exports` (как в Node).
3. Порядок `require`: таблица алиасов (`config/alias.config`) → `'quantlean' | 'lean' | 'AlgorithmImports'` (пространство `Lean` моста, тот же экземпляр что и глобалы) → `./`, `../`, абсолютные пути → имя верхнеуровневой папки проекта или workspace (`shared`, `shared/util/strings`; исключены `backtests live optimizations modules config node_modules data storage`) → встроенные модули и `node_modules` через `createRequire(<project>/package.json)`.
   - **Имя файла** (`lib/loader/resolve.mjs`, список-кандидат `GET_EXT_VARIANTS_FN` из `@backtest-kit/cli`): для спецификатора `p` по порядку пробуются `p/index.<ext>` (barrel-папка), `p`, `p.<ext>`, затем `p` без известного расширения и с каждым расширением; расширения в порядке `.cjs .mjs .ts .tsx .mts .cts .js .jsx .json`. Поэтому `./x`, `./x.ts`, `./x.js` (соглашение tsc/ESM) и `./folder` ведут к одному `x.ts`/`folder/index.ts`, один экземпляр модуля в кэше; при одновременном наличии `x.ts` и `x/index.ts` побеждает barrel (как в backtest-kit). Отбрасывается только известное расширение (`data.v2` не трогается). Та же функция разрешает `config/*.config.*`, `modules/<name>.brokerage.*`, `modules/<name>.data.*` и путь к файлу стратегии в `quantlean backtest <file>` (`main.js` → `main.ts`).
   - **Node-хук** (`registerTypeScriptRequire`, ставится конструктором ClientLoader): `Module._extensions` для `.ts .tsx .mts .cts .jsx` (Babel через `transpile`), а `Module._resolveFilename` после `MODULE_NOT_FOUND` для относительного/абсолютного запроса пробует те же варианты. Так обычный `require` из `node_modules` или `createRequire` тоже грузит TypeScript и понимает `./x.js` → `x.ts`.
   - `import()` внутри стратегии preset-env превращает в отложенный `require` с тем же разрешением; `require.resolve` возвращает найденный файл.
4. Окружение проекта: `.env` workspace, затем `.env` проекта с override (dotenv); `config/setup.config.*` (побочные эффекты), `config/loader.config.*` (default export — async-функция, ожидается до стратегии), `config/alias.config.*` (default export — карта или async-фабрика карты); каждый ищется в проекте, потом в workspace.
5. `overrideModule('quantlean', Lean)` подменяет `require('quantlean')` и для обычных CommonJS-зависимостей из `node_modules` (`Module._cache` + хук `Module._resolveFilename`): экземпляр рантайма один.
6. Класс стратегии (`pickAlgorithmClass`): `default` export → единственный экспорт, наследующий `QCAlgorithm` → экспорт с именем `algorithm-type-name` из `config.json`; если класс объявлен, но не экспортирован — ошибка называет его и просит `export`.

Движок (`lib/engine/job.mjs`) вызывает `bindJsAlgorithm` → `installGlobals` → ClientLoader → `interop.CreateAlgorithm(instance)`; тем же путём идут TS-порты регрессионного харнеса (`tests/regression/typescript.test.mjs`), так что загрузчик покрыт и паритетными тестами.

## Отладка (`--debug inspector`)

Инспектор рабочего потока (`worker_threads` + `execArgv: ['--inspect-brk']`) снаружи процесса недоступен — Node не публикует порт для воркера. Поэтому в режиме отладки движок запускается не в воркере, а в дочернем процессе (`child_process.fork(lib/engine/process-host.mjs, …, { execArgv: ['--inspect-brk=9229'] })`), протокол сообщений тот же (`lib/engine/job.mjs`). Процесс ждёт подключения отладчика до первой строки, VS Code (`.vscode/launch.json`, attach 9229) ставит точки останова в `main.ts` по source map. CLI снимает дочерний процесс по SIGINT/SIGTERM и при выходе, чтобы зависший на `--inspect-brk` хост не удерживал порт.

## Типы в проекте без `npm install`

`tsconfig.json` проекта: `"types": ["quantlean/types/globals"]`. Разрешается через `exports` пакета (`"./types/globals": {"types": "./types/globals.d.ts"}`); чтобы это работало при глобальной установке CLI, `init`/`create-project` создают ссылку `<workspace>/node_modules/quantlean` на установленный пакет (symlink; на Windows — junction). При локальном `npm install quantlean` ссылка не нужна и не создаётся.

## Тесты (`npm run test:cli`)

- `tests/cli/args.test.mjs` — парсер: позиционные, `nargs: 2` + `multiple`, `--opt=value`, env-умолчания, ошибки использования, точный текст `--help` и `Usage/Try … --help/Error:` при ошибке.
- `tests/cli/client-loader.test.mjs` — fixtures `tests/cli/fixtures/workspace`: `.env` с переопределением, три `config/*.config.ts`, алиасы папок workspace, относительные импорты, JSON, цикл модулей, `node_modules`, `import.meta`, enum/parameter properties/TSX, выбор класса стратегии и сообщения об ошибках — всё без wasm (библиотека-заглушка). Разрешение имён: точный список `extensionVariants`, `resolve-probe.ts` со всеми написаниями импорта (`.js`→`.ts`, явный `.ts`, без расширения, barrel `widgets/index.tsx`, `both.ts` против `both/index.ts`, `.mjs/.cjs`, json, `import()`), Node-`require` `.ts`-файла и `./x.js`-спецификатора.
- `tests/cli/cli.test.mjs` — реальный движок во временном workspace: сценарий приёмки, `--backtest-name`/`--parameter`/`--output`/путь к файлу, runtime error → exit 1, синтаксическая ошибка TS с именем файла и строкой, `logs`, `config`, `delete-project`, `--help`, `--debug inspector`.

## Группа `live` (фаза 7)

`quantlean live deploy PROJECT --brokerage "Paper Trading" --data-provider-live <module> [--testnet] [--verbose] [-d]` и команды к запущенному деплою `stop | liquidate | submit-order | cancel-order | update-order | add-security | command --data JSON` — `lib/cli/commands/live.mjs`. Деплой пишет `PROJECT/live/<ts>/{config,log.txt,pid}`; команды находят последний каталог с живым `pid`, кладут `command-<uuid>.json` (формат файлов команд LEAN) и ждут `result-<uuid>.json`. Конфигурация — `liveEngineConfig` (`lib/cli/engine-config.mjs`), таблица брокеров `LIVE_BROKERAGES` (пока только `Paper Trading`). `--testnet` — песочница JS-брокера ([10-brokerage.md](10-brokerage.md)), `--verbose` — строки `live step #N` раз в секунду. Подробности — [09-live.md](09-live.md).

`--brokerage` принимает и JavaScript-брокера (фаза 8): `brokerageName` или модуль `modules/<name>.brokerage.ts`; его `static options` становятся флагами команды (`lib/cli/brokerage-modules.mjs`, `extendLiveDeployOptions` в `main.mjs` до разбора argv), значения — флаг → env → `lean.json` → default → prompt. См. [10-brokerage.md](10-brokerage.md).

## Фаза 9: optimize, data generate/download/import, build

| Команда | Что делает | Отличия от lean-cli |
|---|---|---|
| `optimize PROJECT [--optimizer-config FILE \| --strategy … --target … --target-direction … --parameter NAME MIN MAX STEP…] [--constraint …] [--estimate] [--max-concurrent-backtests N] [--output DIR] [-d]` | порт `QuantConnect.Optimizer` на JS (`lib/optimizer`), бэктесты в worker-потоках; `optimizations/<ts>/{optimizer-config.json, log.txt, <backtestId>/…}` | без Docker/`--image`; мастер — текстовые вопросы; `--estimate` по последнему бэктесту проекта |
| `data generate --start … [--end] (--symbol-count N \| --tickers A,B) [--security-type] [--resolution] [--data-density] [--include-coarse] [--market] [--random-seed] [--*-percentage] [--option-price-engine] [--volatility-model-resolution] [--chain-symbol-count]` | `RandomDataGenerator` LEAN в wasm, пишет в `data/` рабочей области | те же флаги; валидация до запуска движка |
| `data download --data-provider-historical MODULE --ticker A,B --resolution R [--security-type] [--market] [--data-type Trade,Quote,OpenInterest] --start … [--end] [--overwrite] [-y]` | `getHistory` JS-провайдера → `LeanDataWriter` → zip LEAN в `data/` | источник — JS-модуль, не QuantConnect Data Library (`--dataset` игнорируется) |
| `init`, `create-project`, `delete-project`, `library add\|remove`, `logs`, `report`, `object-store *`, `config *` с `--verbose` | `Debug: …` на каждый шаг (`lib/cli/verbose.mjs`): какой `lean.json` взят, какие файлы прочитаны/записаны и сколько байт, как разрешён проект/ключ, какой запуск выбран и почему, команда npm и её код выхода, откуда взяты имя/описание отчёта, сколько HTML/PDF записано | lean-cli печатает тем же флагом `logger.debug`; без флага вывод прежний; у движковых команд свой `--verbose` (лог движка и строки шага) |
| `data import --file PATH\|DIR --resolution R [--ticker] [--security-type] [--market] [--data-type] [--format csv\|json\|jsonl\|parquet\|xlsx] [--sheet] [--columns] [--map ROLE=COL] [--timezone data\|exchange\|IANA] [--time-format] [--bar-time start\|end] [--price-scale] [--delimiter] [--batch-rows N] [--overwrite] [--verbose]` | CSV/TSV, JSON, JSONL, Parquet, Excel (.xlsx), `.gz` текстовых → поток пачек строк → записи баров/тиков → `LeanDataWriter` → zip LEAN в `data/` | дополнение (в lean-cli нет); колонки по именам, время с учётом часового пояса данных, память ограничена `--batch-rows`, прогресс под `--verbose` |
| `build [--output DIR] [--source DIR] [--configuration Release\|Debug] [--skip-publish] [--skip-api]` | `dotnet publish` `lean/Lean.Node` + копия AppBundle и XML-доков + ApiGen; `config set engine-runtime` для нестандартного `--output` | своя команда (в lean-cli нет) |

Подробности — [11-optimize-data-build.md](11-optimize-data-build.md).

## Остаток фазы 5: research, report, object-store, library

| Команда | Что делает | Отличия от lean-cli |
|---|---|---|
| `research PROJECT [--script [--file FILE]]` | wasm-движок в процессе CLI, глобалы LEAN, `qb = new QuantBook()`; Node REPL с TypeScript построчно или запуск `research.ts` | вместо Jupyter Lab в Docker; `--port`, `--no-open`, `-d`, `--data-provider-historical`, `--image`, `--update` игнорируются с предупреждением; `history` — по датам (часы QuantBook = сейчас) |
| `report [--backtest-results FILE] [--live-results FILE] [--report-destination FILE] [--strategy-name/-version/-description] [--css] [--html] [--overwrite] [--pdf]` | HTML из результата бэктеста: шаблон и CSS LEAN Report Creator, SVG-графики на JS; PDF через Playwright | без Docker; плечо/экспозиция/распределение активов — из серий результата (см. 13) |
| `object-store get\|set\|list\|ls\|delete\|properties` | файлы `storage/` workspace в раскладке `LocalObjectStore` | у lean-cli локальные команды только открывают папку |
| `library add PROJECT NAME [--version] [--no-local]` / `remove` | npm-пакет или локальная папка в `package.json` проекта + `npm install` | вместо NuGet/PyPI |

Подробности — [13-research-report-tools.md](13-research-report-tools.md).
