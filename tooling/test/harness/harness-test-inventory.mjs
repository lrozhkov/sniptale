import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { globSync } from 'tinyglobby';

const JSDOM_DIRECTIVE = '// @vitest-environment jsdom\n';
const HARNESS_TEST_GLOB = 'tooling/**/*.{test,spec}.{ts,tsx}';
const FORK_COMPATIBILITY_PATTERN = /(?:process\.chdir\s*\(|\bwithCwd\b)/u;
const FORK_COMPATIBILITY_FILES = new Set([
  // VM contexts do not propagate syncBuiltinESMExports to the named imports under test.
  // Remove these entries when both read counters observe those imports in vmThreads.
  'tooling/qa/guards/product-contracts/package-boundaries/check.test.ts',
  'tooling/qa/policy/targets/verify-target-only-paths.test.ts',
  // Tailwind calls module.registerHooks during the inline CSS build.
  // Remove when the Vitest VM supports that Node API.
  'tooling/test/harness/content-runtime-dependencies.test.ts',
  'tooling/ci/ci-contract.test.ts',
  'tooling/qa/wrappers/advisory.test.ts',
  'tooling/qa/guards/product-contracts/react/verify-react-transform.test.ts',
  // Vite sends VM values to Rolldown's native resolver and bundler bindings.
  // Remove these exact files when those bindings accept their values in vmThreads.
  'tooling/ci/audio-effects.test.ts',
  'tooling/dev-surface/server.test.ts',
  'tooling/test/harness/i18n-catalogs.test.ts',
  'tooling/test/harness/i18n-catalog-build.test.ts',
  'tooling/test/harness/vite-build-shims.test.ts',
  // Playwright rejects a second import in a shared VM worker.
  // Remove when Playwright can reload across isolated VM contexts.
  'tooling/test/e2e/live/configuration.test.ts',
  // This 5000-fact integration test times out in the VM CI partition.
  // Forks complete the unchanged test within its 15-second deadline.
  // Remove when repeated VM CI runs meet the same deadline.
  'tooling/test/harness/integration/recording-events.test.ts',
  'tooling/test/harness/vite-injected-build.test.ts',
  // Native structuredClone returns host-realm records in vmThreads.
  // This archive proof checks records against the calling realm's Object.prototype.
  // Remove when vmThreads clones retain the calling realm.
  'tooling/test/harness/webdav-checkpoints.test.ts',
]);

function createIdentity(files) {
  return {
    count: files.length,
    digest: crypto.createHash('sha256').update(files.join('\0')).update('\0').digest('hex'),
  };
}

function assignBalanced(files, weights) {
  const partitions = [[], []];
  const totals = [0, 0];
  for (const file of [...files].sort((left, right) => {
    const weightDifference = weights.get(right) - weights.get(left);
    return weightDifference === 0 ? left.localeCompare(right) : weightDifference;
  })) {
    const index = totals[0] <= totals[1] ? 0 : 1;
    partitions[index].push(file);
    totals[index] += weights.get(file);
  }
  return partitions.map((partition) => partition.sort());
}

export function classifyHarnessTestFiles({ files, readFile }) {
  const uniqueFiles = [...new Set(files)].sort();
  if (
    uniqueFiles.length !== files.length ||
    uniqueFiles.some((file, index) => file !== files[index])
  ) {
    throw new Error('Harness test inventory must be a non-empty unique sorted path list.');
  }
  if (files.length === 0) throw new Error('Harness test inventory must not be empty.');

  const jsdomVmThreadsFiles = [];
  const forkFiles = [];
  const nodeVmCandidates = [];
  const weights = new Map();
  for (const file of files) {
    const source = readFile(file);
    weights.set(file, Buffer.byteLength(source));
    if (source.startsWith(JSDOM_DIRECTIVE)) {
      jsdomVmThreadsFiles.push(file);
    } else if (FORK_COMPATIBILITY_FILES.has(file) || FORK_COMPATIBILITY_PATTERN.test(source)) {
      forkFiles.push(file);
    } else {
      nodeVmCandidates.push(file);
    }
  }
  const [nodeVmThreadsFilesA, nodeVmThreadsFilesB] = assignBalanced(nodeVmCandidates, weights);
  const projected = [
    ...forkFiles,
    ...jsdomVmThreadsFiles,
    ...nodeVmThreadsFilesA,
    ...nodeVmThreadsFilesB,
  ];
  if (new Set(projected).size !== files.length) {
    throw new Error('Harness test partition is incomplete or overlapping.');
  }

  return {
    files,
    forkFiles,
    jsdomVmThreadsFiles,
    nodeVmThreadsFilesA,
    nodeVmThreadsFilesB,
    identities: {
      all: createIdentity(files),
      forks: createIdentity(forkFiles),
      jsdomVmThreads: createIdentity(jsdomVmThreadsFiles),
      nodeVmThreadsA: createIdentity(nodeVmThreadsFilesA),
      nodeVmThreadsB: createIdentity(nodeVmThreadsFilesB),
    },
  };
}

export function collectHarnessTestInventory({ cwd = process.cwd() } = {}) {
  // Match unpartitioned Vitest discovery before reading sources or assigning weights.
  const files = globSync(HARNESS_TEST_GLOB, {
    cwd,
    dot: true,
    expandDirectories: false,
    ignore: ['tooling/test/e2e/**/*.spec.ts', '**/node_modules/**'],
    onlyFiles: true,
  }).sort();
  return classifyHarnessTestFiles({
    files,
    readFile: (file) => fs.readFileSync(path.join(cwd, file), 'utf8'),
  });
}
