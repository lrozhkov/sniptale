import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import {
  normalizeNpmRuntime,
  validateNpmInputs,
  validateNpmRuntimeEnvironment,
} from './npm-runtime.mjs';
import { npmAdapterFiles } from './npm-adapter/verify.mjs';
import { createRuntimeParityReceipt } from './runtime-parity.mjs';

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options });
  if (result.status !== 0) throw new Error(`${command} failed with status ${result.status}.`);
}

function requireToolVersion({ args, cwd, environment, executable, expected, name }) {
  const result = spawnSync(executable, args, {
    cwd,
    encoding: 'utf8',
    env: normalizedProxyEnvironment(environment),
  });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  if (result.status !== 0 || !output.includes(expected)) {
    throw new Error(`${name} version drift: expected ${expected}, got ${output.trim()}`);
  }
}

function normalizedProxyEnvironment(environment = process.env) {
  const result = { ...environment };
  for (const name of [
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'ALL_PROXY',
    'http_proxy',
    'https_proxy',
    'all_proxy',
  ]) {
    const value = result[name];
    if (typeof value !== 'string' || value.trim().length === 0) {
      delete result[name];
    } else if (!/^https?:\/\//iu.test(value)) {
      result[name] = `http://${value}`;
    }
  }
  return result;
}

function validateDownloadTool(tool) {
  const url = new URL(tool?.url);
  if (url.protocol !== 'https:' || url.origin !== 'https://github.com') {
    throw new Error(`Local CI tool URL is outside the trusted origin: ${url.origin}`);
  }
  if (!/^[a-f0-9]{64}$/u.test(tool?.sha256 ?? '')) {
    throw new Error(`Local CI tool has a malformed SHA-256 lock: ${url.href}`);
  }
  return { url: url.href, sha256: tool.sha256 };
}

async function download(tool, destination) {
  const locked = validateDownloadTool(tool);
  const response = await fetch(locked.url);
  if (!response.ok) throw new Error(`Download failed (${response.status}): ${locked.url}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const digest = sha256(bytes);
  if (digest !== locked.sha256) throw new Error(`SHA-256 drift for ${locked.url}: ${digest}`);
  fs.writeFileSync(destination, bytes, { flag: 'wx', mode: 0o755 });
}

function validateLock(lock) {
  if (lock?.schemaVersion !== 1 || lock.platform !== 'linux/amd64') {
    throw new Error('Local CI toolchain requires the locked Linux/amd64 toolchain.');
  }
}

function npmRuntimeDigest() {
  const files = [
    'npm-runtime.mjs',
    'runtime-parity.mjs',
    ...npmAdapterFiles.map((name) => 'npm-adapter/' + name),
  ];
  const inputs = files.map((name) => [
    name,
    sha256(fs.readFileSync(path.join('tooling/ci', name))),
  ]);
  inputs.push(['package.json', sha256(fs.readFileSync('tooling/configs/ci/npm/package.json'))]);
  return Buffer.from(sha256(JSON.stringify(inputs)), 'hex');
}

function readLockedToolchainInputs() {
  const lockBytes = fs.readFileSync('tooling/configs/ci/toolchain.lock.json');
  const mutationPackageBytes = fs.readFileSync('tooling/test/mutation/package.json');
  const mutationLockBytes = fs.readFileSync('tooling/test/mutation/package-lock.json');
  const lock = JSON.parse(lockBytes);
  const mutationPackage = JSON.parse(mutationPackageBytes);
  validateLock(lock);
  if (
    sha256(mutationPackageBytes) !== lock.mutationRunner.packageJsonSha256 ||
    sha256(mutationLockBytes) !== lock.mutationRunner.packageLockSha256
  ) {
    throw new Error('Mutation runner inputs drifted from toolchain.lock.json.');
  }
  return { lock, lockBytes, mutationLockBytes, mutationPackage, mutationPackageBytes };
}

export function resolveLocalExecutionEnvironmentIdentity() {
  const { lockBytes, mutationLockBytes, mutationPackageBytes } = readLockedToolchainInputs();
  const toolchain = sha256(
    Buffer.concat([lockBytes, npmRuntimeDigest(), mutationPackageBytes, mutationLockBytes])
  );
  return {
    kind: 'host-wsl',
    digest: `sha256:${sha256(
      JSON.stringify({
        node: process.version,
        platform: process.platform,
        architecture: process.arch,
        toolchain,
      })
    )}`,
  };
}

function validateHostRuntime({ environment, lock }) {
  createRuntimeParityReceipt({
    environment: normalizedProxyEnvironment(environment),
    lock,
  });
}

async function provisionCommonTools({ bin, downloads, lock }) {
  await download(lock.osvScanner, path.join(bin, 'osv-scanner'));
  await download(lock.gitleaks, path.join(downloads, 'gitleaks.tar.gz'));
  run('tar', ['-xzf', path.join(downloads, 'gitleaks.tar.gz'), '-C', bin, 'gitleaks']);
  await download(lock.actionlint, path.join(downloads, 'actionlint.tar.gz'));
  run('tar', ['-xzf', path.join(downloads, 'actionlint.tar.gz'), '-C', bin, 'actionlint']);
}

function provisionNpmRuntime({ environment, lock, root }) {
  fs.mkdirSync(root);
  for (const name of ['package.json', 'package-lock.json'])
    fs.cpSync(path.join('tooling/configs/ci/npm', name), path.join(root, name));
  validateNpmInputs(root, lock);
  run('npm', ['ci', '--ignore-scripts', '--prefix', root], {
    cwd: root,
    env: normalizedProxyEnvironment(environment),
  });
  normalizeNpmRuntime(root, lock);
}

async function provisionReleaseTools({ downloads, environment, lock, mutation, root }) {
  await download(lock.codeql, path.join(downloads, 'codeql.tar.gz'));
  run('tar', ['-xzf', path.join(downloads, 'codeql.tar.gz'), '-C', root]);
  fs.mkdirSync(mutation);
  for (const name of ['package.json', 'package-lock.json']) {
    fs.cpSync(path.join('tooling/test/mutation', name), path.join(mutation, name));
  }
  run('npm', ['ci', '--ignore-scripts', '--prefix', mutation], {
    env: normalizedProxyEnvironment(environment),
  });
}

function validateToolchainFiles({
  bin,
  codeql,
  environment,
  lane,
  lock,
  lockDigest,
  markerValue,
  mutation,
  mutationVersion,
}) {
  if (
    markerValue.lane !== lane ||
    markerValue.lockDigest !== lockDigest ||
    markerValue.ready !== true
  ) {
    throw new Error('Local CI toolchain marker does not match its lock.');
  }
  const executables = [
    path.join(bin, 'osv-scanner'),
    path.join(bin, 'gitleaks'),
    path.join(bin, 'actionlint'),
    ...(lane === 'release'
      ? [
          path.join(codeql, 'codeql'),
          path.join(mutation, 'node_modules/@stryker-mutator/core/bin/stryker.js'),
        ]
      : []),
  ];
  for (const executable of executables) {
    if (!fs.existsSync(executable)) {
      throw new Error(`Local CI toolchain is incomplete: ${executable}`);
    }
  }
  for (const tool of [
    {
      name: 'OSV Scanner',
      executable: path.join(bin, 'osv-scanner'),
      args: ['--version'],
      expected: lock.osvScanner.version,
    },
    {
      name: 'Gitleaks',
      executable: path.join(bin, 'gitleaks'),
      args: ['version'],
      expected: lock.gitleaks.version,
    },
    {
      name: 'actionlint',
      executable: path.join(bin, 'actionlint'),
      args: ['-version'],
      expected: lock.actionlint.version,
    },
    ...(lane === 'release'
      ? [
          {
            name: 'CodeQL',
            executable: path.join(codeql, 'codeql'),
            args: ['version'],
            expected: lock.codeql.version,
          },
          {
            name: 'Stryker',
            executable: process.execPath,
            args: [
              path.join(mutation, 'node_modules/@stryker-mutator/core/bin/stryker.js'),
              '--version',
            ],
            expected: mutationVersion,
          },
          {
            name: 'Stryker TypeScript',
            executable: process.execPath,
            args: [
              '--input-type=module',
              '--eval',
              "const { default: ts } = await import('typescript'); process.stdout.write(ts.version);",
            ],
            cwd: mutation,
            expected: lock.projectToolchain.typescriptCompilerApi.version,
          },
        ]
      : []),
  ]) {
    requireToolVersion({ ...tool, environment });
  }
}

function readToolchainMarker(marker) {
  try {
    return JSON.parse(fs.readFileSync(marker, 'utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

function createToolchainEnvironment({ bin, codeql, environment, lane, lockDigest, mutation, npm }) {
  const result = normalizedProxyEnvironment(environment);
  result.PATH = [
    path.join(npm, 'node_modules/.bin'),
    bin,
    ...(lane === 'release' ? [codeql] : []),
    result.PATH,
  ]
    .filter(Boolean)
    .join(path.delimiter);
  result.SNIPTALE_OSV_SCANNER_BIN = path.join(bin, 'osv-scanner');
  result.SNIPTALE_GITLEAKS_BIN = path.join(bin, 'gitleaks');
  if (lane === 'release') {
    result.SNIPTALE_CODEQL_BIN = path.join(codeql, 'codeql');
    result.SNIPTALE_MUTATION_CLI = path.join(
      mutation,
      'node_modules/@stryker-mutator/core/bin/stryker.js'
    );
  }
  result.SNIPTALE_LOCAL_TOOLCHAIN_DIGEST = lockDigest;
  return result;
}

async function provisionLocalToolchain(paths) {
  const { bin, codeql, environment, lane, lock, lockDigest, marker, mutation, npm, root } = paths;
  fs.rmSync(root, { recursive: true, force: true });
  fs.mkdirSync(bin, { recursive: true, mode: 0o700 });
  const downloads = path.join(root, 'downloads');
  fs.mkdirSync(downloads, { mode: 0o700 });
  provisionNpmRuntime({ environment, lock, root: npm });
  const installEnvironment = createToolchainEnvironment({
    bin,
    codeql,
    environment,
    lane,
    lockDigest,
    mutation,
    npm,
  });
  validateNpmRuntimeEnvironment(npm, lock, installEnvironment);
  await provisionCommonTools({ bin, downloads, lock });
  if (lane === 'release') {
    await provisionReleaseTools({
      downloads,
      environment: installEnvironment,
      lock,
      mutation,
      root,
    });
  }
  fs.rmSync(downloads, { recursive: true, force: true });
  const markerValue = { schemaVersion: 1, lane, lockDigest, ready: true };
  fs.writeFileSync(marker, `${JSON.stringify(markerValue, null, 2)}\n`, { flag: 'wx' });
  return markerValue;
}

export async function ensureLocalToolchain({ environment = process.env, lane = 'release' } = {}) {
  if (!['proof', 'release'].includes(lane))
    throw new Error(`Unknown local toolchain lane: ${lane}`);
  const { lock, lockBytes, mutationLockBytes, mutationPackage, mutationPackageBytes } =
    readLockedToolchainInputs();
  validateHostRuntime({ environment, lock });
  const lockDigest = sha256(
    Buffer.concat([
      Buffer.from(`${lane}\0`),
      lockBytes,
      npmRuntimeDigest(),
      ...(lane === 'release' ? [mutationPackageBytes, mutationLockBytes] : []),
    ])
  );
  const root = path.join(
    os.homedir(),
    '.cache',
    'sniptale',
    'ci-toolchain',
    `${lane}-${lockDigest}`
  );
  const marker = path.join(root, 'ready.json');
  const bin = path.join(root, 'bin');
  const codeql = path.join(root, 'codeql');
  const mutation = path.join(root, 'mutation');
  const npm = path.join(root, 'npm');
  validateNpmInputs(path.resolve('tooling/configs/ci/npm'), lock);
  const paths = {
    bin,
    codeql,
    environment,
    lane,
    lock,
    lockDigest,
    marker,
    mutation,
    npm,
    root,
    mutationVersion: mutationPackage.devDependencies['@stryker-mutator/core'],
  };
  const markerValue = readToolchainMarker(marker) ?? (await provisionLocalToolchain(paths));
  validateNpmRuntimeEnvironment(npm, lock, createToolchainEnvironment(paths));
  validateToolchainFiles({ ...paths, markerValue });
  return {
    environment: createToolchainEnvironment({ ...paths, environment }),
    lockDigest,
    root,
  };
}
