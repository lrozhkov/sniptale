import fs from 'node:fs';
import path from 'node:path';

import { expect, it, vi } from 'vitest';

import { collectOwnerBatches } from './batch-steps.mjs';

const check = vi.hoisted(() =>
  vi.fn(({ coverageReportText }: { coverageReportText: string }) => ({
    violations: Object.values<Record<string, { [id: string]: number }>>(
      JSON.parse(coverageReportText)
    ).every((data) => data.s[0] > 0 && data.s[1] > 0)
      ? []
      : ['incomplete'],
  }))
);
vi.mock('../../../proof/coverage/test-coverage/check.mjs', () => ({ runTestCoverageCheck: check }));

const testFiles = Array.from(
  { length: 313 },
  (_, i) => 'apps/extension/src/owner-' + i + '.test.ts'
);
const code = 'apps/extension/src/sample.ts';
const input = {
  codeFiles: [code],
  testFiles,
  coverageTargetFiles: [code],
  directTestFiles: testFiles.slice(-20),
  ownerTestBudget: 260,
  maxWorkers: 1,
  pool: null,
  inputDigest: () => 'unchanged',
};
const ok = { status: 0, stdout: '', stderr: '' };

function writeReport(directory: string, index: number, target = path.resolve(code)) {
  const pos = (line: number) => ({ start: { line, column: 0 }, end: { line, column: 10 } });
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(
    path.join(directory, 'coverage-final.json'),
    JSON.stringify({
      [target]: {
        path: target,
        statementMap: { 0: pos(1), 1: pos(2) },
        s: { 0: index === 1 ? 1 : 0, 1: index === 2 ? 1 : 0 },
        fnMap: {},
        branchMap: {},
        b: {},
        f: {},
      },
    })
  );
}

it('runs 313 files once in bounded groups and checks the combined raw coverage', async () => {
  check.mockClear();
  const actual: string[] = [];
  const run = vi.fn(
    ({ directFiles, coverageDirectory }: { directFiles: string[]; coverageDirectory: string }) => {
      actual.push(...directFiles);
      writeReport(coverageDirectory, actual.length === 280 ? 1 : 2);
      return ok;
    }
  );
  const result = await collectOwnerBatches({ ...input, runUnitTestsImpl: run });
  expect(result.map((step) => step.status)).toEqual(['ok', 'ok']);
  expect(actual.slice(0, 20)).toEqual(input.directTestFiles);
  expect(actual.length).toBe(313);
  expect([...actual].sort()).toEqual([...testFiles].sort());
  expect(run.mock.calls.map(([args]) => args.directFiles.length)).toEqual([280, 33]);
  expect(check).toHaveBeenCalledOnce();
  expect(fs.existsSync(run.mock.calls[0][0].coverageDirectory)).toBe(false);
});

it('collects independent batch failures and refuses missing, foreign or stale results', async () => {
  const run = vi
    .fn()
    .mockReturnValueOnce({ status: 1, stderr: 'first failure' })
    .mockReturnValueOnce({ status: 1, stderr: 'second failure' });
  const [unit, coverage] = await collectOwnerBatches({ ...input, runUnitTestsImpl: run });
  expect(unit.stderr).toContain('first failure');
  expect(unit.stderr).toContain('second failure');
  expect(coverage.status).toBe('failed');
  for (const foreign of [false, true]) {
    let calls = 0;
    const steps = await collectOwnerBatches({
      ...input,
      runUnitTestsImpl: ({ coverageDirectory }) => {
        if (++calls === 1) writeReport(coverageDirectory, 1);
        else if (foreign) writeReport(coverageDirectory, 2, path.resolve('../other.ts'));
        return ok;
      },
    });
    expect(steps[1].status).toBe('failed');
  }
  let digest = 'start';
  const edit = vi.fn(() => {
    digest = 'changed';
    return ok;
  });
  const result = await collectOwnerBatches({
    ...input,
    inputDigest: () => digest,
    runUnitTestsImpl: edit,
  });
  expect(edit).toHaveBeenCalledOnce();
  expect(result[1].status).toBe('failed');
  const stop = vi.fn(() => ({ status: 1, signal: 'SIGTERM' }));
  await collectOwnerBatches({ ...input, runUnitTestsImpl: stop });
  expect(stop).toHaveBeenCalledOnce();
});
