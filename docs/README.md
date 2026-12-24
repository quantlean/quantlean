# Документация quantlean (LEAN → Node.js)

Исходный план — [`../PLAN.md`](../PLAN.md). Здесь — то, как план реализуется на практике: окружение, принятые решения и отклонения от плана, методика разработки через тесты и журнал шагов.

| Документ | Содержание |
|---|---|
| [01-environment.md](01-environment.md) | Инструменты, сборка `Lean.Node` (wasm), запуск движка под Node |
| [02-architecture-decisions.md](02-architecture-decisions.md) | Архитектурные решения и отклонения от PLAN.md с обоснованием |
| [03-testing.md](03-testing.md) | Разработка через тесты: регрессионный корпус LEAN, харнес на vitest, как запускать и читать результаты |
| [04-lean-patches.md](04-lean-patches.md) | Все правки форка LEAN (ветка `node`), по файлам, с причиной каждой |
| [05-worklog.md](05-worklog.md) | Хронологический журнал шагов: что сделано, что проверено, что сломалось и как починено |
| [06-bridge.md](06-bridge.md) | Мост JS ↔ C#: протокол, прокси-классы, разрешение перегрузок, обёртка алгоритма, время жизни объектов, имена в TS |
| [07-cli.md](07-cli.md) | CLI `quantlean` (init, create-project, backtest, logs, config), ClientLoader (Babel, require-прокси, .env, config/*.config), отладка через inspector |
| [08-parity-corpus.md](08-parity-corpus.md) | Корпус паритета Python → TS: объём, конвейер «py2ts → tsc → прогон», что делает транслятор, дыры моста, найденные корпусом |
| [09-live.md](09-live.md) | Live-контур фазы 7: шаговый цикл без потоков (RunAsync + гейт), JS-провайдеры данных, PaperBrokerage, команды, паритет replay ↔ бэктест, CLI `live` |
| [10-brokerage.md](10-brokerage.md) | Брокер на JS (фаза 8): `LeanBrokerage`, транспорт-воркер, SyncBridge (SAB + Atomics), асинхронные ордера, события, сверка, kill switch, динамические флаги CLI, симулятор биржи |
| [11-optimize-data-build.md](11-optimize-data-build.md) | Фаза 9: порт `QuantConnect.Optimizer` на JS (Grid/Euler, пул воркеров, формат lean-cli), `data generate` (RandomDataGenerator в wasm), `data download` (`getHistory` провайдера → LeanDataWriter), `data import` (CSV/JSON/JSONL/Parquet/Excel, `.gz` → LeanDataWriter потоком), `build` (dotnet publish + ApiGen → runtime/) |
| [12-distribution.md](12-distribution.md) | Фаза 10: состав npm-пакета (runtime в тарболе, 20,7 МБ), prepack-проверка, сборка релиза, тест `pack → install -g → init/backtest/live deploy` без .NET SDK, отклонение по AOT |
| [13-research-report-tools.md](13-research-report-tools.md) | Остаток фазы 5: `research` (Node REPL с QuantBook в wasm), `report` (шаблон LEAN + SVG на JS), `object-store` (файлы `storage/`), `library` (npm-пакеты проекта) |

Состояние фаз плана ведётся в [05-worklog.md](05-worklog.md), раздел «Статус фаз».
