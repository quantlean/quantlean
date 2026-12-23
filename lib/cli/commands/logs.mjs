import fs from 'node:fs';
import path from 'node:path';
import { loadWorkspace, resolveProject, latestOutputDir } from '../workspace.mjs';

export const logsCommand = {
  name: 'logs',
  summary: 'Display the most recent backtest/live/optimization logs.',
  description: `Display the most recent backtest/live/optimization logs.

  Without --project the most recent run of the given kind across all projects of the workspace is shown.`,
  options: [
    { flags: ['--backtest'], type: 'boolean', help: 'Display the most recent backtest logs (default)' },
    { flags: ['--live'], type: 'boolean', help: 'Display the most recent live logs' },
    { flags: ['--optimization'], type: 'boolean', help: 'Display the most recent optimization logs' },
    { flags: ['--project'], metavar: 'PROJECT', help: 'The name or path of the project to get the most recent logs from' },
    { flags: ['-f', '--follow'], type: 'boolean', help: 'Update the logs in real-time while the run is active (wait for the pid file to disappear or the process to exit)' },
    { flags: ['--lean-config'], metavar: 'FILE', help: 'The Lean configuration file that should be used (defaults to the nearest lean.json)' },
    { flags: ['--verbose'], type: 'boolean', help: 'Enable debug logging' },
  ],
  async action({ options, stdout, cwd = process.cwd() }) {
    const kinds = ['backtest', 'live', 'optimization'].filter((k) => options[k]);
    if (kinds.length > 1) throw new Error('--backtest, --live and --optimization are mutually exclusive');
    const kind = kinds[0] ?? 'backtest';
    const folder = { backtest: 'backtests', live: 'live', optimization: 'optimizations' }[kind];
    const workspace = loadWorkspace({ cwd, leanConfig: options['lean-config'] });
    let runDir = null;
    if (options.project) runDir = latestOutputDir(resolveProject(options.project, { cwd }).dir, folder);
    else {
      const candidates = [];
      for (const projectDir of listProjects(workspace.dir)) {
        const latest = latestOutputDir(projectDir, folder);
        if (latest) candidates.push(latest);
      }
      candidates.sort((a, b) => path.basename(a).localeCompare(path.basename(b)));
      runDir = candidates.pop() ?? null;
    }
    if (!runDir) throw new Error(`Could not find a recent ${kind}${options.project ? ` of project '${options.project}'` : ''}`);
    const logFile = path.join(runDir, 'log.txt');
    if (!fs.existsSync(logFile)) throw new Error(`${runDir} has no log.txt`);
    let offset = 0;
    const flush = () => {
      const size = fs.statSync(logFile).size;
      if (size > offset) {
        const fd = fs.openSync(logFile, 'r');
        const buf = Buffer.alloc(size - offset);
        fs.readSync(fd, buf, 0, buf.length, offset);
        fs.closeSync(fd);
        stdout.write(buf.toString('utf8'));
        offset = size;
      }
    };
    flush();
    if (options.follow) {
      const pidFile = path.join(runDir, 'pid');
      while (fs.existsSync(pidFile) && isAlive(Number(fs.readFileSync(pidFile, 'utf8')))) {
        await new Promise((r) => setTimeout(r, 500));
        flush();
      }
      flush();
    }
    return 0;
  },
};

function isAlive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

/** folders of the workspace that hold a config.json (projects), one level deep plus nested paths with config.json */
export function listProjects(workspaceDir) {
  const out = [];
  const walk = (dir, depth) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || ['node_modules', 'data', 'storage', 'backtests', 'live', 'optimizations'].includes(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (fs.existsSync(path.join(full, 'config.json'))) out.push(full);
      else if (depth < 3) walk(full, depth + 1);
    }
  };
  walk(workspaceDir, 0);
  return out;
}
