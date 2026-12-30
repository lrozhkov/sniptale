import { expect, it, vi } from 'vitest';

import {
  collectScheduledHarnessStepResults,
  createHarnessLaneTasks,
  runHarnessLaneWorker,
} from './scheduler.mjs';
import { runBoundedTasks } from '../../../runtime/scheduling/task-scheduler.mjs';

function step(label: string) {
  return { label, status: 'ok' as const, detail: '', durationMs: 1 };
}

const profile = {
  cpuTokens: 8,
  logicalCpuCount: 12,
  memoryMiB: 12 * 1024,
  physicalCoreCount: 6,
  totalMemoryMiB: 16 * 1024,
  vitestMaxWorkers: 4,
};

const context = {
  baseline: { allowances: [] },
  codeFiles: [],
  existingTargetFiles: [],
  harnessTargetFiles: [],
  jsLikeFiles: [],
  qualityCodeFiles: [],
  qualityJsLikeFiles: [],
};

function laneValue(lane: string) {
  if (lane === 'static') return { steps: [step('QA composition integrity')] };
  if (lane === 'typecheck') return { typecheckStep: step('Typecheck') };
  if (lane === 'oxlint') return { oxlintStep: step('Oxlint') };
  return { unitTestStep: step('Unit tests') };
}

it('uses the bounded profile and assembles canonical results independent of completion order', async () => {
  const workerRunner = vi.fn(async ({ lane }: { lane: string }) => laneValue(lane));
  const scheduler = vi.fn(runBoundedTasks);

  const steps = await collectScheduledHarnessStepResults(context, {
    profile,
    scheduler,
    workerRunner,
  });

  expect(steps.map(({ label }) => label)).toEqual([
    'QA composition integrity',
    'Typecheck',
    'Oxlint',
    'Unit tests',
  ]);
  expect(steps[0]?.detail).toContain('profile=8cpu/12288MiB');
  expect(workerRunner).toHaveBeenCalledWith(
    expect.objectContaining({ lane: 'tests', vitestMaxWorkers: 4 })
  );
  const tasks = scheduler.mock.calls[0]?.[0];
  expect(tasks?.map(({ id, cpuTokens, memoryMiB }) => ({ id, cpuTokens, memoryMiB }))).toEqual([
    { id: 'static', cpuTokens: 2, memoryMiB: 2048 },
    { id: 'typecheck', cpuTokens: 4, memoryMiB: 5120 },
    { id: 'oxlint', cpuTokens: 2, memoryMiB: 5120 },
    { id: 'tests', cpuTokens: 4, memoryMiB: 4096 },
  ]);
  expect(tasks?.find(({ id }) => id === 'oxlint')).toMatchObject({
    dependencies: ['typecheck'],
  });
});

it('limits full checkers at 7168 MiB without freeing a new slot for another lane', async () => {
  const workerRunner = vi.fn(async ({ lane }: { lane: string }) => laneValue(lane));
  const scheduler = vi.fn(runBoundedTasks);
  await collectScheduledHarnessStepResults(
    { ...context, harnessTargetFiles: ['package-lock.json'] },
    {
      profile: { ...profile, cpuTokens: 3, memoryMiB: 7168, vitestMaxWorkers: 2 },
      scheduler,
      workerRunner,
    }
  );

  const tasks = scheduler.mock.calls[0]?.[0];
  expect(tasks?.find(({ id }) => id === 'typecheck')).toMatchObject({
    cpuTokens: 3,
    memoryMiB: 5120,
    exclusive: true,
    workers: 1,
    executionProfile: { checkerCount: 1 },
  });
  expect(workerRunner).toHaveBeenCalledWith(
    expect.objectContaining({ lane: 'typecheck', typecheckCheckerCount: 1, singleThreadedGo: true })
  );
  expect(tasks?.find(({ id }) => id === 'static')).toMatchObject({ cpuTokens: 2, memoryMiB: 2048 });
  expect(tasks?.find(({ id }) => id === 'tests')).toMatchObject({ cpuTokens: 2, workers: 2 });
});

it('isolates a constrained full typecheck but still overlaps eligible harness lanes', async () => {
  const local = { ...profile, memoryMiB: 7168, vitestMaxWorkers: 2 };
  async function overlaps(files: string[]) {
    const active = new Set<string>();
    const pairs = new Set<string>();
    const workerRunner = vi.fn(async ({ lane }: { lane: string }) => {
      for (const other of active) pairs.add([other, lane].sort().join('+'));
      active.add(lane);
      await Promise.resolve();
      active.delete(lane);
      return laneValue(lane);
    });
    await collectScheduledHarnessStepResults(
      { ...context, harnessTargetFiles: files },
      { profile: local, workerRunner }
    );
    expect(workerRunner).toHaveBeenCalledTimes(4);
    return pairs;
  }

  const full = await overlaps(['tsconfig.json']);
  expect([...full].some((pair) => pair.includes('typecheck'))).toBe(false);
  expect(full.has('static+tests')).toBe(true);
  expect((await overlaps(['tooling/qa/wrappers/checkpoint.test.ts'])).has('static+typecheck')).toBe(
    true
  );
});

it('adapts every lane to the smallest supported CPU profile', () => {
  expect(
    createHarnessLaneTasks({
      context,
      profile: { ...profile, cpuTokens: 1, vitestMaxWorkers: 1 },
    }).map(({ id, cpuTokens }) => ({ id, cpuTokens }))
  ).toEqual([
    { id: 'static', cpuTokens: 1 },
    { id: 'typecheck', cpuTokens: 1 },
    { id: 'oxlint', cpuTokens: 1 },
    { id: 'tests', cpuTokens: 1 },
  ]);
});

it('executes an empty test lane in a real child process', async () => {
  const value = await runHarnessLaneWorker({
    context,
    lane: 'tests',
    memoryMiB: 1024,
    typecheckCheckerCount: 4,
    vitestMaxWorkers: 2,
  });

  expect(value.unitTestStep).toMatchObject({ label: 'Unit tests', status: 'skipped' });
});
