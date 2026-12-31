/**
 * Declarative command line: one table of commands/options drives both parsing and the help text, which follows the
 * shape of click's output in lean-cli ("Usage: lean backtest [OPTIONS] PROJECT", an indented description, an Options
 * block with aligned columns, a Commands block for groups).
 *
 * Command: { name, aliases?, summary, description?, args?: [{ name, required?, variadic? }], options?: [Option],
 *            commands?: [Command] (group), action?(ctx) }
 * Option:  { flags: ['-d', '--detach'], metavar?: 'DIRECTORY', help, type?: 'string'|'boolean'|'int'|'float'|'choice',
 *            choices?, multiple?, nargs?, default?, envvar?, required?, hidden?, tristate? (boolean left undefined when absent) }
 * ctx:     { args: {NAME: value}, options: {name: value}, command, path: ['quantlean', 'backtest'], cli }
 */

export class UsageError extends Error {
  constructor(message, command) {
    super(message);
    this.command = command;
    this.exitCode = 2;
  }
}

export class CliExit extends Error {
  constructor(exitCode = 0, message = '') {
    super(message);
    this.exitCode = exitCode;
  }
}

const HELP_OPTION = { flags: ['--help'], help: 'Show this message and exit.', type: 'boolean', builtin: true };
const VERSION_OPTION = { flags: ['--version'], help: 'Show the version and exit.', type: 'boolean', builtin: true };

export function optionName(option) {
  const long = option.flags.find((f) => f.startsWith('--')) ?? option.flags[0];
  return option.name ?? long.replace(/^-+/, '').replace(/^no-/, '');
}

function optionMetavar(option) {
  if (option.type === 'boolean') return '';
  if (option.metavar) return option.metavar;
  if (option.type === 'choice') return `[${option.choices.join('|')}]`;
  if (option.type === 'int') return 'INTEGER';
  if (option.type === 'float') return 'FLOAT';
  return 'TEXT';
}

function flagsColumn(option) {
  const metavar = optionMetavar(option);
  const flags = option.flags.join(', ');
  if (!metavar) return flags;
  if (option.nargs && option.nargs > 1 && !metavar.includes(' ')) return `${flags} ${Array.from({ length: option.nargs }, () => metavar).join(' ')}`;
  return `${flags} ${metavar}`;
}

function wrap(text, indent, width = 100) {
  const words = text.split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    if ((line + ' ' + w).trim().length > width - indent.length && line) { lines.push(line); line = w; }
    else line = line ? `${line} ${w}` : w;
  }
  if (line) lines.push(line);
  return lines.map((l) => indent + l).join('\n');
}

export function formatHelp(command, path) {
  const isGroup = Array.isArray(command.commands) && command.commands.length > 0;
  const usageArgs = isGroup ? 'COMMAND [ARGS]...' : (command.args ?? []).map((a) => (a.variadic ? `[${a.name}]...` : a.required === false ? `[${a.name}]` : a.name)).join(' ');
  const lines = [`Usage: ${path.join(' ')} [OPTIONS]${usageArgs ? ' ' + usageArgs : ''}`, ''];
  const description = command.description ?? command.summary;
  if (description) {
    for (const paragraph of description.trim().split(/\n\s*\n/)) lines.push(wrap(paragraph.replace(/\s*\n\s*/g, ' '), '  '));
    lines.push('');
  }
  const options = [...(command.options ?? []).filter((o) => !o.hidden), ...(command.version ? [VERSION_OPTION] : []), HELP_OPTION];
  const rows = options.map((o) => [flagsColumn(o), o.help ?? '']);
  const width = Math.min(Math.max(...rows.map(([f]) => f.length)), 40);
  lines.push('Options:');
  for (const [flags, help] of rows) {
    if (flags.length > width) { lines.push(`  ${flags}`); lines.push(`  ${' '.repeat(width)}  ${help}`); }
    else lines.push(`  ${flags.padEnd(width)}  ${help}`);
  }
  if (isGroup) {
    lines.push('', 'Commands:');
    const visible = command.commands.filter((c) => !c.hidden);
    const w = Math.max(...visible.map((c) => c.name.length));
    for (const c of visible) lines.push(`  ${c.name.padEnd(w)}  ${c.summary ?? ''}`);
  }
  return lines.join('\n') + '\n';
}

function convert(option, raw, command) {
  const text = String(raw).trim();
  switch (option.type) {
    case 'int': {
      // click's INT is int(value): decimal digits with an optional sign; Number() took '' as 0, '0x10' as 16 and '1e3' as 1000
      if (!/^[+-]?\d+$/.test(text)) throw new UsageError(`Invalid value for '${option.flags.join(' / ')}': '${raw}' is not a valid integer.`, command);
      return Number(text);
    }
    case 'float': {
      const v = text === '' ? NaN : Number(text);
      if (!Number.isFinite(v)) throw new UsageError(`Invalid value for '${option.flags.join(' / ')}': '${raw}' is not a valid float.`, command);
      return v;
    }
    case 'boolean': {
      // a boolean given as text (an environment variable): click's BOOL words; anything else is an error, never a truthy string
      if (/^(1|true|t|yes|y|on)$/i.test(text)) return true;
      if (/^(0|false|f|no|n|off)$/i.test(text)) return false;
      throw new UsageError(`Invalid value for '${option.flags.join(' / ')}': '${raw}' is not a valid boolean.`, command);
    }
    case 'choice':
      if (!option.choices.includes(raw)) throw new UsageError(`Invalid value for '${option.flags.join(' / ')}': '${raw}' is not one of ${option.choices.map((c) => `'${c}'`).join(', ')}.`, command);
      return raw;
    default:
      return raw;
  }
}

/**
 * Parses argv for a (sub)command. Returns { command, path, args, options } or throws UsageError / CliExit (help, version).
 */
export function parse(root, argv, { path = [root.name], env = process.env } = {}) {
  let command = root;
  const parsedPath = [...path];
  const options = {};
  const positionals = [];
  const tokens = [...argv];
  let onlyPositionals = false;

  const allOptions = () => [...(command.options ?? []), HELP_OPTION, ...(command.version ? [VERSION_OPTION] : [])];
  const findOption = (flag) => allOptions().find((o) => o.flags.includes(flag) || (o.type === 'boolean' && flag.startsWith('--no-') && o.flags.includes('--' + flag.slice(5))));

  while (tokens.length) {
    const token = tokens.shift();
    if (!onlyPositionals && token === '--') { onlyPositionals = true; continue; }
    if (!onlyPositionals && token.startsWith('-') && token !== '-') {
      let flag = token;
      let inlineValue;
      if (flag.startsWith('--') && flag.includes('=')) [flag, inlineValue] = [flag.slice(0, flag.indexOf('=')), flag.slice(flag.indexOf('=') + 1)];
      const option = findOption(flag);
      if (!option) throw new UsageError(`No such option: ${flag}`, command);
      if (option === HELP_OPTION) throw new CliExit(0, formatHelp(command, parsedPath));
      if (option === VERSION_OPTION) throw new CliExit(0, `${root.name}, version ${root.version}\n`);
      const name = optionName(option);
      if (option.type === 'boolean') {
        // a flag takes no value: `--detach=false` used to detach (the value was dropped and the flag read as given)
        if (inlineValue !== undefined) throw new UsageError(`Option '${flag}' does not take a value.`, command);
        options[name] = !flag.startsWith('--no-'); // --foo → true, --no-foo → false (for declared --foo and declared --no-foo flags alike)
        continue;
      }
      const count = option.nargs ?? 1;
      const values = [];
      if (inlineValue !== undefined) values.push(inlineValue);
      while (values.length < count) {
        if (!tokens.length || (tokens[0].startsWith('-') && tokens[0] !== '-' && !/^-(\d|\.\d)/.test(tokens[0]))) {
          throw new UsageError(`Option '${flag}' requires ${count === 1 ? 'an argument' : `${count} arguments`}.`, command);
        }
        values.push(tokens.shift());
      }
      const value = count === 1 ? convert(option, values[0], command) : values.map((v) => convert(option, v, command));
      if (option.multiple) (options[name] ??= []).push(value);
      else options[name] = value;
      continue;
    }
    // sub command?
    if (Array.isArray(command.commands) && command.commands.length && positionals.length === 0) {
      const sub = command.commands.find((c) => c.name === token || (c.aliases ?? []).includes(token));
      if (!sub) throw new UsageError(`No such command '${token}'.`, command);
      command = sub;
      parsedPath.push(sub.name);
      continue;
    }
    positionals.push(token);
  }

  if (Array.isArray(command.commands) && command.commands.length) {
    // a group without a sub command prints its help (click behaviour)
    throw new CliExit(positionals.length ? 2 : 0, formatHelp(command, parsedPath));
  }

  // defaults, env vars, required
  for (const option of command.options ?? []) {
    const name = optionName(option);
    if (options[name] === undefined && option.envvar && env[option.envvar] !== undefined) options[name] = convert(option, env[option.envvar], command);
    if (options[name] === undefined && option.default !== undefined) options[name] = typeof option.default === 'function' ? option.default() : option.default;
    if (options[name] === undefined && option.required) throw new UsageError(`Missing option '${option.flags.join(' / ')}'.`, command);
    // boolean default: false, true for an option declared as --no-X (name X; the flag turns it off); tristate: undefined when not given
    if (options[name] === undefined && option.type === 'boolean' && !option.tristate) options[name] = option.flags.some((f) => f.startsWith('--no-'));
    if (options[name] === undefined && option.multiple) options[name] = [];
  }
  const args = {};
  const specs = command.args ?? [];
  for (const spec of specs) {
    if (spec.variadic) { args[spec.name] = positionals.splice(0); continue; }
    if (!positionals.length) {
      if (spec.required === false) continue;
      throw new UsageError(`Missing argument '${spec.name}'.`, command);
    }
    args[spec.name] = positionals.shift();
  }
  if (positionals.length) throw new UsageError(`Got unexpected extra argument${positionals.length > 1 ? 's' : ''} (${positionals.join(' ')})`, command);
  return { command, path: parsedPath, args, options };
}

/**
 * Parses and runs. Usage errors print click style ("Usage: ... Try '... --help' for help.\n\nError: ...") and exit 2.
 */
export async function run(root, argv, { stdout = process.stdout, stderr = process.stderr, env = process.env } = {}) {
  let parsed;
  try {
    parsed = parse(root, argv, { env });
  } catch (e) {
    if (e instanceof CliExit) { (e.exitCode ? stderr : stdout).write(e.message); return e.exitCode; }
    if (e instanceof UsageError) {
      const path = e.command?.__path ?? [root.name];
      stderr.write(`Usage: ${path.join(' ')} [OPTIONS]${e.command?.args?.length ? ' ' + e.command.args.map((a) => a.name).join(' ') : e.command?.commands?.length ? ' COMMAND [ARGS]...' : ''}\nTry '${path.join(' ')} --help' for help.\n\nError: ${e.message}\n`);
      return 2;
    }
    throw e;
  }
  if (typeof parsed.command.action !== 'function') { stdout.write(formatHelp(parsed.command, parsed.path)); return 0; }
  return (await parsed.command.action({ ...parsed, cli: root, stdout, stderr, env })) ?? 0;
}

/** Gives every command its full path (for usage lines in errors) */
export function annotatePaths(command, path = [command.name]) {
  command.__path = path;
  for (const sub of command.commands ?? []) annotatePaths(sub, [...path, sub.name]);
  return command;
}
