import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';

import { verifyConsumers } from './verify.mjs';

const resources = path.resolve('tooling/ci/npm-adapter');
const patch = fs.readFileSync(path.join(resources, 'consumers.patch'));
const inputs = JSON.parse(fs.readFileSync(path.join(resources, 'inputs.json'), 'utf8'));
const template = 'node_modules/init-package-json/lib/init-template.cjs';
const source = 'lib/utils/tar.js';
const fixtures: string[] = [];

function pristine() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sniptale-npm-verify-'));
  fixtures.push(root);
  const npm = ['/opt/sniptale-npm', path.resolve('tooling/configs/ci/npm')]
    .map((candidate) => path.join(candidate, 'node_modules/npm'))
    .find((candidate) => fs.existsSync(path.join(candidate, 'package.json')))!;
  for (const name of Object.keys(inputs.files)) {
    if (name === template) continue;
    const dest = path.join(root, name);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(npm, name), dest);
  }
  execFileSync('git', ['apply', '--reverse', '--unidiff-zero', '-'], {
    cwd: root,
    input: patch,
    stdio: 'pipe',
    env: {
      PATH: '/usr/bin:/bin',
      GIT_CEILING_DIRECTORIES: path.dirname(root),
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
    },
  });
  return root;
}

afterEach(() => {
  for (const root of fixtures.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

it('reconstructs the reviewed CLI from a clean input and accepts only complete output', () => {
  const root = pristine();
  expect(() => verifyConsumers(root)).toThrow('partial installation');
  verifyConsumers(root, true);
  verifyConsumers(root);
  verifyConsumers(root, true);
  const created = path.join(root, template);
  expect(fs.readFileSync(created)).toEqual(
    fs.readFileSync(path.join(resources, 'init-template.cjs.txt'))
  );
  fs.unlinkSync(created);
  expect(() => verifyConsumers(root, true)).toThrow('partial installation');
});

it.each(['source', 'hardlink', 'symlink', 'parent'])(
  'rejects %s drift before writing any consumer',
  (kind) => {
    const root = pristine();
    const file = path.join(root, source);
    const previous = path.join(root, 'original');
    const manifest = path.join(root, 'node_modules/pacote/package.json');
    const bytes = fs.readFileSync(manifest);
    if (kind === 'source') fs.appendFileSync(file, '\n// drift');
    if (kind === 'hardlink') fs.linkSync(file, previous);
    if (kind === 'symlink') {
      fs.renameSync(file, previous);
      fs.symlinkSync(previous, file);
    }
    if (kind === 'parent') {
      fs.renameSync(path.dirname(file), previous);
      fs.symlinkSync(previous, path.dirname(file));
    }
    expect(() => verifyConsumers(root, true)).toThrow();
    expect(fs.readFileSync(manifest)).toEqual(bytes);
    expect(fs.existsSync(path.join(root, template))).toBe(false);
  }
);
