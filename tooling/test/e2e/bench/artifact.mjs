import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { buildSync } from 'esbuild';
import {
  resolveRepositoryRegularFile,
  resolveRepositoryWritePath,
  walkRepositoryDirectories,
  walkRepositoryFiles,
} from '../../../qa/policy/paths/repository-contained-paths.mjs';
import { readProofInput, sha256ProofInput } from '../../../qa/proof/contracts/proof-input.mjs';
import { E2E_BUILD_DIRS } from '../local-profiles.mjs';
import { testArtifactDigest } from '../test-build-proof.mjs';
import { casesDigest } from './assignment.mjs';

const PACKAGES = ['playwright', 'playwright-core', '@playwright/test'];
const FIXTURE =
  /^(?:tooling\/test\/(e2e|harness)|apps\/extension\/src|packages\/(platform|runtime-contracts)\/src)\/[\w./-]+\.ts$/u;

function dependencies(root, specs) {
  // Resolve imports only. Playwright transforms the actual source on both machines.
  const result = buildSync({
    absWorkingDir: root,
    entryPoints: [...specs, 'playwright.config.ts'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    logLevel: 'silent',
    external: ['playwright', '@playwright/test'],
    metafile: true,
    write: false,
    outdir: 'out',
  });
  const inputs = Object.keys(result.metafile.inputs);
  const catalogs = /^apps\/extension\/src\/platform\/i18n\/catalogs\/(?:en|ru)\.json$/u;
  if (
    inputs.some(
      (file) => file !== 'playwright.config.ts' && !FIXTURE.test(file) && !catalogs.test(file)
    )
  )
    throw new Error('Unsupported browser fixture import');
  return inputs;
}

function contents(root, specs) {
  return new Set([
    'package.json',
    'tsconfig.json',
    'packages/platform/package.json',
    'packages/runtime-contracts/package.json',
    'tooling/test/e2e/execution-reporter.mjs',
    'tooling/test/e2e/bench/assignment.mjs',
    ...dependencies(root, specs),
    ...PACKAGES.flatMap((name) => walkRepositoryFiles(root, 'node_modules/' + name)),
    ...walkRepositoryFiles(root, E2E_BUILD_DIRS.test),
  ]);
}

function transferable(root, file, seen) {
  if (
    !/^[\w@+./-]+$/u.test(file) ||
    seen.has(file.toLowerCase()) ||
    file
      .split('/')
      .some(
        (part) =>
          (part.startsWith('.') && part !== '.tmp') ||
          /^(?:con|nul|prn|aux|com\d|lpt\d)(?:\.|$)|\.$/iu.test(part)
      )
  )
    throw new Error('Unsafe Windows package path');
  seen.add(file.toLowerCase());
  const source = resolveRepositoryRegularFile(root, file);
  if (fs.lstatSync(source).nlink !== 1) throw new Error('Shared browser package input');
  const bytes = readProofInput(source);
  if (bytes.includes(root) || (process.env.HOME && bytes.includes(process.env.HOME + '/')))
    throw new Error('Local path in browser package');
  return bytes;
}

// Copy regular bytes, never directory entries or links supplied by the checkout. The private
// staging directory also keeps a concurrent rename from redirecting the archiver.
export function packageAssignment({ root, home }, { windows, list }) {
  for (const dir of ['', 'apps/extension/']) {
    if (
      ['.env', '.env.local', '.env.test-e2e', '.env.test-e2e.local'].some((name) =>
        fs.existsSync(path.resolve(root, dir + name))
      )
    )
      throw new Error('Local environment files cannot supply a bench build');
  }
  const stage = path.join(home, 'stage');
  fs.mkdirSync(stage, { mode: 0o700 });
  const seen = new Set();
  const specs = [...new Set(windows.map((row) => row.file))].sort();
  const hashes = {};
  for (const file of contents(root, specs)) {
    const bytes = transferable(root, file, seen);
    const target = path.join(stage, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, bytes, { flag: 'wx' });
    hashes[file] = sha256ProofInput(bytes);
  }
  // A file could change while it was being copied, even if the original tree is later restored.
  for (const dir of walkRepositoryDirectories(root, E2E_BUILD_DIRS.test))
    fs.mkdirSync(path.join(stage, dir), { recursive: true });
  const output = testArtifactDigest(stage);
  fs.writeFileSync(path.join(stage, 'bench-list.txt'), list, { flag: 'wx' });
  hashes['bench-list.txt'] = sha256ProofInput(list);
  fs.writeFileSync(path.join(stage, 'bench-files.json'), JSON.stringify(hashes), { flag: 'wx' });
  const archive = path.join(home, 'bundle.tgz');
  const result = spawnSync(
    '/usr/bin/tar',
    [
      '--format=gnu',
      '--sort=name',
      '--mtime=@0',
      '--owner=0',
      '--group=0',
      '--numeric-owner',
      '-czf',
      archive,
      '.',
    ],
    { cwd: stage, env: { PATH: '/usr/bin:/bin' } }
  );
  if (result.status !== 0 || result.signal) throw new Error('Browser package failed');
  const runner = transferable(root, 'tooling/test/e2e/bench/windows.mjs', seen);
  fs.writeFileSync(path.join(home, 'windows.mjs'), runner, { flag: 'wx' });
  return {
    archive: sha256ProofInput(readProofInput(archive)),
    bytes: fs.statSync(archive).size,
    output,
    runner: sha256ProofInput(runner),
    cases: casesDigest(windows),
    specs,
  };
}

// A sealed plan names the immutable content of this one private file. Never accept a path
// or a command from a cached record. Authorization to run the harness is not stored here.
const READY = '.tmp/qa/bench-ready.tgz';

export function retainPacket(home) {
  const dst = resolveRepositoryWritePath(process.cwd(), READY);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  const tmp = dst + '.' + process.pid;
  fs.copyFileSync(path.join(home, 'bundle.tgz'), tmp, fs.constants.COPYFILE_EXCL);
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, dst);
}

export function restorePacket(home, packet) {
  const files = [
    [READY, 'bundle.tgz', packet.archive],
    ['tooling/test/e2e/bench/windows.mjs', 'windows.mjs', packet.runner],
  ];
  for (const [source, name, hash] of files) {
    const bytes = readProofInput(resolveRepositoryRegularFile(process.cwd(), source));
    if (sha256ProofInput(bytes) !== hash) throw new Error('Changed prepared bench packet');
    fs.writeFileSync(path.join(home, name), bytes, { flag: 'wx', mode: 0o600 });
  }
}

export function releasePacket() {
  const file = resolveRepositoryWritePath(process.cwd(), READY);
  if (fs.existsSync(file)) fs.unlinkSync(file);
}
