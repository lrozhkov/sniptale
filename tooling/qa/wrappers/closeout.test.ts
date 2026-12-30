import fs from 'node:fs';

import { expect, it, vi } from 'vitest';

import { createTempRoot, importFresh, initGitRepo, withCwd } from '../test-support/test-helpers';
import { createObservabilityRun } from '../runtime/observability/run.mjs';
import { createCloseoutBuildHandoffEnv, parseCloseoutOptions } from './closeout.mjs';

import { PRODUCT_DIAGNOSTIC_LABELS } from '../composition/catalog/contract.mjs';

const ignoreExecutionContract = () => {};

function okStep(label: string) {
  return {
    label,
    status: 'ok' as const,
    detail: '',
    durationMs: 0,
  };
}

function checkpointResult(readyForBuild = true) {
  return {
    context: {
      targetFiles: ['src/example.ts'],
    },
    readyForBuild,
    skipped: false,
    steps: [okStep('Format'), okStep('Advisory report'), okStep('Oxlint')],
  };
}

function closeoutContext() {
  return {
    targetFiles: ['src/example.ts'],
    existingTargetFiles: ['src/example.ts'],
    fingerprint: 'current-diff',
  };
}

async function withObservabilityRoot<T>(root: string, run: () => Promise<T>) {
  const previousRoot = process.env.SNIPTALE_QA_OBSERVABILITY_ROOT;
  process.env.SNIPTALE_QA_OBSERVABILITY_ROOT = root;
  try {
    return await run();
  } finally {
    if (previousRoot === undefined) delete process.env.SNIPTALE_QA_OBSERVABILITY_ROOT;
    else process.env.SNIPTALE_QA_OBSERVABILITY_ROOT = previousRoot;
  }
}

it('maps qa:closeout -m to qa:build commit mode', () => {
  expect(() => parseCloseoutOptions([])).toThrow(/requires -m/u);
  expect(() => parseCloseoutOptions(['--commit'])).toThrow(/owns commit mode/u);
  expect(parseCloseoutOptions(['-m', 'Verified wrapper flow'])).toEqual({
    files: [],
    buildArgs: ['--commit', '-m', 'Verified wrapper flow'],
  });
}, 10_000);

it('rejects the retired contract-governance profile', () => {
  expect(() => parseCloseoutOptions(['--governance', '-m', 'Governance transition'])).toThrow(
    /retired governance profile/u
  );
});

it('passes both the closeout token and owner pid through the build handoff env', () => {
  expect(createCloseoutBuildHandoffEnv('token-value', 12345)).toEqual({
    SNIPTALE_QA_CLOSEOUT_BUILD_LOCK: 'token-value',
    SNIPTALE_QA_CLOSEOUT_BUILD_OWNER_PID: '12345',
  });
  expect(
    createCloseoutBuildHandoffEnv('token-value', 12345, {
      parentRunId: 'parent-run',
      rootRunId: 'root-run',
      runId: 'child-run',
    })
  ).toEqual({
    SNIPTALE_QA_CLOSEOUT_BUILD_LOCK: 'token-value',
    SNIPTALE_QA_CLOSEOUT_BUILD_OWNER_PID: '12345',
    SNIPTALE_QA_PARENT_RUN_ID: 'parent-run',
    SNIPTALE_QA_ROOT_RUN_ID: 'root-run',
    SNIPTALE_QA_RUN_ID: 'child-run',
    SNIPTALE_QA_SUPPRESS_SUMMARY: '1',
  });
});

it('registers the generated handoff token before any child output is captured', async () => {
  const module = await import('./closeout.mjs');
  const calls: string[] = [];
  const token = 'dynamic-closeout-token';
  const step = module.collectBuildStep(
    [],
    {
      parentRunId: 'parent-run',
      rootRunId: 'parent-run',
      registerSensitiveValues: (values: string[]) => calls.push(`register:${values.join(',')}`),
    },
    {
      tokenFactory: () => token,
      handoffAuthorizer: () => calls.push('authorize'),
      npmRunner: () => {
        calls.push('spawn');
        return { status: 1, stdout: token, stderr: '' };
      },
    }
  );

  expect(calls).toEqual([`register:${token}`, 'authorize', 'spawn']);
  expect(step.status).toBe('failed');
});

it('resolves a preassigned closeout child to its structured run and log evidence', async () => {
  const root = createTempRoot('qa-closeout-evidence-');
  initGitRepo(root);
  await withObservabilityRoot(root, () =>
    withCwd(root, async () => {
      const module = await importFresh<typeof import('./closeout.mjs')>(
        './closeout.mjs',
        import.meta.url
      );
      const child = createObservabilityRun({
        wrapperId: 'qa:build',
        rootDir: root,
        runId: 'child-build-run',
        parentRunId: 'parent-closeout-run',
        rootRunId: 'root-closeout-run',
      });
      const childRecord = child.finalize();

      const expectation = {
        parentRunId: 'parent-closeout-run',
        rootRunId: 'root-closeout-run',
        processExitCode: 0,
      };
      expect(module.collectChildRunEvidence(child.runId, expectation)).toEqual([
        {
          kind: 'child-run',
          runId: child.runId,
          recordPath: expect.stringMatching(/\.tmp\/qa-observability\/runs\/.+\.json$/u),
          logPath: expect.stringMatching(/\.tmp\/qa-logs\/.+\.log$/u),
        },
      ]);
      expect(() => module.collectChildRunEvidence('missing-child-run', expectation)).toThrow(
        /evidence is unavailable/u
      );
      expect(() =>
        module.collectChildRunEvidence(child.runId, { ...expectation, rootRunId: 'forged-root' })
      ).toThrow(/lineage or result does not match/u);
      fs.appendFileSync(`${root}/${childRecord.log.path}`, 'tampered');
      expect(() => module.collectChildRunEvidence(child.runId, expectation)).toThrow(
        /log integrity does not match/u
      );
    })
  );
});

it('runs checkpoint before build while the closeout lock stays held for build handoff', async () => {
  const root = createTempRoot('qa-closeout-flow-');
  const calls: string[] = [];

  await withCwd(root, async () => {
    const module = await importFresh<typeof import('./closeout.mjs')>(
      './closeout.mjs',
      import.meta.url
    );
    const result = await module.runCloseout({
      argv: ['-m', 'Closeout commit'],
      executionContractAsserter: ignoreExecutionContract,
      checkpointStateAsserter: () => {
        throw new Error('stale checkpoint state');
      },
      contextCollector: closeoutContext,
      checkpointRunner: async () => {
        calls.push('checkpoint');
        return checkpointResult();
      },
      onBeforeBuild: () => calls.push('handoff'),
      buildStepCollector: (buildArgs: string[]) => {
        calls.push(`build:${buildArgs.join(' ')}`);
        return okStep('Full build');
      },
    });

    expect(result.steps.map((step) => step.label)).toEqual([
      'Format',
      'Advisory report',
      'Oxlint',
      'Full build',
    ]);
  });

  expect(calls).toEqual(['checkpoint', 'handoff', 'build:--commit -m Closeout commit']);
});

it('skips checkpoint before build when the current diff has fresh green checkpoint state', async () => {
  const module = await import('./closeout.mjs');
  const calls: string[] = [];

  const result = await module.runCloseout({
    argv: ['-m', 'Closeout commit'],
    executionContractAsserter: ignoreExecutionContract,
    checkpointStateAsserter: () => calls.push('checkpoint-state'),
    contextCollector: () => ({
      targetFiles: ['src/example.ts'],
      existingTargetFiles: ['src/example.ts'],
      fingerprint: 'current-diff',
    }),
    checkpointRunner: async () => {
      calls.push('checkpoint');
      return checkpointResult();
    },
    onBeforeBuild: () => calls.push('handoff'),
    buildStepCollector: (buildArgs: string[]) => {
      calls.push(`build:${buildArgs.join(' ')}`);
      return okStep('Full build');
    },
  });

  expect(result.steps.map((step) => [step.label, step.status])).toEqual([
    ['QA checkpoint', 'skipped'],
    ['Full build', 'ok'],
  ]);
  expect(result.steps[0]?.skipReasonId).toBe('fresh-proof-reused');
  expect(calls).toEqual(['checkpoint-state', 'handoff', 'build:--commit -m Closeout commit']);
});

it('runs a fresh commit build even when a legacy local build state would match', async () => {
  const module = await import('./closeout.mjs');
  const calls: string[] = [];

  const result = await module.runCloseout({
    argv: ['-m', 'Closeout commit'],
    executionContractAsserter: ignoreExecutionContract,
    checkpointStateAsserter: () => calls.push('checkpoint-state'),
    buildStateAsserter: () => calls.push('build-state'),
    contextCollector: closeoutContext,
    checkpointRunner: async () => {
      throw new Error('fresh checkpoint state must be reused');
    },
    onBeforeBuild: () => calls.push('handoff'),
    buildStepCollector: (buildArgs: string[]) => {
      calls.push(`build:${buildArgs.join(' ')}`);
      return okStep('Full build');
    },
  });

  expect(result.buildArgs).toEqual(['--commit', '-m', 'Closeout commit']);
  expect(calls).toEqual(['checkpoint-state', 'handoff', 'build:--commit -m Closeout commit']);
});

it('passes the current run to an embedded checkpoint and refuses to build after input drift', async () => {
  const { runCloseout } = await import('./closeout.mjs');
  const refreshRepositoryContext = vi.fn();
  const buildStepCollector = vi.fn();
  const result = await runCloseout({
    argv: ['-m', 'Changing input'],
    producerRunId: 'closeout-current-attempt',
    contextCollector: closeoutContext,
    checkpointStateAsserter: () => {
      throw new Error('no prior checkpoint');
    },
    refreshRepositoryContext,
    checkpointRunner: async (request) => {
      expect(request.producerRunId).toBe('closeout-current-attempt');
      expect(request.refreshRepositoryContext).toBe(refreshRepositoryContext);
      return {
        ...checkpointResult(false),
        executionMode: 'harness-only',
        steps: [
          okStep('Format'),
          okStep('Harness QA'),
          { label: 'Wrapper lifecycle', status: 'blocked' as const, detail: 'QA inputs changed' },
        ],
      };
    },
    buildStepCollector,
  });
  expect(result.executionMode).toBe('executed-harness-only-checkpoint-only');
  expect(buildStepCollector).not.toHaveBeenCalled();
});

it('keeps embedded product diagnostics separate from approval and build', async () => {
  const { runCloseout } = await import('./closeout.mjs');
  const buildStepCollector = vi.fn();
  const result = await runCloseout({
    argv: ['-m', 'No proof'],
    contextCollector: closeoutContext,
    checkpointStateAsserter: () => {
      throw new Error('no prior checkpoint');
    },
    checkpointRunner: async () => ({
      ...checkpointResult(false),
      executionMode: 'product-diagnostics',
      steps: [
        okStep('Format'),
        { label: 'Harness QA', status: 'failed' as const },
        ...PRODUCT_DIAGNOSTIC_LABELS.map(okStep),
      ],
    }),
    buildStepCollector,
  });
  expect(result.executionMode).toBe('executed-product-diagnostics-checkpoint-only');
  expect(result.readyForBuild).toBe(false);
  expect(buildStepCollector).not.toHaveBeenCalled();
});

it('does not run build when checkpoint fails', async () => {
  const module = await import('./closeout.mjs');
  const calls: string[] = [];
  const result = await module.runCloseout({
    argv: ['-m', 'Blocked closeout'],
    executionContractAsserter: ignoreExecutionContract,
    checkpointStateAsserter: () => {
      throw new Error('stale checkpoint state');
    },
    contextCollector: closeoutContext,
    checkpointRunner: async () => {
      calls.push('checkpoint');
      return checkpointResult(false);
    },
    buildStepCollector: () => {
      calls.push('build');
      return okStep('Full build');
    },
  });

  expect(result.readyForBuild).toBe(false);
  expect(result.steps.map((step) => step.label)).toEqual(['Format', 'Advisory report', 'Oxlint']);
  expect(calls).toEqual(['checkpoint']);
});
