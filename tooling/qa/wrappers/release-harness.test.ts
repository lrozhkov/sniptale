import fs from 'node:fs';

import { expect, it, vi } from 'vitest';

import { projectExecutionLabels } from '../composition/catalog/catalog.mjs';
import {
  createTempRoot,
  importFresh,
  initGitRepo,
  runGit,
  withCwd,
  writeFile,
  writeJson,
} from '../test-support/test-helpers';

const ignoreExecutionContract = () => {};

function scheduledHarnessLabels() {
  return projectExecutionLabels('harness').filter((label) => label !== 'Format');
}

function okStep(label: string) {
  return {
    label,
    status: 'ok' as const,
    detail: '',
    durationMs: 0,
  };
}

it('skips release harness when there are no changed harness files', async () => {
  const root = createTempRoot('qa-release-harness-skip-');
  const writtenStates: unknown[] = [];

  await withCwd(root, async () => {
    const module = await importFresh<typeof import('./release-harness.mjs')>(
      './release-harness.mjs',
      import.meta.url
    );
    const result = await module.runReleaseHarness({
      producerRunId: 'harness-test-run-1',
      baselineLoader: () => ({ allowances: [] }),
      executionContractAsserter: ignoreExecutionContract,
      contextCollector: () => ({
        targetFiles: ['src/example.ts'],
        existingTargetFiles: ['src/example.ts'],
        codeFiles: ['src/example.ts'],
        jsLikeFiles: ['src/example.ts'],
        fingerprint: 'product',
      }),
      harnessStepCollector: async ({ context }) => ({
        skipped: context.harnessTargetFiles.length === 0,
        steps: [okStep('QA release harness')],
      }),
      stateWriter: (state) => writtenStates.push(state),
    });

    expect(result.skipped).toBe(true);
    expect(result.context.targetFiles).toEqual([]);
    expect(writtenStates).toHaveLength(1);
  });
});

it('records a fresh green release-harness state for changed harness files', async () => {
  const root = createTempRoot('qa-release-harness-green-');
  const writtenStates: Array<{ success: boolean; targetFiles: string[] }> = [];

  await withCwd(root, async () => {
    const module = await importFresh<typeof import('./release-harness.mjs')>(
      './release-harness.mjs',
      import.meta.url
    );
    const result = await module.runReleaseHarness({
      producerRunId: 'harness-test-run-2',
      baselineLoader: () => ({ allowances: [] }),
      executionContractAsserter: ignoreExecutionContract,
      contextCollector: () => ({
        targetFiles: ['tooling/qa/core/example.test.ts'],
        existingTargetFiles: ['tooling/qa/core/example.test.ts'],
        codeFiles: ['tooling/qa/core/example.test.ts'],
        jsLikeFiles: ['tooling/qa/core/example.test.ts'],
        fingerprint: 'harness',
      }),
      harnessStepCollector: async () => ({
        skipped: false,
        steps: [okStep('Format'), okStep('Unit tests')],
      }),
      stateWriter: (state) => writtenStates.push(state),
    });

    expect(result.skipped).toBe(false);
    expect(result.context.targetFiles).toEqual(['tooling/qa/core/example.test.ts']);
  });

  expect(writtenStates[0]).toMatchObject({
    success: true,
    targetFiles: ['tooling/qa/core/example.test.ts'],
  });
});

it('attests the tooling for spec changes without granting any Playwright result', async () => {
  const root = createTempRoot('browser-proof-');
  initGitRepo(root);
  writeFile(root, 'README.md', 'test repository');
  runGit(root, 'add', 'README.md');
  runGit(root, 'commit', '-m', 'fixture');
  const local = 'tooling/test/e2e/extension-critical/editor-compound-shapes.spec.ts';
  const live = 'tooling/test/e2e/live/example.spec.ts';
  const unknown = 'tooling/test/e2e/other/example.spec.ts';
  const targetFiles = [local, live, unknown];
  for (const file of targetFiles) writeFile(root, file, 'export {};');
  await withCwd(root, async () => {
    const { runReleaseHarness } = await importFresh<typeof import('./release-harness.mjs')>(
      './release-harness.mjs',
      import.meta.url
    );
    const { collectHarnessStepResults } =
      await import('../composition/harness/execution/execution.mjs');
    const { readHarnessState, assertFreshHarnessState } =
      await import('../composition/harness/execution/state.mjs');
    const browser = vi.fn<() => Array<{ label: string; status: string }>>(() => [
      okStep('E2E build'),
      okStep('Playwright'),
    ]);
    const run = (producerRunId: string) =>
      runReleaseHarness({
        producerRunId,
        contextCollector: () => ({ targetFiles, existingTargetFiles: targetFiles }),
        baselineLoader: () => ({ allowances: [] }),
        harnessStepCollector: (request) =>
          collectHarnessStepResults({
            ...request,
            collectors: {
              collectFormatterStep: () => okStep('Format'),
              collectBrowserSteps: targetFiles.includes(local) ? browser : undefined,
            },
            scheduledStepCollector: async () => scheduledHarnessLabels().map(okStep),
          }),
      });
    const result = await run('tools-only');
    expect(browser).not.toHaveBeenCalled();
    expect(result.steps.map(({ label }) => label)).toEqual(projectExecutionLabels('harness'));
    const state = readHarnessState();
    expect(state).toMatchObject({
      success: true,
      targetFiles: expect.arrayContaining(targetFiles),
    });
    for (const field of ['testBuild', 'browserFiles', 'browserFingerprint', 'browserProof'])
      expect(state).not.toHaveProperty(field);
    for (const consumer of ['qa:checkpoint', 'qa:closeout', 'qa:build commit staging'])
      expect(assertFreshHarnessState(result.context, consumer)?.producerRunId).toBe('tools-only');
  });
});

it('schedules the post-format harness selection and stamps only that input', async () => {
  const root = createTempRoot('qa-release-harness-format-state-');
  const target = 'tooling/example.mjs';
  const restored = 'tooling/restored.mjs';
  await withCwd(root, async () => {
    fs.mkdirSync('tooling', { recursive: true });
    fs.writeFileSync(target, 'export const value=1;\n');
    const { runReleaseHarness } = await importFresh<typeof import('./release-harness.mjs')>(
      './release-harness.mjs',
      import.meta.url
    );
    const { collectHarnessStepResults } =
      await import('../composition/harness/execution/execution.mjs');
    let targetFiles = [target, restored];
    let before = '';
    let scheduled = '';
    const format = vi.fn((context) => {
      before = context.harnessFingerprint;
      fs.writeFileSync(target, 'export const value = 1;\n');
      targetFiles = [target];
      return okStep('Format');
    });
    const schedule = vi.fn(async (context) => {
      scheduled = context.harnessFingerprint;
      return scheduledHarnessLabels().map(okStep);
    });
    const stateWriter = vi.fn();
    const result = await runReleaseHarness({
      producerRunId: 'harness-format-state-run',
      baselineLoader: () => ({ allowances: [], files: [...targetFiles] }),
      contextCollector: () => ({ targetFiles, existingTargetFiles: targetFiles }),
      harnessStepCollector: (request) =>
        collectHarnessStepResults({
          ...request,
          collectors: { collectFormatterStep: format },
          scheduledStepCollector: schedule,
        }),
      stateWriter,
    });
    expect(format).toHaveBeenCalledOnce();
    expect(schedule).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        targetFiles: [target],
        baseline: { allowances: [], files: [target] },
      })
    );
    expect(scheduled).not.toBe(before);
    expect(result.context.harnessFingerprint).toBe(scheduled);
    expect(stateWriter).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        success: true,
        harnessFingerprint: scheduled,
        producerRunId: 'harness-format-state-run',
      })
    );
  });
});

it('refuses to stamp a late harness edit as if the formatter had written it', async () => {
  const root = createTempRoot('qa-release-harness-late-edit-');
  await withCwd(root, async () => {
    const target = 'tooling/example.mjs';
    fs.mkdirSync('tooling', { recursive: true });
    fs.writeFileSync(target, 'export const value = 1;\n');
    const { runReleaseHarness } = await importFresh<typeof import('./release-harness.mjs')>(
      './release-harness.mjs',
      import.meta.url
    );
    const { collectHarnessStepResults } =
      await import('../composition/harness/execution/execution.mjs');
    const stateWriter = vi.fn();
    let verified = '';
    const result = await runReleaseHarness({
      producerRunId: 'harness-changed-diff',
      baselineLoader: () => ({ allowances: [] }),
      contextCollector: () => ({ targetFiles: [target], existingTargetFiles: [target] }),
      harnessStepCollector: (request) =>
        collectHarnessStepResults({
          ...request,
          collectors: { collectFormatterStep: () => okStep('Format') },
          scheduledStepCollector: async (context) => {
            verified = context.harnessFingerprint;
            fs.writeFileSync(target, 'export const value = 2;\n');
            return scheduledHarnessLabels().map(okStep);
          },
        }),
      stateWriter,
    });
    expect(stateWriter).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        success: false,
        harnessFingerprint: verified,
      })
    );
    expect(result.context.harnessFingerprint).toBe(verified);
    expect(result.steps.at(-1)).toMatchObject({ label: 'Wrapper lifecycle', status: 'blocked' });
  });
});

it('records a failed release-harness state when a harness step fails', async () => {
  const root = createTempRoot('qa-release-harness-fail-');
  const writtenStates: Array<{ success: boolean; errorMessage: string }> = [];

  await withCwd(root, async () => {
    const module = await importFresh<typeof import('./release-harness.mjs')>(
      './release-harness.mjs',
      import.meta.url
    );
    await module.runReleaseHarness({
      producerRunId: 'harness-test-run-3',
      baselineLoader: () => ({ allowances: [] }),
      executionContractAsserter: ignoreExecutionContract,
      contextCollector: () => ({
        targetFiles: ['tooling/release/package/package-dist.test.ts'],
        existingTargetFiles: ['tooling/release/package/package-dist.test.ts'],
        codeFiles: ['tooling/release/package/package-dist.test.ts'],
        jsLikeFiles: ['tooling/release/package/package-dist.test.ts'],
        fingerprint: 'harness',
      }),
      harnessStepCollector: async () => ({
        skipped: false,
        steps: [{ label: 'Unit tests', status: 'failed' as const, summary: 'failed' }],
      }),
      stateWriter: (state) => writtenStates.push(state),
    });
  });

  expect(writtenStates[0]).toMatchObject({
    success: false,
    errorMessage: 'Unit tests failed',
  });
});

it('keeps the harness failure and product findings in one observed attempt', async () => {
  const root = createTempRoot('qa-release-harness-diagnostics-');
  const product = 'apps/extension/src/example.ts';
  const harness = 'tooling/example.test.ts';
  initGitRepo(root);
  writeFile(root, '.gitignore', '.tmp/\n');
  writeJson(root, 'tooling/configs/qa/quality-baseline.json', {
    schemaVersion: 2,
    rationales: [],
    allowances: [],
  });
  runGit(root, 'add', '.gitignore', 'tooling');
  runGit(root, 'commit', '-m', 'initial fixture');
  writeFile(
    root,
    product,
    [
      'export const value = ' + '1 + '.repeat(60) + '1;',
      ...Array.from({ length: 6 }, (_, index) => '// const obsolete' + index + ' = 1;'),
      'console.log(value);',
      'document.body.innerHTML = String(value);',
      '',
    ].join('\n')
  );
  writeFile(root, harness, 'export const other = ' + '1 + '.repeat(60) + '1;\n');
  await withCwd(root, async () => {
    const { runReleaseHarness } = await importFresh<typeof import('./release-harness.mjs')>(
      './release-harness.mjs',
      import.meta.url
    );
    const { runObservedWrapper } = await import('./observed/runner.mjs');
    const { collectHarnessStepResults } =
      await import('../composition/harness/execution/execution.mjs');
    const { readHarnessState } = await import('../composition/harness/execution/state.mjs');
    const oxlint = vi
      .spyOn(await import('../guards/quality/verify-oxlint.mjs'), 'runOxlint')
      .mockReturnValue({
        targetFiles: [product],
        skipped: false,
        step: {
          label: 'Oxlint',
          status: 'failed',
          exitCode: 1,
          stdout: product + ':8:1: Unexpected console [Warning/no-console]',
          stderr: '',
        },
      });
    const format = vi.fn(() => okStep('Format'));
    const schedule = vi.fn(async () =>
      scheduledHarnessLabels().map((name) =>
        name === 'Unit tests'
          ? { label: name, status: 'failed' as const, summary: 'failed test' }
          : okStep(name)
      )
    );
    const output = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    try {
      const result = await runObservedWrapper({
        wrapperId: 'qa:release-harness',
        label: 'QA release harness',
        argv: [],
        environment: { SNIPTALE_QA_OBSERVABILITY_ROOT: root },
        execute: ({ session }) =>
          runReleaseHarness({
            producerRunId: session.runId,
            refreshRepositoryContext: () => session.refreshRepositoryContext(),
            harnessStepCollector: (request) =>
              collectHarnessStepResults({
                ...request,
                collectors: { collectFormatterStep: format },
                scheduledStepCollector: schedule,
              }),
          }),
      });
      expect(format).toHaveBeenCalledOnce();
      expect(schedule).toHaveBeenCalledOnce();
      expect(result.exitCode).toBe(1);
      expect(readHarnessState()).toMatchObject({
        success: false,
        producerRunId: result.record.runId,
        errorMessage: 'Unit tests failed',
      });
      expect(fs.existsSync('.tmp/qa/checkpoint-state.json')).toBe(false);
      const primary = result.record.steps.slice(0, projectExecutionLabels('harness').length);
      expect(primary.flatMap(({ problemIds }) => problemIds)).toEqual([
        'qa.rule.unit-tests.failed',
      ]);
      expect(
        result.record.steps
          .slice(primary.length, primary.length + 3)
          .flatMap(({ problemIds }) => problemIds)
      ).toEqual([
        'qa.rule.changed-line-readability.violations',
        'qa.rule.dead-commented-code.violations',
      ]);
      expect(result.record.summary.problemIds).toEqual(
        expect.arrayContaining([
          'qa.rule.changed-line-readability.violations',
          'qa.rule.dead-commented-code.violations',
          'qa.rule.unit-tests.failed',
          'qa.rule.oxlint.process-exit',
          'qa.rule.html-sanitizer-ownership.violations',
          'qa.rule.logging-policy.violations',
        ])
      );
      expect(oxlint).toHaveBeenCalledExactlyOnceWith({ files: [product], threads: 1 });
      expect(result.record.steps.filter((step) => step.stepId === 'qa.rule.oxlint')).toMatchObject([
        { outcome: 'passed' },
        { outcome: 'problems-found' },
      ]);
      const findings = result.record.steps.flatMap((step) => step.diagnostic?.locations ?? []);
      expect(findings.map(({ file, line }) => [file, line])).toEqual(
        expect.arrayContaining([
          [product, 1],
          [product, 2],
          [product, 8],
          [product, 9],
        ])
      );
      expect(findings.some(({ file }) => file === harness)).toBe(false);
      expect(result.summary).toContain('Product diagnostics only');
      expect(result.record.repository.mode).toBe('product-diagnostics');
    } finally {
      oxlint.mockRestore();
      output.mockRestore();
    }
  });
});

it('rejects a harness stamp when one registered obligation is blocked without failures', async () => {
  const root = createTempRoot('qa-release-harness-blocked-');
  initGitRepo(root);
  await withCwd(root, async () => {
    const { runReleaseHarness } = await importFresh<typeof import('./release-harness.mjs')>(
      './release-harness.mjs',
      import.meta.url
    );
    const { assertFreshHarnessState, readHarnessState } =
      await import('../composition/harness/execution/state.mjs');
    const targetFiles = ['tooling/qa/core/example.test.ts'];
    const check = (blocked: boolean) =>
      runReleaseHarness({
        producerRunId: blocked ? 'blocked-harness' : 'prior-harness',
        contextCollector: () => ({ targetFiles, existingTargetFiles: targetFiles }),
        baselineLoader: () => ({ allowances: [] }),
        harnessStepCollector: async () => ({
          skipped: false,
          steps: projectExecutionLabels('harness').map((label) =>
            blocked && label === 'Unit tests'
              ? { label, status: 'blocked' as const, detail: 'test worker unavailable' }
              : okStep(label)
          ),
        }),
      });
    const first = await check(false);
    assertFreshHarnessState(first.context, 'qa:checkpoint');

    const result = await check(true);
    expect(result.steps.some((step) => step.status === 'failed')).toBe(false);
    expect(readHarnessState()).toMatchObject({
      success: false,
      errorMessage: 'Unit tests blocked',
      producerRunId: 'blocked-harness',
    });
    expect(() => assertFreshHarnessState(result.context, 'qa:checkpoint')).toThrow(
      /Unit tests blocked/u
    );

    const { runObservedWrapper } = await import('./observed/runner.mjs');
    const output = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    try {
      const outcome = await runObservedWrapper({
        wrapperId: 'qa:release-harness',
        label: 'QA release harness',
        argv: [],
        environment: { ...process.env, SNIPTALE_QA_OBSERVABILITY_ROOT: root },
        execute: async () => result,
      });
      expect(outcome.exitCode).toBe(1);
      expect(outcome.record.status).toBe('problems-found');
      expect(outcome.record.summary.problemIds).toEqual(['qa.rule.unit-tests.blocked']);
    } finally {
      output.mockRestore();
    }
  });
});

it('does not publish harness state when the canonical population rejects the result', async () => {
  const module = await import('./release-harness.mjs');
  const writtenStates: unknown[] = [];

  await expect(
    module.runReleaseHarness({
      producerRunId: 'harness-rejected-run',
      baselineLoader: () => ({ allowances: [] }),
      contextCollector: () => ({
        targetFiles: ['tooling/qa/core/example.test.ts'],
        existingTargetFiles: ['tooling/qa/core/example.test.ts'],
      }),
      harnessStepCollector: async () => ({ skipped: false, steps: [okStep('Format')] }),
      executionContractAsserter: () => {
        throw new Error('injected contract rejection');
      },
      stateWriter: (state) => writtenStates.push(state),
    })
  ).rejects.toThrow(/injected contract rejection/u);
  expect(writtenStates).toEqual([]);
});
