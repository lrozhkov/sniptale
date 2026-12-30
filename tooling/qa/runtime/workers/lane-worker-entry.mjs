function serializeError(error) {
  if (error instanceof Error) {
    return { message: error.message, name: error.name, stack: error.stack ?? '' };
  }
  return { message: String(error), name: 'Error', stack: '' };
}

function isQaLaneProcess() {
  return process.env.SNIPTALE_QA_LANE_PROCESS === '1' && typeof process.send === 'function';
}

function readWorkerInput() {
  return new Promise((resolve, reject) => {
    process.once('message', resolve);
    process.once('disconnect', () => reject(new Error('QA lane IPC disconnected before input.')));
  });
}

function sendWorkerResult(message) {
  return new Promise((resolve, reject) => {
    if (typeof process.send !== 'function') {
      reject(new Error('QA lane process requires an IPC channel.'));
      return;
    }
    process.send(message, (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

// Only an admitted collector can report one of these local failures. Input,
// transport, cancellation and environment errors use the fatal envelope.
async function collectWorkerResult(run, input) {
  try {
    return { ok: true, value: await run(input) };
  } catch (error) {
    if (error instanceof Error && !error.signal && !error.cause && error.name !== 'AbortError') {
      if (error.code === 'ETIMEDOUT') return 'lane-timeout';
      if (error.code === 'ERR_ASSERTION') return 'lane-assertion';
    }
    throw error;
  }
}

export async function postQaLaneWorkerResult(run, parseInput) {
  if (!isQaLaneProcess()) return;
  try {
    const input = parseInput(await readWorkerInput());
    await sendWorkerResult('lane-running');
    await sendWorkerResult(await collectWorkerResult(run, input));
  } catch (error) {
    try {
      await sendWorkerResult({ ok: false, error: serializeError(error) });
    } catch {
      // The parent must distinguish a broken transport from a collector exit.
      process.exit(2);
    }
  } finally {
    if (process.connected) process.disconnect();
  }
}
