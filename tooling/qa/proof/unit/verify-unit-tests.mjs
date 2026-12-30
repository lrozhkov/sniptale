/**
 * Deterministic unit-test gate.
 */

import { spawn } from 'node:child_process';

import {
  collectSensitiveEnvironmentValues,
  sanitizeBoundedConsoleOutput,
} from '../../runtime/observability/sanitize.mjs';
import {
  emitCommandResult,
  getOptionValue,
  isExecutedAsScript,
  parseFilesArgument,
} from '../../runtime/process/shared-cli.mjs';
import { runCommand, runRepoNodeEntry } from '../../runtime/process/shared-process.mjs';
import { fromRelativePath } from '../../analysis/repository/shared-paths.mjs';
import {
  HARNESS_QA_SUITE,
  PRODUCT_QA_SUITE,
  normalizeQaSuite,
} from '../../composition/scope/qa-scope.mjs';
import { requireUnitExecution } from './unit-execution.mjs';
import { createUnitTestPlan, expandRelatedTestScope } from './unit-test-plan.mjs';

const testEnv = {
  SNIPTALE_QA_LANE_PROCESS: null,
  SNIPTALE_UNIT_EXECUTION_REPORT: null,
  SNIPTALE_HARNESS_VITEST_PARTITION: null,
  SNIPTALE_PRODUCT_VITEST_PARTITION: null,
  SNIPTALE_PRODUCT_VITEST_POOL: null,
  SNIPTALE_PRODUCT_VITEST_PROJECTS: null,
  TMPDIR: '/tmp',
  TMP: '/tmp',
  TEMP: '/tmp',
};
const WRAPPER_TIMEOUT_MODE = 'wrapper';
const DEFAULT_COVERAGE_MODE = 'diff';
const SUPPORTED_POOLS = new Set(['forks', 'threads']);
const HARNESS_PARTITIONS = ['node-vm-a', 'node-vm-b', 'jsdom-vm', 'forks'];
const MAX_CHILD_OUTPUT_BYTES = 64 * 1024 * 1024;

export { expandRelatedTestScope };

export function normalizeUnitTestPool(pool = null) {
  if (pool == null || pool === '') {
    return null;
  }
  if (SUPPORTED_POOLS.has(pool)) {
    return pool;
  }

  throw new Error(`Unsupported Vitest pool "${pool}". Expected forks or threads.`);
}

export function resolveProductUnitTestPool(env = process.env) {
  return normalizeUnitTestPool(env.SNIPTALE_PRODUCT_VITEST_POOL);
}

function normalizeVitestOperand(path) {
  return path.startsWith('./') ? path : `./${path}`;
}

export function createUnitTestArgs({
  allowNoTests = true,
  coverage = false,
  directFiles = [],
  maxWorkers = null,
  pool = null,
  relatedFiles = [],
} = {}) {
  const args = [
    'node_modules/vitest/vitest.mjs',
    directFiles.length > 0 || relatedFiles.length === 0 ? 'run' : 'related',
  ];
  const operands = directFiles.length > 0 ? directFiles : relatedFiles;

  if (!directFiles.length && relatedFiles.length > 0) {
    args.push('--run');
    if (allowNoTests) {
      args.push('--passWithNoTests');
    }
  }

  if (coverage) {
    args.push('--coverage');
  }

  if (maxWorkers != null) {
    if (!Number.isInteger(maxWorkers) || maxWorkers < 1) {
      throw new Error('Vitest maxWorkers must be a positive integer.');
    }
    args.push(`--maxWorkers=${maxWorkers}`);
  }

  const normalizedPool = normalizeUnitTestPool(pool);
  if (normalizedPool) {
    args.push(`--pool=${normalizedPool}`);
  }

  if (operands.length > 0) {
    args.push(...operands.map(normalizeVitestOperand));
  }

  return args;
}

export function createUnitTestEnv({
  localToolsOnly = false,
  coverage = false,
  coverageMode = DEFAULT_COVERAGE_MODE,
  coverageTargets = [],
  harnessPartition = null,
  pool = null,
  productPartition = null,
  productProjects = false,
  suite = PRODUCT_QA_SUITE,
} = {}) {
  const normalizedSuite = normalizeQaSuite(suite);
  const env = {
    ...testEnv,
    SNIPTALE_VITEST_TIMEOUT_MODE: WRAPPER_TIMEOUT_MODE,
    SNIPTALE_VITEST_SUITE: normalizedSuite,
    SNIPTALE_VITEST_LOCAL_TOOLS_ONLY:
      normalizedSuite === HARNESS_QA_SUITE && localToolsOnly ? '1' : null,
    ...(pool ? { SNIPTALE_PRODUCT_VITEST_POOL: pool } : {}),
    ...(harnessPartition ? { SNIPTALE_HARNESS_VITEST_PARTITION: harnessPartition } : {}),
    ...(productPartition ? { SNIPTALE_PRODUCT_VITEST_PARTITION: productPartition } : {}),
    ...(productProjects ? { SNIPTALE_PRODUCT_VITEST_PROJECTS: '1' } : {}),
  };

  if (!coverage || coverageMode === 'manual') {
    return env;
  }

  return {
    ...env,
    SNIPTALE_VITEST_COVERAGE_MODE: coverageMode,
    ...(coverageMode === 'diff' && coverageTargets.length > 0
      ? {
          SNIPTALE_VITEST_COVERAGE_TARGETS: JSON.stringify(coverageTargets),
        }
      : {}),
  };
}

export function resolveHarnessUnitTestPartitions({
  coverage = false,
  focused = false,
  pool = null,
  suite = PRODUCT_QA_SUITE,
} = {}) {
  return normalizeQaSuite(suite) === 'harness' && pool == null && !coverage && !focused
    ? HARNESS_PARTITIONS
    : [null];
}

// A crash confined to one worker does not cancel the caller's other test suites.
const WORKER_FAULTS = new Set(['SIGABRT', 'SIGBUS', 'SIGFPE', 'SIGILL', 'SIGSEGV']);

export function isTestExecutionInterrupted(error) {
  return (
    error?.name === 'AbortError' ||
    ['ABORT_ERR', 'ENOMEM', 'ENFILE', 'EMFILE', 'EAGAIN'].includes(error?.code) ||
    isInterrupted(error)
  );
}

function executionError(error) {
  return {
    status: null,
    signal: error?.signal,
    interrupted: isTestExecutionInterrupted(error),
    stderr: sanitizeBoundedConsoleOutput(error?.message ?? 'Test process execution failed.', {
      sensitiveValues: collectSensitiveEnvironmentValues(),
    }),
  };
}

function runIndependentTest(run) {
  try {
    const result = run();
    return typeof result?.then === 'function' ? result.then(undefined, executionError) : result;
  } catch (error) {
    return executionError(error);
  }
}

function isInterrupted(result) {
  if (result?.interrupted || result?.resourceExhausted) return true;
  if (result?.outputOverflow && result.signal === 'SIGKILL') return false;
  // A wrapper can translate a terminating signal into an exit code (e.g. 137).
  return result?.signal ? !WORKER_FAULTS.has(result.signal) : result?.status >= 128;
}

function joinOutput(parts) {
  return parts.filter(Boolean).reduce((text, part) => {
    const separator = text && !text.endsWith('\n') ? '\n' : '';
    return text + separator + part;
  }, '');
}

function describeTestProcess(name, result) {
  if (!result) return `[${name}] execution error`;
  const status = result.signal
    ? `signal ${result.signal}`
    : result.status == null
      ? 'execution error'
      : `exit ${result.status}`;
  return joinOutput([`[${name}] ${status}`, result.stderr]);
}

function combineUnitTestResults(names, results) {
  const interruption = results.find(isInterrupted);
  // A local failure can leave other workers runnable, but cannot authorize a diagnostic audit.
  const abnormal = results.findIndex(
    (result) => result?.error || ![0, 1, 2].includes(result?.status)
  );
  const failed =
    abnormal >= 0
      ? abnormal
      : results.findIndex(
          (result) => result.status !== 0 || result.signal || isInterrupted(result)
        );
  const incomplete = results.some(
    (result) => result?.error || (!result?.signal && !Number.isInteger(result?.status))
  );
  const signal = interruption?.signal ?? results.find((result) => result?.signal)?.signal;
  // Checkpoint and CI forward text and a single exit code. Keep each result in the failure report.
  const stderr =
    failed >= 0 && names.length > 1
      ? names.map((name, index) =>
          index < results.length
            ? describeTestProcess(name, results[index])
            : `[${name}] not run (interrupted)`
        )
      : results.map((result) => result?.stderr);
  return {
    ...results.at(-1),
    ...(signal ? { signal } : {}),
    ...(interruption || incomplete ? { interrupted: true } : {}),
    status: failed < 0 ? 0 : interruption?.status || results[failed]?.status || 1,
    stderr: joinOutput(stderr),
    stdout: joinOutput(results.map((result) => result?.stdout)),
  };
}

export function runTestsInOrder(tests) {
  const results = [];
  const next = () => {
    const { run } = tests[results.length];
    const pending = tests.length === 1 ? run() : runIndependentTest(run);
    return withProcessResult(pending, (result) => {
      results.push(result);
      if (results.length < tests.length && !isInterrupted(result)) return next();
      return combineUnitTestResults(
        tests.map((test) => test.name),
        results
      );
    });
  };
  return next();
}

function terminateChildProcessGroup(child) {
  if (process.platform !== 'win32' && Number.isInteger(child.pid)) {
    try {
      process.kill(-child.pid, 'SIGKILL');
      return;
    } catch (error) {
      if (error?.code !== 'ESRCH') throw error;
    }
  }
  child.kill('SIGKILL');
}

export function runRepoNodeEntryAsync(
  entryPath,
  args,
  {
    cwd,
    env,
    maxBuffer = MAX_CHILD_OUTPUT_BYTES,
    spawnImpl = spawn,
    terminateImpl = terminateChildProcessGroup,
  } = {}
) {
  return new Promise((resolve, reject) => {
    const childEnvironment = { ...process.env };
    for (const [name, value] of Object.entries(env ?? {})) {
      if (value == null) delete childEnvironment[name];
      else childEnvironment[name] = String(value);
    }
    const child = spawnImpl(process.execPath, [fromRelativePath(entryPath), ...args], {
      cwd,
      detached: process.platform !== 'win32',
      env: childEnvironment,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let outputBytes = 0;
    let overflowed = false;
    const appendOutput = (channel, chunk) => {
      if (overflowed) return;
      const chunkBytes = Buffer.byteLength(chunk);
      if (outputBytes + chunkBytes > maxBuffer) {
        overflowed = true;
        terminateImpl(child);
        return;
      }
      outputBytes += chunkBytes;
      if (channel === 'stdout') stdout += chunk;
      else stderr += chunk;
    };
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      appendOutput('stdout', chunk);
    });
    child.stderr.on('data', (chunk) => {
      appendOutput('stderr', chunk);
    });
    child.once('error', (error) => {
      if (!overflowed) reject(error);
    });
    child.once('close', (status, signal) => {
      resolve({
        status: overflowed ? 1 : (status ?? 1),
        ...(overflowed ? { outputOverflow: true } : {}),
        signal,
        stdout,
        stderr: overflowed
          ? `${stderr}${stderr.endsWith('\n') || stderr.length === 0 ? '' : '\n'}` +
            `Harness child output exceeded ${maxBuffer} bytes.\n`
          : stderr,
      });
    });
  });
}

function resolveHarnessWorkerBudget(env = process.env) {
  const configured = Number(env.SNIPTALE_QA_VITEST_MAX_WORKERS ?? 12);
  if (!Number.isInteger(configured) || configured < 1) {
    throw new Error('SNIPTALE_QA_VITEST_MAX_WORKERS must be a positive integer.');
  }
  return configured;
}

export async function runFullHarnessUnitTests({
  cwd,
  env = process.env,
  execute = runRepoNodeEntryAsync,
} = {}) {
  const workerBudget = resolveHarnessWorkerBudget(env);
  const concurrency = Math.min(workerBudget, HARNESS_PARTITIONS.length);
  const maxWorkers = Math.max(1, Math.floor(workerBudget / concurrency));
  const args = createUnitTestArgs({ allowNoTests: false });
  const run = (harnessPartition) =>
    execute(args[0], args.slice(1), {
      cwd,
      env: {
        ...createUnitTestEnv({ harnessPartition, suite: HARNESS_QA_SUITE }),
        SNIPTALE_QA_VITEST_MAX_WORKERS: String(maxWorkers),
      },
    });
  const results = [];
  for (let offset = 0; offset < HARNESS_PARTITIONS.length; offset += concurrency) {
    const wave = HARNESS_PARTITIONS.slice(offset, offset + concurrency);
    const pending = [];
    for (const partition of wave) {
      const result = runIndependentTest(() => run(partition));
      pending.push(result);
      if (isInterrupted(result)) break;
    }
    const completed = await Promise.all(pending);
    results.push(...completed);
    if (completed.some(isInterrupted)) break;
  }
  return combineUnitTestResults(HARNESS_PARTITIONS, results);
}

const EDITOR_TEST_PATH = /^(?:\.\/)?(apps\/editor\/[\w.-]+\.test\.mjs)$/u;
const EDITOR_TEST_ENV = new Set([
  'HOME',
  'PATH',
  'XDG_CACHE_HOME',
  'PLAYWRIGHT_BROWSERS_PATH',
  'LOCALAPPDATA',
  'SYSTEMROOT',
  'USERPROFILE',
  'TMPDIR',
  'TMP',
  'TEMP',
]);

function withProcessResult(result, next) {
  return typeof result?.then === 'function' ? result.then(next) : next(result);
}

function runSelectedEditorTests(files, { cwd, executeNode }) {
  // runCommand merges its environment. Remove inherited clients, credentials and Node hooks.
  const env = Object.fromEntries(
    Object.keys(process.env)
      .filter((name) => !EDITOR_TEST_ENV.has(name.toUpperCase()))
      .map((name) => [name, null])
  );
  const args = ['--test', '--test-concurrency=1', '--test-reporter=tap', ...files];
  const result = executeNode(process.execPath, args, { cwd, env, stdio: 'pipe' });
  return withProcessResult(result, (node) => {
    // Successful process output is otherwise discarded by the focused checkpoint.
    const counts = node.stdout?.match(/^# (?:tests|pass|fail|cancelled|skipped|todo) \d+$/gmu);
    if (counts)
      process.stdout.write('node:test ' + files.join(' ') + '\n' + counts.join('\n') + '\n');
    return node;
  });
}

function splitDirectTests(directFiles, suite) {
  if (suite !== PRODUCT_QA_SUITE) return { vitest: directFiles, editor: [] };
  const editor = new Set();
  const vitest = [];
  for (const file of directFiles) {
    const match = EDITOR_TEST_PATH.exec(file);
    if (match) editor.add(match[1]);
    else vitest.push(file);
  }
  return { vitest, editor: [...editor] };
}

export function runUnitTests({
  localToolsOnly = false,
  coverage = false,
  coverageMode,
  coverageDirectory,
  coverageTargets = [],
  directFiles = [],
  maxWorkers = null,
  pool = null,
  relatedFiles = [],
  requireTests = false,
  suite = PRODUCT_QA_SUITE,
  cwd,
  env = process.env,
  execute = runRepoNodeEntry,
  executeNode = runCommand,
} = {}) {
  const normalizedSuite = normalizeQaSuite(suite);
  const inheritedProductPool =
    normalizedSuite === PRODUCT_QA_SUITE ? env.SNIPTALE_PRODUCT_VITEST_POOL : null;
  const effectivePool = normalizeUnitTestPool(pool ?? inheritedProductPool);
  const focused = directFiles.length > 0 || relatedFiles.length > 0;
  const harnessPartitions = resolveHarnessUnitTestPartitions({
    coverage,
    focused,
    pool: effectivePool,
    suite: normalizedSuite,
  });
  const vitestTests = (args, runVitest = execute) =>
    harnessPartitions.map((harnessPartition) => ({
      name: harnessPartition ?? 'vitest',
      run: () =>
        runVitest(
          args[0],
          coverage && coverageDirectory
            ? [
                ...args.slice(1),
                '--coverage.reportOnFailure=true',
                '--coverage.reportsDirectory=' + coverageDirectory,
              ]
            : args.slice(1),
          {
            cwd,
            env: createUnitTestEnv({
              localToolsOnly,
              coverage,
              coverageMode,
              coverageTargets,
              harnessPartition,
              pool: effectivePool,
              productProjects:
                !focused && effectivePool == null && normalizedSuite === PRODUCT_QA_SUITE,
              suite: normalizedSuite,
            }),
            stdio: 'pipe',
          }
        ),
    }));
  if (directFiles.length > 0) {
    const { vitest, editor } = splitDirectTests(directFiles, normalizedSuite);
    const tests = vitest.length
      ? vitestTests(
          createUnitTestArgs({
            coverage,
            directFiles: vitest,
            maxWorkers,
            pool: effectivePool,
          }),
          requireUnitExecution(execute, { directFiles: vitest })
        )
      : [];
    if (editor.length) {
      tests.push({
        name: 'node:test',
        run: () => runSelectedEditorTests(editor, { cwd, executeNode }),
      });
    }
    return runTestsInOrder(tests);
  }

  const plan = createUnitTestPlan({ relatedFiles, coverage, requireTests });
  const args = createUnitTestArgs({
    allowNoTests: plan.allowNoTests,
    coverage: plan.coverage,
    maxWorkers,
    pool: effectivePool,
    relatedFiles: plan.expandedRelatedFiles,
  });

  const runVitest =
    focused && !plan.allowNoTests
      ? requireUnitExecution(execute, {
          relatedFiles: plan.expandedRelatedFiles,
          suite: normalizedSuite,
        })
      : execute;
  return runTestsInOrder(vitestTests(args, runVitest));
}

if (isExecutedAsScript(import.meta.url)) {
  const argv = process.argv.slice(2);
  const coverage = argv.includes('--coverage');
  const pool = getOptionValue(argv, '--pool');
  const workerOption = getOptionValue(argv, '--maxWorkers');
  const maxWorkers = workerOption == null ? null : Number(workerOption);
  const relatedFiles = parseFilesArgument(argv);
  const suite = getOptionValue(argv, '--suite') ?? PRODUCT_QA_SUITE;
  const result =
    suite === HARNESS_QA_SUITE && !coverage && pool == null && relatedFiles.length === 0
      ? await runFullHarnessUnitTests()
      : runUnitTests({ coverage, maxWorkers, pool, relatedFiles, suite });

  emitCommandResult(result, 'Unit tests passed\n');
}
