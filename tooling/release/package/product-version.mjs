import { globSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

import { renderDocumentationFacts } from '../../qa/policy/documentation/documentation-facts/check.mjs';
import { prepareRepositoryDependencyLegal } from '../dependency-legal/generate-dependency-legal.mjs';
import { productVersion } from './build-identity.mjs';
import { readPackageInput } from './package-input.mjs';

function versionInput(root, file) {
  const reason = `Unexpected release output: ${file}`;
  if (!file.startsWith(root + sep) || realpathSync(file) !== file) throw Error(reason);
  return readPackageInput(file, reason);
}

function check(value, expected, location) {
  if (value !== expected) throw Error(`Version drift in ${location}.`);
}

/** Only workspace metadata and exact links between the declared packages belong to this version. */
async function versionFiles(root, next) {
  const files = new Map();
  const read = async (file) => {
    const { contents } = await versionInput(root, join(root, file));
    return JSON.parse(contents.toString('utf8'));
  };
  const save = (file, value) => files.set(join(root, file), `${JSON.stringify(value, null, 2)}\n`);
  const pkg = await read('package.json');
  const current = productVersion(pkg.version);
  const lock = await read('package-lock.json');
  check(lock.version, current, 'package-lock.json');
  const workspaces = globSync(pkg.workspaces, { cwd: root }).map((dir) => dir.split(sep).join('/'));
  const packages = new Map([['', pkg]]);
  for (const dir of workspaces) {
    const member = await read(`${dir}/package.json`);
    check(member.private, true, dir);
    packages.set(dir, member);
  }
  const names = new Set([...packages.values()].map(({ name }) => name));
  const layoutFile = 'apps/extension/build/layout.data.json';
  const layout = await read(layoutFile);
  for (const [dir, member] of packages) {
    const file = dir ? `${dir}/package.json` : 'package.json';
    const locked = lock.packages[dir];
    check(locked?.name, member.name, file);
    check(locked.version, current, file);
    check(member.version, current, file);
    for (const group of [
      'dependencies',
      'devDependencies',
      'peerDependencies',
      'optionalDependencies',
    ]) {
      for (const name of names) {
        const pin = member[group]?.[name];
        check(locked[group]?.[name], pin, `${file} ${name} lock`);
        if (pin === undefined) continue;
        check(pin, current, `${file} ${name}`);
        member[group][name] = next;
        locked[group][name] = next;
      }
    }
    member.version = next;
    locked.version = next;
    save(file, member);
  }
  const extension = packages.get('apps/extension');
  for (const name of names) {
    if (extension.dependencies[name])
      check(layout.appWorkspaceDependencies[name], current, layoutFile);
  }
  for (const [name, pin] of Object.entries(layout.appWorkspaceDependencies)) {
    check(names.has(name), true, layoutFile);
    check(pin, current, layoutFile);
    check(extension.dependencies[name], next, layoutFile);
    layout.appWorkspaceDependencies[name] = next;
  }
  lock.version = next;
  save('package-lock.json', lock);
  save(layoutFile, layout);
  const manifestPath = join(root, 'apps/extension/manifest.json');
  const source = (await versionInput(root, manifestPath)).contents.toString('utf8');
  const manifest = JSON.parse(source);
  check(manifest.version, current, manifestPath);
  check(manifest.version_name.split(' ')[0], current, manifestPath);
  // Preserve the authored formatting of permission lists and the release stage.
  const updated = source.replace(
    /^(\s*"(?:version|version_name)"\s*:\s*")\d+\.\d+\.\d+/gmu,
    (_, prefix) => prefix + next
  );
  const result = JSON.parse(updated);
  check(result.version, next, manifestPath);
  check(result.version_name, next + manifest.version_name.slice(current.length), manifestPath);
  files.set(manifestPath, updated);
  return files;
}

async function generatedFiles(root) {
  const { files } = await prepareRepositoryDependencyLegal(root);
  files.set(join(root, 'docs/engineering/project-facts.md'), renderDocumentationFacts(root));
  return files;
}

function replace(file, contents, mode) {
  const temporary = `${file}.${process.pid}.version`;
  writeFileSync(temporary, contents, { flag: 'wx', mode });
  try {
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
}

/** Regenerate against the proposed metadata. Restore exact bytes on a generator or write failure. */
export async function setProductVersion(directory, value, generate = generatedFiles) {
  const root = realpathSync(directory);
  const next = productVersion(value);
  const originals = new Map();
  async function apply(files) {
    for (const [file, contents] of files) {
      const { contents: before, mode } = await versionInput(root, file);
      if (before.equals(Buffer.from(contents))) continue;
      replace(file, contents, mode);
      originals.set(file, { before, mode });
    }
  }
  try {
    await apply(await versionFiles(root, next));
    await apply(await generate(root));
  } catch (error) {
    for (const [file, { before, mode }] of originals) replace(file, before, mode);
    throw error;
  }
  return originals.size;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv.length !== 3) throw Error('Usage: npm run release:version -- X.Y.Z');
  const count = await setProductVersion(process.cwd(), process.argv[2]);
  process.stdout.write(`Sniptale ${process.argv[2]} (${count} files updated)\n`);
}
