import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { isBlockingQaStep } from '../../../qa/composition/catalog/contract.mjs';
import { createSkippedStep } from '../../../qa/composition/checkpoint/focused-qa-results.mjs';
import { assignCases, casesDigest } from './assignment.mjs';
import { packageAssignment, retainPacket, restorePacket, releasePacket } from './artifact.mjs';
import { browserProgress, localRuntime, readProgress } from './proof.mjs';
import { matchesTestBuild } from '../test-build-proof.mjs';
import { benchIdentity, runOnBench } from './transport.mjs';

function partition(wave, rows, filter, label) {
  return {
    ...wave,
    specs: [...new Set(rows.map((row) => row.file))],
    cases: casesDigest(rows),
    filter,
    label,
  };
}

function reusableStep({ label }) {
  return {
    ...createSkippedStep(label, 'same verified harness assignment'),
    skipReasonId: 'fresh-proof-reused',
  };
}

// Work is indivisible until a complete reporter/exit pair confirms the assigned IDs.
// Remote failure after dispatch is never an instruction to run those cases locally.
export async function executePartitions({ job, scheduled, local, remote, progress }) {
  const { completed, record } = progress;
  const reused = Object.keys(completed).filter((part) => part !== 'prepared');
  const started = Date.now();
  const outstanding = !completed.portable && remote();
  const pending = Promise.resolve(outstanding)
    .then(
      (result) => {
        if (result) record('portable', { ...result, platform: 'win32' });
        return null;
      },
      (error) => error
    )
    .catch((error) => error);
  let steps;
  let localFailure;
  let linuxBrowserStart;
  try {
    steps = completed.scheduled ? completed.scheduled.map(reusableStep) : await scheduled();
    if (!completed.scheduled && !steps.some(isBlockingQaStep))
      record(
        'scheduled',
        steps.map(({ label }) => ({ label }))
      );
    if (job.linux.length && !completed.linux) {
      linuxBrowserStart = Date.now();
      local('linux');
      record('linux', { platform: 'linux' });
    }
  } catch (error) {
    localFailure = error;
  }
  const linuxEnd = Date.now();
  const remoteFailure = await pending;
  if (!steps || localFailure?.interrupted || localFailure?.signal) throw localFailure;
  if (!completed.portable && !remoteFailure) {
    // The pinned transport reported unavailable before sending a job.
    try {
      local('portable');
      record('portable', { platform: 'linux' });
    } catch (error) {
      if (error?.interrupted || error?.signal) throw error;
      localFailure = new Error([localFailure?.message, error.message].filter(Boolean).join('\n'));
    }
  }
  const errors = [localFailure, remoteFailure].filter(Boolean);
  return { steps, errors, reused, started, linuxBrowserStart, linuxEnd };
}

// The operator can prepare under a bounded build slot and release it before the lab slot.
// This path cannot call a local scheduler, run a Linux fallback or issue harness state.
export async function sendPrepared(options, wave, identity, currentCandidate, beforeSend) {
  const saved = readProgress();
  const binding = saved?.binding;
  const windows = saved?.completed.prepared?.windows;
  const check = () => {
    if (
      !binding ||
      !windows?.length ||
      !isDeepStrictEqual(identity, binding.identity) ||
      !isDeepStrictEqual(wave.specs, binding.files) ||
      !isDeepStrictEqual(options.selection, binding.selection) ||
      binding.packet?.cases !== casesDigest(windows) ||
      localRuntime() !== binding.localRuntime ||
      !matchesTestBuild(binding.build, binding.candidate, options.environment) ||
      currentCandidate() !== binding.candidate
    )
      throw new Error('No matching prepared Windows assignment');
  };
  check();
  if (saved.completed.portable?.platform === 'win32') return { reused: true };
  restorePacket(options.home, binding.packet);
  beforeSend?.();
  const result = await runOnBench(options.home, binding.packet, windows);
  if (!result) throw new Error('Unavailable bench. No early fallback.');
  check();
  browserProgress(binding).record('portable', { ...result, platform: 'win32' });
  releasePacket();
  return { ...result, count: windows.length, uploadMs: result.uploaded - result.uploadStarted };
}

export async function dispatch({
  options,
  wave,
  identity,
  runWave,
  scheduled,
  build,
  prepareOnly,
}) {
  const inventory = options.inventory ?? runWave({ ...wave, list: true }, options);
  const job = assignCases(wave, inventory);
  if (!job.windows.length) return null;
  const packStart = Date.now();
  const assignment = {
    identity,
    build,
    candidate: options.candidate,
    linux: casesDigest(job.linux),
    files: wave.specs,
    ...(options.selection ? { selection: options.selection } : {}),
    platform: process.platform,
    arch: process.arch,
    localRuntime: localRuntime(),
  };
  const existing = readProgress();
  const previous = existing?.binding.packet;
  const matched =
    existing?.completed.portable &&
    previous.cases === casesDigest(job.windows) &&
    isDeepStrictEqual(existing.binding, { ...assignment, packet: previous });
  const packet = matched ? previous : packageAssignment(options, job);
  const packageMs = Date.now() - packStart;
  if (packet.output !== build.output) throw new Error('Packaged build differs from tested build');
  const binding = { ...assignment, packet };
  if (!isDeepStrictEqual(build, options.retry.capture())) throw new Error('Changed test package');
  const progress = browserProgress(binding);
  if (prepareOnly) {
    if (matched) return { reused: true };
    retainPacket(options.home);
    progress.record('prepared', { windows: job.windows, packageMs });
    return {
      packageMs,
      bytes: packet.bytes,
      output: packet.output,
      cases: packet.cases,
      windows: job.windows.length,
      linux: job.linux.length,
    };
  }
  const file = path.join(options.home, 'cases.txt');
  fs.writeFileSync(file, job.list, { flag: 'wx', mode: 0o600 });
  const localFile = path.join(options.home, 'linux-cases.txt');
  if (job.linux.length)
    fs.writeFileSync(
      localFile,
      job.linux
        .map((row) => row.file.slice('tooling/test/e2e/'.length) + ' › ' + row.title)
        .join('\n') + '\n',
      { flag: 'wx', mode: 0o600 }
    );
  const result = await executePartitions({
    job,
    scheduled,
    progress,
    remote: async () => {
      const result = await runOnBench(options.home, packet, job.windows);
      if (result && !isDeepStrictEqual(identity, benchIdentity()))
        throw new Error('Bench inputs changed during execution');
      return result;
    },
    local: (part) =>
      runWave(
        part === 'linux'
          ? partition(wave, job.linux, '--test-list=' + localFile, part)
          : partition(wave, job.windows, '--test-list=' + file, part),
        options
      ),
  });
  const { completed } = progress;
  const portable = completed.portable;
  if (portable && completed.prepared) releasePacket();
  const details = [
    'test ' + wave.specs.join(' '),
    'linux=' + job.linux.length,
    (portable?.platform ?? 'unconfirmed') + '-portable=' + job.windows.length,
    'linux IDs=' + binding.linux,
    'portable IDs=' + packet.cases,
    'reused=' + result.reused.join(','),
    'packageMs=' + packageMs,
    'linuxBrowserStart=' + (result.linuxBrowserStart ?? 'none'),
    'local=' + result.started + '..' + result.linuxEnd,
  ];
  if (portable?.nonce)
    details.push(
      'q-' + portable.nonce,
      'browserMs=' + portable.durationMs,
      'uploadMs=' + (portable.uploaded - portable.uploadStarted),
      'ack=' + portable.received
    );
  if (
    !isDeepStrictEqual(build, options.retry.capture()) ||
    binding.localRuntime !== localRuntime()
  ) {
    progress.invalidate();
    result.errors.push(new Error('Test inputs changed'));
  }
  return {
    ...result,
    detail: details.join('; '),
    evidence: {
      binding,
      completed,
      timing: {
        packageMs,
        start: result.started,
        linuxBrowserStart: result.linuxBrowserStart,
        linuxEnd: result.linuxEnd,
      },
      linux: job.linux.map((row) => row.id),
      portable: job.windows.map((row) => row.id),
    },
  };
}
