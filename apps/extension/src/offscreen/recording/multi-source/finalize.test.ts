import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_VIDEO_SETTINGS } from '@sniptale/runtime-contracts/video/types/defaults';
import type { FinalizedRecordingStagingArtifact } from '../../../composition/persistence/recordings/staging';
import { createPreparedRecordingAssetForTest } from '../../../composition/persistence/recordings/staging/test-support';
import type { MultiSourceRecorder, MultiSourceSession } from './state';
import { createMultiSourceLifecycle } from './state';
import { TestMediaRecorder } from './media-recorder.test-support';

const {
  commitProjectMock,
  createProjectMock,
  notifySavedMock,
  notifyStoppedMock,
  saveBatchMock,
  loadSettingsMock,
} = vi.hoisted(() => ({
  commitProjectMock: vi.fn(),
  createProjectMock: vi.fn(() => ({ id: 'project-1' })),
  notifySavedMock: vi.fn(),
  notifyStoppedMock: vi.fn(),
  saveBatchMock: vi.fn(),
  loadSettingsMock: vi.fn(),
}));

vi.mock('../../../composition/persistence/settings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../composition/persistence/settings')>()),
  loadSettings: loadSettingsMock,
}));

vi.mock('../../../composition/persistence/projects/index-mutations', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../composition/persistence/projects/index-mutations')
  >()),
  commitVideoProjectMutation: commitProjectMock,
}));
vi.mock('../../../features/video/project/factories/multi-source-recording', async (original) => ({
  ...(await original<
    typeof import('../../../features/video/project/factories/multi-source-recording')
  >()),
  createVideoProjectFromMultiSourceRecording: createProjectMock,
}));
vi.mock('../../../workflows/media-hub/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../workflows/media-hub/store')>()),
  saveRecordingsBatchWithCompletionSafely: saveBatchMock,
}));
vi.mock('./messages', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./messages')>()),
  notifyMultiSourceSaved: notifySavedMock,
  notifyMultiSourceStopped: notifyStoppedMock,
}));

import { finalizeSession } from './finalize';

function createArtifact(id: string, mimeType = 'video/webm'): FinalizedRecordingStagingArtifact {
  const file = new File([id], `${id}.webm`, { type: mimeType });
  return {
    artifactId: id,
    asset: createPreparedRecordingAssetForTest(file, id),
    filename: file.name,
    mimeType,
    size: file.size,
  };
}

function createRecorder(id: string, index: number): MultiSourceRecorder {
  const recorder = new TestMediaRecorder();
  return {
    artifact: createArtifact(id),
    artifactSession: {
      abort: vi.fn(),
      recorder,
      setLifecycleCallbacks: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    },
    label: `Source ${index + 1}`,
    recorder,
    recordingId: id,
    sourceIndex: index,
    stream: recorder.stream,
    trackSettings: { frameRate: 30, height: 720, width: 1280 },
  };
}

function createSession(id: string): MultiSourceSession {
  return {
    audioRecorder: null,
    durationTimer: null,
    lifecycle: createMultiSourceLifecycle(),
    recorders: [createRecorder(`${id}-window-1`, 0), createRecorder(`${id}-window-2`, 1)],
    recordingId: id,
    settings: DEFAULT_VIDEO_SETTINGS,
    staging: {
      abort: vi.fn().mockResolvedValue(undefined),
      delete: vi.fn().mockResolvedValue(undefined),
      getPendingBytes: vi.fn(() => 0),
      openArtifact: vi.fn(),
    },
    startedAt: Date.now() - 1_000,
    stopPromise: null,
    stopReject: null,
    stopResolve: null,
    webcamRecorder: null,
  };
}

function addWebcam(session: MultiSourceSession) {
  const webcam = createRecorder(session.recordingId + '-webcam', 3);
  session.webcamRecorder = {
    artifact: webcam.artifact,
    artifactSession: webcam.artifactSession,
    filenameSuffix: '-webcam',
    kind: 'webcam',
    recorder: webcam.recorder,
    recordingId: webcam.recordingId,
    release: vi.fn(),
    sourceLabel: 'Desk camera',
    stream: webcam.stream,
    trackSettings: webcam.trackSettings,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  saveBatchMock.mockResolvedValue(undefined);
  commitProjectMock.mockResolvedValue(undefined);
  notifySavedMock.mockResolvedValue(undefined);
  notifyStoppedMock.mockResolvedValue(undefined);
  loadSettingsMock.mockRejectedValue(new Error('settings unavailable'));
});

describe('multi-source finalization', () => {
  it.each(['temporary', 'library'] as const)(
    'commits every required artifact and completion once before staging deletion',
    async (recordingDestination) => {
      const session = createSession('multi-batch');
      loadSettingsMock.mockResolvedValueOnce({
        localStoragePolicy: { defaultDestination: 'temporary', recordingDestination },
      });
      await finalizeSession(session);

      expect(saveBatchMock).toHaveBeenCalledOnce();
      expect(saveBatchMock.mock.calls[0]?.[0]).toHaveLength(2);
      expect(saveBatchMock.mock.calls[0]?.[0]).toEqual([
        expect.objectContaining({
          recordingGroup: {
            dimensions: { height: 720, width: 1280 },
            groupId: 'multi-batch',
            order: 0,
            role: 'display',
            sourceLabel: 'Source 1',
          },
          storageClass: recordingDestination,
        }),
        expect.objectContaining({
          recordingGroup: {
            dimensions: { height: 720, width: 1280 },
            groupId: 'multi-batch',
            order: 1,
            role: 'display',
            sourceLabel: 'Source 2',
          },
          storageClass: recordingDestination,
        }),
      ]);
      expect(saveBatchMock.mock.calls[0]?.[1]).toEqual({
        primaryRecordingId: 'multi-batch-window-1',
        projectId: null,
        recordingId: 'multi-batch',
      });
      expect(createProjectMock).not.toHaveBeenCalled();
      expect(commitProjectMock).not.toHaveBeenCalled();
      expect(saveBatchMock.mock.invocationCallOrder[0]).toBeLessThan(
        vi.mocked(session.staging.delete).mock.invocationCallOrder[0]!
      );
      expect(notifySavedMock).toHaveBeenCalledExactlyOnceWith(saveBatchMock.mock.calls[0]?.[1]);
      expect(saveBatchMock).toHaveBeenCalledBefore(notifySavedMock);
      expect(notifyStoppedMock).toHaveBeenCalledExactlyOnceWith('multi-batch');
    }
  );

  it('forwards every durable source incarnation to atomic publication', async () => {
    const session = createSession('multi-recovery-source');
    for (const source of session.recorders) {
      source.artifact!.recoverySource = {
        id: source.recordingId,
        incarnation: `writer-${source.sourceIndex}`,
        epoch: 'storage',
      };
    }
    await finalizeSession(session);
    const inputs = saveBatchMock.mock.lastCall![0];
    expect(inputs.map((input: { recoverySource?: unknown }) => input.recoverySource)).toEqual(
      session.recorders.map((source) => source.artifact!.recoverySource)
    );
  });

  it.each(['missing', 'empty', 'dimensions'] as const)(
    'rejects %s camera input before group publication',
    async (failure) => {
      const session = createSession('camera');
      addWebcam(session);
      const camera = session.webcamRecorder!;
      if (failure === 'missing') camera.artifact = null;
      if (failure === 'empty') camera.artifact = { ...camera.artifact!, size: 0 };
      if (failure === 'dimensions') camera.trackSettings = {};
      await expect(finalizeSession(session)).rejects.toThrow(
        failure === 'dimensions' ? 'dimensions' : 'no finalized media'
      );
      expect(saveBatchMock).not.toHaveBeenCalled();
      expect(notifySavedMock).not.toHaveBeenCalled();
    }
  );

  it('marks display, microphone, and webcam members with stable group roles and order', async () => {
    const session = createSession('multi-role');
    session.audioRecorder = createRecorder('multi-role-microphone', 2);
    addWebcam(session);
    await finalizeSession(session);

    const inputs = saveBatchMock.mock.calls[0]?.[0] ?? [];
    expect(inputs.map((input: { id: string }) => input.id)).toEqual([
      'multi-role-window-1',
      'multi-role-window-2',
      'multi-role-microphone',
      'multi-role-webcam',
    ]);
    expect(
      inputs.every(
        (input: { recordingGroup: { groupId: string } }) =>
          input.recordingGroup.groupId === session.recordingId
      )
    ).toBe(true);
    expect(inputs.map((input: { recordingGroup?: unknown }) => input.recordingGroup)).toEqual([
      expect.objectContaining({ order: 0, role: 'display' }),
      expect.objectContaining({ order: 1, role: 'display' }),
      expect.objectContaining({ order: 2, role: 'microphone' }),
      expect.objectContaining({
        order: 3,
        role: 'webcam',
        sourceLabel: 'Desk camera',
        dimensions: { width: 1280, height: 720 },
      }),
    ]);
  });

  it('does not create a project or delete staging when the atomic media batch fails', async () => {
    const session = createSession('multi-batch-failure');
    saveBatchMock.mockRejectedValueOnce(new Error('batch failed'));

    await expect(finalizeSession(session)).rejects.toThrow('batch failed');
    expect(commitProjectMock).not.toHaveBeenCalled();
    expect(session.staging.delete).not.toHaveBeenCalled();
  });

  it('still notifies the original group when post-commit staging cleanup fails', async () => {
    const session = createSession('multi-cleanup-failure');
    vi.mocked(session.staging.delete).mockRejectedValueOnce(new Error('cleanup failed'));

    await expect(finalizeSession(session)).resolves.toBeUndefined();
    expect(commitProjectMock).not.toHaveBeenCalled();
    expect(notifySavedMock).toHaveBeenCalledWith(
      expect.objectContaining({ recordingId: 'multi-cleanup-failure' })
    );
    expect(session.staging.abort).not.toHaveBeenCalled();
  });
});
