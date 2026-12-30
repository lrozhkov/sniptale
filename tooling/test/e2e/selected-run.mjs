import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { isExecutedAsScript } from '../../qa/runtime/process/shared-cli.mjs';
import { acquireBlockingWrapperLock } from '../../qa/runtime/locking/blocking-wrapper-lock.helpers.mjs';
import { createScopedQaContext, HARNESS_QA_SUITE } from '../../qa/composition/scope/qa-scope.mjs';
import { collectCurrentDiffContext } from '../../qa/runtime/scope/current-diff.helpers.mjs';
import { runFormatterWrite } from '../../qa/guards/quality/verify-oxfmt.mjs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { runCommand, runNpm } from '../../qa/runtime/process/shared-process.mjs';
import {
  createFailureStep,
  createOkStep,
  createSkippedStep,
} from '../../qa/composition/checkpoint/focused-qa-results.mjs';
import { timeSyncStep } from '../../qa/runtime/observability/step-timing.helpers.mjs';
import {
  collectSensitiveEnvironmentValues,
  sanitizeBoundedConsoleOutput,
} from '../../qa/runtime/observability/sanitize.mjs';
import {
  resolveRepositoryRegularFile,
  resolveRepositoryWritePath,
  readRepositoryJson,
} from '../../qa/policy/paths/repository-contained-paths.mjs';
import { BUILD_SCRIPTS, E2E_BUILD_DIRS, selectBrowserProfiles } from './local-profiles.mjs';
import {
  LOCAL_ENV,
  browserBuildEnvironment,
  captureProfileBuild,
  prepareTestBuild,
} from './test-build-proof.mjs';
import { acquireHostQaSlot, HOST_QUEUE_TICKET_ENV } from '../../qa/runtime/locking/host-queue.mjs';
import { caseKey, openSelection } from './selected-proof.mjs';
import { assignCases, canDistribute, casesDigest } from './bench/assignment.mjs';
import { benchIdentity } from './bench/transport.mjs';
import { localRuntime, readProgress } from './bench/proof.mjs';

function localEnvironment(home) {
  // runCommand merges overrides into process.env. Clear inherited clients and Node hooks.
  const remove = Object.keys(process.env).filter((key) => !LOCAL_ENV.has(key.toUpperCase()));
  return {
    ...Object.fromEntries(remove.map((key) => [key, null])),
    // Queue membership is transient. Propagate it to local descendants only,
    // separately from the environment hashed for repeatable build inputs.
    [HOST_QUEUE_TICKET_ENV]: process.env[HOST_QUEUE_TICKET_ENV] ?? null,
    HOME: home,
    USERPROFILE: home,
    TMPDIR: '/tmp',
    TMP: '/tmp',
    TEMP: '/tmp',
    npm_config_offline: 'true',
  };
}

function safeOutput(message) {
  return sanitizeBoundedConsoleOutput(message, {
    sensitiveValues: collectSensitiveEnvironmentValues(),
  });
}

function requireProcess(result) {
  if (result.signal || result.interrupted)
    throw Object.assign(new Error('Browser check interrupted'), {
      signal: result.signal,
      interrupted: true,
    });
  if (result.error) throw result.error;
  if (result.status !== 0 || result.outputOverflow) {
    const message = [result.stderr, result.stdout].filter(Boolean).join('\n');
    throw new Error(message || 'Command did not complete successfully.');
  }
}

function collectFailure(errors, label, execute) {
  try {
    execute();
  } catch (error) {
    if (
      error?.interrupted ||
      error?.signal ||
      error?.name === 'AbortError' ||
      ['ABORT_ERR', 'ENOMEM', 'ENFILE', 'EMFILE', 'EAGAIN'].includes(error?.code)
    )
      throw error;
    errors.push(safeOutput(`${label}: ${error.message}`));
  }
}

function buildArtifact(variant, { root, home, buildRunner }) {
  const directory = E2E_BUILD_DIRS[variant];
  const manifest = directory + '/manifest.json';
  const destination = resolveRepositoryWritePath(root, manifest);
  const old = fs.lstatSync(destination, { bigint: true, throwIfNoEntry: false });
  if (old && (!old.isFile() || old.nlink !== 1n))
    throw new Error('Invalid E2E destination ' + directory);
  requireProcess(
    buildRunner(['run', BUILD_SCRIPTS[variant]], {
      cwd: root,
      env: localEnvironment(home),
      stdio: 'pipe',
    })
  );
  const current = fs.lstatSync(resolveRepositoryRegularFile(root, manifest), { bigint: true });
  if (
    (old?.ino === current.ino && old.ctimeNs === current.ctimeNs) ||
    current.nlink !== 1n ||
    readRepositoryJson(root, manifest)?.manifest_version !== 3
  ) {
    throw new Error('Missing or stale E2E artifact ' + directory);
  }
}

function verifyInput(root, file) {
  const full = resolveRepositoryRegularFile(root, file);
  if (fs.lstatSync(full).nlink !== 1) throw new Error('Shared browser input ' + file);
}

function runWave(wave, { root, home, commandRunner }) {
  if (!wave.filter?.startsWith('--test-list=') || (!wave.list && !wave.cases))
    throw new Error('Empty browser case selection');
  const config = wave.config ?? 'playwright.config.ts';
  const reporter = 'tooling/test/e2e/execution-reporter.mjs';
  const report = path.join(
    home,
    (wave.list ? 'list-' + wave.profile : (wave.label ?? wave.profile)) + '.json'
  );
  for (const file of [config, reporter, ...wave.specs]) verifyInput(root, file);
  const argv = [
    'node_modules/playwright/cli.js',
    'test',
    '--config=' + config,
    '--workers=1',
    '--retries=0',
    '--forbid-only',
    '--reporter=list,./' + reporter,
    ...(wave.list ? ['--list'] : []),
    wave.filter,
    '--output=' + path.join(home, 'results-' + wave.profile),
    ...wave.specs.map((file) => '(?:^|/)' + file.replaceAll('.', '\\.') + '$'),
  ];
  const options = {
    cwd: root,
    stdio: 'pipe',
    env: {
      ...localEnvironment(home),
      PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? '.playwright-browsers',
      PLAYWRIGHT_HEADLESS: wave.requiresDisplay ? '0' : '1',
      SNIPTALE_EXTENSION_BUILD_DIR: E2E_BUILD_DIRS[wave.builds.at(-1)] ?? null,
      SNIPTALE_BROWSER_EXECUTION_REPORT: report,
      SNIPTALE_BROWSER_CASES: wave.list ? 'list' : wave.cases,
    },
  };
  const display = wave.requiresDisplay && process.platform === 'linux' && !process.env.DISPLAY;
  const result = display
    ? commandRunner('xvfb-run', ['-a', process.execPath, ...argv], options)
    : commandRunner(process.execPath, argv, options);
  requireProcess(result);
  let files;
  try {
    files = readRepositoryJson(home, path.basename(report));
  } catch {
    throw new Error('Missing Playwright execution report');
  }
  if (wave.list) return files;
  const expected = [...wave.specs].sort();
  if (!isDeepStrictEqual(files, { cases: wave.cases, files: expected }))
    throw new Error('Incomplete Playwright execution');
}

function buildSteps(waves, options, ready) {
  const variants = new Set(waves.flatMap((wave) => wave.builds));
  if (!variants.size) return createSkippedStep('E2E build', 'no local extension artifact required');
  const errors = [];
  for (const variant of variants) {
    collectFailure(errors, BUILD_SCRIPTS[variant], () => {
      const build = () => buildArtifact(variant, options);
      if (variant === 'test') options.retry = prepareTestBuild(options, build);
      else build();
      ready.add(variant);
    });
  }
  if (errors.length)
    return createFailureStep('E2E build', 'artifact build failed', { stderr: errors.join('\n') });
  const reused = options.retry?.reusedFrom;
  const detail = [...ready]
    .map((variant) => (variant === 'test' && reused ? 'test reused from ' + reused : variant))
    .join(', ');
  return reused && variants.size === 1
    ? { ...createSkippedStep('E2E build', detail), skipReasonId: 'fresh-proof-reused' }
    : createOkStep('E2E build', detail);
}

function benchContext() {
  return createScopedQaContext(collectCurrentDiffContext(), { suite: HARNESS_QA_SUITE });
}

const BASE = 'tooling/test/e2e/';
const USAGE =
  'Expected [--prepare-bench|--send-bench] --case tooling/test/e2e/...spec.ts ' +
  '"exact title" [--case file "suite › title"...]';

export function parseSelection(argv) {
  const early = ['--prepare-bench', '--send-bench'].includes(argv[0]);
  const mode = early ? argv[0] : 'run';
  const args = argv.slice(early ? 1 : 0);
  if (!args.length || args.length % 3 || (early && args.length !== 3)) throw new Error(USAGE);
  const selection = [];
  for (let i = 0; i < args.length; i += 3) {
    const [flag, file, title] = args.slice(i, i + 3);
    const segments = file.slice(BASE.length).split('/');
    const name = segments.pop();
    if (
      flag !== '--case' ||
      !file.startsWith(BASE) ||
      !segments.length ||
      segments.some((part) => !/^[a-z0-9_-]+$/u.test(part)) ||
      !/^[a-z0-9_-]+\.spec\.ts$/u.test(name) ||
      /[\r\n\0]/u.test(title) ||
      title.split(' › ').some((part) => !part || part !== part.trim() || part.includes('›'))
    )
      throw new Error(USAGE);
    const [wave] = selectBrowserProfiles([file]).waves;
    if (!wave || (early && !canDistribute(wave)))
      throw new Error('Unsupported local browser selection ' + file);
    if (selection.some((item) => item.file === file && item.title === title))
      throw new Error('Duplicate browser case');
    selection.push({ file, title, profile: wave.profile });
  }
  return { mode, selection };
}

// Playwright also matches a describe prefix. Confirm one exact, runnable leaf per
// request before starting any browser. The reporter checks these same IDs at exit.
export function matchCases(selection, rows) {
  if (
    !Array.isArray(rows) ||
    !selection.length ||
    rows.length !== selection.length ||
    new Set(rows.map((row) => row.id)).size !== rows.length
  )
    throw new Error('Unexpected browser inventory');
  return selection.map((item) => {
    const matches = rows.filter((row) => row.file === item.file && row.title === item.title);
    if (
      matches.length !== 1 ||
      matches[0].expected !== 'passed' ||
      !/^[a-f0-9]{20}-[a-f0-9]{20}$/u.test(matches[0].id)
    )
      throw new Error('Missing, skipped or ambiguous case ' + item.file + ' › ' + item.title);
    return matches[0];
  });
}

function listSelectedCases(requests, options) {
  const filter = filterFor(options.home, requests);
  return matchCases(requests, runWave({ ...waveFor(requests), list: true, filter }, options));
}

function waveFor(items) {
  const [wave] = selectBrowserProfiles(items.map((item) => item.file)).waves;
  return wave;
}

function filterFor(home, items) {
  const list = path.join(home, randomUUID() + '.txt');
  fs.writeFileSync(
    list,
    items.map(({ file, title }) => file.slice(BASE.length) + ' › ' + title + '\n').join(''),
    { flag: 'wx', mode: 0o600 }
  );
  return '--test-list=' + list;
}

// At most one case per side in a job. A failed side never invalidates a
// successful sibling, and retrying an assignment cannot widen its selection.
function jobsFor(wave, rows, identity) {
  if (!identity || !canDistribute(wave)) return rows.map((row) => [row]);
  const { windows, linux } = assignCases(wave, rows);
  return Array.from({ length: Math.max(windows.length, linux.length) }, (_, i) =>
    [windows[i], linux[i]].filter(Boolean)
  );
}

function confirmSnapshot(ledger, options, identity) {
  if (
    openSelection(benchContext()).snapshot !== ledger.snapshot ||
    !isDeepStrictEqual(browserBuildEnvironment(), options.environment) ||
    (identity && !isDeepStrictEqual(identity, benchIdentity()))
  )
    throw new Error('Browser inputs changed');
}

async function runJob({ rows, profile, options, ledger, identity, build, capture, mode }) {
  const selection = rows.map(({ file, title }) => ({ file, title, profile }));
  const wave = waveFor(selection);
  const distributed = identity && canDistribute(wave);
  const { dispatch } = await import('./bench/dispatch.mjs');
  const input = {
    wave,
    identity,
    runWave,
    build,
    options: { ...options, inventory: rows, selection },
  };
  if (mode === '--prepare-bench') {
    const plan = await dispatch({ ...input, prepareOnly: true });
    if (!plan) throw new Error('No matching early assignment');
    confirmSnapshot(ledger, options);
    console.log('Prepared only', plan);
    return [];
  }
  confirmSnapshot(ledger, options);
  const runtime = localRuntime(profile);
  const records = selection.map((item, i) => ({
    ...item,
    id: rows[i].id,
    runtime,
    build,
    producerRunId: options.testBuild.producerRunId,
  }));
  ledger.save(records.map((record) => ({ ...record, status: 'pending' })));
  const result = distributed && (await dispatch({ ...input, scheduled: async () => [] }));
  if (!result) {
    if (rows.length !== 1) throw new Error('Unexpected local assignment');
    runWave({ ...wave, cases: casesDigest(rows), filter: filterFor(options.home, rows) }, options);
  } else console.log(result.detail);
  confirmSnapshot(ledger, options);
  if (
    !isDeepStrictEqual(capture(), build) ||
    localRuntime(profile) !== runtime ||
    (distributed && !isDeepStrictEqual(identity, benchIdentity()))
  )
    throw new Error('Case inputs changed during execution');
  const outcomes = records.map((record) => {
    const evidence = result?.evidence;
    const part = evidence?.portable.includes(record.id) ? 'portable' : 'linux';
    const platform = evidence ? evidence.completed[part]?.platform : process.platform;
    return {
      ...record,
      status: platform ? 'passed' : 'failed',
      platform,
      identity: platform === 'win32' && distributed ? identity : null,
    };
  });
  ledger.save(outcomes);
  for (const entry of outcomes)
    console.log(entry.status, entry.platform, entry.file, entry.title, entry.id);
  return result?.errors ?? [];
}

async function sendCase(options, ledger, wave, identity, selection) {
  const { sendPrepared } = await import('./bench/dispatch.mjs');
  const saved = readProgress();
  if (!isDeepStrictEqual(saved?.binding.selection, selection))
    throw new Error('No matching prepared case');
  const [row] = matchCases(selection, saved.completed.prepared?.windows);
  const record = {
    ...selection[0],
    id: row.id,
    build: saved.binding.build,
    runtime: saved.binding.localRuntime,
    producerRunId: options.testBuild.producerRunId,
    identity,
    platform: 'win32',
  };
  let started = false;
  let result;
  try {
    result = await sendPrepared(
      { ...options, selection },
      wave,
      identity,
      () => {
        confirmSnapshot(ledger, options, identity);
        return options.candidate;
      },
      () => {
        ledger.save([{ ...record, status: 'pending' }]);
        started = true;
      }
    );
    confirmSnapshot(ledger, options, identity);
  } catch (error) {
    if (started) ledger.save([{ ...record, status: 'failed' }]);
    throw error;
  }
  ledger.save([{ ...record, status: 'passed' }]);
  console.log('Verified Windows case', row.id, result);
}

// Only a confirmed inventory creates obligations. Record all its cases before the
// first build, so a failed prerequisite or interruption cannot disappear behind a sibling.
function startSelection(ledger, plans, producerRunId) {
  const requests = plans.flatMap(({ wave, jobs }) =>
    jobs.flat().map(({ file, title, id }) => ({
      file,
      title,
      id,
      profile: wave.profile,
      producerRunId,
      status: 'pending',
    }))
  );
  ledger.save(requests);
  return () => {
    const unfinished = requests
      .map((item) => ledger.entries[caseKey(item)])
      .filter((entry) => entry.status === 'pending');
    if (unfinished.length) ledger.save(unfinished.map((entry) => ({ ...entry, status: 'failed' })));
  };
}

export async function executeSelection({ mode, selection }, producerRunId) {
  // The transport only accepts these private roots, independent of TMPDIR.
  const home = fs.mkdtempSync('/tmp/sniptale-playwright-');
  let finish;
  try {
    const root = process.cwd();
    const context = benchContext();
    const ledger = openSelection(context);
    const pending = selection.filter((item) => {
      verifyInput(root, item.file);
      const entry = ledger.entries[caseKey(item)];
      if (!ledger.valid(entry)) return true;
      console.log('Verified, reused', item.file, item.title, entry.id);
      return false;
    });
    if (!pending.length) return;
    const waves = selectBrowserProfiles(pending.map((item) => item.file)).waves.filter(
      (wave) => wave.profile !== 'release'
    );
    const identity = waves.some(canDistribute) ? benchIdentity() : null;
    if (mode !== 'run' && !identity) throw new Error('Missing bench profile');
    const priorBuild = Object.values(ledger.entries).find(
      (item) => item.build && ['test', 'smoke'].includes(item.profile)
    )?.build;
    const options = {
      root,
      home,
      commandRunner: runCommand,
      buildRunner: runNpm,
      environment: browserBuildEnvironment(),
      candidate: context.allFingerprint,
      testBuild: {
        producerRunId,
        readPrevious: () => {
          const previous = readProgress()?.binding;
          if (previous?.candidate === context.allFingerprint) return previous.build;
          return priorBuild;
        },
      },
    };
    if (mode === '--send-bench')
      return await sendCase(options, ledger, waves[0], identity, pending);
    const plans = waves.map((wave) => {
      const requests = pending.filter((item) => item.profile === wave.profile);
      const rows = listSelectedCases(requests, options);
      return { wave, jobs: jobsFor(wave, rows, identity) };
    });
    if (!plans.length) throw new Error('No explicit browser case selected');
    confirmSnapshot(ledger, options);
    if (mode === 'run') finish = startSelection(ledger, plans, producerRunId);
    const ready = new Set();
    const step = timeSyncStep(() => buildSteps(waves, options, ready));
    console.log('E2E build', step.status, step.durationMs, step.detail);
    const errors = step.status === 'failed' ? [step.stderr] : [];
    for (const { wave, jobs } of plans) {
      if (wave.builds.some((variant) => !ready.has(variant))) continue;
      const profile = wave.profile;
      const capture = () =>
        wave.builds.includes('test')
          ? options.retry?.capture()
          : captureProfileBuild(profile, options.candidate, options.environment, producerRunId);
      const build = capture();
      if (!build) throw new Error('Cannot bind explicit browser cases to a verified build');
      for (const rows of jobs) {
        const privateHome = fs.mkdtempSync('/tmp/sniptale-playwright-');
        try {
          const failures = await runJob({
            rows,
            profile,
            options: { ...options, home: privateHome },
            ledger,
            identity,
            build,
            capture,
            mode,
          });
          errors.push(...failures.map((error) => error.message));
        } catch (error) {
          collectFailure(errors, 'explicit case', () => {
            throw error;
          });
        } finally {
          fs.rmSync(privateHome, { force: true, recursive: true });
        }
      }
    }
    if (errors.length) throw new Error(errors.join('\n'));
  } finally {
    try {
      finish?.();
    } finally {
      fs.rmSync(home, { force: true, recursive: true });
    }
  }
}

export async function runSelectedCommand(argv) {
  const previous = process.env[HOST_QUEUE_TICKET_ENV];
  let lock;
  let slot;
  try {
    if (process.env.CI) throw new Error('Local browser selection is unavailable in CI');
    const request = parseSelection(argv);
    const runId = randomUUID();
    lock = acquireBlockingWrapperLock('qa:e2e:case', { runId });
    if (request.mode === 'run')
      slot = await acquireHostQaSlot('qa:e2e:case', {
        runId,
        onWaiting: ({ position }) => console.log('Waiting for local QA slot', position),
      });
    if (slot?.ticketName) process.env[HOST_QUEUE_TICKET_ENV] = slot.ticketName;
    if (request.mode !== '--send-bench') runFormatterWrite(benchContext().allExistingTargetFiles);
    await executeSelection(request, runId);
  } finally {
    if (previous === undefined) delete process.env[HOST_QUEUE_TICKET_ENV];
    else process.env[HOST_QUEUE_TICKET_ENV] = previous;
    try {
      slot?.release();
    } finally {
      lock?.release();
    }
  }
}

if (isExecutedAsScript(import.meta.url)) {
  try {
    await runSelectedCommand(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(safeOutput(error.message) + '\n');
    process.exitCode = 1;
  }
}
