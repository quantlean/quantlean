import { describe, test, expect } from 'vitest';
import { parse, run, formatHelp, annotatePaths, UsageError, CliExit } from '../../lib/cli/args.mjs';

const cli = () => annotatePaths({
  name: 'tool',
  version: '1.2.3',
  summary: 'Tool summary.',
  commands: [
    {
      name: 'backtest',
      summary: 'Run a backtest.',
      args: [{ name: 'PROJECT' }],
      options: [
        { flags: ['--output'], metavar: 'DIRECTORY', help: 'Where' },
        { flags: ['-d', '--detach'], type: 'boolean', help: 'Detach' },
        { flags: ['--parameter'], metavar: 'NAME VALUE', nargs: 2, multiple: true, help: 'Param' },
        { flags: ['--debug'], type: 'choice', choices: ['inspector'], help: 'Debug' },
        { flags: ['--jobs'], type: 'int', default: 2, envvar: 'TOOL_JOBS', help: 'Jobs' },
      ],
      action: (ctx) => ctx,
    },
    { name: 'config', summary: 'Config.', commands: [{ name: 'get', summary: 'Get.', args: [{ name: 'KEY' }], action: (ctx) => ctx }] },
  ],
});

const capture = () => { const chunks = []; return { write: (s) => chunks.push(s), text: () => chunks.join('') }; };

describe('declarative argument parser (click shaped)', () => {
  test('parses positionals, repeated nargs options, booleans, --opt=value and env defaults', () => {
    const r = parse(cli(), ['backtest', 'My Project', '--parameter', 'a', '1', '--parameter', 'b', '2', '-d', '--output=out', '--debug', 'inspector'], { env: { TOOL_JOBS: '7' } });
    expect(r.path).toEqual(['tool', 'backtest']);
    expect(r.args).toEqual({ PROJECT: 'My Project' });
    expect(r.options).toEqual({ output: 'out', detach: true, parameter: [['a', '1'], ['b', '2']], debug: 'inspector', jobs: 7 });
  });

  test('defaults apply when neither flag nor env is given', () => {
    const r = parse(cli(), ['backtest', 'p'], { env: {} });
    expect(r.options.jobs).toBe(2);
    expect(r.options.detach).toBe(false);
    expect(r.options.parameter).toEqual([]);
  });

  test('usage errors: missing argument, unknown option, bad choice, bad int, missing nargs', () => {
    expect(() => parse(cli(), ['backtest'], { env: {} })).toThrow(UsageError);
    expect(() => parse(cli(), ['backtest', 'p', '--nope'], { env: {} })).toThrow(/No such option: --nope/);
    expect(() => parse(cli(), ['backtest', 'p', '--debug', 'gdb'], { env: {} })).toThrow(/not one of 'inspector'/);
    expect(() => parse(cli(), ['backtest', 'p', '--jobs', 'x'], { env: {} })).toThrow(/not a valid integer/);
    expect(() => parse(cli(), ['backtest', 'p', '--parameter', 'a'], { env: {} })).toThrow(/requires 2 arguments/);
    expect(() => parse(cli(), ['backtest', 'p', 'extra'], { env: {} })).toThrow(/unexpected extra argument/);
    expect(() => parse(cli(), ['nope'], { env: {} })).toThrow(/No such command 'nope'/);
  });

  test('--help / --version raise CliExit with the text; a group without a sub command shows its help', () => {
    expect(() => parse(cli(), ['--version'])).toThrow(CliExit);
    try { parse(cli(), ['backtest', '--help']); } catch (e) { expect(e.exitCode).toBe(0); expect(e.message).toMatch(/^Usage: tool backtest \[OPTIONS\] PROJECT/); }
    try { parse(cli(), ['config']); } catch (e) { expect(e.exitCode).toBe(0); expect(e.message).toMatch(/Commands:\n  get  Get\./); }
  });

  test('help text has the click layout: Usage, description, Options with aligned columns, Commands', () => {
    const text = formatHelp(cli(), ['tool']);
    expect(text).toBe(`Usage: tool [OPTIONS] COMMAND [ARGS]...

  Tool summary.

Options:
  --version  Show the version and exit.
  --help     Show this message and exit.

Commands:
  backtest  Run a backtest.
  config    Config.
`);
    const sub = formatHelp(cli().commands[0], ['tool', 'backtest']);
    expect(sub).toContain('  --parameter NAME VALUE  Param');
    expect(sub).toContain('  -d, --detach            Detach');
    expect(sub).toContain('  --debug [inspector]     Debug');
    expect(sub).toContain('  --jobs INTEGER          Jobs');
  });

  test('run(): usage error output and exit code 2, help exit 0, action result', async () => {
    const out = capture(); const err = capture();
    expect(await run(cli(), ['backtest'], { stdout: out, stderr: err, env: {} })).toBe(2);
    expect(err.text()).toBe("Usage: tool backtest [OPTIONS] PROJECT\nTry 'tool backtest --help' for help.\n\nError: Missing argument 'PROJECT'.\n");
    const out2 = capture();
    expect(await run(cli(), ['--help'], { stdout: out2, stderr: err, env: {} })).toBe(0);
    expect(out2.text()).toMatch(/^Usage: tool/);
    const ctx = await run(cli(), ['config', 'get', 'k'], { stdout: out, stderr: err, env: {} });
    expect(ctx.args).toEqual({ KEY: 'k' });
  });
});

describe('click semantics the parser skipped (audit of 2026-12-31)', () => {
  const tool = () => annotatePaths({
    name: 'tool',
    commands: [{
      name: 'run', summary: 'Run.', args: [{ name: 'P' }],
      options: [
        { flags: ['-d', '--detach'], type: 'boolean', help: 'Detach' },
        { flags: ['--testnet'], type: 'boolean', envvar: 'TOOL_TESTNET', help: 'Testnet' },
        { flags: ['--retries'], type: 'int', default: 3, envvar: 'TOOL_RETRIES', help: 'Retries' },
        { flags: ['--price'], type: 'float', help: 'Price' },
      ],
      action: (ctx) => ctx,
    }],
  });

  test('a value on a boolean flag is an error, not silently true (--detach=false used to detach)', () => {
    expect(() => parse(tool(), ['run', 'p', '--detach=false'], { env: {} })).toThrow(/Option '--detach' does not take a value/);
    expect(parse(tool(), ['run', 'p', '--detach'], { env: {} }).options.detach).toBe(true);
  });

  test('INTEGER is a decimal integer: the empty string, hex, exponents, fractions and words are refused (they used to pass through Number())', () => {
    for (const raw of ['', '0x10', '1e3', '2.5', 'abc', 'Infinity']) expect(() => parse(tool(), ['run', 'p', '--retries', raw], { env: {} }), raw).toThrow(/not a valid integer/);
    expect(parse(tool(), ['run', 'p', '--retries', ' 7 '], { env: {} }).options.retries).toBe(7);
    expect(parse(tool(), ['run', 'p', '--retries', '-1'], { env: {} }).options.retries).toBe(-1);
    expect(() => parse(tool(), ['run', 'p'], { env: { TOOL_RETRIES: '' } })).toThrow(/not a valid integer/);
  });

  test('FLOAT refuses the empty string and words; a negative fraction without a leading digit is a value, not a flag', () => {
    for (const raw of ['', 'NaN', 'abc']) expect(() => parse(tool(), ['run', 'p', '--price', raw], { env: {} }), raw).toThrow(/not a valid float/);
    expect(parse(tool(), ['run', 'p', '--price', '-.5'], { env: {} }).options.price).toBe(-0.5);
    expect(parse(tool(), ['run', 'p', '--price', '-0.5'], { env: {} }).options.price).toBe(-0.5);
  });

  test('a boolean option read from the environment is a boolean: TOOL_TESTNET=false is false, not the truthy string "false"', () => {
    expect(parse(tool(), ['run', 'p'], { env: { TOOL_TESTNET: 'false' } }).options.testnet).toBe(false);
    expect(parse(tool(), ['run', 'p'], { env: { TOOL_TESTNET: '0' } }).options.testnet).toBe(false);
    expect(parse(tool(), ['run', 'p'], { env: { TOOL_TESTNET: 'true' } }).options.testnet).toBe(true);
    expect(parse(tool(), ['run', 'p'], { env: { TOOL_TESTNET: 'yes' } }).options.testnet).toBe(true);
    expect(() => parse(tool(), ['run', 'p'], { env: { TOOL_TESTNET: 'maybe' } })).toThrow(/not a valid boolean/);
  });
});
