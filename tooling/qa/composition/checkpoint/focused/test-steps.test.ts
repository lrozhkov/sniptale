import crypto from 'node:crypto';

import { afterEach, expect, it, vi } from 'vitest';

import {
  createTempRoot,
  importFresh,
  initGitRepo,
  runGit,
  withCwd,
  writeFile,
} from '../../../test-support/test-helpers';

function writeRouteImportFixture(root: string, importPath: string) {
  writeFile(
    root,
    'apps/extension/src/background/runtime/routing/route.ts',
    `import { MessageType } from '${importPath}';\nexport const route = MessageType.START_CAPTURE;\n`
  );
}

function writeRouteTestFixture(root: string, testName: string) {
  writeFile(
    root,
    'apps/extension/src/background/runtime/routing/route.test.ts',
    `import { expect, it } from 'vitest';

it('${testName}', () => {
  expect(true).toBe(true);
});
`
  );
}

function createImportOnlyCodeWithChangedTestFixture() {
  const root = createTempRoot('focused-import-only-code-with-test-');
  initGitRepo(root);
  writeRouteImportFixture(root, '../../shared/types');
  writeRouteTestFixture(root, 'keeps route visible');
  runGit(root, 'add', '.');
  runGit(root, 'commit', '-m', 'baseline');
  writeRouteImportFixture(root, '../../shared/contracts/messaging/message-types');
  writeRouteTestFixture(root, 'keeps route visible after import migration');
  return root;
}

function mockMissingFullCoverageProof() {
  vi.doMock('../../../proof/coverage/coverage-proof.mjs', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../proof/coverage/coverage-proof.mjs')>()),
    resolveReusableCoverageProof: () => ({ matched: false, reason: 'fixture has no full proof' }),
  }));
}

afterEach(() => {
  vi.doUnmock('../../../proof/coverage/coverage-proof.mjs');
  vi.doUnmock('../../../proof/coverage/test-coverage/check.mjs');
  vi.doUnmock('../../../proof/unit/verify-unit-tests.mjs');
  vi.doUnmock('./focused-coverage-owner-resolver.mjs');
  vi.doUnmock('./verify-test-coverage.mjs');
  vi.doUnmock('./verify-unit-tests.mjs');
  vi.resetModules();
});

it('does not invoke Vitest coverage when focused owner scope is deferred', async () => {
  mockMissingFullCoverageProof();
  const runUnitTests = vi.fn(() => ({ status: 0, stderr: '', stdout: '' }));
  vi.doMock('../../../proof/unit/verify-unit-tests.mjs', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../proof/unit/verify-unit-tests.mjs')>()),
    runUnitTests,
  }));
  const module = await importFresh<typeof import('./test-steps.mjs')>(
    '../composition/checkpoint/focused/test-steps.mjs'
  );

  const steps = await module.runFocusedUnitTests({
    codeFiles: ['apps/extension/src/content/selection/callout/view.tsx'],
    targetFiles: ['apps/extension/src/content/selection/callout/view.tsx'],
  });

  expect(runUnitTests).not.toHaveBeenCalled();
  expect(steps.map((step) => [step.label, step.status, step.summary ?? step.detail])).toEqual([
    ['Unit tests', 'skipped', 'skipped: no local test owner in diff'],
    ['Test coverage', 'skipped', expect.stringContaining('deferred to ci:proof')],
  ]);
});

it('blocks ambiguous focused proof for high-risk runtime and persistence owners', async () => {
  mockMissingFullCoverageProof();
  const runUnitTests = vi.fn(() => ({ status: 0, stderr: '', stdout: '' }));
  vi.doMock('../../../proof/unit/verify-unit-tests.mjs', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../proof/unit/verify-unit-tests.mjs')>()),
    runUnitTests,
  }));
  const module = await importFresh<typeof import('./test-steps.mjs')>(
    '../composition/checkpoint/focused/test-steps.mjs'
  );

  const steps = await module.runFocusedUnitTests({
    codeFiles: ['apps/extension/src/contracts/messaging/runtime-message/core.ts'],
    targetFiles: ['apps/extension/src/contracts/messaging/runtime-message/core.ts'],
  });

  expect(runUnitTests).not.toHaveBeenCalled();
  expect(steps.map((step) => [step.label, step.status, step.summary ?? step.detail])).toEqual([
    ['Unit tests', 'failed', 'high-risk focused proof is ambiguous'],
    ['Test coverage', 'skipped', 'blocked: ambiguous high-risk proof'],
  ]);
  expect(steps[0].stderr).toContain('High-risk focused proof cannot be deferred');
});

it('does not treat runtime-state authority inventory path updates as high-risk proof owners', async () => {
  const module = await importFresh<typeof import('./high-risk-proof.mjs')>(
    '../composition/checkpoint/focused/high-risk-proof.mjs'
  );

  expect(
    module.isHighRiskFocusedProofFile(
      'apps/extension/src/background/application/runtime-state/authority-flows-support.ts'
    )
  ).toBe(false);
  expect(
    module.isHighRiskFocusedProofFile('apps/extension/src/background/runtime/routing/index.ts')
  ).toBe(true);
  expect(
    module.isHighRiskFocusedProofFile(
      'apps/extension/src/settings/runtime/ai-settings/mutations.ts'
    )
  ).toBe(true);
  expect(
    module.isHighRiskFocusedProofFile(
      'apps/extension/src/settings/sections/ai/connections/controller/save.ts'
    )
  ).toBe(false);
});

it('fails fast for new coverage-eligible production files without local test ownership', async () => {
  const root = createTempRoot('focused-new-without-owner-');
  writeFile(
    root,
    'apps/extension/src/content/selection/callout/new-surface.tsx',
    'export const value = 1;\n'
  );

  const steps = await withCwd(root, async () => {
    const module = await importFresh<typeof import('./test-steps.mjs')>(
      './test-steps.mjs',
      import.meta.url
    );
    return module.runFocusedUnitTests({
      codeFiles: ['apps/extension/src/content/selection/callout/new-surface.tsx'],
      newFiles: ['apps/extension/src/content/selection/callout/new-surface.tsx'],
      targetFiles: ['apps/extension/src/content/selection/callout/new-surface.tsx'],
    });
  });

  expect(steps.map((step) => [step.label, step.status])).toEqual([
    ['Unit tests', 'failed'],
    ['Test coverage', 'skipped'],
  ]);
  expect(steps[0].stderr).toContain('new files without local test owner');
});

it('excludes harness tests from product focused direct tests', async () => {
  const root = createTempRoot('focused-product-tests-');
  const productTestFile =
    'apps/extension/src/composition/persistence/page-style/storage/index.test.ts';
  writeFile(root, productTestFile, "import { expect } from 'vitest';\nexpect(true).toBe(true);\n");

  const result = await withCwd(root, async () => {
    const module = await importFresh<typeof import('./test-steps.mjs')>(
      './test-steps.mjs',
      import.meta.url
    );
    return module.collectFocusedDiffTestFiles([
      productTestFile,
      'tooling/qa/core/verify-focused.test-steps.test.ts',
    ]);
  });

  expect(result).toEqual([productTestFile]);
});

it('excludes import-only product test diffs from focused direct tests', async () => {
  const root = createTempRoot('focused-import-only-test-');
  initGitRepo(root);
  writeFile(
    root,
    'apps/extension/src/composition/persistence/page-style/storage/index.test.ts',
    "import { value } from './legacy';\nexpect(value).toBeTruthy();\n"
  );
  runGit(root, 'add', '.');
  runGit(root, 'commit', '-m', 'baseline');
  writeFile(
    root,
    'apps/extension/src/composition/persistence/page-style/storage/index.test.ts',
    "import { value } from './owner';\nexpect(value).toBeTruthy();\n"
  );

  const result = await withCwd(root, async () => {
    const module = await importFresh<typeof import('./test-steps.mjs')>(
      './test-steps.mjs',
      import.meta.url
    );
    return module.collectFocusedDiffTestFiles([
      'apps/extension/src/composition/persistence/page-style/storage/index.test.ts',
    ]);
  });

  expect(result).toEqual([]);
});

it('keeps deleted product tests in the diff fingerprint but out of executable direct tests', async () => {
  const root = createTempRoot('focused-deleted-test-');
  const productTestFile = 'apps/extension/src/content/overlay/example/controller.test.ts';
  initGitRepo(root);
  writeFile(root, productTestFile, "it('covers the old owner', () => {});\n");
  runGit(root, 'add', '.');
  runGit(root, 'commit', '-m', 'baseline');
  runGit(root, 'rm', productTestFile);

  const result = await withCwd(root, async () => {
    const module = await importFresh<typeof import('./test-steps.mjs')>(
      './test-steps.mjs',
      import.meta.url
    );
    return module.collectFocusedDiffTestFiles([productTestFile]);
  });

  expect(result).toEqual([]);
});

it('does not require focused owner proof for import-only production diffs', async () => {
  const root = createTempRoot('focused-import-only-code-');
  initGitRepo(root);
  writeRouteImportFixture(root, '../../shared/types');
  runGit(root, 'add', '.');
  runGit(root, 'commit', '-m', 'baseline');
  writeRouteImportFixture(root, '../../shared/contracts/messaging/message-types');

  const steps = await withCwd(root, async () => {
    const module = await importFresh<typeof import('./test-steps.mjs')>(
      './test-steps.mjs',
      import.meta.url
    );
    return module.runFocusedUnitTests({
      codeFiles: ['apps/extension/src/background/runtime/routing/route.ts'],
      targetFiles: ['apps/extension/src/background/runtime/routing/route.ts'],
    });
  });

  expect(steps.map((step) => [step.label, step.status, step.summary ?? step.detail])).toEqual([
    ['Unit tests', 'skipped', 'skipped: import-only code diff'],
    ['Test coverage', 'skipped', 'skipped: no changed production files in rollout scope'],
  ]);
});

it('runs changed product tests without coverage for import-only production diffs', async () => {
  const root = createImportOnlyCodeWithChangedTestFixture();
  const runUnitTests = vi.fn(() => ({ status: 0, stderr: '', stdout: '' }));
  const steps = await withCwd(root, async () => {
    const module = await importFresh<typeof import('./test-steps.mjs')>(
      './test-steps.mjs',
      import.meta.url
    );
    return module.runFocusedUnitTests(
      {
        codeFiles: ['apps/extension/src/background/runtime/routing/route.ts'],
        targetFiles: [
          'apps/extension/src/background/runtime/routing/route.ts',
          'apps/extension/src/background/runtime/routing/route.test.ts',
        ],
      },
      { runUnitTestsImpl: runUnitTests }
    );
  });

  expect(runUnitTests).toHaveBeenCalledWith(
    expect.objectContaining({
      coverage: false,
      coverageMode: 'diff',
      coverageTargets: [],
      directFiles: ['apps/extension/src/background/runtime/routing/route.test.ts'],
    })
  );
  expect(steps.map((step) => [step.label, step.status, step.summary ?? step.detail])).toEqual([
    ['Unit tests', 'ok', 'profile=checkpoint-direct; direct tests=1'],
    ['Test coverage', 'skipped', 'skipped: import-only code diff'],
  ]);
});

it('checks changed-file thresholds from sealed full coverage when focused targets are empty', async () => {
  const root = createTempRoot('checkpoint-full-proof-');
  writeFile(
    root,
    'tooling/configs/qa/quality-baseline.json',
    JSON.stringify({ schemaVersion: 2, rationales: [], allowances: [] })
  );
  initGitRepo(root);
  writeFile(root, 'README.md', 'baseline');
  runGit(root, 'add', '.');
  runGit(root, 'commit', '-m', 'baseline');
  const codeFile = 'apps/extension/src/composition/persistence/projects/new-owner.ts';
  writeFile(root, codeFile, 'export const changed = true;\n');
  const reportText = '{}';
  const reportPath = '.tmp/coverage/canonical/coverage-final.json';
  writeFile(root, reportPath, reportText);
  const runUnitTests = vi.fn();
  vi.doMock('../../../proof/unit/verify-unit-tests.mjs', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../proof/unit/verify-unit-tests.mjs')>()),
    runUnitTests,
  }));
  vi.doMock('../../../proof/coverage/coverage-proof.mjs', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../proof/coverage/coverage-proof.mjs')>()),
    resolveReusableCoverageProof: () => ({
      matched: true,
      source: 'local proof',
      reportsRoot: `${root}/.tmp/coverage/canonical`,
      proof: {
        proofDigest: 'a'.repeat(64),
        reports: [
          {
            file: 'coverage-final.json',
            sha256: crypto.createHash('sha256').update(reportText).digest('hex'),
          },
        ],
      },
    }),
  }));
  const steps = await withCwd(root, async () => {
    const module = await importFresh<typeof import('./test-steps.mjs')>(
      './test-steps.mjs',
      import.meta.url
    );
    return module.runFocusedUnitTests(
      { codeFiles: [codeFile], newFiles: [codeFile], targetFiles: [codeFile] },
      {
        focusedScopeOverride: {
          verdict: 'defer-ambiguous-existing',
          coverageTargetFiles: [],
          testFiles: [],
          detail: 'local owner test expansion exceeds budget',
        },
      }
    );
  });
  expect(runUnitTests).not.toHaveBeenCalled();
  expect(steps[0]).toMatchObject({
    status: 'ok',
    detail: expect.stringContaining('reused verified'),
  });
  expect(steps[1]).toMatchObject({
    status: 'failed',
    violations: [expect.objectContaining({ rule: 'test-coverage-missing-file', file: codeFile })],
  });
});

it.each(['block-new-file-no-owner', 'block-invalid-owner-map'])(
  'keeps %s blocking even if full coverage exists',
  async (verdict) => {
    const resolveProof = vi.fn(() => ({ matched: true }));
    vi.doMock('../../../proof/coverage/coverage-proof.mjs', async (importOriginal) => ({
      ...(await importOriginal<typeof import('../../../proof/coverage/coverage-proof.mjs')>()),
      resolveReusableCoverageProof: resolveProof,
    }));
    const module = await importFresh<typeof import('./test-steps.mjs')>(
      './test-steps.mjs',
      import.meta.url
    );
    const codeFile = 'apps/extension/src/contracts/messaging/runtime-message/core.ts';
    const steps = await module.runFocusedUnitTests(
      { codeFiles: [codeFile], targetFiles: [codeFile] },
      { focusedScopeOverride: { verdict, detail: 'invalid ownership' } }
    );
    expect(steps[0].status).toBe('failed');
    expect(resolveProof).not.toHaveBeenCalled();
  }
);

it.each([
  [
    'apps/extension/src/composition/persistence/review-workspaces/project-commands.ts',
    'apps/extension/src/workflows/video-review/session.project-purge.test.ts',
  ],
  [
    'apps/extension/src/composition/video-review/use-session.ts',
    'apps/extension/src/composition/video-review/use-session.purge.test.tsx',
  ],
])(
  'checkpoint executes concurrency proof for %s and propagates its failure',
  async (owner, testFile) => {
    // Load the repository's owner map before simulating a behavioral edit. The
    // checkout itself may contain only a rename, which checkpoint correctly skips.
    const module = await importFresh<typeof import('./test-steps.mjs')>(
      './test-steps.mjs',
      import.meta.url
    );
    const root = createTempRoot('focused-concurrency-proof-');
    initGitRepo(root);
    writeFile(root, owner, 'export const acceptStaleWrite = false;\n');
    runGit(root, 'add', owner);
    runGit(root, 'commit', '-m', 'baseline');
    writeFile(root, owner, 'export const acceptStaleWrite = true;\n');
    const stdout =
      ` FAIL  ${testFile} > deleted content must not return after recreation\n` +
      'AssertionError: stale writer admitted';
    const execute = vi.fn(async () => ({ status: 1, stdout, stderr: '' }));
    const steps = await withCwd(root, () =>
      module.runFocusedUnitTests(
        { codeFiles: [owner], targetFiles: [owner] },
        { runUnitTestsImpl: execute, maxWorkers: 1 }
      )
    );
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({ directFiles: expect.arrayContaining([testFile]) })
    );
    expect(steps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: 'Unit tests', status: 'failed', stdout }),
      ])
    );
  }
);

it.each(['en', 'ru'])(
  'runs mapped product proof for a %s JSON-only catalog change',
  async (locale) => {
    const root = createTempRoot('focused-catalog-proof-');
    const catalog = `apps/extension/src/platform/i18n/catalogs/${locale}.json`;
    const proof = 'apps/extension/src/platform/i18n/catalog-reader.test.ts';
    writeFile(root, catalog, '{"save":"Save"}');
    writeFile(root, proof, 'export {};');
    const runUnitTestsImpl = vi.fn(() => ({ status: 0, stdout: '', stderr: '' }));
    const module = await importFresh<typeof import('./test-steps.mjs')>(
      '../composition/checkpoint/focused/test-steps.mjs'
    );
    await withCwd(root, () =>
      module.runFocusedUnitTests({ codeFiles: [], targetFiles: [catalog] }, { runUnitTestsImpl })
    );
    expect(runUnitTestsImpl).toHaveBeenCalledWith(
      expect.objectContaining({
        directFiles: expect.arrayContaining([proof]),
        coverage: false,
        suite: 'product',
      })
    );
  }
);

it('keeps mapped catalog tests in a mixed diff and propagates their failure', async () => {
  const module = await importFresh<typeof import('./test-steps.mjs')>(
    '../composition/checkpoint/focused/test-steps.mjs'
  );
  const catalog = 'apps/extension/src/platform/i18n/catalogs/en.json';
  const execute = vi.fn((_options: Record<string, unknown>) => ({
    status: 1,
    stdout: '',
    stderr: 'catalog consumer failed',
  }));
  const steps = await module.runFocusedUnitTests(
    {
      codeFiles: ['apps/extension/src/platform/i18n/catalog-reader.ts'],
      targetFiles: [catalog, 'apps/extension/src/platform/i18n/catalog-reader.ts'],
    },
    { runUnitTestsImpl: execute }
  );
  expect(execute).toHaveBeenCalledWith(
    expect.objectContaining({
      directFiles: expect.arrayContaining([
        'apps/extension/src/platform/i18n/popup.test.ts',
        'apps/extension/src/content/runtime/shim/launcher.test.ts',
      ]),
    })
  );
  expect(execute.mock.calls[0][0]).not.toHaveProperty('relatedFiles');
  expect(steps[0].status).toBe('failed');
});
