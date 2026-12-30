import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs, { constants as flags } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const resources = path.dirname(fileURLToPath(import.meta.url));
const added = 'node_modules/init-package-json/lib/init-template.cjs';
const manifest = JSON.parse(fs.readFileSync(path.join(resources, 'inputs.json'), 'utf8'));

export const npmAdapterFiles = [
  'verify.mjs',
  'inputs.json',
  'consumers.patch',
  'init-template.cjs.txt',
];

const sha = (data) => createHash('sha256').update(data).digest('hex');
const digest = (data) => (data === null ? null : sha(data));

function fail(file) {
  throw new Error('Unrecognized canonical npm source: ' + file);
}

// Keep lookup and replacement relative to the same physical parent on Linux.
function withParent(root, name, apply) {
  if (
    name.split('/').some((part) => !part || part === '..' || part === '.') ||
    name.includes('\\')
  ) {
    fail(name);
  }
  const file = path.join(root, name);
  const parent = path.dirname(file);
  const fd = fs.openSync(parent, flags.O_NOFOLLOW | flags.O_RDONLY | flags.O_DIRECTORY);
  try {
    const directory = '/proc/self/fd/' + fd;
    if (fs.realpathSync(directory) !== parent) fail(file);
    return apply(path.join(directory, path.basename(file)), file);
  } finally {
    fs.closeSync(fd);
  }
}

function readPhysical(root, name) {
  return withParent(root, name, (entry, file) => {
    let fd;
    try {
      fd = fs.openSync(entry, flags.O_NOFOLLOW | flags.O_RDONLY | flags.O_NONBLOCK);
    } catch (error) {
      if (error.code === 'ENOENT' && name === added) return null;
      throw error;
    }
    try {
      const stat = fs.fstatSync(fd);
      if (!stat.isFile() || stat.nlink !== 1 || fs.realpathSync('/proc/self/fd/' + fd) !== file)
        fail(file);
      return fs.readFileSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  });
}

function collect(root) {
  return Object.entries(manifest.files).map(([name, { before, after }]) => {
    const bytes = readPhysical(root, name);
    const actual = digest(bytes);
    if (actual !== before && actual !== after) fail(name);
    return { name, bytes, before, after, applied: actual === after };
  });
}

// Never run a diff tool against the installed package or its repository.
function render(rows) {
  const patch = readPhysical(resources, 'consumers.patch');
  if (sha(patch) !== manifest.patchSha256) fail('consumers.patch');
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'sniptale-npm-inputs-'));
  try {
    for (const { name, bytes } of rows) {
      if (name === added) continue;
      const file = path.join(cwd, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, bytes, { flag: 'wx' });
    }
    execFileSync('/usr/bin/git', ['apply', '--unidiff-zero', '--whitespace=error', '-'], {
      cwd,
      env: {
        PATH: '/usr/bin:/bin',
        GIT_CEILING_DIRECTORIES: path.dirname(cwd),
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
      },
      input: patch,
      stdio: 'pipe',
    });
    return rows.map(({ name, before, after }) => {
      const content =
        name === added ? readPhysical(resources, 'init-template.cjs.txt') : readPhysical(cwd, name);
      if (!content || sha(content) !== after) fail(name);
      return { name, before, content };
    });
  } finally {
    fs.rmSync(cwd, { force: true, recursive: true });
  }
}

function replace(root, { name, before, content }) {
  withParent(root, name, (entry) => {
    if (digest(readPhysical(root, name)) !== before) fail(name);
    if (name === added) {
      fs.writeFileSync(entry, content, { flag: 'wx', mode: 0o644 });
      return;
    }
    const tmp = fs.mkdtempSync(path.join(path.dirname(entry), '.sniptale-npm-'));
    const output = path.join(tmp, 'next');
    try {
      fs.writeFileSync(output, content, { flag: 'wx', mode: 0o644 });
      fs.renameSync(output, entry);
    } finally {
      fs.rmSync(tmp, { force: true, recursive: true });
    }
  });
}

/** Accept only the complete reviewed installation or a clean upstream input for normalization. */
export function verifyConsumers(root, writable = false) {
  const rows = collect(root);
  if (!rows.length) fail('empty consumer inventory');
  if (rows.every((row) => row.applied)) return;
  if (!writable || rows.some((row) => row.applied)) fail('partial installation');
  const replacements = render(rows);
  for (const entry of replacements) replace(root, entry);
  if (collect(root).some((row) => !row.applied)) fail('incomplete normalization');
}

const dependencyFields = [
  'dependencies',
  'optionalDependencies',
  'peerDependencies',
  'bundleDependencies',
  'bundledDependencies',
];

function verifyPackage(directory, name, locked, relative) {
  const pkg = JSON.parse(readPhysical(directory, relative + '/package.json'));
  if (
    !locked ||
    pkg.name !== name ||
    pkg.version !== locked.version ||
    !dependencyFields.every((field) => isDeepStrictEqual(pkg[field] ?? {}, locked[field] ?? {}))
  ) {
    fail(relative);
  }
}

// A restored bundle can contain directories npm did not register in its lock.
export function verifyPackageTree(directory, replacements) {
  const { packages } = JSON.parse(readPhysical(directory, 'package-lock.json'));
  const unseen = new Set(Object.keys(packages));
  unseen.delete('');
  function walk(current, prefix = '') {
    const dir = path.join(directory, current);
    const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (!stat) return;
    if (!stat.isDirectory() || fs.realpathSync(dir) !== dir) fail(current);
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const relative = current + '/' + entry.name;
      if (!entry.isDirectory()) fail(relative);
      if (!prefix && entry.name.startsWith('@')) {
        walk(relative, entry.name + '/');
        continue;
      }
      const name = prefix + entry.name;
      if (current !== 'node_modules' && replacements.has(name))
        throw new Error('Canonical npm still resolves a bundled dependency: ' + name);
      verifyPackage(directory, name, packages[relative], relative);
      unseen.delete(relative);
      walk(relative + '/node_modules');
    }
  }
  walk('node_modules');
  if (unseen.size) fail([...unseen].join(', '));
}
