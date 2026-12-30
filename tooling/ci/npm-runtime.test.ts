import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import {
  normalizeNpmRuntime,
  validateNpmInputs,
  validateNpmRuntime,
  validateNpmRuntimeEnvironment,
} from './npm-runtime.mjs';

const GLOB_NPM_CONSUMERS = [
  '@npmcli/map-workspaces',
  '@npmcli/package-json',
  'cacache',
  'npm-packlist',
] as const;

const MINIMATCH_NPM_CONSUMERS = [
  '@npmcli/arborist',
  '@npmcli/map-workspaces',
  '@tufjs/models',
  'libnpmdiff',
] as const;

const SEMVER_NPM_CONSUMERS = [
  '@npmcli/arborist',
  '@npmcli/config',
  '@npmcli/fs',
  '@npmcli/git',
  '@npmcli/metavuln-calculator',
  '@npmcli/package-json',
  'init-package-json',
  'libnpmexec',
  'libnpmpublish',
  'libnpmversion',
  'node-gyp',
  'npm-install-checks',
  'npm-package-arg',
  'npm-pick-manifest',
] as const;

const ALL_NPM_SUBPACKAGES = [
  ...new Set([
    ...GLOB_NPM_CONSUMERS,
    ...MINIMATCH_NPM_CONSUMERS,
    ...SEMVER_NPM_CONSUMERS,
    'make-fetch-happen',
    'pacote',
    'socks',
    '@npmcli/query',
    'unrelated',
  ]),
];

const roots: string[] = [];
function writePackage(directory: string, name: string, version: string) {
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(
    path.join(directory, 'package.json'),
    JSON.stringify({ name, version, main: 'index.js' })
  );
  fs.writeFileSync(path.join(directory, 'index.js'), 'module.exports = {};');
}
const canonicalRoot = ['/opt/sniptale-npm', path.resolve('tooling/configs/ci/npm')].find(
  (candidate) => fs.existsSync(path.join(candidate, 'node_modules/npm/package.json'))
);

function copyReviewedConsumers(npmRoot: string, packages: Record<string, unknown>) {
  const inputs = JSON.parse(fs.readFileSync('tooling/ci/npm-adapter/inputs.json', 'utf8'));
  const root = path.join(canonicalRoot!, 'node_modules/npm');
  for (const relative of Object.keys(inputs.files)) {
    const file = path.join(npmRoot, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.copyFileSync(path.join(root, relative), file);
    if (path.basename(file) !== 'package.json') continue;
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
    packages[path.join('node_modules/npm', path.dirname(relative))] = manifest;
    if (relative !== 'package.json') {
      const entry = path.join(path.dirname(file), manifest.main);
      if (!fs.existsSync(entry)) fs.writeFileSync(entry, 'module.exports = {};');
    }
  }
}

function runtimeFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sniptale-npm-runtime-'));
  roots.push(root);
  const dependencies = {
    npm: '12.2.1',
    tar: '8.1.12',
    'brace-expansion': '5.0.12',
    glob: '14.0.9',
    undici: '6.29.2',
    'http-cache-semantics': '4.3.0',
    'ip-address': '10.7.4',
    minimatch: '11.0.13',
    'postcss-selector-parser': '7.1.8',
    semver: '7.8.6',
  };
  const packages: Record<string, unknown> = { '': { dependencies } };
  for (const [name, version] of Object.entries(dependencies)) {
    writePackage(path.join(root, 'node_modules', name), name, version);
    packages[`node_modules/${name}`] = { version };
  }
  const npmRoot = path.join(root, 'node_modules/npm');
  for (const name of ALL_NPM_SUBPACKAGES)
    writePackage(path.join(npmRoot, 'node_modules', name), name, '1.0.0');
  writePackage(
    path.join(npmRoot, 'node_modules/npm-packlist/node_modules/ignore-walk'),
    'ignore-walk',
    '8.0.0'
  );
  writePackage(path.join(npmRoot, 'node_modules/brace-expansion'), 'brace-expansion', '5.0.9');
  writePackage(path.join(npmRoot, 'node_modules/glob'), 'glob', '13.0.6');
  writePackage(path.join(npmRoot, 'node_modules/minimatch'), 'minimatch', '10.2.5');
  writePackage(path.join(npmRoot, 'node_modules/semver'), 'semver', '7.8.5');
  writePackage(path.join(npmRoot, 'node_modules/undici'), 'undici', '6.28.0');
  writePackage(
    path.join(npmRoot, 'node_modules/http-cache-semantics'),
    'http-cache-semantics',
    '4.2.0'
  );
  writePackage(path.join(npmRoot, 'node_modules/ip-address'), 'ip-address', '10.5.0');
  writePackage(
    path.join(npmRoot, 'node_modules/postcss-selector-parser'),
    'postcss-selector-parser',
    '7.1.4'
  );
  fs.copyFileSync(
    'tooling/ci/fixtures/http-cache-semantics-4.3.0.fixture.txt',
    path.join(root, 'node_modules/http-cache-semantics/index.js')
  );
  for (const name of ALL_NPM_SUBPACKAGES)
    packages['node_modules/npm/node_modules/' + name] = { version: '1.0.0' };
  packages['node_modules/npm/node_modules/npm-packlist/node_modules/ignore-walk'] = {
    version: '8.0.0',
  };
  copyReviewedConsumers(npmRoot, packages);
  writePackage(path.join(npmRoot, 'node_modules/tar'), 'tar', '7.5.22');
  writePackage(path.join(npmRoot, 'node_modules/promzard'), 'promzard', '4.0.0');
  const bytes = JSON.stringify({ lockfileVersion: 3, packages });
  fs.writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: 'sniptale-ci-npm',
      private: true,
      dependencies,
      overrides: { glob: '$glob', minimatch: '$minimatch', tar: '$tar' },
    })
  );
  fs.writeFileSync(path.join(root, 'package-lock.json'), bytes);
  const lock = {
    node: {
      npmVersion: '12.2.1',
      npmLockSha256: crypto.createHash('sha256').update(bytes).digest('hex'),
    },
  };
  return { root, npmRoot, lock };
}
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

it('normalizes only reviewed bundles and validates actual consumer resolution idempotently', () => {
  const { root, npmRoot, lock } = runtimeFixture();
  expect(() => validateNpmRuntime(root, lock)).toThrow('still resolves a bundled dependency');
  expect(normalizeNpmRuntime(root, lock)).toBe(npmRoot);
  expect(normalizeNpmRuntime(root, lock)).toBe(npmRoot);
  expect(validateNpmRuntime(root, lock)).toBe(npmRoot);
  for (const [consumer, name] of [
    ['socks', 'ip-address'],
    ['@npmcli/query', 'postcss-selector-parser'],
    ['node-gyp', 'undici'],
    ['libnpmdiff', 'tar'],
    ['node-gyp', 'tar'],
    ['pacote', 'tar'],
    ['make-fetch-happen', 'http-cache-semantics'],
    ...GLOB_NPM_CONSUMERS.map((c) => [c, 'glob'] as const),
    ...MINIMATCH_NPM_CONSUMERS.map((c) => [c, 'minimatch'] as const),
    ...SEMVER_NPM_CONSUMERS.map((c) => [c, 'semver'] as const),
  ]) {
    const resolver = createRequire(path.join(npmRoot, 'node_modules', consumer, 'index.js'));
    expect(resolver.resolve(`${name}/package.json`)).toBe(
      path.join(root, 'node_modules', name, 'package.json')
    );
  }
  const npmResolver = createRequire(path.join(npmRoot, 'package.json'));
  expect(fs.existsSync(path.join(npmRoot, 'node_modules/promzard'))).toBe(false);
  for (const name of ['glob', 'minimatch', 'semver', 'tar'] as const) {
    expect(npmResolver.resolve(`${name}/package.json`)).toBe(
      path.join(root, 'node_modules', name, 'package.json')
    );
  }
  const ignoreWalkResolver = createRequire(
    path.join(npmRoot, 'node_modules/npm-packlist/node_modules/ignore-walk/index.js')
  );
  expect(ignoreWalkResolver.resolve('minimatch/package.json')).toBe(
    path.join(root, 'node_modules/minimatch/package.json')
  );
  const globResolver = createRequire(path.join(root, 'node_modules/glob/index.js'));
  expect(globResolver.resolve('minimatch/package.json')).toBe(
    path.join(root, 'node_modules/minimatch/package.json')
  );
  expect(fs.existsSync(path.join(npmRoot, 'node_modules/unrelated/index.js'))).toBe(true);
});

it('rejects a nested vulnerable minimatch bundled under the glob replacement', () => {
  const { root, lock } = runtimeFixture();
  writePackage(path.join(root, 'node_modules/glob/node_modules/minimatch'), 'minimatch', '10.2.5');
  expect(() => normalizeNpmRuntime(root, lock)).toThrow(
    'still resolves a bundled dependency: minimatch'
  );
});

it('rejects nested vulnerable copies under every previously unverified glob, minimatch, and semver consumer', () => {
  const cases: Array<{ name: string; version: string; nestedPath: string }> = [
    { name: 'glob', version: '13.0.6', nestedPath: 'cacache/node_modules/glob' },
    { name: 'glob', version: '13.0.6', nestedPath: '@npmcli/package-json/node_modules/glob' },
    { name: 'minimatch', version: '10.2.5', nestedPath: '@npmcli/arborist/node_modules/minimatch' },
    { name: 'minimatch', version: '10.2.5', nestedPath: '@tufjs/models/node_modules/minimatch' },
    { name: 'minimatch', version: '10.2.5', nestedPath: 'libnpmdiff/node_modules/minimatch' },
    {
      name: 'minimatch',
      version: '10.2.5',
      nestedPath: 'npm-packlist/node_modules/ignore-walk/node_modules/minimatch',
    },
    { name: 'glob', version: '13.0.6', nestedPath: 'unrelated/node_modules/glob' },
    ...SEMVER_NPM_CONSUMERS.filter((consumer) => consumer !== '@npmcli/arborist').map(
      (consumer) => ({
        name: 'semver',
        version: '7.8.5',
        nestedPath: `${consumer}/node_modules/semver`,
      })
    ),
  ];
  for (const { name, version, nestedPath } of cases) {
    const { root, npmRoot, lock } = runtimeFixture();
    writePackage(path.join(npmRoot, 'node_modules', nestedPath), name, version);
    expect(() => normalizeNpmRuntime(root, lock), nestedPath).toThrow(
      `still resolves a bundled dependency: ${name}`
    );
  }
});

it('rejects a locked dependency graph that still bundles a nested patched dependency', () => {
  const { root, lock } = runtimeFixture();
  const packageLock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  packageLock.packages['node_modules/npm/node_modules/cacache/node_modules/glob'] = {
    version: '13.0.6',
  };
  const bytes = JSON.stringify(packageLock);
  fs.writeFileSync(path.join(root, 'package-lock.json'), bytes);
  const updatedLock = {
    node: {
      ...lock.node,
      npmLockSha256: crypto.createHash('sha256').update(bytes).digest('hex'),
    },
  };
  expect(() => validateNpmInputs(root, updatedLock)).toThrow(
    'still bundles a nested dependency: glob'
  );
});

it('validates the real npm tree and the node-gyp downloader before running npm commands', () => {
  expect(canonicalRoot).toBeDefined();
  const toolchainLock = JSON.parse(
    fs.readFileSync('tooling/configs/ci/toolchain.lock.json', 'utf8')
  );
  const npmRoot = validateNpmRuntime(canonicalRoot!, toolchainLock);
  const npmRequire = createRequire(path.join(npmRoot, 'package.json'));
  const expectResolvedVersion = (
    resolver: NodeRequire,
    dependency: string,
    expectedVersion: string
  ) => {
    const resolvedPackageJson = resolver.resolve(`${dependency}/package.json`);
    expect(resolvedPackageJson).toBe(
      path.join(canonicalRoot!, 'node_modules', dependency, 'package.json')
    );
    expect(JSON.parse(fs.readFileSync(resolvedPackageJson, 'utf8')).version).toBe(expectedVersion);
  };

  expectResolvedVersion(npmRequire, 'tar', '8.1.12');
  for (const name of ['node-gyp', 'pacote', 'libnpmdiff']) {
    expectResolvedVersion(createRequire(npmRequire.resolve(name)), 'tar', '8.1.12');
  }
  const init = createRequire(npmRequire.resolve('init-package-json'));
  expect(() => init.resolve('promzard')).toThrow();
  const downloadRequire = createRequire(npmRequire.resolve('node-gyp/lib/download.js'));
  expectResolvedVersion(npmRequire, 'undici', '6.29.2');
  expectResolvedVersion(downloadRequire, 'undici', '6.29.2');
  expect(downloadRequire.resolve('undici')).toBe(npmRequire.resolve('undici'));
  expect(downloadRequire('undici')).toMatchObject({
    Agent: expect.any(Function),
    EnvHttpProxyAgent: expect.any(Function),
    RetryAgent: expect.any(Function),
    fetch: expect.any(Function),
  });

  // All 5 glob consumers -> glob@14.0.9
  expectResolvedVersion(npmRequire, 'glob', '14.0.9');
  for (const consumer of GLOB_NPM_CONSUMERS) {
    expectResolvedVersion(createRequire(npmRequire.resolve(consumer)), 'glob', '14.0.9');
  }

  // All 7 minimatch consumers (including glob and nested npm-packlist/ignore-walk) -> minimatch@11.0.13
  expectResolvedVersion(npmRequire, 'minimatch', '11.0.13');
  expectResolvedVersion(createRequire(npmRequire.resolve('glob')), 'minimatch', '11.0.13');
  for (const consumer of MINIMATCH_NPM_CONSUMERS) {
    expectResolvedVersion(createRequire(npmRequire.resolve(consumer)), 'minimatch', '11.0.13');
  }
  const ignoreWalkRequire = createRequire(
    createRequire(npmRequire.resolve('npm-packlist')).resolve('ignore-walk')
  );
  expectResolvedVersion(ignoreWalkRequire, 'minimatch', '11.0.13');

  // All 15 semver consumers -> semver@7.8.6
  expectResolvedVersion(npmRequire, 'semver', '7.8.6');
  for (const consumer of SEMVER_NPM_CONSUMERS) {
    expectResolvedVersion(createRequire(npmRequire.resolve(consumer)), 'semver', '7.8.6');
  }

  // Exercise real offline npm CLI flows across packlist/ignore-walk, workspaces, arborist, pkg, and version.
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'sniptale-npm-real-flows-'));
  roots.push(workspace);
  const cache = path.join(workspace, '.npm-cache');
  fs.mkdirSync(path.join(workspace, 'packages/a'), { recursive: true });
  fs.writeFileSync(
    path.join(workspace, 'package.json'),
    JSON.stringify({
      name: 'sniptale-flow-root',
      version: '1.0.0',
      workspaces: ['packages/*'],
      files: ['index.js'],
    })
  );
  fs.writeFileSync(path.join(workspace, 'index.js'), 'module.exports = 1;\n');
  fs.writeFileSync(path.join(workspace, 'ignored.txt'), 'excluded\n');
  fs.writeFileSync(path.join(workspace, '.npmignore'), 'ignored.txt\n');
  fs.writeFileSync(
    path.join(workspace, 'packages/a/package.json'),
    JSON.stringify({ name: '@probe/a', version: '1.2.3', files: ['index.js'] })
  );
  fs.writeFileSync(path.join(workspace, 'packages/a/index.js'), 'module.exports = 2;\n');

  const npmCli = path.join(npmRoot, 'bin/npm-cli.js');
  const runNpm = (args: string[]) => {
    const result = spawnSync(process.execPath, [npmCli, ...args, '--cache', cache], {
      cwd: workspace,
      encoding: 'utf8',
      env: { ...process.env, npm_config_cache: cache, npm_config_loglevel: 'silent' },
    });
    expect(result.status, `${args.join(' ')}: ${result.stderr}`).toBe(0);
    return result.stdout.trim();
  };

  const rootPack = JSON.parse(runNpm(['pack', '--dry-run', '--json']));
  const packedPaths = rootPack['sniptale-flow-root'].files.map(
    (file: { path: string }) => file.path
  );
  expect(packedPaths).toContain('index.js');
  expect(packedPaths).not.toContain('ignored.txt');

  const workspacePack = JSON.parse(
    runNpm(['pack', '--workspace', '@probe/a', '--dry-run', '--json'])
  );
  expect(workspacePack['@probe/a'].version).toBe('1.2.3');

  const pkgOutput = runNpm(['pkg', 'get', 'name', 'version', '--workspaces']);
  expect(pkgOutput).toContain('@probe/a');
  expect(pkgOutput).toContain('1.2.3');

  const versionOutput = runNpm([
    'version',
    'patch',
    '--no-git-tag-version',
    '--workspace',
    '@probe/a',
  ]);
  expect(versionOutput).toContain('v1.2.4');

  const lsOutput = JSON.parse(runNpm(['ls', '--workspaces', '--json']));
  expect(lsOutput.name).toBe('sniptale-flow-root');
});

it('rejects lock drift before touching any bundled copy', () => {
  const { root, npmRoot, lock } = runtimeFixture();
  fs.appendFileSync(path.join(root, 'package-lock.json'), ' ');
  expect(() => normalizeNpmRuntime(root, lock)).toThrow('lock drifted');
  expect(fs.existsSync(path.join(npmRoot, 'node_modules/brace-expansion'))).toBe(true);
});

it('rejects the previous undici version before the first removal', () => {
  const { root, npmRoot, lock } = runtimeFixture();
  writePackage(path.join(root, 'node_modules/undici'), 'undici', '6.29.1');
  expect(() => normalizeNpmRuntime(root, lock)).toThrow('replacement version drift: undici');
  expect(fs.existsSync(path.join(npmRoot, 'node_modules/brace-expansion'))).toBe(true);
});

it('rejects a missing replacement while preserving the recovery graph', () => {
  const { root, npmRoot, lock } = runtimeFixture();
  fs.rmSync(path.join(root, 'node_modules/undici'), { recursive: true });
  expect(() => normalizeNpmRuntime(root, lock)).toThrow();
  expect(fs.existsSync(path.join(npmRoot, 'node_modules/brace-expansion'))).toBe(true);
});

it('rejects a symlink replacement and never removes an external package', () => {
  const { root, npmRoot, lock } = runtimeFixture();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'sniptale-npm-outside-'));
  roots.push(outside);
  writePackage(outside, 'undici', '6.29.2');
  const replacement = path.join(root, 'node_modules/undici');
  fs.rmSync(replacement, { recursive: true });
  fs.symlinkSync(outside, replacement);
  expect(() => normalizeNpmRuntime(root, lock)).toThrow('physical directory');
  expect(fs.existsSync(path.join(npmRoot, 'node_modules/brace-expansion'))).toBe(true);
  expect(fs.existsSync(path.join(outside, 'index.js'))).toBe(true);
});

it('rejects a manifest that disagrees with the locked dependency graph', () => {
  const { root, lock } = runtimeFixture();
  fs.writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({ dependencies: { npm: '12.2.1' } })
  );
  expect(() => validateNpmInputs(root, lock)).toThrow('input version drift');
});

it.each(['missing', 'redirected'])(
  'rejects %s CLI links despite host npm with the correct version',
  (kind) => {
    const { root, npmRoot, lock } = runtimeFixture();
    normalizeNpmRuntime(root, lock);
    const bin = path.join(root, 'node_modules/.bin');
    fs.mkdirSync(bin);
    if (kind === 'redirected') {
      const host = process.env
        .PATH!.split(path.delimiter)
        .find((entry) => fs.existsSync(path.join(entry, 'npm')))!;
      for (const name of ['npm', 'npx'])
        fs.symlinkSync(path.join(host, name), path.join(bin, name));
    }
    expect(() =>
      validateNpmRuntimeEnvironment(
        root,
        {
          ...lock,
          platform: 'linux/amd64',
          node: { ...lock.node, version: process.versions.node },
        },
        { ...process.env, PATH: bin + path.delimiter + process.env.PATH }
      )
    ).toThrow('Canonical npm CLI');
    expect(fs.existsSync(path.join(npmRoot, 'node_modules/unrelated'))).toBe(true);
  }
);

it('patches the exact published cache source and resolves it from the actual npm consumer', () => {
  const { root, npmRoot, lock } = runtimeFixture();
  const source = path.join(root, 'node_modules/http-cache-semantics/index.js');
  expect(crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex')).toBe(
    'ede1cc404a492fa348eb9d97a3007a0d72aa717bd22cd86a56bd0824c19729ca'
  );
  normalizeNpmRuntime(root, lock);
  const consumer = createRequire(path.join(npmRoot, 'node_modules/make-fetch-happen/index.js'));
  expect(consumer.resolve('http-cache-semantics')).toBe(source);
  const CachePolicy = consumer('http-cache-semantics');
  for (const shared of [true, false]) {
    for (const [headers, prohibited] of [
      [{ 'set-cookie': 'session=secret', 'cache-control': 'max-age=3600' }, true],
      [{ 'cache-control': 'max-age=0, proxy-revalidate' }, true],
      [{ 'cache-control': 'no-cache' }, true],
      [{ 'set-cookie': 'session=secret', 'cache-control': 'public,max-age=3600' }, false],
      [{ 'set-cookie': 'session=secret', 'cache-control': 'immutable,max-age=3600' }, false],
      [{ 'cache-control': 'max-age=0' }, false],
    ] as const) {
      const request = {
        url: 'https://example.test/private',
        method: 'GET',
        headers: { host: 'example.test' },
      };
      const policy = new CachePolicy(request, { status: 200, headers }, { shared });
      expect(
        policy.satisfiesWithoutRevalidation({
          ...request,
          headers: { ...request.headers, 'cache-control': 'max-stale=999999' },
        })
      ).toBe(!(shared && prohibited));
    }
  }
  const patched = fs.readFileSync(source);
  normalizeNpmRuntime(root, lock);
  expect(fs.readFileSync(source)).toEqual(patched);
  fs.appendFileSync(source, '\n// tampered');
  expect(() => validateNpmRuntime(root, lock)).toThrow('source drift');
});
it('rejects unknown cache bytes before deleting any bundled dependency', () => {
  const { root, npmRoot, lock } = runtimeFixture();
  fs.appendFileSync(path.join(root, 'node_modules/http-cache-semantics/index.js'), ' ');
  expect(() => normalizeNpmRuntime(root, lock)).toThrow('source drift');
  expect(fs.existsSync(path.join(npmRoot, 'node_modules/brace-expansion'))).toBe(true);
});

it('never follows a source path replaced after its validated read', () => {
  const { root, lock } = runtimeFixture();
  const source = path.join(root, 'node_modules/http-cache-semantics/index.js');
  const outside = path.join(root, 'outside.js');
  fs.writeFileSync(outside, 'external bytes');
  const read = fs.readFileSync.bind(fs);
  let swapped = false;
  const spy = vi.spyOn(fs, 'readFileSync').mockImplementation((...args) => {
    const result = read(...args);
    if (!swapped && typeof result === 'string' && result.includes('class CachePolicy')) {
      swapped = true;
      fs.renameSync(source, source + '.original');
      fs.symlinkSync(outside, source);
    }
    return result;
  });
  try {
    expect(() => normalizeNpmRuntime(root, lock)).toThrow();
    expect(swapped).toBe(true);
    expect(read(outside, 'utf8')).toBe('external bytes');
  } finally {
    spy.mockRestore();
  }
});

it.each(['symlink', 'directory', 'invalid bytes'])(
  'refuses %s sources without mutations and closes any opened descriptor',
  (kind) => {
    const { root, npmRoot, lock } = runtimeFixture();
    const source = path.join(root, 'node_modules/http-cache-semantics/index.js');
    const outside = path.join(root, 'outside.js');
    fs.writeFileSync(outside, 'untouched');
    fs.unlinkSync(source);
    if (kind === 'symlink') fs.symlinkSync(outside, source);
    else if (kind === 'directory') fs.mkdirSync(source);
    else fs.writeFileSync(source, 'unknown source');
    const open = fs.openSync.bind(fs);
    const close = fs.closeSync.bind(fs);
    const closed: number[] = [];
    let descriptor: number | undefined;
    const closeSpy = vi.spyOn(fs, 'closeSync').mockImplementation((fd) => {
      close(fd);
      if (fd === descriptor) closed.push(fd);
    });
    const spy = vi.spyOn(fs, 'openSync').mockImplementation((...args) => {
      const result = open(...args);
      if (args[0] === source) descriptor = result;
      return result;
    });
    try {
      expect(() => normalizeNpmRuntime(root, lock)).toThrow();
      expect(fs.readFileSync(outside, 'utf8')).toBe('untouched');
      expect(fs.existsSync(path.join(npmRoot, 'node_modules/brace-expansion'))).toBe(true);
      if (kind === 'invalid bytes') expect(descriptor).toBeDefined();
      // Other worker threads can reuse the descriptor number after its successful close.
      if (descriptor !== undefined) expect(closed).toContain(descriptor);
    } finally {
      spy.mockRestore();
      closeSpy.mockRestore();
    }
  }
);

it('requires a clean installation after a partial or concurrent normalization', () => {
  const { root, npmRoot, lock } = runtimeFixture();
  const file = path.join(npmRoot, 'lib/utils/tar.js');
  const bytes = fs.readFileSync(file);
  fs.appendFileSync(file, '\n// drift');
  expect(() => normalizeNpmRuntime(root, lock)).toThrow('Unrecognized canonical npm source');
  expect(fs.existsSync(path.join(npmRoot, 'node_modules/tar'))).toBe(true);
  fs.writeFileSync(file, bytes);
  expect(() => normalizeNpmRuntime(root, lock)).toThrow(/EEXIST/u);
  expect(() => validateNpmRuntime(root, lock)).toThrow('Unfinished npm normalization');
});

it('rejects an unexpected package, manifest edge or override in a warm installation', () => {
  const { root, npmRoot, lock } = runtimeFixture();
  normalizeNpmRuntime(root, lock);
  const extra = path.join(npmRoot, 'node_modules/stale');
  writePackage(extra, 'stale', '1.0.0');
  expect(() => validateNpmRuntime(root, lock)).toThrow('node_modules/stale');
  fs.rmSync(extra, { recursive: true });
  const file = path.join(npmRoot, 'node_modules/unrelated/package.json');
  fs.writeFileSync(
    file,
    JSON.stringify({ name: 'unrelated', version: '1.0.0', dependencies: { tar: '*' } })
  );
  expect(() => validateNpmRuntime(root, lock)).toThrow('node_modules/unrelated');
  const manifest = path.join(root, 'package.json');
  const input = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  delete input.overrides.tar;
  fs.writeFileSync(manifest, JSON.stringify(input));
  expect(() => validateNpmInputs(root, lock)).toThrow('manifest drift');
});
