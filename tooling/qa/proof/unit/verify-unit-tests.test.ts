import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { PassThrough } from 'node:stream';

import { expect, it, vi } from 'vitest';

import { createUnitTestPlan } from './unit-test-plan.mjs';
import {
  createUnitTestArgs,
  createUnitTestEnv,
  resolveProductUnitTestPool,
  resolveHarnessUnitTestPartitions,
  runFullHarnessUnitTests,
  runRepoNodeEntryAsync,
  runUnitTests,
} from './verify-unit-tests.mjs';
import { requiresRelatedUnitTests } from '../coverage/test-coverage/thresholds.mjs';
import { createTempRoot, importFresh, withCwd, writeFile } from '../../test-support/test-helpers';

const editorTest = 'apps/editor/service.test.mjs';
const galleryTest = 'apps/extension/src/gallery/index.test.tsx';

function writeExecutionReport(env: Record<string, string | null>, file: string) {
  const destination = env.SNIPTALE_UNIT_EXECUTION_REPORT;
  if (!destination) throw new Error('Missing execution report destination');
  fs.writeFileSync(
    destination,
    JSON.stringify({ version: 1, issue: null, files: [{ file, passed: 1 }] })
  );
}

it('builds the full-suite vitest command by default', () => {
  expect(createUnitTestArgs()).toEqual(
    expect.arrayContaining([expect.stringContaining('node_modules/vitest/vitest.mjs'), 'run'])
  );
});

it('builds a focused related-test command for changed files', () => {
  const args = createUnitTestArgs({
    allowNoTests: true,
    relatedFiles: ['src/shared/example.ts', 'apps/extension/src/background/example.ts'],
  });
  expect(args).toEqual(
    expect.arrayContaining([
      expect.stringContaining('node_modules/vitest/vitest.mjs'),
      'related',
      './src/shared/example.ts',
      './apps/extension/src/background/example.ts',
      '--run',
      '--passWithNoTests',
    ])
  );
  expect(args).not.toContain('--');
});

it('normalizes option-shaped hostile paths into Vitest filter operands', () => {
  const args = createUnitTestArgs({
    relatedFiles: ['--help', 'apps/extension/src/background/index.ts'],
  });
  expect(args).toEqual(
    expect.arrayContaining(['./--help', './apps/extension/src/background/index.ts'])
  );
  expect(args).not.toContain('--help');
  expect(args).not.toContain('--');
});

it('requires direct files even when empty related discovery would be optional', () => {
  const file = 'apps/extension/src/popup/shell/export/pages/page.test.tsx';
  const args = createUnitTestArgs({ allowNoTests: true, directFiles: [file] });
  expect(args).toEqual(['node_modules/vitest/vitest.mjs', 'run', './' + file]);
});

it('adds coverage to the focused related-test command when requested', () => {
  expect(
    createUnitTestArgs({
      allowNoTests: false,
      coverage: true,
      relatedFiles: ['src/shared/example.ts'],
    })
  ).toEqual(expect.arrayContaining(['related', './src/shared/example.ts', '--coverage']));
  expect(
    createUnitTestArgs({
      allowNoTests: false,
      relatedFiles: ['src/shared/example.ts'],
    })
  ).not.toContain('--passWithNoTests');
  expect(
    createUnitTestArgs({
      allowNoTests: false,
      relatedFiles: ['src/shared/example.ts'],
    })
  ).not.toContain('--coverage.reporter=json');
});

it('adds an explicit pool when requested', () => {
  expect(createUnitTestArgs({ pool: 'threads' })).toContain('--pool=threads');
  expect(createUnitTestArgs({ pool: 'forks' })).toContain('--pool=forks');
});

it('uses config-owned projects by default and keeps an explicit rollback override', () => {
  expect(resolveProductUnitTestPool({})).toBeNull();
  expect(resolveProductUnitTestPool({ SNIPTALE_PRODUCT_VITEST_POOL: 'forks' })).toBe('forks');
});

it('preserves explicit partition selectors for targeted diagnostic runs', () => {
  expect(createUnitTestEnv({ productPartition: 'jsdom-vm' })).toMatchObject({
    SNIPTALE_PRODUCT_VITEST_PARTITION: 'jsdom-vm',
  });
  expect(createUnitTestEnv({ pool: 'threads' })).toMatchObject({
    SNIPTALE_PRODUCT_VITEST_POOL: 'threads',
  });
});

it('splits only the complete harness suite into pool-compatible partitions', () => {
  expect(resolveHarnessUnitTestPartitions({ suite: 'harness' })).toEqual([
    'node-vm-a',
    'node-vm-b',
    'jsdom-vm',
    'forks',
  ]);
  expect(resolveHarnessUnitTestPartitions({ suite: 'harness', focused: true })).toEqual([null]);
  expect(resolveHarnessUnitTestPartitions({ suite: 'harness', coverage: true })).toEqual([null]);
  expect(resolveHarnessUnitTestPartitions()).toEqual([null]);
});

it('runs a complete harness suite through every ordered partition', () => {
  const invocations: Array<{ options: { env: Record<string, string | null> } }> = [];
  runUnitTests({
    suite: 'harness',
    execute: (_entry, _args, options) => {
      invocations.push({ options });
      return { status: 0, stdout: 'passed\n', stderr: '' };
    },
  });

  expect(invocations.map(({ options }) => options.env.SNIPTALE_HARNESS_VITEST_PARTITION)).toEqual([
    'node-vm-a',
    'node-vm-b',
    'jsdom-vm',
    'forks',
  ]);
});

it('finishes every serial partition after independent failures without overlapping them', async () => {
  const calls: string[] = [];
  const result = await runUnitTests({
    suite: 'harness',
    execute: async (_entry, _args, { env }) => {
      const partition = env.SNIPTALE_HARNESS_VITEST_PARTITION;
      calls.push(partition);
      await Promise.resolve();
      calls.push('done');
      if (partition === 'node-vm-a') return { status: 2, stderr: 'first assertion' };
      if (partition === 'jsdom-vm') return { status: 1, stderr: 'third assertion' };
      return { status: 0 };
    },
  });
  expect(calls).toEqual([
    'node-vm-a',
    'done',
    'node-vm-b',
    'done',
    'jsdom-vm',
    'done',
    'forks',
    'done',
  ]);
  expect(result.status).toBe(2);
  expect(result.stderr).toMatch(
    /node-vm-a.*exit 2\nfirst assertion[\s\S]*jsdom-vm.*exit 1\nthird assertion/u
  );
});

it('keeps the synchronous harness result and stops before starting work after cancellation', () => {
  const execute = vi
    .fn()
    .mockReturnValueOnce({ status: 1, stderr: 'first assertion' })
    .mockReturnValueOnce({ status: null, signal: 'SIGINT' });
  const result = runUnitTests({ suite: 'harness', execute });
  expect(execute).toHaveBeenCalledTimes(2);
  expect(result).toMatchObject({ status: 1, signal: 'SIGINT' });
  expect(result.stderr).toContain('first assertion');
  expect(result.stderr).toContain('SIGINT');
  expect(result.stderr).toMatch(/jsdom-vm.*not run/u);
});

it('collects a rejected harness worker and the other partitions in plan order', async () => {
  const calls: string[] = [];
  const result = await runFullHarnessUnitTests({
    env: { SNIPTALE_QA_VITEST_MAX_WORKERS: '2' },
    execute: async (_entry, _args, { env }) => {
      const partition = env.SNIPTALE_HARNESS_VITEST_PARTITION;
      calls.push(partition);
      if (partition === 'node-vm-a') {
        await Promise.resolve();
        throw new Error('worker could not start');
      }
      if (partition === 'node-vm-b') return { status: 2, stderr: 'sibling failure' };
      return { status: 0, stdout: partition + '\n' };
    },
  });
  expect(calls).toEqual(['node-vm-a', 'node-vm-b', 'jsdom-vm', 'forks']);
  expect(result.status).toBe(1);
  expect(result.stderr).toMatch(
    /node-vm-a.*execution error\n.*worker could not start\n.*node-vm-b.*exit 2\nsibling failure/u
  );
  expect(result.stdout).toBe('jsdom-vm\nforks\n');
});

it('waits for the running wave but starts no new partitions after an interruption', async () => {
  const execute = vi
    .fn()
    .mockResolvedValueOnce({ status: null, signal: 'SIGTERM' })
    .mockImplementationOnce(async () => {
      await Promise.resolve();
      return { status: 2, stderr: 'sibling failure' };
    })
    .mockResolvedValue({ status: 0 });
  const result = await runFullHarnessUnitTests({
    env: { SNIPTALE_QA_VITEST_MAX_WORKERS: '2' },
    execute,
  });
  expect(execute).toHaveBeenCalledTimes(2);
  expect(result).toMatchObject({ status: 1, signal: 'SIGTERM' });
  expect(result.stderr).toContain('sibling failure');
  expect(result.stderr).toMatch(/forks.*not run/u);
});

it('continues after a local worker crash while retaining the signal and failed exit', async () => {
  const execute = vi
    .fn()
    .mockResolvedValueOnce({ status: null, signal: 'SIGSEGV' })
    .mockResolvedValue({ status: 0 });
  const result = await runFullHarnessUnitTests({
    env: { SNIPTALE_QA_VITEST_MAX_WORKERS: '1' },
    execute,
  });
  expect(execute).toHaveBeenCalledTimes(4);
  expect(result).toMatchObject({ status: 1, signal: 'SIGSEGV' });
  expect(result.stderr).toMatch(/node-vm-a.*SIGSEGV[\s\S]*forks.*exit 0/u);
});

it('stops new work after an explicit abort or a shared resource failure', async () => {
  const abort = Object.assign(new Error('cancelled'), { name: 'AbortError' });
  const executeNode = vi.fn(() => ({ status: 0 }));
  const result = await runUnitTests({
    directFiles: [galleryTest, editorTest],
    execute: async () => {
      throw abort;
    },
    executeNode,
  });
  expect(executeNode).not.toHaveBeenCalled();
  expect(result.status).toBe(1);
  expect(result.stderr).toMatch(/cancelled\n.*node:test.*not run/u);
  const execute = vi.fn(() => {
    throw Object.assign(new Error('out of memory'), { code: 'ENOMEM' });
  });
  const harness = await runFullHarnessUnitTests({
    env: { SNIPTALE_QA_VITEST_MAX_WORKERS: '2' },
    execute,
  });
  expect(execute).toHaveBeenCalledOnce();
  expect(harness.status).toBe(1);
  expect(harness.stderr).toMatch(/out of memory\n.*node-vm-b.*not run/u);
});

it('runs full harness partitions concurrently within one shared worker budget', async () => {
  const releases: Array<() => void> = [];
  const invocations: Array<{ env: Record<string, string | null> }> = [];
  const pending = runFullHarnessUnitTests({
    env: { SNIPTALE_QA_VITEST_MAX_WORKERS: '8' },
    execute: async (_entry, _args, options) => {
      invocations.push(options);
      await new Promise<void>((resolve) => releases.push(resolve));
      return { status: 0, stdout: 'passed\n', stderr: '' };
    },
  });

  await Promise.resolve();
  expect(invocations).toHaveLength(4);
  expect(invocations.map(({ env }) => env.SNIPTALE_QA_VITEST_MAX_WORKERS)).toEqual([
    '2',
    '2',
    '2',
    '2',
  ]);
  for (const release of releases) release();
  await expect(pending).resolves.toMatchObject({ status: 0 });
});

it('waves harness partitions when the runner worker budget is smaller than the partition count', async () => {
  let active = 0;
  let maximumActive = 0;
  const workerCounts: string[] = [];
  await runFullHarnessUnitTests({
    env: { SNIPTALE_QA_VITEST_MAX_WORKERS: '2' },
    execute: async (_entry, _args, options) => {
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      workerCounts.push(options.env.SNIPTALE_QA_VITEST_MAX_WORKERS);
      await Promise.resolve();
      active -= 1;
      return { status: 0, stdout: 'passed\n', stderr: '' };
    },
  });

  expect(maximumActive).toBe(2);
  expect(workerCounts).toEqual(['1', '1', '1', '1']);
});

it('redacts private environment values from worker errors before forwarding them', async () => {
  const privateValue = 'qa-private-fixture-value';
  vi.stubEnv('QA_TEST_CREDENTIAL', privateValue);
  try {
    const execute = vi
      .fn()
      .mockRejectedValueOnce(new Error('worker failed for ' + privateValue))
      .mockResolvedValue({ status: 0 });
    const result = await runFullHarnessUnitTests({
      env: { SNIPTALE_QA_VITEST_MAX_WORKERS: '1' },
      execute,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('worker failed for <redacted>');
    expect(result.stderr).not.toContain(privateValue);
  } finally {
    vi.unstubAllEnvs();
  }
});

it('bounds async harness child output and terminates the overflowing process group', async () => {
  const child = new EventEmitter() as EventEmitter & {
    pid: number;
    stdout: PassThrough;
    stderr: PassThrough;
  };
  child.pid = 42;
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  let terminated = false;
  const resultPromise = runRepoNodeEntryAsync('tooling/example.mjs', [], {
    maxBuffer: 4,
    spawnImpl: () => child,
    terminateImpl: () => {
      terminated = true;
      queueMicrotask(() => child.emit('close', null, 'SIGKILL'));
    },
  });

  child.stdout.write('12345');
  const result = await resultPromise;
  expect(terminated).toBe(true);
  expect(result).toMatchObject({ status: 1, signal: 'SIGKILL', outputOverflow: true, stdout: '' });
  expect(result.stderr).toContain('Harness child output exceeded 4 bytes.');

  const execute = vi
    .fn()
    .mockResolvedValueOnce(result)
    .mockResolvedValueOnce({ status: 1, signal: 'SIGKILL' });
  const harness = await runFullHarnessUnitTests({
    env: { SNIPTALE_QA_VITEST_MAX_WORKERS: '1' },
    execute,
  });
  expect(execute).toHaveBeenCalledTimes(2);
  expect(harness).toMatchObject({ status: 1, signal: 'SIGKILL' });
  expect(harness.stderr).toContain('Harness child output exceeded 4 bytes.');
  expect(harness.stderr).toMatch(/node-vm-b.*SIGKILL\n.*jsdom-vm.*not run/u);
});

it('runs the complete plain product suite once through shared projects', () => {
  const fullInvocations: Array<{
    args: string[];
    options: { env: Record<string, string | null> };
  }> = [];
  runUnitTests({
    execute: (_entry, args, options) => {
      fullInvocations.push({ args, options });
      return { status: 0, stdout: 'passed\n', stderr: '' };
    },
  });

  expect(
    fullInvocations.map(({ options }) => options.env.SNIPTALE_PRODUCT_VITEST_PARTITION)
  ).toEqual([null]);
  expect(fullInvocations[0]?.options.env.SNIPTALE_PRODUCT_VITEST_PROJECTS).toBe('1');

  const requiredRelatedInvocations: typeof fullInvocations = [];
  runUnitTests({
    relatedFiles: ['apps/extension/src/background/index.ts'],
    requireTests: true,
    execute: (_entry, args, options) => {
      requiredRelatedInvocations.push({ args, options });
      return { status: 0, stdout: 'passed\n', stderr: '' };
    },
  });

  expect(requiredRelatedInvocations).toHaveLength(1);
  expect(requiredRelatedInvocations[0]?.args).not.toContain('--passWithNoTests');
  expect(requiredRelatedInvocations[0]?.options.env).toMatchObject({
    SNIPTALE_PRODUCT_VITEST_PARTITION: null,
    SNIPTALE_PRODUCT_VITEST_POOL: null,
  });

  const directInvocations: typeof fullInvocations = [];
  runUnitTests({
    directFiles: ['apps/extension/src/background/example.test.ts'],
    execute: (_entry, args, options) => {
      directInvocations.push({ args, options });
      return { status: 0, stdout: 'passed\n', stderr: '' };
    },
  });

  expect(directInvocations).toHaveLength(1);
  expect(directInvocations[0]?.args).not.toContain('--passWithNoTests');
  expect(directInvocations[0]?.options.env.SNIPTALE_PRODUCT_VITEST_PARTITION).toBeNull();
});

it('collapses an inherited product pool rollback to one canonical runner invocation', () => {
  const invocations: Array<{
    args: string[];
    options: { env: Record<string, string | null> };
  }> = [];
  const result = runUnitTests({
    directFiles: ['apps/extension/src/content/parser/export-manager/service/assets.test.ts'],
    env: { SNIPTALE_PRODUCT_VITEST_POOL: 'threads' },
    execute: (_entry, args, options) => {
      invocations.push({ args, options });
      writeExecutionReport(
        options.env,
        'apps/extension/src/content/parser/export-manager/service/assets.test.ts'
      );
      return { status: 0, stdout: 'passed\n', stderr: '' };
    },
  });

  expect(result.status).toBe(0);
  expect(invocations).toHaveLength(1);
  expect(invocations[0]?.args).toContain('--pool=threads');
  expect(invocations[0]?.options.env).toMatchObject({
    SNIPTALE_PRODUCT_VITEST_PARTITION: null,
    SNIPTALE_PRODUCT_VITEST_POOL: 'threads',
  });

  const harnessInvocations: typeof invocations = [];
  runUnitTests({
    directFiles: ['tooling/qa/proof/unit/unit-test-plan.test.ts'],
    env: { SNIPTALE_PRODUCT_VITEST_POOL: 'threads' },
    suite: 'harness',
    execute: (_entry, args, options) => {
      harnessInvocations.push({ args, options });
      return { status: 0, stdout: 'passed\n', stderr: '' };
    },
  });

  expect(harnessInvocations).toHaveLength(1);
  expect(harnessInvocations[0]?.args).not.toContain('--pool=threads');
  expect(harnessInvocations[0]?.options.env).toMatchObject({
    SNIPTALE_PRODUCT_VITEST_PARTITION: null,
    SNIPTALE_PRODUCT_VITEST_POOL: null,
  });
});

it('bounds vitest workers when requested and rejects invalid bounds', () => {
  expect(createUnitTestArgs({ maxWorkers: 6 })).toContain('--maxWorkers=6');
  expect(() => createUnitTestArgs({ maxWorkers: 0 })).toThrow(
    'Vitest maxWorkers must be a positive integer.'
  );
});

it('enables wrapper timeout mode for every wrapper unit-test run', () => {
  expect(createUnitTestEnv()).toMatchObject({
    SNIPTALE_QA_LANE_PROCESS: null,
    SNIPTALE_VITEST_TIMEOUT_MODE: 'wrapper',
    SNIPTALE_VITEST_SUITE: 'product',
  });
});

it('passes the harness suite through wrapper unit-test env', () => {
  expect(createUnitTestEnv({ suite: 'harness' })).toMatchObject({
    SNIPTALE_VITEST_SUITE: 'harness',
  });
});

it('enables diff wrapper coverage env only for diff coverage runs', () => {
  expect(
    createUnitTestEnv({
      coverage: true,
      coverageMode: 'diff',
      coverageTargets: ['src/shared/example.ts'],
    })
  ).toMatchObject({
    SNIPTALE_VITEST_COVERAGE_MODE: 'diff',
    SNIPTALE_VITEST_COVERAGE_TARGETS: JSON.stringify(['src/shared/example.ts']),
  });
  expect(createUnitTestEnv({ coverage: false })).not.toHaveProperty(
    'SNIPTALE_VITEST_COVERAGE_MODE'
  );
  expect(createUnitTestEnv({ coverage: true, coverageMode: 'manual' })).not.toHaveProperty(
    'SNIPTALE_VITEST_COVERAGE_MODE'
  );
});

it('supports full wrapper coverage without diff target env', () => {
  expect(createUnitTestEnv({ coverage: true, coverageMode: 'full' })).toMatchObject({
    SNIPTALE_VITEST_COVERAGE_MODE: 'full',
  });
  expect(createUnitTestEnv({ coverage: true, coverageMode: 'full' })).not.toHaveProperty(
    'SNIPTALE_VITEST_COVERAGE_TARGETS'
  );
});

it('uses shared product projects only for complete default-pool product runs and clears inherited markers', () => {
  for (const options of [
    { coverage: true },
    { coverage: true, coverageMode: 'full' },
    { coverage: true, directFiles: ['apps/extension/src/background/index.test.ts'] },
    { coverage: true, relatedFiles: ['apps/extension/src/background/index.ts'] },
    { coverage: true, pool: 'threads' },
    { coverage: true, suite: 'harness' },
    { coverage: true, suite: 'all' },
    { coverage: false },
  ]) {
    const environments: Array<Record<string, string | null>> = [];
    runUnitTests({
      ...options,
      env: { SNIPTALE_PRODUCT_VITEST_PROJECTS: '1' },
      execute: (_entry, _args, { env }) => {
        environments.push(env);
        return { status: 0, stdout: '', stderr: '' };
      },
    });
    const expected =
      !options.directFiles && !options.relatedFiles && !options.pool && !options.suite ? '1' : null;
    expect(environments.length).toBeGreaterThan(0);
    expect(environments.map((env) => env.SNIPTALE_PRODUCT_VITEST_PROJECTS)).toEqual(
      environments.map(() => expected)
    );
  }
});

it.each([0, 1])(
  'awaits a bounded async full-coverage child and preserves exit status %s',
  async (status) => {
    const invocations: string[][] = [];
    const pending = runUnitTests({
      coverage: true,
      maxWorkers: 8,
      execute: async (_entry, args, { env }) => {
        invocations.push(args);
        expect(env.SNIPTALE_PRODUCT_VITEST_PROJECTS).toBe('1');
        await Promise.resolve();
        return { status, stdout: 'child output', stderr: 'child diagnostics' };
      },
    });
    expect(pending).toBeInstanceOf(Promise);
    await expect(pending).resolves.toMatchObject({
      status,
      stdout: 'child output',
      stderr: 'child diagnostics',
    });
    expect(invocations).toHaveLength(1);
    expect(invocations[0]).toEqual(expect.arrayContaining(['--coverage', '--maxWorkers=8']));
  }
);

it('runs selected editor tests once after Vitest with its own coverage and worker settings', async () => {
  const calls: string[] = [];
  vi.stubEnv('SNIPTALE_ACCESS', 'fixture');
  vi.stubEnv('NODE_OPTIONS', '--trace-warnings');
  try {
    const result = await runUnitTests({
      directFiles: [editorTest, galleryTest, './' + editorTest],
      coverage: true,
      coverageTargets: ['apps/extension/src/gallery/index.tsx'],
      maxWorkers: 2,
      execute: async (_, args, options) => {
        expect(args).toEqual([
          'run',
          '--coverage',
          '--maxWorkers=2',
          './' + galleryTest,
          '--allowOnly=false',
          '--reporter=default',
          expect.stringContaining('unit-execution-reporter.mjs'),
        ]);
        writeExecutionReport(options.env, galleryTest);
        expect(options.env.SNIPTALE_VITEST_COVERAGE_TARGETS).toBe(
          '["apps/extension/src/gallery/index.tsx"]'
        );
        await Promise.resolve();
        calls.push('vitest');
        return { status: 0, stdout: 'vitest\n', stderr: '' };
      },
      executeNode: (command, args, options) => {
        expect(command).toBe(process.execPath);
        expect(args).toEqual(['--test', '--test-concurrency=1', '--test-reporter=tap', editorTest]);
        expect(options.env).toMatchObject({ SNIPTALE_ACCESS: null, NODE_OPTIONS: null });
        calls.push('node');
        return { status: 0, stdout: 'node\n', stderr: '' };
      },
    });
    expect(calls).toEqual(['vitest', 'node']);
    expect(result).toMatchObject({ status: 0, stdout: 'vitest\nnode\n' });
  } finally {
    vi.unstubAllEnvs();
  }
});

it('runs only explicit editor operands without invoking an unfiltered Vitest suite', () => {
  const execute = vi.fn(() => ({ status: 0 }));
  const files = [editorTest, 'apps/editor/wake.test.mjs'];
  const executeNode = vi.fn(() => ({ status: 2, stderr: 'test failed' }));
  const result = runUnitTests({ directFiles: files, execute, executeNode });
  expect(execute).not.toHaveBeenCalled();
  expect(executeNode).toHaveBeenCalledExactlyOnceWith(
    process.execPath,
    ['--test', '--test-concurrency=1', '--test-reporter=tap', ...files],
    expect.objectContaining({ stdio: 'pipe' })
  );
  expect(result).toMatchObject({ status: 2, stderr: 'test failed' });
});

it('keeps both selected failures in one pass after a Vitest assertion fails', async () => {
  const vitestFile = 'packages/foundation/src/utils/export-timestamp.test.ts';
  const nodeFile = 'apps/editor/output-sink.test.mjs';
  const calls: string[] = [];
  vi.stubEnv('SNIPTALE_ACCESS', 'fixture');
  vi.stubEnv('NODE_OPTIONS', '--trace-warnings');
  try {
    const executeNode = vi.fn((_command, args, options) => {
      calls.push('node:test');
      expect(args).toEqual(['--test', '--test-concurrency=1', '--test-reporter=tap', nodeFile]);
      expect(options.env).toMatchObject({ SNIPTALE_ACCESS: null, NODE_OPTIONS: null });
      return { status: 2, stdout: 'not ok 1', stderr: 'sink mismatch' };
    });
    const result = await runUnitTests({
      directFiles: [nodeFile, vitestFile, './' + nodeFile],
      execute: async (_, args) => {
        expect(args).toEqual([
          'run',
          './' + vitestFile,
          '--allowOnly=false',
          '--reporter=default',
          expect.stringContaining('unit-execution-reporter.mjs'),
        ]);
        calls.push('vitest');
        return { status: 1, stdout: 'timestamp case', stderr: 'timestamp mismatch' };
      },
      executeNode,
    });
    expect(calls).toEqual(['vitest', 'node:test']);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('timestamp case\nnot ok 1');
    expect(result.stderr).toMatch(
      /vitest.*exit 1\ntimestamp mismatch\n.*node:test.*exit 2\nsink mismatch/u
    );
  } finally {
    vi.unstubAllEnvs();
  }
});

it('preserves the first failure if the next runner succeeds or cannot start', async () => {
  const directFiles = [galleryTest, editorTest];
  const execute = () => ({ status: 3, stderr: 'first failure' });
  const success = vi.fn(() => ({ status: 0 }));
  const result = runUnitTests({ directFiles, execute, executeNode: success });
  expect(success).toHaveBeenCalledOnce();
  expect(result).toMatchObject({ status: 3, stderr: expect.stringContaining('first failure') });
  const failed = await runUnitTests({
    directFiles,
    execute,
    executeNode: async () => {
      throw new Error('spawn failed token=fixture-value');
    },
  });
  expect(failed.status).toBe(3);
  expect(failed.stderr).toMatch(/first failure\n.*node:test.*execution error\n.*spawn failed/u);
  expect(failed.stderr).not.toContain('fixture-value');
});

it('rejects interrupted tests from either runner and stops at a signal', async () => {
  const directFiles = [galleryTest, editorTest];
  const interrupted = { status: null, signal: 'SIGTERM' };
  const executeNode = vi.fn(async () => interrupted);
  const stopped = await runUnitTests({ directFiles, execute: () => interrupted, executeNode });
  expect(stopped).toMatchObject({ status: 1, signal: 'SIGTERM' });
  expect(executeNode).not.toHaveBeenCalled();
  const result = await runUnitTests({ directFiles, execute: () => ({ status: 0 }), executeNode });
  expect(executeNode).toHaveBeenCalledOnce();
  expect(result).toMatchObject({ status: 1, signal: 'SIGTERM' });
});

it('keeps related, harness and unrelated paths out of the editor runner', () => {
  const execute = vi.fn(() => ({ status: 0 }));
  const executeNode = vi.fn(() => ({ status: 0 }));
  runUnitTests({ relatedFiles: [editorTest], execute, executeNode });
  runUnitTests({ suite: 'harness', directFiles: [editorTest], execute, executeNode });
  runUnitTests({
    directFiles: ['apps/editor/../other.test.mjs', 'apps/editor/wake.mjs', 'other.test.mjs'],
    execute,
    executeNode,
  });
  expect(execute).toHaveBeenCalledTimes(3);
  expect(executeNode).not.toHaveBeenCalled();
});

it('requires related tests only for rollout-covered production seams', () => {
  expect(requiresRelatedUnitTests(['apps/extension/src/background/index.ts'])).toBe(true);
  expect(requiresRelatedUnitTests(['apps/extension/src/content/components/Callout.tsx'])).toBe(
    false
  );
  expect(requiresRelatedUnitTests(['docs/tooling/code-quality.md'])).toBe(false);
});

it('requires executable related proof for a non-rollout deletion successor', () => {
  const plan = createUnitTestPlan({
    relatedFiles: ['apps/extension/src/background/example/non-rollout-owner.ts'],
    requireTests: true,
  });

  expect(plan.allowNoTests).toBe(false);
  expect(
    createUnitTestArgs({
      allowNoTests: plan.allowNoTests,
      relatedFiles: plan.expandedRelatedFiles,
    })
  ).not.toContain('--passWithNoTests');
});

it('expands focused related-test scope with exact owner-local tests, not every sibling test', async () => {
  const root = createTempRoot('verify-unit-tests-');
  writeFile(
    root,
    'apps/extension/src/content/overlay/toolbar/view.tsx',
    'export const value = 1;\n'
  );
  writeFile(
    root,
    'apps/extension/src/content/overlay/toolbar/view.test.tsx',
    'export const testValue = 1;\n'
  );
  writeFile(
    root,
    'apps/extension/src/content/overlay/toolbar/static-tooltips.test.tsx',
    'export const unrelated = true;\n'
  );

  const expandedScope = await withCwd(root, async () => {
    const module = await importFresh<typeof import('./verify-unit-tests.mjs')>(
      '../proof/unit/verify-unit-tests.mjs'
    );
    return module.expandRelatedTestScope(['apps/extension/src/content/overlay/toolbar/view.tsx']);
  });

  expect(expandedScope).toEqual([
    'apps/extension/src/content/overlay/toolbar/view.tsx',
    'apps/extension/src/content/overlay/toolbar/view.test.tsx',
  ]);
});

it('confines tool-only Vitest to the local harness and clears inherited mode elsewhere', async ({
  onTestFinished,
}) => {
  vi.stubEnv('SNIPTALE_VITEST_LOCAL_TOOLS_ONLY', '1');
  onTestFinished(() => vi.unstubAllEnvs());
  const values: Array<string | null> = [];
  for (const [suite, localToolsOnly] of [
    ['harness', true],
    ['harness', false],
    ['product', true],
  ] as const) {
    runUnitTests({
      suite,
      localToolsOnly,
      directFiles: ['tooling/test/e2e/run-e2e.test.ts'],
      execute: (_entry, _args, { env }) => {
        values.push(env.SNIPTALE_VITEST_LOCAL_TOOLS_ONLY);
        return { status: 0, stdout: 'passed\n', stderr: '' };
      },
    });
  }
  expect(values).toEqual(['1', null, null]);
  const full: Array<string | null> = [];
  await runFullHarnessUnitTests({
    execute: async (_entry, _args, { env }) => {
      full.push(env.SNIPTALE_VITEST_LOCAL_TOOLS_ONLY);
      return { status: 0, stdout: 'passed', stderr: '' };
    },
  });
  expect(full).toEqual([null, null, null, null]);
});
