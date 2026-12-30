import fs from 'node:fs';
import path from 'node:path';

import { expect, it, vi } from 'vitest';

import { createTempRoot, writeFile } from '../../test-support/test-helpers';
import { runRepoNodeEntryAsync, runUnitTests } from './verify-unit-tests.mjs';

const file = 'sample.test.mjs';
const missing = 'excluded.spec.ts';

async function runFixture(source: string, directFiles = [file], extra: string[] = []) {
  const cwd = createTempRoot('unit-execution-');
  const vitest = path.resolve('node_modules/vitest/dist/index.js');
  const marker = path.join(cwd, 'executed');
  writeFile(
    cwd,
    file,
    `import { test } from ${JSON.stringify(vitest)};
import fs from 'node:fs';
function mark() {fs.writeFileSync(${JSON.stringify(marker)},'executed');}
${source}`
  );
  writeFile(cwd, missing, 'throw new Error("excluded file executed");');
  writeFile(cwd, 'vitest.config.mjs', `export default { test: { include: ['${file}'] } };`);
  const execute = vi.fn((entry: string, args: string[], options: { cwd: string }) =>
    runRepoNodeEntryAsync(entry, [...args, ...extra], options)
  );
  const result = await runUnitTests({
    cwd,
    directFiles,
    requireTests: true,
    suite: 'harness',
    pool: 'threads',
    maxWorkers: 1,
    execute,
  });
  expect(execute).toHaveBeenCalledOnce();
  expect(execute.mock.calls[0][1][0]).toBe('run');
  return { ...result, ran: fs.existsSync(marker) };
}

it('refuses a real partial discovery even when the remaining file passes', async () => {
  const result = await runFixture("test('executed', mark);", [file, missing]);
  expect(result.ran).toBe(true);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(missing);
});

it('refuses a real module with only conditionally skipped cases', async () => {
  const result = await runFixture("test.skipIf(true)('conditional', mark);");
  expect(result.ran).toBe(false);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Vitest execution');
});

it('distinguishes a declared skip from losing a runnable case during the run', async () => {
  const result = await runFixture("test('passed', mark); test('lost', ctx => ctx.skip());");
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Vitest execution');
});

it('denies a name filter even when a sibling really passes', async () => {
  const result = await runFixture(
    "test('visible', mark); test('hidden', mark);",
    [file],
    ['-t', 'visible']
  );
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Vitest execution');
});

it('allows a declared condition alongside a real passing case in one process', async () => {
  const result = await runFixture("test('passed', mark); test.skipIf(true)('conditional', mark);");
  expect(result.status, result.stderr).toBe(0);
  expect(result.ran).toBe(true);
});

const entry = { file, passed: 1 };

function completed(files = [entry]) {
  return JSON.stringify({ version: 1, issue: null, files });
}

function executeReport(contents: string | null) {
  return vi.fn((_entry: string, _args: string[], { env }: { env: Record<string, string> }) => {
    if (contents !== null) fs.writeFileSync(env.SNIPTALE_UNIT_EXECUTION_REPORT, contents);
    return { status: 0, stdout: '1 test passed', stderr: 'child diagnostics' };
  });
}

it('fails closed on missing, corrupt, empty, duplicate or unplanned proof and cleans it up', () => {
  for (const contents of [
    null,
    '{',
    '{}',
    completed([]),
    completed([entry, entry]),
    completed([entry, { file: missing, passed: 1 }]),
    completed([{ file, passed: 0 }]),
    completed([{ file: '../other.test.ts', passed: 1 }]),
    JSON.stringify({ version: 1, files: [entry] }),
  ]) {
    const execute = executeReport(contents);
    const result = runUnitTests({ directFiles: [file], execute });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/child diagnostics\nVitest execution failed/u);
    expect(execute).toHaveBeenCalledOnce();
    expect(
      fs.existsSync(path.dirname(execute.mock.calls[0][2].env.SNIPTALE_UNIT_EXECUTION_REPORT))
    ).toBe(false);
  }
});

it('refuses a linked report and cleans a rejected child without leaking its old path', async () => {
  const root = createTempRoot('old-report-');
  const previous = writeFile(root, 'previous.json', completed());
  const paths: string[] = [];
  const execute = async (
    _entry: string,
    _args: string[],
    { env }: { env: Record<string, string> }
  ) => {
    const destination = env.SNIPTALE_UNIT_EXECUTION_REPORT;
    paths.push(destination);
    if (paths.length > 1) throw new Error('spawn failed');
    fs.symlinkSync(previous, destination);
    return { status: 0 };
  };
  const result = await runUnitTests({ directFiles: [file], execute });
  expect(result.status).toBe(1);
  expect(result.stderr).not.toContain(previous);
  await expect(runUnitTests({ directFiles: [file], execute })).rejects.toThrow('spawn failed');
  expect(new Set(paths).size).toBe(2);
  expect(paths.some((destination) => fs.existsSync(path.dirname(destination)))).toBe(false);
  expect(fs.readFileSync(previous, 'utf8')).toBe(completed());
});

it('keeps product tests as CI search inputs without requiring them in the harness suite', () => {
  const product = 'packages/foundation/src/utils/export-timestamp.test.ts';
  const code = 'apps/extension/src/composition/persistence/media-library/legacy-projects.ts';
  const request = { relatedFiles: [code, product], requireTests: false, suite: 'harness' };
  const consumer = { file: 'tooling/dev-surface/server.test.ts', passed: 1 };
  const execute = executeReport(completed([consumer]));
  const result = runUnitTests({ ...request, execute });
  expect(result.status, result.stderr).toBe(0);
  expect(execute.mock.calls[0][1]).toEqual(
    expect.arrayContaining(['related', './' + code, './' + product])
  );
  expect(execute.mock.calls[0][1]).not.toContain('--passWithNoTests');
  expect(runUnitTests({ ...request, execute: executeReport(completed([])) }).status).toBe(1);
});

it('preserves actual Vitest neighbors of browser files and separates product and combined scopes', () => {
  const harness = [
    'tooling/test/e2e/helper.test.ts',
    'tooling/test/e2e/view.spec.tsx',
    'tooling/ci/ci.spec.ts',
  ];
  const product = [
    'apps/extension/src/gallery/main.test.tsx',
    'packages/foundation/src/report.spec.ts',
  ];
  const relatedFiles = [
    ...harness,
    ...product,
    'tooling/test/e2e/flow.spec.ts',
    'tooling/test/e2e/live/service.spec.ts',
    'tooling/test/mutation/node_modules/pkg/foreign.test.ts',
    'apps/editor/service.test.mjs',
  ];
  for (const [suite, files] of [
    ['harness', harness],
    ['product', product],
    ['all', [...harness, ...product]],
  ] as const) {
    const run = (included: readonly string[]) =>
      runUnitTests({
        relatedFiles,
        requireTests: true,
        suite,
        execute: executeReport(completed(included.map((file) => ({ file, passed: 1 })))),
      });
    expect(run(files).status).toBe(0);
    for (const file of files) {
      const result = run(files.filter((candidate) => candidate !== file));
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(file);
    }
  }
});

it('requires related discovery to include expected tests while allowing other consumers', () => {
  const owner = 'apps/extension/src/example.test.ts';
  const required = { relatedFiles: [owner, 'input.ts'], requireTests: true };
  const included = executeReport(
    completed([
      { file: owner, passed: 1 },
      { file: 'consumer.test.ts', passed: 2 },
    ])
  );
  expect(runUnitTests({ ...required, execute: included }).status).toBe(0);
  expect(included.mock.calls[0][1][0]).toBe('related');
  const lost = executeReport(completed([{ file: 'consumer.test.ts', passed: 2 }]));
  expect(runUnitTests({ ...required, execute: lost }).status).toBe(1);
  const optional = executeReport(null);
  expect(runUnitTests({ relatedFiles: ['input.ts'], execute: optional }).status).toBe(0);
  expect(optional.mock.calls[0][1]).toContain('--passWithNoTests');
  expect(optional.mock.calls[0][2].env.SNIPTALE_UNIT_EXECUTION_REPORT).toBeNull();
});

it('keeps a second engine failure after a zero-exit Vitest without evidence', async () => {
  const executeNode = vi.fn(async () => ({ status: 2, stderr: 'second failure' }));
  const result = await runUnitTests({
    directFiles: [file, 'apps/editor/service.test.mjs'],
    execute: executeReport(null),
    executeNode,
  });
  expect(result.status).toBe(1);
  expect(executeNode).toHaveBeenCalledOnce();
  expect(result.stderr).toMatch(/Vitest execution failed[\s\S]*node:test.*exit 2\nsecond failure/u);
});
