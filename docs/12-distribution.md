# Дистрибутив npm (фаза 10)

Цель фазы (PLAN.md §9, фаза 10): `npm pack` → тарбол; `npm install -g` даёт `quantlean`; `runtime/` собирается `quantlean build` на машине сопровождающего пакета; бандл платформонезависим. Критерий: `npm install -g` + `quantlean init/create-project/backtest/live deploy` работают на чистой машине без .NET SDK.

## Состав пакета

`package.json` → `files`:

| Путь | Что | Размер (распакованный) |
|---|---|---|
| `runtime/` (без `runtime/docs/`) | опубликованный `AppBundle` Lean.Node: `_framework/dotnet.js`, `dotnet.boot.js`, `dotnet.native.wasm`, 214 сборок `*.wasm` (LEAN + BCL), ICU `*.dat`, `main.mjs` | ~60 МБ |
| `api-manifest.json`, `types/` | ApiGen: манифест API и `globals.d.ts` (6,7 МБ) | ~15 МБ |
| `lib/`, `bin/`, `index.mjs`, `types.d.ts` | движок (загрузчик wasm, воркеры), мост, загрузчик стратегий, CLI, live, оптимизатор | <1 МБ |
| `sample-data/` | SPY minute/hour/daily 2013-10, map/factor-файлы, market-hours, symbol-properties — копируется `init` в `data/` | 2 МБ |
| `README.md`, `LICENSE` | | |

Тарбол `quantlean-0.1.0.tgz`: **20,7 МБ** сжатый, 70 МБ распакованный, 310 файлов. В пакет не входят `lean/` (форк и патчи), `scripts/`, `tests/`, `docs/`, `runtime/docs/*.xml` (нужны только ApiGen при `quantlean build`).

Зависимости времени выполнения — только `@babel/*` (транспиляция TS стратегий) и `dotenv`; .NET SDK не требуется: wasm-рантайм в пакете, `dotnet.js` исполняется самим Node (`NODERAWFS`, см. ADR в 02).

## Сборка релиза

```bash
node scripts/apply-patches.mjs   # lean/upstream с патчами
npm run build:runtime            # quantlean build: dotnet publish → runtime/ (+ runtime/docs/*.xml), ApiGen → api-manifest.json, types/globals.d.ts
npm run sample-data              # (при обновлении LEAN) data/ → sample-data/
npm test                         # быстрые наборы
npm run test:dist                # pack → install -g в временный prefix → init/create-project/backtest/live deploy без dotnet в PATH
npm pack                         # prepack = scripts/check-dist.mjs
```

`scripts/check-dist.mjs` (хук `prepack`) не даёт собрать тарбол без рантайма (`runtime/_framework/dotnet.js`, `dotnet.boot.js`, `dotnet.native.wasm`, сборка `Lean.Node.*.wasm`), без `api-manifest.json`/`types/globals.d.ts`, `sample-data/`, `README.md`, и если `runtime/docs/` не исключён из `files`. Пишет в stderr: `npm pack --json` читает stdout.

`runtime/` в `.gitignore`: артефакт сборки, в репозитории его нет, в пакет попадает с машины, где собран, — в релизе это CI (см. ниже). `.npmignore` дублирует запреты списка `files` (`docs/`, `scripts/`, `tests/`, `examples/`, `lean/`, `.github/`, `runtime/docs/`), чтобы случайное расширение `files` не утащило их в тарбол. Версия пакета и `quantlean --version` — из `package.json` (0.1.0 — первый устанавливаемый дистрибутив).

## CI: `.github/workflows/ci.yml` ([ADR-23](02-architecture-decisions.md))

Запуск: push в `main`, теги `v*`, pull request, вручную. Три job:

1. `build` — `actions/setup-node` 22, `actions/setup-dotnet` по `global.json`, `dotnet workload install wasm-tools`, кэш `lean/upstream` по хэшу `lean/patches/UPSTREAM` и патчей (при промахе — `node scripts/apply-patches.mjs`), `npm ci`, `npm run build:runtime`, `npm run check:dist`, `npm pack --pack-destination dist` → артефакты `runtime` (без `runtime/docs`) и `npm-tarball`.
2. `test` — все тесты репозитория на каждый push, 15 параллельных job: `cli`, `live`, `bridge` (`tests/bridge tests/typings tests/optimizer`), `dist`, `examples` (с `QC_EXAMPLES_NETWORK=1` — сетевые блоки Yahoo Finance и Binance Vision тоже), полный C#-корпус регрессии (`QC_REGRESSION=all`, 768 алгоритмов) в 6 шардах и полный TS-корпус (345 портов) в 4 шардах — `QC_SHARD=i/n` в `tests/regression/helpers.mjs` делит отсортированную по имени выборку по кругу, каждый алгоритм попадает ровно в один шард. Каждая job восстанавливает кэш `lean/upstream` и скачивает артефакт `runtime` вместо повторной сборки; junit-отчёт `tests/.runs/junit.xml` выкладывается артефактом. Таймаут job — 240 мин (лимит GitHub на одну job — 360 мин на любом тарифе); полный корпус занимал 43 (C#) и 26 (TS) мин на 4 ядрах одной машиной, шард — его шестая или четвёртая часть.
3. `publish` — только по тегу `v*`, после `build` и `test`: `npm publish --provenance --access public dist/<tarball>` с секретом `NPM_TOKEN` (окружение `npm`). Публикуется ровно тот тарбол, что собран в `build`, — с готовым wasm; у пользователя пакета .NET не нужен.

Пользователь, ставящий пакет из npm, получает `runtime/` в тарболе; `quantlean build` ему не нужен и остаётся инструментом сопровождающего.

## Поиск рантайма в установленном пакете

`lib/engine/runtime-path.mjs`: `QUANTLEAN_RUNTIME` → `engine-runtime` пользовательского конфига → `lean/Lean.Node/bin/.../AppBundle` (только checkout: свежая публикация важнее устаревшей копии `runtime/`) → `<пакет>/runtime`. При глобальной установке `<пакет>` = `<prefix>/lib/node_modules/quantlean`, `AppBundle` отсутствует и срабатывает `runtime/` без настройки. `quantlean build --output DIR` на машине с SDK сохраняет `engine-runtime` для нестандартного места.

## Типы в workspace

`quantlean init` делает `node_modules/quantlean` → symlink (junction на Windows) на установленный пакет и `tsconfig.json` с `"types": ["quantlean/types/globals"]`, так что `tsc`/редактор видят глобалы LEAN и `quantlean/live`, `quantlean/types/live`. В рантайме ссылка не нужна: глобалы ставит сам CLI (ClientLoader), `import ... from 'quantlean'` разрешается алиасом загрузчика.

## Тест дистрибутива

`tests/dist/pack.test.mjs` (`npm run test:dist`, пропуск при `QC_DIST_TEST=0`):

1. `npm pack --json` в временную папку: в списке файлов есть `runtime/_framework/dotnet.js`, нет `runtime/docs/`, `lean/`, `scripts/`, `tests/`, `docs/`.
2. `npm install -g --prefix <tmp>` тарбола (зависимости Babel ставятся из реестра) → `<prefix>/bin/quantlean`.
3. Установленный CLI запускается с `PATH` из одной временной папки, где лежат только ссылки на `node`, `sh` и `env` (образы GitHub Actions держат dotnet в `/usr/bin`, поэтому фильтровать системные папки недостаточно), и с пустыми `QUANTLEAN_DOTNET`/`DOTNET_ROOT` — `command -v dotnet` там не находит ничего: `--version`, `init` (lean.json, data/ с sample-data), `create-project`, `backtest` (`Total Orders 1`, `Purchased Stock`, `backtests/<ts>/` с summary и log), `tsc --noEmit` проекта против типов установленного пакета, `live deploy --brokerage "Paper Trading" --data-provider-live replay -d` (replay-фикстура) до первого `Filled` в `live/<ts>/log.txt`, `live stop` снимает pid-файл.
4. В установленном пакете есть `runtime/_framework/dotnet.native.wasm`, `types/globals.d.ts`, `api-manifest.json`, `sample-data/equity`; нет `lean/` и `runtime/docs`.

## Отклонения от плана и ограничения

- **AOT не включён** (план: «AOT-сборка как default, интерпретатор — `--debug local-platform`»). Рантайм — Mono-интерпретатор (`RunAOTCompilation=false`): AOT всех сборок LEAN удлиняет публикацию с ~2 минут до десятков минут, требует Emscripten-тулчейна на машине сопровождающего и многократно увеличивает `dotnet.native.wasm` (>100 МБ до сжатия — у npm нет жёсткого лимита, но установка и старт воркера на каждый бэктест заметно тяжелеют). Показатели интерпретатора задокументированы в 01/05 (старт 250 мс, корпус регрессии проходит). Переключение — `-p:RunAOTCompilation=true` в `quantlean build` (флаг не выведен в CLI, пока нет измерений выигрыша на реальных стратегиях); `--debug local-platform` сейчас не нужен — интерпретатор и есть единственный режим.
- Проверено на Linux x64 (этот контейнер). macOS/Windows: бандл платформонезависим (wasm + JS), пути в `lib/` собираются через `path.join`, symlink типов на Windows — junction; но прогон `tests/dist` на этих ОС не делался.
- `npm install -g` тянет `@babel/*` из реестра — офлайн-установка невозможна без зеркала.
- Публикация в реестр (`npm publish`) не выполнялась: нужен аккаунт сопровождающего.
