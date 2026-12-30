import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { cp, lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  collectReleaseLegalSourceFiles,
  readOssReleasePolicy,
} from '../policy/oss-release-policy.mjs';
import { readPackageInput } from './package-input.mjs';

const assets = ['index.html', 'engine.js'];
const manifest = z.looseObject({
  revision: z.string().regex(/^[a-f0-9]{40}$/u),
  allowlist: z.tuple([z.literal('index.html'), z.literal('engine.js')]),
  resources: z
    .array(
      z.strictObject({
        file: z.enum(assets),
        sha256: z.string().regex(/^[a-f0-9]{64}$/u),
      })
    )
    .length(2),
  packages: z.array(z.unknown()).min(1),
});
const digest = (data) => createHash('sha256').update(data).digest('hex');

function check(ok) {
  if (!ok) throw new Error('Invalid editor render package');
}

async function inventory(directory, expected, prefix = '') {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const name = prefix + entry.name;
    if (entry.isDirectory()) {
      check([...expected.keys()].some((path) => path.startsWith(name + '/')));
      await inventory(join(directory, entry.name), expected, name + '/');
    } else {
      check(entry.isFile() && expected.has(name));
    }
  }
}

async function checkedFile(directory, name) {
  const { contents } = await readPackageInput(
    join(directory, name),
    'Invalid editor render package'
  );
  check(contents.length > 0);
  return contents;
}

async function renderFiles(input, output) {
  check((await lstat(input)).isDirectory());
  const source = await checkedFile(input, 'manifest.json');
  const metadata = manifest.parse(JSON.parse(source.toString()));
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  check(metadata.revision === revision);
  const expected = new Map(metadata.resources.map(({ file, sha256 }) => [file, sha256]));
  check(expected.size === assets.length);

  // Only the repository inventory may name license and modified-source files.
  const { entries } = JSON.parse(await readFile('THIRD_PARTY_DEPENDENCIES.json', 'utf8'));
  for (const item of metadata.packages) {
    const entry = entries.find((candidate) => isDeepStrictEqual(candidate, item));
    check(entry);
    for (const { archivePath, sha256 } of [entry, ...(entry.modifiedSource?.files ?? [])]) {
      check(
        archivePath.startsWith('LICENSES/') &&
          !archivePath.includes('\\') &&
          archivePath.split('/').every((part) => part && part !== '..' && part !== '.') &&
          !expected.has(archivePath)
      );
      expected.set(archivePath, sha256);
    }
  }
  await inventory(input, new Set(['manifest.json', ...expected.keys()]));
  const files = new Map();
  for (const [name, hash] of expected) {
    const data = await checkedFile(input, name);
    check(digest(data) === hash);
    if (assets.includes(name)) files.set(name, data);
    else check(digest(await checkedFile(output, name)) === hash);
  }
  return files;
}

async function packageNotices(output) {
  if (!(await lstat(output)).isDirectory() || (await readdir(output)).length)
    throw new Error('Expected an empty editor package directory');
  // npm ships the modified source with its notices. The extension installer has a separate policy.
  const files = await collectReleaseLegalSourceFiles(process.cwd(), { includeSource: true });
  for (const { relativePath, contents } of files) {
    const allowed =
      relativePath.startsWith('LICENSES/') ||
      relativePath.startsWith('apps/extension/') ||
      ['LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES.md', 'THIRD_PARTY_DEPENDENCIES.json'].includes(
        relativePath
      );
    if (
      !allowed ||
      /[\\:]/u.test(relativePath) ||
      relativePath.split('/').some((part) => !part || part === '..' || part === '.')
    )
      throw new Error('Invalid editor notice path: ' + relativePath);
    const path = join(output, relativePath);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, contents, { flag: 'wx' });
  }
}

function expectedDigests() {
  const { legalFiles, dependencyLegal } = readOssReleasePolicy();
  const expected = new Map(legalFiles.map(({ archivePath, sha256 }) => [archivePath, sha256]));
  const clark = dependencyLegal.bundledAssets.find(({ id }) => id === 'clark-x2');
  const model = clark?.artifacts.find(({ path }) => path.endsWith('/model.bin'));
  if (!model?.sha256) throw new Error('Missing Clark model digest');
  expected.set('web/assets/model.bin', model.sha256);
  return expected;
}

async function editorPackagePaths(output, expected) {
  const required = new Set([
    'editor.mjs',
    'tracks.json',
    ...assets.map((file) => 'render/' + file),
  ]);
  const paths = new Set();
  for (const entry of await readdir(output, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    const path = join(entry.parentPath, entry.name);
    const name = relative(output, path).split(sep).join('/');
    if (!entry.isFile() || (await lstat(path)).nlink !== 1)
      throw new Error('Invalid editor package entry: ' + name);
    if (name === 'package.json') continue;
    if (
      !required.has(name) &&
      !expected.has(name) &&
      !name.startsWith('web/') &&
      !name.startsWith('skills/')
    )
      throw new Error('Unexpected editor package file: ' + name);
    paths.add(name);
  }
  const missing = [...required, ...expected.keys()].filter((name) => !paths.has(name));
  if (missing.length) throw new Error('Missing editor package file: ' + missing.join(', '));
  return [...paths].sort();
}

/** Check the npm inventory and bind all shipped bytes to the manifest before adding its build ID. */
export async function editorBuildId(output, metadata) {
  const expected = expectedDigests();
  const paths = await editorPackagePaths(output, expected);
  const buildHash = createHash('sha256').update(JSON.stringify(metadata));
  for (const name of paths) {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(join(output, name))) hash.update(chunk);
    const bytes = hash.digest();
    if (expected.has(name) && bytes.toString('hex') !== expected.get(name))
      throw new Error('Editor package digest mismatch: ' + name);
    buildHash.update(JSON.stringify(name)).update(bytes);
  }
  return buildHash.digest('hex');
}

/** Only an explicit build for this package can supply the private render page. */
export async function packageEditorWeb(output, { work = resolve('.tmp'), buildRender } = {}) {
  await packageNotices(output);
  const web = join(work, 'editor-web');
  check((await lstat(web)).isDirectory());
  await cp(web, join(output, 'web'), {
    recursive: true,
    async filter(path) {
      check(path !== join(web, 'render') && !(await lstat(path)).isSymbolicLink());
      return true;
    },
  });
  if (!buildRender) return;
  const input = join(work, 'editor-render');
  await buildRender(input);
  const files = await renderFiles(input, output);
  const target = join(output, 'render');
  await mkdir(target);
  for (const [name, data] of files) await writeFile(join(target, name), data, { flag: 'wx' });
}
