import { legacyQuickEditProjectId } from '../../composition/persistence/media-library/legacy-projects';
import eventsFixture from '../../features/video/project/recording-events/fixtures.json';
import { VideoWorkspaceError } from '../../composition/persistence/review-workspaces/store';
import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  media: vi.fn(),
  recording: vi.fn(),
  asset: vi.fn(),
  export: vi.fn(),
  telemetry: vi.fn(),
  open: vi.fn(),
  read: vi.fn(),
  publish: vi.fn(),
  prepare: vi.fn(),
  dispose: vi.fn(),
  duration: vi.fn(),
  metadataDuration: vi.fn(),
  metadata: vi.fn(),
}));
vi.mock('../sync-transfer/editing-admission', () => ({
  ensureNativeEditingRootAvailable: mocks.prepare,
}));
vi.mock('../../composition/persistence/media-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../composition/persistence/media-library')>()),
  getMediaLibraryEntry: mocks.media,
}));
vi.mock('../../composition/persistence/recordings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../composition/persistence/recordings')>()),
  getRecording: mocks.recording,
}));
vi.mock('../../composition/persistence/projects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../composition/persistence/projects')>()),
  getProjectAsset: mocks.asset,
}));
vi.mock('../../composition/persistence/projects/index.exports', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../composition/persistence/projects/index.exports')
  >()),
  getProjectExport: mocks.export,
}));
vi.mock('../../composition/persistence/recordings/telemetry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../composition/persistence/recordings/telemetry')>()),
  getRecordingTelemetry: mocks.telemetry,
}));
vi.mock('../../composition/persistence/review-workspaces/store', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../composition/persistence/review-workspaces/store')
  >()),
  readVideoWorkspaceOpening: mocks.open,
  readVideoWorkspace: mocks.read,
}));
vi.mock('../../features/media-hub/events', () => ({
  publishMediaHubLibraryChanged: mocks.publish,
}));
vi.mock('mediabunny', () => ({
  ALL_FORMATS: [],
  BlobSource: class {},
  Input: class {
    dispose = mocks.dispose;
    computeDuration = mocks.duration;
    getDurationFromMetadata = mocks.metadataDuration;
    getMetadataTags = mocks.metadata;
    async getPrimaryVideoTrack() {
      return { getDisplayWidth: async () => 360, getDisplayHeight: async () => 640 };
    }
    async getMimeType() {
      return 'video/webm';
    }
  },
}));
import { loadVideoReviewSource, refreshVideoReviewRecordingHistory } from './source';
import { projectReviewTelemetry } from '../../features/video/review/telemetry';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.metadata.mockResolvedValue({});
  mocks.read.mockResolvedValue(null);
  mocks.media.mockResolvedValue({
    filename: 'clip.webm',
    mimeType: 'video/webm',
    source: { kind: 'recording', recordingId: 'r' },
  });
  mocks.recording.mockResolvedValue({
    assetId: 'immutable-file',
    file: new File(['video'], 'clip.webm', { type: 'video/webm' }),
  });
  mocks.duration.mockResolvedValue(12);
  mocks.metadataDuration.mockResolvedValue(null);
  mocks.telemetry.mockResolvedValue(undefined);
  mocks.open.mockResolvedValue({ snapshot: { workspace: {}, draft: null } });
});

it('binds the decoded oriented source to the immutable file identity before opening', async () => {
  const result = await loadVideoReviewSource('recording:r', new AbortController().signal);
  expect(result.source).toMatchObject({ duration: 12, width: 360, height: 640, size: 5 });
  expect(mocks.open).toHaveBeenCalledWith({
    aggregateId: expect.stringMatching(/^recording:quick-project:/),
    sourceMediaId: 'recording:r',
    source: result.source,
    expectedSourceAssetId: 'immutable-file',
  });
  expect(mocks.publish).not.toHaveBeenCalled();
  expect(mocks.dispose).toHaveBeenCalledOnce();
});

it('loads saved action history using the recording identity and exposes its source-time markers', async () => {
  const telemetry = {
    recordingId: 'r',
    captureMode: 'TAB',
    createdAt: 1,
    updatedAt: 1,
    viewport: null,
    cursorTrack: null,
    signals: [],
    actionEvents: [
      {
        id: 'click',
        kind: 'CLICK' as const,
        time: 2,
        duration: 0.2,
        point: { x: 50, y: 60 },
        label: '',
        data: {},
        preset: 'NONE' as const,
      },
    ],
  };
  mocks.telemetry.mockResolvedValueOnce(telemetry);
  const result = await loadVideoReviewSource('recording:r', new AbortController().signal);
  expect(mocks.telemetry).toHaveBeenCalledWith('r');
  expect(result.telemetry).toEqual(telemetry);
  expect(projectReviewTelemetry(result.telemetry!, result.source.duration).markers).toEqual([
    {
      ref: { kind: 'action', id: 'click' },
      eventType: 'CLICK',
      audio: { family: 'mouse' },
      start: 2,
      end: 2.2,
      targetSemantics: { kind: 'unknown', source: 'unknown' },
    },
  ]);
});

it('aborts loading without creating a session and releases the parser', async () => {
  let resolveDuration: (duration: number) => void = () => undefined;
  mocks.duration.mockImplementation(
    () =>
      new Promise<number>((resolve) => {
        resolveDuration = resolve;
      })
  );
  const controller = new AbortController();
  const pending = loadVideoReviewSource('recording:r', controller.signal);
  await vi.waitFor(() => expect(mocks.duration).toHaveBeenCalled());
  controller.abort();
  resolveDuration(12);
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(mocks.dispose).toHaveBeenCalled();
  expect(mocks.open).not.toHaveBeenCalled();
});

it('opens project exports and ready project assets without inferring recording telemetry', async () => {
  const entry = {
    assetId: 'project-bytes',
    file: new File(['bytes'], 'clip.webm', { type: 'video/webm' }),
  };
  mocks.export.mockResolvedValue(entry);
  mocks.media.mockResolvedValue({
    filename: 'export.webm',
    mimeType: 'video/webm',
    source: { kind: 'project-export', exportId: 'export' },
  });
  await loadVideoReviewSource('project-export:export', new AbortController().signal);
  expect(mocks.export).toHaveBeenCalledWith('export');
  mocks.asset.mockResolvedValue({ status: 'ready', entry });
  mocks.media.mockResolvedValue({
    filename: 'asset.webm',
    mimeType: 'video/webm',
    source: { kind: 'project-asset', projectAssetId: 'asset' },
  });
  await loadVideoReviewSource('project-asset:asset', new AbortController().signal);
  expect(mocks.asset).toHaveBeenCalledWith('asset');
  expect(mocks.telemetry).not.toHaveBeenCalled();
  mocks.asset.mockResolvedValue({ status: 'missing' });
  await expect(
    loadVideoReviewSource('project-asset:asset', new AbortController().signal)
  ).rejects.toThrow('video-review-open:source:unavailable');
});

it('rejects unavailable, non-video and invalid-duration sources before persisting a session', async () => {
  for (const media of [
    null,
    { mimeType: 'image/png' },
    { mimeType: 'video/webm', source: { kind: 'screenshot' } },
  ]) {
    mocks.media.mockResolvedValueOnce(media);
    await expect(loadVideoReviewSource('media', new AbortController().signal)).rejects.toThrow();
  }
  mocks.duration.mockResolvedValueOnce(Number.NaN);
  await expect(loadVideoReviewSource('media', new AbortController().signal)).rejects.toThrow(
    'metadata'
  );
  expect(mocks.open).not.toHaveBeenCalled();
});

it('uses declared container duration when the last WebM packet has no inferred duration', async () => {
  mocks.metadataDuration.mockResolvedValue(8);
  mocks.duration.mockResolvedValue(7.98);
  const result = await loadVideoReviewSource('recording:r', new AbortController().signal);
  expect(result.source.duration).toBe(8);
  expect(mocks.duration).not.toHaveBeenCalled();
});

it('preserves exported acquisition facts without rebuilding them from current telemetry', async () => {
  const recordingMetadata = {
    captureMode: 'CAMERA',
    displaySurface: null,
    actionCount: 3,
    hasPointer: false,
  };
  mocks.media.mockResolvedValueOnce({
    filename: 'copy.webm',
    mimeType: 'video/webm',
    source: { kind: 'recording', recordingId: 'copy' },
    recordingMetadata,
  });
  const result = await loadVideoReviewSource('recording:copy', new AbortController().signal);
  expect(result.recordingMetadata).toEqual(recordingMetadata);
  expect(result.telemetry).toBeNull();
});

it.each([
  ['library', 'media'],
  ['source', 'recording'],
  ['metadata', 'metadata'],
  ['telemetry', 'telemetry'],
  ['workspace', 'open'],
] as const)('reports fixed %s stage without retaining exception data', async (stage, method) => {
  mocks[method].mockRejectedValueOnce(new Error('private-file-name SECRET_PAYLOAD'));
  await expect(
    loadVideoReviewSource('private-id', new AbortController().signal)
  ).rejects.toMatchObject({
    stage,
    reason: 'unknown',
    message: `video-review-open:${stage}:unknown`,
  });
});
it.each(['invalid', 'conflict', 'missing-media', 'changed-source'] as const)(
  'preserves typed workspace refusal %s',
  async (code) => {
    mocks.open.mockRejectedValueOnce({ code, secret: 'private-content' });
    await expect(
      loadVideoReviewSource('private-id', new AbortController().signal)
    ).rejects.toMatchObject({ stage: 'workspace', reason: code });
  }
);
it('keeps aborted workspace admission a cancellation', async () => {
  const controller = new AbortController();
  mocks.open.mockImplementationOnce(() => {
    controller.abort();
    throw new Error('private');
  });
  await expect(loadVideoReviewSource('private-id', controller.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
});

it('carries structured workspace validation details without raw errors', async () => {
  const diagnostic = {
    check: 'history-replay' as const,
    reason: 'no-change' as const,
    operationIndex: 2,
    target: 'advancedContent' as const,
    cursor: 3,
    historyLength: 4,
  };
  mocks.open.mockRejectedValueOnce(new VideoWorkspaceError('invalid', diagnostic));
  await expect(
    loadVideoReviewSource('private-id', new AbortController().signal)
  ).rejects.toMatchObject({ stage: 'workspace', reason: 'invalid', diagnostic });
});

it.each(['selected', 'migrated'] as const)(
  'classifies an invalid %s workspace read before inspecting video bytes',
  async (route) => {
    const diagnostic = { check: 'workspace-envelope', reason: 'invalid' } as const;
    if (route === 'migrated') mocks.read.mockResolvedValueOnce(null);
    mocks.read.mockRejectedValueOnce(new VideoWorkspaceError('invalid', diagnostic));

    await expect(
      loadVideoReviewSource('recording:r', new AbortController().signal)
    ).rejects.toMatchObject({ stage: 'workspace', reason: 'invalid', diagnostic });
    expect(mocks.recording).not.toHaveBeenCalled();
    expect(mocks.open).not.toHaveBeenCalled();
  }
);

it.each(['changed-source', 'missing-media'] as const)(
  'keeps migrated Review resource failure %s on the Library path',
  async (code) => {
    mocks.read.mockResolvedValueOnce(null).mockRejectedValueOnce(new VideoWorkspaceError(code));

    await expect(
      loadVideoReviewSource('recording:r', new AbortController().signal)
    ).rejects.toMatchObject({ stage: 'library', reason: code });
    expect(mocks.prepare).not.toHaveBeenCalled();
    expect(mocks.recording).not.toHaveBeenCalled();
  }
);

it('leaves Library notifications to the first save when a read-only opening is cancelled', async () => {
  const abort = new AbortController();
  mocks.open.mockImplementationOnce(async () => {
    expect(mocks.publish).not.toHaveBeenCalled();
    abort.abort();
    return { snapshot: { workspace: {}, draft: null } };
  });
  await expect(loadVideoReviewSource('recording:r', abort.signal)).rejects.toThrow();
  expect(mocks.publish).not.toHaveBeenCalled();
  mocks.open.mockRejectedValueOnce(new Error('read refused'));
  await expect(
    loadVideoReviewSource('recording:r', new AbortController().signal)
  ).rejects.toThrow();
  expect(mocks.publish).not.toHaveBeenCalled();
});

it('refuses a vanished explicit project without opening an original of the same name', async () => {
  await expect(
    loadVideoReviewSource('recording:r', new AbortController().signal, undefined, true)
  ).rejects.toMatchObject({ stage: 'library', reason: 'unavailable' });
  expect(mocks.read).toHaveBeenCalledExactlyOnceWith('recording:r');
  expect(mocks.media).not.toHaveBeenCalled();
  expect(mocks.open).not.toHaveBeenCalled();
});

it('opens an archived quick project from its original media without changing workspace identity', async () => {
  mocks.read.mockResolvedValue({ workspace: { sourceMediaId: 'recording:r' }, draft: null });
  mocks.open.mockResolvedValue({
    snapshot: { workspace: { project: { name: 'Previous edit' } }, draft: null },
  });
  const loaded = await loadVideoReviewSource(
    'quick-project:archived',
    new AbortController().signal
  );
  expect(mocks.media).toHaveBeenCalledWith('recording:r');
  expect(mocks.open).toHaveBeenCalledWith({
    aggregateId: 'quick-project:archived',
    requireExisting: true,
    source: loaded.source,
    expectedSourceAssetId: 'immutable-file',
  });
  expect(loaded.filename).toBe('Previous edit');
});

it('exposes compact stream bindings for an original recording', async () => {
  mocks.media.mockResolvedValueOnce({
    filename: 'original.webm',
    mimeType: 'video/webm',
    source: { kind: 'recording', recordingId: 'r' },
  });
  mocks.telemetry.mockResolvedValueOnce({
    recordingId: 'r',
    captureMode: null,
    createdAt: 1,
    updatedAt: 2,
    viewport: null,
    cursorTrack: null,
    actionEvents: [],
    signals: [],
    recordingEvents: eventsFixture.descriptor,
  });
  const result = await loadVideoReviewSource('recording:r', new AbortController().signal);
  expect(result.telemetry?.recordingEvents).toEqual(eventsFixture.descriptor);
  expect(result.historyProject?.actionFeedback?.[0]?.events).toEqual(eventsFixture.descriptor);
  expect(result.historyProject?.actionEvents).toEqual([]);
});

it('rejects a replacement recording before reading late history', async () => {
  await expect(
    refreshVideoReviewRecordingHistory(
      { recordingId: 'r', assetId: 'replaced', filename: 'clip.webm' },
      { duration: 12, width: 360, height: 640, size: 5, mimeType: 'video/webm' },
      new AbortController().signal
    )
  ).rejects.toMatchObject({ stage: 'telemetry', reason: 'changed-source' });
  expect(mocks.telemetry).not.toHaveBeenCalled();
  expect(mocks.open).not.toHaveBeenCalled();
  expect(mocks.dispose).not.toHaveBeenCalled();
});

it('resumes the migrated Quick Edit project when a legacy link still names its original', async () => {
  const sourceMediaId = 'recording:r';
  const id = legacyQuickEditProjectId({
    id: sourceMediaId,
    source: { kind: 'recording', recordingId: 'r' },
  });
  mocks.read.mockResolvedValueOnce(null).mockResolvedValueOnce({
    workspace: { aggregateId: id, sourceMediaId },
    draft: null,
  });
  const loaded = await loadVideoReviewSource(sourceMediaId, new AbortController().signal);
  expect(mocks.prepare).toHaveBeenCalledExactlyOnceWith({ rootKind: 'video-review', rootId: id });
  expect(mocks.open).toHaveBeenCalledExactlyOnceWith({
    aggregateId: id,
    requireExisting: true,
    source: loaded.source,
    expectedSourceAssetId: 'immutable-file',
  });
  expect(mocks.publish).not.toHaveBeenCalled();
});

it.each([
  'workspace',
  'media',
  'migrated',
  'admission',
  'original',
  'metadata',
  'telemetry',
] as const)(
  'stops after %s settles when aborted without starting subsequent reads or opens',
  async (boundary) => {
    const deferred = <T>() => {
      let resolve!: (value: T) => void;
      const promise = new Promise<T>((done) => {
        resolve = done;
      });
      return { promise, resolve };
    };
    const sourceMediaId = 'recording:r';
    const migratedId = legacyQuickEditProjectId({
      id: sourceMediaId,
      source: { kind: 'recording', recordingId: 'r' },
    });
    const migratedWorkspace = {
      workspace: { aggregateId: migratedId, sourceMediaId },
      draft: null,
    };
    const mediaEntry = {
      filename: 'clip.webm',
      mimeType: 'video/webm',
      source: { kind: 'recording' as const, recordingId: 'r' },
    };
    const originalEntry = {
      assetId: 'immutable-file',
      file: new File(['video'], 'clip.webm', { type: 'video/webm' }),
    };

    const controller = new AbortController();
    let release!: () => void;
    let waitForBoundary!: () => Promise<void>;

    if (boundary === 'workspace') {
      const gate = deferred<null>();
      mocks.read.mockImplementationOnce(() => gate.promise);
      waitForBoundary = () => vi.waitFor(() => expect(mocks.read).toHaveBeenCalledOnce());
      release = () => gate.resolve(null);
    } else if (boundary === 'media') {
      const gate = deferred<typeof mediaEntry>();
      mocks.media.mockImplementationOnce(() => gate.promise);
      waitForBoundary = () => vi.waitFor(() => expect(mocks.media).toHaveBeenCalledOnce());
      release = () => gate.resolve(mediaEntry);
    } else if (boundary === 'migrated') {
      const gate = deferred<typeof migratedWorkspace>();
      mocks.read.mockResolvedValueOnce(null).mockImplementationOnce(() => gate.promise);
      waitForBoundary = () => vi.waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(2));
      release = () => gate.resolve(migratedWorkspace);
    } else if (boundary === 'admission') {
      const gate = deferred<void>();
      mocks.read.mockResolvedValueOnce(null).mockResolvedValueOnce(migratedWorkspace);
      mocks.prepare.mockImplementationOnce(() => gate.promise);
      waitForBoundary = () => vi.waitFor(() => expect(mocks.prepare).toHaveBeenCalledOnce());
      release = () => gate.resolve(undefined);
    } else if (boundary === 'original') {
      const gate = deferred<typeof originalEntry>();
      mocks.recording.mockImplementationOnce(() => gate.promise);
      waitForBoundary = () => vi.waitFor(() => expect(mocks.recording).toHaveBeenCalledOnce());
      release = () => gate.resolve(originalEntry);
    } else if (boundary === 'metadata') {
      const gate = deferred<Record<string, never>>();
      mocks.metadata.mockImplementationOnce(() => gate.promise);
      waitForBoundary = () => vi.waitFor(() => expect(mocks.metadata).toHaveBeenCalledOnce());
      release = () => gate.resolve({});
    } else {
      const gate = deferred<undefined>();
      mocks.telemetry.mockImplementationOnce(() => gate.promise);
      waitForBoundary = () => vi.waitFor(() => expect(mocks.telemetry).toHaveBeenCalledOnce());
      release = () => gate.resolve(undefined);
    }

    const pending = loadVideoReviewSource(sourceMediaId, controller.signal);
    await waitForBoundary();
    controller.abort(new DOMException('Local data deleted', 'AbortError'));
    release();

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(mocks.open).not.toHaveBeenCalled();
    if (boundary === 'workspace') {
      expect(mocks.media).not.toHaveBeenCalled();
      expect(mocks.prepare).not.toHaveBeenCalled();
      expect(mocks.recording).not.toHaveBeenCalled();
      expect(mocks.dispose).not.toHaveBeenCalled();
      expect(mocks.telemetry).not.toHaveBeenCalled();
    } else if (boundary === 'media') {
      expect(mocks.read).toHaveBeenCalledOnce();
      expect(mocks.prepare).not.toHaveBeenCalled();
      expect(mocks.recording).not.toHaveBeenCalled();
      expect(mocks.dispose).not.toHaveBeenCalled();
      expect(mocks.telemetry).not.toHaveBeenCalled();
    } else if (boundary === 'migrated') {
      expect(mocks.prepare).not.toHaveBeenCalled();
      expect(mocks.recording).not.toHaveBeenCalled();
      expect(mocks.dispose).not.toHaveBeenCalled();
      expect(mocks.telemetry).not.toHaveBeenCalled();
    } else if (boundary === 'admission') {
      expect(mocks.recording).not.toHaveBeenCalled();
      expect(mocks.dispose).not.toHaveBeenCalled();
      expect(mocks.telemetry).not.toHaveBeenCalled();
    } else if (boundary === 'original') {
      expect(mocks.metadataDuration).not.toHaveBeenCalled();
      expect(mocks.duration).not.toHaveBeenCalled();
      expect(mocks.dispose).not.toHaveBeenCalled();
      expect(mocks.telemetry).not.toHaveBeenCalled();
    } else if (boundary === 'metadata') {
      expect(mocks.dispose).toHaveBeenCalled();
      expect(mocks.telemetry).not.toHaveBeenCalled();
    } else {
      expect(mocks.dispose).toHaveBeenCalledOnce();
    }
  }
);

it('checks an explicit workspace before preparing remote resources with the same ID', async () => {
  const signal = new AbortController().signal;
  const load = () => loadVideoReviewSource('recording:r', signal, undefined, true);
  const workspace = { aggregateId: 'recording:r', project: { lifecycle: { trashedAt: 0 } } };
  mocks.read.mockResolvedValueOnce(null).mockResolvedValueOnce({ workspace });
  await expect(load()).rejects.toMatchObject({ reason: 'unavailable' });
  await expect(load()).rejects.toMatchObject({ reason: 'unavailable' });
  expect(mocks.prepare).not.toHaveBeenCalled();
  expect(mocks.media).not.toHaveBeenCalled();
  mocks.read.mockResolvedValueOnce({ workspace: { aggregateId: 'recording:r' } });
  await load();
  expect(mocks.prepare).toHaveBeenCalledExactlyOnceWith({
    rootKind: 'video-review',
    rootId: 'recording:r',
  });
});
