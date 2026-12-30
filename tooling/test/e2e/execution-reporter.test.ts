import fs from 'node:fs';
import path from 'node:path';

import { expect, it, vi } from 'vitest';

import { createTempRoot } from '../../qa/test-support/test-helpers';
import { caseInventory, casesDigest } from './bench/assignment.mjs';
import BrowserExecutionReporter from './execution-reporter.mjs';

const spec = 'tooling/test/e2e/extension-critical/editor-compound-shapes.spec.ts';

function example(id: string, expectedStatus = 'passed', file = spec) {
  const parent = { type: 'file', location: { file: path.resolve(file) } };
  return {
    id,
    expectedStatus,
    parent: { type: 'describe', parent },
    location: { file: 'helper.ts' },
  };
}

function fixture(tests: ReturnType<typeof example>[]) {
  const report = path.join(createTempRoot('browser-events-'), 'result.json');
  vi.stubEnv('SNIPTALE_BROWSER_EXECUTION_REPORT', report);
  const reporter = new BrowserExecutionReporter();
  vi.unstubAllEnvs();
  reporter.onBegin({ forbidOnly: true }, { allTests: () => tests });
  return {
    reporter,
    run(test: ReturnType<typeof example>, status = test.expectedStatus, retry = 0) {
      reporter.onTestBegin(test);
      reporter.onTestEnd(test, { status, retry });
    },
    finish(status = 'passed') {
      reporter.onEnd({ status });
      return fs.existsSync(report) ? JSON.parse(fs.readFileSync(report, 'utf8')) : null;
    },
  };
}

it('admits a declared conditional skip only alongside a completed test in the same file', () => {
  const first = example('first');
  const skipped = example('second', 'skipped');
  const full = fixture([first, skipped]);
  full.run(skipped);
  full.run(first);
  expect(full.finish()).toEqual([spec]);
  const empty = fixture([skipped]);
  empty.run(skipped);
  expect(empty.finish()).toBeNull();
  const other = example('third', 'skipped', 'other.spec.ts');
  const partial = fixture([first, other]);
  partial.run(first);
  partial.run(other);
  expect(partial.finish()).toBeNull();
});

it('does not attest partial, duplicate, skipped, retried or interrupted cases', () => {
  const first = example('first');
  const last = example('last');
  for (const status of ['skipped', 'failed', 'timedOut', 'interrupted']) {
    const group = fixture([first, last]);
    group.run(first);
    group.run(last, status);
    expect(group.finish()).toBeNull();
  }
  const partial = fixture([first, last]);
  partial.run(first);
  expect(partial.finish()).toBeNull();
  const duplicate = fixture([first]);
  duplicate.run(first);
  duplicate.run(first);
  expect(duplicate.finish()).toBeNull();
  const retry = fixture([first]);
  retry.run(first, 'passed', 1);
  expect(retry.finish()).toBeNull();
  const interrupted = fixture([first]);
  interrupted.run(first);
  expect(interrupted.finish('interrupted')).toBeNull();
  const error = fixture([first]);
  error.run(first);
  error.reporter.onError();
  expect(error.finish()).toBeNull();
});

it('requires both tagged video variants for an editor start selection independent of titles', () => {
  const file = 'tooling/test/e2e/extension-smoke/editor-start-pages.spec.ts';
  const tags = [
    'image-ru-light',
    'image-en-dark',
    'scenario-ru-light',
    'scenario-en-dark',
    'video-ru-light',
    'video-en-dark',
    'scenario-reopen',
  ];
  const cases = tags.map((tag, index) => ({
    ...example('id-' + index, 'passed', file),
    title: 'changed headline ' + index,
    tags: ['@release-' + tag],
  }));
  function run(tests: typeof cases, end = true) {
    const report = path.join(createTempRoot('release-events-'), 'result.json');
    vi.stubEnv('SNIPTALE_BROWSER_EXECUTION_REPORT', report);
    const reporter = new BrowserExecutionReporter();
    vi.unstubAllEnvs();
    reporter.onBegin(
      { forbidOnly: true, configFile: path.resolve('tooling/test/e2e/release-ui.config.ts') },
      { allTests: () => tests }
    );
    for (const test of tests) {
      reporter.onTestBegin(test);
      if (end || test !== tests.at(-1)) reporter.onTestEnd(test, { status: 'passed', retry: 0 });
    }
    reporter.onEnd({ status: 'passed' });
    return fs.existsSync(report);
  }
  expect(run([...cases].reverse())).toBe(true);
  expect(run(cases.filter((entry) => !entry.tags[0].includes('video')))).toBe(false);
  expect(run(cases.map((entry, index) => (index === 4 ? { ...entry, tags: [] } : entry)))).toBe(
    false
  );
  expect(
    run(cases.map((entry, index) => (index === 4 ? { ...entry, tags: cases[5].tags } : entry)))
  ).toBe(false);
  expect(run(cases, false)).toBe(false);
});

it('fails the full release invocation when a file, skip or end event is missing', () => {
  const cases = [
    [
      'extension-smoke/editor-start-pages.spec.ts',
      [
        'image-ru-light',
        'image-en-dark',
        'video-ru-light',
        'video-en-dark',
        'scenario-ru-light',
        'scenario-en-dark',
        'scenario-reopen',
      ],
    ],
    ['extension-smoke/gallery-loading-menu.spec.ts', ['gallery-light', 'gallery-dark']],
    [
      'extension-critical/extension-critical-image-design.spec.ts',
      ['filter-1280x560', 'filter-1920x900'],
    ],
  ] as const;
  const tests = cases.flatMap(([file, ids]) =>
    ids.map((id) => ({
      ...example(id, 'passed', 'tooling/test/e2e/' + file),
      tags: ['@release-' + id],
    }))
  );
  const run = (items: typeof tests, end: boolean) => {
    const reporter = new BrowserExecutionReporter({ fullRelease: true });
    reporter.onBegin({ forbidOnly: true }, { allTests: () => items });
    for (const test of items) {
      reporter.onTestBegin(test);
      if (end || test !== items.at(-1))
        reporter.onTestEnd(test, { status: test.expectedStatus, retry: 0 });
    }
    return reporter.onEnd({ status: 'passed' });
  };
  expect(run(tests, true)).toBeUndefined();
  expect(run(tests.slice(0, -2), true)).toEqual({ status: 'failed' });
  expect(run(tests, false)).toEqual({ status: 'failed' });
  expect(
    run(
      tests.map((test, i) => (i === 0 ? { ...test, expectedStatus: 'skipped' } : test)),
      true
    )
  ).toEqual({ status: 'failed' });
});

it('refuses a passed subset, a changed identity or a skipped case from the assignment', () => {
  const tests = [example('first'), example('second')].map((test) => ({
    ...test,
    title: test.id,
    tags: [],
  }));
  const full = casesDigest(caseInventory(tests));
  for (const [rows, success] of [
    [tests, true],
    [tests.slice(1), false],
    [[tests[0], { ...tests[1], id: 'unknown' }], false],
    [[tests[0], { ...tests[1], expectedStatus: 'skipped' }], false],
  ] as const) {
    const report = path.join(createTempRoot('browser-split-'), 'result.json');
    vi.stubEnv('SNIPTALE_BROWSER_EXECUTION_REPORT', report);
    vi.stubEnv('SNIPTALE_BROWSER_CASES', full);
    const reporter = new BrowserExecutionReporter();
    vi.unstubAllEnvs();
    reporter.onBegin({ forbidOnly: true, workers: 1 }, { allTests: () => rows });
    for (const row of rows) {
      reporter.onTestBegin(row);
      reporter.onTestEnd(row, { retry: 0, status: row.expectedStatus });
    }
    reporter.onEnd({ status: 'passed' });
    expect(fs.existsSync(report)).toBe(success);
  }
});
