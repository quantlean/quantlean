import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadWorkspace } from '../workspace.mjs';
import { linkPackageForTypes } from './init.mjs';
import { debugLogger, verboseOption } from '../verbose.mjs';

const templates = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'templates');

/** "My Project" → MyProject (lean-cli derives the class name from the project name the same way) */
export function classNameFor(projectName) {
  const words = projectName.replace(/[^A-Za-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  let name = words.map((w) => w[0].toUpperCase() + w.slice(1)).join('');
  if (!name) name = 'Main';
  if (/^\d/.test(name)) name = '_' + name;
  return name;
}

export function createProjectFiles(projectDir, projectName, debug = () => {}) {
  const className = classNameFor(projectName);
  fs.mkdirSync(projectDir, { recursive: true });
  const write = (name, content) => { fs.writeFileSync(path.join(projectDir, name), content); debug(`Wrote ${path.join(projectDir, name)} (${Buffer.byteLength(content)} bytes)`); };
  write('main.ts', fs.readFileSync(path.join(templates, 'main.ts'), 'utf8').replaceAll('CLASS_NAME', className));
  write('research.ts', fs.readFileSync(path.join(templates, 'research.ts'), 'utf8').replaceAll('PROJECT_NAME', projectName));
  write('tsconfig.json', fs.readFileSync(path.join(templates, 'tsconfig.json'), 'utf8'));
  write('config.json', JSON.stringify({
    'algorithm-language': 'TypeScript',
    'parameters': {},
    'description': '',
    'local-id': Math.floor(Math.random() * 1_000_000_000) + 1,
  }, null, 4) + '\n');
  fs.mkdirSync(path.join(projectDir, '.vscode'), { recursive: true });
  write(path.join('.vscode', 'launch.json'), fs.readFileSync(path.join(templates, 'launch.json'), 'utf8'));
  return { className };
}

export const createProjectCommand = {
  name: 'create-project',
  aliases: ['project-create'],
  summary: 'Create a new project containing starter code.',
  description: `Create a new project containing starter code.

  If NAME is a path containing subdirectories those will be created automatically. The project contains main.ts (the strategy),
  config.json (parameters and description), research.ts, tsconfig.json and a VS Code launch configuration for the inspector.`,
  args: [{ name: 'NAME' }],
  options: [
    { flags: ['-l', '--language'], type: 'choice', choices: ['typescript'], help: 'The language of the project to create (defaults to the default-language of quantlean config)' },
    { flags: ['--lean-config'], metavar: 'FILE', help: 'The Lean configuration file that should be used (defaults to the nearest lean.json)' },
    verboseOption,
  ],
  action({ args, options, stdout, cwd = process.cwd() }) {
    const debug = debugLogger(options, stdout);
    const workspace = loadWorkspace({ cwd, leanConfig: options['lean-config'] });
    debug(`Using the Lean configuration file ${workspace.file} (workspace ${workspace.dir})`);
    const projectDir = path.resolve(cwd, args.NAME);
    if (fs.existsSync(projectDir)) throw new Error(`A project named '${args.NAME}' already exists`);
    if (!projectDir.startsWith(workspace.dir)) throw new Error(`Projects must be created inside the workspace (${workspace.dir})`);
    debug(`Creating a ${options.language ?? 'typescript'} project in ${projectDir} from the templates in ${templates}`);
    const { className } = createProjectFiles(projectDir, path.basename(projectDir), debug);
    debug(`Class name derived from '${path.basename(projectDir)}': ${className}`);
    debug(`Typings link node_modules/quantlean in the workspace: ${linkPackageForTypes(workspace.dir)}`);
    stdout.write(`Successfully created TypeScript project '${path.relative(cwd, projectDir) || '.'}' (class ${className})\n`);
    return 0;
  },
};

export const deleteProjectCommand = {
  name: 'delete-project',
  aliases: ['project-delete'],
  summary: 'Delete a project locally.',
  description: 'Delete a project locally. The PROJECT argument can be the name or the path of the project to delete.',
  args: [{ name: 'PROJECT' }],
  options: [
    { flags: ['--lean-config'], metavar: 'FILE', help: 'The Lean configuration file that should be used (defaults to the nearest lean.json)' },
    verboseOption,
  ],
  action({ args, options, stdout, cwd = process.cwd() }) {
    const debug = debugLogger(options, stdout);
    const workspace = loadWorkspace({ cwd, leanConfig: options['lean-config'] });
    debug(`Using the Lean configuration file ${workspace.file} (workspace ${workspace.dir})`);
    const projectDir = path.resolve(cwd, args.PROJECT);
    if (!fs.existsSync(projectDir)) throw new Error(`Project '${args.PROJECT}' does not exist`);
    if (!fs.existsSync(path.join(projectDir, 'config.json'))) throw new Error(`'${args.PROJECT}' is not a project (no config.json)`);
    if (projectDir === workspace.dir) throw new Error('Refusing to delete the workspace itself');
    const files = fs.readdirSync(projectDir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).length;
    debug(`Deleting ${projectDir} (${files} file(s), config.json found)`);
    fs.rmSync(projectDir, { recursive: true, force: true });
    stdout.write(`Successfully deleted project '${args.PROJECT}'\n`);
    return 0;
  },
};
