import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createRunningExportLedger as runningExport,
  installExportSession,
  recordingLease as lease,
} from './cleanup.test-support';

const {
  clearActiveVideoRecordingLeaseMock,
  cleanupVoiceInputForPrivacyErasureMock,
  closeOffscreenDocumentForPrivacyErasureMock,
  ensureActiveVideoRecordingLeaseHydratedMock,
  finishVideoRecordingStopMock,
  forgetCameraRecorderControlGrantMock,
  getCurrentRecordingIdMock,
  inspectPersistedLeaseMock,
  hasOwnerLeaseMock,
  readCaptureSurfaceJournalMock,
  releaseVideoRecordingSurfaceMock,
  releaseOwnersMock,
  resetRecordingIdMock,
  resetRecordingTabIdMock,
  resetVideoRecordingRuntimeStateMock,
  resetVideoRecordingStartSessionMock,
  sendRuntimeMessageMock,
  stopRecordingForPrivacyErasureMock,
  waitForStopSideEffectsMock,
} = vi.hoisted(() => ({
  clearActiveVideoRecordingLeaseMock: vi.fn(),
  cleanupVoiceInputForPrivacyErasureMock: vi.fn(),
  closeOffscreenDocumentForPrivacyErasureMock: vi.fn(),
  ensureActiveVideoRecordingLeaseHydratedMock: vi.fn(),
  finishVideoRecordingStopMock: vi.fn(),
  forgetCameraRecorderControlGrantMock: vi.fn(),
  getCurrentRecordingIdMock: vi.fn(),
  inspectPersistedLeaseMock: vi.fn(),
  hasOwnerLeaseMock: vi.fn(),
  readCaptureSurfaceJournalMock: vi.fn(),
  releaseVideoRecordingSurfaceMock: vi.fn(),
  releaseOwnersMock: vi.fn(),
  resetRecordingIdMock: vi.fn(),
  resetRecordingTabIdMock: vi.fn(),
  resetVideoRecordingRuntimeStateMock: vi.fn(),
  resetVideoRecordingStartSessionMock: vi.fn(),
  sendRuntimeMessageMock: vi.fn(),
  stopRecordingForPrivacyErasureMock: vi.fn(),
  waitForStopSideEffectsMock: vi.fn(),
}));

vi.mock('../video/recording-control-lease', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../video/recording-control-lease')>()),
  clearActiveVideoRecordingLease: clearActiveVideoRecordingLeaseMock,
  ensureVideoRecordingLeaseCache: ensureActiveVideoRecordingLeaseHydratedMock,
}));
vi.mock('../video/content-surface/surface-lease', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../video/content-surface/surface-lease')>()),
  releaseVideoRecordingSurface: releaseVideoRecordingSurfaceMock,
}));
vi.mock('../video/runtime/camera-recorder-control', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../video/runtime/camera-recorder-control')>()),
  forgetCameraRecorderControlGrant: forgetCameraRecorderControlGrantMock,
}));
vi.mock('../video/runtime/manager', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../video/runtime/manager')>()),
  getCurrentRecordingId: getCurrentRecordingIdMock,
  resetRecordingId: resetRecordingIdMock,
  resetRecordingTabId: resetRecordingTabIdMock,
  stopRecordingForPrivacyErasure: stopRecordingForPrivacyErasureMock,
}));
vi.mock('../video/runtime/manager/controls.stop/effects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../video/runtime/manager/controls.stop/effects')>()),
  waitForStopSideEffects: waitForStopSideEffectsMock,
}));
vi.mock('../../offscreen-document/service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../offscreen-document/service')>()),
  closeOffscreenDocumentForPrivacyErasure: closeOffscreenDocumentForPrivacyErasureMock,
}));
vi.mock('../video/runtime/session-state', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../video/runtime/session-state')>()),
  resetVideoRecordingRuntimeState: resetVideoRecordingRuntimeStateMock,
}));
vi.mock('../video/session-state', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../video/session-state')>()),
  finishVideoRecordingStop: finishVideoRecordingStopMock,
  resetVideoRecordingStartSession: resetVideoRecordingStartSessionMock,
}));
vi.mock('../../../composition/persistence/project-export-inputs', () => ({
  deleteProjectExportInput: vi.fn(),
}));
vi.mock('../../storage/video/recording-control-lease', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../storage/video/recording-control-lease')>()),
  inspectPersistedLease: inspectPersistedLeaseMock,
}));
vi.mock('../../../platform/runtime-messaging', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/runtime-messaging')>()),
  sendRuntimeMessage: sendRuntimeMessageMock,
}));
vi.mock('../../storage/capture-surface', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../storage/capture-surface')>()),
  readCaptureSurfaceJournal: readCaptureSurfaceJournalMock,
}));
vi.mock('../../capture-surface', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../capture-surface')>()),
  getCaptureSurfaceService: () => ({
    hasOwnerLease: hasOwnerLeaseMock,
    releaseOwners: releaseOwnersMock,
  }),
}));
vi.mock('../../voice-input/coordinator', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../voice-input/coordinator')>()),
  cleanupVoiceInputForPrivacyErasure: cleanupVoiceInputForPrivacyErasureMock,
}));

import { reconcileRetiredProjectExport } from '../video/runtime/handlers/export/reconcile';
import { mediaPrivacyErasureCleanupAdapter } from './cleanup';

let session: ReturnType<typeof installExportSession>;

afterEach(() => {
  vi.restoreAllMocks();
});

beforeEach(() => {
  session = installExportSession();
  vi.clearAllMocks();
  clearActiveVideoRecordingLeaseMock.mockResolvedValue(undefined);
  cleanupVoiceInputForPrivacyErasureMock.mockResolvedValue(true);
  closeOffscreenDocumentForPrivacyErasureMock.mockResolvedValue(undefined);
  ensureActiveVideoRecordingLeaseHydratedMock.mockResolvedValue(null);
  getCurrentRecordingIdMock.mockReturnValue(null);
  inspectPersistedLeaseMock.mockResolvedValue({ status: 'absent' });
  hasOwnerLeaseMock.mockReturnValue(false);
  readCaptureSurfaceJournalMock.mockResolvedValue([]);
  releaseVideoRecordingSurfaceMock.mockResolvedValue(false);
  releaseOwnersMock.mockResolvedValue(undefined);
  sendRuntimeMessageMock.mockResolvedValue(undefined);
  stopRecordingForPrivacyErasureMock.mockResolvedValue({ result: 'no-active-recording' });
  waitForStopSideEffectsMock.mockResolvedValue(undefined);
});

it('hydrates and terminates a persisted recording before clearing its durable lease', async () => {
  inspectPersistedLeaseMock
    .mockResolvedValueOnce({ lease, status: 'entry' })
    .mockResolvedValueOnce({ status: 'absent' });
  ensureActiveVideoRecordingLeaseHydratedMock
    .mockResolvedValueOnce(lease)
    .mockResolvedValueOnce(null);
  getCurrentRecordingIdMock.mockReturnValue('recording-1');
  stopRecordingForPrivacyErasureMock.mockResolvedValueOnce({ result: 'accepted' });

  const result = await mediaPrivacyErasureCleanupAdapter.cleanup();

  expect(stopRecordingForPrivacyErasureMock).toHaveBeenCalledOnce();
  expect(clearActiveVideoRecordingLeaseMock).toHaveBeenCalledWith('recording-1');
  expect(ensureActiveVideoRecordingLeaseHydratedMock).toHaveBeenCalledTimes(2);
  expect(result).toContainEqual(
    expect.objectContaining({ id: 'recording-runtime-state', status: 'verified-empty' })
  );
  expect(resetRecordingIdMock).toHaveBeenCalledOnce();
  expect(resetRecordingTabIdMock).toHaveBeenCalledOnce();
  expect(resetVideoRecordingStartSessionMock).toHaveBeenCalledOnce();
  expect(resetVideoRecordingRuntimeStateMock).toHaveBeenCalledOnce();
  expect(forgetCameraRecorderControlGrantMock).toHaveBeenCalledOnce();
});

it('closes detached offscreen persistence without a lease and stays idempotent', async () => {
  const first = await mediaPrivacyErasureCleanupAdapter.cleanup();
  const second = await mediaPrivacyErasureCleanupAdapter.cleanup();

  expect(first).toEqual(second);
  expect(stopRecordingForPrivacyErasureMock).not.toHaveBeenCalled();
  expect(clearActiveVideoRecordingLeaseMock).not.toHaveBeenCalled();
  expect(closeOffscreenDocumentForPrivacyErasureMock).toHaveBeenCalledTimes(2);
  expect(forgetCameraRecorderControlGrantMock).toHaveBeenCalledTimes(2);
  expect(first).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: 'recording-runtime-state', status: 'verified-empty' }),
      expect.objectContaining({ id: 'project-export-runtime-state', status: 'verified-empty' }),
      expect.objectContaining({ id: 'offscreen-export-runtime-state', status: 'verified-empty' }),
    ])
  );
});

it('retries erasure after startup and offscreen failures without a retired command', async () => {
  session.replace(runningExport());
  session.write.mockRejectedValueOnce(new Error('session failed'));
  await expect(reconcileRetiredProjectExport()).rejects.toThrow('session failed');
  closeOffscreenDocumentForPrivacyErasureMock.mockRejectedValueOnce(new Error('close failed'));

  const refused = await mediaPrivacyErasureCleanupAdapter.cleanup();
  expect(refused).toContainEqual(
    expect.objectContaining({ id: 'offscreen-export-runtime-state', status: 'failed' })
  );
  expect(session.read()).toEqual(runningExport());

  session.write.mockRejectedValueOnce(new Error('secret-bearing failure'));
  const failed = await mediaPrivacyErasureCleanupAdapter.cleanup();
  expect(failed).toContainEqual(
    expect.objectContaining({ id: 'project-export-runtime-state', status: 'failed' })
  );
  expect(JSON.stringify(failed)).not.toContain('secret-bearing');
  expect(session.read()).toEqual(runningExport());

  const retry = await mediaPrivacyErasureCleanupAdapter.cleanup();
  expect(retry.every((participant) => participant.status === 'verified-empty')).toBe(true);
  expect(session.read()).toMatchObject({ jobId: 'job-1', status: 'cancelled' });
  expect(sendRuntimeMessageMock).not.toHaveBeenCalled();
});

it('preserves the first terminal status when startup wins during closure', async () => {
  session.replace(runningExport());
  closeOffscreenDocumentForPrivacyErasureMock.mockImplementationOnce(reconcileRetiredProjectExport);

  const result = await mediaPrivacyErasureCleanupAdapter.cleanup();

  expect(result.every((participant) => participant.status === 'verified-empty')).toBe(true);
  expect(session.write).toHaveBeenCalledOnce();
  expect(session.read()).toMatchObject({ jobId: 'job-1', status: 'failed' });
});

it('returns retryable failures for in-progress or inconsistent recording state', async () => {
  inspectPersistedLeaseMock.mockResolvedValue({ lease, status: 'entry' });
  ensureActiveVideoRecordingLeaseHydratedMock.mockResolvedValue(lease);
  getCurrentRecordingIdMock.mockReturnValue('recording-1');
  stopRecordingForPrivacyErasureMock.mockResolvedValueOnce({ result: 'already-stopping' });

  const stopping = await mediaPrivacyErasureCleanupAdapter.cleanup();
  expect(stopping).toContainEqual(
    expect.objectContaining({
      error: 'recording-stop-in-progress',
      id: 'recording-runtime-state',
      status: 'failed',
    })
  );
  expect(clearActiveVideoRecordingLeaseMock).not.toHaveBeenCalled();

  stopRecordingForPrivacyErasureMock.mockResolvedValueOnce({ result: 'no-active-recording' });
  const unavailable = await mediaPrivacyErasureCleanupAdapter.cleanup();
  expect(unavailable).toContainEqual(
    expect.objectContaining({
      error: 'recording-runtime-state-unavailable',
      id: 'recording-runtime-state',
      status: 'failed',
    })
  );
});

it('does not claim recording cleanup when required lease removal fails', async () => {
  inspectPersistedLeaseMock.mockResolvedValueOnce({ lease, status: 'entry' });
  ensureActiveVideoRecordingLeaseHydratedMock.mockResolvedValueOnce(lease);
  stopRecordingForPrivacyErasureMock.mockResolvedValueOnce({ result: 'accepted' });
  clearActiveVideoRecordingLeaseMock.mockRejectedValueOnce(new Error('sensitive storage error'));

  const result = await mediaPrivacyErasureCleanupAdapter.cleanup();

  expect(result).toContainEqual(
    expect.objectContaining({
      error: 'recording-lease-cleanup-failed',
      id: 'recording-runtime-state',
      status: 'failed',
    })
  );
  expect(resetRecordingIdMock).not.toHaveBeenCalled();
});

it.each([undefined, { ...runningExport(), jobId: 'other' }])(
  'refuses a missing or superseded job after closure (%o)',
  async (replacement) => {
    session.replace(runningExport());
    closeOffscreenDocumentForPrivacyErasureMock.mockImplementationOnce(async () => {
      session.replace(replacement);
    });
    const result = await mediaPrivacyErasureCleanupAdapter.cleanup();
    expect(result).toContainEqual(
      expect.objectContaining({ id: 'project-export-runtime-state', status: 'failed' })
    );
    expect(session.write).not.toHaveBeenCalled();
    expect(session.read()).toEqual(replacement);
  }
);

it('requires a terminal export ledger before reporting media cleanup success', async () => {
  session.replace(runningExport());
  session.write.mockResolvedValueOnce(undefined);

  const result = await mediaPrivacyErasureCleanupAdapter.cleanup();

  expect(result).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        error: 'project-export-terminal-verification-failed',
        id: 'project-export-runtime-state',
        status: 'failed',
      }),
      expect.objectContaining({
        error: 'project-export-terminal-verification-failed',
        id: 'offscreen-export-runtime-state',
        status: 'failed',
      }),
    ])
  );
});

it('fails closed when durable media storage is unavailable', async () => {
  inspectPersistedLeaseMock.mockResolvedValueOnce({ status: 'unavailable' });
  session.available.mockReturnValueOnce(false);

  const result = await mediaPrivacyErasureCleanupAdapter.cleanup();

  expect(result).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        error: 'media-authority-read-unavailable',
        id: 'recording-runtime-state',
        status: 'failed',
      }),
      expect.objectContaining({
        error: 'media-authority-read-unavailable',
        id: 'project-export-runtime-state',
        status: 'failed',
      }),
    ])
  );
  expect(stopRecordingForPrivacyErasureMock).not.toHaveBeenCalled();
  expect(sendRuntimeMessageMock).not.toHaveBeenCalled();
  expect(cleanupVoiceInputForPrivacyErasureMock).toHaveBeenCalledOnce();
  expect(result).toContainEqual(
    expect.objectContaining({ id: 'voice-input-runtime-state', status: 'verified-empty' })
  );
});

it('stops voice input before returning a durable authority read failure', async () => {
  inspectPersistedLeaseMock.mockRejectedValueOnce(new Error('private storage failure'));

  const result = await mediaPrivacyErasureCleanupAdapter.cleanup();

  expect(cleanupVoiceInputForPrivacyErasureMock).toHaveBeenCalledOnce();
  expect(result).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: 'voice-input-runtime-state', status: 'verified-empty' }),
      expect.objectContaining({
        error: 'media-authority-read-failed',
        id: 'recording-runtime-state',
        status: 'failed',
      }),
    ])
  );
});

it('closes offscreen as containment when voice input cleanup cannot be verified', async () => {
  cleanupVoiceInputForPrivacyErasureMock.mockResolvedValueOnce(false);

  const result = await mediaPrivacyErasureCleanupAdapter.cleanup();

  expect(closeOffscreenDocumentForPrivacyErasureMock).toHaveBeenCalledOnce();
  expect(result).toContainEqual({
    error: 'voice-input-stop-failed',
    id: 'voice-input-runtime-state',
    severity: 'required',
    status: 'failed',
  });
  expect(result).toContainEqual(
    expect.objectContaining({ id: 'recording-runtime-state', status: 'verified-empty' })
  );
});

it('closes offscreen even when video surface retirement fails', async () => {
  releaseVideoRecordingSurfaceMock.mockRejectedValueOnce(
    new Error('camera close and cleanup ledger failed')
  );

  const result = await mediaPrivacyErasureCleanupAdapter.cleanup();

  expect(closeOffscreenDocumentForPrivacyErasureMock).toHaveBeenCalledOnce();
  expect(result).toContainEqual(
    expect.objectContaining({
      error: 'recording-stop-failed',
      id: 'recording-runtime-state',
      status: 'failed',
    })
  );
});
