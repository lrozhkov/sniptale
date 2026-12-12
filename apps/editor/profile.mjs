import { homedir } from 'node:os';
import { lstat, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

export function validateProfile(name, platform = process.platform) {
  if (
    !/^[a-zA-Z0-9_-]{1,32}$/.test(name) ||
    (platform === 'win32' && /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name))
  )
    throw new Error('invalid-profile');
}

export async function editorProfile(name) {
  validateProfile(name);
  const root = join(homedir(), '.sniptale-editor');
  const directory = join(root, name);
  for (const path of [root, directory]) {
    await mkdir(path, { mode: 0o700, recursive: true });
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
