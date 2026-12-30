import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { lstatSync, mkdirSync, writeFileSync } from 'node:fs';
import { validateProfile } from './profile.mjs';

function privateEntry(path, directory, allowContents = false) {
  try {
    if (directory) mkdirSync(path, { mode: 0o700 });
    else writeFileSync(path, '', { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const stat = lstatSync(path);
  if (
    (directory
      ? !stat.isDirectory()
      : !stat.isFile() || stat.nlink !== 1 || (!allowContents && stat.size !== 0)) ||
    (process.platform !== 'win32' && (stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0))
  )
    throw new Error('unsafe-render-storage');
}

// Keep one stable inode across restarts. A crashed process releases its SQLite write lock.
function reserve(path) {
  privateEntry(path, false);
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
  const lock = new DatabaseSync(path);
  try {
    lock.exec('BEGIN EXCLUSIVE');
  } catch (error) {
    lock.close();
    if (error.errcode === 5) throw new Error('render-storage-in-use', { cause: error });
    throw error;
  }
  return () => lock.close();
}

/** The host chooses the namespace. Only the private job directory goes to the local service. */
export function openRenderStorage({ home = homedir(), profile } = {}) {
  if (profile !== undefined) {
    if (typeof profile !== 'string') throw new Error('invalid-profile');
    validateProfile(profile);
  }
  const root = resolve(home, '.sniptale-render');
  const owner = join(root, profile === undefined ? 'external' : 'editor-' + profile);
  const directory = join(owner, 'jobs');
  privateEntry(root, true);
  privateEntry(owner, true);
  const release = reserve(join(owner, 'owner.lock'));
  try {
    privateEntry(directory, true);
    return { storage: Object.freeze({ root: directory }), close: release };
  } catch (error) {
    release();
    throw error;
  }
}

/** Only the existing private, locked job directory may hold a recoverable render database. */
export function openRenderDatabase(storage) {
  const file = join(storage.root, 'render.sqlite');
  privateEntry(storage.root, true);
  privateEntry(file, false, true);
  for (const suffix of ['-journal', '-wal', '-shm']) {
    const stat = lstatSync(file + suffix, { throwIfNoEntry: false });
    if (stat) privateEntry(file + suffix, false, true);
  }
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
  return new DatabaseSync(file);
}
