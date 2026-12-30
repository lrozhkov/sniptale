import { expect, it } from 'vitest';

import {
  createTempRoot,
  importFresh,
  withCwd,
  writeFile,
} from '../../../test-support/test-helpers';

async function importResolver() {
  return importFresh<typeof import('./check.mjs')>('./check.mjs', import.meta.url);
}

it('keeps 293 additional owners and 20 direct files in the same checkpoint', async () => {
  const root = createTempRoot('focused-coverage-budget-');
  const directory = 'apps/extension/src/composition/persistence/page-style/storage';
  const productionFile = directory + '/index.ts';
  writeFile(root, productionFile, 'export const value = 1;\n');
  const files = Array.from(
    { length: 299 },
    (_, index) => directory + '/owner-' + index + '.test.ts'
  );
  for (const file of files) writeFile(root, file, 'export const test = 1;\n');
  const direct = [
    ...files.slice(0, 6),
    ...Array.from(
      { length: 14 },
      (_, index) => 'apps/extension/src/editor/feature-' + index + '.test.ts'
    ),
  ];
  await withCwd(root, async () => {
    const module = await importResolver();
    const resolve = (directTestFiles: string[]) =>
      module.resolveFocusedCoverageOwnerScope({
        codeFiles: [productionFile],
        directTestFiles,
        mappingOptions: { mappings: [] },
      });
    const scope = resolve(direct);
    expect(scope).toMatchObject({
      verdict: 'run-local-coverage',
      ownerTestBudget: 260,
      counts: { coverageTargets: 1, ownerTests: 299, tests: 313 },
      coverageTargetFiles: [productionFile],
    });
    expect(scope.testFiles).toEqual([...new Set([...direct, ...files])].sort());
    expect(resolve(files.slice(0, 39)).ownerTestBudget).toBeUndefined();
    expect(resolve(files.slice(0, 38)).ownerTestBudget).toBe(260);
    const wide = Array.from(
      { length: 298 },
      (_, i) => 'apps/extension/src/content/direct-' + i + '.test.ts'
    );
    expect(resolve(wide).ownerTestBudget).toBe(298);
    expect(resolve([...wide, 'apps/extension/src/other.test.ts']).ownerTestBudget).toBeUndefined();
  });
});

it('runs every changed direct test without treating direct proof as owner expansion', async () => {
  const root = createTempRoot('focused-coverage-direct-tests-');
  const productionFile = 'apps/extension/src/composition/persistence/page-style/storage/index.ts';
  const ownerTest = 'apps/extension/src/composition/persistence/page-style/storage/index.test.ts';
  writeFile(root, productionFile, 'export const value = 1;\n');
  writeFile(root, ownerTest, 'export const test = 1;\n');
  const directTestFiles = Array.from(
    { length: 261 },
    (_, index) => `apps/extension/src/content/direct-${index}.test.ts`
  );

  const scope = await withCwd(root, async () => {
    const module = await importResolver();
    return module.resolveFocusedCoverageOwnerScope({
      codeFiles: [productionFile],
      directTestFiles,
      mappingOptions: { mappings: [] },
    });
  });

  expect(scope).toMatchObject({
    counts: { coverageTargets: 1, ownerTests: 1, tests: 262 },
    verdict: 'run-local-coverage',
  });
});

it('allows owner expansion proportional to an already broad changed-test proof', async () => {
  const root = createTempRoot('focused-coverage-proportional-budget-');
  const productionFile = 'apps/extension/src/composition/persistence/page-style/storage/index.ts';
  writeFile(root, productionFile, 'export const value = 1;\n');
  const ownerTests = Array.from(
    { length: 261 },
    (_, index) =>
      `apps/extension/src/composition/persistence/page-style/storage/owner-${index}.test.ts`
  );
  for (const testFile of ownerTests) {
    writeFile(root, testFile, 'export const test = 1;\n');
  }
  const directTestFiles = Array.from(
    { length: 261 },
    (_, index) => `apps/extension/src/content/direct-${index}.test.ts`
  );

  const scope = await withCwd(root, async () => {
    const module = await importResolver();
    return module.resolveFocusedCoverageOwnerScope({
      codeFiles: [productionFile],
      directTestFiles,
      mappingOptions: { mappings: [] },
    });
  });

  expect(scope).toMatchObject({
    counts: { coverageTargets: 1, ownerTests: 261, tests: 522 },
    verdict: 'run-local-coverage',
  });
});

it('does not defer when a broad owner set is already entirely direct changed proof', async () => {
  const root = createTempRoot('focused-coverage-direct-owner-tests-');
  const productionFile = 'apps/extension/src/composition/persistence/page-style/storage/index.ts';
  writeFile(root, productionFile, 'export const value = 1;\n');
  const ownerTests = Array.from(
    { length: 261 },
    (_, index) =>
      `apps/extension/src/composition/persistence/page-style/storage/owner-${index}.test.ts`
  );
  for (const testFile of ownerTests) {
    writeFile(root, testFile, 'export const test = 1;\n');
  }

  const scope = await withCwd(root, async () => {
    const module = await importResolver();
    return module.resolveFocusedCoverageOwnerScope({
      codeFiles: [productionFile],
      directTestFiles: ownerTests,
      mappingOptions: { mappings: [] },
    });
  });

  expect(scope).toMatchObject({
    counts: { coverageTargets: 1, ownerTests: 261, tests: 261 },
    verdict: 'run-local-coverage',
  });
});
