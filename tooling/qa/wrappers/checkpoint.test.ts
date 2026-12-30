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
import { parseCheckpointOptions } from './checkpoint.mjs';

const ignoreExecutionContract = () => {};
const COVERAGE_ROLLOUT_INVENTORY = 'tooling/qa/proof/coverage/test-coverage/rollout-files.data.mjs';

function createCheckpointTempRoot(prefix: string) {
  const root = createTempRoot(prefix);
  writeJson(root, 'tooling/configs/qa/quality-baseline.json', {
    schemaVersion: 2,
    rationales: [],
    allowances: [],
  });
  return root;
}

function context(fingerprint: string, targetFile = 'src/example.ts') {
  return {
    targetFiles: [targetFile],
    existingTargetFiles: [targetFile],
    codeFiles: [targetFile],
    jsLikeFiles: [targetFile],
    fingerprint,
  };
}

function mixedContext(fingerprint: string) {
  return {
    targetFiles: ['src/example.ts', 'tooling/qa/core/example.test.ts'],
    existingTargetFiles: ['src/example.ts', 'tooling/qa/core/example.test.ts'],
    codeFiles: ['src/example.ts', 'tooling/qa/core/example.test.ts'],
    jsLikeFiles: ['src/example.ts', 'tooling/qa/core/example.test.ts'],
    fingerprint,
  };
}

function okStep(label: string) {
  return {
    label,
    status: 'ok' as const,
    detail: '',
    durationMs: 0,
  };
}

async function runGreenCheckpointFlow(module: typeof import('./checkpoint.mjs'), calls: string[]) {
  const contexts = [
    context('before-format', 'src/before-format.ts'),
    context('after-format', 'src/after-format.ts'),
  ];
  const result = await module.runCheckpoint({
    producerRunId: 'checkpoint-test-run-1',
    executionContractAsserter: ignoreExecutionContract,
    contextCollector: () => contexts.shift() ?? context('after-format', 'src/after-format.ts'),
    formatStepCollector: () => {
      calls.push('format');
      return okStep('Format');
    },
    advisoryStepCollector: (currentContext) => {
      calls.push(`advisory:${currentContext.targetFiles.join(',')}`);
      return okStep('Advisory report');
    },
    focusedStepCollector: async (currentContext) => {
      calls.push(`focused:${currentContext.targetFiles.join(',')}`);
      return [okStep('Oxlint'), okStep('ESLint')];
    },
  });

  return result;
}

it('keeps qa:checkpoint focused and non-committing', () => {
  expect(parseCheckpointOptions([])).toEqual({
    files: [],
  });
  expect(() => parseCheckpointOptions(['-m', 'Verified wrapper flow'])).toThrow(
    /does not create commits/u
  );
  expect(() => parseCheckpointOptions(['--commit'])).toThrow(/does not create commits/u);
}, 10_000);

it('formats and reports focused steps without invoking build', async () => {
  const root = createCheckpointTempRoot('qa-checkpoint-flow-');
  const calls: string[] = [];

  await withCwd(root, async () => {
    const module = await importFresh<typeof import('./checkpoint.mjs')>(
      './checkpoint.mjs',
      import.meta.url
    );
    const result = await runGreenCheckpointFlow(module, calls);

    expect(result.steps.map((step) => step.label)).toEqual([
      'Format',
      'Advisory report',
      'Oxlint',
      'ESLint',
    ]);
    expect(result.readyForBuild).toBe(true);
  });

  expect(calls).toEqual(['format', 'focused:src/after-format.ts', 'advisory:src/after-format.ts']);
});

it('awaits the asynchronous formatter barrier before collecting verification context', async () => {
  const root = createCheckpointTempRoot('qa-checkpoint-format-barrier-');
  const calls: string[] = [];
  let releaseFormat: (step: ReturnType<typeof okStep>) => void = () => {};
  const formatResult = new Promise<ReturnType<typeof okStep>>((resolve) => {
    releaseFormat = resolve;
  });

  await withCwd(root, async () => {
    const module = await importFresh<typeof import('./checkpoint.mjs')>(
      './checkpoint.mjs',
      import.meta.url
    );
    const contexts = [
      context('before-format', 'src/before-format.ts'),
      context('after-format', 'src/after-format.ts'),
    ];
    const checkpointResult = module.runCheckpoint({
      producerRunId: 'checkpoint-test-format-barrier',
      executionContractAsserter: ignoreExecutionContract,
      contextCollector: () => contexts.shift() ?? context('after-format', 'src/after-format.ts'),
      formatStepCollector: () => {
        calls.push('format');
        return formatResult;
      },
      advisoryStepCollector: () => {
        calls.push('advisory');
        return okStep('Advisory report');
      },
      focusedStepCollector: async (currentContext) => {
        calls.push(`focused:${currentContext.targetFiles.join(',')}`);
        return [okStep('Oxlint')];
      },
    });

    expect(calls).toEqual(['format']);
    releaseFormat(okStep('Format'));
    await checkpointResult;
  });

  expect(calls).toEqual(['format', 'focused:src/after-format.ts', 'advisory']);
});

it('keeps focused verification blocking when advisory collection reports failure', async () => {
  const root = createCheckpointTempRoot('qa-checkpoint-advisory-fail-');
  const calls: string[] = [];

  await withCwd(root, async () => {
    const module = await importFresh<typeof import('./checkpoint.mjs')>(
      './checkpoint.mjs',
      import.meta.url
    );
    const result = await module.runCheckpoint({
      producerRunId: 'checkpoint-test-advisory-fail',
      executionContractAsserter: ignoreExecutionContract,
      contextCollector: () => context('same-diff'),
      formatStepCollector: () => okStep('Format'),
      advisoryStepCollector: () => {
        calls.push('advisory');
        return {
          label: 'Advisory report',
          status: 'failed' as const,
          summary: 'failed',
          durationMs: 0,
        };
      },
      focusedStepCollector: async () => {
        calls.push('focused');
        return [okStep('Oxlint')];
      },
    });

    expect(result.steps.map((step) => [step.label, step.status])).toEqual([
      ['Format', 'ok'],
      ['Advisory report', 'skipped'],
      ['Oxlint', 'ok'],
    ]);
    expect(result.readyForBuild).toBe(true);
  });

  expect(calls).toEqual(['focused', 'advisory']);
});

it('keeps focused verification blocking when advisory collection throws', async () => {
  const root = createCheckpointTempRoot('qa-checkpoint-advisory-throw-');
  const calls: string[] = [];

  await withCwd(root, async () => {
    const module = await importFresh<typeof import('./checkpoint.mjs')>(
      './checkpoint.mjs',
      import.meta.url
    );
    const result = await module.runCheckpoint({
      producerRunId: 'checkpoint-test-advisory-throw',
      executionContractAsserter: ignoreExecutionContract,
      contextCollector: () => context('same-diff'),
      formatStepCollector: () => okStep('Format'),
      advisoryStepCollector: () => {
        throw new Error('report storage unavailable');
      },
      focusedStepCollector: async () => {
        calls.push('focused');
        return [okStep('Oxlint')];
      },
    });

    expect(result.steps).toEqual([
      expect.objectContaining({ label: 'Format', status: 'ok' }),
      expect.objectContaining({
        label: 'Advisory report',
        status: 'skipped',
        detail: expect.stringContaining('report storage unavailable'),
      }),
      expect.objectContaining({ label: 'Oxlint', status: 'ok' }),
    ]);
    expect(result.readyForBuild).toBe(true);
  });

  expect(calls).toEqual(['focused']);
});

it('does not run qa:build when focused checks fail', async () => {
  const root = createCheckpointTempRoot('qa-checkpoint-fail-');
  const calls: string[] = [];

  await withCwd(root, async () => {
    const module = await importFresh<typeof import('./checkpoint.mjs')>(
      './checkpoint.mjs',
      import.meta.url
    );
    const result = await module.runCheckpoint({
      producerRunId: 'checkpoint-test-run-2',
      executionContractAsserter: ignoreExecutionContract,
      contextCollector: () => context('same-diff'),
      formatStepCollector: () => okStep('Format'),
      advisoryStepCollector: () => okStep('Advisory report'),
      focusedStepCollector: async () => [
        {
          label: 'Oxlint',
          status: 'failed' as const,
          summary: 'failed',
          durationMs: 0,
        },
      ],
    });

    expect(result.steps.map((step) => [step.label, step.status])).toEqual([
      ['Format', 'ok'],
      ['Advisory report', 'ok'],
      ['Oxlint', 'failed'],
    ]);
    expect(result.readyForBuild).toBe(false);
  });

  expect(calls).toEqual([]);
});

it('does not run advisory, focused checks, or build when formatting fails', async () => {
  const root = createCheckpointTempRoot('qa-checkpoint-format-fail-');
  const calls: string[] = [];

  await withCwd(root, async () => {
    const module = await importFresh<typeof import('./checkpoint.mjs')>(
      './checkpoint.mjs',
      import.meta.url
    );
    const result = await module.runCheckpoint({
      producerRunId: 'checkpoint-test-run-3',
      executionContractAsserter: ignoreExecutionContract,
      contextCollector: () => context('same-diff'),
      formatStepCollector: () => ({
        label: 'Format',
        status: 'failed' as const,
        summary: 'failed',
        durationMs: 0,
      }),
      advisoryStepCollector: () => {
        calls.push('advisory');
        return okStep('Advisory report');
      },
      focusedStepCollector: async () => {
        calls.push('focused');
        return [okStep('Oxlint')];
      },
    });

    expect(result.steps.map((step) => [step.label, step.status])).toEqual([['Format', 'failed']]);
    expect(result.readyForBuild).toBe(false);
  });

  expect(calls).toEqual([]);
});

it('requires a fresh release-harness stamp when harness files changed', async () => {
  const root = createCheckpointTempRoot('qa-checkpoint-harness-stale-');

  await withCwd(root, async () => {
    const module = await importFresh<typeof import('./checkpoint.mjs')>(
      './checkpoint.mjs',
      import.meta.url
    );
    const result = await module.runCheckpoint({
      producerRunId: 'checkpoint-test-run-4',
      executionContractAsserter: ignoreExecutionContract,
      contextCollector: () => mixedContext('same-diff'),
      formatStepCollector: () => okStep('Format'),
      harnessStateAsserter: () => {
        throw new Error('stale harness state');
      },
      advisoryStepCollector: () => okStep('Advisory report'),
      focusedStepCollector: async () => [okStep('Oxlint')],
    });

    expect(result.steps.map((step) => [step.label, step.status])).toEqual([
      ['Format', 'ok'],
      ['Harness QA', 'failed'],
    ]);
    expect(result.readyForBuild).toBe(false);
  });
});

it('shows only the admitted harness scope alongside independent product failures', async () => {
  const root = createCheckpointTempRoot('qa-checkpoint-reused-harness-');
  const harness = 'tooling/qa/core/example.test.ts';
  const product = 'src/example.ts';
  const producerRunId = 'c0d0a6b0-7c47-4a2d-b7f0-d6ba7ba5e119';
  initGitRepo(root);
  writeFile(root, '.gitignore', '.tmp/\n');
  writeFile(root, harness, 'export const value = 0;\n');
  writeFile(root, product, 'export const product = 0;\n');
  runGit(root, 'add', '.gitignore', 'tooling', product);
  runGit(root, 'commit', '-m', 'initial fixture');
  await withCwd(root, async () => {
    const { runCheckpoint } = await importFresh<typeof import('./checkpoint.mjs')>(
      './checkpoint.mjs',
      import.meta.url
    );
    const { runObservedWrapper } = await import('./observed/runner.mjs');
    const { assertFreshHarnessState, createHarnessState, writeHarnessState, readHarnessState } =
      await import('../composition/harness/execution/state.mjs');
    const { readCheckpointState } =
      await import('../composition/checkpoint/verify-checkpoint.state.helpers.mjs');
    writeFile(root, harness, 'export const value = 1;\n');
    const receipt = createHarnessState({
      context: { harnessVerificationTargetFiles: [harness] },
      success: true,
      producerRunId,
    });
    writeHarnessState(receipt);
    writeFile(root, product, 'export const product = 1;\n');
    const asserter = vi.fn(assertFreshHarnessState);
    const focused = vi.fn(async () => [
      { label: 'Oxlint', status: 'failed' as const, summary: 'independent failure' },
    ]);
    const output = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    try {
      const result = await runObservedWrapper({
        wrapperId: 'qa:checkpoint',
        label: 'QA checkpoint',
        argv: [],
        environment: { SNIPTALE_QA_OBSERVABILITY_ROOT: root },
        execute: ({ session }) =>
          runCheckpoint({
            producerRunId: session.runId,
            refreshRepositoryContext: () => session.refreshRepositoryContext(),
            formatStepCollector: () => okStep('Format'),
            advisoryStepCollector: () => okStep('Advisory report'),
            focusedStepCollector: focused,
            harnessStateAsserter: asserter,
          }),
      });
      const expected =
        'Reused qa:release-harness run ' + producerRunId + ' (passed, 1 harness target)';
      expect(asserter).toHaveBeenCalledOnce();
      expect(focused).toHaveBeenCalledOnce();
      expect(readHarnessState()).toEqual(receipt);
      expect(result.exitCode).toBe(1);
      expect(result.record.summary.problemIds).toEqual(['qa.rule.oxlint.failed']);
      expect(readCheckpointState()).toMatchObject({
        success: false,
        producerRunId: result.record.runId,
      });
      expect(result.record.runId).not.toBe(producerRunId);
      expect(result.summary).toContain(expected);
      expect(result.record.steps).toContainEqual(
        expect.objectContaining({
          stepId: 'qa.rule.harness-qa',
          outcome: 'passed',
          diagnostic: expect.objectContaining({ summary: expected }),
        })
      );
      expect(fs.readFileSync(result.record.log.path, 'utf8')).toContain(expected);
    } finally {
      output.mockRestore();
    }
  });
});

it.each(['missing', 'stale'])(
  'reports source errors when the harness stamp is %s',
  async (kind) => {
    const root = createCheckpointTempRoot('qa-checkpoint-diagnostics-');
    const product = 'apps/extension/src/example.ts';
    const harness = 'tooling/example.test.ts';
    initGitRepo(root);
    writeFile(root, '.gitignore', '.tmp/\n');
    runGit(root, 'add', '.gitignore', 'tooling');
    runGit(root, 'commit', '-m', 'initial fixture');
    writeFile(
      root,
      product,
      'export const total = ' + '1 + '.repeat(60) + '1;\ndocument.body.innerHTML = String(total);\n'
    );
    await withCwd(root, async () => {
      const { runCheckpoint } = await importFresh<typeof import('./checkpoint.mjs')>(
        './checkpoint.mjs',
        import.meta.url
      );
      const { createHarnessState, writeHarnessState, readHarnessState } =
        await import('../composition/harness/execution/state.mjs');
      const { readCheckpointState } =
        await import('../composition/checkpoint/verify-checkpoint.state.helpers.mjs');
      if (kind === 'stale') {
        writeFile(root, harness, 'export const value = 0;\n');
        writeHarnessState(
          createHarnessState({
            context: { harnessTargetFiles: [harness] },
            success: true,
            producerRunId: 'old-harness',
          })
        );
      }
      const before = readHarnessState();
      writeFile(root, harness, 'export const value = 1;\n');
      const oxlint = vi
        .spyOn(await import('../guards/quality/verify-oxlint.mjs'), 'runOxlint')
        .mockReturnValue({
          targetFiles: [product],
          skipped: false,
          step: okStep('Oxlint'),
        });
      const format = vi.fn(() => okStep('Format'));
      const focus = vi.fn();
      const advisory = vi.fn();
      const result = await runCheckpoint({
        producerRunId: 'diagnostic-run',
        formatStepCollector: format,
        focusedStepCollector: focus,
        advisoryStepCollector: advisory,
      });
      expect(format).toHaveBeenCalledOnce();
      expect(focus).not.toHaveBeenCalled();
      expect(advisory).not.toHaveBeenCalled();
      expect(result.readyForBuild).toBe(false);
      expect(result.steps[1]).toMatchObject({ label: 'Harness QA', status: 'failed' });
      expect(result.steps[1].stderr).toContain(
        kind === 'missing' ? 'no release-harness state' : 'changed'
      );
      expect(readHarnessState()).toEqual(before);
      expect(readCheckpointState()).toMatchObject({
        success: false,
        errorMessage: 'Harness QA failed',
      });
      expect(result.steps.slice(2, 5)).toMatchObject([
        {
          label: 'Changed-line readability',
          status: 'failed',
          violations: [{ file: product, line: 1 }],
        },
        { label: 'Dead commented code', status: 'ok' },
        { label: 'Structural risk', status: 'ok' },
      ]);
      expect(result.steps.slice(5, 8)).toMatchObject([
        { label: 'Oxlint', status: 'ok' },
        { label: 'Logging policy', status: 'ok' },
        {
          label: 'HTML sanitizer ownership',
          status: 'failed',
          violations: [{ file: product, line: 2 }],
        },
      ]);
      expect(oxlint).toHaveBeenCalledExactlyOnceWith({ files: [product], threads: 1 });
      oxlint.mockRestore();
      expect(result.executionMode).toBe('product-diagnostics');
    });
  }
);

it('keeps harness-only checkpoint ready for build after a fresh harness stamp', async () => {
  const root = createCheckpointTempRoot('qa-checkpoint-harness-only-');

  await withCwd(root, async () => {
    const module = await importFresh<typeof import('./checkpoint.mjs')>(
      './checkpoint.mjs',
      import.meta.url
    );
    const result = await module.runCheckpoint({
      producerRunId: 'checkpoint-test-run-5',
      contextCollector: () => ({
        targetFiles: ['tooling/qa/core/example.test.ts'],
        existingTargetFiles: ['tooling/qa/core/example.test.ts'],
        codeFiles: ['tooling/qa/core/example.test.ts'],
        jsLikeFiles: ['tooling/qa/core/example.test.ts'],
        fingerprint: 'same-diff',
      }),
      formatStepCollector: () => okStep('Format'),
      harnessInventoryViolationCollector: () => [],
      harnessStateAsserter: () => undefined,
      advisoryStepCollector: () => {
        throw new Error('advisory should not run without product targets');
      },
      focusedStepCollector: async () => {
        throw new Error('focused checks should not run without product targets');
      },
    });

    expect(result.steps.map((step) => step.label)).toEqual(['Format', 'Harness QA']);
    expect(result.executionMode).toBe('harness-only');
    expect(result.readyForBuild).toBe(true);
  });
});

it.each([
  {
    exactFiles: null,
    expectedMessage: 'must export an object keyed by rollout group',
    name: 'an invalid top-level schema',
  },
  {
    exactFiles: { coreRuntimeOwners: 'not-an-array' },
    expectedMessage: 'group coreRuntimeOwners must be an array',
    name: 'missing and non-array rollout groups',
  },
])('rejects $name through the checkpoint inventory owner path', async (scenario) => {
  const root = createCheckpointTempRoot('qa-checkpoint-coverage-inventory-invalid-');
  const harnessStateAsserter = vi.fn(() => {
    throw new Error('inventory-only scope must not consult harness state');
  });
  vi.doMock('../proof/coverage/test-coverage/rollout-files.data.mjs', () => ({
    COVERAGE_ROLLOUT_EXACT_FILES: scenario.exactFiles,
  }));

  try {
    await withCwd(root, async () => {
      const module = await importFresh<typeof import('./checkpoint.mjs')>(
        './checkpoint.mjs',
        import.meta.url
      );
      const result = await module.runCheckpoint({
        producerRunId: 'checkpoint-invalid-coverage-inventory',
        contextCollector: () => ({
          codeFiles: [COVERAGE_ROLLOUT_INVENTORY],
          existingTargetFiles: [COVERAGE_ROLLOUT_INVENTORY],
          fingerprint: 'invalid-coverage-inventory',
          jsLikeFiles: [COVERAGE_ROLLOUT_INVENTORY],
          targetFiles: [COVERAGE_ROLLOUT_INVENTORY],
        }),
        executionContractAsserter: ignoreExecutionContract,
        formatStepCollector: () => okStep('Format'),
        harnessStateAsserter,
        stateWriter: () => {},
      });

      expect(result.steps.map((step) => [step.label, step.status])).toEqual([
        ['Format', 'ok'],
        ['Harness QA', 'failed'],
      ]);
      expect(result.steps[1]).toMatchObject({
        violations: expect.arrayContaining([
          expect.objectContaining({ rule: 'coverage-rollout-inventory' }),
        ]),
      });
      expect(result.steps[1]?.violations?.map((violation) => violation.message)).toEqual(
        expect.arrayContaining([expect.stringContaining(scenario.expectedMessage)])
      );
      expect(result.readyForBuild).toBe(false);
    });
  } finally {
    vi.doUnmock('../core/verify-test-coverage.rollout-files.data.mjs');
  }

  expect(harnessStateAsserter).not.toHaveBeenCalled();
});

it('records a deterministic clean-tree skip with the dedicated wrapper marker contract', async () => {
  const module = await import('./checkpoint.mjs');
  const writtenStates: Array<{ skipped: boolean }> = [];
  const result = await module.runCheckpoint({
    producerRunId: 'checkpoint-clean-run',
    contextCollector: () => ({ targetFiles: [], existingTargetFiles: [] }),
    formatStepCollector: () => ({ ...okStep('Format'), status: 'skipped' as const }),
    stateWriter: (state) => writtenStates.push(state),
  });

  expect(result).toMatchObject({ executionMode: 'no-targets', skipped: true });
  expect(writtenStates).toEqual([expect.objectContaining({ skipped: true })]);
});

function checkProduct(
  runCheckpoint: typeof import('./checkpoint.mjs').runCheckpoint,
  blockedLabel?: string
) {
  const step = (label: string) =>
    blockedLabel === label
      ? { label, status: 'blocked' as const, detail: 'input unavailable' }
      : okStep(label);
  const labels = ['focused-direct', 'focused-guardrail', 'focused-triggered']
    .flatMap((lane) => projectExecutionLabels(lane))
    .filter((name) => name !== 'Format');
  return runCheckpoint({
    contextCollector: () => context('same-diff'),
    producerRunId: blockedLabel ? 'blocked-checkpoint' : 'prior-checkpoint',
    formatStepCollector: () => step('Format'),
    advisoryStepCollector: () => step('Advisory report'),
    focusedStepCollector: async () => labels.map(step),
  });
}

it.each(['an untracked file arrives', 'HEAD moves'])(
  'binds the observed checkpoint to the formatted diff even if %s',
  async (change) => {
    const root = createCheckpointTempRoot('qa-checkpoint-observed-input-');
    const input = 'src/example.ts';
    initGitRepo(root);
    writeFile(root, '.gitignore', '.tmp/\n');
    writeFile(root, input, 'export const value = 0;\n');
    runGit(root, 'add', '.gitignore', 'tooling', input);
    runGit(root, 'commit', '-m', 'initial fixture');
    writeFile(root, input, 'export const value=1;\n');
    await withCwd(root, async () => {
      const { runCheckpoint } = await importFresh<typeof import('./checkpoint.mjs')>(
        './checkpoint.mjs',
        import.meta.url
      );
      const { runObservedWrapper } = await import('./observed/runner.mjs');
      const { collectRepositoryContext } =
        await import('../runtime/observability/repository-context.mjs');
      const { readCheckpointState } =
        await import('../composition/checkpoint/verify-checkpoint.state.helpers.mjs');
      const before = collectRepositoryContext();
      let formatted = before;
      const output = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
      try {
        const result = await runObservedWrapper({
          wrapperId: 'qa:checkpoint',
          label: 'QA checkpoint',
          argv: [],
          environment: { SNIPTALE_QA_OBSERVABILITY_ROOT: root },
          execute: ({ session }) =>
            checkProduct((request) =>
              runCheckpoint({
                ...request,
                contextCollector: undefined,
                producerRunId: session.runId,
                refreshRepositoryContext: () => session.refreshRepositoryContext(),
                formatStepCollector: () => {
                  writeFile(root, input, 'export const value = 1;\n');
                  formatted = collectRepositoryContext();
                  return okStep('Format');
                },
                focusedStepCollector: async (context) => {
                  const steps = await request.focusedStepCollector(context);
                  if (change === 'HEAD moves') {
                    runGit(root, 'commit', '--allow-empty', '-m', 'new fixture head');
                  } else {
                    writeFile(root, 'src/new.ts', 'export const late = true;\n');
                  }
                  return steps;
                },
              })
            ),
        });
        expect(result.exitCode).toBe(1);
        expect(formatted.diffFingerprint).not.toBe(before.diffFingerprint);
        const final = collectRepositoryContext();
        if (change === 'HEAD moves') {
          expect(final.head).not.toBe(formatted.head);
          expect(final.diffFingerprint).toBe(formatted.diffFingerprint);
        } else {
          expect(final.diffFingerprint).not.toBe(formatted.diffFingerprint);
        }
        expect(result.record.repository).toMatchObject({
          head: formatted.head,
          diffFingerprint: formatted.diffFingerprint,
          targetFiles: [input],
        });
        expect(result.record.steps.at(-1)).toMatchObject({ outcome: 'blocked' });
        expect(readCheckpointState()).toMatchObject({
          producerRunId: result.record.runId,
          success: false,
          allTargetFiles: [input],
        });
      } finally {
        output.mockRestore();
      }
    });
  }
);

it('blocks proof without exposing errors when the final file read fails', async () => {
  const root = createCheckpointTempRoot('qa-checkpoint-final-read-');
  await withCwd(root, async () => {
    const { runCheckpoint } = await importFresh<typeof import('./checkpoint.mjs')>(
      './checkpoint.mjs',
      import.meta.url
    );
    let verified = false;
    const stateWriter = vi.fn();
    const result = await checkProduct((request) =>
      runCheckpoint({
        ...request,
        contextCollector: () => {
          if (verified) throw new Error('private-fixture');
          return context('unchanged');
        },
        focusedStepCollector: async (current) => {
          verified = true;
          return request.focusedStepCollector(current);
        },
        stateWriter,
      })
    );
    expect(result.readyForBuild).toBe(false);
    expect(result.steps.at(-1)).toMatchObject({
      label: 'Wrapper lifecycle',
      status: 'blocked',
      detail: expect.stringContaining('Unable to verify'),
    });
    expect(stateWriter).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ success: false })
    );
    expect(JSON.stringify([result, stateWriter.mock.calls])).not.toContain('private-fixture');
  });
});

it('preserves independent findings when the product diff changes during checkpoint', async () => {
  const root = createCheckpointTempRoot('qa-checkpoint-changed-input-');
  await withCwd(root, async () => {
    const { runCheckpoint } = await importFresh<typeof import('./checkpoint.mjs')>(
      './checkpoint.mjs',
      import.meta.url
    );
    const input = 'src/example.ts';
    writeFile(root, input, 'export const version = 1;\n');
    let targetFiles = [input];
    const stateWriter = vi.fn();
    const formatStepCollector = vi.fn(() => okStep('Format'));
    const focusedStepCollector = vi.fn(async () => {
      targetFiles = [input, 'src/new.ts'];
      writeFile(root, targetFiles[1], 'export const added = true;\n');
      return [{ label: 'Oxlint', status: 'failed' as const, summary: 'first failure' }];
    });
    const result = await runCheckpoint({
      producerRunId: 'checkpoint-changing-inputs',
      contextCollector: () => ({ targetFiles, existingTargetFiles: targetFiles }),
      formatStepCollector,
      advisoryStepCollector: () => okStep('Advisory report'),
      focusedStepCollector,
      stateWriter,
    });
    expect(formatStepCollector).toHaveBeenCalledOnce();
    expect(focusedStepCollector).toHaveBeenCalledOnce();
    expect(result.readyForBuild).toBe(false);
    expect(result.steps.slice(-2)).toMatchObject([
      { label: 'Oxlint', status: 'failed', summary: 'first failure' },
      { label: 'Wrapper lifecycle', status: 'blocked' },
    ]);
    expect(stateWriter).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ success: false, allTargetFiles: [input] })
    );
  });
});

it('denies a clean checkpoint when a selected source disappears during verification', async () => {
  const root = createCheckpointTempRoot('qa-checkpoint-missing-input-');
  await withCwd(root, async () => {
    const { runCheckpoint } = await importFresh<typeof import('./checkpoint.mjs')>(
      './checkpoint.mjs',
      import.meta.url
    );
    const input = 'src/example.ts';
    writeFile(root, input, 'export const version = 1;\n');
    const result = await checkProduct((request) =>
      runCheckpoint({
        ...request,
        focusedStepCollector: async (context) => {
          const steps = await request.focusedStepCollector(context);
          fs.unlinkSync(input);
          return steps;
        },
      })
    );
    expect(result.readyForBuild).toBe(false);
    expect(result.steps.at(-1)).toMatchObject({ label: 'Wrapper lifecycle', status: 'blocked' });
    const { readCheckpointState } =
      await import('../composition/checkpoint/verify-checkpoint.state.helpers.mjs');
    expect(readCheckpointState()).toMatchObject({
      success: false,
      producerRunId: 'prior-checkpoint',
    });
  });
});

it('keeps an unavailable advisory report non-blocking', async () => {
  const root = createCheckpointTempRoot('qa-checkpoint-advisory-blocked-');
  await withCwd(root, async () => {
    const { runCheckpoint } = await importFresh<typeof import('./checkpoint.mjs')>(
      './checkpoint.mjs',
      import.meta.url
    );
    const result = await checkProduct(runCheckpoint, 'Advisory report');
    expect(result.readyForBuild).toBe(true);
    expect(result.steps).toContainEqual(
      expect.objectContaining({ label: 'Advisory report', status: 'skipped' })
    );
    const { assertFreshCheckpointState } =
      await import('../composition/checkpoint/verify-checkpoint.state.helpers.mjs');
    assertFreshCheckpointState(result.context, 'qa:closeout');
  });
});

it.each(['Unit tests', 'Format'])(
  'prevents closeout from reusing a checkpoint with blocked %s',
  async (blockedLabel) => {
    const root = createCheckpointTempRoot('qa-checkpoint-blocked-');
    await withCwd(root, async () => {
      const { runCheckpoint } = await importFresh<typeof import('./checkpoint.mjs')>(
        './checkpoint.mjs',
        import.meta.url
      );
      const { runCloseout } = await import('./closeout.mjs');
      const { assertFreshCheckpointState, readCheckpointState } =
        await import('../composition/checkpoint/verify-checkpoint.state.helpers.mjs');
      const first = await checkProduct(runCheckpoint);
      expect(first.readyForBuild).toBe(true);
      assertFreshCheckpointState(first.context, 'qa:closeout');

      const result = await checkProduct(runCheckpoint, blockedLabel);
      expect(result.steps.some((step) => step.status === 'failed')).toBe(false);
      expect(result.readyForBuild).toBe(false);
      expect(result.steps).toContainEqual(
        expect.objectContaining({ label: blockedLabel, status: 'blocked' })
      );
      expect(readCheckpointState()).toMatchObject({
        success: false,
        producerRunId: 'blocked-checkpoint',
      });
      expect(() => assertFreshCheckpointState(result.context, 'qa:closeout')).toThrow(/blocked/u);

      const { assertQaResultContract } = await import('../composition/catalog/contract.mjs');
      expect(() =>
        assertQaResultContract({
          wrapperId: 'qa:checkpoint',
          result: { ...result, steps: result.steps.filter((step) => step.label !== 'Oxlint') },
        })
      ).toThrow(/missing=.*Oxlint/u);

      const buildStepCollector = vi.fn(() => okStep('Full build'));
      const checkpointRunner = vi.fn(async () => result);
      const closeout = await runCloseout({
        argv: ['-m', 'Blocked proof fixture'],
        contextCollector: () => context('same-diff'),
        checkpointRunner,
        buildStepCollector,
      });
      expect(checkpointRunner).toHaveBeenCalledOnce();
      expect(buildStepCollector).not.toHaveBeenCalled();
      expect(closeout.executionMode).toBe('executed-product-checkpoint-only');
    });
  }
);

it('does not publish checkpoint state when the canonical population rejects the result', async () => {
  const module = await import('./checkpoint.mjs');
  const writtenStates: unknown[] = [];

  await expect(
    module.runCheckpoint({
      producerRunId: 'checkpoint-rejected-run',
      contextCollector: () => ({ targetFiles: [], existingTargetFiles: [] }),
      formatStepCollector: () => ({ ...okStep('Format'), status: 'skipped' as const }),
      executionContractAsserter: () => {
        throw new Error('injected contract rejection');
      },
      stateWriter: (state) => writtenStates.push(state),
    })
  ).rejects.toThrow(/injected contract rejection/u);
  expect(writtenStates).toEqual([]);
});

it('reuses the worker structural report even when its gate fails', async () => {
  const root = createCheckpointTempRoot('qa-checkpoint-structural-reuse-');
  const structuralReport = {
    violations: [{ file: 'src/a.ts', message: 'blocking' }],
    advisories: [],
  };
  const advisory = vi.fn((_context: unknown, _options: unknown) => okStep('Advisory report'));
  await withCwd(root, async () => {
    const module = await importFresh<typeof import('./checkpoint.mjs')>(
      './checkpoint.mjs',
      import.meta.url
    );
    const result = await module.runCheckpoint({
      producerRunId: 'checkpoint-test-structural-reuse',
      executionContractAsserter: ignoreExecutionContract,
      contextCollector: () => context('structural-reuse'),
      formatStepCollector: () => okStep('Format'),
      advisoryStepCollector: advisory,
      focusedStepCollector: async () => [
        {
          label: 'Structural risk',
          status: 'failed',
          violations: structuralReport.violations,
          structuralReport,
        },
      ],
    });
    expect(advisory.mock.calls[0]?.[1]).toMatchObject({ structuralReport });
    expect(result.readyForBuild).toBe(false);
    expect(result.steps.find((step) => step.label === 'Structural risk')?.status).toBe('failed');
  });
});
