/**
 * quantlean data generate | download | import (lean-cli `lean data ...` on the wasm engine; `import` is an addition).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runEngineJob } from '../../engine/backtest.mjs';
import { buildEngineConfig } from '../../engine/config.mjs';
import { loadWorkspace, resolveDataFolder, readUserConfig } from '../workspace.mjs';
import { flattenLeanConfig } from '../engine-config.mjs';
import { normalizeGenerateOptions, SECURITY_TYPES, RESOLUTIONS, DATA_DENSITIES } from '../../data/generate.mjs';
import { DOWNLOAD_RESOLUTIONS, DOWNLOAD_SECURITY_TYPES, DATA_TYPES, DEFAULT_MARKETS } from '../../data/download.mjs';
import { IMPORT_FORMATS, ROLES, DEFAULT_BATCH_ROWS, listImportFiles, detectFormat, parseColumnList, parseColumnMap } from '../../data/import.mjs';
import { resolveProviderModule } from '../../live/driver.mjs';

const generateCommand = {
  name: 'generate',
  summary: 'Generate random market data.',
  description: `Generate random market data.

  This uses the random data generator in LEAN to generate realistic market data using a Brownian motion model.
  This generator supports the following security types, tick types and resolutions:

  | Security type | Generated tick types | Supported resolutions                |
  | ------------- | -------------------- | ------------------------------------ |
  | Equity        | Trade                | Tick, Second, Minute, Hour and Daily |
  | Forex         | Quote                | Tick, Second, Minute, Hour and Daily |
  | CFD           | Quote                | Tick, Second, Minute, Hour and Daily |
  | Future        | Trade and Quote      | Tick, Second, Minute, Hour and Daily |
  | Crypto        | Trade and Quote      | Tick, Second, Minute, Hour and Daily |
  | Option        | Trade and Quote      | Minute                               |

  The following data densities are available:
  - Dense: at least one data point per resolution step.
  - Sparse: at least one data point per 5 resolution steps.
  - VerySparse: at least one data point per 50 resolution steps.

  Example which generates minute data for 100 equity symbols since 2015-01-01:
  $ quantlean data generate --start=20150101 --symbol-count=100

  Example which generates daily data for 100 crypto symbols since 2015-01-01:
  $ quantlean data generate --start=20150101 --symbol-count=100 --security-type=Crypto --resolution=Daily

  The data is written into the data folder of lean.json by LEAN's RandomDataGenerator running in the quantlean engine.`,
  options: [
    { flags: ['--start'], metavar: 'yyyyMMdd', required: true, help: 'Start date for the data to generate in yyyyMMdd format' },
    { flags: ['--end'], metavar: 'yyyyMMdd', help: 'End date for the data to generate in yyyyMMdd format (defaults to today)' },
    { flags: ['--symbol-count'], metavar: 'INTEGER', help: 'The number of symbols to generate data for' },
    { flags: ['--tickers'], metavar: 'TEXT', help: 'Comma separated list of tickers to use for generated data' },
    { flags: ['--security-type'], type: 'choice', choices: SECURITY_TYPES, default: 'Equity', help: 'The security type to generate data for (defaults to Equity)' },
    { flags: ['--resolution'], type: 'choice', choices: RESOLUTIONS, default: 'Minute', help: 'The resolution of the generated data (defaults to Minute)' },
    { flags: ['--data-density'], type: 'choice', choices: DATA_DENSITIES, default: 'Dense', help: 'The density of the generated data (defaults to Dense)' },
    { flags: ['--include-coarse'], metavar: 'BOOLEAN', help: 'Whether coarse universe data should be generated for Equity data (defaults to True)' },
    { flags: ['--market'], metavar: 'TEXT', help: 'The market to generate data for (defaults to standard market for the security type)' },
    { flags: ['--quote-trade-ratio'], metavar: 'FLOAT', help: 'The ratio of generated quotes to generated trades. Values larger than 1 mean more quotes than trades. Only used for Option, Future and Crypto (defaults to 1)' },
    { flags: ['--random-seed'], metavar: 'INTEGER', help: 'The random number generator seed. Defaults to None, which means no seed will be used' },
    { flags: ['--ipo-percentage'], metavar: 'FLOAT', help: 'The probability each equity generated will have an IPO event. Only used for Equity (defaults to 5.0)' },
    { flags: ['--rename-percentage'], metavar: 'FLOAT', help: 'The probability each equity generated will have a rename event. Only used for Equity (defaults to 30.0)' },
    { flags: ['--splits-percentage'], metavar: 'FLOAT', help: 'The probability each equity generated will have a stock split event. Only used for Equity (defaults to 15.0)' },
    { flags: ['--dividends-percentage'], metavar: 'FLOAT', help: 'The probability each equity generated will have dividends. Only used for Equity (defaults to 60.0)' },
    { flags: ['--dividend-every-quarter-percentage'], metavar: 'FLOAT', help: 'The probability each equity generated will have a dividend event every quarter. Only used for Equity (defaults to 30.0)' },
    { flags: ['--option-price-engine'], metavar: 'TEXT', help: 'The stochastic process, and returns new pricing engine to run calculations for that option (defaults to BaroneAdesiWhaleyApproximationEngine)' },
    { flags: ['--volatility-model-resolution'], type: 'choice', choices: RESOLUTIONS, default: 'Daily', help: 'The volatility model period span (defaults to Daily)' },
    { flags: ['--chain-symbol-count'], metavar: 'INTEGER', help: 'The size of the option chain (defaults to 10)' },
    { flags: ['--lean-config'], metavar: 'FILE', help: 'The Lean configuration file that should be used (defaults to the nearest lean.json)' },
    { flags: ['--verbose'], type: 'boolean', help: 'Enable debug logging' },
  ],
  async action({ options, stdout, stderr, cwd = process.cwd() }) {
    const workspace = loadWorkspace({ cwd, leanConfig: options['lean-config'] });
    const settings = normalizeGenerateOptions(options);
    const dataFolder = resolveDataFolder(workspace);
    stdout.write(`Generating ${settings.symbolCount} ${settings.securityType} symbol(s) of ${settings.resolution} data from ${settings.start} to ${settings.end} into '${dataFolder}'\n`);
    const result = await runToolJob({ workspace, dataFolder, job: 'generate', payload: { generate: settings }, stdout, stderr, verbose: options.verbose, tool: 'data generate' });
    stdout.write(`Successfully generated data for ${result.symbolCount} ${result.securityType} symbol(s) (${result.market}, ${result.resolution}, ${result.start}..${result.end})${result.coarse ? ' with coarse universe files' : ''} in '${dataFolder}'\n`);
    return 0;
  },
};

const downloadCommand = {
  name: 'download',
  summary: 'Download historical data from a JavaScript data provider module into the data folder.',
  description: `Download historical data from a JavaScript data provider module into the data folder.

  --data-provider-historical names the module (modules/NAME.data.ts in the workspace, or a path) whose getHistory(request)
  returns bars or ticks, the same contract as the history of a LeanBrokerage. The data is written as LEAN zip files
  (data/<type>/<market>/<resolution>/<ticker>/...) by LeanDataWriter running in the quantlean engine, so backtests read it
  like any other data. Existing files are merged with the new rows unless --overwrite is given. The chunks a provider has
  answered are recorded in <data-folder>/.quantlean-download.json, so a second run over the same range asks it nothing
  (--overwrite asks again); a failing request is retried with an exponential delay and, past the retries, the run goes on
  with the next chunk and ends with the failures listed and exit code 1.

  Purchasing datasets from the QuantConnect Data Library (--dataset) is not available: this CLI has no cloud account.

  Example:
  $ quantlean data download --data-provider-historical replay --ticker SPY,AAPL --resolution Minute --security-type Equity --start 20130101 --end 20131231`,
  options: [
    { flags: ['--data-provider-historical'], metavar: 'MODULE', required: true, help: 'The data provider module: a path, or NAME for modules/NAME.data.ts of the workspace' },
    { flags: ['--dataset'], metavar: 'TEXT', help: 'The name of the dataset to download (QuantConnect Data Library, not supported locally)' },
    { flags: ['--data-type'], metavar: 'TEXT', help: `Type of historical data: ${DATA_TYPES.join(', ')} or a comma separated list (defaults to Trade)` },
    { flags: ['--resolution'], type: 'choice', choices: DOWNLOAD_RESOLUTIONS, required: true, help: 'Resolution of the historical data' },
    { flags: ['--security-type'], type: 'choice', choices: DOWNLOAD_SECURITY_TYPES, default: 'Equity', help: 'Security type of the historical data (defaults to Equity)' },
    { flags: ['--market'], metavar: 'TEXT', help: "Market name for the tickers (e.g. 'USA', 'Coinbase'); defaults to the standard market of the security type" },
    { flags: ['--ticker'], metavar: 'TEXT', required: true, help: 'Comma separated list of tickers to use for the historical data request' },
    { flags: ['--start'], metavar: 'yyyyMMdd', required: true, help: 'Start date for the historical data request in the format yyyyMMdd' },
    { flags: ['--end'], metavar: 'yyyyMMdd', help: 'End date for the historical data request in the format yyyyMMdd (defaults to today)' },
    { flags: ['--overwrite'], type: 'boolean', help: 'Overwrite existing local data instead of merging, and ask the provider again for chunks already downloaded' },
    { flags: ['--retries'], metavar: 'INTEGER', help: 'How many times a failing request is retried, with an exponential delay from --retry-delay (defaults to 3)' },
    { flags: ['--retry-delay'], metavar: 'MS', help: 'The first delay between retries in milliseconds, doubled every retry (defaults to 1000)' },
    { flags: ['-y', '--yes'], type: 'boolean', help: 'Automatically confirm prompts' },
    { flags: ['--lean-config'], metavar: 'FILE', help: 'The Lean configuration file that should be used (defaults to the nearest lean.json)' },
    { flags: ['--verbose'], type: 'boolean', help: 'Enable debug logging' },
  ],
  async action({ options, stdout, stderr, cwd = process.cwd() }) {
    const workspace = loadWorkspace({ cwd, leanConfig: options['lean-config'] });
    if (options.dataset) stderr.write(`Warning: --dataset '${options.dataset}' is ignored: datasets of the QuantConnect Data Library cannot be purchased from this CLI\n`);
    if (/^quantconnect$/i.test(options['data-provider-historical'])) throw new Error('The QuantConnect data provider is not available locally; use a data provider module (modules/<name>.data.ts with getHistory)');
    const file = resolveProviderModule(options['data-provider-historical'], { workspaceDir: workspace.dir, projectDir: null, cwd });
    if (!file) throw new Error(`Cannot find the data provider '${options['data-provider-historical']}' (a path, or modules/${options['data-provider-historical']}.data.ts in the workspace)`);
    const DATE = /^\d{8}$/;
    if (!DATE.test(options.start)) throw new Error(`Invalid value for '--start': '${options.start}' is not a date in yyyyMMdd format`);
    const end = options.end ?? today();
    if (!DATE.test(end)) throw new Error(`Invalid value for '--end': '${end}' is not a date in yyyyMMdd format`);
    if (end < options.start) throw new Error("Invalid value for '--end': must not be before --start");
    const tickers = String(options.ticker).split(',').map((t) => t.trim()).filter(Boolean);
    if (!tickers.length) throw new Error("Invalid value for '--ticker': no tickers given");
    const dataTypes = String(options['data-type'] ?? 'Trade').split(',').map((t) => t.trim()).filter(Boolean).map((t) => {
      const hit = DATA_TYPES.find((d) => d.toLowerCase() === t.toLowerCase());
      if (!hit) throw new Error(`Invalid value for '--data-type': '${t}' is not one of ${DATA_TYPES.join(', ')}`);
      return hit;
    });
    const securityType = options['security-type'];
    const market = String(options.market ?? DEFAULT_MARKETS[securityType] ?? 'usa').toLowerCase();
    const retries = options.retries === undefined ? 3 : Number(options.retries);
    if (!Number.isInteger(retries) || retries < 0) throw new Error(`Invalid value for '--retries': '${options.retries}' is not a non-negative integer`);
    const retryDelayMs = options['retry-delay'] === undefined ? 1000 : Number(options['retry-delay']);
    if (!Number.isFinite(retryDelayMs) || retryDelayMs < 0) throw new Error(`Invalid value for '--retry-delay': '${options['retry-delay']}' is not a number of milliseconds`);
    const dataFolder = resolveDataFolder(workspace);
    stdout.write(`Downloading ${tickers.join(', ')} (${securityType} ${market}, ${options.resolution} ${dataTypes.join('/')}) from ${options.start} to ${end} with '${path.relative(cwd, file) || file}' into '${dataFolder}'\n`);
    const result = await runToolJob({
      workspace, dataFolder, job: 'download', stdout, stderr, verbose: options.verbose, tool: 'data download',
      payload: { download: { file, tickers, securityType, market, resolution: options.resolution, dataTypes, start: options.start, end, overwrite: !!options.overwrite, workspaceDir: workspace.dir, retries, retryDelayMs } },
    });
    const skipped = result.skipped ? ` (${result.skipped} chunk(s) already downloaded, skipped)` : '';
    const retried = result.retried ? ` after ${result.retried} retr${result.retried === 1 ? 'y' : 'ies'}` : '';
    stdout.write(`Successfully downloaded ${result.points} data points of ${result.symbols.join(', ')} in ${result.requests} request(s)${retried}${skipped} into '${dataFolder}'\n`);
    if (result.failed?.length) {
      stderr.write(`Error: ${result.failed.length} request(s) failed after ${retries} retries:\n${result.failed.map((f) => `  ${f.label}: ${f.error}`).join('\n')}\n`);
      return 1;
    }
    if (!result.points && !result.skipped) { stderr.write('Warning: the provider returned no data for the request\n'); return 1; }
    return 0;
  },
};

const importCommand = {
  name: 'import',
  summary: 'Import a dataset file (CSV, JSON, JSONL, Parquet or Excel; text files may be gzipped) into the data folder as LEAN data.',
  description: `Import a dataset file (CSV, JSON, JSONL, Parquet or Excel) into the data folder as LEAN data.

  Formats by extension: .csv/.tsv, .json, .jsonl/.ndjson, .parquet, .xlsx/.xlsm (--sheet picks the sheet), and .gz of
  the text ones (.csv.gz, .jsonl.gz, ...). The file is streamed in batches (CSV/JSONL lines, JSON array elements,
  Parquet row groups, Excel rows) and written by LeanDataWriter in the quantlean engine as LEAN zip files
  (data/<type>/<market>/<resolution>/<ticker>/...), so backtests read it like any other data; memory is bounded by
  --batch-rows, not by the file size. Existing files are merged with the new rows unless --overwrite is given. --file may
  also name a directory: every supported file in it is imported, the ticker of each file taken from its name unless the
  file has a symbol column or --ticker is given. --verbose prints the progress of a long import (rows read, data points
  written, elapsed time) and the engine log.

  Columns are recognized by name, case and separators ignored: time (time, date, datetime, timestamp, open_time, ...),
  open/high/low/close/volume for trade bars; bid_open … bid_close, ask_open … ask_close, bid_size/ask_size for quote
  bars; price, quantity, bid, ask, bid_size, ask_size, type for ticks; symbol/ticker. Other columns are ignored.
  --map renames columns (--map "time=Date,close=Adj Close"), --columns names the columns of a file without a header
  (--columns time,open,high,low,close,volume; '_' skips one). Prices are raw (unadjusted) prices in the quote currency,
  as LEAN stores them.

  Times: ISO 8601, yyyy-MM-dd HH:mm:ss, yyyyMMdd, yyyyMMdd HH:mm, Unix seconds/milliseconds, or --time-format with the
  tokens yyyy MM dd HH mm ss fff. dd.MM.yyyy and dd-MM-yyyy are read day first, MM/dd/yyyy month first; pass --time-format
  when the file's convention differs. A time without an explicit offset is a wall clock of --timezone: by default the data
  time zone of the symbol (New York for US equities, UTC for forex and crypto, the one LEAN files use); 'exchange' is the
  exchange time zone; any IANA name (Europe/Moscow) works. The time of a bar is its start unless --bar-time end.

  Examples:
  $ quantlean data import --file spy.csv --ticker SPY --resolution Daily
  $ quantlean data import --file btcusd.parquet --ticker BTCUSD --security-type Crypto --market Coinbase --resolution Minute --timezone UTC
  $ quantlean data import --file klines.json --columns time,open,high,low,close,volume --ticker ETHUSDT --security-type Crypto --market Binance --resolution Hour
  $ quantlean data import --file quotes.csv --ticker EURUSD --security-type Forex --resolution Minute --data-type Quote`,
  options: [
    { flags: ['--file'], metavar: 'PATH', required: true, help: 'The dataset file (.csv, .tsv, .json, .jsonl, .parquet, .xlsx; .gz of the text ones) or a directory of such files' },
    { flags: ['--format'], type: 'choice', choices: ['auto', ...IMPORT_FORMATS], default: 'auto', help: 'File format (defaults to the extension, the one before .gz for compressed files)' },
    { flags: ['--sheet'], metavar: 'TEXT', help: 'Excel: the sheet name or 1-based index (defaults to the first visible sheet)' },
    { flags: ['--ticker'], metavar: 'TEXT', help: 'The ticker of every row (defaults to the symbol column, then the file name)' },
    { flags: ['--resolution'], type: 'choice', choices: DOWNLOAD_RESOLUTIONS, required: true, help: 'Resolution of the data' },
    { flags: ['--security-type'], type: 'choice', choices: DOWNLOAD_SECURITY_TYPES, default: 'Equity', help: 'Security type of the data (defaults to Equity)' },
    { flags: ['--market'], metavar: 'TEXT', help: "Market name for the tickers (e.g. 'USA', 'Coinbase'); defaults to the standard market of the security type" },
    { flags: ['--data-type'], type: 'choice', choices: DATA_TYPES, help: 'Trade, Quote or OpenInterest (defaults to what the columns describe)' },
    { flags: ['--columns'], metavar: 'TEXT', help: "Comma separated roles of the columns of a file without a header, in file order ('_' skips a column)" },
    { flags: ['--map'], metavar: 'TEXT', help: `Comma separated ROLE=COLUMN pairs naming columns the file calls differently (roles: ${ROLES.join(', ')})` },
    { flags: ['--timezone'], metavar: 'TEXT', default: 'data', help: "Time zone of times without an offset: 'data' (default, the data time zone of the symbol), 'exchange', 'UTC' or an IANA name" },
    { flags: ['--time-format'], metavar: 'TEXT', help: 'Custom time format with the tokens yyyy MM dd HH mm ss fff (e.g. "dd.MM.yyyy HH:mm")' },
    { flags: ['--bar-time'], type: 'choice', choices: ['start', 'end'], default: 'start', help: 'Whether the time column holds the start (default) or the end of each bar' },
    { flags: ['--price-scale'], metavar: 'FLOAT', help: 'Multiply every price by this factor (e.g. 0.0001 for data already in LEAN deci-cents)' },
    { flags: ['--delimiter'], metavar: 'TEXT', help: 'CSV delimiter (defaults to detection: comma, semicolon, tab or pipe)' },
    { flags: ['--batch-rows'], metavar: 'INTEGER', default: String(DEFAULT_BATCH_ROWS), help: `Rows read per batch and data points per write (defaults to ${DEFAULT_BATCH_ROWS})` },
    { flags: ['--overwrite'], type: 'boolean', help: 'Overwrite existing local data instead of merging' },
    { flags: ['--lean-config'], metavar: 'FILE', help: 'The Lean configuration file that should be used (defaults to the nearest lean.json)' },
    { flags: ['--verbose'], type: 'boolean', help: 'Print the import progress (rows read, data points written, elapsed) and the engine log' },
  ],
  async action({ options, stdout, stderr, cwd = process.cwd() }) {
    const workspace = loadWorkspace({ cwd, leanConfig: options['lean-config'] });
    const batchRows = Number(options['batch-rows']);
    if (!Number.isInteger(batchRows) || batchRows < 1) throw new Error(`Invalid value for '--batch-rows': '${options['batch-rows']}' is not a positive integer`);
    const target = path.resolve(cwd, options.file);
    const files = listImportFiles(target);
    for (const f of files) detectFormat(f, options.format === 'auto' ? undefined : options.format);
    const columns = parseColumnList(options.columns);
    const map = parseColumnMap(options.map);
    const ticker = options.ticker ? String(options.ticker).trim() : undefined;
    if (options.ticker !== undefined && !ticker) throw new Error("Invalid value for '--ticker': empty");
    let priceScale;
    if (options['price-scale'] !== undefined) {
      priceScale = Number(options['price-scale']);
      if (!Number.isFinite(priceScale) || priceScale <= 0) throw new Error(`Invalid value for '--price-scale': '${options['price-scale']}' is not a positive number`);
    }
    const timeZone = String(options.timezone);
    if (!/^(data|exchange)$/.test(timeZone)) {
      try { new Intl.DateTimeFormat('en-US', { timeZone }); } catch { throw new Error(`Invalid value for '--timezone': '${timeZone}' is not an IANA time zone (nor 'data'/'exchange')`); }
    }
    const securityType = options['security-type'];
    const market = String(options.market ?? DEFAULT_MARKETS[securityType] ?? 'usa').toLowerCase();
    const dataFolder = resolveDataFolder(workspace);
    const shown = path.relative(cwd, target) || target;
    stdout.write(`Importing ${files.length === 1 ? `'${shown}'` : `${files.length} files of '${shown}'`} (${securityType} ${market}, ${options.resolution}${options['data-type'] ? ` ${options['data-type']}` : ''}${ticker ? `, ${ticker}` : ''}) into '${dataFolder}'\n`);
    // the machine's zone, read before the engine host moves to UTC (ADR-31): a file exported by a terminal on this machine is
    // most likely in it, so it is one of the zones the session check tries
    const hostTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const result = await runToolJob({
      workspace, dataFolder, job: 'import', stdout, stderr, verbose: options.verbose, tool: 'data import',
      payload: { import: { files, format: options.format === 'auto' ? undefined : options.format, columns, map, securityType, market, resolution: options.resolution, dataType: options['data-type'], ticker, timeZone, timeFormat: options['time-format'], barTime: options['bar-time'], priceScale, delimiter: options.delimiter, sheet: options.sheet, batchRows, overwrite: !!options.overwrite, verbose: !!options.verbose, hostTimeZone } },
    });
    stdout.write(`Successfully imported ${result.points} data points of ${result.symbols.join(', ') || 'no symbol'} from ${result.rows} row(s) of ${result.files} file(s) into '${dataFolder}' in ${(result.elapsedMs / 1000).toFixed(1)} s\n`);
    // the silent default of the import: a time without an offset is a wall clock of the symbol's data time zone (New York for
    // US equities), which a file written in the user's own zone is not; said once per import so that a shifted dataset is seen
    const zone = timeZone === 'data' ? 'the data time zone of each symbol (America/New_York for US equities, UTC for forex and crypto)' : timeZone === 'exchange' ? 'the exchange time zone of each symbol' : timeZone;
    stdout.write(`Times without an explicit offset were read as a wall clock of ${zone} (--timezone)\n`);
    for (const warning of result.zoneWarnings ?? []) stderr.write(`Warning: ${warning}\n`);
    if (result.skipped) stderr.write(`Warning: ${result.skipped} row(s) without a time or price were skipped\n`);
    if (result.duplicates) stderr.write(`Warning: ${result.duplicates} row(s) repeated the time of another row and were dropped (the last one wins)\n`);
    if (!result.points) { stderr.write('Warning: no data points were imported\n'); return 1; }
    return 0;
  },
};

export const dataCommand = {
  name: 'data',
  summary: 'Generate random data, download historical data or import dataset files into the data folder.',
  description: 'Generate random data, download historical data or import dataset files into the data folder.',
  commands: [downloadCommand, generateCommand, importCommand],
};

/** runs a data tool job in the engine worker with a throwaway config (the output folder only holds the config and log) */
async function runToolJob({ workspace, dataFolder, job, payload, stdout, stderr, verbose, tool }) {
  const userConfig = readUserConfig();
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-data-'));
  const config = buildEngineConfig({
    dataFolder, outputDir, cacheDir: path.join(workspace.dir, 'storage', 'cache'), algorithmTypeName: 'DataTools', parameters: {},
    overrides: { ...flattenLeanConfig(workspace.config, 'backtesting'), 'debug-mode': !!verbose },
  });
  try {
    return await runEngineJob({
      config, job, ...payload, runtimeDir: userConfig['engine-runtime'],
      onLog: (level, message) => {
        if (/^error$/i.test(level)) stderr.write(`${message}\n`); // the engine spells it 'error', the host 'Error' (round 114: the engine's never matched)
        else if (verbose || /RandomDataGenerator|CoarseUniverseGenerator|data download|^\[\d+(\.\d+)?%\]/.test(message)) stdout.write(`${message}\n`); // the progress lines too: an option chain takes minutes a day
      },
    });
  } catch (e) {
    let message = String(e?.message ?? e);
    // LEAN's random generator picks option and future expiries on a Friday inside the range: a shorter range cannot hold one
    if (/requested day of week/.test(message)) message += ' (Option and Future data need an expiry inside the range: give at least a week, e.g. --start 20240102 --end 20240112; expiries fall on Fridays)';
    throw Object.assign(new Error(`${tool} failed: ${message}`), { managedStack: e?.managedStack });
  } finally {
    fs.rmSync(outputDir, { recursive: true, force: true });
  }
}

function today() {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}
