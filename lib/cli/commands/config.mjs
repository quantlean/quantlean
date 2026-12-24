import { USER_CONFIG_FILE, USER_CONFIG_KEYS, readUserConfig, writeUserConfig } from '../workspace.mjs';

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
      action({ args, stdout }) {
        const spec = knownKey(args.KEY);
        const value = readUserConfig()[args.KEY] ?? spec.default;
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
      action({ args, stdout }) {
        const spec = knownKey(args.KEY);
        if (spec.choices && !spec.choices.includes(args.VALUE)) throw new Error(`Invalid value for '${args.KEY}': one of ${spec.choices.join(', ')} expected`);
        const config = readUserConfig();
        config[args.KEY] = args.VALUE;
        writeUserConfig(config);
        stdout.write(`Successfully updated the '${args.KEY}' option to '${args.VALUE}'\n`);
        return 0;
      },
    },
    {
      name: 'unset',
      summary: 'Unset a configurable option.',
      args: [{ name: 'KEY' }],
      action({ args, stdout }) {
        knownKey(args.KEY);
        const config = readUserConfig();
        delete config[args.KEY];
        writeUserConfig(config);
        stdout.write(`Successfully unset the '${args.KEY}' option\n`);
        return 0;
      },
    },
    {
      name: 'list',
      summary: 'List the configurable options and their current values.',
      action({ stdout }) {
        const config = readUserConfig();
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
