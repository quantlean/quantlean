# quantlean documentation (LEAN → Node.js)

The original plan is [`../PLAN.md`](../PLAN.md). This is how the plan is implemented in practice: the environment, the decisions made and deviations from the plan, the test-driven development methodology and the step log.

| Document | Contents |
|---|---|
| [01-environment.md](01-environment.md) | Tools, building `Lean.Node` (wasm), running the engine under Node |
| [02-architecture-decisions.md](02-architecture-decisions.md) | Architectural decisions and deviations from PLAN.md with rationale |
| [03-testing.md](03-testing.md) | Test-driven development: the LEAN regression corpus, the vitest harness, how to run it and read the results |
| [04-lean-patches.md](04-lean-patches.md) | All changes to the LEAN fork (branch `node`), by file, with the reason for each |
| [05-worklog.md](05-worklog.md) | Chronological step log: what was done, what was verified, what broke and how it was fixed |
| [06-bridge.md](06-bridge.md) | JS ↔ C# bridge: protocol, proxy classes, overload resolution, algorithm wrapper, object lifetime, names in TS |
| [07-cli.md](07-cli.md) | The `quantlean` CLI (init, create-project, backtest, logs, config), ClientLoader (Babel, require proxy, .env, config/*.config), debugging via inspector |
| [08-parity-corpus.md](08-parity-corpus.md) | Python → TS parity corpus: size, the "py2ts → tsc → run" pipeline, what the translator does, bridge gaps found by the corpus |
| [09-live.md](09-live.md) | Phase 7 live loop: step-based cycle without threads (RunAsync + gate), JS data providers, PaperBrokerage, commands, replay ↔ backtest parity, the `live` CLI |
| [10-brokerage.md](10-brokerage.md) | Brokerage in JS (Phase 8): `LeanBrokerage`, transport worker, SyncBridge (SAB + Atomics), asynchronous orders, events, reconciliation, kill switch, dynamic CLI flags, exchange simulator |
| [11-optimize-data-build.md](11-optimize-data-build.md) | Phase 9: port of `QuantConnect.Optimizer` to JS (Grid/Euler, worker pool, lean-cli format), `data generate` (RandomDataGenerator in wasm), `data download` (provider `getHistory` → LeanDataWriter), `data import` (CSV/JSON/JSONL/Parquet/Excel, `.gz` → LeanDataWriter streaming), `build` (dotnet publish + ApiGen → runtime/) |
| [12-distribution.md](12-distribution.md) | Phase 10: npm package contents (runtime in the tarball, 20.7 MB), prepack check, release build, the `pack → install -g → init/backtest/live deploy` test without the .NET SDK, deviation on AOT |
| [13-research-report-tools.md](13-research-report-tools.md) | Remainder of Phase 5: `research` (Node REPL with QuantBook in wasm), `report` (LEAN template + SVG in JS), `object-store` (`storage/` files), `library` (project npm packages) |

The status of the plan's phases is tracked in [05-worklog.md](05-worklog.md), section "Phase status".
