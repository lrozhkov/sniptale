import fs from 'node:fs';
import path from 'node:path';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  readRepositoryJson,
  resolveRepositoryWritePath,
} from '../../../qa/policy/paths/repository-contained-paths.mjs';
import { readProofInput, writeAtomicProofJson } from '../../../qa/proof/contracts/proof-input.mjs';

// Hash the actual local executables, not just the operator-selected installation paths.
export function localRuntime(profile = 'test') {
  const browsers = process.env.PLAYWRIGHT_BROWSERS_PATH ?? '.playwright-browsers';
  const chrome = path.resolve(
    browsers,
    ['smoke', 'player'].includes(profile)
      ? 'chromium_headless_shell-1260/chrome-headless-shell-linux64/chrome-headless-shell'
      : 'chromium-1260/chrome-linux64/chrome'
  );
  const hash = createHash('sha256');
  for (const file of [process.execPath, chrome]) {
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
      const buf = Buffer.allocUnsafe(1024 * 1024);
      hash.update(file + '\0' + fs.fstatSync(fd).size + '\0');
      let length = fs.readSync(fd, buf);
      while (length > 0) {
        hash.update(buf.subarray(0, length));
        length = fs.readSync(fd, buf);
      }
    } finally {
      fs.closeSync(fd);
    }
  }
  for (const key of [
    'NODE_OPTIONS',
    'SNIPTALE_TRUSTED_CONTROL_SHA',
    'SNIPTALE_CI_CONTAINER_DIGEST',
  ])
    hash.update(JSON.stringify([key, process.env[key]]));
  return hash.digest('hex');
}

const PROGRESS = '.tmp/qa/browser-progress.json';

// Local authentication is separate from the JSON evidence. No signing material is sent to the
// bench. Like the local QA wrapper itself this assumes a trusted operator and checkout.
function mac(kind, value, create) {
  const file = resolveRepositoryWritePath(process.cwd(), '.tmp/qa/browser-proof.key');
  if (create && !fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, randomBytes(32), { flag: 'wx', mode: 0o600 });
  }
  const stat = fs.lstatSync(file);
  if (
    !stat.isFile() ||
    stat.nlink !== 1 ||
    stat.size !== 32 ||
    (process.platform !== 'win32' && (stat.mode & 0o077 || stat.uid !== process.getuid()))
  )
    throw new Error('Unsafe local browser proof key');
  return createHmac('sha256', readProofInput(file))
    .update(JSON.stringify([kind, process.cwd(), value]))
    .digest();
}

export function sealBrowserResult(kind, value) {
  return { ...value, browserSeal: mac(kind, value, true).toString('hex') };
}

export function authenticBrowserResult(kind, result) {
  try {
    const { browserSeal, ...value } = result;
    return (
      typeof browserSeal === 'string' &&
      /^[a-f0-9]{64}$/u.test(browserSeal) &&
      timingSafeEqual(Buffer.from(browserSeal, 'hex'), mac(kind, value, false))
    );
  } catch {
    return false;
  }
}

export function readProgress() {
  try {
    const saved = readRepositoryJson(process.cwd(), PROGRESS);
    if (authenticBrowserResult('progress', saved)) return saved;
  } catch {
    // An absent or unreadable cache does not supply proof.
  }
  return null;
}

export function browserProgress(binding) {
  const previous = readProgress();
  const completed = isDeepStrictEqual(previous?.binding, binding) ? previous.completed : {};
  return {
    completed,
    invalidate() {
      writeAtomicProofJson(resolveRepositoryWritePath(process.cwd(), PROGRESS), {});
    },
    record(part, evidence) {
      completed[part] = evidence;
      writeAtomicProofJson(
        resolveRepositoryWritePath(process.cwd(), PROGRESS),
        sealBrowserResult('progress', { binding, completed })
      );
    },
  };
}
