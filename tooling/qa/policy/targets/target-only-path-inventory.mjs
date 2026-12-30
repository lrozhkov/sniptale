import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

import { readTargetOnlyPathPolicy } from './target-only-path-policy.mjs';
import {
  TARGET_ONLY_TEXT_FILE,
  targetOnlyReferenceRecords,
} from './target-only-path-references.mjs';

function gitExecutable() {
  return process.platform === 'win32' ? 'git.exe' : 'git';
}

export function currentRepositoryPaths(root = process.cwd()) {
  try {
    const output = execFileSync(
      gitExecutable(),
      ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
      {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
      }
    );
    return output
      .split('\0')
      .filter((path) => path && existsSync(resolve(root, path)))
      .sort();
  } catch {
    const paths = [];
    const stack = [root];
    while (stack.length > 0) {
      const current = stack.pop();
      for (const entry of readdirSync(current, { withFileTypes: true })) {
        if (['.git', 'node_modules'].includes(entry.name)) continue;
        const absolute = resolve(current, entry.name);
        if (entry.isDirectory()) stack.push(absolute);
        else paths.push(absolute.slice(root.length + 1).replaceAll('\\', '/'));
      }
    }
    return paths.sort();
  }
}

export function currentLegacyReferenceRecords(
  root = process.cwd(),
  { paths = currentRepositoryPaths(root), policy = readTargetOnlyPathPolicy(root), onModule } = {}
) {
  return paths.flatMap((path) => {
    if (!TARGET_ONLY_TEXT_FILE.test(path)) return [];
    const checkModule = onModule && /\.[cm]?[jt]sx?$/u.test(path);
    const absolute = resolve(root, path);
    let source;
    try {
      source = readFileSync(absolute, 'utf8');
    } catch (error) {
      if (error?.code === 'ENOENT' && (!checkModule || !existsSync(absolute))) return [];
      if (error?.code === 'EISDIR' && !checkModule) return [];
      throw error;
    }
    if (checkModule) onModule(path, source);
    return targetOnlyReferenceRecords(path, source, policy);
  });
}
