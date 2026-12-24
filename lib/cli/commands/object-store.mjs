/**
 * quantlean object-store get|set|list|ls|delete|properties: the local object store of the workspace (`storage/`), in the
 * layout LEAN's LocalObjectStore uses (one file per key, the key is the relative path with '/' separators). The engine
 * reads the same folder (`object-store-root` of the engine config), so values set here are visible to
 * `this.objectStore.read(...)` of a strategy and vice versa.
 */
import fs from 'node:fs';
import path from 'node:path';
import { loadWorkspace } from '../workspace.mjs';
import { debugLogger, verboseOption } from '../verbose.mjs';

export function storageRoot(workspace) {
  return path.join(workspace.dir, 'storage');
}

/** LocalObjectStore.NormalizePath: leading dots and separators trimmed, backslashes → slashes; '..' components are refused */
export function normalizeKey(key) {
  if (!key) throw new Error('an object store key is required');
  // LocalObjectStore.HasParentComponent: a '..' component (either separator) is refused before any trimming
  if (String(key).split(/[\\/]/).some((p) => p === '..')) throw new Error(`Invalid object store key '${key}': '..' path components are not allowed`);
  const normalized = String(key).replace(/^\.+/, '').replace(/^[\\/]+/, '').replace(/\\/g, '/');
  if (!normalized || normalized.split('/').some((p) => p === '')) throw new Error(`Invalid object store key '${key}': empty path components are not allowed`);
  return normalized;
}

export function keyPath(root, key) {
  return path.join(root, ...normalizeKey(key).split('/'));
}

/** every key under the root (files, recursive) with size and modification time */
export function listKeys(root, prefix = '') {
  if (!fs.existsSync(root)) return [];
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else {
        const key = path.relative(root, full).split(path.sep).join('/');
        if (!prefix || key.startsWith(prefix)) {
          const stat = fs.statSync(full);
          out.push({ key, size: stat.size, modified: stat.mtime });
        }
      }
    }
  };
  walk(root);
  return out.sort((a, b) => a.key.localeCompare(b.key));
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

const leanConfigOption = { flags: ['--lean-config'], metavar: 'FILE', help: 'The Lean configuration file that should be used (defaults to the nearest lean.json)' };
/** workspace + debug logger of every object-store command: the storage root is `<workspace>/storage` */
function open(options, stdout, cwd) {
  const debug = debugLogger(options, stdout);
  const workspace = loadWorkspace({ cwd, leanConfig: options['lean-config'] });
  debug(`Using the Lean configuration file ${workspace.file}; object store root ${storageRoot(workspace)}`);
  return { workspace, debug };
}

const getCommand = {
  name: 'get',
  summary: 'Get a value from the local object store.',
  description: `Get a value from the local object store.

  Without --destination-folder the value is written to standard output; with it the object is copied to the folder,
  keeping its key as the relative path (like \`lean object-store get\` of the cloud store).`,
  args: [{ name: 'KEY' }],
  options: [
    { flags: ['--destination-folder'], metavar: 'DIRECTORY', help: 'The folder to copy the object into (defaults to printing the value)' },
    leanConfigOption, verboseOption,
  ],
  action({ args, options, stdout, cwd = process.cwd() }) {
    const { workspace, debug } = open(options, stdout, cwd);
    const file = keyPath(storageRoot(workspace), args.KEY);
    debug(`Key '${args.KEY}' normalized to '${normalizeKey(args.KEY)}' → ${file}`);
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) throw new Error(`Key '${normalizeKey(args.KEY)}' does not exist in the object store (${storageRoot(workspace)})`);
    if (options['destination-folder']) {
      const target = path.join(path.resolve(cwd, options['destination-folder']), ...normalizeKey(args.KEY).split('/'));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(file, target);
      debug(`Copied ${fs.statSync(target).size} bytes to ${target}`);
      stdout.write(`Successfully copied '${normalizeKey(args.KEY)}' to '${target}'\n`);
      return 0;
    }
    const data = fs.readFileSync(file);
    debug(`Writing ${data.length} bytes to standard output`);
    stdout.write(data);
    if (data.length && data[data.length - 1] !== 0x0a && stdout.isTTY) stdout.write('\n');
    return 0;
  },
};

const setCommand = {
  name: 'set',
  summary: 'Set a value in the local object store from a file (or standard input).',
  description: `Set a value in the local object store.

  PATH is the file whose content becomes the value; "-" reads standard input. Parent folders of the key are created.

  Example:
  $ quantlean object-store set "models/weights.json" ./weights.json`,
  args: [{ name: 'KEY' }, { name: 'PATH' }],
  options: [leanConfigOption, verboseOption],
  action({ args, options, stdout, cwd = process.cwd() }) {
    const { workspace, debug } = open(options, stdout, cwd);
    const data = args.PATH === '-' ? fs.readFileSync(0) : fs.readFileSync(path.resolve(cwd, args.PATH));
    debug(`Read ${data.length} bytes from ${args.PATH === '-' ? 'standard input' : path.resolve(cwd, args.PATH)}`);
    const file = keyPath(storageRoot(workspace), args.KEY);
    debug(`Key '${args.KEY}' normalized to '${normalizeKey(args.KEY)}' → ${file}${fs.existsSync(file) ? ' (overwriting)' : ''}`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
    stdout.write(`Successfully stored ${formatSize(data.length)} as '${normalizeKey(args.KEY)}' in '${storageRoot(workspace)}'\n`);
    return 0;
  },
};

const listCommand = {
  name: 'list',
  aliases: ['ls'],
  summary: 'List the keys of the local object store.',
  description: 'List the keys of the local object store, optionally only those starting with PATH.',
  args: [{ name: 'PATH', required: false }],
  options: [leanConfigOption, verboseOption],
  action({ args, options, stdout, cwd = process.cwd() }) {
    const { workspace, debug } = open(options, stdout, cwd);
    const root = storageRoot(workspace);
    const prefix = args.PATH ? normalizeKey(args.PATH) : '';
    const keys = listKeys(root, prefix);
    debug(`${fs.existsSync(root) ? `Walked ${root}` : `${root} does not exist yet`}: ${keys.length} key(s)${prefix ? ` starting with '${prefix}'` : ''}, ${keys.reduce((n, k) => n + k.size, 0)} bytes`);
    if (!keys.length) { stdout.write(`The object store (${root}) has no keys${prefix ? ` starting with '${prefix}'` : ''}\n`); return 0; }
    const width = Math.max(...keys.map((k) => k.key.length), 3);
    stdout.write(`${'Key'.padEnd(width)}  ${'Size'.padStart(10)}  Modified\n`);
    for (const k of keys) stdout.write(`${k.key.padEnd(width)}  ${formatSize(k.size).padStart(10)}  ${k.modified.toISOString().replace('T', ' ').slice(0, 19)}\n`);
    return 0;
  },
};

const deleteCommand = {
  name: 'delete',
  summary: 'Delete a key from the local object store.',
  description: 'Delete a key from the local object store.',
  args: [{ name: 'KEY' }],
  options: [leanConfigOption, verboseOption],
  action({ args, options, stdout, cwd = process.cwd() }) {
    const { workspace, debug } = open(options, stdout, cwd);
    const file = keyPath(storageRoot(workspace), args.KEY);
    debug(`Key '${args.KEY}' normalized to '${normalizeKey(args.KEY)}' → ${file}`);
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) throw new Error(`Key '${normalizeKey(args.KEY)}' does not exist in the object store (${storageRoot(workspace)})`);
    debug(`Deleting ${file} (${fs.statSync(file).size} bytes)`);
    fs.unlinkSync(file);
    // drop folders that became empty, like LocalObjectStore.Delete
    let dir = path.dirname(file);
    while (dir !== storageRoot(workspace) && fs.existsSync(dir) && fs.readdirSync(dir).length === 0) { fs.rmdirSync(dir); debug(`Removed the empty folder ${dir}`); dir = path.dirname(dir); }
    stdout.write(`Successfully deleted '${normalizeKey(args.KEY)}'\n`);
    return 0;
  },
};

const propertiesCommand = {
  name: 'properties',
  summary: 'Show the properties of a key of the local object store.',
  description: 'Show the properties of a key of the local object store: size, modification time, file path and a preview.',
  args: [{ name: 'KEY' }],
  options: [leanConfigOption, verboseOption],
  action({ args, options, stdout, cwd = process.cwd() }) {
    const { workspace, debug } = open(options, stdout, cwd);
    const key = normalizeKey(args.KEY);
    const file = keyPath(storageRoot(workspace), key);
    debug(`Key '${args.KEY}' normalized to '${key}' → ${file}`);
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) throw new Error(`Key '${key}' does not exist in the object store (${storageRoot(workspace)})`);
    const stat = fs.statSync(file);
    const head = fs.readFileSync(file).subarray(0, 200);
    const text = head.toString('utf8');
    const printable = !/[\u0000-\u0008\u000e-\u001f\ufffd]/.test(text);
    stdout.write(`Key:      ${key}\nSize:     ${formatSize(stat.size)} (${stat.size} bytes)\nModified: ${stat.mtime.toISOString()}\nPath:     ${file}\nPreview:  ${printable ? JSON.stringify(text.slice(0, 120)) : `<binary, ${head.toString('hex').slice(0, 32)}...>`}\n`);
    return 0;
  },
};

export const objectStoreCommand = {
  name: 'object-store',
  summary: 'Interact with the local object store of the workspace (storage/).',
  description: `Interact with the local object store of the workspace.

  The store is the \`storage/\` folder of the workspace in the layout of LEAN's LocalObjectStore: each key is a file, the
  key is its relative path. Strategies read and write the same objects through \`this.objectStore\`.`,
  commands: [deleteCommand, getCommand, listCommand, propertiesCommand, setCommand],
};
