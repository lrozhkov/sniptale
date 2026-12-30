import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import {
  readProofInput,
  sha256ProofInput,
  stableStringify,
} from '../../qa/proof/contracts/proof-input.mjs';
import { createQaProofRuntimeIdentity } from '../../qa/proof/contracts/qa-proof-runtime-identity.mjs';
import { hasValidProducerRunId } from '../../qa/proof/contracts/qa-proof-state-provenance.mjs';
import {
  resolveRepositoryRegularFile,
  resolveRepositoryWritePath,
} from '../../qa/policy/paths/repository-contained-paths.mjs';
import { runGit } from '../../qa/runtime/scope/git-command.helpers.mjs';
import { E2E_BUILD_DIRS } from './local-profiles.mjs';

export const LOCAL_ENV = new Set([
  'PATH',
  'DISPLAY',
  'XAUTHORITY',
  'LANG',
  'SYSTEMROOT',
  'LOCALAPPDATA',
  'GOMAXPROCS',
  'GOMEMLIMIT',
  'SNIPTALE_QA_CPU_TOKENS',
  'SNIPTALE_QA_MEMORY_MIB',
  'SNIPTALE_QA_VITEST_MAX_WORKERS',
]);

export function browserBuildEnvironment() {
  const values = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => LOCAL_ENV.has(key.toUpperCase()))
  );
  // Nested npm scripts prepend identical bin directories on each invocation.
  if (values.PATH)
    values.PATH = [...new Set(values.PATH.split(path.delimiter))].join(path.delimiter);
  return values;
}

const OUTPUT = E2E_BUILD_DIRS.test;
const MUTATION_INSTALL = 'tooling/test/mutation/node_modules';
const PROFILE = 'qa:e2e:case/test-e2e/retry-v1';
const CACHES = new Set([
  'node_modules/.vite',
  'node_modules/.vite-temp',
  'node_modules/.vitest-cache',
]);

function installedLink(root, relative, absolute) {
  const target = path.relative(root, fs.realpathSync(absolute)).split(path.sep).join('/');
  const workspace = relative.startsWith('node_modules/@sniptale/');
  const bin = relative.includes('/.bin/') && target.startsWith('node_modules/');
  const cached = CACHES.has(target.split('/').slice(0, 2).join('/'));
  if ((workspace && /^(?:packages|apps)\//u.test(target)) || (bin && !cached)) return target;
  throw new Error('Unsupported build dependency link');
}

// npm links its local commands to ../package/file. The tooling/test walk hashes that file too.
function mutationBinTarget(root, absolute) {
  const link = fs.readlinkSync(absolute).split(path.sep).join('/');
  if (!link.startsWith('../')) throw new Error('Unsupported mutation bin link');
  const target = MUTATION_INSTALL + '/' + link.slice(3);
  const file = resolveRepositoryRegularFile(root, target);
  if (fs.realpathSync(absolute) !== file) throw new Error('Unsupported mutation bin link');
  return target;
}

// Include directory entries, file names and lengths. No output links or special files may be loaded.
function treeDigest(
  root,
  directories,
  { artifact = false, inspectOnly = false, inventory = false } = {}
) {
  const hash = createHash('sha256');
  function visit(relative) {
    const directory = path.join(root, relative);
    const info = fs.lstatSync(directory);
    if (!info.isDirectory()) throw new Error('Unsafe local E2E directory');
    hash.update('dir\0' + relative + '\0');
    for (const name of fs.readdirSync(directory).sort()) {
      const file = relative + '/' + name;
      const absolute = path.join(directory, name);
      const stat = fs.lstatSync(absolute);
      if (CACHES.has(file) && stat.isDirectory()) continue;
      if (stat.isDirectory()) visit(file);
      else if (stat.isFile() && (!artifact || stat.nlink === 1)) {
        if (inspectOnly) continue;
        if (inventory) {
          hash.update(['stat', file, stat.ino, stat.mode, stat.size, stat.ctimeMs, ''].join('\0'));
          continue;
        }
        const data = readProofInput(absolute);
        hash.update('file\0' + file + '\0' + data.length + '\0');
        hash.update(data);
      } else if (!artifact && stat.isSymbolicLink() && relative === MUTATION_INSTALL + '/.bin') {
        hash.update('link\0' + file + '\0' + mutationBinTarget(root, absolute) + '\0');
      } else if (stat.isSymbolicLink() && file.startsWith('node_modules/')) {
        hash.update('link\0' + file + '\0' + installedLink(root, file, absolute) + '\0');
      } else throw new Error('Unsafe local E2E file');
    }
  }
  for (const directory of directories) {
    resolveRepositoryWritePath(root, directory);
    visit(directory);
  }
  return hash.digest('hex');
}

function buildInputs(root, candidate, environment) {
  const head = runGit(['rev-parse', '--verify', 'HEAD']).stdout.trim();
  if (!head) throw new Error('Missing local E2E revision');
  const config = [
    'package.json',
    'package-lock.json',
    'node_modules/.package-lock.json',
    '.gitignore',
    '.env',
    '.env.local',
    '.env.test-e2e',
    '.env.test-e2e.local',
  ];
  const files = config.map((file) => {
    const absolute = resolveRepositoryWritePath(root, file);
    return fs.existsSync(absolute) ? sha256ProofInput(readProofInput(absolute)) : null;
  });
  if (files.slice(0, 3).includes(null)) throw new Error('Missing installed E2E inputs');
  return sha256ProofInput(
    stableStringify({
      root,
      head,
      candidate,
      environment,
      files,
      runtime: createQaProofRuntimeIdentity(),
      platform: process.platform,
      arch: process.arch,
      executable: process.execPath,
      // These include source-scanned tests, injected builds, harness pages, fixtures and workspaces.
      tree: treeDigest(root, ['apps', 'packages', 'tooling/build', 'tooling/test']),
      // Faust creates and removes a temporary module during a build. Compare the installed
      // file inventory across compilation. Only a separate full byte digest permits reuse.
      inventory: treeDigest(root, ['node_modules'], { inventory: true }),
    })
  );
}

// An unsupported installation can still run a fresh build. Never swallow a global resource failure.
function optionalProof(read) {
  try {
    return read();
  } catch (error) {
    if (
      error?.interrupted ||
      error?.signal ||
      error?.name === 'AbortError' ||
      ['ABORT_ERR', 'ENOMEM', 'ENFILE', 'EMFILE', 'EAGAIN'].includes(error?.code)
    )
      throw error;
    return null;
  }
}

export function testArtifactDigest(root) {
  return treeDigest(root, [OUTPUT], { artifact: true });
}

// A local retry or a cross-machine assignment needs a full installation digest.
export function prepareTestBuild({ root, testBuild, candidate, environment }, build) {
  if (!testBuild || !candidate || root !== process.cwd() || process.env.CI) {
    build();
    return null;
  }
  const output = resolveRepositoryWritePath(root, OUTPUT);
  const exists = fs.existsSync(output);
  const inputs = () => buildInputs(root, candidate, environment);
  const artifact = () => testArtifactDigest(root);
  const digest = optionalProof(inputs);
  const previous = optionalProof(testBuild.readPrevious);
  const match =
    exists &&
    digest &&
    previous?.profile === PROFILE &&
    hasValidProducerRunId(previous) &&
    previous.inputs === digest &&
    typeof previous.install === 'string' &&
    previous.install === optionalProof(() => treeDigest(root, ['node_modules']));
  if (match && previous.output === artifact()) {
    return {
      capture: () =>
        optionalProof(() =>
          digest === inputs() &&
          previous.output === artifact() &&
          previous.install === treeDigest(root, ['node_modules'])
            ? previous
            : null
        ),
      reusedFrom: previous.producerRunId,
    };
  }

  if (exists && !match) treeDigest(root, [OUTPUT], { artifact: true, inspectOnly: true });
  build();
  const outputDigest = artifact();
  if (!digest) return null;
  return {
    capture: () =>
      optionalProof(() => {
        if (digest !== inputs() || outputDigest !== artifact()) return null;
        // A concurrent install vetoes publication. Reuse always compares file contents.
        const install = treeDigest(root, ['node_modules']);
        return {
          profile: PROFILE,
          producerRunId: testBuild.producerRunId,
          inputs: digest,
          output: outputDigest,
          install,
        };
      }),
  };
}

export function matchesTestBuild(build, candidate, environment) {
  const root = process.cwd();
  return (
    optionalProof(
      () =>
        build?.profile === PROFILE &&
        hasValidProducerRunId(build) &&
        build.inputs === buildInputs(root, candidate, environment) &&
        build.output === testArtifactDigest(root) &&
        build.install === treeDigest(root, ['node_modules'])
    ) === true
  );
}

// Security uses two distinct artifacts. A player case does not consume an extension build.
export function captureProfileBuild(profile, candidate, environment, producerRunId) {
  const outputs = profile === 'security' ? [E2E_BUILD_DIRS.release, E2E_BUILD_DIRS.security] : [];
  if (!['player', 'security'].includes(profile))
    throw new Error('Unsupported browser build profile');
  const root = process.cwd();
  return {
    profile,
    producerRunId,
    inputs: buildInputs(root, candidate, environment),
    install: treeDigest(root, ['node_modules']),
    output: treeDigest(root, outputs, { artifact: true }),
  };
}

export function matchesProfileBuild(build, candidate, environment, profile) {
  if (profile === 'test' || profile === 'smoke')
    return matchesTestBuild(build, candidate, environment);
  return (
    optionalProof(
      () =>
        hasValidProducerRunId(build) &&
        stableStringify(build) ===
          stableStringify(captureProfileBuild(profile, candidate, environment, build.producerRunId))
    ) === true
  );
}
