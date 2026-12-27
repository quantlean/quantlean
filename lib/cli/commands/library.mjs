/**
 * quantlean library add|remove: npm packages (or local library folders) as dependencies of a project. The project gets a
 * package.json; the ClientLoader resolves `require`/`import` of a strategy from the project's node_modules.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { resolveProject } from '../workspace.mjs';
import { debugLogger, verboseOption } from '../verbose.mjs';

const noDebug = debugLogger({}, null);

/**
 * npm as Node runs it: the npm-cli.js of the npm that started this process (npm_execpath, set by npm run/npx) or of the Node
 * installation, through process.execPath. On Windows spawning "npm.cmd" without a shell is refused by Node (EINVAL) and a
 * shell would re-parse the arguments; a plain "npm" on PATH is the fallback elsewhere.
 */
function npmInvocation() {
  const candidates = [process.env.npm_execpath];
  const nodeDir = path.dirname(process.execPath);
  candidates.push(path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'), path.join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'));
  for (const candidate of candidates) {
    if (candidate && /npm-cli\.js$|npm-cli\.cjs$/.test(candidate) && fs.existsSync(candidate)) return { command: process.execPath, prefix: [candidate], label: `node ${candidate}` };
  }
  const command = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  return { command, prefix: [], label: command, shell: process.platform === 'win32' };
}
const npm = npmInvocation();
const npmCommand = npm.label;

function runNpm(args, options) {
  return spawnSync(npm.command, [...npm.prefix, ...args], { ...options, shell: npm.shell ?? false });
}

export function readProjectPackage(projectDir, projectName) {
  const file = path.join(projectDir, 'package.json');
  if (fs.existsSync(file)) return { file, pkg: JSON.parse(fs.readFileSync(file, 'utf8')), created: false };
  const name = projectName.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'project';
  return { file, pkg: { name, version: '1.0.0', private: true, type: 'module', description: 'quantlean project dependencies', dependencies: {} }, created: true };
}

export function writeProjectPackage(file, pkg) {
  fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n');
}

/** `npm view NAME version` for the latest version (no pre-releases) */
export function latestVersion(name, { cwd, env = process.env, debug = () => {} } = {}) {
  debug(`Running ${npmCommand} view ${name} version --json`);
  const r = runNpm(['view', name, 'version', '--json'], { cwd, env, encoding: 'utf8', timeout: 120_000 });
  debug(`npm view exited with ${r.status}: ${(r.stdout || r.stderr || '').trim().split('\n').pop() ?? ''}`);
  if (r.status !== 0) {
    const text = `${r.stdout}\n${r.stderr}`;
    if (/E404|Not found|404/.test(text)) throw new Error(`npm does not have a package named ${name}`);
    throw new Error(`The npm registry is not responding: ${text.trim().split('\n').pop()}`);
  }
  const value = JSON.parse(r.stdout.trim() || '""');
  return Array.isArray(value) ? value[value.length - 1] : value;
}

function isLibraryFolder(spec, cwd) {
  const dir = path.resolve(cwd, spec);
  return fs.existsSync(dir) && fs.statSync(dir).isDirectory() && (fs.existsSync(path.join(dir, 'package.json')) || fs.existsSync(path.join(dir, 'main.ts')) || fs.existsSync(path.join(dir, 'index.ts')));
}

function npmInstall(projectDir, stdout, stderr, env, debug = () => {}) {
  stdout.write(`Installing packages in '${projectDir}'\n`);
  const npmArgs = ['install', '--no-fund', '--no-audit', '--loglevel', debug === noDebug ? 'error' : 'notice'];
  debug(`Running ${npmCommand} ${npmArgs.join(' ')} in ${projectDir}`);
  const started = Date.now();
  const r = runNpm(npmArgs, { cwd: projectDir, env, encoding: 'utf8', timeout: 10 * 60 * 1000 });
  debug(`npm install exited with ${r.status} after ${((Date.now() - started) / 1000).toFixed(1)} s`);
  if (r.stdout) stdout.write(r.stdout);
  if (r.stderr) stderr.write(r.stderr);
  if (r.status !== 0) throw new Error('Something went wrong while installing packages, see the logs above for more information');
}

const addCommand = {
  name: 'add',
  summary: 'Add a custom library (npm package or local folder) to a project.',
  description: `Add a custom library to a project.

  PROJECT must be the path to the project directory.

  NAME is an npm package name (optionally scoped) or the path to a local library folder (a folder with package.json, main.ts
  or index.ts), which is added as a "file:" dependency. The library is written to the project's package.json (created when
  missing) and installed with npm unless --no-local is given. Strategies then import it as usual:
  import ms from 'ms'

  Examples:
  $ quantlean library add "My Project" technicalindicators
  $ quantlean library add "My Project" ms --version 2.1.3
  $ quantlean library add "My Project" ./Library/MyUtils`,
  args: [{ name: 'PROJECT' }, { name: 'NAME' }],
  options: [
    { flags: ['--version'], metavar: 'TEXT', help: 'The version of the library to add (defaults to the latest version)' },
    { flags: ['--no-local'], type: 'boolean', help: 'Skip making changes to your local environment (no npm install)' },
    verboseOption,
  ],
  action({ args, options, stdout, stderr, cwd = process.cwd(), env = process.env }) {
    const debug = options.verbose ? debugLogger(options, stdout) : noDebug;
    const project = resolveProject(args.PROJECT, { cwd });
    if (!fs.existsSync(project.configFile)) throw new Error(`${project.dir} is not a quantlean project (no config.json)`);
    debug(`Project '${project.name}' resolved to ${project.dir} (entry ${project.entry})`);
    const { file, pkg, created } = readProjectPackage(project.dir, project.name);
    debug(created ? `${file} does not exist yet: it will be created` : `Read ${file} (${Object.keys(pkg.dependencies ?? {}).length} dependencies)`);
    pkg.dependencies ??= {};
    let name = args.NAME;
    let spec;
    if (isLibraryFolder(args.NAME, cwd)) {
      const dir = path.resolve(cwd, args.NAME);
      const libPkg = fs.existsSync(path.join(dir, 'package.json')) ? JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) : null;
      name = libPkg?.name ?? path.basename(dir);
      spec = `file:${path.relative(project.dir, dir).split(path.sep).join('/')}`;
      debug(`'${args.NAME}' is a local library folder (${dir})${libPkg ? `, package name from its package.json: ${name}` : `: no package.json, the folder name is the package name`}`);
      if (!libPkg) { writeProjectPackage(path.join(dir, 'package.json'), { name, version: '1.0.0', private: true, type: 'module', main: fs.existsSync(path.join(dir, 'index.ts')) ? 'index.ts' : 'main.ts' }); debug(`Wrote ${path.join(dir, 'package.json')}`); }
      stdout.write(`Adding local library ${name} (${spec}) to '${path.relative(cwd, file) || file}'\n`);
    } else {
      if (!/^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/.test(name)) throw new Error(`'${name}' is not a valid npm package name or an existing library folder`);
      let version = options.version;
      if (!version) {
        stdout.write('Retrieving latest available version from npm\n');
        version = latestVersion(name, { cwd, env, debug });
      } else debug(`Using the requested version ${version}`);
      spec = /^[\^~]|^\d/.test(version) ? (/^\d/.test(version) ? `^${version}` : version) : version;
      stdout.write(`Adding ${name} ${version} to '${path.relative(cwd, file) || file}'\n`);
    }
    pkg.dependencies[name] = spec;
    writeProjectPackage(file, pkg);
    debug(`Wrote ${file}: dependencies ${JSON.stringify(pkg.dependencies)}`);
    if (created) stdout.write(`Created '${path.relative(cwd, file) || file}'\n`);
    if (options.local) npmInstall(project.dir, stdout, stderr, env, debug);
    else debug('--no-local: npm install skipped');
    stdout.write(`Successfully added ${name} to '${project.name}'\n`);
    return 0;
  },
};

const removeCommand = {
  name: 'remove',
  summary: 'Remove a custom library from a project.',
  description: `Remove a custom library from a project.

  PROJECT must be the path to the project directory. NAME is the npm package name or the path of the local library that
  was added. The dependency is removed from the project's package.json and uninstalled unless --no-local is given.`,
  args: [{ name: 'PROJECT' }, { name: 'NAME' }],
  options: [
    { flags: ['--no-local'], type: 'boolean', help: 'Skip making changes to your local environment (no npm install)' },
    verboseOption,
  ],
  action({ args, options, stdout, stderr, cwd = process.cwd(), env = process.env }) {
    const debug = options.verbose ? debugLogger(options, stdout) : noDebug;
    const project = resolveProject(args.PROJECT, { cwd });
    debug(`Project '${project.name}' resolved to ${project.dir}`);
    const file = path.join(project.dir, 'package.json');
    if (!fs.existsSync(file)) throw new Error(`'${project.name}' has no package.json: no libraries were added to it`);
    const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
    const deps = pkg.dependencies ?? {};
    debug(`Read ${file}: dependencies ${JSON.stringify(deps)}`);
    let name = args.NAME;
    if (!deps[name]) {
      const dir = path.resolve(cwd, args.NAME);
      const rel = `file:${path.relative(project.dir, dir).split(path.sep).join('/')}`;
      const hit = Object.entries(deps).find(([, spec]) => spec === rel) ?? Object.entries(deps).find(([n]) => n.toLowerCase() === name.toLowerCase());
      if (!hit) throw new Error(`'${project.name}' does not depend on ${args.NAME}`);
      name = hit[0];
      debug(`'${args.NAME}' matched the dependency ${name} (${deps[name]})`);
    }
    delete deps[name];
    pkg.dependencies = deps;
    stdout.write(`Removing ${name} from '${path.relative(cwd, file) || file}'\n`);
    writeProjectPackage(file, pkg);
    debug(`Wrote ${file}: dependencies ${JSON.stringify(deps)}`);
    if (options.local) {
      npmInstall(project.dir, stdout, stderr, env, debug);
      const installed = path.join(project.dir, 'node_modules', ...name.split('/'));
      debug(`Removing ${installed}${fs.existsSync(installed) ? '' : ' (already gone)'}`);
      fs.rmSync(installed, { recursive: true, force: true });
    } else debug('--no-local: npm install skipped');
    stdout.write(`Successfully removed ${name} from '${project.name}'\n`);
    return 0;
  },
};

export const libraryCommand = {
  name: 'library',
  summary: 'Manage custom libraries (npm packages) of projects.',
  description: 'Manage custom libraries of projects: npm packages or local library folders recorded in the project package.json.',
  commands: [addCommand, removeCommand],
};
