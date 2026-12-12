import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { lstat, mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';

export function validateProfile(name, platform = process.platform) {
  if (
    !/^[a-zA-Z0-9_-]{1,32}$/.test(name) ||
    (platform === 'win32' && /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name))
  )
    throw new Error('invalid-profile');
}

export async function editorProfile(name, create = true) {
  validateProfile(name);
  const root = join(homedir(), '.sniptale-editor');
  const directory = join(root, name);
  for (const path of [root, directory]) {
    if (create) await mkdir(path, { mode: 0o700, recursive: true });
    const info = await lstat(path);
    if (!info.isDirectory()) throw new Error('unsafe-profile');
    if (
      process.platform !== 'win32' &&
      (info.uid !== process.getuid() || (info.mode & 0o077) !== 0)
    )
      throw new Error('unsafe-profile');
  }
  const socket = join(directory, 'api.sock');
  // Darwin's sockaddr_un is shorter than many valid home paths.
  if (process.platform !== 'win32' && Buffer.byteLength(socket) > 100) {
    process.chdir(directory);
    return { directory, socket: 'api.sock' };
  }
  return { directory, socket };
}

// Browser storage follows the origin. Keep its port stable across launches of this profile.
export async function browserPort(directory, name, requested) {
  const file = join(directory, 'http-port');
  const stored = await readFile(file, 'utf8').catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
  const reserved = new Set();
  if (!stored && dirname(directory) === join(homedir(), '.sniptale-editor')) {
    for (const entry of await readdir(dirname(directory), { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === name) continue;
      const path = join(dirname(directory), entry.name, 'http-port');
      const value = await readFile(path, 'utf8').catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (value) reserved.add(Number(value));
    }
  }
  let fallback = 41419;
  if (reserved.has(fallback)) {
    fallback = 42000 + (createHash('sha256').update(name).digest().readUInt16BE() % 16000);
    while (reserved.has(fallback)) fallback++;
  }
  const port = Number(requested ?? stored ?? fallback);
  if (reserved.has(port)) throw new Error('profile-port-conflict');
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('invalid-port');
  if (stored && String(port) !== stored) throw new Error('profile-port-conflict');
  return {
    port,
    remember: async () => {
      if (!stored) await writeFile(file, String(port), { flag: 'wx', mode: 0o600 });
    },
  };
}
