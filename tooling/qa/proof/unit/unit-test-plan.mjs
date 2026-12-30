import fs from 'node:fs';
import path from 'node:path';

import {
  HARNESS_QA_SUITE,
  PRODUCT_QA_SUITE,
  isBrowserSpecFile,
} from '../../composition/scope/qa-scope.mjs';
import { fromRelativePath } from '../../analysis/repository/shared-paths.mjs';
import { requiresRelatedUnitTests } from '../coverage/test-coverage/thresholds.mjs';

const SOURCE_EXTENSION_PATTERN = /\.(?:ts|tsx|js|mjs|cjs)$/u;
const TEST_SUFFIXES = ['.test.ts', '.test.tsx', '.spec.ts', '.spec.tsx'];

/** Related inputs can come from another suite. Require only files in this suite's Vitest include set. */
export function isVitestTestFile(file, suite) {
  if (!/\.(?:test|spec)\.tsx?$/u.test(file) || file.split('/').includes('node_modules'))
    return false;
  if (file.startsWith('tooling/')) return suite !== PRODUCT_QA_SUITE && !isBrowserSpecFile(file);
  return suite !== HARNESS_QA_SUITE && /^(?:apps\/extension|packages\/[^/]+)\/src\//u.test(file);
}

function ownerLocalTestCandidates(file) {
  const extension = path.posix.extname(file);
  if (!SOURCE_EXTENSION_PATTERN.test(file) || file.includes('.test.') || file.includes('.spec.')) {
    return [];
  }
  const base = extension ? file.slice(0, -extension.length) : file;
  return TEST_SUFFIXES.map((suffix) => `${base}${suffix}`);
}

export function hasOwnerLocalTest(file, tests) {
  return ownerLocalTestCandidates(file).some((candidate) => tests.has(candidate));
}

function collectOwnerLocalTestFiles(relatedFiles = []) {
  const tests = new Set();
  for (const file of relatedFiles) {
    for (const candidate of ownerLocalTestCandidates(file)) {
      if (!isBrowserSpecFile(candidate) && fs.existsSync(fromRelativePath(candidate)))
        tests.add(candidate);
    }
  }
  return [...tests].sort();
}

/** Related runs include exact owner-local tests; Vitest resolves broader import consumers itself. */
export function expandRelatedTestScope(relatedFiles = []) {
  return [...new Set([...relatedFiles, ...collectOwnerLocalTestFiles(relatedFiles)])];
}

export function createUnitTestPlan({
  relatedFiles = [],
  coverage = false,
  requireTests = false,
} = {}) {
  const expandedRelatedFiles = expandRelatedTestScope(relatedFiles);
  return {
    mode: expandedRelatedFiles.length > 0 ? 'related' : 'full-suite',
    relatedFiles: [...relatedFiles],
    expandedRelatedFiles,
    allowNoTests: !requireTests && !requiresRelatedUnitTests(expandedRelatedFiles),
    coverage,
  };
}
