/**
 * Brokerage modules for `quantlean live deploy --brokerage <name|module>` (PLAN §7.2 "static options → dynamic CLI flags").
 * A brokerage is a TS/JS module exporting a class extending LeanBrokerage (quantlean/live). It is found by path, by
 * `modules/<spec>.brokerage.{ts,js}` / `modules/<spec>.{ts,js}` in the project then the workspace, or by its
 * `static brokerageName` among modules/*.brokerage.* of both. Its `static options` become flags of `live deploy`;
 * each value is resolved flag → env → lean.json (the selected environment block, then the top level) → default → interactive prompt.
 * A class with `static testnet = true` gets the implicit boolean setting `testnet` (--testnet, <SLUG>_TESTNET, "<slug>-testnet").
 */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { ClientLoader } from '../loader/client-loader.mjs';
import { LIVE_ALIASES } from '../../lib/live/exports.mjs';
import { pickBrokerageClass, describeBrokerage, isPaperBrokerage, isTruthy, brokerageSlug } from '../../lib/live/brokerage.mjs';
import { resolveModulePath, looksLikePath } from '../loader/resolve.mjs';



const tryFile = (p) => resolveModulePath(p);

function listBrokerageModules(dirs) {
  const files = [];
  for (const dir of dirs) {
    const modules = path.join(dir, 'modules');
    if (!fs.existsSync(modules)) continue;
    for (const name of fs.readdirSync(modules).sort()) {
      if (/\.brokerage\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(name)) files.push(path.join(modules, name));
    }
  }
  return files;
}

/**
 * @returns {{ file: string, cls: Function, info: ReturnType<typeof describeBrokerage> } | null} null for the paper brokerage
 */
export function resolveBrokerage(spec, { projectDir, workspaceDir, cwd = process.cwd() }) {
  if (!spec || isPaperBrokerage(spec)) return null;
  const loader = new ClientLoader({ projectDir: projectDir ?? cwd, workspaceDir, library: {}, aliases: { ...LIVE_ALIASES } });
  const load = (file) => {
    const cls = pickBrokerageClass(loader.loadFile(file), file);
    return { file, cls, info: describeBrokerage(cls) };
  };
  const bases = [projectDir, workspaceDir].filter(Boolean);
  if (looksLikePath(spec)) {
    for (const base of [cwd, ...bases]) {
      const hit = tryFile(path.resolve(base, spec));
      if (hit) return load(hit);
    }
    throw new Error(`Cannot find the brokerage module '${spec}'`);
  }
  for (const base of bases) {
    const hit = tryFile(path.join(base, 'modules', `${spec}.brokerage`)) ?? tryFile(path.join(base, 'modules', spec));
    if (hit) return load(hit);
  }
  const wanted = spec.trim().toLowerCase();
  const errors = [];
  for (const file of listBrokerageModules(bases)) {
    try {
      const resolved = load(file);
      if (String(resolved.info.brokerageName).toLowerCase() === wanted) return resolved;
    } catch (e) { errors.push(`${file}: ${e.message}`); }
  }
  const known = ['Paper Trading'];
  for (const file of listBrokerageModules(bases)) { try { known.push(load(file).info.brokerageName); } catch {} }
  throw new Error(`Unknown brokerage '${spec}'. Available: ${[...new Set(known)].join(', ')}${errors.length ? `\n${errors.join('\n')}` : ''} (a brokerage is modules/<name>.brokerage.ts in the project or the workspace, see docs/10-brokerage.md)`);
}

/** CLI option definitions of a brokerage's `static options` */
export function brokerageOptionFlags(info) {
  return (info?.options ?? []).map((o) => ({
    flags: [o.flag ?? `--${o.name}`],
    ...(o.type === 'boolean' ? { type: 'boolean', tristate: true } : { metavar: o.metavar ?? 'TEXT' }),
    help: `${o.help ?? `${info.brokerageName} setting '${o.name}'`}${o.env ? ` [env: ${o.env}]` : ''}`,
    ...(o.choices && o.type !== 'boolean' ? { type: 'choice', choices: o.choices } : {}),
    brokerageOption: o,
  }));
}

/**
 * Settings of a brokerage from the parsed options, the environment, lean.json and (TTY) prompts.
 * @returns {Promise<Record<string, string>>}
 */
export async function resolveBrokerageSettings(info, { options, env = process.env, leanConfig = {}, environment, interactive = process.stdin.isTTY && process.stdout.isTTY, stdout = process.stdout }) {
  const settings = {};
  const envBlock = leanConfig.environments?.[environment] ?? {};
  const slug = brokerageSlug(info.brokerageName);
  for (const o of info.options ?? []) {
    const configKey = o.configKey ?? `${slug}-${o.name}`;
    const boolean = o.type === 'boolean';
    let value = options?.[o.name];
    if (value === undefined && o.env && env[o.env] !== undefined) value = env[o.env];
    if (value === undefined && envBlock[configKey] !== undefined) value = envBlock[configKey];
    if (value === undefined && leanConfig[configKey] !== undefined) value = leanConfig[configKey];
    if (value === undefined && o.default !== undefined) value = o.default;
    if (boolean) {
      if (value !== undefined && !/^(true|false|1|0|yes|no|on|off)$/i.test(String(value).trim())) throw new Error(`Setting '${o.name}' of ${info.brokerageName} must be true or false, got '${value}'`);
      value = isTruthy(value) ? 'true' : 'false';
    }
    if (value === undefined && !boolean && o.required !== false && interactive) value = await prompt(`${o.prompt ?? o.help ?? o.name}: `, { secret: !!o.secret, stdout });
    if (value === undefined && o.required !== false) {
      throw new Error(`Missing setting '${o.name}' of ${info.brokerageName}: pass --${o.name}${o.env ? `, set ${o.env}` : ''} or add "${configKey}" to lean.json`);
    }
    if (value !== undefined) settings[o.name] = String(value);
  }
  return settings;
}

export function prompt(question, { secret = false, stdout = process.stdout } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: stdout, terminal: true });
    if (secret) {
      const write = rl._writeToOutput.bind(rl);
      rl._writeToOutput = (s) => { if (s.includes(question)) write(question); };
    }
    rl.question(question, (answer) => { rl.close(); if (secret) stdout.write('\n'); resolve(answer.trim()); });
  });
}

/**
 * Pre-scan of argv for `live deploy ... --brokerage X PROJECT`: used to add the brokerage's flags before parsing. The options
 * of `live deploy` itself are known (`booleanFlags`: the ones that take no value); an unknown flag is a brokerage option,
 * which may take a value or not, so the token after it is kept as a candidate for the project next to the first positional
 * (`projects`, in order): `--testnet PROJECT` used to swallow the project, and the brokerage's flags were never added
 */
export function scanLiveDeployArgv(argv, { booleanFlags = [] } = {}) {
  const i = argv.indexOf('live');
  if (i < 0 || argv[i + 1] !== 'deploy') return null;
  let brokerage = null;
  let leanConfig = null;
  const positionals = [];
  const maybeValues = [];
  const booleans = new Set(['-d', '--detach', '--verbose', '--help', ...booleanFlags]);
  const rest = argv.slice(i + 2);
  for (let k = 0; k < rest.length; k++) {
    const tok = rest[k];
    if (tok === '--brokerage') brokerage = rest[++k];
    else if (tok.startsWith('--brokerage=')) brokerage = tok.slice('--brokerage='.length);
    else if (tok === '--lean-config') leanConfig = rest[++k];
    else if (tok.startsWith('--lean-config=')) leanConfig = tok.slice('--lean-config='.length);
    else if (tok === '--') { positionals.push(...rest.slice(k + 1)); break; }
    else if (tok.startsWith('-')) {
      if (booleans.has(tok) || tok.startsWith('--no-') || tok.includes('=')) continue;
      // an option with a value, or a boolean of the brokerage followed by the project: the next token is consumed either way,
      // and kept as a candidate (a value that is not a project is told apart by the caller)
      const next = rest[k + 1];
      if (next !== undefined && !next.startsWith('-')) { maybeValues.push(next); k++; }
    }
    else positionals.push(tok);
  }
  const projects = [...positionals, ...maybeValues];
  return { brokerage, project: projects[0] ?? null, projects, leanConfig };
}
