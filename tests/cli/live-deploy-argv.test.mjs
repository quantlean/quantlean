/**
 * The pre-scan of `live deploy` argv that finds the brokerage and the project before the brokerage's own flags are known
 * (lib/cli/brokerage-modules.mjs scanLiveDeployArgv): what it must tell apart without the option table of the brokerage.
 */
import { describe, test, expect } from 'vitest';
import { scanLiveDeployArgv } from '../../lib/cli/brokerage-modules.mjs';

const booleanFlags = ['--verbose', '-d', '--detach', '--testnet'];

describe('live deploy argv pre-scan', () => {
  test('the project after the brokerage and its options', () => {
    const scan = scanLiveDeployArgv(['live', 'deploy', '--brokerage', 'Sim Exchange', '--sim-api-key', 'demo', 'SimLive'], { booleanFlags });
    expect(scan.brokerage).toBe('Sim Exchange');
    expect(scan.project).toBe('SimLive');
    expect(scan.projects).toEqual(['SimLive', 'demo']);
  });

  test('--brokerage=X and --lean-config=FILE forms', () => {
    const scan = scanLiveDeployArgv(['live', 'deploy', 'P', '--brokerage=X', '--lean-config=ws/lean.json'], { booleanFlags });
    expect(scan).toEqual({ brokerage: 'X', project: 'P', projects: ['P'], leanConfig: 'ws/lean.json' });
  });

  test('review of round 110: a boolean of live deploy before the project does not swallow it (--testnet PROJECT)', () => {
    // before: `--testnet` was taken for an option with a value, MyProject for that value, and no project was found: the
    // brokerage's flags were not added and the parser refused the first of them ("No such option")
    const scan = scanLiveDeployArgv(['live', 'deploy', '--brokerage', 'X', '--testnet', 'MyProject'], { booleanFlags });
    expect(scan.project).toBe('MyProject');
    const verbose = scanLiveDeployArgv(['live', 'deploy', '--brokerage', 'X', '--api-key', 'K', '--verbose', '--testnet', 'MyProject'], { booleanFlags });
    expect(verbose.project).toBe('MyProject');
    expect(verbose.projects).toEqual(['MyProject', 'K']);
  });

  test('a boolean of the brokerage before the project: the project is among the candidates, after the positionals', () => {
    // `--sandbox` is a boolean the brokerage declares, unknown to the scan: the token after it is kept as a candidate
    const scan = scanLiveDeployArgv(['live', 'deploy', '--brokerage', 'X', '--sandbox', 'MyProject'], { booleanFlags });
    expect(scan.projects).toEqual(['MyProject']);
    const withValue = scanLiveDeployArgv(['live', 'deploy', '--brokerage', 'X', '--api-key', 'K', '--sandbox', 'MyProject'], { booleanFlags });
    expect(withValue.projects).toEqual(['K', 'MyProject']);
  });

  test('--no-X flags and --flag=value forms take no token; -- ends the options', () => {
    const scan = scanLiveDeployArgv(['live', 'deploy', '--brokerage', 'X', '--no-testnet', '--api-key=K', '--', 'MyProject'], { booleanFlags });
    expect(scan.projects).toEqual(['MyProject']);
  });

  test('not a live deploy command', () => {
    expect(scanLiveDeployArgv(['backtest', 'P'])).toBeNull();
    expect(scanLiveDeployArgv(['live', 'stop', 'P'])).toBeNull();
  });
});
