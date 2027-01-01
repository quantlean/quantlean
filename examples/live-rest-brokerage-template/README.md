# live-rest-brokerage-template

A template of a **real exchange adapter**: `modules/rest.brokerage.ts` extends `LeanBrokerage` and talks to a REST API
(HMAC-SHA256 signed requests, Binance-style; no websocket): `connect`, `getCashBalance`, `getOpenOrders`, `placeOrder`,
`updateOrder` (cancel and replace), `cancelOrder`, fills found by polling the placed orders (reported as the venue gives them, the quantity filled so far and its average price; the engine prices each part), `static testnet` with separate
endpoints, `static options` for the API key and secret (flags, environment variables or `lean.json`), `reconcileOnReconnect`
and a `killSwitch` (which may run in a fresh instance after the engine died: `cancelOrder` finds an order by the snapshot's `brokerIds` when this instance did not place it). The endpoint paths and the four `api*` helpers are the parts to adapt to another exchange.

The template declares `static providesData = false`: market data comes from a separate data provider module given with
`--data-provider-live`. `modules/binance.data.ts` (the HTTP polling adapter of `../paper-binance-vision`) is included for that.

**The endpoints in the template are placeholders** (`api.example-exchange.com`): point them at your exchange and its testnet,
create API keys there, and run on the testnet first.

## Run

```bash
npm install
npx quantlean init --language typescript
```

Type-check the adapter against the `quantlean/types/live` contract:

```bash
npx tsc --noEmit -p tsconfig.json
```

Deploy on the testnet with keys from the command line (or `REST_API_KEY`/`REST_API_SECRET` in the environment, or
`"rest-exchange-rest-api-key"`/`"rest-exchange-rest-api-secret"` in `lean.json`); `--data-provider-live binance` streams the
candles. Not run by the test suite (it needs an exchange account):

<!-- test: skip -->
```bash
npx quantlean live deploy . --brokerage "REST Exchange" --rest-api-key "$REST_API_KEY" --rest-api-secret "$REST_API_SECRET" --rest-poll-ms 1000 --rest-recv-window 5000 --testnet --data-provider-live binance --output ./live/rest --detach --verbose
npx quantlean logs --live --project . --follow
```

Without keys the deployment fails fast with the message of `connect()`:

<!-- test: expect /rest-api-key and --rest-api-secret are required|REST Exchange/ -->
```bash
QUANTLEAN_NO_PROMPT=1 npx quantlean live deploy . --brokerage "REST Exchange" --rest-api-key "" --rest-api-secret "" --testnet --data-provider-live binance --output ./live/rest-fail || true
```

## CLI reference used

- `quantlean live deploy PROJECT --brokerage NAME --<option> VALUE ... --testnet --data-provider-live MODULE [--output DIRECTORY] [-d] [--verbose]`
- `quantlean logs --live --project PROJECT --follow`
