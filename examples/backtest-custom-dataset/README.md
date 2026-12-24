# backtest-custom-dataset

`quantlean data import` turns dataset files (CSV/TSV, JSON, JSONL, Parquet, Excel, and `.gz` of the text formats) into LEAN
data files in the workspace data folder, so a backtest reads them like any other data. This example writes several dataset
shapes with `scripts/make-datasets.mjs` (deterministic random walks) and imports each with the matching options; the
strategy then trades the imported ACME daily bars.

## Run

```bash
npm install
npx quantlean init --language typescript
node scripts/make-datasets.mjs
```

A daily CSV with a header, whose close column is called `Last` (`--map`), an extra column (ignored), wall clock dates:

<!-- test: expect /Successfully imported 260 data points of ACME/ -->
```bash
npx quantlean data import --file datasets/acme-daily.csv --ticker ACME --resolution Daily --security-type Equity --market usa --map "close=Last" --verbose
```

A JSON array of records with ISO times and a `symbol` column (the ticker comes from it), hourly bars:

<!-- test: expect /Successfully imported \d+ data points of ACME/ -->
```bash
npx quantlean data import --file datasets/acme-hourly.json --format json --resolution Hour --data-type Trade --batch-rows 1000
```

Minute quote bars of a forex pair from a semicolon separated file with Unix seconds (bid/ask columns make it quote data):

<!-- test: expect /Successfully imported 360 data points of EURUSD/ -->
```bash
npx quantlean data import --file datasets/eurusd-quotes.csv --delimiter ";" --ticker EURUSD --security-type Forex --market oanda --resolution Minute --timezone UTC --bar-time start
```

Ticks from gzipped JSON lines (price/quantity columns):

<!-- test: expect /Successfully imported 1800 data points of ACME/ -->
```bash
npx quantlean data import --file datasets/acme-ticks.jsonl.gz --ticker ACME --resolution Tick --timezone UTC
```

A directory of daily files (one ticker per file name) and a tab separated multi-symbol file with `dd.MM.yyyy` dates:

<!-- test: expect /Successfully imported .* of 1 file/ -->
```bash
npx quantlean data import --file datasets/daily --resolution Daily --overwrite
npx quantlean data import --file datasets/euro-dates.tsv --resolution Daily --time-format "dd.MM.yyyy" --map "time=datum,symbol=ticker" --price-scale 1
```

Other options: `--columns time,open,high,low,close,volume` names the columns of a headerless file (`_` skips one), `--sheet`
picks the sheet of an `.xlsx` workbook, `--format parquet` forces a format, `--timezone exchange` or any IANA name
interprets wall clock times, `--bar-time end` for files whose time column is the bar end.

<!-- test: expect /imported data: 2[45]\d daily bars of ACME/ -->
```bash
npx quantlean backtest .
```

(The file has 260 week days; the exchange calendar skips the US holidays, so the backtest sees 250 bars.)

## CLI reference used

- `quantlean data import --file PATH|DIRECTORY [--format auto|csv|json|jsonl|parquet|xlsx] [--sheet TEXT] [--ticker TEXT] --resolution RESOLUTION [--security-type TYPE] [--market TEXT] [--data-type Trade|Quote|OpenInterest] [--columns ROLES] [--map ROLE=COLUMN,...] [--timezone data|exchange|UTC|IANA] [--time-format TEXT] [--bar-time start|end] [--price-scale F] [--delimiter TEXT] [--batch-rows N] [--overwrite] [--verbose]`
