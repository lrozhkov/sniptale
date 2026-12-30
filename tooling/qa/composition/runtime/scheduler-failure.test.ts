import { expect, it, vi } from 'vitest';
import { createTempRoot, withCwd, writeFile } from '../../test-support/test-helpers';
import { runQaLaneWorker } from '../../runtime/workers/lane-worker-runner.mjs';
import { runBoundedTasks } from '../../runtime/scheduling/task-scheduler.mjs';
import { runReleaseHarness } from '../../wrappers/release-harness.mjs';
import { collectHarnessStepResults } from '../harness/execution/execution.mjs';
import { collectScheduledHarnessStepResults } from '../harness/execution/scheduler.mjs';
import { collectScheduledFocusedStepResults } from '../checkpoint/focused/scheduler.mjs';
import { collectScheduledFullVerifySteps } from '../repository/full-verification/scheduler.mjs';
import { projectExecutionLabels } from '../catalog/catalog.mjs';

function failWorker(mode: string, signal?: AbortSignal) {
  return runQaLaneWorker({
    label: 'fixture',
    memoryMiB: 256,
    signal,
    resultParser: (value) => value,
    workerArguments: [mode],
    workerData: {},
    workerUrl: new URL('../../runtime/workers/lane-worker-process.fixture.mjs', import.meta.url),
  });
}

const profile = {
  cpuTokens: 3,
  logicalCpuCount: 6,
  memoryMiB: 7168,
  physicalCoreCount: 3,
  totalMemoryMiB: 9216,
  vitestMaxWorkers: 2,
};

function step(label: string, failed = false) {
  return { label, status: failed ? 'failed' : 'ok', summary: failed ? 'independent failure' : '' };
}

it('keeps independent checks and refuses harness proof after an admitted process exits', async () => {
  const targetFiles = ['tooling/qa/wrappers/checkpoint.test.ts'];
  const stateWriter = vi.fn();
  const workerRunner = vi.fn(async ({ lane, signal }) => {
    if (lane === 'static')
      return { steps: [step('QA composition integrity'), step('Dependency admission')] };
    if (lane === 'typecheck') return failWorker('crash', signal);
    if (lane === 'oxlint') return { oxlintStep: step('Oxlint', true) };
    return { unitTestStep: step('Unit tests', true) };
  });
  const root = createTempRoot('qa-isolated-harness-');
  writeFile(root, targetFiles[0], 'export {};\n');
  const attempt = withCwd(root, () =>
    runReleaseHarness({
      producerRunId: 'local-worker-failure',
      baselineLoader: () => ({ allowances: [] }),
      contextCollector: () => ({ targetFiles, existingTargetFiles: targetFiles }),
      harnessStepCollector: (request) =>
        collectHarnessStepResults({
          ...request,
          collectors: { collectFormatterStep: () => step('Format') },
          scheduledStepCollector: (context) =>
            collectScheduledHarnessStepResults(context, { profile, workerRunner }),
        }),
      stateWriter,
    })
  );
  if (process.platform === 'win32') {
    await expect(attempt).rejects.toThrow('exited without a result');
    expect(stateWriter).not.toHaveBeenCalled();
    return;
  }
  const result = await attempt;
  expect(result.steps.map(({ label }) => label)).toEqual(projectExecutionLabels('harness'));
  expect(
    result.steps.filter(({ status }) => status === 'failed').map(({ label }) => label)
  ).toEqual(['Typecheck', 'Oxlint', 'Unit tests']);
  expect(result.steps[3].summary).toContain('exited without a result');
  expect(workerRunner.mock.calls.map(([input]) => input.lane).sort()).toEqual([
    'oxlint',
    'static',
    'tests',
    'typecheck',
  ]);
  expect(stateWriter).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ success: false }));
});

it('retains the focused findings after a local timeout and a lost test result', async () => {
  const events: { activityId: string; state: string }[] = [];
  const workerRunner = vi.fn(async ({ lane, signal }) => {
    if (lane === 'light')
      return {
        qualitySteps: [step('Changed-line readability', true)],
        triggeredStaticSteps: [step('App-core owners'), step('Target-only paths')],
        policySteps: [],
      };
    if (lane === 'lint') return failWorker('timeout', signal);
    if (lane === 'tests') return failWorker('assertion', signal);
    if (lane === 'typecheck') return { typecheckStep: step('Typecheck', true) };
    if (lane === 'graph')
      return {
        dependencySteps: [step('Dependency boundaries'), step('Cycles', true)],
        deadExportsStep: step('Dead exports'),
      };
    return { ownerStep: step(lane === 'appOwners' ? 'App-core owners' : 'Target-only paths') };
  });
  const result = await collectScheduledFocusedStepResults(
    {},
    {
      profile,
      workerRunner,
      scheduler: (tasks, options) =>
        runBoundedTasks(tasks, {
          ...options,
          schedulerId: 'local',
          onTransition: (event) => events.push(event),
        }),
    }
  );
  expect(workerRunner).toHaveBeenCalledTimes(7);
  expect(result.filter(({ status }) => status === 'failed').map(({ label }) => label)).toEqual([
    'Changed-line readability',
    'Oxlint',
    'Cycles',
    'Typecheck',
    'Unit tests',
  ]);
  expect(result.filter(({ status }) => status === 'blocked').map(({ label }) => label)).toEqual([
    'Logging policy',
    'HTML sanitizer ownership',
    'Test coverage',
  ]);
  expect(result.find(({ label }) => label === 'Oxlint')?.summary).toContain('timed out');
  expect(JSON.stringify(result)).not.toContain('untrusted worker output');
  expect(
    events
      .filter(({ state }) => state === 'failed')
      .map(({ activityId }) => activityId)
      .sort()
  ).toEqual(['local.lane.lint', 'local.lane.tests']);
  expect(events.at(-1)).toMatchObject({ activityId: 'local.completion', state: 'completed' });
});

it('preserves actual owner findings and every focused obligation when the light worker dies', async () => {
  const local = await failWorker('timeout').catch((error) => error);
  const workerRunner = vi.fn(async ({ lane }) => {
    if (lane === 'targetPaths') return { ownerStep: step('Target-only paths', true) };
    throw local;
  });
  const result = await collectScheduledFocusedStepResults({}, { profile, workerRunner });
  const expected = ['focused-direct', 'focused-guardrail', 'focused-triggered']
    .flatMap(projectExecutionLabels)
    .filter((label) => label !== 'Format');
  expect(result.map(({ label }) => label).sort()).toEqual(expected.sort());
  expect(result.find(({ label }) => label === 'Target-only paths')).toMatchObject({
    status: 'failed',
    summary: 'independent failure',
  });
  expect(result.filter(({ status }) => status === 'failed')).toHaveLength(7);
  expect(result.every(({ status }) => status === 'failed' || status === 'blocked')).toBe(true);
});

it('preserves release ordering and exclusions without inventing tests on delegated runs', async () => {
  const local = await failWorker('assertion').catch((error) => error);
  const excludedControlLabels = ['Changed-line readability', 'Structural risk', 'Secret storage'];
  for (const includeTests of [true, false]) {
    const workerRunner = vi.fn(async ({ lane }) => {
      if (lane === 'targetPaths') return { ownerStep: step('Target-only paths') };
      throw local;
    });
    const steps = await collectScheduledFullVerifySteps(
      { releaseMode: true, excludedControlLabels },
      { profile, workerRunner, includeTests }
    );
    const excluded = new Set([
      ...excludedControlLabels,
      'Build',
      'Release archive',
      'Harness unit tests',
      ...(includeTests ? [] : ['Unit tests', 'Test coverage']),
    ]);
    const expected = ['release-direct', 'release-guardrail']
      .flatMap(projectExecutionLabels)
      .filter((label) => !excluded.has(label));
    expect(steps.map(({ label }) => label).sort()).toEqual(expected.sort());
    expect(steps.find(({ label }) => label === 'Target-only paths')?.status).toBe('ok');
    expect(steps.filter(({ status }) => status === 'failed')).toHaveLength(includeTests ? 6 : 5);
    const started = workerRunner.mock.calls.map(([input]) => input.lane);
    expect(started).toHaveLength(includeTests ? 7 : 6);
    if (includeTests) expect(started.at(-1)).toBe('tests');
    else expect(started).not.toContain('tests');
  }
});

it.each([
  ['resource', 'untrusted worker output'],
  ['invalid', 'input validation failed'],
  ['crash-bootstrap', 'exited without a result'],
  ['malformed', 'invalid field population'],
  ['unknown', 'ordinary unknown error'],
  ['lost-ipc', 'exited without a result'],
  ['signal', 'exited without a result'],
])('aborts pending work on %s without converting it into a local result', async (mode, reason) => {
  const workerRunner = vi.fn(({ signal }) => failWorker(mode, signal));
  await expect(
    collectScheduledHarnessStepResults(
      {},
      {
        profile: { ...profile, cpuTokens: 1, vitestMaxWorkers: 1 },
        workerRunner,
      }
    )
  ).rejects.toThrow(reason);
  expect(workerRunner).toHaveBeenCalledOnce();
});

it('retains the harness population on simultaneous independent process failures', async () => {
  const error = await failWorker('timeout').catch((failure) => failure);
  const runner = vi.fn().mockRejectedValue(error);
  const steps = await collectScheduledHarnessStepResults({}, { profile, workerRunner: runner });
  const separate = new Set(['Format', ...projectExecutionLabels('e2e')]);
  expect(steps.map(({ label }) => label)).toEqual(
    projectExecutionLabels('harness').filter((label) => !separate.has(label))
  );
  expect(steps.filter(({ status }) => status === 'failed')).toHaveLength(4);
  expect(steps.find(({ label }) => label === 'Dependency admission')?.status).toBe('blocked');
  expect(runner).toHaveBeenCalledTimes(4);
});
