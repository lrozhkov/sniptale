import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { createTempRoot, writeFile } from '../../test-support/test-helpers';
import { isTimeoutOnlyFile, parseUnitAttemptReport } from './unit-timeout-reporter.mjs';

const execute = promisify(execFile);
const cli = path.resolve('node_modules/vitest/vitest.mjs');
const reporter = path.resolve('tooling/qa/proof/unit/unit-timeout-reporter.mjs');
const vitest = path.resolve('node_modules/vitest/dist/index.js');

function isExpectedFailedRun(error: unknown) {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 1 &&
    'signal' in error &&
    error.signal === null &&
    'killed' in error &&
    error.killed === false
  );
}

async function fixtureRun(root: string, source: string, name: string) {
  writeFile(root, 'sample.test.mjs', source);
  const destination = path.join(root, `${name}.json`);
  const config = writeFile(
    root,
    'vitest.config.mjs',
    `export default {test:{
root:${JSON.stringify(root)},include:['sample.test.mjs'],testTimeout:30,hookTimeout:30}};`
  );
  let status = 0;
  try {
    await execute(
      process.execPath,
      [
        cli,
        'run',
        `--config=${config}`,
        `--reporter=${reporter}`,
        '--pool=threads',
        '--maxWorkers=1',
        '--isolate',
        '--retry=0',
      ],
      {
        cwd: root,
        env: { ...process.env, SNIPTALE_UNIT_ATTEMPT_REPORT: destination },
        timeout: 15000,
      }
    );
  } catch (error) {
    if (!isExpectedFailedRun(error)) throw error;
    status = 1;
  }
  return {
    status,
    report: parseUnitAttemptReport(JSON.parse(fs.readFileSync(destination, 'utf8'))),
  };
}

it('uses the actual public reporter API for timeout, skipped/todo tests and a fresh passing worker', async () => {
  const root = createTempRoot('unit-timeout-native-');
  const marker = path.join(root, 'workers.txt');
  const source = `import {test} from ${JSON.stringify(vitest)};
import fs from 'node:fs';
const marker=${JSON.stringify(marker)};
const previous=fs.existsSync(marker);
fs.appendFileSync(marker,process.pid+'\\n');
test.skip('skipped',()=>{});
test.todo('todo');
test('bounded',async()=>{if(!previous)await new Promise(()=>{});});`;
  const first = await fixtureRun(root, source, 'first');
  expect(first.status).toBe(1);
  expect(isTimeoutOnlyFile(first.report.files[0])).toBe(true);
  const failed = first.report.files[0].tests.find((test) => test.state === 'failed');
  expect(failed?.errors[0]?.name).toBe('TestTimeoutError');
  expect(failed?.errors[0]?.stack).toMatch(/^TestTimeoutError: Test timed out in 30ms\.\n/u);
  expect(first.report.files[0].tests.filter((test) => test.state === 'skipped')).toHaveLength(2);
  const second = await fixtureRun(root, source, 'second');
  expect(second.status).toBe(0);
  expect(second.report.reason).toBe('passed');
  const workers = fs.readFileSync(marker, 'utf8').trim().split('\n');
  expect(workers).toHaveLength(2);
  expect(workers[0]).not.toBe(workers[1]);
  expect(second.report.files[0].tests.map((test) => test.id)).toEqual(
    first.report.files[0].tests.map((test) => test.id)
  );
}, 20000);

it('classifies real suite hook timeout overrides and rejects actual assertions and collection errors', async () => {
  const root = createTempRoot('unit-hook-native-');
  const hook = await fixtureRun(
    root,
    `import {test,beforeAll} from ${JSON.stringify(vitest)};
beforeAll(async()=>{await new Promise(()=>{});},20);test('blocked',()=>{});`,
    'hook'
  );
  expect(hook.status).toBe(1);
  expect(isTimeoutOnlyFile(hook.report.files[0])).toBe(true);
  const hookError = [...hook.report.files[0].errors, ...hook.report.files[0].suiteErrors][0];
  expect(hookError?.name).toBe('HookTimeoutError');
  expect(hookError?.stack).toMatch(/^HookTimeoutError: Hook timed out in 20ms\.\n/u);
  const assertion = await fixtureRun(
    root,
    `import {test,expect} from ${JSON.stringify(vitest)};
test('assertion',()=>expect(1).toBe(2));`,
    'assertion'
  );
  expect(isTimeoutOnlyFile(assertion.report.files[0])).toBe(false);
  await expect(
    fixtureRun(root, 'throw new Error("collection failure");', 'collection')
  ).rejects.toThrow();
}, 20000);

function timeoutMessage(kind: 'Test' | 'Hook', ms: number, waiting = '') {
  const target = kind === 'Hook' ? 'hook' : 'test';
  const option = kind === 'Hook' ? 'hookTimeout' : 'testTimeout';
  return (
    `${kind} timed out in ${ms}ms${waiting}.\n` +
    `If this is a long-running ${target}, pass a timeout value as the last argument ` +
    `or configure it globally with "${option}".`
  );
}

function timeoutError(name: string, message: string, stack?: string | null, assertion = false) {
  return {
    name,
    message,
    stack: stack === undefined ? `${name}: ${message}\n    at sample.test.ts:1:1` : stack,
    assertion,
  };
}

function failedCase(errors: ReturnType<typeof timeoutError>[], timeout = 30, id = 't1') {
  return { id, name: id, state: 'failed', errors, timeout, retries: 0 };
}

function makeFile({
  state = 'failed',
  errors = [] as ReturnType<typeof timeoutError>[],
  suiteErrors = [] as ReturnType<typeof timeoutError>[],
  tests = [
    {
      id: 't1',
      name: 'bounded',
      state: errors.length || suiteErrors.length ? 'skipped' : 'failed',
      errors: [] as ReturnType<typeof timeoutError>[],
      timeout: 30,
      retries: 0,
    },
  ],
} = {}) {
  return { file: 'sample.test.ts', state, errors, suiteErrors, tests };
}

it('classifies real per-test hook timeouts and rejects forged live errors', async () => {
  const root = createTempRoot('unit-timeout-forged-');
  const perTestHook = await fixtureRun(
    root,
    `import {test,beforeEach} from ${JSON.stringify(vitest)};
beforeEach(async()=>{await new Promise(()=>{});},20);test('blocked',()=>{});`,
    'before-each'
  );
  expect(perTestHook.status).toBe(1);
  expect(isTimeoutOnlyFile(perTestHook.report.files[0])).toBe(true);
  const hookError = perTestHook.report.files[0].tests[0]?.errors[0];
  expect(hookError?.name).toBe('HookTimeoutError');
  expect(hookError?.stack).toMatch(/^HookTimeoutError: Hook timed out in 20ms\.\n/u);

  const message = timeoutMessage('Test', 30);
  const forgedHeader = await fixtureRun(
    root,
    `import {test} from ${JSON.stringify(vitest)};
test('forged',()=>{
const e=new Error(${JSON.stringify(message)});
void e.stack;e.name='TestTimeoutError';throw e;
});`,
    'forged-header'
  );
  expect(forgedHeader.status).toBe(1);
  expect(isTimeoutOnlyFile(forgedHeader.report.files[0])).toBe(false);

  const forgedType = await fixtureRun(
    root,
    `import {test} from ${JSON.stringify(vitest)};
test('forged',()=>{throw new TypeError(${JSON.stringify(message)});});`,
    'forged-type'
  );
  expect(forgedType.status).toBe(1);
  expect(isTimeoutOnlyFile(forgedType.report.files[0])).toBe(false);
}, 20000);

it('enforces strict timeout class, message, duration, and stack contracts', () => {
  const testMsg = timeoutMessage('Test', 30);
  const waitingTestMsg = timeoutMessage('Test', 30, ' while waiting for locator.click');
  const hookMsg = timeoutMessage('Hook', 20);
  const waitingHookMsg = timeoutMessage('Hook', 20, ' while waiting for afterEach');
  const testFile = (errors: ReturnType<typeof timeoutError>[]) =>
    makeFile({ tests: [failedCase(errors)] });

  const accepted = [
    testFile([timeoutError('TestTimeoutError', testMsg)]),
    testFile([timeoutError('TestTimeoutError', waitingTestMsg)]),
    testFile([timeoutError('HookTimeoutError', hookMsg)]),
    testFile([timeoutError('Error', testMsg, 'original timeout stack')]),
    makeFile({ suiteErrors: [timeoutError('HookTimeoutError', waitingHookMsg)] }),
  ];
  for (const file of accepted) {
    expect(isTimeoutOnlyFile(file)).toBe(true);
  }

  const rejectedErrors = [
    timeoutError('HookTimeoutError', testMsg),
    timeoutError('TestTimeoutError', hookMsg),
    timeoutError('TimeoutError', testMsg),
    timeoutError('TypeError', testMsg),
    timeoutError('', testMsg),
    timeoutError('TestTimeoutError', testMsg, undefined, true),
    timeoutError('TestTimeoutError', timeoutMessage('Test', 20)),
    timeoutError('TestTimeoutError', testMsg, null),
    timeoutError('TestTimeoutError', testMsg, ''),
    timeoutError('TestTimeoutError', testMsg, `Error: ${testMsg}\n    at sample.test.ts:1:1`),
    timeoutError('TestTimeoutError', testMsg, 'unrelated stack'),
    timeoutError('HookTimeoutError', hookMsg, null),
    timeoutError('HookTimeoutError', hookMsg, `Error: ${hookMsg}\n    at sample.test.ts:1:1`),
    timeoutError('Error', testMsg, null),
    timeoutError('Error', testMsg, ''),
    timeoutError('TestTimeoutError', testMsg.replace('"testTimeout"', '"hookTimeout"')),
    timeoutError('TestTimeoutError', `${testMsg}\nextra`),
    timeoutError('TestTimeoutError', timeoutMessage('Test', 30, ' while waiting for a\nb')),
  ];
  for (const error of rejectedErrors) {
    expect(isTimeoutOnlyFile(testFile([error]))).toBe(false);
  }

  const rejectedFiles = [
    makeFile({ errors: [timeoutError('TestTimeoutError', testMsg)] }),
    makeFile({ suiteErrors: [timeoutError('TestTimeoutError', testMsg)] }),
    makeFile({ state: 'passed' }),
    makeFile(),
    makeFile({
      tests: [
        failedCase([timeoutError('TestTimeoutError', testMsg)], 30, 't1'),
        failedCase([], 30, 't2'),
      ],
    }),
  ];
  for (const file of rejectedFiles) {
    expect(isTimeoutOnlyFile(file)).toBe(false);
  }
});

it.each([
  { code: 2, signal: null, killed: false },
  { code: 1, signal: 'SIGTERM', killed: false },
  { code: 1, signal: null, killed: true },
  { code: 1 },
  null,
])('rejects unsafe child outcomes: %j', (outcome) => {
  expect(isExpectedFailedRun(outcome)).toBe(false);
});
