import fs from 'node:fs';
import { fork, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { LocalLaneFailure, parseQaWorkerMessage } from './lane-worker-contract.mjs';
import {
  currentTimelineActivityId,
  recordTimelineTransition,
  updateTimelineExecutionProfile,
} from '../observability/timeline-context.mjs';

const GRACEFUL_TERMINATION_MS = 1000;
const FORCED_TERMINATION_MS = 5000;
const PROCESS_GROUP_POLL_MS = 25;

function cancellationError(signal, label) {
  return signal?.reason instanceof Error ? signal.reason : new Error(`${label} was cancelled.`);
}

function hasExited(child) {
  return child.exitCode != null || child.signalCode != null;
}

function waitForExit(child, timeoutMs) {
  if (hasExited(child)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timeout = setTimeout(() => {
      child.removeListener('exit', onExit);
      resolve(false);
    }, timeoutMs);
    function onExit() {
      clearTimeout(timeout);
      resolve(true);
    }
    child.once('exit', onExit);
  });
}

function readLinuxProcessStat(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const closeParen = stat.lastIndexOf(')');
    if (closeParen < 0) return { state: 'unknown' };
    const fields = stat
      .slice(closeParen + 2)
      .trim()
      .split(/\s+/u);
    const pgid = Number(fields[2]);
    if (!fields[0] || !Number.isSafeInteger(pgid)) return { state: 'unknown' };
    return { state: fields[0], pgid };
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ESRCH') return null;
    return { state: 'unknown' };
  }
}

function hasLiveLinuxProcessGroup(pgid) {
  let entries;
  try {
    entries = fs.readdirSync('/proc');
  } catch {
    return true;
  }
  for (const entry of entries) {
    if (!/^\d+$/u.test(entry)) continue;
    const info = readLinuxProcessStat(entry);
    // Signal zero found the group. An unreadable stat cannot rule out a live member.
    if (info?.state === 'unknown') return true;
    if (info && info.pgid === pgid && info.state !== 'Z' && info.state !== 'X') {
      return true;
    }
  }
  return false;
}

function hasPosixProcessGroup(pid) {
  try {
    process.kill(-pid, 0);
  } catch (error) {
    if (error?.code === 'ESRCH') return false;
    throw error;
  }
  return process.platform === 'linux' ? hasLiveLinuxProcessGroup(pid) : true;
}

function waitForPosixProcessGroupExit(pid, timeoutMs) {
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    function poll() {
      try {
        if (!hasPosixProcessGroup(pid)) {
          resolve(true);
          return;
        }
      } catch (error) {
        reject(error);
        return;
      }
      if (Date.now() - startedAt >= timeoutMs) {
        resolve(false);
        return;
      }
      setTimeout(poll, PROCESS_GROUP_POLL_MS);
    }
    poll();
  });
}

function runWindowsTreeKill(pid) {
  return new Promise((resolve) => {
    const killer = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
    killer.once('error', () => resolve());
    killer.once('exit', () => resolve());
  });
}

function signalProcessTree(child, signal) {
  if (!child.pid || (process.platform === 'win32' && hasExited(child))) return;
  try {
    if (process.platform === 'win32') child.kill(signal);
    else process.kill(-child.pid, signal);
  } catch (error) {
    if (error?.code !== 'ESRCH') throw error;
  }
}

function forceTerminateProcessTreeOnExit(child) {
  if (!child.pid) return;
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      process.kill(-child.pid, 'SIGKILL');
    }
  } catch (error) {
    if (error?.code !== 'ESRCH') throw error;
  }
}

async function terminateProcessTree(child) {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    await runWindowsTreeKill(child.pid);
    await waitForExit(child, FORCED_TERMINATION_MS);
    return;
  }
  if (!hasPosixProcessGroup(child.pid)) return;
  signalProcessTree(child, 'SIGTERM');
  if (await waitForPosixProcessGroupExit(child.pid, GRACEFUL_TERMINATION_MS)) return;
  signalProcessTree(child, 'SIGKILL');
  if (!(await waitForPosixProcessGroupExit(child.pid, FORCED_TERMINATION_MS))) {
    throw new Error(`QA lane process group ${child.pid} did not terminate.`);
  }
}

function createExecArgv(memoryMiB) {
  return [
    ...process.execArgv.filter(
      (argument) =>
        !argument.startsWith('--input-type') && !argument.startsWith('--max-old-space-size')
    ),
    `--max-old-space-size=${Math.max(256, memoryMiB - 128)}`,
  ];
}

export function runQaLaneWorker({
  label,
  memoryMiB,
  resultParser,
  signal,
  singleThreadedGo = false,
  workerArguments = [],
  workerData,
  workerUrl,
}) {
  if (typeof resultParser !== 'function') {
    throw new Error(`${label} requires a result parser.`);
  }
  return new Promise((resolve, reject) => {
    const laneActivityId = currentTimelineActivityId();
    const bootstrapActivityId = laneActivityId ? `${laneActivityId}.worker-bootstrap` : null;
    if (bootstrapActivityId) {
      recordTimelineTransition({
        activityId: bootstrapActivityId,
        kind: 'worker-bootstrap',
        state: 'queued',
      });
      recordTimelineTransition({
        activityId: bootstrapActivityId,
        kind: 'worker-bootstrap',
        state: 'started',
      });
    }
    const child = fork(fileURLToPath(workerUrl), workerArguments, {
      detached: process.platform !== 'win32',
      env: {
        ...process.env,
        SNIPTALE_QA_LANE_PROCESS: '1',
        ...(singleThreadedGo ? { GOMAXPROCS: '1' } : {}),
      },
      execArgv: createExecArgv(memoryMiB),
      serialization: 'advanced',
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    });
    if (laneActivityId && child.pid) {
      updateTimelineExecutionProfile(laneActivityId, {
        pid: child.pid,
        workerId: `process-${child.pid}`,
      });
    }
    let settlementStarted = false;

    const removeAbortListener = () => signal?.removeEventListener('abort', onAbort);
    const onParentExit = () => forceTerminateProcessTreeOnExit(child);
    const removeParentExitListener = () => process.removeListener('exit', onParentExit);
    const finish = (callback) => {
      if (settlementStarted) return;
      settlementStarted = true;
      removeAbortListener();
      void terminateProcessTree(child).then(
        () => {
          removeParentExitListener();
          callback();
        },
        (error) => {
          removeParentExitListener();
          reject(error);
        }
      );
    };
    const finishRejected = (error) => finish(() => reject(error));
    function onAbort() {
      finishRejected(cancellationError(signal, label));
    }

    let running = false;
    child.on('message', (message) => {
      if (settlementStarted) return;
      try {
        const envelope = parseQaWorkerMessage(message, running, label);
        if (envelope.running) {
          running = true;
          return;
        }
        const value = resultParser(envelope.value);
        finish(() => resolve(value));
      } catch (error) {
        finishRejected(error);
      }
    });
    child.once('error', finishRejected);
    child.once('exit', (exitCode, exitSignal) => {
      if (settlementStarted) return;
      // A signal (including a possible OOM kill), bootstrap failure or unknown
      // exit is fatal. Windows cannot verify an exited parent's process tree.
      const isolated =
        running &&
        !signal?.aborted &&
        process.platform !== 'win32' &&
        exitSignal === null &&
        (exitCode === 0 || exitCode === 1 || exitCode === 124);
      const reason = `exited without a result (code ${exitCode ?? 'null'}, signal ${exitSignal ?? 'none'}).`;
      finishRejected(isolated ? new LocalLaneFailure(reason) : new Error(`${label} ${reason}`));
    });
    process.once('exit', onParentExit);
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) onAbort();
    else {
      child.send(workerData, (error) => {
        if (error) {
          if (bootstrapActivityId) {
            recordTimelineTransition({
              activityId: bootstrapActivityId,
              kind: 'worker-bootstrap',
              state: 'failed',
            });
          }
          finishRejected(error);
          return;
        }
        if (bootstrapActivityId) {
          recordTimelineTransition({
            activityId: bootstrapActivityId,
            kind: 'worker-bootstrap',
            state: 'completed',
            executionProfile: {
              cpuTokens: null,
              memoryMiB,
              workers: 1,
              pid: child.pid ?? null,
              workerId: child.pid ? `process-${child.pid}` : null,
            },
          });
        }
      });
    }
  });
}
