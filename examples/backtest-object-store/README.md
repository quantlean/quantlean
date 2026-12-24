# backtest-object-store

The object store is the `storage/` folder of the workspace in LEAN's `LocalObjectStore` layout. A strategy reads and writes
keys with `this.objectStore` (`containsKey`, `read`, `save`); the `quantlean object-store` commands work on the same keys from
the command line, so settings can be prepared before a run and results collected after it.

## Run

```bash
npm install
npx quantlean init --language typescript
```

Put a settings file into the store, run, then read what the strategy wrote:

<!-- test: expect /threshold from the object store: 0.0005/ -->
<!-- test: expect /run #1 saved/ -->
```bash
npx quantlean object-store set settings/threshold.json ./threshold.json
npx quantlean backtest .
```

<!-- test: expect /"run":1/ -->
```bash
npx quantlean object-store list
npx quantlean object-store list results
npx quantlean object-store get results/last-run.json
npx quantlean object-store properties state/runs.txt
npx quantlean object-store get results/last-run.json --destination-folder ./exported
cat ./exported/results/last-run.json
npx quantlean object-store delete settings/threshold.json
```

`set KEY -` reads the value from standard input:

```bash
echo '{ "threshold": 0.001 }' | npx quantlean object-store set settings/threshold.json -
npx quantlean object-store get settings/threshold.json
```

## CLI reference used

- `quantlean object-store set KEY PATH|-`
- `quantlean object-store get KEY [--destination-folder DIRECTORY]`
- `quantlean object-store list [PATH]`
- `quantlean object-store properties KEY`
- `quantlean object-store delete KEY`
