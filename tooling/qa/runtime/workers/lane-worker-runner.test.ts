import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

import { expect, it, vi } from 'vitest';

import { runQaLaneWorker } from './lane-worker-runner.mjs';

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  if (process.platform !== 'linux') return true;
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const closeParen = stat.lastIndexOf(')');
    const state =
      closeParen >= 0
        ? stat
            .slice(closeParen + 2)
            .trim()
            .split(/\s+/u)[0]
        : '';
    return state !== 'Z' && state !== 'X';
  } catch {
    return false;
  }
}

it('limits Go parallelism only inside the selected worker process', async () => {
  const inherited = process.env.GOMAXPROCS;
  vi.stubEnv('GOMAXPROCS', '3');
  try {
    function run(singleThreadedGo: boolean) {
      return runQaLaneWorker({
        label: 'Go concurrency fixture',
        memoryMiB: 256,
        singleThreadedGo,
        resultParser: (value) => value,
        workerData: null,
        workerArguments: ['go-parallelism'],
        workerUrl: new URL('./lane-worker-process.fixture.mjs', import.meta.url),
      });
    }
    await expect(run(true)).resolves.toBe('1');
    await expect(run(false)).resolves.toBe('3');
    expect(process.env.GOMAXPROCS).toBe('3');
  } finally {
    vi.unstubAllEnvs();
  }
  expect(process.env.GOMAXPROCS).toBe(inherited);
});

it('rejects a clean worker exit that never publishes a result', async () => {
  await expect(
    runQaLaneWorker({
      label: 'empty QA worker',
      memoryMiB: 256,
      resultParser: (value) => value,
      workerData: null,
      workerArguments: ['exit'],
      workerUrl: new URL('./lane-worker-process.fixture.mjs', import.meta.url),
    })
  ).rejects.toThrow('empty QA worker exited without a result (code 0, signal none)');
});

it('escalates and awaits a SIGTERM-resistant lane process group before rejecting an abort', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-lane-process-'));
  const pidFile = path.join(root, 'child.pid');
  const cancellation = new AbortController();
  const result = runQaLaneWorker({
    label: 'cancelled QA worker',
    memoryMiB: 256,
    resultParser: (value) => value,
    signal: cancellation.signal,
    workerArguments: ['spawn-child'],
    workerData: { pidFile },
    workerUrl: new URL('./lane-worker-process.fixture.mjs', import.meta.url),
  });

  await vi.waitFor(() => expect(fs.existsSync(pidFile)).toBe(true));
  const childPid = Number(fs.readFileSync(pidFile, 'utf8'));
  cancellation.abort(new Error('stop lane'));
  await expect(result).rejects.toThrow('stop lane');
  await vi.waitFor(() => expect(isProcessAlive(childPid)).toBe(false));
  fs.rmSync(root, { recursive: true, force: true });
}, 10_000);

it('cleans up resistant descendants after a lane parent exits without a result', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-lane-process-exit-'));
  const pidFile = path.join(root, 'child.pid');
  const result = runQaLaneWorker({
    label: 'exited QA worker',
    memoryMiB: 256,
    resultParser: (value) => value,
    workerArguments: ['spawn-child-then-exit'],
    workerData: { pidFile },
    workerUrl: new URL('./lane-worker-process.fixture.mjs', import.meta.url),
  });

  await vi.waitFor(() => expect(fs.existsSync(pidFile)).toBe(true));
  const childPid = Number(fs.readFileSync(pidFile, 'utf8'));
  await expect(result).rejects.toThrow('exited QA worker exited without a result (code 7');
  await vi.waitFor(() => expect(isProcessAlive(childPid)).toBe(false));
  fs.rmSync(root, { recursive: true, force: true });
}, 10_000);

it.skipIf(process.platform !== 'linux')(
  'still terminates a resistant descendant when proc stat is temporarily unreadable',
  async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-lane-proc-denied-'));
    const pidFile = path.join(root, 'child.pid');
    const readFileSync = fs.readFileSync;
    let denied = false;
    const procRead = vi.spyOn(fs, 'readFileSync').mockImplementation((file, options) => {
      if (!denied && typeof file === 'string' && fs.existsSync(pidFile)) {
        const pid = readFileSync(pidFile, 'utf8');
        if (file === `/proc/${pid}/stat`) {
          denied = true;
          throw Object.assign(new Error('Permission denied'), { code: 'EACCES' });
        }
      }
      return readFileSync(file, options);
    });
    try {
      await expect(
        runQaLaneWorker({
          label: 'worker with unreadable descendant stat',
          memoryMiB: 256,
          resultParser: (value) => value,
          workerArguments: ['spawn-child-then-exit'],
          workerData: { pidFile },
          workerUrl: new URL('./lane-worker-process.fixture.mjs', import.meta.url),
        })
      ).rejects.toThrow('exited without a result');
      expect(denied).toBe(true);
      expect(isProcessAlive(Number(readFileSync(pidFile, 'utf8')))).toBe(false);
    } finally {
      procRead.mockRestore();
      if (fs.existsSync(pidFile)) {
        const pid = Number(readFileSync(pidFile, 'utf8'));
        if (isProcessAlive(pid)) process.kill(pid, 'SIGKILL');
      }
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
  10_000
);

it('kills the detached lane process group when the orchestrator exits', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-lane-orchestrator-exit-'));
  const pidFile = path.join(root, 'child.pid');
  const fixture = fileURLToPath(new URL('./lane-worker-parent-exit.fixture.mjs', import.meta.url));
  const orchestrator = spawn(process.execPath, [fixture, pidFile], { stdio: 'ignore' });

  await vi.waitFor(() => expect(fs.existsSync(pidFile)).toBe(true));
  const childPid = Number(fs.readFileSync(pidFile, 'utf8'));
  orchestrator.kill('SIGTERM');
  await once(orchestrator, 'exit');

  await vi.waitFor(() => expect(isProcessAlive(childPid)).toBe(false));
  fs.rmSync(root, { recursive: true, force: true });
}, 10_000);
