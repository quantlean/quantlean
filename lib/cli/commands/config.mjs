import fs from 'node:fs';
import { USER_CONFIG_FILE, USER_CONFIG_KEYS, readUserConfig, writeUserConfig } from '../workspace.mjs';
import { debugLogger, verboseOption } from '../verbose.mjs';

/** reads the user config and says where it came from under --verbose */
function loadConfig(options, stdout) {
  const debug = debugLogger(options, stdout);
  const exists = fs.existsSync(USER_CONFIG_FILE);
  const config = readUserConfig();
  debug(exists ? `Read ${USER_CONFIG_FILE}: ${Object.keys(config).length} option(s) set` : `${USER_CONFIG_FILE} does not exist: no options set, defaults apply`);
  return { config, debug };
}

const knownKey = (key) => {
  if (!USER_CONFIG_KEYS[key]) throw new Error(`There doesn't exist an option with key '${key}'. Available options: ${Object.keys(USER_CONFIG_KEYS).join(', ')}`);
  return USER_CONFIG_KEYS[key];
};

export const configCommand = {
  name: 'config',
  summary: 'Configure Lean CLI options.',
  description: `Configure Lean CLI options. The options are stored in ${USER_CONFIG_FILE} and apply to every workspace.`,
  commands: [
    {
      name: 'get',
      summary: 'Get the current value of a configurable option.',
      description: 'Get the current value of a configurable option. Use "quantlean config list" to see the available options.',
      args: [{ name: 'KEY' }],
      options: [verboseOption],
      action({ args, options, stdout }) {
        const spec = knownKey(args.KEY);
        const { config, debug } = loadConfig(options, stdout);
        const value = config[args.KEY] ?? spec.default;
        debug(args.KEY in config ? `'${args.KEY}' is set in the file` : `'${args.KEY}' is not set in the file${spec.default !== undefined ? `, default '${spec.default}'` : ' and has no default'}`);
        if (value === undefined) throw new Error(`The option with key '${args.KEY}' doesn't have a value set`);
        stdout.write(`${value}\n`);
        return 0;
      },
    },
    {
      name: 'set',
      summary: 'Set a configurable option.',
      description: 'Set a configurable option. Use "quantlean config list" to see the available options.',
      args: [{ name: 'KEY' }, { name: 'VALUE' }],
      options: [verboseOption],
      action({ args, options, stdout }) {
        const spec = knownKey(args.KEY);
        if (spec.choices && !spec.choices.includes(args.VALUE)) throw new Error(`Invalid value for '${args.KEY}': one of ${spec.choices.join(', ')} expected`);
        const { config, debug } = loadConfig(options, stdout);
        debug(args.KEY in config ? `Replacing '${config[args.KEY]}' with '${args.VALUE}'` : `Setting '${args.KEY}' for the first time`);
        config[args.KEY] = args.VALUE;
        writeUserConfig(config);
        debug(`Wrote ${USER_CONFIG_FILE}`);
        stdout.write(`Successfully updated the '${args.KEY}' option to '${args.VALUE}'\n`);
        return 0;
      },
    },
    {
      name: 'unset',
      summary: 'Unset a configurable option.',
      args: [{ name: 'KEY' }],
      options: [verboseOption],
      action({ args, options, stdout }) {
        knownKey(args.KEY);
        const { config, debug } = loadConfig(options, stdout);
        debug(args.KEY in config ? `Removing '${args.KEY}' (was '${config[args.KEY]}')` : `'${args.KEY}' was not set`);
        delete config[args.KEY];
        writeUserConfig(config);
        debug(`Wrote ${USER_CONFIG_FILE}`);
        stdout.write(`Successfully unset the '${args.KEY}' option\n`);
        return 0;
      },
    },
    {
      name: 'list',
      summary: 'List the configurable options and their current values.',
      options: [verboseOption],
      action({ options, stdout }) {
        const { config } = loadConfig(options, stdout);
        const rows = Object.entries(USER_CONFIG_KEYS).map(([k, spec]) => [k, config[k] ?? spec.default ?? '<not set>', spec.description]);
        const w1 = Math.max(...rows.map((r) => r[0].length));
        const w2 = Math.max(...rows.map((r) => String(r[1]).length));
        stdout.write(`${'Key'.padEnd(w1)}  ${'Value'.padEnd(w2)}  Description\n`);
        for (const [k, v, d] of rows) stdout.write(`${k.padEnd(w1)}  ${String(v).padEnd(w2)}  ${d}\n`);
        return 0;
      },
    },
  ],
};
