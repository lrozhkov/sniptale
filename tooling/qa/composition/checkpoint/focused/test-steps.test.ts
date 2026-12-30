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

function mockUnavailableFullRun() {
  const full = vi.fn(async () => ({
    step: { status: 'failed', summary: 'coverage unavailable', stderr: 'inputs invalid' },
    attempted: false,
  }));
  vi.doMock('../../../proof/coverage/audit-coverage-step.mjs', () => ({
    collectDiagnosticProductCoverage: full,
  }));
  return full;
}

function mockMissingFullCoverageProof() {
  vi.doMock('../../../proof/coverage/coverage-proof.mjs', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../proof/coverage/coverage-proof.mjs')>()),
    resolveReusableCoverageProof: () => ({ matched: false, reason: 'fixture has no full proof' }),
  }));
}

afterEach(() => {
  vi.doUnmock('../../../proof/coverage/coverage-proof.mjs');
  vi.doUnmock('../../../proof/coverage/audit-coverage-step.mjs');
  vi.doUnmock('../../../proof/coverage/test-coverage/check.mjs');
  vi.doUnmock('../../../proof/unit/verify-unit-tests.mjs');
  vi.doUnmock('./focused-coverage-owner-resolver.mjs');
  vi.doUnmock('./verify-test-coverage.mjs');
  vi.doUnmock('./verify-unit-tests.mjs');
  vi.resetModules();
});

it('fails instead of deferring when the required full run is unavailable', async () => {
  const full = mockUnavailableFullRun();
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
    ['Unit tests', 'failed', 'coverage unavailable'],
    ['Test coverage', 'skipped', expect.stringContaining('blocked')],
  ]);
  expect(full).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ allowRun: true }));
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
  const product = 'apps/extension/src/example.test.ts';
  const inputs = { inputDigest: 'fixture', testFiles: [product] };
  const attempts = JSON.stringify({
    schemaVersion: 1,
    outcome: 'passed',
    passedOnAttempt2: false,
    attempts: [
      {
        number: 1,
        file: null,
        process: { status: 0, stdout: '', stderr: '' },
        report: {
          schemaVersion: 1,
          reason: 'passed',
          processTimeout: false,
          expectedFiles: [product],
          unhandledErrors: [],
          hookTimeout: 15000,
          files: [
            {
              file: product,
              state: 'passed',
              errors: [],
              suiteErrors: [],
              tests: [
                { id: 'one', name: 'test', state: 'passed', errors: [], timeout: 1000, retries: 0 },
              ],
            },
          ],
        },
      },
    ],
  });
  const evidenceFile = 'html/unit-attempts.json';
  writeFile(root, '.tmp/coverage/canonical/' + evidenceFile, attempts);
  const reportPath = '.tmp/coverage/canonical/coverage-final.json';
  writeFile(root, reportPath, reportText);
  const runUnitTests = vi.fn();
  vi.doMock('../../../proof/unit/verify-unit-tests.mjs', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../proof/unit/verify-unit-tests.mjs')>()),
    runUnitTests,
  }));
  vi.doMock('../../../proof/coverage/coverage-proof.mjs', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../proof/coverage/coverage-proof.mjs')>()),
    createCoverageProofInputs: () => inputs,
    resolveReusableCoverageProof: () => ({
      matched: true,
      inputs,
      source: 'local proof',
      reportsRoot: `${root}/.tmp/coverage/canonical`,
      proof: {
        proofDigest: 'a'.repeat(64),
        reports: [
          {
            file: evidenceFile,
            sha256: crypto.createHash('sha256').update(attempts).digest('hex'),
          },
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

it('selects only the three audio readers for a generated Faust catalog change', async () => {
  const module = await importFresh<typeof import('./test-steps.mjs')>(
    '../composition/checkpoint/focused/test-steps.mjs'
  );
  const { createScopedQaContext } = await import('../../scope/qa-scope.mjs');
  const runUnitTestsImpl = vi.fn(() => ({ status: 0, stdout: '', stderr: '' }));
  const root = 'apps/extension/src/features/video/audio/effects';
  const targetFiles = [`${root}/catalog.generated.json`];
  const context = createScopedQaContext({ targetFiles, existingTargetFiles: targetFiles });
  const steps = await module.runFocusedUnitTests(context, { runUnitTestsImpl });
  expect(steps[0].status).toBe('ok');
  expect(runUnitTestsImpl).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      directFiles: [`${root}/assets.test.ts`, `${root}/catalog.test.ts`, `${root}/presets.test.ts`],
      coverage: false,
      suite: 'product',
    })
  );
});

it('runs the readers of the design tokens for a CSS-only change', async () => {
  const module = await importFresh<typeof import('./test-steps.mjs')>(
    '../composition/checkpoint/focused/test-steps.mjs'
  );
  const runUnitTestsImpl = vi.fn(() => ({ status: 1, stdout: '', stderr: 'reader failed' }));
  const { createScopedQaContext } = await import('../../scope/qa-scope.mjs');
  const targetFiles = ['packages/ui/src/styles/design-tokens.css'];
  const context = createScopedQaContext({ targetFiles, existingTargetFiles: targetFiles });
  expect(context.qualityCodeFiles).toEqual(targetFiles);
  const steps = await module.runFocusedUnitTests(context, { runUnitTestsImpl });
  expect(steps[0].status).toBe('failed');
  expect(runUnitTestsImpl).toHaveBeenCalledWith(
    expect.objectContaining({
      directFiles: expect.arrayContaining([
        'apps/extension/src/content/overlay/annotation-markers/view.test.tsx',
        'apps/extension/src/content/overlay/design-review/popover/comment.test.tsx',
        'apps/extension/src/design-system/catalog/registry/token-groups.test.ts',
        'packages/ui/src/styles/overlays/ai-modal-overrides/root.contract.test.ts',
        'packages/ui/src/styles/toolbar/menu-surface.contract.test.ts',
      ]),
      coverage: false,
      suite: 'product',
    })
  );
});

it('keeps script and CSS readers in a mixed palette change with coverage', async () => {
  const module = await importFresh<typeof import('./test-steps.mjs')>(
    '../composition/checkpoint/focused/test-steps.mjs'
  );
  const model = 'apps/extension/src/contracts/settings/palette-colors.ts';
  const targetFiles = [
    model,
    'apps/extension/public/popup-theme-paint.js',
    'apps/extension/src/ui/color-selector/picker.css',
  ];
  const runUnitTestsImpl = vi.fn(() => ({ status: 1, stdout: '', stderr: 'read failure' }));
  const steps = await module.runFocusedUnitTests(
    { codeFiles: targetFiles, targetFiles },
    { runUnitTestsImpl }
  );
  expect(steps[0].status).toBe('failed');
  expect(runUnitTestsImpl).toHaveBeenCalledWith(
    expect.objectContaining({
      directFiles: expect.arrayContaining([
        'apps/extension/src/contracts/settings/palette-colors.test.ts',
        'apps/extension/src/ui/theme/paint-hint.test.ts',
        'apps/extension/src/design-system/catalog/registry/token-groups.test.ts',
        'apps/extension/src/content/public/preparation-surface/styles.test.ts',
      ]),
      coverageTargets: [model],
      coverage: true,
    })
  );
});

it('reports known reader failures when a required full run cannot start', async () => {
  mockUnavailableFullRun();
  const module = await importFresh<typeof import('./test-steps.mjs')>(
    '../composition/checkpoint/focused/test-steps.mjs'
  );
  const other = 'apps/extension/src/ui/unmapped.ts';
  const resource = 'apps/extension/public/popup-theme-paint.js';
  const runUnitTestsImpl = vi.fn(() => ({ status: 1, stdout: '', stderr: 'reader failed' }));
  const steps = await module.runFocusedUnitTests(
    { codeFiles: [other, resource], targetFiles: [other, resource] },
    {
      focusedScopeOverride: {
        verdict: 'defer-ambiguous-existing',
        coverageTargetFiles: [],
        testFiles: [],
        detail: 'no owner',
        counts: { tests: 0, ownerTests: 0, coverageTargets: 0 },
        reasons: ['no owner'],
      },
      runUnitTestsImpl,
    }
  );
  expect(steps[0].status).toBe('failed');
  expect(steps[1].detail).toContain('blocked');
  expect(steps[0].stderr).toContain('reader failed');
  expect(steps[0].stderr).toContain('inputs invalid');
  expect(runUnitTestsImpl).toHaveBeenCalledWith(
    expect.objectContaining({
      directFiles: ['apps/extension/src/ui/theme/paint-hint.test.ts'],
      coverage: false,
    })
  );
});

it('refuses a missing catalog mapping even with a known CSS reader', async () => {
  const module = await importFresh<typeof import('./test-steps.mjs')>(
    '../composition/checkpoint/focused/test-steps.mjs'
  );
  const missing = 'apps/extension/src/platform/i18n/catalogs/de.json';
  const runUnitTestsImpl = vi.fn();
  const steps = await module.runFocusedUnitTests(
    { codeFiles: [], targetFiles: [missing, 'packages/ui/src/styles/design-tokens.css'] },
    { runUnitTestsImpl }
  );
  expect(steps[0].status).toBe('failed');
  expect(steps[0].stderr).toContain(missing);
  expect(runUnitTestsImpl).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      coverage: false,
      directFiles: expect.arrayContaining([expect.stringMatching(/\.test\./u)]),
    })
  );
});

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

it('runs the independent failing editor CLI once alongside verified product coverage', async () => {
  const product = 'apps/extension/src/editor/feature.test.ts';
  const cli = 'apps/editor/cli.test.mjs';
  const owner = 'apps/extension/src/editor/old.ts';
  const full = vi.fn(async () => ({
    step: { status: 'ok', detail: 'verified product' },
    testFiles: [product],
    coverageReportText: '{}',
  }));
  vi.doMock('../../../proof/coverage/audit-coverage-step.mjs', () => ({
    collectDiagnosticProductCoverage: full,
  }));
  const threshold = vi.fn(() => ({ error: null, violations: [] }));
  vi.doMock('../../../proof/coverage/test-coverage/check.mjs', () => ({
    runTestCoverageCheck: threshold,
  }));
  const run = vi.fn(() => ({ status: 1, stdout: '', stderr: 'CLI failed' }));
  const module = await importFresh<typeof import('./test-steps.mjs')>(
    './test-steps.mjs',
    import.meta.url
  );
  const steps = await module.runFocusedUnitTests(
    { codeFiles: [owner], targetFiles: [owner] },
    {
      focusedScopeOverride: {
        verdict: 'defer-ambiguous-existing',
        detail: 'old path',
        testFiles: [product, cli],
      },
      runUnitTestsImpl: run,
    }
  );
  expect(full).toHaveBeenCalledOnce();
  expect(threshold).toHaveBeenCalledWith({ files: [owner], coverageReportText: '{}' });
  expect(run).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ directFiles: [cli], coverage: false })
  );
  expect(steps[0]).toMatchObject({
    status: 'failed',
    stderr: expect.stringContaining('CLI failed'),
  });
  expect(steps[1].status).toBe('ok');
});

it('collects known test failures without accepting an ambiguous high-risk change', async () => {
  mockMissingFullCoverageProof();
  const file = 'apps/extension/src/background/runtime/old.ts';
  const direct = 'apps/extension/src/editor/checked.test.ts';
  const module = await importFresh<typeof import('./test-steps.mjs')>(
    './test-steps.mjs',
    import.meta.url
  );
  const run = vi.fn(() => ({ status: 1, stdout: '', stderr: 'known failure' }));
  const steps = await module.runFocusedUnitTests(
    { codeFiles: [file], targetFiles: [file] },
    {
      focusedScopeOverride: {
        verdict: 'defer-ambiguous-existing',
        detail: 'old',
        testFiles: [direct],
        counts: { coverageTargets: 23, ownerTests: 63, tests: 63 },
        reasons: ['unknown file'],
      },
      runUnitTestsImpl: run,
    }
  );
  expect(run).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ directFiles: [direct] }));
  expect(steps[0].stderr).toContain('known failure');
  expect(steps[0].stderr).toContain('High-risk focused proof cannot be deferred');
  expect(steps[0].status).toBe('failed');
});

it('bounds independent tests beside an invalid new file and reports both groups', async () => {
  const module = await importFresh<typeof import('./test-steps.mjs')>(
    './test-steps.mjs',
    import.meta.url
  );
  const known = Array.from(
    { length: 261 },
    (_, index) => 'apps/extension/src/example-' + index + '.test.ts'
  );
  const source = 'apps/extension/src/content/new.ts';
  const run = vi.fn(({ directFiles }: { directFiles: string[] }) => ({
    status: 1,
    stdout: '',
    stderr: 'group ' + directFiles.length + ' failed',
  }));
  const result = await module.runFocusedUnitTests(
    { codeFiles: [source], targetFiles: [source] },
    {
      focusedScopeOverride: {
        verdict: 'block-new-file-no-owner',
        testFiles: known,
        detail: 'new file',
      },
      runUnitTestsImpl: run,
    }
  );
  expect(run.mock.calls.map(([args]) => args.directFiles.length)).toEqual([260, 1]);
  expect(result[0].status).toBe('failed');
  expect(result[0].stderr).toContain('group 260 failed');
  expect(result[0].stderr).toContain('group 1 failed');
  expect(result[0].stderr).toContain('new file');
});
