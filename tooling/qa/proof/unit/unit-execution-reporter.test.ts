import fs from 'node:fs';
import path from 'node:path';

import { expect, it, vi } from 'vitest';

import { createTempRoot } from '../../test-support/test-helpers';
import UnitExecutionReporter from './unit-execution-reporter.mjs';

const file = 'sample.test.ts';
const moduleId = path.resolve(file);

function testCase(id: string, mode = 'run', state = 'passed') {
  return { id, options: { mode }, result: () => ({ state }), module: { moduleId } };
}

function fixture(specs = [{ moduleId }]) {
  const reporter = new UnitExecutionReporter();
  const destination = path.join(createTempRoot('execution-events-'), 'execution.json');
  vi.stubEnv('SNIPTALE_UNIT_EXECUTION_REPORT', destination);
  try {
    reporter.onInit({ config: {} });
    expect(process.env.SNIPTALE_UNIT_EXECUTION_REPORT).toBeUndefined();
  } finally {
    vi.unstubAllEnvs();
  }
  reporter.onTestRunStart(specs);
  const tests = [testCase('one'), testCase('two')];
  const unit = { moduleId, state: () => 'passed', children: { allTests: () => tests } };
  function finish(modules = [unit], reason = 'passed', errors: Error[] = []) {
    reporter.onTestRunEnd(modules, errors, reason);
    return JSON.parse(fs.readFileSync(destination, 'utf8'));
  }
  function execute() {
    reporter.onTestModuleCollected(unit);
    for (const test of tests) reporter.onTestCaseResult(test);
  }
  return { reporter, finish, execute, tests, unit };
}

it('records only the file and passing count after reconciling declared skips and todo', () => {
  const run = fixture();
  run.tests.push(testCase('later', 'todo', 'skipped'), testCase('unavailable', 'skip', 'skipped'));
  run.execute();
  expect(run.finish()).toEqual({ version: 1, issue: null, files: [{ file, passed: 2 }] });
});

it('refuses lost or repeated cases even if the remaining final cases passed', () => {
  const missing = fixture();
  missing.reporter.onTestModuleCollected(missing.unit);
  missing.reporter.onTestCaseResult(missing.tests[0]);
  missing.tests.pop();
  expect(missing.finish().files[0].passed).toBe(0);
  const duplicate = fixture();
  duplicate.execute();
  duplicate.reporter.onTestCaseResult(duplicate.tests[1]);
  expect(duplicate.finish().issue).toBe('case');
  const replaced = fixture();
  replaced.execute();
  replaced.tests[1] = testCase('other');
  expect(replaced.finish().files[0].passed).toBe(0);
});

it('checks the original runnable modes against the case event and final result', () => {
  const pending = fixture();
  pending.tests[1] = testCase('two', 'run', 'pending');
  pending.execute();
  expect(pending.finish().issue).toBe('case');
  const lateSkip = fixture();
  lateSkip.execute();
  lateSkip.tests[1] = testCase('two', 'skip', 'skipped');
  expect(lateSkip.finish().files[0].passed).toBe(0);
  const repeated = fixture();
  repeated.tests.push(testCase('one'));
  repeated.execute();
  expect(repeated.finish().issue).toBe('collection');
});

it('rejects repeated, unknown or incomplete modules before accepting any report', () => {
  const duplicate = fixture([{ moduleId }, { moduleId }]);
  duplicate.execute();
  expect(duplicate.finish().issue).toBe('duplicate');
  const unknown = fixture([]);
  unknown.execute();
  expect(unknown.finish().issue).toBe('collection');
  const missing = fixture([{ moduleId }, { moduleId: path.resolve('other.test.ts') }]);
  missing.execute();
  expect(missing.finish().issue).toBe('incomplete');
  const repeated = fixture();
  repeated.execute();
  repeated.reporter.onTestModuleCollected(repeated.unit);
  expect(repeated.finish().issue).toBe('collection');
});

it('denies filtered specifications and cancellation after passing case events', () => {
  for (const filter of [
    { testNamePattern: /one/u },
    { testLines: [10] },
    { testIds: ['one'] },
    { testTagsFilter: ['fast'] },
  ]) {
    const run = fixture([{ moduleId, ...filter }]);
    run.execute();
    expect(run.finish().issue).toBe('filtered');
  }
  const cancelled = fixture();
  cancelled.execute();
  expect(cancelled.finish([cancelled.unit], 'interrupted').issue).toBe('interrupted');
  const failed = fixture();
  failed.execute();
  expect(failed.finish([failed.unit], 'passed', [new Error('unhandled')]).issue).toBe(
    'interrupted'
  );
});

it('fails the process on a teardown timeout after the final result', () => {
  const run = fixture();
  run.execute();
  expect(run.finish().issue).toBeNull();
  const initial = process.exitCode;
  try {
    process.exitCode = 0;
    run.reporter.onProcessTimeout();
    expect(process.exitCode).toBe(1);
  } finally {
    process.exitCode = initial;
  }
});
