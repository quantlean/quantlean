# backtest-custom-data

A custom data type written in TypeScript by extending `JsData` (the counterpart of LEAN's `PythonData`): `getSource`
returns the location of the data (a local file here; `SubscriptionTransportMedium.RemoteFile` with a URL downloads it, the
engine's HTTP client runs on Node), `reader` parses a line into a point with dynamic columns. The strategy subscribes with
`addData(SentimentIndex, 'SPYSENT', Resolution.Daily)` and reads the points from the slice.

## Run

```bash
npm install
npx quantlean init --language typescript
```

<!-- test: expect /custom data end: [1-9] sentiment points/ -->
```bash
npx quantlean backtest .
```

## CLI reference used

- `quantlean backtest PROJECT`
