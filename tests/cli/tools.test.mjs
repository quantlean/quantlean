/**
 * Phase 5 remainder: object-store, library add/remove, report, research (QuantBook on the wasm engine in the CLI process).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describe, test, expect, beforeAll, afterAll } from 'vitest';

const testsRoot = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testsRoot, '..', '..');
const bin = path.join(repoRoot, 'bin', 'quantlean.mjs');
const dataFolder = process.env.QC_DATA_FOLDER ?? path.join(repoRoot, 'lean', 'upstream', 'Data');

let workspace;
let home;
const qc = (args, opts = {}) => {
  const started = Date.now();
  const r = spawnSync(process.execPath, [bin, ...args], { cwd: opts.cwd ?? workspace, env: { ...process.env, QUANTLEAN_HOME: home, ...(opts.env ?? {}) }, encoding: 'utf8', input: opts.input, timeout: Number(process.env.QC_TEST_SPAWN_TIMEOUT ?? 10 * 60 * 1000) });
  if (process.env.QC_TEST_TRACE) fs.appendFileSync(process.env.QC_TEST_TRACE, `${Date.now() - started} ms  status=${r.status} signal=${r.signal}  quantlean ${args.join(' ')}\n`);
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, out: r.stdout + r.stderr };
};

beforeAll(() => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-tools-'));
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-home-'));
  expect(qc(['init', '--language', 'typescript']).code).toBe(0);
});
afterAll(() => {
  fs.rmSync(workspace, { recursive: true, force: true });
  fs.rmSync(home, { recursive: true, force: true });
});

describe('quantlean object-store', () => {
  test('set/get/list/properties/delete on storage/ and a strategy reading and writing the same store', () => {
    fs.writeFileSync(path.join(workspace, 'greeting.txt'), 'hello from cli\n');
    expect(qc(['object-store', 'set', 'greeting', 'greeting.txt']).code).toBe(0);
    expect(qc(['object-store', 'set', '/sub\\dir/data.json', 'greeting.txt']).code).toBe(0);
    expect(fs.existsSync(path.join(workspace, 'storage', 'sub', 'dir', 'data.json'))).toBe(true);
    const list = qc(['object-store', 'list']);
    expect(list.stdout).toMatch(/greeting\s+15 B/);
    expect(list.stdout).toMatch(/sub\/dir\/data\.json/);
    expect(qc(['object-store', 'ls', 'sub/']).stdout).not.toMatch(/^greeting/m);
    expect(qc(['object-store', 'get', 'greeting']).stdout).toBe('hello from cli\n');
    // --verbose: the storage root, the normalized key and its file, bytes moved; nothing without the flag
    expect(qc(['object-store', 'list']).stdout).not.toMatch(/^Debug:/m);
    const vl = qc(['object-store', 'list', '--verbose']);
    expect(vl.stdout).toMatch(/^Debug: Using the Lean configuration file .*lean\.json; object store root .*storage$/m);
    expect(vl.stdout).toMatch(/^Debug: Walked .*storage: 2 key\(s\), 30 bytes$/m);
    const vs = qc(['object-store', 'set', '/sub\\dir/data.json', 'greeting.txt', '--verbose']);
    expect(vs.stdout).toMatch(/^Debug: Read 15 bytes from .*greeting\.txt$/m);
    expect(vs.stdout).toMatch(/^Debug: Key '\/sub\\dir\/data\.json' normalized to 'sub\/dir\/data\.json' → .*storage[\\/]sub[\\/]dir[\\/]data\.json \(overwriting\)$/m);
    const vg = qc(['object-store', 'get', 'greeting', '--verbose']);
    expect(vg.stdout).toMatch(/^Debug: Writing 15 bytes to standard output\nhello from cli$/m);
    const props = qc(['object-store', 'properties', 'sub/dir/data.json']);
    expect(props.stdout).toMatch(/Key:\s+sub\/dir\/data\.json/);
    expect(props.stdout).toMatch(/Size:\s+15 B/);
    expect(qc(['object-store', 'get', 'greeting', '--destination-folder', 'out']).code).toBe(0);
    expect(fs.readFileSync(path.join(workspace, 'out', 'greeting'), 'utf8')).toBe('hello from cli\n');
    const vd = qc(['object-store', 'delete', 'sub/dir/data.json', '--verbose']);
    expect(vd.code).toBe(0);
    expect(vd.stdout).toMatch(/^Debug: Deleting .*storage[\\/]sub[\\/]dir[\\/]data\.json \(15 bytes\)$/m);
    expect(vd.stdout).toMatch(/^Debug: Removed the empty folder .*storage[\\/]sub[\\/]dir$/m);
    expect(vd.stdout).toMatch(/^Debug: Removed the empty folder .*storage[\\/]sub$/m);
    expect(fs.existsSync(path.join(workspace, 'storage', 'sub'))).toBe(false);
    expect(qc(['object-store', 'get', 'missing']).stderr).toMatch(/does not exist/);
    expect(qc(['object-store', 'set', '../escape', 'greeting.txt']).stderr).toMatch(/Invalid object store key/);

    expect(qc(['create-project', 'Os']).code).toBe(0);
    fs.writeFileSync(path.join(workspace, 'Os', 'main.ts'), `export class Os extends QCAlgorithm {
  initialize(): void {
    this.setStartDate(2013, 10, 7); this.setEndDate(2013, 10, 8); this.setCash(100000);
    this.addEquity('SPY', Resolution.Daily);
    this.debug(\`greeting=\${this.objectStore.read('greeting').trim()}\`);
    this.objectStore.save('from-algo', 'saved by the algorithm');
  }
  onData(data: Slice): void {}
}
`);
    const bt = qc(['backtest', 'Os']);
    expect(bt.code, bt.out).toBe(0);
    expect(bt.stdout).toMatch(/greeting=hello from cli/);
    expect(qc(['object-store', 'get', 'from-algo']).stdout).toBe('saved by the algorithm');
  });
});

describe('quantlean library', () => {
  test('add installs an npm package the strategy can import; remove uninstalls it; local folders become file: dependencies', () => {
    expect(qc(['create-project', 'Lib']).code).toBe(0);
    const add = qc(['library', 'add', 'Lib', 'ms', '--version', '2.1.3', '--verbose']);
    expect(add.code, add.out).toBe(0);
    // --verbose: the resolved project, package.json state, the npm command run and its exit code
    expect(add.stdout).toMatch(/^Debug: Project 'Lib' resolved to .*Lib \(entry .*main\.ts\)$/m);
    expect(add.stdout).toMatch(/^Debug: .*package\.json does not exist yet: it will be created$/m);
    expect(add.stdout).toMatch(/^Debug: Using the requested version 2\.1\.3$/m);
    expect(add.stdout).toMatch(/^Debug: Running (npm|node \S*npm-cli\.c?js) install --no-fund --no-audit --loglevel notice in .*Lib$/m);
    expect(add.stdout).toMatch(/^Debug: npm install exited with 0 after [\d.]+ s$/m);
    const pkg = JSON.parse(fs.readFileSync(path.join(workspace, 'Lib', 'package.json'), 'utf8'));
    expect(pkg.dependencies.ms).toBe('^2.1.3');
    expect(fs.existsSync(path.join(workspace, 'Lib', 'node_modules', 'ms', 'package.json'))).toBe(true);
    fs.writeFileSync(path.join(workspace, 'Lib', 'main.ts'), `import ms from 'ms';
export class Lib extends QCAlgorithm {
  initialize(): void {
    this.setStartDate(2013, 10, 7); this.setEndDate(2013, 10, 8); this.setCash(100000);
    this.addEquity('SPY', Resolution.Daily);
    this.debug(\`two days = \${ms('2 days')} ms\`);
  }
  onData(data: Slice): void {}
}
`);
    const bt = qc(['backtest', 'Lib']);
    expect(bt.code, bt.out).toBe(0);
    expect(bt.stdout).toMatch(/two days = 172800000 ms/);
    // a local library folder
    fs.mkdirSync(path.join(workspace, 'Library', 'Utils'), { recursive: true });
    fs.writeFileSync(path.join(workspace, 'Library', 'Utils', 'index.ts'), 'export const answer = 42;\n');
    const local = qc(['library', 'add', 'Lib', 'Library/Utils', '--no-local', '--verbose']);
    expect(local.stdout).toMatch(/^Debug: 'Library\/Utils' is a local library folder \(.*Utils\): no package\.json, the folder name is the package name$/m);
    expect(local.stdout).toMatch(/^Debug: --no-local: npm install skipped$/m);
    expect(local.code, local.out).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(workspace, 'Lib', 'package.json'), 'utf8')).dependencies.Utils).toBe('file:../Library/Utils');
    expect(qc(['library', 'remove', 'Lib', 'Library/Utils', '--no-local']).code).toBe(0);
    const rm = qc(['library', 'remove', 'Lib', 'ms', '--verbose']);
    expect(rm.stdout).toMatch(/^Debug: Read .*package\.json: dependencies \{"ms":"\^2\.1\.3"\}$/m);
    expect(rm.stdout).toMatch(/^Debug: Removing .*Lib[\\/]node_modules[\\/]ms( \(already gone\))?$/m);
    expect(rm.code, rm.out).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(workspace, 'Lib', 'package.json'), 'utf8')).dependencies).toEqual({});
    expect(fs.existsSync(path.join(workspace, 'Lib', 'node_modules', 'ms'))).toBe(false);
    expect(qc(['library', 'remove', 'Lib', 'ms']).stderr).toMatch(/does not depend on ms/);
    expect(qc(['library', 'add', 'Lib', 'not a package name!', '--no-local']).stderr).toMatch(/not a valid npm package name/);
  });
});

describe('quantlean report', () => {
  let hasPlaywright = false;
  try { createRequire(import.meta.url)('playwright'); hasPlaywright = true; } catch { try { createRequire(path.join(os.homedir(), 'package.json'))('playwright'); hasPlaywright = true; } catch {} }

  test('HTML report of the latest backtest and of an explicit result file', () => {
    expect(qc(['create-project', 'Rep']).code).toBe(0);
    fs.writeFileSync(path.join(workspace, 'Rep', 'config.json'), JSON.stringify({ 'algorithm-language': 'TypeScript', parameters: { period: '20', exit: '0.01' }, description: 'SMA demo strategy', 'local-id': 7 }));
    fs.writeFileSync(path.join(workspace, 'Rep', 'main.ts'), `export class Rep extends QCAlgorithm {
  private spy!: QCSymbol; private fast!: SimpleMovingAverage;
  initialize(): void {
    this.setStartDate(2013, 10, 7); this.setEndDate(2013, 10, 11); this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.fast = this.sma(this.spy, parseInt(this.getParameter('period') ?? '20'));
  }
  onData(data: Slice): void {
    if (!this.fast.isReady || !data.bars.containsKey(this.spy)) return;
    const price = data.bars.get(this.spy).close;
    if (price > this.fast.current.value && !this.portfolio.get(this.spy).isLong) this.setHoldings(this.spy, 1);
    else if (price < this.fast.current.value && this.portfolio.get(this.spy).isLong) this.liquidate(this.spy);
  }
}
`);
    const bt = qc(['backtest', 'Rep']);
    expect(bt.code, bt.out).toBe(0);
    const r = qc(['report', '--report-destination', 'reports/latest.html', '--strategy-version', '1.2', '--verbose']);
    // --verbose: how the latest backtest was found, where name/description came from, what was rendered
    expect(r.stdout).toMatch(/^Debug: No --backtest-results: looking for the latest backtest of the workspace/m);
    expect(r.stdout).toMatch(/^Debug: Newest run .*Rep[\\/]backtests[\\/][\d_-]+: result file .*\.json$/m);
    expect(r.stdout).toMatch(/^Debug: The result file lies in the project .*Rep \(config\.json found\)$/m);
    expect(r.stdout).toMatch(/^Debug: Strategy name 'Rep', version '1\.2', description "SMA demo strategy"$/m);
    expect(r.stdout).toMatch(/^Debug: Loaded .*\.json: \d+ chart\(s\), \d+ statistic\(s\)$/m);
    expect(r.stdout).toMatch(/^Debug: Rendered \d+ bytes of HTML in \d+ ms and wrote .*reports[\\/]latest\.html$/m);
    expect(r.code, r.out).toBe(0);
    expect(r.stdout).toMatch(/Generating a report from '.*Rep[\\/]backtests[\\/].*\.json'/);
    const html = fs.readFileSync(path.join(workspace, 'reports', 'latest.html'), 'utf8');
    expect(html).toMatch(/Strategy Report: Rep 1\.2/);           // project name as default strategy name
    expect(html).toMatch(/SMA demo strategy/);                   // description from config.json
    expect(html).not.toMatch(/\{\{\$/);                          // every placeholder filled
    expect((html.match(/data:image\/svg\+xml;base64,/g) ?? []).length).toBeGreaterThanOrEqual(12);
    expect(html).toMatch(/<td class="title">Runtime Days<\/td><td>4<\/td>/);
    expect(html).toMatch(/<td class="title">CAGR<\/td><td>-?\d+\.\d%<\/td>/);
    expect(html).toMatch(/Sharpe Ratio<\/td><td>-?\d+\.\d\d<\/td>/);
    expect(html).toMatch(/<td class = "title"> period <\/td><td> 20 <\/td>/); // parameters page
    expect(html).toMatch(/id="parameters" style=""/);
    expect(html).toMatch(/class="page" style="display: none;"/);  // no crisis event in 2013-10
    // explicit file, overwrite protection
    const runs = fs.readdirSync(path.join(workspace, 'Rep', 'backtests'));
    const resultFile = fs.readdirSync(path.join(workspace, 'Rep', 'backtests', runs[0])).find((n) => /^Rep\.json$/.test(n));
    expect(resultFile).toBeTruthy();
    const again = qc(['report', '--backtest-results', path.join('Rep', 'backtests', runs[0], resultFile), '--report-destination', 'reports/latest.html']);
    expect(again.stdout).not.toMatch(/^Debug:/m);
    expect(again.code).toBe(1);
    expect(again.stderr).toMatch(/already exists, use --overwrite/);
    const ok = qc(['report', '--backtest-results', path.join('Rep', 'backtests', runs[0], resultFile), '--report-destination', 'reports/latest.html', '--overwrite', '--strategy-name', 'Custom', '--css', 'extra.css'].filter((a, i, arr) => !(a === '--css' || arr[i - 1] === '--css')));
    expect(ok.code, ok.out).toBe(0);
    expect(fs.readFileSync(path.join(workspace, 'reports', 'latest.html'), 'utf8')).toMatch(/Strategy Report: Custom/);
  });

  test.skipIf(!hasPlaywright)('--pdf prints the report with Playwright', () => {
    const runs = fs.readdirSync(path.join(workspace, 'Rep', 'backtests'));
    const r = qc(['report', '--backtest-results', path.join('Rep', 'backtests', runs[0], 'Rep.json'), '--report-destination', 'reports/pdf.html', '--pdf']);
    expect(r.code, r.out).toBe(0);
    const pdf = fs.readFileSync(path.join(workspace, 'reports', 'pdf.pdf'));
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
    expect(pdf.length).toBeGreaterThan(20_000);
  });
});

describe('quantlean research', () => {
  test('--script runs research.ts with a QuantBook; the REPL evaluates TypeScript against the LEAN globals', () => {
    expect(qc(['create-project', 'Rs']).code).toBe(0);
    const script = qc(['research', 'Rs', '--script']);
    expect(script.code, script.out).toBe(0);
    const bars = Number(script.stdout.match(/Rs research: (\d+) daily bars of SPY/)?.[1]);
    expect(bars, script.out).toBeGreaterThanOrEqual(3);
    expect(script.stdout.match(/close=\d+(\.\d+)?/g)?.length).toBe(bars);
    const input = [
      "const spy = qb.addEquity('SPY').symbol",
      'spy.value',
      '[...qb.history(spy, new Date(Date.UTC(2013, 9, 7)), new Date(Date.UTC(2013, 9, 10)), Resolution.Daily)].length',
      'const x: number = 2 + 2',
      "import nope from 'surely-missing-module-xyz'; console.log(nope)", // (an unused import would be elided by the TypeScript preset)
      'x * 10',
      '',
    ].join('\n');
    const repl = qc(['research', 'Rs'], { input });
    expect(repl.code, repl.out).toBe(0);
    expect(repl.stdout).toMatch(/'SPY'|SPY/);
    expect(repl.stdout).toMatch(/\b[2-3]\b/);
    expect(repl.stdout).toMatch(/\b40\b/);
    expect(repl.out).toMatch(/surely-missing-module-xyz/); // the module error is reported and the REPL survives (x * 10 still evaluates)
    const missing = qc(['research', 'Rs', '--script', '--file', 'nope.ts']);
    expect(missing.code).toBe(1);
    expect(missing.stderr).toMatch(/does not exist/);
    fs.writeFileSync(path.join(workspace, 'Rs', 'bad.ts'), 'export default async function main(qb: QuantBook) { throw new Error("boom in script"); }\n');
    const bad = qc(['research', 'Rs', '--script', '--file', 'bad.ts']);
    expect(bad.code).toBe(1); // the process ends although the wasm runtime keeps timers alive
    expect(bad.stderr).toMatch(/boom in script/);
    expect(qc(['research', 'Rs', '--port', '9999', '--script']).stderr).toMatch(/--port is ignored/);
  });

  test('a research workbench on the full data folder: history in every form, indicators, option and future chains, fundamentals, universes, the object store', () => {
    // the workspace's sample data is SPY only: point it at the repository's data folder for this script
    const leanJson = path.join(workspace, 'lean.json');
    const original = fs.readFileSync(leanJson, 'utf8');
    fs.writeFileSync(leanJson, original.replace(/"data-folder":\s*"[^"]*"/, `"data-folder": ${JSON.stringify(dataFolder)}`));
    try {
      if (!fs.existsSync(path.join(workspace, 'Rs'))) expect(qc(['create-project', 'Rs']).code).toBe(0);
      fs.copyFileSync(path.join(testsRoot, 'fixtures', 'research-workbench.ts'), path.join(workspace, 'Rs', 'workbench.ts'));
      const r = qc(['research', 'Rs', '--script', '--file', 'workbench.ts']);
      expect(r.code, r.out).toBe(0);
      const checks = Object.fromEntries([...r.stdout.matchAll(/^check (\w+)=(.*)$/gm)].map((m) => [m[1], m[2]]));
      expect(checks).toMatchObject({
        clock: 'true liveMode=false securities=2',
        dailyBars: '5:2013-10-07..2013-10-11',
        slices: '5 keys=IBM,SPY',
        minuteBars: '30 first=2013-10-07T09:30:00.000Z close=135.96863618',
        periodsHistory: 'ok:0', // periods count back from today
        quoteHistory: 'ok:5', tickHistory: 'ok:553',
        indicatorManual: 'true 145.58',
        ibmDaily: 'ok:5', ibmMinuteNoRes: 'ok:30', ibmMinuteWholeDay: 'ok:390', spyMinuteWholeDay: 'ok:390',
        indicatorHistoryDates: 'ok:5 last=76.61', indicatorHistoryPeriods: 'ok:0', barIndicatorHistory: 'ok:5',
        optionHistory: 'ok:slices=30 withChains=30 contracts=20',
        futureHistoryNoFilter: 'ok:0', // the default contract filter is empty
        futureHistory: 'ok:slices=30 withChains=30 contracts=2',
        contractList: 'ES20Z13,ES21H14,ES20M14,ES19U14,ES19Z14',
        fundamental: 'ok:3:DataDictionary`1,DataDictionary`1',
        universeHistory: 'ok:2 days first=3 type=Fundamental',
        objectStore: 'from research contains=true',
        portfolio: 'cash=100000 invested=false',
        securityPrice: '0 hasData=false',
        orderInResearch: 'ok:Invalid',
        setStartDate: 'ok:2013-10-07',
      });
      expect(r.stdout).toContain('symbol as text SPY IBM {"value":"SPY","id":"SPY R735QTJ8XC9X","permtick":"SPY"}');
    } finally {
      fs.writeFileSync(leanJson, original);
    }
  });
});
