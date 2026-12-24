# live-sim-brokerage

Live trading with a **JavaScript brokerage**: a class extending `LeanBrokerage` from `quantlean/live` (`modules/sim.brokerage.ts`)
that connects to a venue, streams market data, places/updates/cancels orders and reports fills, balances and holdings. The
venue here is simulated inside the module, so everything runs offline; `../live-rest-brokerage-template` is the same shape
against a real REST API.

What the CLI derives from the class:

| Declaration | Command line |
|---|---|
| `static brokerageName = 'Sim Exchange'` | `--brokerage "Sim Exchange"` |
| `static options = [{ name: 'sim-api-key', env: 'SIM_API_KEY', secret: true }, ...]` | `--sim-api-key KEY`, or the env variable, or `"sim-exchange-sim-api-key"` in `lean.json`, or a prompt |
| `static testnet = true`, `static endpoints = { live, testnet }` | `--testnet` / `--no-testnet` (env `SIM_EXCHANGE_TESTNET`, `lean.json` `"sim-exchange-testnet"`); `this.isTestnet`, `this.endpoint` |
| `static reconcileOnReconnect = true` | open orders are reconciled after `emitReconnected` |

`quantlean live deploy --help` lists the flags of every brokerage module found in `modules/`.

## Run

```bash
npm install
npx quantlean init --language typescript
```

A foreground deployment on the testnet that stops itself after 8 seconds (`QC_SIM_DURATION_MS` is read by the simulator):

<!-- test: expect /\[TESTNET\]/ -->
<!-- test: expect /OrderEvent #1 Filled/ -->
<!-- test: expect /End ticks=\d+/ -->
```bash
QC_SIM_DURATION_MS=8000 npx quantlean live deploy . --brokerage "Sim Exchange" --sim-api-key demo --sim-latency-ms 20 --testnet --verbose
```

The same on the live venue, the settings from environment variables, with a scripted disconnect and reconnect:

<!-- test: expect /BrokerageDisconnect/ -->
<!-- test: expect /BrokerageReconnect/ -->
```bash
SIM_API_KEY=demo SIM_LATENCY_MS=10 SIM_EXCHANGE_TESTNET=true QC_SIM_SCENARIO=disconnect:2000:1500 QC_SIM_DURATION_MS=8000 npx quantlean live deploy . --brokerage "Sim Exchange" --no-testnet
```

Detached, then stopped from the command line:

<!-- test: expect /Successfully executed QuitCommand/ -->
```bash
npx quantlean live deploy . --brokerage "Sim Exchange" --sim-api-key demo --output ./live/sim --detach
sleep 5
npx quantlean live stop .
for i in $(seq 1 60); do [ -f live/sim/pid ] || break; sleep 1; done
grep -E "connected to|OrderEvent|End " live/sim/log.txt
```

The brokerage flags in the help (they are added once the project and `--brokerage` are known, so pass both):

<!-- test: expect /--sim-api-key/ -->
```bash
npx quantlean live deploy . --brokerage "Sim Exchange" --help
```

## CLI reference used

- `quantlean live deploy PROJECT --brokerage NAME [--<option> VALUE ...] [--testnet|--no-testnet] [--output DIRECTORY] [-d|--detach] [--verbose]`
- `quantlean live stop PROJECT`
- `quantlean live deploy --help`
