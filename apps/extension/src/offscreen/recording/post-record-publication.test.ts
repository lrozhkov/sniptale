import { beforeEach, expect, it, vi } from 'vitest';

const { readCompletionOutboxMock, sendRuntimeMessageMock } = vi.hoisted(() => ({
  readCompletionOutboxMock: vi.fn(),
  sendRuntimeMessageMock: vi.fn(),
}));

vi.mock('../../composition/persistence/recordings/completion-outbox', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../composition/persistence/recordings/completion-outbox')
  >()),
  readVideoRecordingCompletionOutbox: readCompletionOutboxMock,
}));

vi.mock('../../platform/runtime-messaging', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/runtime-messaging')>()),
  sendRuntimeMessage: sendRuntimeMessageMock,
}));

import {
  discardPendingPostRecordResult,
  delayPostRecordPublication,
  hasPendingPostRecordResult,
  PostRecordPublicationError,
  reconcileRecordingCompletionOutbox,
  retryPendingPostRecordResult,
  stageAndPublishPostRecordResult,
} from './post-record-publication';

const RESULT = {
  primaryRecordingId: 'rec-1-window-1',
  projectId: 'project-1',
  recordingId: 'rec-1',
};
const MESSAGING = { sendRuntimeMessage: sendRuntimeMessageMock };

beforeEach(() => {
  vi.clearAllMocks();
  readCompletionOutboxMock.mockResolvedValue(RESULT);
  discardPendingPostRecordResult('rec-1');
  discardPendingPostRecordResult('rec-2');
});

it('retains an exact saved result after rejection and republishes it without rewriting media', async () => {
  sendRuntimeMessageMock
    .mockResolvedValueOnce({ success: false, error: 'session storage failed' })
    .mockResolvedValueOnce({ success: true, result: 'accepted' });

  await expect(stageAndPublishPostRecordResult(RESULT, MESSAGING)).rejects.toBeInstanceOf(
    PostRecordPublicationError
  );
  expect(hasPendingPostRecordResult('rec-1')).toBe(true);

  await expect(retryPendingPostRecordResult('rec-1', MESSAGING)).resolves.toBe(true);
  expect(hasPendingPostRecordResult('rec-1')).toBe(false);
  expect(sendRuntimeMessageMock).toHaveBeenCalledTimes(2);
});

it('rehydrates publication from the durable outbox after module-memory loss', async () => {
  sendRuntimeMessageMock
    .mockRejectedValueOnce(new Error('offscreen terminated'))
    .mockResolvedValueOnce({ success: true, result: 'accepted' });

  await expect(stageAndPublishPostRecordResult(RESULT, MESSAGING)).rejects.toBeInstanceOf(
    PostRecordPublicationError
  );
  expect(discardPendingPostRecordResult('rec-1')).toBe(true);
  expect(hasPendingPostRecordResult('rec-1')).toBe(false);

  await expect(retryPendingPostRecordResult('rec-1', MESSAGING)).resolves.toBe(true);
  expect(readCompletionOutboxMock).toHaveBeenCalled();
});

it.each([
  { success: true },
  { success: true, result: 'stale' },
  { success: true, result: 'invented' },
])('retains the pending result when the success response is not exact: %o', async (response) => {
  sendRuntimeMessageMock.mockResolvedValueOnce(response);

  await expect(stageAndPublishPostRecordResult(RESULT, MESSAGING)).rejects.toBeInstanceOf(
    PostRecordPublicationError
  );
  expect(hasPendingPostRecordResult('rec-1')).toBe(true);
});

it('stops replay after the background discards the exact stale completion', async () => {
  sendRuntimeMessageMock.mockImplementationOnce(async () => {
    readCompletionOutboxMock.mockResolvedValue(null);
    return { success: true, result: 'discarded' };
  });

  await expect(reconcileRecordingCompletionOutbox(MESSAGING)).resolves.toBe(true);
  expect(hasPendingPostRecordResult('rec-1')).toBe(false);
  await expect(reconcileRecordingCompletionOutbox(MESSAGING)).resolves.toBe(false);
  expect(sendRuntimeMessageMock).toHaveBeenCalledOnce();
});

it('retains the durable result when the background reports it as superseded', async () => {
  sendRuntimeMessageMock.mockResolvedValueOnce({ success: true, result: 'superseded' });

  await expect(stageAndPublishPostRecordResult(RESULT, MESSAGING)).rejects.toBeInstanceOf(
    PostRecordPublicationError
  );
  expect(hasPendingPostRecordResult('rec-1')).toBe(true);
});

it('converges after the background consumes the outbox but its accepted response is lost', async () => {
  sendRuntimeMessageMock.mockRejectedValueOnce(new Error('response channel closed'));

  await expect(stageAndPublishPostRecordResult(RESULT, MESSAGING)).rejects.toBeInstanceOf(
    PostRecordPublicationError
  );
  expect(hasPendingPostRecordResult('rec-1')).toBe(true);

  readCompletionOutboxMock.mockResolvedValueOnce(null);
  await expect(retryPendingPostRecordResult('rec-1', MESSAGING)).resolves.toBe(true);
  expect(sendRuntimeMessageMock).toHaveBeenCalledOnce();
  expect(hasPendingPostRecordResult('rec-1')).toBe(false);
});

it('allows another recording after reconciliation loses a response for a retired completion', async () => {
  sendRuntimeMessageMock.mockImplementationOnce(async () => {
    readCompletionOutboxMock.mockResolvedValue(null);
    throw new Error('response channel closed');
  });
  await expect(reconcileRecordingCompletionOutbox(MESSAGING)).rejects.toBeInstanceOf(
    PostRecordPublicationError
  );
  expect(hasPendingPostRecordResult('rec-1')).toBe(true);

  await expect(reconcileRecordingCompletionOutbox(MESSAGING)).resolves.toBe(false);
  expect(hasPendingPostRecordResult('rec-1')).toBe(false);

  const next = { recordingId: 'rec-2', primaryRecordingId: 'rec-2-window-1', projectId: null };
  readCompletionOutboxMock.mockResolvedValue(next);
  sendRuntimeMessageMock.mockResolvedValueOnce({ success: true, result: 'accepted' });
  await expect(stageAndPublishPostRecordResult(next, MESSAGING)).resolves.toBeUndefined();
  expect(hasPendingPostRecordResult('rec-2')).toBe(false);
  expect(sendRuntimeMessageMock).toHaveBeenCalledTimes(2);
});

it('does not clear a new publication when an earlier empty-outbox read resumes', async () => {
  let finishRead!: (value: null) => void;
  readCompletionOutboxMock.mockReturnValueOnce(
    new Promise((resolve) => {
      finishRead = resolve;
    })
  );
  const earlier = reconcileRecordingCompletionOutbox(MESSAGING);
  let finishSend!: (value: { success: true; result: 'accepted' }) => void;
  sendRuntimeMessageMock.mockReturnValueOnce(
    new Promise((resolve) => {
      finishSend = resolve;
    })
  );
  const current = stageAndPublishPostRecordResult(RESULT, MESSAGING);
  await vi.waitFor(() => expect(sendRuntimeMessageMock).toHaveBeenCalledOnce());
  finishRead(null);

  await expect(earlier).resolves.toBe(false);
  expect(hasPendingPostRecordResult('rec-1')).toBe(true);
  finishSend({ success: true, result: 'accepted' });
  await current;
});

it('shares one in-flight publication for replayed requests', async () => {
  let resolvePublication!: (value: { success: true; result: string }) => void;
  sendRuntimeMessageMock.mockReturnValueOnce(
    new Promise((resolve) => {
      resolvePublication = resolve;
    })
  );

  const first = stageAndPublishPostRecordResult(RESULT, MESSAGING);
  const replay = stageAndPublishPostRecordResult(RESULT, MESSAGING);
  await vi.waitFor(() => expect(sendRuntimeMessageMock).toHaveBeenCalledOnce());

  resolvePublication({ success: true, result: 'accepted' });
  await expect(Promise.all([first, replay])).resolves.toEqual([undefined, undefined]);
  expect(hasPendingPostRecordResult('rec-1')).toBe(false);
});

it('reports the same retryable error to every caller sharing a failed publication', async () => {
  sendRuntimeMessageMock.mockRejectedValueOnce(new Error('response channel closed'));

  const first = stageAndPublishPostRecordResult(RESULT, MESSAGING);
  const replay = stageAndPublishPostRecordResult(RESULT, MESSAGING);

  await expect(first).rejects.toBeInstanceOf(PostRecordPublicationError);
  await expect(replay).rejects.toBeInstanceOf(PostRecordPublicationError);
  expect(hasPendingPostRecordResult('rec-1')).toBe(true);
});

it('does not replace an unacknowledged result with another recording', async () => {
  sendRuntimeMessageMock.mockResolvedValueOnce({ success: false, error: 'storage failed' });
  await expect(stageAndPublishPostRecordResult(RESULT, MESSAGING)).rejects.toBeInstanceOf(
    PostRecordPublicationError
  );

  expect(() =>
    stageAndPublishPostRecordResult(
      {
        primaryRecordingId: 'rec-2',
        projectId: null,
        recordingId: 'rec-2',
      },
      MESSAGING
    )
  ).toThrow('Another post-record result');
  expect(discardPendingPostRecordResult('rec-1')).toBe(true);
});

it('holds the actual saved-result notification until history delivery settles', async () => {
  const drain = Promise.withResolvers<void>();
  const release = delayPostRecordPublication(RESULT.recordingId, drain.promise);
  sendRuntimeMessageMock.mockResolvedValueOnce({ success: true, result: 'accepted' });
  const publishing = stageAndPublishPostRecordResult(RESULT, MESSAGING);
  try {
    await Promise.resolve();
    expect(readCompletionOutboxMock).not.toHaveBeenCalled();
    expect(sendRuntimeMessageMock).not.toHaveBeenCalled();
    drain.resolve();
    await publishing;
    expect(sendRuntimeMessageMock).toHaveBeenCalledExactlyOnceWith({
      type: 'VIDEO_SAVED_TO_IDB',
      ...RESULT,
    });
  } finally {
    drain.resolve();
    release();
  }
});

it('preserves valid media publication when the history drain fails', async () => {
  const drain = Promise.withResolvers<void>();
  const release = delayPostRecordPublication(RESULT.recordingId, drain.promise);
  sendRuntimeMessageMock.mockResolvedValueOnce({ success: true, result: 'accepted' });
  const publishing = stageAndPublishPostRecordResult(RESULT, MESSAGING);
  try {
    drain.reject(new Error('history storage unavailable'));
    await expect(publishing).resolves.toBeUndefined();
    expect(sendRuntimeMessageMock).toHaveBeenCalledOnce();
  } finally {
    release();
  }
});

it('rejects duplicate drain ownership and fences an old release from a new owner', async () => {
  const old = delayPostRecordPublication(RESULT.recordingId, Promise.resolve());
  expect(() => delayPostRecordPublication(RESULT.recordingId, Promise.resolve())).toThrow(
    'drain owner'
  );
  old();
  const drain = Promise.withResolvers<void>();
  const release = delayPostRecordPublication(RESULT.recordingId, drain.promise);
  old();
  sendRuntimeMessageMock.mockResolvedValueOnce({ success: true, result: 'accepted' });
  const publishing = stageAndPublishPostRecordResult(RESULT, MESSAGING);
  try {
    await Promise.resolve();
    expect(sendRuntimeMessageMock).not.toHaveBeenCalled();
    drain.resolve();
    await publishing;
  } finally {
    drain.resolve();
    release();
  }
});

it('does not let another recording drain block the exact saved result', async () => {
  const drain = Promise.withResolvers<void>();
  const release = delayPostRecordPublication('rec-2', drain.promise);
  sendRuntimeMessageMock.mockResolvedValueOnce({ success: true, result: 'accepted' });
  try {
    await expect(stageAndPublishPostRecordResult(RESULT, MESSAGING)).resolves.toBeUndefined();
  } finally {
    drain.resolve();
    release();
  }
});
