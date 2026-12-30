import fs from 'node:fs';
import path from 'node:path';
import { expect, it, vi } from 'vitest';

import { createTempRoot, writeFile } from '../../qa/test-support/test-helpers';

import {
  classifyHarnessTestFiles,
  collectHarnessTestInventory,
} from './harness-test-inventory.mjs';

it.each([false, true])(
  'reads only Vitest inputs before balancing with nested dependencies = %s',
  (installed) => {
    const cwd = createTempRoot('qa-harness-selection-');
    const included = [
      'tooling/.internal/hidden.test.ts',
      'tooling/ci/regular.spec.ts',
      'tooling/test/e2e/live/configuration.test.ts',
      'tooling/test/e2e/neighbor.spec.tsx',
      'tooling/test/e2e/owner.test.tsx',
      'tooling/test/mutation/node_modules-peer/owner.test.ts',
    ].sort();
    const excluded = [
      'tooling/test/e2e/base.spec.ts',
      'tooling/test/e2e/live/private.spec.ts',
      'tooling/test/e2e/providers/service.spec.ts',
      'tooling/test/e2e/helpers.ts',
    ];
    if (installed) {
      excluded.push(
        'tooling/configs/ci/npm/node_modules/@scope/package/leak.test.ts',
        'tooling/test/mutation/node_modules/zod/src/foreign.spec.tsx'
      );
    }
    for (const file of included) writeFile(cwd, file, 'export {};\n');
    for (const file of excluded) writeFile(cwd, file, 'process.chdir("outside");\n');

    const read = vi.spyOn(fs, 'readFileSync');
    try {
      const inventory = collectHarnessTestInventory({ cwd });
      expect(read.mock.calls.map(([file]) => file)).toEqual(
        included.map((file) => path.join(cwd, file))
      );
      expect(inventory.files).toEqual(included);
      expect(inventory.forkFiles).toEqual(['tooling/test/e2e/live/configuration.test.ts']);
    } finally {
      read.mockRestore();
    }
  }
);

it('refuses an inventory with only Playwright and dependency tests', () => {
  const cwd = createTempRoot('qa-empty-harness-');
  writeFile(cwd, 'tooling/test/e2e/browser.spec.ts', '');
  writeFile(cwd, 'tooling/configs/ci/npm/node_modules/other/third.test.ts', '');
  expect(() => collectHarnessTestInventory({ cwd })).toThrow(
    'Harness test inventory must not be empty.'
  );
});

it('partitions harness tests into complete disjoint pool-compatible populations', () => {
  const sources = new Map([
    ['tooling/a.test.ts', 'it("a", () => {});'],
    ['tooling/b.test.ts', 'it("b", () => {});'.repeat(10)],
    ['tooling/browser.test.ts', '// @vitest-environment jsdom\nit("browser", () => {});'],
    ['tooling/cwd.test.ts', 'process.chdir("/tmp");'],
  ]);
  const inventory = classifyHarnessTestFiles({
    files: [...sources.keys()].sort(),
    readFile: (file: string) => sources.get(file) ?? '',
  });

  expect(inventory.jsdomVmThreadsFiles).toEqual(['tooling/browser.test.ts']);
  expect(inventory.forkFiles).toEqual(['tooling/cwd.test.ts']);
  expect(
    new Set([
      ...inventory.forkFiles,
      ...inventory.jsdomVmThreadsFiles,
      ...inventory.nodeVmThreadsFilesA,
      ...inventory.nodeVmThreadsFilesB,
    ])
  ).toEqual(new Set(sources.keys()));
});

const compatibilityPairs = [
  [
    'tooling/qa/guards/product-contracts/package-boundaries/check.test.ts',
    'tooling/qa/guards/product-contracts/package-boundaries/check-peer.test.ts',
  ],
  [
    'tooling/qa/policy/targets/verify-target-only-paths.test.ts',
    'tooling/qa/policy/targets/verify-target-only-paths-peer.test.ts',
  ],
  [
    'tooling/test/harness/content-runtime-dependencies.test.ts',
    'tooling/test/harness/content-runtime-dependencies-peer.test.ts',
  ],
  ['tooling/ci/audio-effects.test.ts', 'tooling/ci/audio-effects-peer.test.ts'],
  ['tooling/dev-surface/server.test.ts', 'tooling/dev-surface/server-peer.test.ts'],
  [
    'tooling/test/e2e/live/configuration.test.ts',
    'tooling/test/e2e/live/configuration-peer.test.ts',
  ],
  [
    'tooling/test/harness/webdav-checkpoints.test.ts',
    'tooling/test/harness/webdav-checkpoints-peer.test.ts',
  ],
  ['tooling/test/harness/i18n-catalogs.test.ts', 'tooling/test/harness/i18n-catalogs-peer.test.ts'],
  [
    'tooling/test/harness/integration/recording-events.test.ts',
    'tooling/test/harness/integration/recording-events-peer.test.ts',
  ],
] as const;

it('keeps the repository harness inventory complete and balances node VM source weight', () => {
  const inventory = collectHarnessTestInventory();
  const projected = [
    ...inventory.forkFiles,
    ...inventory.jsdomVmThreadsFiles,
    ...inventory.nodeVmThreadsFilesA,
    ...inventory.nodeVmThreadsFilesB,
  ];
  expect(projected.sort()).toEqual(inventory.files);
  const vmFiles = [...inventory.nodeVmThreadsFilesA, ...inventory.nodeVmThreadsFilesB];
  for (const [file] of compatibilityPairs) {
    expect(inventory.forkFiles).toContain(file);
    expect(vmFiles).not.toContain(file);
  }
  expect(inventory.forkFiles).toContain('tooling/qa/wrappers/advisory.test.ts');
  expect(inventory.nodeVmThreadsFilesA.length).toBeGreaterThan(0);
  expect(inventory.nodeVmThreadsFilesB.length).toBeGreaterThan(0);
});

it.each(compatibilityPairs)(
  'keeps exact compatibility files in forks without matching peers: %s',
  (file, peer) => {
    const inventory = classifyHarnessTestFiles({
      files: [file, peer].sort(),
      readFile: () => 'it("archive", () => structuredClone({ metadata: true }));',
    });

    expect(inventory.forkFiles).toEqual([file]);
    expect([...inventory.nodeVmThreadsFilesA, ...inventory.nodeVmThreadsFilesB]).toEqual([peer]);
  }
);
