/**
 * The settings of a JavaScript brokerage as `quantlean live deploy` resolves them (lib/cli/brokerage-modules.mjs): the
 * precedence of the command line, the environment, the lean.json environment block, lean.json itself and the option's default;
 * booleans; the implicit testnet option; what is required and how a missing one is named. Pinned without a terminal (round 113).
 */
import { describe, test, expect } from 'vitest';
import { resolveBrokerageSettings, brokerageOptionFlags } from '../../lib/cli/brokerage-modules.mjs';
import { describeBrokerage, testnetOption, isTruthy, brokerageSlug, LeanBrokerage } from '../../lib/live/brokerage.mjs';

const info = {
  brokerageName: 'My Exchange',
  options: [
    { name: 'api-key', env: 'MYEX_API_KEY', secret: true, help: 'API key' },
    { name: 'api-secret', env: 'MYEX_API_SECRET', secret: true },
    { name: 'poll-ms', default: '2000', help: 'How often' },
    { name: 'verbose-wire', type: 'boolean', default: 'false' },
    { name: 'note', required: false },
    { name: 'region', configKey: 'myex-region-override', default: 'eu' },
  ],
};
const resolve = (over = {}) => resolveBrokerageSettings(info, { options: {}, env: {}, leanConfig: {}, environment: 'live-paper', interactive: false, ...over });

describe('brokerage settings (round 113)', () => {
  test('precedence: the command line over the environment over the lean.json environment block over lean.json over the default', async () => {
    const leanConfig = {
      'my-exchange-api-key': 'from-lean-json', 'my-exchange-api-secret': 'secret-lean-json', 'my-exchange-poll-ms': '500',
      environments: { 'live-paper': { 'my-exchange-api-key': 'from-env-block' } },
    };
    expect(await resolve({ leanConfig })).toEqual({ 'api-key': 'from-env-block', 'api-secret': 'secret-lean-json', 'poll-ms': '500', 'verbose-wire': 'false', region: 'eu' });
    expect((await resolve({ leanConfig, env: { MYEX_API_KEY: 'from-env' } }))['api-key']).toBe('from-env');
    expect((await resolve({ leanConfig, env: { MYEX_API_KEY: 'from-env' }, options: { 'api-key': 'from-cli' } }))['api-key']).toBe('from-cli');
    // another environment block does not apply; a configKey of the option replaces the slug-name key
    expect((await resolve({ leanConfig: { ...leanConfig, 'myex-region-override': 'us' }, environment: 'other' }))['api-key']).toBe('from-lean-json');
    expect((await resolve({ leanConfig: { ...leanConfig, 'myex-region-override': 'us' } })).region).toBe('us');
  });

  test('every value is a string; a missing required setting names the flag, the environment variable and the lean.json key; an optional one is left out', async () => {
    const settings = await resolve({ options: { 'api-key': 'k', 'api-secret': 's', 'poll-ms': 750 } });
    expect(settings['poll-ms']).toBe('750');
    expect('note' in settings).toBe(false);
    await expect(resolve({ options: { 'api-key': 'k' } })).rejects.toThrow(/Missing setting 'api-secret' of My Exchange: pass --api-secret, set MYEX_API_SECRET or add "my-exchange-api-secret" to lean.json/);
    await expect(resolve({})).rejects.toThrow(/Missing setting 'api-key'/);
  });

  test('booleans: true/false/1/0/yes/no/on/off in any case become "true" or "false", anything else is refused by name', async () => {
    const base = { 'api-key': 'k', 'api-secret': 's' };
    for (const [given, expected] of [['true', 'true'], ['YES', 'true'], ['1', 'true'], ['on', 'true'], [true, 'true'], ['false', 'false'], ['0', 'false'], ['Off', 'false'], [false, 'false']]) {
      expect((await resolve({ options: { ...base, 'verbose-wire': given } }))['verbose-wire'], String(given)).toBe(expected);
    }
    await expect(resolve({ options: { ...base, 'verbose-wire': 'maybe' } })).rejects.toThrow(/Setting 'verbose-wire' of My Exchange must be true or false, got 'maybe'/);
    expect((await resolve({ options: base, env: { } }))['verbose-wire']).toBe('false'); // the default
  });

  test('the implicit testnet option of a class with static testnet = true: --testnet, MY_EXCHANGE_TESTNET, my-exchange-testnet, false by default; a class that declares its own keeps it', async () => {
    class Venue extends LeanBrokerage { static brokerageName = 'My Exchange'; static testnet = true; static options = info.options; }
    const described = describeBrokerage(Venue);
    expect(described.testnet).toBe(true);
    const testnet = described.options.find((o) => o.name === 'testnet');
    expect(testnet).toEqual(testnetOption('My Exchange'));
    expect(testnet).toMatchObject({ type: 'boolean', flag: '--testnet', env: 'MY_EXCHANGE_TESTNET', configKey: 'my-exchange-testnet', default: 'false', required: false, implicit: true });
    const settings = (over) => resolveBrokerageSettings(described, { options: { 'api-key': 'k', 'api-secret': 's' }, env: {}, leanConfig: {}, interactive: false, ...over });
    expect((await settings({})).testnet).toBe('false');
    expect((await settings({ env: { MY_EXCHANGE_TESTNET: 'yes' } })).testnet).toBe('true');
    expect((await settings({ leanConfig: { 'my-exchange-testnet': true } })).testnet).toBe('true');
    expect((await settings({ options: { 'api-key': 'k', 'api-secret': 's', testnet: false }, env: { MY_EXCHANGE_TESTNET: 'yes' } })).testnet).toBe('false');
    class Own extends LeanBrokerage { static brokerageName = 'Own'; static testnet = true; static options = [{ name: 'testnet', type: 'boolean', default: 'true', help: 'mine' }]; }
    expect(describeBrokerage(Own).options).toHaveLength(1);
    expect(describeBrokerage(Own).options[0].help).toBe('mine');
    class Plain extends LeanBrokerage { static brokerageName = 'Plain'; }
    expect(describeBrokerage(Plain).options).toEqual([]);
    expect(describeBrokerage(Plain).testnet).toBe(false);
  });

  test('brokerageOptionFlags: one CLI option per setting, a boolean is tristate, choices are honoured, the help names the environment variable', () => {
    const flags = brokerageOptionFlags({ brokerageName: 'X', options: [...info.options, { name: 'mode', choices: ['a', 'b'], help: 'Mode' }, testnetOption('X')] });
    expect(flags.map((f) => f.flags[0])).toEqual(['--api-key', '--api-secret', '--poll-ms', '--verbose-wire', '--note', '--region', '--mode', '--testnet']);
    expect(flags[0]).toMatchObject({ metavar: 'TEXT', help: 'API key [env: MYEX_API_KEY]' });
    expect(flags[1].help).toBe("X setting 'api-secret' [env: MYEX_API_SECRET]");
    expect(flags[3]).toMatchObject({ type: 'boolean', tristate: true });
    expect(flags[6]).toMatchObject({ type: 'choice', choices: ['a', 'b'] });
    expect(flags[7]).toMatchObject({ flags: ['--testnet'], type: 'boolean', tristate: true });
    expect(brokerageOptionFlags(null)).toEqual([]);
  });

  test('isTruthy and brokerageSlug', () => {
    expect(['true', 'TRUE', '1', 'yes', 'on', ' on ', true, 1].map(isTruthy)).toEqual([true, true, true, true, true, true, true, true]);
    expect(['false', '0', 'no', 'off', '', undefined, null, 'maybe', 0, 2].map(isTruthy)).toEqual([false, false, false, false, false, false, false, false, false, false]);
    expect(brokerageSlug('Sim Exchange')).toBe('sim-exchange');
    expect(brokerageSlug('  REST  Exchange (v2)! ')).toBe('rest-exchange-v2');
    expect(brokerageSlug('Coinbase')).toBe('coinbase');
  });
});
