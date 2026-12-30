import {
  cpSync,
  linkSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { setProductVersion } from './product-version.mjs';

const roots: string[] = [];
const manifest = 'apps/extension/manifest.json';
const layout = 'apps/extension/build/layout.data.json';
const packages = [
  'package.json',
  'apps/extension/package.json',
  ...['foundation', 'platform', 'runtime-contracts', 'ui'].map(
    (name) => `packages/${name}/package.json`
  ),
];
const inputs = [...packages, 'package-lock.json', layout, manifest];
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'sniptale-version-'));
  roots.push(root);
  for (const name of inputs) cpSync(name, join(root, name));
  const read = (file: string) => JSON.parse(readFileSync(join(root, file), 'utf8'));
  const snapshot = () => inputs.map((name) => readFileSync(join(root, name), 'utf8'));
  return { root, read, snapshot };
}
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { force: true, recursive: true });
});

it('synchronizes exact workspace pins and preserves all external packages and release stage', async () => {
  const { root, read } = fixture();
  const before = read('package-lock.json');
  const current = before.version;
  const next = current === '4.3.2' ? '4.3.3' : '4.3.2';
  const display = read(manifest).version_name;
  const external = (lock: typeof before) =>
    Object.entries(lock.packages).filter(([path]) => path.includes('node_modules/'));
  const generate = async () => new Map();
  expect(await setProductVersion(root, next, generate)).toBe(inputs.length);
  const lock = read('package-lock.json');
  expect(lock.version).toBe(next);
  expect(external(lock)).toEqual(external(before));
  for (const file of packages) {
    const member = read(file);
    const locked = lock.packages[file === 'package.json' ? '' : dirname(file)];
    expect(member.version).toBe(next);
    expect(locked.version).toBe(next);
    for (const group of ['dependencies', 'devDependencies']) {
      expect(member[group]).toEqual(locked[group]);
      for (const [name, pin] of Object.entries(member[group] ?? {})) {
        if (name.startsWith('@sniptale/')) expect(pin).toBe(next);
      }
    }
  }
  expect(read(manifest)).toMatchObject({
    version: next,
    version_name: display.replace(current, next),
  });
  expect(new Set(Object.values(read(layout).appWorkspaceDependencies))).toEqual(new Set([next]));
  expect(await setProductVersion(root, next, generate)).toBe(0);
});

it('keeps the original metadata and its link on a refused version update', async () => {
  const { root, snapshot } = fixture();
  const before = snapshot();
  const linked = join(root, 'linked-manifest.json');
  linkSync(join(root, manifest), linked);
  await expect(setProductVersion(root, '4.3.2', async () => new Map())).rejects.toThrow(
    'Unexpected release output'
  );
  expect(snapshot()).toEqual(before);
  expect(readFileSync(linked)).toEqual(readFileSync(join(root, manifest)));
  expect(lstatSync(linked).nlink).toBe(2);
});

it('refuses invalid versions and drift and restores exact inputs after a generator failure', async () => {
  const { root, read, snapshot } = fixture();
  const initial = snapshot();
  for (const input of ['0.0.0', '01.2.3', '1.2', '1.2.3.4', '1.2.65536', '1.2.3-beta', '1.2.3 '])
    await expect(setProductVersion(root, input)).rejects.toThrow(/X\.Y\.Z/u);
  await expect(
    setProductVersion(root, '1.2.3', async () => {
      expect(read('package.json').version).toBe('1.2.3');
      throw Error('legal generation failed');
    })
  ).rejects.toThrow('legal generation failed');
  expect(snapshot()).toEqual(initial);
  const lock = read('package-lock.json');
  lock.packages[''].devDependencies['@sniptale/ui'] = 'unrelated';
  writeFileSync(join(root, 'package-lock.json'), JSON.stringify(lock));
  const onDrift = snapshot();
  await expect(setProductVersion(root, '1.2.3')).rejects.toThrow(/Version drift/u);
  expect(snapshot()).toEqual(onDrift);
});
