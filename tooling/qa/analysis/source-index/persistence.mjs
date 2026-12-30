import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

function isLocalDirectory(directory) {
  return fs.realpathSync(directory) === path.resolve(directory);
}

export function readSourceIndexCache(cachePath) {
  try {
    if (!isLocalDirectory(path.dirname(cachePath)) || !fs.lstatSync(cachePath).isFile())
      return null;
    return JSON.parse(fs.readFileSync(cachePath, 'utf8'));
  } catch {
    return null;
  }
}

export function writeSourceIndexCache(cachePath, value) {
  const directory = path.dirname(cachePath);
  const temporary = `${cachePath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    let ancestor = directory;
    while (!fs.existsSync(ancestor)) {
      const parent = path.dirname(ancestor);
      if (parent === ancestor) return;
      ancestor = parent;
    }
    if (!isLocalDirectory(ancestor)) return;
    fs.mkdirSync(directory, { recursive: true });
    if (!isLocalDirectory(directory)) return;
    fs.writeFileSync(temporary, `${JSON.stringify(value)}\n`, { flag: 'wx', mode: 0o600 });
    fs.renameSync(temporary, cachePath);
  } catch {
    // A read-only or full cache volume must not mask completed analysis.
    try {
      fs.rmSync(temporary, { force: true });
    } catch {
      // The next reader only looks for the published name.
    }
  }
}
