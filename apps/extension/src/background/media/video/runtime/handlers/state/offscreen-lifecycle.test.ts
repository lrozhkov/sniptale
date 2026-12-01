import { installBackgroundRuntimeMessagingMock } from '../../../../../routing-contracts/runtime-messaging/mock';
import { beforeEach, expect, it, vi } from 'vitest';
import { removeVideoRecordingCompletionOutbox } from '../../../../../../composition/persistence/recordings/completion-outbox';

vi.mock(
  '../../../../../../composition/persistence/recordings/completion-outbox',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('../../../../../../composition/persistence/recordings/completion-outbox')
    >()),
    removeVideoRecordingCompletionOutbox: vi.fn().mockResolvedValue(true),
  })
);

const {
  ensureLeaseMock,
  updateTerminalMock,
  setRuntimeStateMock,
  finishVideoRecordingStopMock,
  finalizeRecordingDiagnosticsMock,
  getRecordingTabIdMock,
  getVideoRecordingIdMock,
  clearRecordingStartActivationWatchdogMock,
  markOffscreenDocumentReadyMock,
  notifyRecordingStartFailedMock,
  openVideoEditorPageMock,
  openPopupMock,
  updateWindowMock,
  getTabMock,
  resetCompletedVideoRecordingSessionMock,
  resetRecordingTabIdMock,
  resetVideoRecordingRuntimeStateMock,
  sendRuntimeMessageMock,
  waitForStopSideEffectsMock,
  clearActiveVideoRecordingLeaseMock,
  restoreCurrentRecordingFromLeaseMock,
  releaseVideoCaptureSurfaceMock,
  clearCameraRecorderControlGrantMock,
  commitPendingVideoPostRecordResultMock,
  persistPendingVideoPostRecordResultMock,
  readStoredVideoPostRecordResultMock,
  consumePostRecordPopupActivationOwnedByPopupMock,
} = vi.hoisted(() => ({
  ensureLeaseMock: vi.fn(),
  updateTerminalMock: vi.fn(),
  setRuntimeStateMock: vi.fn(),
  finishVideoRecordingStopMock: vi.fn(),
  finalizeRecordingDiagnosticsMock: vi.fn(),
  getRecordingTabIdMock: vi.fn(),
  getVideoRecordingIdMock: vi.fn(),
  clearRecordingStartActivationWatchdogMock: vi.fn(),
  markOffscreenDocumentReadyMock: vi.fn(),
  notifyRecordingStartFailedMock: vi.fn(),
  openVideoEditorPageMock: vi.fn(),
  openPopupMock: vi.fn(),
  updateWindowMock: vi.fn(),
  getTabMock: vi.fn(),
  resetCompletedVideoRecordingSessionMock: vi.fn(),
  resetRecordingTabIdMock: vi.fn(),
  resetVideoRecordingRuntimeStateMock: vi.fn(),
  sendRuntimeMessageMock: vi.fn(),
  waitForStopSideEffectsMock: vi.fn(),
  clearActiveVideoRecordingLeaseMock: vi.fn(),
  restoreCurrentRecordingFromLeaseMock: vi.fn(),
  releaseVideoCaptureSurfaceMock: vi.fn(),
  clearCameraRecorderControlGrantMock: vi.fn(),
  commitPendingVideoPostRecordResultMock: vi.fn(),
  persistPendingVideoPostRecordResultMock: vi.fn(),
  readStoredVideoPostRecordResultMock: vi.fn(),
  consumePostRecordPopupActivationOwnedByPopupMock: vi.fn(),
}));

vi.mock('../../../../../storage/video/post-record-result', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../storage/video/post-record-result')>()),
  commitPendingVideoPostRecordResult: commitPendingVideoPostRecordResultMock,
  persistPendingVideoPostRecordResult: persistPendingVideoPostRecordResultMock,
  readStoredVideoPostRecordResult: readStoredVideoPostRecordResultMock,
}));
vi.mock('../../camera-recorder-control', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../camera-recorder-control')>()),
  clearCameraRecorderControlGrant: clearCameraRecorderControlGrantMock,
}));

vi.mock('@sniptale/foundation/best-effort', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/foundation/best-effort')>()),
  runBestEffort: vi.fn((promise: Promise<unknown>) => promise),
}));
vi.mock('../../../../../../platform/navigation/extension-pages', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../../../../platform/navigation/extension-pages')
  >()),
  openVideoEditorPage: openVideoEditorPageMock,
}));
vi.mock('@sniptale/platform/observability/logger', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/platform/observability/logger')>()),
  createLogger: vi.fn(() => ({ error: vi.fn(), log: vi.fn(), warn: vi.fn() })),
}));
vi.mock('@sniptale/platform/browser/action', () => ({
  browserAction: { openPopup: openPopupMock },
}));
vi.mock('@sniptale/platform/browser/tabs', () => ({
  browserTabs: { get: getTabMock },
}));
vi.mock('@sniptale/platform/browser/windows', () => ({
  browserWindows: { update: updateWindowMock },
}));
vi.mock('../../post-record-popup-activation', () => ({
  consumePostRecordPopupActivationOwnedByPopup: consumePostRecordPopupActivationOwnedByPopupMock,
  markPostRecordPopupActivationOwnedByPopup: vi.fn(),
}));
vi.mock('../../../../../../platform/runtime-messaging', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../../platform/runtime-messaging')>()),
  sendRuntimeMessage: sendRuntimeMessageMock,
}));
vi.mock('../../session-state', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../session-state')>()),
  resetVideoRecordingRuntimeState: resetVideoRecordingRuntimeStateMock,
  setVideoRecordingRuntimeState: setRuntimeStateMock,
}));
vi.mock('../../manager', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../manager')>()),
  finalizeRecordingDiagnostics: finalizeRecordingDiagnosticsMock,
  getRecordingTabId: getRecordingTabIdMock,
  notifyRecordingStartFailed: notifyRecordingStartFailedMock,
  resetRecordingTabId: resetRecordingTabIdMock,
}));
vi.mock('../../manager/controls.stop/effects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../manager/controls.stop/effects')>()),
  waitForStopSideEffects: waitForStopSideEffectsMock,
}));
vi.mock('../../../session-state', async () => {
  const actual = await vi.importActual('../../../session-state');
  return {
    ...actual,
    finishVideoRecordingStop: finishVideoRecordingStopMock,
    getVideoRecordingId: getVideoRecordingIdMock,
    setVideoRecordingTabId: resetRecordingTabIdMock,
    isCurrentVideoRecordingId: (recordingId: string | null | undefined) =>
      recordingId != null && getVideoRecordingIdMock() === recordingId,
    resetCompletedVideoRecordingSession: resetCompletedVideoRecordingSessionMock,
  };
});
vi.mock('../../../manager/start-activation-watchdog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../manager/start-activation-watchdog')>()),
  clearRecordingStartActivationWatchdog: clearRecordingStartActivationWatchdogMock,
}));
vi.mock('../../../../../offscreen-document/service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../offscreen-document/service')>()),
  markOffscreenDocumentReady: markOffscreenDocumentReadyMock,
}));
vi.mock('../../../recording-control-lease', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../recording-control-lease')>()),
  clearActiveVideoRecordingLease: clearActiveVideoRecordingLeaseMock,
  ensureVideoRecordingLeaseCache: ensureLeaseMock,
  updateVideoRecordingTerminal: updateTerminalMock,
}));
vi.mock('../../../capture-surface', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../capture-surface')>()),
  releaseVideoCaptureSurface: releaseVideoCaptureSurfaceMock,
}));
import { VideoMessageType } from '@sniptale/runtime-contracts/video/messages';
import {
  handleInternalVideoSignal,
  handleOffscreenError,
  handleOffscreenReady,
  handleProjectExportLifecycleMessage,
  handleVideoSavedToIdb,
} from './offscreen-lifecycle';

function createSendResponse() {
  return vi.fn<(response?: unknown) => void>();
}

async function flushAsyncRoute() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function createDeferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

function expectAcceptedLifecycleResponse(sendResponse: ReturnType<typeof createSendResponse>) {
  expect(sendResponse).toHaveBeenLastCalledWith({ success: true, result: 'accepted' });
}

function expectSupersededLifecycleResponse(sendResponse: ReturnType<typeof createSendResponse>) {
  expect(sendResponse).toHaveBeenLastCalledWith({ success: true, result: 'superseded' });
}

beforeEach(() => {
  vi.clearAllMocks();
  sendRuntimeMessageMock.mockResolvedValue(undefined);
  installBackgroundRuntimeMessagingMock({
    sendRuntimeMessage: sendRuntimeMessageMock,
    sendTabMessage: vi.fn().mockResolvedValue(undefined),
  });
  ensureLeaseMock.mockResolvedValue({
    recordingId: 'rec-1',
    phase: 'active',
    surfaceBinding: { generation: 1, streamInstanceId: 'source-a' },
  });
  updateTerminalMock.mockImplementation(async (_binding, terminal) => ({
    phase: 'terminal',
    terminal,
  }));
  markOffscreenDocumentReadyMock.mockReturnValue(true);
  sendRuntimeMessageMock.mockResolvedValue(undefined);
  getVideoRecordingIdMock.mockReturnValue('rec-1');
  getRecordingTabIdMock.mockReturnValue(17);
  getTabMock.mockResolvedValue({ active: true, id: 17, windowId: 4 });
  openPopupMock.mockResolvedValue(undefined);
  updateWindowMock.mockResolvedValue(undefined);
  openVideoEditorPageMock.mockResolvedValue(undefined);
  waitForStopSideEffectsMock.mockResolvedValue(undefined);
  restoreCurrentRecordingFromLeaseMock.mockResolvedValue(false);
  releaseVideoCaptureSurfaceMock.mockReset().mockResolvedValue(undefined);
  clearCameraRecorderControlGrantMock.mockResolvedValue(true);
  commitPendingVideoPostRecordResultMock.mockResolvedValue('ready');
  persistPendingVideoPostRecordResultMock.mockResolvedValue('staged');
  readStoredVideoPostRecordResultMock.mockResolvedValue(null);
  clearActiveVideoRecordingLeaseMock.mockResolvedValue(undefined);
  consumePostRecordPopupActivationOwnedByPopupMock.mockReturnValue(false);
});

it('handles offscreen lifecycle acknowledgements and failures through the lifecycle owner', async () => {
  const sendResponse = createSendResponse();

  expect(
    handleOffscreenReady(
      { type: VideoMessageType.OFFSCREEN_READY, offscreenStartupId: 'startup-1' },
      sendResponse
    )
  ).toEqual({ handled: true, keepChannelOpen: false });
  expect(markOffscreenDocumentReadyMock).toHaveBeenCalledWith('startup-1');
  expect(handleInternalVideoSignal(sendResponse)).toEqual({
    handled: true,
    keepChannelOpen: false,
  });
  expect(
    handleProjectExportLifecycleMessage(
      {
        type: VideoMessageType.PROJECT_EXPORT_CANCELLED,
        jobId: 'job-1',
        targetDocumentId: 'editor-doc-1',
        targetSenderUrl: 'chrome-extension://id/apps/extension/src/video-editor/index.html',
      },
      sendResponse
    )
  ).toEqual({ handled: true, keepChannelOpen: false });
  expect(
    handleOffscreenError({ error: 'boom', phase: 'start', recordingId: 'rec-1' }, sendResponse)
  ).toEqual({
    handled: true,
    keepChannelOpen: true,
  });
  await flushAsyncRoute();
  expect(clearRecordingStartActivationWatchdogMock).toHaveBeenCalledWith('rec-1');
  expect(sendRuntimeMessageMock).toHaveBeenCalledWith({
    type: VideoMessageType.RECORDING_START_FAILED,
    error: 'boom',
  });
  expect(clearActiveVideoRecordingLeaseMock).toHaveBeenCalledWith('rec-1');
  expect(markOffscreenDocumentReadyMock).toHaveBeenCalledTimes(1);
  expect(resetRecordingTabIdMock).not.toHaveBeenCalled();
  expect(resetVideoRecordingRuntimeStateMock).toHaveBeenCalledOnce();
  expectAcceptedLifecycleResponse(sendResponse);

  expect(handleOffscreenError({ error: 'export-boom', phase: 'export' }, sendResponse)).toEqual({
    handled: true,
    keepChannelOpen: true,
  });
  await flushAsyncRoute();
  expect(resetRecordingTabIdMock).not.toHaveBeenCalled();
  expect(resetVideoRecordingRuntimeStateMock).toHaveBeenCalledOnce();
  expectAcceptedLifecycleResponse(sendResponse);
});

it('treats saved recording notifications as stop completion before diagnostics clear ids', async () => {
  const sendResponse = createSendResponse();

  expect(
    handleVideoSavedToIdb({ primaryRecordingId: 'rec-1', recordingId: 'rec-1' }, sendResponse)
  ).toEqual({
    handled: true,
    keepChannelOpen: true,
  });
  await flushAsyncRoute();

  expect(finishVideoRecordingStopMock).toHaveBeenCalledOnce();
  expect(resetCompletedVideoRecordingSessionMock).toHaveBeenCalledWith('rec-1');
  expect(resetRecordingTabIdMock).toHaveBeenCalledOnce();
  expect(resetVideoRecordingRuntimeStateMock).toHaveBeenCalledOnce();
  expect(clearActiveVideoRecordingLeaseMock).toHaveBeenCalledWith('rec-1', {
    authority: 'durable-saved-result',
  });
  expect(finalizeRecordingDiagnosticsMock).toHaveBeenCalledWith('rec-1');
  expect(persistPendingVideoPostRecordResultMock).toHaveBeenCalledWith({
    primaryRecordingId: 'rec-1',
    projectId: null,
    recordingId: 'rec-1',
  });
  expect(persistPendingVideoPostRecordResultMock.mock.invocationCallOrder[0]).toBeLessThan(
    releaseVideoCaptureSurfaceMock.mock.invocationCallOrder[0] ?? 0
  );
  expect(clearActiveVideoRecordingLeaseMock.mock.invocationCallOrder[0]).toBeLessThan(
    commitPendingVideoPostRecordResultMock.mock.invocationCallOrder[0] ?? 0
  );
  expect(commitPendingVideoPostRecordResultMock.mock.invocationCallOrder[0]).toBeLessThan(
    finishVideoRecordingStopMock.mock.invocationCallOrder[0] ?? 0
  );
  expectAcceptedLifecycleResponse(sendResponse);
});

it('keeps saved completion retryable when the post-record result cannot be persisted', async () => {
  const sendResponse = createSendResponse();
  persistPendingVideoPostRecordResultMock.mockRejectedValueOnce(
    new Error('session storage failed')
  );

  handleVideoSavedToIdb({ primaryRecordingId: 'rec-1', recordingId: 'rec-1' }, sendResponse);
  await flushAsyncRoute();

  expect(releaseVideoCaptureSurfaceMock).not.toHaveBeenCalled();
  expect(finishVideoRecordingStopMock).not.toHaveBeenCalled();
  expect(resetCompletedVideoRecordingSessionMock).not.toHaveBeenCalled();
  expect(clearActiveVideoRecordingLeaseMock).not.toHaveBeenCalled();
  expect(sendResponse).toHaveBeenCalledWith({ success: false, error: 'Internal error' });
});

it('waits for start-failure lease cleanup before acknowledging the lifecycle route', async () => {
  const sendResponse = createSendResponse();
  const cleanup = createDeferred();
  clearActiveVideoRecordingLeaseMock.mockReturnValueOnce(cleanup.promise);

  handleOffscreenError({ error: 'boom', phase: 'start', recordingId: 'rec-1' }, sendResponse);
  await flushAsyncRoute();

  expect(clearActiveVideoRecordingLeaseMock).toHaveBeenCalledWith('rec-1');
  expect(sendResponse).not.toHaveBeenCalled();

  cleanup.resolve();
  await flushAsyncRoute();

  expectAcceptedLifecycleResponse(sendResponse);
});

it('uses the localized fallback when an offscreen start error has no detail', async () => {
  const sendResponse = createSendResponse();

  handleOffscreenError({ phase: 'start', recordingId: 'rec-1' }, sendResponse);
  await flushAsyncRoute();

  expect(sendRuntimeMessageMock).toHaveBeenCalledWith({
    type: VideoMessageType.RECORDING_START_FAILED,
    error: expect.any(String),
  });
  expect(notifyRecordingStartFailedMock).not.toHaveBeenCalledWith(undefined);
  expectAcceptedLifecycleResponse(sendResponse);
});

it('surfaces a runtime recording failure through the visible failure path', async () => {
  const sendResponse = createSendResponse();

  handleOffscreenError(
    { error: 'runtime failed', phase: 'runtime', recordingId: 'rec-1' },
    sendResponse
  );
  await flushAsyncRoute();

  expect(clearRecordingStartActivationWatchdogMock).toHaveBeenCalledWith('rec-1');
  expect(sendRuntimeMessageMock).toHaveBeenCalledWith({
    type: VideoMessageType.RECORDING_START_FAILED,
    error: 'runtime failed',
  });
  expect(releaseVideoCaptureSurfaceMock).toHaveBeenCalledWith('rec-1');
  expect(resetVideoRecordingRuntimeStateMock).toHaveBeenCalledOnce();
  expect(clearActiveVideoRecordingLeaseMock).toHaveBeenCalledWith('rec-1');
  expectAcceptedLifecycleResponse(sendResponse);
});

it('does not let delayed camera-grant cleanup for A fail current recording B', async () => {
  const sendResponse = createSendResponse();
  const cleanup = createDeferred();
  clearCameraRecorderControlGrantMock.mockReturnValueOnce(cleanup.promise);

  handleOffscreenError(
    { error: 'runtime failed', phase: 'runtime', recordingId: 'rec-1' },
    sendResponse
  );
  await flushAsyncRoute();
  getVideoRecordingIdMock.mockReturnValue('rec-2');
  cleanup.resolve();
  await flushAsyncRoute();

  expect(sendRuntimeMessageMock).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: VideoMessageType.RECORDING_START_FAILED })
  );
  expect(resetRecordingTabIdMock).not.toHaveBeenCalled();
  expect(resetVideoRecordingRuntimeStateMock).not.toHaveBeenCalled();
  expect(clearActiveVideoRecordingLeaseMock).toHaveBeenCalledWith('rec-1');
  expectAcceptedLifecycleResponse(sendResponse);
});

it('retains terminal cleanup authority until the matching camera grant is revoked', async () => {
  const sendResponse = createSendResponse();
  clearCameraRecorderControlGrantMock.mockRejectedValueOnce(new Error('grant remove failed'));

  handleOffscreenError(
    { error: 'runtime failed', phase: 'runtime', recordingId: 'rec-1' },
    sendResponse
  );
  await flushAsyncRoute();

  expect(sendResponse).toHaveBeenLastCalledWith({ success: false, error: 'Internal error' });
  expect(sendRuntimeMessageMock).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: VideoMessageType.RECORDING_START_FAILED })
  );
  expect(clearActiveVideoRecordingLeaseMock).not.toHaveBeenCalled();

  clearCameraRecorderControlGrantMock.mockResolvedValueOnce(true);
  handleOffscreenError(
    { error: 'runtime failed', phase: 'runtime', recordingId: 'rec-1' },
    sendResponse
  );
  await flushAsyncRoute();
  expect(sendRuntimeMessageMock).toHaveBeenCalledWith({
    type: VideoMessageType.RECORDING_START_FAILED,
    error: 'runtime failed',
  });
  expect(clearActiveVideoRecordingLeaseMock).toHaveBeenCalledWith('rec-1');
  expectAcceptedLifecycleResponse(sendResponse);
});

it('retains failed stop evidence without revoking authority or publishing idle', async () => {
  const sendResponse = createSendResponse();
  handleOffscreenError({ error: 'stop failed', phase: 'stop', recordingId: 'rec-1' }, sendResponse);
  await flushAsyncRoute();
  expect(updateTerminalMock).toHaveBeenCalledWith(
    { recordingId: 'rec-1', generation: 1, streamInstanceId: 'source-a' },
    { outcome: 'failed', cleanupStep: 'surface' }
  );
  expect(releaseVideoCaptureSurfaceMock).not.toHaveBeenCalled();
  expect(clearActiveVideoRecordingLeaseMock).not.toHaveBeenCalled();
  expect(resetVideoRecordingRuntimeStateMock).not.toHaveBeenCalled();
  expect(setRuntimeStateMock).toHaveBeenCalledWith(expect.objectContaining({ status: 'STOPPING' }));
  expectAcceptedLifecycleResponse(sendResponse);
});

it.each([null, { recordingId: 'other' }, { recordingId: 'rec-1', surfaceBinding: null }])(
  'rejects stop failure when the terminal source binding is unavailable: %j',
  async (lease) => {
    ensureLeaseMock.mockResolvedValueOnce(lease);
    const sendResponse = createSendResponse();
    handleOffscreenError({ phase: 'stop', recordingId: 'rec-1' }, sendResponse);
    await flushAsyncRoute();
    expect(sendResponse).toHaveBeenCalledWith(expect.objectContaining({ success: false }));
    expect(updateTerminalMock).not.toHaveBeenCalled();
    expect(resetVideoRecordingRuntimeStateMock).not.toHaveBeenCalled();
  }
);

it('ignores stop failure after terminal hydration switches to recording B', async () => {
  ensureLeaseMock.mockImplementationOnce(async () => {
    getVideoRecordingIdMock.mockReturnValue('rec-2');
    return null;
  });
  const sendResponse = createSendResponse();
  handleOffscreenError({ phase: 'stop', recordingId: 'rec-1' }, sendResponse);
  await flushAsyncRoute();
  expect(updateTerminalMock).not.toHaveBeenCalled();
  expect(setRuntimeStateMock).not.toHaveBeenCalled();
  expectAcceptedLifecycleResponse(sendResponse);
});

it('keeps confirmed stopped evidence when a late error arrives', async () => {
  ensureLeaseMock.mockResolvedValueOnce({
    recordingId: 'rec-1',
    phase: 'terminal',
    terminal: { discard: true },
    surfaceBinding: { generation: 1, streamInstanceId: 'source-a' },
  });
  updateTerminalMock.mockResolvedValueOnce({ phase: 'terminal', terminal: { outcome: 'stopped' } });
  const sendResponse = createSendResponse();
  handleOffscreenError({ phase: 'stop', recordingId: 'rec-1' }, sendResponse);
  await flushAsyncRoute();
  expect(setRuntimeStateMock).not.toHaveBeenCalled();
  expect(clearActiveVideoRecordingLeaseMock).not.toHaveBeenCalled();
  expectAcceptedLifecycleResponse(sendResponse);
});

it('does not let delayed stop-error persistence for A change current B', async () => {
  const sendResponse = createSendResponse();
  const pending = createDeferred();
  updateTerminalMock.mockImplementationOnce(async () => {
    await pending.promise;
    return { phase: 'terminal', terminal: { outcome: 'failed' } };
  });
  handleOffscreenError({ error: 'stop failed', phase: 'stop', recordingId: 'rec-1' }, sendResponse);
  await flushAsyncRoute();
  getVideoRecordingIdMock.mockReturnValue('rec-2');
  pending.resolve();
  await flushAsyncRoute();
  expect(setRuntimeStateMock).not.toHaveBeenCalled();
  expect(clearActiveVideoRecordingLeaseMock).not.toHaveBeenCalled();
  expectAcceptedLifecycleResponse(sendResponse);
});

it('waits for saved-recording lease cleanup before acknowledging the lifecycle route', async () => {
  const sendResponse = createSendResponse();
  const cleanup = createDeferred();
  clearActiveVideoRecordingLeaseMock.mockReturnValueOnce(cleanup.promise);

  handleVideoSavedToIdb({ primaryRecordingId: 'rec-1', recordingId: 'rec-1' }, sendResponse);
  await flushAsyncRoute();

  expect(finishVideoRecordingStopMock).not.toHaveBeenCalled();
  expect(clearActiveVideoRecordingLeaseMock).toHaveBeenCalledWith('rec-1', {
    authority: 'durable-saved-result',
  });
  expect(sendResponse).not.toHaveBeenCalled();

  cleanup.resolve();
  await flushAsyncRoute();

  expect(finishVideoRecordingStopMock).toHaveBeenCalledOnce();
  expectAcceptedLifecycleResponse(sendResponse);
});

it('fails terminal lifecycle cleanup closed when capture-surface release reports an error', async () => {
  const sendResponse = createSendResponse();
  releaseVideoCaptureSurfaceMock.mockRejectedValue(new Error('surface already gone'));

  handleOffscreenError(
    { error: 'start failed', phase: 'start', recordingId: 'rec-1' },
    sendResponse
  );
  await flushAsyncRoute();
  expect(sendResponse).toHaveBeenLastCalledWith({ success: false, error: 'Internal error' });
  expect(clearActiveVideoRecordingLeaseMock).not.toHaveBeenCalled();

  vi.clearAllMocks();
  getVideoRecordingIdMock.mockReturnValue('rec-1');
  releaseVideoCaptureSurfaceMock.mockRejectedValue(new Error('surface already gone'));
  handleOffscreenError(
    { error: 'runtime failed', phase: 'runtime', recordingId: 'rec-1' },
    sendResponse
  );
  await flushAsyncRoute();
  expect(resetVideoRecordingRuntimeStateMock).not.toHaveBeenCalled();
  expect(sendResponse).toHaveBeenLastCalledWith({ success: false, error: 'Internal error' });

  vi.clearAllMocks();
  getVideoRecordingIdMock.mockReturnValue('rec-1');
  releaseVideoCaptureSurfaceMock.mockRejectedValue(new Error('surface already gone'));
  handleVideoSavedToIdb({ primaryRecordingId: 'rec-1', recordingId: 'rec-1' }, sendResponse);
  await flushAsyncRoute();
  expect(persistPendingVideoPostRecordResultMock).toHaveBeenCalledWith({
    primaryRecordingId: 'rec-1',
    projectId: null,
    recordingId: 'rec-1',
  });
  expect(commitPendingVideoPostRecordResultMock).not.toHaveBeenCalled();
  expect(finalizeRecordingDiagnosticsMock).not.toHaveBeenCalled();
  expect(resetVideoRecordingRuntimeStateMock).not.toHaveBeenCalled();
  expect(sendResponse).toHaveBeenLastCalledWith({ success: false, error: 'Internal error' });
});

it('restores the recording lease before accepting saved notifications after restart', async () => {
  const sendResponse = createSendResponse();
  getVideoRecordingIdMock.mockReturnValue(null);
  restoreCurrentRecordingFromLeaseMock.mockResolvedValue(true);

  expect(
    handleVideoSavedToIdb({ primaryRecordingId: 'rec-1', recordingId: 'rec-1' }, sendResponse)
  ).toEqual({
    handled: true,
    keepChannelOpen: true,
  });
  await flushAsyncRoute();

  expect(restoreCurrentRecordingFromLeaseMock).toHaveBeenCalledWith('rec-1');
  expect(finalizeRecordingDiagnosticsMock).toHaveBeenCalledWith('rec-1');
  expect(clearActiveVideoRecordingLeaseMock).toHaveBeenCalledWith('rec-1', {
    authority: 'durable-saved-result',
  });
  expectAcceptedLifecycleResponse(sendResponse);
});

it('stages a cold-worker completion without automatic editor navigation', async () => {
  const sendResponse = createSendResponse();
  let currentRecordingId: string | null = null;
  getVideoRecordingIdMock.mockImplementation(() => currentRecordingId);
  restoreCurrentRecordingFromLeaseMock.mockImplementationOnce(async () => {
    currentRecordingId = 'rec-cold-editor';
    return true;
  });

  handleVideoSavedToIdb(
    { primaryRecordingId: 'rec-cold-editor', recordingId: 'rec-cold-editor' },
    sendResponse
  );
  await flushAsyncRoute();

  expect(persistPendingVideoPostRecordResultMock).toHaveBeenCalledWith({
    primaryRecordingId: 'rec-cold-editor',
    projectId: null,
    recordingId: 'rec-cold-editor',
  });
  expect(commitPendingVideoPostRecordResultMock).toHaveBeenCalledWith('rec-cold-editor');
  expect(openVideoEditorPageMock).not.toHaveBeenCalled();
  expectAcceptedLifecycleResponse(sendResponse);
});

it('ignores stale offscreen recording errors and saved notifications', async () => {
  const sendResponse = createSendResponse();

  expect(
    handleOffscreenError({ error: 'old', phase: 'stop', recordingId: 'old-rec' }, sendResponse)
  ).toEqual({
    handled: true,
    keepChannelOpen: true,
  });
  await flushAsyncRoute();
  expect(resetRecordingTabIdMock).not.toHaveBeenCalled();
  expect(resetVideoRecordingRuntimeStateMock).not.toHaveBeenCalled();
  expectAcceptedLifecycleResponse(sendResponse);

  vi.mocked(removeVideoRecordingCompletionOutbox).mockResolvedValueOnce(false);
  handleVideoSavedToIdb({ primaryRecordingId: 'old-rec', recordingId: 'old-rec' }, sendResponse);
  await flushAsyncRoute();
  expect(finalizeRecordingDiagnosticsMock).not.toHaveBeenCalled();
  expect(openVideoEditorPageMock).not.toHaveBeenCalled();
  expect(consumePostRecordPopupActivationOwnedByPopupMock).not.toHaveBeenCalled();
  expectSupersededLifecycleResponse(sendResponse);
});

it('opens the video popup without navigating directly to the editor after save', async () => {
  const sendResponse = createSendResponse();

  getVideoRecordingIdMock.mockReturnValue('rec-2');
  expect(
    handleVideoSavedToIdb({ primaryRecordingId: 'rec-2', recordingId: 'rec-2' }, sendResponse)
  ).toEqual({
    handled: true,
    keepChannelOpen: true,
  });
  await flushAsyncRoute();
  expect(openVideoEditorPageMock).not.toHaveBeenCalled();
  expect(updateWindowMock).toHaveBeenCalledWith(4, { focused: true });
  expect(openPopupMock).toHaveBeenCalledWith();
  expect(persistPendingVideoPostRecordResultMock).toHaveBeenCalledWith({
    primaryRecordingId: 'rec-2',
    projectId: null,
    recordingId: 'rec-2',
  });
  expect(commitPendingVideoPostRecordResultMock).toHaveBeenCalledWith('rec-2');
  expect(clearCameraRecorderControlGrantMock).not.toHaveBeenCalled();
  expectAcceptedLifecycleResponse(sendResponse);

  getVideoRecordingIdMock.mockReturnValue('rec-3');
  handleVideoSavedToIdb(
    { primaryRecordingId: 'rec-3-window-1', projectId: 'project-1', recordingId: 'rec-3' },
    sendResponse
  );
  await flushAsyncRoute();
  expect(openVideoEditorPageMock).not.toHaveBeenCalled();
  expectAcceptedLifecycleResponse(sendResponse);

  getVideoRecordingIdMock.mockReturnValue(null);
  vi.mocked(removeVideoRecordingCompletionOutbox).mockResolvedValueOnce(false);
  handleVideoSavedToIdb({ primaryRecordingId: 'rec-4', recordingId: 'rec-4' }, sendResponse);
  await flushAsyncRoute();
  expect(openVideoEditorPageMock).not.toHaveBeenCalled();
  expectSupersededLifecycleResponse(sendResponse);
});

it('keeps the current action popup owner mounted after popup-initiated stop completion', async () => {
  const sendResponse = createSendResponse();
  consumePostRecordPopupActivationOwnedByPopupMock.mockReturnValueOnce(true);

  handleVideoSavedToIdb({ primaryRecordingId: 'rec-1', recordingId: 'rec-1' }, sendResponse);
  await flushAsyncRoute();

  expect(consumePostRecordPopupActivationOwnedByPopupMock).toHaveBeenCalledWith('rec-1');
  expect(updateWindowMock).not.toHaveBeenCalled();
  expect(openPopupMock).not.toHaveBeenCalled();
  expect(persistPendingVideoPostRecordResultMock).toHaveBeenCalledWith({
    primaryRecordingId: 'rec-1',
    projectId: null,
    recordingId: 'rec-1',
  });
  expect(commitPendingVideoPostRecordResultMock).toHaveBeenCalledWith('rec-1');
  expectAcceptedLifecycleResponse(sendResponse);
});

it('accepts a completed replay without requiring the original recording tab', async () => {
  const sendResponse = createSendResponse();
  getRecordingTabIdMock.mockReturnValue(null);
  readStoredVideoPostRecordResultMock.mockResolvedValue({
    acknowledgedBy: null,
    createdAt: 1,
    expiresAt: null,
    result: { primaryRecordingId: 'rec-1', projectId: null, recordingId: 'rec-1' },
    status: 'ready',
  });

  handleVideoSavedToIdb({ primaryRecordingId: 'rec-1', recordingId: 'rec-1' }, sendResponse);
  await flushAsyncRoute();

  expect(openPopupMock).not.toHaveBeenCalled();
  expect(persistPendingVideoPostRecordResultMock).not.toHaveBeenCalled();
  expectAcceptedLifecycleResponse(sendResponse);
});

it('keeps post-record completion accepted when the recording tab is gone before popup activation', async () => {
  const sendResponse = createSendResponse();
  getTabMock.mockRejectedValueOnce(new Error('No tab with id: 17.'));

  handleVideoSavedToIdb({ primaryRecordingId: 'rec-1', recordingId: 'rec-1' }, sendResponse);
  await flushAsyncRoute();

  expect(updateWindowMock).not.toHaveBeenCalled();
  expect(openPopupMock).not.toHaveBeenCalled();
  expectAcceptedLifecycleResponse(sendResponse);
});

it('opens the post-record popup from a restored recording lease after volatile stop state was cleared', async () => {
  const sendResponse = createSendResponse();
  getVideoRecordingIdMock.mockReturnValue(null);
  getRecordingTabIdMock.mockReturnValue(null);
  restoreCurrentRecordingFromLeaseMock.mockImplementation(async (recordingId: string) => {
    getVideoRecordingIdMock.mockReturnValue(recordingId);
    getRecordingTabIdMock.mockReturnValue(17);
    return true;
  });

  handleVideoSavedToIdb({ primaryRecordingId: 'rec-1', recordingId: 'rec-1' }, sendResponse);
  await flushAsyncRoute();

  expect(restoreCurrentRecordingFromLeaseMock).toHaveBeenCalledWith('rec-1');
  expect(getTabMock).toHaveBeenCalledWith(17);
  expect(updateWindowMock).toHaveBeenCalledWith(4, { focused: true });
  expect(openPopupMock).toHaveBeenCalledWith();
  expectAcceptedLifecycleResponse(sendResponse);
});

it.each(['Cannot show popup for an inactive window.', 'Failed to open popup.'])(
  'focuses the recording window and retries the post-record popup after %s',
  async (errorMessage) => {
    const sendResponse = createSendResponse();
    openPopupMock.mockRejectedValueOnce(new Error(errorMessage)).mockResolvedValueOnce(undefined);

    handleVideoSavedToIdb({ primaryRecordingId: 'rec-1', recordingId: 'rec-1' }, sendResponse);
    await flushAsyncRoute();

    expect(updateWindowMock).toHaveBeenCalledWith(4, { focused: true });
    expect(openPopupMock).toHaveBeenNthCalledWith(1);
    expect(openPopupMock).toHaveBeenNthCalledWith(2);
    expectAcceptedLifecycleResponse(sendResponse);
  }
);

it('keeps post-record completion accepted when the action popup activation retry is rejected', async () => {
  const sendResponse = createSendResponse();
  openPopupMock.mockRejectedValue(new Error('Failed to open popup.'));

  handleVideoSavedToIdb({ primaryRecordingId: 'rec-1', recordingId: 'rec-1' }, sendResponse);
  await flushAsyncRoute();

  expect(openPopupMock).toHaveBeenNthCalledWith(1);
  expect(openPopupMock).toHaveBeenNthCalledWith(2);
  expectAcceptedLifecycleResponse(sendResponse);
});

it('opens the post-record popup when persistence is already synchronized', async () => {
  const sendResponse = createSendResponse();
  persistPendingVideoPostRecordResultMock.mockResolvedValueOnce('acknowledged');

  handleVideoSavedToIdb({ primaryRecordingId: 'rec-1', recordingId: 'rec-1' }, sendResponse);
  await flushAsyncRoute();

  expect(commitPendingVideoPostRecordResultMock).not.toHaveBeenCalled();
  expect(updateWindowMock).toHaveBeenCalledWith(4, { focused: true });
  expect(openPopupMock).toHaveBeenCalledWith();
  expectAcceptedLifecycleResponse(sendResponse);
});

it.each(['ready', 'acknowledged'] as const)(
  'waits for window restoration before opening the popup for a %s result',
  async (status) => {
    const release = createDeferred();
    releaseVideoCaptureSurfaceMock.mockReturnValueOnce(release.promise);
    readStoredVideoPostRecordResultMock.mockResolvedValue({
      acknowledgedBy: null,
      createdAt: 1,
      expiresAt: null,
      result: { primaryRecordingId: 'rec-1', projectId: null, recordingId: 'rec-1' },
      status,
    });
    const response = createSendResponse();
    handleVideoSavedToIdb({ primaryRecordingId: 'rec-1', recordingId: 'rec-1' }, response);
    await flushAsyncRoute();
    expect(openPopupMock).not.toHaveBeenCalled();
    release.resolve();
    await flushAsyncRoute();
    expect(openPopupMock).toHaveBeenCalledOnce();
  }
);

it.each(['ready', 'acknowledged'] as const)(
  'waits for restoration when synchronization returns %s',
  async (status) => {
    const release = createDeferred();
    releaseVideoCaptureSurfaceMock.mockReturnValueOnce(release.promise);
    persistPendingVideoPostRecordResultMock.mockResolvedValueOnce(status);
    handleVideoSavedToIdb(
      { primaryRecordingId: 'rec-1', recordingId: 'rec-1' },
      createSendResponse()
    );
    await flushAsyncRoute();
    expect(openPopupMock).not.toHaveBeenCalled();
    release.resolve();
    await flushAsyncRoute();
    expect(openPopupMock).toHaveBeenCalledOnce();
  }
);

vi.mock('../../recording-completion', async (original) => ({
  ...(await original<typeof import('../../recording-completion')>()),
  restoreCurrentRecordingFromLease: restoreCurrentRecordingFromLeaseMock,
}));
