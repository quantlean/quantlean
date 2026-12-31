import fs from 'node:fs';
import path from 'node:path';
import { loadWorkspace, resolveProject, latestOutputDir, projectOutputRoot, readUserConfig } from '../workspace.mjs';
import { debugLogger, verboseOption } from '../verbose.mjs';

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
    verboseOption,
  ],
  async action({ options, stdout, cwd = process.cwd() }) {
    const debug = debugLogger(options, stdout);
    const kinds = ['backtest', 'live', 'optimization'].filter((k) => options[k]);
    if (kinds.length > 1) throw new Error('--backtest, --live and --optimization are mutually exclusive');
    const kind = kinds[0] ?? 'backtest';
    const folder = { backtest: 'backtests', live: 'live', optimization: 'optimizations' }[kind];
    const workspace = loadWorkspace({ cwd, leanConfig: options['lean-config'] });
    // the runs are read from where the commands wrote them: PROJECT/<kind>, or <default-output-folder>/PROJECT/<kind> (round 110)
    const userConfig = readUserConfig();
    const runsRoot = (project) => projectOutputRoot(project, userConfig);
    debug(`Using the Lean configuration file ${workspace.file}; looking for the latest ${kind} (${folder}/ folders${userConfig['default-output-folder'] ? ` under ${path.resolve(String(userConfig['default-output-folder']))}` : ''})`);
    let runDir = null;
    if (options.project) {
      const project = resolveProject(options.project, { cwd });
      runDir = latestOutputDir(runsRoot(project), folder);
      debug(`Project '${options.project}' resolved to ${project.dir}: latest run ${runDir ?? 'none'}`);
    } else {
      const candidates = [];
      const projects = listProjects(workspace.dir);
      for (const projectDir of projects) {
        const latest = latestOutputDir(runsRoot({ dir: projectDir, name: path.basename(projectDir) }), folder);
        debug(`${projectDir}: ${latest ? `latest ${kind} ${path.basename(latest)}` : `no ${folder}/ runs`}`);
        if (latest) candidates.push(latest);
      }
      candidates.sort((a, b) => path.basename(a).localeCompare(path.basename(b)));
      runDir = candidates.pop() ?? null;
      debug(`${projects.length} project(s) scanned, ${candidates.length + (runDir ? 1 : 0)} with runs; newest by timestamp: ${runDir ?? 'none'}`);
    }
    if (!runDir) throw new Error(`Could not find a recent ${kind}${options.project ? ` of project '${options.project}'` : ''}`);
    const logFile = path.join(runDir, 'log.txt');
    if (!fs.existsSync(logFile)) throw new Error(`${runDir} has no log.txt`);
    debug(`Reading ${logFile} (${fs.statSync(logFile).size} bytes)`);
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
      const pid = fs.existsSync(pidFile) ? Number(fs.readFileSync(pidFile, 'utf8')) : null;
      debug(pid ? `--follow: polling ${logFile} every 500 ms while process ${pid} (${pidFile}) is alive` : `--follow: no pid file in ${runDir}, the run is not active`);
      let polls = 0;
      while (fs.existsSync(pidFile) && isAlive(Number(fs.readFileSync(pidFile, 'utf8')))) {
        await new Promise((r) => setTimeout(r, 500));
        polls++;
        flush();
      }
      flush();
      if (pid) debug(`--follow: the run ended after ${polls} poll(s), ${offset} bytes shown`);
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
