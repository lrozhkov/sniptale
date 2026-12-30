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
  missing: vi.fn(),
  inputCreated: vi.fn(),
  dispose: vi.fn(),
  duration: vi.fn(),
  audio: vi.fn(),
  video: vi.fn(),
  mime: vi.fn(),
  metadataDuration: vi.fn(),
  metadata: vi.fn(),
}));
vi.mock('../sync-transfer/editing-admission', () => ({
  ensureNativeEditingRootAvailable: mocks.prepare,
}));
vi.mock('../sync-transfer/native-residency', () => ({
  hasOnlyMissingReviewOriginals: mocks.missing,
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
  BlobSource: class {
    constructor(public readonly blob: Blob) {}
  },
  UrlSource: class {
    constructor(public readonly url: string) {}
  },
  Input: class {
    dispose = mocks.dispose;
    computeDuration = mocks.duration;
    getDurationFromMetadata = mocks.metadataDuration;
    getMetadataTags = mocks.metadata;
    getPrimaryAudioTrack = mocks.audio;
    getPrimaryVideoTrack = mocks.video;
    getMimeType = mocks.mime;
    constructor(options: { source: unknown; formats: unknown }) {
      mocks.inputCreated(options);
    }
  },
}));
import {
  inspectReviewVideo,
  loadVideoReviewSequenceOpening,
  loadVideoReviewSource,
  readReviewSequenceMaterial,
  refreshVideoReviewRecordingHistory,
} from './source';
import { projectReviewTelemetry } from '../../features/video/review/telemetry';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { reviewAdvancedContentBaseline } from '../../features/video/review/document';
import { planSequenceEdit } from '../../features/video/review/montage/history';
import { sequenceFixture } from '../../features/video/review/montage/test-support';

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
  mocks.audio.mockResolvedValue(null);
  mocks.video.mockResolvedValue({
    getDisplayWidth: async () => 360,
    getDisplayHeight: async () => 640,
  });
  mocks.mime.mockResolvedValue('video/webm');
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

it.each([true, false])(
  'opens a grouped sequence without writing and records hasAudio=%s',
  async (hasAudio) => {
    mocks.audio.mockResolvedValueOnce(hasAudio ? {} : null);
    mocks.media.mockResolvedValueOnce({
      id: 'recording:r',
      filename: 'clip.webm',
      mimeType: 'video/webm',
      source: { kind: 'recording', recordingId: 'r' },
      recordingGroup: { groupId: 'set-1', role: 'webcam' },
    });
    mocks.open.mockResolvedValueOnce({
      snapshot: { workspace: { formatVersion: 5 }, draft: null },
      original: { mediaId: 'recording:r', createdAt: 1, generation: null },
    });
    const result = await loadVideoReviewSource(
      'recording:r',
      new AbortController().signal,
      undefined,
      false,
      'sequence'
    );
    expect(result.sequenceSource).toEqual({
      ...result.source,
      id: 'initial-source',
      hasAudio,
      mediaId: 'recording:r',
      assetId: 'immutable-file',
      recording: { id: 'r', groupId: 'set-1', role: 'camera' },
    });
    expect(mocks.open).toHaveBeenCalledWith({
      aggregateId: expect.stringMatching(/^recording:quick-project:/),
      sourceMediaId: 'recording:r',
      source: result.source,
      expectedSourceAssetId: 'immutable-file',
      sequenceSource: result.sequenceSource,
    });
    expect(mocks.read).toHaveBeenCalledExactlyOnceWith('recording:r');
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(mocks.dispose).toHaveBeenCalledOnce();
  }
);

it.each(['audio/webm', 'video/webm'])(
  'checks the actual group microphone stream in %s without opening a video workspace',
  async (mimeType) => {
    const media = {
      id: 'recording:r',
      kind: 'recording',
      size: 5,
      filename: 'microphone.webm',
      mimeType,
      source: { kind: 'recording', recordingId: 'r' },
      recordingGroup: { role: 'microphone', groupId: 'g', startedAt: 1.75 },
    };
    mocks.media.mockResolvedValue(media);
    mocks.video.mockResolvedValue(null);
    mocks.audio.mockResolvedValue({});
    mocks.mime.mockResolvedValue('audio/webm;codecs=opus');
    const signal = new AbortController().signal;
    const { source } = await readReviewSequenceMaterial(media.id, signal);
    expect(source).toMatchObject({
      width: 0,
      height: 0,
      hasAudio: true,
      duration: 12,
      recording: { id: 'r', groupId: 'g', role: 'microphone', startedAt: 1.75 },
    });
    mocks.video.mockResolvedValueOnce({});
    await expect(readReviewSequenceMaterial(media.id, signal)).rejects.toMatchObject({
      reason: 'missing-track',
    });
    mocks.audio.mockResolvedValueOnce(null);
    await expect(readReviewSequenceMaterial(media.id, signal)).rejects.toMatchObject({
      reason: 'missing-track',
    });
    expect(mocks.open).not.toHaveBeenCalled();
    expect(mocks.dispose).toHaveBeenCalledTimes(3);
  }
);

it('opens an empty saved sequence as workspace only and never follows a stale original ID', async () => {
  const advanced = createQuickEditAdvancedState();
  const baseline = sequenceFixture();
  const removal = planSequenceEdit(
    baseline,
    { kind: 'delete-track', trackId: 'screen' },
    () => 'id'
  )!;
  const snapshot = {
    workspace: {
      formatVersion: 5,
      aggregateId: 'recording:quick-project:empty',
      project: { name: 'Empty', lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2 } },
      sourceMediaId: 'media-A',
      sourceAssetId: 'bytes-A',
      source: baseline.sources[0],
      advanced,
      cursor: 1,
      baseline: {
        annotations: [],
        edits: [],
        canvasComments: [],
        sequence: baseline,
        advancedContent: reviewAdvancedContentBaseline(advanced),
      },
      history: [
        { id: 'remove', at: 1, target: 'sequence', action: 'delete-track', change: removal.change },
      ],
    },
    draft: null,
  };
  mocks.read.mockResolvedValueOnce(snapshot);
  const opening = await loadVideoReviewSequenceOpening(
    snapshot.workspace.aggregateId,
    new AbortController().signal,
    undefined,
    true
  );
  expect(opening).toEqual({ workspaceOnly: true, filename: 'Empty', snapshot });
  expect(mocks.media).not.toHaveBeenCalled();
  expect(mocks.recording).not.toHaveBeenCalled();
  expect(mocks.open).not.toHaveBeenCalled();
  expect(mocks.prepare).not.toHaveBeenCalled();
});

it('keeps an admitted project open on missing bytes and refuses recreation during lookup', async () => {
  const advanced = createQuickEditAdvancedState();
  const snapshot = {
    workspace: {
      formatVersion: 5,
      generation: 'first',
      aggregateId: 'recording:quick-project:1',
      project: {
        name: 'Project',
        lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2 },
      },
      advanced,
      cursor: 0,
      history: [],
      baseline: {
        annotations: [],
        edits: [],
        canvasComments: [],
        sequence: sequenceFixture(),
        advancedContent: reviewAdvancedContentBaseline(advanced),
      },
    },
    draft: null,
  };
  const open = () =>
    loadVideoReviewSequenceOpening(
      snapshot.workspace.aggregateId,
      new AbortController().signal,
      undefined,
      true
    );
  mocks.read.mockResolvedValue(snapshot);
  mocks.recording.mockResolvedValue(undefined);
  const failure = new Error('Remote preparation refused');
  mocks.prepare.mockRejectedValueOnce(failure);
  mocks.missing.mockResolvedValueOnce(false);
  await expect(open()).rejects.toMatchObject({ stage: 'library', reason: 'unknown' });
  mocks.prepare.mockRejectedValueOnce(failure);
  mocks.missing.mockResolvedValueOnce(true);
  await expect(open()).resolves.toEqual({ workspaceOnly: true, filename: 'Project', snapshot });
  expect(mocks.missing).toHaveBeenLastCalledWith(
    {
      rootKind: 'video-review',
      rootId: snapshot.workspace.aggregateId,
    },
    new Set(['bytes-A'])
  );
  mocks.read.mockResolvedValueOnce(snapshot).mockResolvedValueOnce({
    ...snapshot,
    workspace: { ...snapshot.workspace, generation: 'other' },
  });
  await expect(open()).rejects.toMatchObject({ stage: 'workspace', reason: 'conflict' });
  expect(mocks.publish).not.toHaveBeenCalled();
});

it('refuses changed asset, codec, dimensions and duration for a retained group video', async () => {
  const { signal } = new AbortController();
  const id = 'recording:' + 'r';
  const mimeType = 'video/mp4; codecs="avc1.4d4028"';
  mocks.mime.mockResolvedValue(mimeType);
  mocks.media.mockResolvedValue({
    id,
    filename: 'clip.mp4',
    mimeType: 'video/mp4',
    size: 5,
    kind: 'recording',
    source: { kind: 'recording', recordingId: 'r' },
    recordingGroup: { groupId: 'g', role: 'display', startedAt: 0 },
  });
  const { source } = await readReviewSequenceMaterial(id, signal);
  for (const patch of [
    { assetId: 'other' },
    { width: 359 },
    { duration: 12.000001 },
    { mimeType: 'video/mp4' },
    { mimeType: 'video/mp4; codecs="avc1.42001e"' },
    { hasAudio: true },
  ]) {
    await expect(
      readReviewSequenceMaterial(id, signal, { ...source, ...patch })
    ).rejects.toMatchObject({ reason: 'changed-source' });
  }
});

it('inspects Gallery material before insertion, refuses Trash and checks retained originals', async () => {
  const { signal } = new AbortController();
  const media = {
    id: 'recording:r',
    filename: 'clip.webm',
    mimeType: 'video/webm',
    size: 5,
    kind: 'recording',
    source: { kind: 'recording', recordingId: 'r' },
    recordingGroup: { groupId: 'g', role: 'webcam' },
  };
  mocks.media.mockResolvedValue(media);
  const { source } = await readReviewSequenceMaterial(media.id, signal);
  expect(source).toMatchObject({
    assetId: 'immutable-file',
    mediaId: media.id,
    width: 360,
    height: 640,
    hasAudio: false,
    recording: { id: 'r', role: 'camera', groupId: 'g' },
  });
  mocks.media.mockResolvedValue({ ...media, lifecycle: { trashedAt: 2 } });
  await expect(readReviewSequenceMaterial(media.id, signal)).rejects.toMatchObject({
    reason: 'unavailable',
  });
  expect(mocks.recording).toHaveBeenCalledOnce();
  await expect(readReviewSequenceMaterial(media.id, signal, source)).resolves.toMatchObject({
    source,
  });
  const failure = new Error('Remote preparation refused');
  mocks.prepare.mockRejectedValueOnce(failure);
  mocks.missing.mockResolvedValueOnce(true);
  await expect(readReviewSequenceMaterial(media.id, signal, source)).rejects.toMatchObject({
    stage: 'source',
    reason: 'missing-media',
  });
  expect(mocks.missing).toHaveBeenCalledExactlyOnceWith(
    { rootKind: 'media', rootId: media.id },
    new Set(['immutable-file'])
  );
  mocks.prepare.mockRejectedValueOnce(failure);
  mocks.missing.mockResolvedValueOnce(false);
  await expect(readReviewSequenceMaterial(media.id, signal, source)).rejects.toBe(failure);
  mocks.media.mockResolvedValue(media);
  mocks.prepare.mockRejectedValueOnce(failure);
  await expect(readReviewSequenceMaterial(media.id, signal)).rejects.toBe(failure);
  expect(mocks.missing).toHaveBeenCalledTimes(2);
  await expect(
    readReviewSequenceMaterial(media.id, signal, { ...source, width: 999 })
  ).rejects.toMatchObject({
    reason: 'changed-source',
  });
  expect(mocks.open).not.toHaveBeenCalled();
  expect(mocks.publish).not.toHaveBeenCalled();
});

it('opens B at the saved cursor after removal of A without consulting its opening media ID', async () => {
  const advanced = createQuickEditAdvancedState();
  const a = sequenceFixture();
  const b = {
    id: 'B',
    mediaId: 'recording:r',
    assetId: 'immutable-file',
    hasAudio: false,
    duration: 12,
    width: 360,
    height: 640,
    size: 5,
    mimeType: 'video/webm',
  };
  let serial = 0;
  const allocate = () => 'open-' + ++serial;
  const add = planSequenceEdit(
    a,
    { kind: 'insert', trackId: 'screen', newTrack: false, ripple: true, source: b, time: 12 },
    allocate
  )!;
  const remove = planSequenceEdit(
    add.after,
    { kind: 'remove', trackId: 'screen', clipId: 'a1', ripple: true },
    allocate
  )!;
  const snapshot = {
    workspace: {
      formatVersion: 5,
      aggregateId: 'recording:quick-project:1',
      sourceMediaId: 'media-A',
      sourceAssetId: 'bytes-A',
      source: a.sources[0],
      advanced,
      cursor: 2,
      baseline: {
        annotations: [],
        edits: [],
        canvasComments: [],
        sequence: a,
        advancedContent: reviewAdvancedContentBaseline(advanced),
      },
      history: [
        { id: 'insert-B', at: 1, target: 'sequence', action: 'insert', change: add.change },
        { id: 'remove-A', at: 2, target: 'sequence', action: 'remove', change: remove.change },
      ],
    },
    draft: null,
  };
  mocks.read.mockResolvedValueOnce(snapshot);
  mocks.open.mockResolvedValueOnce({ snapshot });
  const result = await loadVideoReviewSource(
    snapshot.workspace.aggregateId,
    new AbortController().signal,
    undefined,
    true
  );
  expect(result.snapshot).toEqual(snapshot);
  expect(result.sequenceSource).toEqual(b);
  expect(mocks.media).toHaveBeenCalledExactlyOnceWith('recording:r');
  expect(mocks.open).toHaveBeenCalledWith({
    aggregateId: snapshot.workspace.aggregateId,
    requireExisting: true,
    sourceMediaId: 'recording:r',
    expectedSourceAssetId: 'immutable-file',
    source: result.source,
  });
  expect(mocks.publish).not.toHaveBeenCalled();
  mocks.read.mockResolvedValueOnce(snapshot);
  mocks.open.mockResolvedValueOnce({
    snapshot: { ...snapshot, workspace: { ...snapshot.workspace, generation: 'recreated' } },
  });
  await expect(
    loadVideoReviewSource(
      snapshot.workspace.aggregateId,
      new AbortController().signal,
      undefined,
      true
    )
  ).rejects.toMatchObject({ stage: 'workspace', reason: 'conflict' });
});

it('does not use a deleted initial file as fallback for an empty sequence', async () => {
  const sequence = sequenceFixture();
  const empty = planSequenceEdit(
    sequence,
    { kind: 'remove', trackId: 'screen', clipId: 'a1', ripple: true },
    () => 'unused'
  )!;
  const advanced = createQuickEditAdvancedState();
  mocks.read.mockResolvedValueOnce({
    workspace: {
      formatVersion: 5,
      aggregateId: 'empty',
      sourceMediaId: 'media-A',
      source: sequence.sources[0],
      advanced,
      baseline: {
        annotations: [],
        edits: [],
        canvasComments: [],
        sequence,
        advancedContent: reviewAdvancedContentBaseline(advanced),
      },
      history: [{ id: 'empty', at: 1, target: 'sequence', action: 'remove', change: empty.change }],
      cursor: 1,
    },
    draft: null,
  });
  await expect(
    loadVideoReviewSource('empty', new AbortController().signal, undefined, true)
  ).rejects.toMatchObject({ stage: 'workspace', reason: 'missing-media' });
  expect(mocks.media).not.toHaveBeenCalled();
  expect(mocks.open).not.toHaveBeenCalled();
});

it('opening an unsupported project never falls back to a new project over its data', async () => {
  const saved = { workspace: { aggregateId: 'saved', formatVersion: 4 }, draft: null };
  mocks.read.mockResolvedValueOnce(saved);
  await expect(
    loadVideoReviewSource('saved', new AbortController().signal, 'recording:r', true, 'sequence')
  ).rejects.toMatchObject({ stage: 'workspace', reason: 'invalid' });
  expect(mocks.media).not.toHaveBeenCalled();
  expect(mocks.open).not.toHaveBeenCalled();
  expect(mocks.publish).not.toHaveBeenCalled();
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

it('reads export bytes and telemetry at the local cursor while checking the saved project', async () => {
  const source = { duration: 12, width: 360, height: 640, size: 5, mimeType: 'video/webm' };
  const a = {
    ...source,
    id: 'A',
    assetId: 'immutable-file',
    mediaId: 'recording:r',
    hasAudio: false,
  };
  const b = { ...a, id: 'B', assetId: 'other', mediaId: 'recording:b' };
  const sequence = sequenceFixture();
  const saved = {
    workspace: {
      formatVersion: 5,
      aggregateId: 'review',
      project: { name: 'Project', lifecycle: {} },
      cursor: 0,
      history: [],
      source,
      baseline: {
        sequence: {
          ...sequence,
          sources: [b],
          tracks: sequence.tracks.map((track) => ({
            ...track,
            clips: track.clips.map((clip) => ({ ...clip, sourceId: 'B' })),
          })),
        },
        annotations: [],
        edits: [],
        canvasComments: [],
        advancedContent: reviewAdvancedContentBaseline(createQuickEditAdvancedState()),
      },
    },
    draft: null,
  };
  mocks.read.mockResolvedValue(saved);
  mocks.media.mockResolvedValue({
    id: a.mediaId,
    kind: 'recording',
    filename: 'clip.webm',
    mimeType: 'video/webm',
    size: 5,
    source: { kind: 'recording', recordingId: 'r' },
  });
  const { signal } = new AbortController();
  const read = () => loadVideoReviewSource('review', signal, undefined, true, { exportSource: a });
  mocks.read.mockResolvedValueOnce(null).mockResolvedValueOnce({
    workspace: { ...saved.workspace, project: { name: 'Project', lifecycle: { trashedAt: 0 } } },
  });
  await expect(read()).rejects.toMatchObject({ reason: 'unavailable' });
  await expect(read()).rejects.toMatchObject({ reason: 'unavailable' });
  expect(mocks.prepare).not.toHaveBeenCalled();
  expect(mocks.media).not.toHaveBeenCalled();
  const result = await read();
  expect(result.snapshot).toEqual(saved);
  expect(result.sequenceSource).toEqual(a);
  expect(result.file.name).toBe('clip.webm');
  expect(mocks.media).toHaveBeenCalledExactlyOnceWith(a.mediaId);
  expect(mocks.telemetry).toHaveBeenCalledExactlyOnceWith('r');
  mocks.read.mockResolvedValueOnce(saved).mockResolvedValueOnce({
    ...saved,
    workspace: { ...saved.workspace, generation: 'replacement' },
  });
  await expect(read()).rejects.toMatchObject({ reason: 'conflict' });
  mocks.read.mockResolvedValueOnce(saved).mockResolvedValueOnce(null);
  await expect(read()).rejects.toMatchObject({ reason: 'unavailable' });
  mocks.recording.mockResolvedValueOnce({ file: result.file, assetId: b.assetId });
  await expect(read()).rejects.toMatchObject({ reason: 'changed-source' });
  mocks.read.mockResolvedValue(null);
  await expect(read()).rejects.toMatchObject({ reason: 'unavailable' });
  expect(mocks.publish).not.toHaveBeenCalled();
});

it('keeps the pending opening identity while exporting a newly inserted file', async () => {
  const b = {
    id: 'B',
    mediaId: 'recording:b',
    assetId: 'bytes-B',
    hasAudio: false,
    duration: 12,
    width: 360,
    height: 640,
    size: 5,
    mimeType: 'video/webm',
  };
  const entry = (id: string) => ({
    id: 'recording:' + id,
    kind: 'recording',
    size: 5,
    filename: id + '.webm',
    mimeType: 'video/webm',
    source: { kind: 'recording', recordingId: id },
  });
  const original = { mediaId: 'recording:r', createdAt: 1, generation: null };
  const file = new File(['other'], 'b.webm', { type: 'video/webm' });
  const snapshot = {
    workspace: { formatVersion: 5, sourceAssetId: 'immutable-file', generation: 'first' },
    draft: null,
  };
  const read = (change: 'restore' | 'delete' | 'save' | 'retry') => {
    mocks.open.mockResolvedValue({ snapshot, original });
    mocks.media.mockResolvedValueOnce(entry('r')).mockResolvedValueOnce(entry('b'));
    mocks.recording
      .mockResolvedValueOnce({ file: new File(['video'], 'r.webm'), assetId: 'immutable-file' })
      .mockImplementationOnce(async () => {
        // Another tab changes the opening while the replacement file is being read.
        const fresh = { ...snapshot, workspace: { ...snapshot.workspace, generation: 'fresh' } };
        if (change === 'delete')
          mocks.open.mockRejectedValue(new VideoWorkspaceError('missing-media'));
        else if (change === 'save') mocks.open.mockResolvedValue({ snapshot: fresh });
        else
          mocks.open.mockResolvedValue({
            snapshot: fresh,
            original: change === 'restore' ? { ...original, generation: 'restored' } : original,
          });
        return { file, assetId: b.assetId };
      });
    return loadVideoReviewSource('review', new AbortController().signal, original.mediaId, false, {
      exportSource: b,
    });
  };
  await expect(read('restore')).rejects.toMatchObject({ stage: 'workspace', reason: 'conflict' });
  await expect(read('delete')).rejects.toMatchObject({
    stage: 'workspace',
    reason: 'missing-media',
  });
  await expect(read('save')).rejects.toMatchObject({ stage: 'workspace', reason: 'conflict' });
  const result = await read('retry');
  expect(mocks.open).toHaveBeenLastCalledWith(mocks.open.mock.calls.at(-2)![0]);
  expect(result.snapshot).toBe(snapshot);
  expect(result.file).toBe(file);
  expect(result.original).toEqual(original);
  expect(result.sequenceSource).toEqual(b);
  expect(result.recordingHistorySource?.recordingId).toBe('b');
  expect(mocks.telemetry).toHaveBeenLastCalledWith('b');
  expect(mocks.publish).not.toHaveBeenCalled();
});

it('inspects video files via BlobSource, removes abort listeners on settle, and preserves failure codes', async () => {
  const file = new File(['video'], 'clip.webm', { type: 'video/webm' });
  const okController = new AbortController();
  const inspected = await inspectReviewVideo(file, okController.signal);
  expect(inspected).toMatchObject({
    source: { duration: 12, width: 360, height: 640, size: 5, mimeType: 'video/webm' },
    hasAudio: false,
  });
  expect(mocks.inputCreated).toHaveBeenCalledOnce();
  expect(mocks.inputCreated.mock.calls[0]?.[0].source).toMatchObject({ blob: file });
  expect(mocks.dispose).toHaveBeenCalledOnce();
  okController.abort(new Error('late'));
  expect(mocks.dispose).toHaveBeenCalledOnce();

  vi.clearAllMocks();
  const preAborted = new AbortController();
  preAborted.abort(new Error('pre-aborted'));
  await expect(inspectReviewVideo(file, preAborted.signal)).rejects.toThrow('pre-aborted');
  expect(mocks.inputCreated).not.toHaveBeenCalled();
  expect(mocks.dispose).not.toHaveBeenCalled();

  vi.clearAllMocks();
  const primary = new Error('decoder-boom');
  mocks.video.mockRejectedValueOnce(primary);
  const failController = new AbortController();
  await expect(inspectReviewVideo(file, failController.signal)).rejects.toBe(primary);
  expect(mocks.dispose).toHaveBeenCalledOnce();
  failController.abort(new Error('late'));
  expect(mocks.dispose).toHaveBeenCalledOnce();

  vi.clearAllMocks();
  mocks.video.mockResolvedValueOnce(null);
  await expect(inspectReviewVideo(file, new AbortController().signal)).rejects.toMatchObject({
    stage: 'metadata',
    reason: 'missing-track',
  });
  expect(mocks.dispose).toHaveBeenCalledOnce();
});

it('aborts and fails microphone inspection cleanly with listener removal and primary error preservation', async () => {
  const media = {
    id: 'recording:r',
    kind: 'recording',
    size: 5,
    filename: 'microphone.webm',
    mimeType: 'audio/webm',
    source: { kind: 'recording', recordingId: 'r' },
    recordingGroup: { role: 'microphone', groupId: 'g', startedAt: 1.75 },
  };
  mocks.media.mockResolvedValue(media);
  mocks.video.mockResolvedValue(null);
  mocks.audio.mockResolvedValue({});
  mocks.mime.mockResolvedValue('audio/webm;codecs=opus');

  const durationGate = Promise.withResolvers<number>();
  const entered = Promise.withResolvers<void>();
  mocks.duration.mockImplementationOnce(() => {
    entered.resolve();
    return durationGate.promise;
  });
  const abortController = new AbortController();
  const pending = readReviewSequenceMaterial(media.id, abortController.signal);
  await entered.promise;
  abortController.abort(new Error('mic-aborted'));
  expect(mocks.dispose).toHaveBeenCalledOnce();
  durationGate.resolve(12);
  await expect(pending).rejects.toThrow('mic-aborted');

  vi.clearAllMocks();
  mocks.duration.mockResolvedValueOnce(Number.NaN);
  const invalidController = new AbortController();
  await expect(
    readReviewSequenceMaterial(media.id, invalidController.signal)
  ).rejects.toMatchObject({
    stage: 'metadata',
    reason: 'invalid-metadata',
  });
  expect(mocks.dispose).toHaveBeenCalledOnce();
  invalidController.abort(new Error('late'));
  expect(mocks.dispose).toHaveBeenCalledOnce();
});
