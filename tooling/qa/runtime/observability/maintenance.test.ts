import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

import { createTempRoot, initGitRepo, runGit, writeFile } from '../../test-support/test-helpers';
import { enforceRetention, recoverStaleRuns } from './maintenance.mjs';
import { createObservabilityRun } from './run.mjs';
import { collectRunStatistics } from './statistics.mjs';

function createRepository(prefix: string) {
  const root = createTempRoot(prefix);
  initGitRepo(root);
  writeFile(root, 'tracked.txt', 'stable\n');
  runGit(root, 'add', 'tracked.txt');
  runGit(root, 'commit', '-m', 'initial');
  return root;
}

it('recovers abandoned running records as interrupted', () => {
  const root = createRepository('qa-observability-recovery-');
  const startedAt = Date.parse('2026-07-14T01:00:00.000Z');
  const run = createObservabilityRun({
    wrapperId: 'qa.release-harness',
    rootDir: root,
    clock: () => startedAt,
    createId: () => '418f68b2-6e52-7cb0-bdb7-7f0a901c94de',
  });
  const recovered = recoverStaleRuns({
    rootDir: root,
    now: startedAt + 10_000,
    staleAfterMs: 1000,
    isOwnerAlive: () => false,
  });
  const record = JSON.parse(fs.readFileSync(run.runPath, 'utf8'));

  expect(recovered).toEqual([run.runId]);
  expect(record.status).toBe('interrupted');
  expect(record.exitCode).toBe(143);
  expect(record.summary.problemIds).toEqual(['wrapper.interrupted.stale-run']);
  expect(fs.readFileSync(run.logPath, 'utf8')).toContain('recovered as interrupted');
  const persisted = JSON.parse(fs.readFileSync(run.runPath, 'utf8'));
  expect(persisted.log.byteCount).toBe(Buffer.byteLength(fs.readFileSync(run.logPath)));
  expect(persisted.log.digest).toMatch(/^[a-f0-9]{64}$/u);
});

it('recovers unfinished activities and preserves completed work once', () => {
  const root = createRepository('qa-observability-timeline-recovery-');
  const startedAt = Date.parse('2026-07-14T01:00:00.000Z');
  let now = startedAt;
  const run = createObservabilityRun({
    wrapperId: 'qa:checkpoint',
    rootDir: root,
    clock: () => now,
    createId: () => 'e18f68b2-6e52-7cb0-bdb7-7f0a901c94de',
  });
  for (const activityId of ['done', 'active', 'waiting']) {
    run.recordActivityTransition({ activityId, kind: 'scheduler-lane', state: 'queued' });
  }
  now += 100;
  for (const activityId of ['done', 'active']) {
    run.recordActivityTransition({ activityId, kind: 'scheduler-lane', state: 'started' });
  }
  now += 200;
  run.recordActivityTransition({ activityId: 'done', kind: 'scheduler-lane', state: 'completed' });
  const completed = run.snapshot().timeline.activities[0];
  now += 1000;
  const options = { rootDir: root, now, staleAfterMs: 1000, isOwnerAlive: () => false };

  expect(recoverStaleRuns(options)).toEqual([run.runId]);
  const persisted = JSON.parse(fs.readFileSync(run.runPath, 'utf8'));
  expect(persisted.timeline.activities).toEqual([
    completed,
    expect.objectContaining({ state: 'interrupted', durationMs: 1200, queueDurationMs: 100 }),
    expect.objectContaining({ state: 'interrupted', durationMs: 0, queueDurationMs: 1300 }),
  ]);
  expect(
    persisted.timeline.events.slice(-2).map((event: { state: string }) => event.state)
  ).toEqual(['interrupted', 'interrupted']);
  expect(collectRunStatistics({ rootDir: root }).invalidRecordCount).toBe(0);
  const log = fs.readFileSync(run.logPath, 'utf8');
  expect(recoverStaleRuns(options)).toEqual([]);
  expect(fs.readFileSync(run.logPath, 'utf8')).toBe(log);
  expect(JSON.parse(fs.readFileSync(run.runPath, 'utf8'))).toEqual(persisted);
});

it('does not recover an old record while its owner process remains alive', () => {
  const root = createRepository('qa-observability-live-owner-');
  const startedAt = Date.parse('2026-07-14T01:00:00.000Z');
  const run = createObservabilityRun({
    wrapperId: 'qa.release-harness',
    rootDir: root,
    clock: () => startedAt,
    createId: () => 'a18f68b2-6e52-7cb0-bdb7-7f0a901c94de',
  });
  const recovered = recoverStaleRuns({
    rootDir: root,
    now: startedAt + 10_000,
    staleAfterMs: 1000,
    isOwnerAlive: () => true,
  });

  expect(recovered).toEqual([]);
  expect(JSON.parse(fs.readFileSync(run.runPath, 'utf8')).status).toBe('running');
});

it('aggregates wrapper, control and opaque task statistics', () => {
  const root = createRepository('qa-observability-stats-');
  const run = createObservabilityRun({
    wrapperId: 'qa.checkpoint',
    correlation: { taskId: 'task-17' },
    rootDir: root,
    createId: () => '518f68b2-6e52-7cb0-bdb7-7f0a901c94de',
  });
  run.addStep({
    stepId: 'typescript.typecheck',
    outcome: 'problems-found',
    controlIds: ['typescript.typecheck'],
    problemIds: ['typescript.typecheck.failed'],
  });
  run.addStep({
    stepId: 'coverage.diff',
    outcome: 'skipped',
    controlIds: ['coverage.diff'],
    skipReasonId: 'scope.no-product-files',
  });
  run.finalize();
  const stats = collectRunStatistics({ rootDir: root });

  expect(stats.overall).toMatchObject({
    total: 1,
    problemsFound: 1,
    problemCount: 1,
    passRate: 0,
    timing: { p50Ms: expect.any(Number), p95Ms: expect.any(Number) },
  });
  expect(stats.wrappers).toMatchObject([{ id: 'qa.checkpoint', problemsFound: 1 }]);
  expect(stats.modes).toMatchObject([{ id: 'qa.checkpoint/default', problemsFound: 1 }]);
  expect(stats.controls).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: 'typescript.typecheck', problemsFound: 1 }),
    ])
  );
  expect(stats.steps).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: 'coverage.diff', skipped: 1 }),
      expect.objectContaining({ id: 'typescript.typecheck', problemsFound: 1 }),
    ])
  );
  expect(stats.skipReasons).toEqual([{ id: 'scope.no-product-files', total: 1 }]);
  expect(stats.problems).toEqual([{ id: 'typescript.typecheck.failed', total: 1 }]);
  expect(stats.tasks).toMatchObject([{ id: 'task-17', problemsFound: 1 }]);
});

it('counts admitted inheritance as success without timing work that did not run', () => {
  const rootDir = createRepository('qa-observability-outcomes-');
  const run = createObservabilityRun({ wrapperId: 'ci:release', rootDir });
  const control = { stepId: 'qa.rule.build', controlIds: ['qa.rule.build'] };
  run.addStep({ ...control, outcome: 'passed', durationMs: 30 });
  run.addStep({
    ...control,
    outcome: 'inherited',
    inheritance: {
      sourceProofSemanticDigest: `sha256:${'1'.repeat(64)}`,
      sourceProofManifestDigest: `sha256:${'2'.repeat(64)}`,
      sourceControlId: control.stepId,
      sourceRunRecord: 'fast-proof/.tmp/qa-observability/runs/proof.json',
      evidenceFiles: ['fast-proof/.tmp/qa-observability/runs/proof.json'],
    },
  });
  run.addStep({ ...control, outcome: 'skipped', skipReasonId: 'no-applicable-targets' });
  run.addStep({ ...control, outcome: 'blocked', problemIds: ['build.blocked'] });
  run.addStep({
    ...control,
    outcome: 'problems-found',
    problemIds: ['build.failed'],
    durationMs: 40,
  });
  run.addStep({
    ...control,
    outcome: 'interrupted',
    problemIds: ['build.stopped'],
    durationMs: 50,
  });
  const record = run.finalize({ status: 'interrupted', exitCode: 130 });
  expect(record.summary).toMatchObject({ passed: 2, skipped: 1, problemsFound: 2, interrupted: 1 });

  const stats = collectRunStatistics({ rootDir });
  for (const section of [stats.controls, stats.steps]) {
    expect(section).toMatchObject([
      {
        id: control.stepId,
        total: 6,
        allPassed: 2,
        problemsFound: 2,
        interrupted: 1,
        skipped: 1,
        passRate: 0.4,
        outcomes: {
          passed: 1,
          inherited: 1,
          skipped: 1,
          blocked: 1,
          'problems-found': 1,
          interrupted: 1,
        },
        timing: { minimumMs: 30, p50Ms: 40, maximumMs: 50 },
      },
    ]);
  }
  expect(stats.skipReasons).toEqual([{ id: 'no-applicable-targets', total: 1 }]);

  const invalid = JSON.parse(fs.readFileSync(run.runPath, 'utf8'));
  invalid.steps[1].inheritance = null;
  fs.writeFileSync(run.runPath, JSON.stringify(invalid));
  expect(collectRunStatistics({ rootDir })).toMatchObject({
    invalidRecordCount: 1,
    overall: { total: 0, passRate: null },
    steps: [],
    controls: [],
  });
});

it('excludes skipped runs from aggregate pass rates', () => {
  const root = createRepository('qa-observability-skipped-stats-');
  const skipped = createObservabilityRun({
    wrapperId: 'qa.release-harness',
    rootDir: root,
    createId: () => 'a28f68b2-6e52-7cb0-bdb7-7f0a901c94de',
  });
  skipped.addStep({
    stepId: 'qa.rule.harness-vitest',
    outcome: 'skipped',
    skipReasonId: 'no-applicable-targets',
  });
  skipped.finalize({ status: 'skipped' });
  const passed = createObservabilityRun({
    wrapperId: 'qa.release-harness',
    rootDir: root,
    createId: () => 'b28f68b2-6e52-7cb0-bdb7-7f0a901c94de',
  });
  passed.addStep({ stepId: 'qa.rule.harness-vitest', outcome: 'passed' });
  passed.finalize();

  expect(collectRunStatistics({ rootDir: root }).overall).toMatchObject({
    total: 2,
    allPassed: 1,
    skipped: 1,
    passRate: 1,
  });
});

describe('completed-run retention', () => {
  it('removes old run/log pairs and bounds invalid/orphan quarantine', () => {
    const root = createRepository('qa-observability-retention-');
    const firstTime = Date.parse('2026-07-13T01:00:00.000Z');
    const first = createObservabilityRun({
      wrapperId: 'qa.audit',
      rootDir: root,
      clock: () => firstTime,
      createId: () => '618f68b2-6e52-7cb0-bdb7-7f0a901c94de',
    });
    first.finalize();
    const second = createObservabilityRun({
      wrapperId: 'qa.audit',
      rootDir: root,
      clock: () => firstTime + 1000,
      createId: () => '718f68b2-6e52-7cb0-bdb7-7f0a901c94de',
    });
    second.finalize();
    const invalidPath = `${second.runPath}.invalid.json`;
    fs.writeFileSync(invalidPath, '{invalid');
    const orphanLogPath = `${second.logPath}.orphan.log`;
    fs.writeFileSync(orphanLogPath, 'orphan');

    const removed = enforceRetention({
      rootDir: root,
      now: firstTime + 2000,
      maximumAgeMs: 10_000,
      maximumRuns: 1,
      maximumInvalidRecords: 0,
      maximumOrphanLogs: 0,
    });

    expect(removed).toEqual([first.runId]);
    expect(fs.existsSync(first.runPath)).toBe(false);
    expect(fs.existsSync(first.logPath)).toBe(false);
    expect(fs.existsSync(second.runPath)).toBe(true);
    expect(fs.existsSync(invalidPath)).toBe(false);
    expect(fs.existsSync(orphanLogPath)).toBe(false);
    expect(collectRunStatistics({ rootDir: root }).invalidRecordCount).toBe(0);
  });
});

describe('diagnostic quarantine retention', () => {
  it('keeps only the bounded recent invalid records and orphan logs', () => {
    const root = createRepository('qa-observability-quarantine-');
    const runsRoot = `${root}/.tmp/qa-observability/runs/2026-07-14`;
    const logsRoot = `${root}/.tmp/qa-logs/2026-07-14`;
    fs.mkdirSync(runsRoot, { recursive: true });
    fs.mkdirSync(logsRoot, { recursive: true });
    for (const name of ['old', 'new']) {
      fs.writeFileSync(`${runsRoot}/${name}.json`, '{invalid');
      fs.writeFileSync(`${logsRoot}/${name}.log`, name);
    }
    const now = Date.now();
    fs.utimesSync(`${runsRoot}/old.json`, new Date(now - 2000), new Date(now - 2000));
    fs.utimesSync(`${logsRoot}/old.log`, new Date(now - 2000), new Date(now - 2000));

    enforceRetention({
      rootDir: root,
      now,
      maximumAgeMs: 10_000,
      maximumInvalidRecords: 1,
      maximumOrphanLogs: 1,
    });

    expect(fs.existsSync(`${runsRoot}/old.json`)).toBe(false);
    expect(fs.existsSync(`${logsRoot}/old.log`)).toBe(false);
    expect(fs.existsSync(`${runsRoot}/new.json`)).toBe(true);
    expect(fs.existsSync(`${logsRoot}/new.log`)).toBe(true);
  });
});

describe('protected-run retention', () => {
  it('protects every running record and the latest completed record', () => {
    const root = createRepository('qa-observability-retention-protected-');
    const firstTime = Date.parse('2026-07-01T01:00:00.000Z');
    const old = createObservabilityRun({
      wrapperId: 'qa.audit',
      rootDir: root,
      clock: () => firstTime,
      createId: () => 'b18f68b2-6e52-7cb0-bdb7-7f0a901c94de',
    });
    old.finalize();
    const latest = createObservabilityRun({
      wrapperId: 'qa.audit',
      rootDir: root,
      clock: () => firstTime + 1000,
      createId: () => 'c18f68b2-6e52-7cb0-bdb7-7f0a901c94de',
    });
    latest.finalize();
    const running = createObservabilityRun({
      wrapperId: 'qa.audit',
      rootDir: root,
      clock: () => firstTime + 2000,
      createId: () => 'd18f68b2-6e52-7cb0-bdb7-7f0a901c94de',
    });

    expect(
      enforceRetention({
        rootDir: root,
        now: firstTime + 100_000,
        maximumAgeMs: 0,
        maximumRuns: 0,
      })
    ).toEqual([old.runId]);
    expect(fs.existsSync(latest.runPath)).toBe(true);
    expect(fs.existsSync(running.runPath)).toBe(true);
  });
});
