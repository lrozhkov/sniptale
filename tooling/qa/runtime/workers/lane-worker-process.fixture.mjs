import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { postQaLaneWorkerResult } from './lane-worker-entry.mjs';

const mode = process.argv[2];

if (mode === 'go-parallelism') {
  await postQaLaneWorkerResult(
    () => process.env.GOMAXPROCS,
    () => null
  );
}

if (mode === 'malformed') {
  process.once('message', () => process.send({ ok: true, extra: true }));
}

if (
  mode === 'crash' ||
  mode === 'crash-bootstrap' ||
  mode === 'timeout' ||
  mode === 'resource' ||
  mode === 'assertion' ||
  mode === 'signal' ||
  mode === 'lost-ipc' ||
  mode === 'invalid' ||
  mode === 'unknown'
) {
  if (mode === 'crash-bootstrap') process.exit(1);
  await postQaLaneWorkerResult(
    () => {
      if (mode === 'crash') process.exit(1);
      if (mode === 'signal') process.kill(process.pid, 'SIGKILL');
      if (mode === 'lost-ipc') process.disconnect();
      if (mode === 'unknown') throw new Error('ordinary unknown error');
      const code =
        mode === 'resource' ? 'ENOMEM' : mode === 'assertion' ? 'ERR_ASSERTION' : 'ETIMEDOUT';
      throw Object.assign(new Error('untrusted worker output'), { code });
    },
    () => {
      if (mode === 'invalid')
        throw Object.assign(new Error('input validation failed'), { code: 'ETIMEDOUT' });
      return null;
    }
  );
}
const RESISTANT_CHILD_SOURCE = [
  "process.on('SIGTERM', () => {});",
  "process.send?.('ready');",
  'setInterval(() => {}, 1000);',
].join('');

if (mode === 'spawn-child' || mode === 'spawn-child-then-exit') {
  process.once('message', ({ pidFile }) => {
    const child = spawn(process.execPath, ['-e', RESISTANT_CHILD_SOURCE], {
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    child.once('message', () => {
      fs.writeFileSync(pidFile, String(child.pid));
      if (mode === 'spawn-child-then-exit') process.exit(7);
    });
    setInterval(() => {}, 1000);
  });
}
