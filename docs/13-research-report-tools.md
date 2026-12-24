# research, report, object-store, library (остаток фазы 5)

Четыре команды lean-cli, отложенные при закрытии фазы 5 (см. 07-cli.md), сделаны после фаз 7–10, когда появились нужные им части: QuantBook в wasm-сборке, формат результатов движка, `storage/` как `object-store-root`, `ClientLoader` с `require` из проекта.

## `quantlean research PROJECT` — Node REPL с QuantBook

lean-cli поднимает Jupyter Lab в Docker; здесь ноутбук — терминал. Команда (`lib/cli/commands/research.mjs`):

1. Собирает конфиг движка как для бэктеста (`backtestEngineConfig`), добавляя типы системных обработчиков Node (`messaging-handler`, `job-queue-handler`, `api-handler`, `lean-manager-type` → `QuantConnect.Node.Providers.*`): бэктест-рантайм создаёт их в коде, а `QuantBook` строит через `LeanEngineSystemHandlers.FromConfiguration`, и без этих ключей он искал `QuantConnect.Messaging.Messaging`, которого в сборке нет.
2. Поднимает wasm-рантайм **в основном потоке** CLI (`bootRuntime`), `Init(config)`, `installGlobals(bridge)` — все типы LEAN глобальны, как в стратегии, `ClientLoader` с `.env`/`config/*.config` проекта.
3. `qb = new QuantBook()` — C#-объект через мост; `--script` исполняет `research.ts` проекта (или `--file FILE`), экспорт по умолчанию-функция вызывается с `qb` и ожидается; иначе — `node:repl` с `useGlobal: true`, свой `eval`: строка транспилируется Babel'ом как `__repl__.ts` проекта (TypeScript, `import` → `require` из проекта), `vm.runInThisContext` (лексические объявления сохраняются между строками), незавершённый ввод → `repl.Recoverable`, `await` в строке → обёртка в async IIFE (объявления из такой строки не сохраняются — ограничение). `writer` печатает `toString()` прокси LEAN (Symbol → тикер). Команда `.qb` создаёт новый QuantBook.
4. По завершении — явный `process.exit` (0, при ошибке скрипта или REPL — 1 с сообщением в stderr): рантайм .NET держит таймеры, иначе процесс не завершается. Несуществующий `--file` отклоняется до старта рантайма.

QuantBook в wasm: исходники `Research/*.cs` (QuantBook, FutureHistory, OptionHistory) компилируются в `Lean.Node` (сам проект `QuantConnect.Research` тянет Plotly.NET/F# — не нужно). Патч `QuantBook.cs` под `IsBrowser()`: статический конструктор не инициализирует Python (`_isPythonNotebook = false`), конструктор не импортирует pandas и не вызывает `SetPandasConverter()` (статический конструктор `PandasConverter` делает `Py.Import("pandas")`). Python-перегрузки (`PyObject`) остаются в типе, но из JS не разрешаются — мост выбирает перегрузки с обычными типами (`History(Symbol, DateTime, DateTime, Resolution?)` → `IEnumerable<TradeBar>`, итерируется `for…of`/spread).

Часы QuantBook — «сейчас» (`SetStartDate(UtcNow)` как в LEAN): `qb.history(symbol, 10, Resolution.Daily)` отсчитывает 10 баров назад от сегодня и на sample-данных 2013 года даёт 0 баров; шаблон `research.ts` и документация просят историю по датам. `--port`, `--no-open`, `-d`, `--data-provider-historical`, `--image`, `--update` принимаются и игнорируются с предупреждением.

Время выполнения: `research --script` на sample-данных — около 4 с (старт wasm + QuantBook ≈ 2,5 с).

## `quantlean report` — отчёт на JS

PLAN.md: «HTML строится на JS из результата LEAN (`QuantConnect.Report` завязан на Python-графики и не портируется)». Реализация (`lib/report/`):

- `assets/template.html`, `assets/report.css` — **копии** шаблона и стилей LEAN Report Creator (Apache-2.0, `assets/NOTICE.md`): та же разметка, те же `{{$...}}`-плейсхолдеры, страницы «кризисов» и «параметров» (блоки `<!--crisis … crisis-->`, `<!--parameters … parameters-->`). В `<img src="{{$PLOT-…}}">` вместо PNG matplotlib подставляются `data:image/svg+xml;base64,…`.
- `charts.mjs` — SVG без зависимостей: линейный график с осью дат и полосами (просадки), столбцы, гистограмма, тепловая карта месячных доходностей, круговая диаграмма.
- `report.mjs` — извлечение данных из результата движка и формулы элементов `Report/ReportElements/*`:

| Элемент отчёта | Источник в `<id>.json` / формула |
|---|---|
| Runtime Days | дни между первой и последней точкой `charts["Strategy Equity"].series.Equity` (свечи → close) |
| CAGR | `(last/first)^(1/years) − 1` по кривой капитала (`CompoundingAnnualPerformance`) |
| Turnover, Drawdown, Drawdown Recovery, Sharpe, Sortino, PSR, Information Ratio | `totalPerformance.portfolioStatistics` (fallback — `statistics`) |
| Trades per Day | число ордеров / дни между первым и последним ордером (`TradesPerDayReportElement`) |
| Capacity | `statistics["Estimated Strategy Capacity"]` → 2 значащих цифры, K/M/B (`ToFinancialFigures`) |
| Markets | типы инструментов ордеров (`securityType`) |
| Cumulative Returns | капитал и `charts.Benchmark` нормированные к старту (дневной ресемпл, последняя точка дня) |
| Daily / Monthly / Annual Returns | процентные изменения дневного ряда; месяц = последний день месяца к последнему дню предыдущего; год — аналогично |
| Returns per Trade | `closedTrades`: `±(exit − entry)/entry` по направлению (`ReturnsPerTradeReportElement`), гистограмма |
| Drawdown | underwater-кривая `equity/cummax − 1`, пять худших периодов подсвечены |
| Rolling Beta | cov/var дневных доходностей к бенчмарку, окна 132 и 252 дня (`Rolling.Beta`) |
| Rolling Sharpe | mean/std·√tradingDaysPerYear по окнам 6·22 и 12·22 дней (`Rolling.Sharpe`) |
| Leverage | **отклонение**: сумма серий `charts["Portfolio Margin"]` (использованная маржа, %) — LEAN считает плечо через `PortfolioLooper` (мини-движок с историей цен), сюда не переносится |
| Exposure | серии `charts.Exposure` (Long/Short Ratio по типам инструментов) — у LEAN тоже `PortfolioLooper` |
| Asset Allocation | **отклонение**: доли оборота `charts["Assets Sales Volume"]` (fallback — суммы `orders[].value`) вместо среднего по времени размера позиций |
| Crisis events | список `Report/Crisis.cs`; страницы для событий, пересекающих период бэктеста (иначе страница скрыта) |
| Parameters | `algorithmConfiguration.parameters`, по два в строке |
| Live-колонки | при `--live-results`: те же KPI для live-результата, кривая live продолжает кумулятивную доходность бэктеста |

CLI (`lib/cli/commands/report.mjs`): флаги lean-cli (`--backtest-results`, `--live-results`, `--report-destination` (по умолчанию `./report.html`), `--strategy-name/-version/-description`, `--css`, `--html`, `--overwrite`, `--pdf`; `-d`, `--image`, `--update` принимаются и игнорируются). Без `--backtest-results` — последний бэктест среди проектов workspace, файл `<id>.json` с `charts`. Имя и описание по умолчанию — из папки проекта (`config.json`), как в lean-cli. `--pdf` — печать HTML через Playwright (`playwright` ищется из cwd, затем пакета), иначе понятная ошибка.

## `quantlean object-store get|set|list|ls|delete|properties`

Локальный store lean-cli — это `storage/` workspace; его команды lean-cli лишь открывают папку в проводнике. Здесь команды работают с файлами напрямую в раскладке `LocalObjectStore` (ключ = относительный путь, `NormalizePath`: ведущие точки/разделители срезаются, `\` → `/`, компонент `..` запрещён, как `HasParentComponent`). `set KEY PATH|-`, `get KEY [--destination-folder DIR]` (по умолчанию — в stdout), `list [PREFIX]`/`ls`, `delete` (пустые папки удаляются), `properties` (размер, дата, путь, превью). Движок использует ту же папку (`object-store-root` = `<workspace>/storage` в `engine-config.mjs`), поэтому `this.objectStore.read('key')` в стратегии видит то, что положил CLI, а `save` из стратегии виден `get` после бэктеста (LocalObjectStore сбрасывает на диск при Dispose).

## `quantlean library add|remove PROJECT NAME [--version] [--no-local]`

lean-cli добавляет NuGet/PyPI-пакеты; здесь библиотека — npm-пакет: `package.json` проекта (создаётся при первом `add`: `private`, `type: module`), `dependencies[NAME] = ^latest` (версия через `npm view NAME version`) или `--version`, затем `npm install` в папке проекта (кроме `--no-local`). Локальная библиотека (папка с `package.json`/`index.ts`/`main.ts`, например `Library/Utils`) добавляется как `file:` зависимость; у папки без `package.json` он создаётся. `ClientLoader` резолвит `require` от `package.json` проекта, поэтому `import ms from 'ms'` в стратегии работает после `add`. `remove` убирает зависимость и переустанавливает (чистит `node_modules/NAME`).

## Тесты — `tests/cli/tools.test.mjs`

- object-store: set/get/list/properties/delete/`--destination-folder`, нормализация ключей (`/sub\dir/x` → `sub/dir/x`, `../x` — ошибка), стратегия читает ключ из CLI и пишет свой, `get` видит записанное.
- library: `add ms --version 2.1.3` → `package.json`, `node_modules`, стратегия с `import ms from 'ms'` печатает `172800000`; локальная папка → `file:../Library/Utils`; `remove`; ошибки.
- report: бэктест SMA-стратегии с параметрами → отчёт последнего бэктеста (имя проекта, описание из `config.json`, все плейсхолдеры заполнены, ≥12 SVG, KPI, страница параметров, страница кризисов скрыта), защита `--overwrite`, `--strategy-name`; `--pdf` через Playwright (пропускается, если Playwright недоступен).
- research: `--script` (бары SPY по датам), REPL через stdin (TS-объявления, `history` по датам, ошибка импорта не роняет REPL), `--file` несуществующий, предупреждение `--port`.

## Ограничения

- REPL без Jupyter: нет графиков и DataFrame; `History` отдаёт объекты LEAN (итерируемые), pandas-перегрузки недоступны.
- `report`: плечо и экспозиция — из серий результата, не из `PortfolioLooper`; распределение активов — по обороту; `--live-results` поддерживается в объёме KPI + кривой капитала.
- `library`: только npm/локальные папки; NuGet/PyPI lean-cli не имеют смысла для TS-проектов.
