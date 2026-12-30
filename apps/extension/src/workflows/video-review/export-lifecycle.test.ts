import { SpeedRamp } from '../../features/video/review/speed-ramp';
import { planSequenceEdit } from '../../features/video/review/montage/history';
import { createSequence } from '../../features/video/review/montage/clips';
import { editSequence } from '../../features/video/review/montage/commands';
import { reviewAdvancedContentBaseline } from '../../features/video/review/document';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseAnimationTemplateSource } from '@sniptale/runtime-contracts/animation-template';
import * as recordingRender from './recording-render';
import * as recordingActionAudio from './recording-action-audio';
import * as exportTimeHistory from '../../composition/persistence/export-time-history';
import { createVideoProjectFromRecording } from '../../features/video/project/factories/creation';
import { normalizeVideoProjectCursorSkin } from '../../features/video/project/cursor';
import { REVIEW_CLICK_DEFAULT } from '../../features/video/project/action-feedback/validation';
import { REVIEW_KEY_DEFAULT } from '../../features/video/project/action-feedback/key-animation';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import eventsFixture from '../../features/video/project/recording-events/fixtures.json';
import { isRecordingEventsDescriptor } from '../../features/video/project/recording-events/records';
import * as mediaIndex from './media-index';
import * as sceneCamera from '../../features/video/review/advanced/scene';
import { quickEditAudioSourceKey } from '../../features/video/review/advanced/audio-plan';
import { createReviewExportFixture as fixture } from './export-lifecycle.test-support';
import { reviewPeakSignal } from './mix-cache';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { expect, it, vi } from 'vitest';
import {
  exportReviewedVideo,
  reviewExportPresentations,
  type ReviewExportClipPlan,
} from './export-lifecycle';

import { createCanvasComment } from '../../features/video/review/comments';
import { anchorReviewVoiceover } from '../../features/video/review/voiceover-edits';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import {
  isActivePersistenceMutationTransitionPermit,
  runWithPersistenceMutationTransition,
  runWithPersistentDataErasureBarrier,
  type PersistenceMutationTransitionPermit,
} from '../../composition/persistence/infrastructure/mutation-barrier';
import { subscribeToAssetResourceRelease } from '../../composition/persistence/assets/resource-sessions';

const FRAME_SOURCE = readFileSync(
  'apps/extension/public/video-effects/animations/frame.sniptale-animation.json',
  'utf8'
);
const FRAME_DOCUMENT = parseAnimationTemplateSource(FRAME_SOURCE);
if (!FRAME_DOCUMENT.ok) throw new Error('Expected valid shipped frame animation.');
const FRAME_HASH = createHash('sha256').update(FRAME_SOURCE).digest('hex');
const FRAME_SNAPSHOT = {
  id: `effect:${FRAME_HASH}`,
  schemaVersion: 'sniptale.animation.v1' as const,
  kind: 'standalone' as const,
  documentId: FRAME_DOCUMENT.template.id,
  sha256: FRAME_HASH,
  source: FRAME_SOURCE,
  retainedByteLength: Buffer.byteLength(FRAME_SOURCE),
  assets: [],
};
it('rejects a camera plan conflict before audio acquisition, staging, or publication', async () => {
  const { args, deps } = fixture();
  const advanced = args.snapshot.workspace.advanced;
  advanced.ui.mode = 'advanced';
  advanced.ui.tracks.zoom = true;
  advanced.zoom = {
    enabled: true,
    regions: [
      {
        ...createQuickEditZoomRegion({ id: 'too-fast', at: 0, duration: 2 }),
        transform: { scale: 3, centerX: 0.7, centerY: 0.7 },
        enter: { type: 'ease-in-out', duration: 0.001 },
      },
    ],
  };
  advanced.cursorFocusPath = {
    version: 1,
    smoothing: 0.5,
    sensitivity: 0.5,
    mode: 'follow',
    gapPolicy: 'hold',
    segments: [
      {
        id: 'authored',
        binding: { kind: 'project' },
        start: 0,
        end: 6,
        keys: [{ id: 'focus', time: 0, x: 0.7, y: 0.7, anchor: 'manual', interpolation: 'hold' }],
      },
    ],
  };
  args.index.processedVideoCodec = 'vp8';
  const conflict = vi
    .spyOn(sceneCamera, 'resolveReviewCameraConflicts')
    .mockReturnValueOnce([
      { regionId: 'too-fast', interval: { start: 0, end: 2 }, time: 0, reason: 'viewport' },
    ]);
  const before = structuredClone(args.snapshot);
  await expect(exportReviewedVideo(args, deps)).rejects.toMatchObject({
    reasons: ['camera-follow'],
  });
  expect(deps.openAudioSource).not.toHaveBeenCalled();
  expect(deps.createActionSource).not.toHaveBeenCalled();
  expect(deps.assertAssetWriteAdmission).not.toHaveBeenCalled();
  expect(deps.createSeekableAssetObjectWriter).not.toHaveBeenCalled();
  expect(deps.saveRecordingsBatchSafely).not.toHaveBeenCalled();
  expect(args.snapshot).toEqual(before);
  conflict.mockRestore();
});

it('routes annotation-only fragments with immutable workspace sources and the full main clock', async () => {
  const { args, deps } = fixture();
  args.snapshot.workspace.advanced.ui.mode = 'advanced';
  args.snapshot.workspace.advanced.annotationEffects = {
    enabled: true,
    instances: [
      {
        id: 'frame',
        snapshotId: FRAME_SNAPSHOT.id,
        enabled: true,
        start: 0,
        end: 6,
        attachment: 'content',
        transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
        controls: {},
        order: 0,
      },
    ],
  };
  args.snapshot.workspace.effectSnapshots = [{ ...FRAME_SNAPSHOT }];
  args.index.processedVideoCodec = 'vp8';
  deps.writeReviewFrames.mockResolvedValue({
    videoPackets: 10,
    audioPackets: 0,
    resultDuration: 2,
    audioRanges: [],
  });
  const before = structuredClone(args.snapshot);
  await exportReviewedVideo(
    { ...args, destination: 'download', selection: { kind: 'range', start: 4, end: 6 } },
    deps
  );
  expect(deps.writeReviewPackets).not.toHaveBeenCalled();
  expect(deps.writeReviewFrames).toHaveBeenCalledWith(
    expect.objectContaining({
      effectSnapshots: before.workspace.effectSnapshots,
      captionTimeMap: buildReviewTimeMap(6, [
        { id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
      ]),
      fragmentOffset: 2,
      advanced: expect.objectContaining({
        annotationEffects: before.workspace.advanced.annotationEffects,
      }),
    })
  );
  expect(args.snapshot).toEqual(before);
  expect(deps.saveRecordingsBatchSafely).not.toHaveBeenCalled();
  expect(deps.openAudioSource).not.toHaveBeenCalled();
});

it('composes native text without a package on the full result clock of a fragment', async () => {
  const { args, deps } = fixture();
  const advanced = args.snapshot.workspace.advanced;
  advanced.ui.mode = 'advanced';
  const text = createReviewAnnotationTextClip('text', 'Result title', 2, 5, 0);
  text.entrance.preset = 'cascade';
  text.loop.preset = 'shine';
  text.exit.preset = 'fade';
  advanced.annotationEffects = { enabled: true, instances: [], textClips: [text] };
  args.index.processedVideoCodec = 'vp8';
  deps.writeReviewFrames.mockResolvedValue({
    videoPackets: 10,
    audioPackets: 0,
    resultDuration: 2,
    audioRanges: [],
  });
  await exportReviewedVideo(
    { ...args, destination: 'download', selection: { kind: 'range', start: 4, end: 6 } },
    deps
  );
  expect(deps.writeReviewPackets).not.toHaveBeenCalled();
  expect(deps.writeReviewFrames).toHaveBeenCalledWith(
    expect.objectContaining({
      fragmentOffset: 2,
      advanced: expect.objectContaining({ annotationEffects: advanced.annotationEffects }),
    })
  );
});

it('publishes a new prepared asset once and returns a separate downloadable file and revision receipt', async () => {
  const { args, deps, writer, original, result } = fixture();
  const exported = await exportReviewedVideo(args, deps);
  expect(exported.file).toBe(result);
  expect(exported.receipt).toMatchObject({
    revision: 2,
    resultDuration: 4,
    filename: expect.stringMatching(/^Sniptale_video-review_.*_edited\.webm$/),
  });
  expect(deps.writeReviewPackets).toHaveBeenCalledWith(expect.objectContaining({ file: original }));
  expect(deps.saveRecordingsBatchSafely).toHaveBeenCalledOnce();
  expect(deps.saveRecordingsBatchSafely).toHaveBeenCalledWith([
    expect.objectContaining({
      filename: expect.stringMatching(/^Sniptale_video-review_.*_edited\.webm$/),
      preparedAsset: expect.objectContaining({
        ref: expect.objectContaining({ assetId: 'output' }),
      }),
    }),
  ]);
  expect(writer.abort).not.toHaveBeenCalled();
  expect(deps.releaseAssetReadyProtection).toHaveBeenCalledWith(['output']);
});

it('exports native overlapping voices and uninterrupted music through Speed and a Cut', async () => {
  const { args, deps } = fixture();
  const speed = {
    id: 's',
    kind: 'speed' as const,
    start: 1,
    end: 2,
    requestedStart: 1,
    requestedEnd: 2,
    rate: 2 as const,
    audio: 'mute' as const,
  };
  args.snapshot.workspace.history.push({
    id: 'speed',
    at: 3,
    target: 'edit',
    before: null,
    after: speed,
  });
  args.snapshot.workspace.cursor = 2;
  args.index.boundaries = [0, 1, 2, 4, 6];
  const advanced = args.snapshot.workspace.advanced;
  advanced.ui.mode = 'advanced';
  advanced.ui.tracks.audio = true;
  const map = buildReviewTimeMap(6, [
    speed,
    { id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
  ]);
  const base = {
    id: 'music',
    assetId: 'project-asset:m',
    timelineStart: 0,
    sourceOffset: 1,
    duration: 3.5,
    volume: 1,
    muted: false,
    fadeIn: 0.2,
    fadeOut: 0.3,
  };
  advanced.audio.music = [base];
  advanced.audio.voiceoverSegments = map;
  advanced.audio.voiceover = [0.8, 0.9].map((timelineStart, index) =>
    anchorReviewVoiceover({ ...base, id: `v${index}`, timelineStart, duration: 1.3 }, map)
  );
  vi.stubGlobal(
    'OfflineAudioContext',
    class {
      async decodeAudioData() {
        return { duration: 10 };
      }
    }
  );
  try {
    await exportReviewedVideo(args, deps);
    const call = deps.writeReviewPackets.mock.calls[0] as unknown as [
      { exportAudio: ReviewExportClipPlan },
    ];
    const entries = call[0].exportAudio.entries;
    expect(entries.filter((entry) => entry.lane === 'music')).toMatchObject([
      { timelineStart: 0, sourceOffset: 1, duration: 3.5, fadeIn: 0.2, fadeOut: 0.3 },
    ]);
    const voices = entries.filter((entry) => entry.lane === 'voiceover');
    expect(voices).toHaveLength(2);
    voices.forEach((voice, index) => {
      expect(voice.timelineStart).toBeCloseTo(index === 0 ? 0.8 : 0.9);
      expect(voice.duration).toBeCloseTo(1.3);
      expect(voice.playbackRate).toBe(1);
      expect(voice.sourceOffset).toBe(1);
    });
  } finally {
    vi.unstubAllGlobals();
  }
});
it('rejects a replaced source before admitting any staging bytes', async () => {
  const { args, deps } = fixture();
  deps.loadVideoReviewSource.mockResolvedValueOnce({
    ...(await deps.loadVideoReviewSource()),
    snapshot: {
      ...args.snapshot,
      workspace: { ...args.snapshot.workspace, sourceAssetId: 'replaced' },
    },
  });
  await expect(exportReviewedVideo(args, deps)).rejects.toThrow('changed');
  expect(deps.createSeekableAssetObjectWriter).not.toHaveBeenCalled();
});

it.each(['same', 'restored'] as const)(
  'checks an unpublished Quick Edit source before export when its lifetime is %s',
  async (lifetime) => {
    const { args, deps } = fixture();
    const pendingOriginal = { mediaId: 'recording:original', createdAt: 1, generation: null };
    deps.loadVideoReviewSource.mockResolvedValueOnce({
      ...(await deps.loadVideoReviewSource()),
      original: {
        ...pendingOriginal,
        generation: lifetime === 'same' ? null : 'new-generation',
      },
    });
    const attempt = exportReviewedVideo({ ...args, pendingOriginal }, deps);
    if (lifetime === 'same') {
      await expect(attempt).resolves.toMatchObject({ receipt: { mediaId: expect.any(String) } });
      expect(deps.saveRecordingsBatchSafely).toHaveBeenCalledOnce();
    } else {
      await expect(attempt).rejects.toThrow('changed');
      expect(deps.createSeekableAssetObjectWriter).not.toHaveBeenCalled();
    }
    expect(deps.loadVideoReviewSource).toHaveBeenLastCalledWith(
      args.snapshot.workspace.aggregateId,
      args.signal,
      pendingOriginal.mediaId
    );
  }
);

it('prepares a temporary download without publishing and releases it only when the downloader finishes', async () => {
  const { args, deps, writer } = fixture();
  const result = await exportReviewedVideo({ ...args, destination: 'download' }, deps);
  expect(result.receipt.mediaId).toBeNull();
  expect(deps.saveRecordingsBatchSafely).not.toHaveBeenCalled();
  expect(writer.abort).not.toHaveBeenCalled();
  expect(result.release).toBeTypeOf('function');
  await result.release?.();
  expect(writer.abort).toHaveBeenCalledOnce();
});

it('downloads only the selected kept fragment without mutating history or publishing a gallery row', async () => {
  const { args, deps, writer } = fixture();
  const before = structuredClone(args.snapshot);
  const exported = await exportReviewedVideo(
    { ...args, destination: 'download', selection: { kind: 'range', start: 0.1, end: 2.1 } },
    deps
  );
  expect(exported.receipt.filename).toMatch(
    /^Sniptale_video-review_.*_fragment-0\.000-2\.000\.webm$/
  );
  expect(deps.writeReviewPackets).toHaveBeenCalledWith(
    expect.objectContaining({ edits: [expect.objectContaining({ kind: 'cut', start: 2, end: 6 })] })
  );
  expect(args.snapshot).toEqual(before);
  expect(deps.saveRecordingsBatchSafely).not.toHaveBeenCalled();
  await exported.release?.();
  expect(writer.abort).toHaveBeenCalledOnce();
});

it('rejects a removed fragment or gallery destination before allocating storage', async () => {
  const { args, deps } = fixture();
  await expect(
    exportReviewedVideo(
      { ...args, destination: 'download', selection: { kind: 'range', start: 2, end: 4 } },
      deps
    )
  ).rejects.toThrow('nonempty fragment');
  await expect(
    exportReviewedVideo({ ...args, selection: { kind: 'range', start: 0, end: 2 } }, deps)
  ).rejects.toThrow('temporary download');
  expect(deps.createSeekableAssetObjectWriter).not.toHaveBeenCalled();
});

it('mixes applied external audio and original settings into an audio-only export', async () => {
  const { args, deps } = fixture();
  const advanced = args.snapshot.workspace.advanced;
  advanced.ui.mode = 'advanced';
  advanced.ui.tracks.audio = true;
  advanced.audio.music = [
    {
      id: 'm',
      assetId: 'project-asset:m',
      timelineStart: 1,
      sourceOffset: 0,
      duration: 2,
      volume: 0.5,
      muted: false,
      fadeIn: 0.2,
      fadeOut: 0,
    },
  ];
  advanced.audio.original = { muted: false, volume: 1.5 };
  advanced.audio.laneVolumes = { voiceover: 1, music: 0.4 };
  class FakeOfflineContext {
    async decodeAudioData() {
      return { duration: 2, numberOfChannels: 2, getChannelData: () => new Float32Array(96_000) };
    }
  }
  vi.stubGlobal('OfflineAudioContext', FakeOfflineContext);
  try {
    await exportReviewedVideo(args, deps);
    const call = (deps.writeReviewPackets.mock.calls[0] ?? []) as unknown as Record<
      string,
      unknown
    >[];
    const exported = (call[0] ?? {}) as { exportAudio?: ReviewExportClipPlan };
    expect(exported.exportAudio).toMatchObject({
      originalVolume: 1.5,
      originalMuted: false,
    });
    expect(exported.exportAudio!.entries).toEqual([
      expect.objectContaining({ clipId: 'm', timelineStart: 1, volume: 0.2 }),
    ]);
    expect(
      exported.exportAudio!.buffers.get(
        quickEditAudioSourceKey({ kind: 'project', assetId: 'project-asset:m' })
      )
    ).toBeDefined();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('blocks the export when an applied clip asset is missing or undecodable', async () => {
  const { args, deps } = fixture();
  const advanced = args.snapshot.workspace.advanced;
  advanced.ui.mode = 'advanced';
  advanced.ui.tracks.audio = true;
  advanced.audio.music = [
    {
      id: 'm',
      assetId: 'project-asset:m',
      timelineStart: 1,
      sourceOffset: 0,
      duration: 2,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
    },
  ];
  deps.readProjectAsset.mockResolvedValue(null);
  vi.stubGlobal(
    'OfflineAudioContext',
    class {
      async decodeAudioData() {
        return { duration: 2, numberOfChannels: 2, getChannelData: () => new Float32Array(96_000) };
      }
    }
  );
  try {
    await expect(exportReviewedVideo(args, deps)).rejects.toMatchObject({
      name: 'QuickEditExportUnavailable',
      reasons: ['asset-missing'],
    });
  } finally {
    vi.unstubAllGlobals();
  }
  expect(deps.writeReviewPackets).not.toHaveBeenCalled();
});

it('routes visual changes to the full frame renderer and stages the encoded result', async () => {
  const { args, deps, writer } = fixture();
  const advanced = args.snapshot.workspace.advanced;
  advanced.ui.mode = 'advanced';
  advanced.ui.tracks.zoom = true;
  advanced.zoom.enabled = true;
  advanced.zoom.regions = [createQuickEditZoomRegion({ id: 'visual', at: 0, endMax: 4 })];
  args.index = {
    ...args.index,
    processedVideoCodec: 'vp9',
    frameRate: 30,
  };
  deps.writeReviewFrames = vi.fn(async () => ({
    videoPackets: 90,
    audioPackets: 0,
    resultDuration: 4,
    audioRanges: [],
  }));
  const exported = await exportReviewedVideo(args, deps);
  expect(deps.writeReviewFrames).toHaveBeenCalledWith(
    expect.objectContaining({ fragmentOffset: 0 })
  );
  expect(deps.writeReviewPackets).not.toHaveBeenCalled();
  expect(exported.receipt).toMatchObject({
    resultDuration: 4,
    filename: expect.stringMatching(/^Sniptale_video-review_.*_edited\.webm$/),
  });
  expect(writer.abort).not.toHaveBeenCalled();
});

it('blocks visual changes without a video encoder and never stages bytes', async () => {
  const { args, deps } = fixture();
  const advanced = args.snapshot.workspace.advanced;
  advanced.ui.mode = 'advanced';
  advanced.ui.tracks.zoom = true;
  advanced.zoom.enabled = true;
  advanced.zoom.regions = [createQuickEditZoomRegion({ id: 'visual', at: 0, endMax: 4 })];
  await expect(exportReviewedVideo(args, deps)).rejects.toMatchObject({
    name: 'QuickEditExportUnavailable',
    reasons: ['video-encoder'],
  });
  expect(deps.createSeekableAssetObjectWriter).not.toHaveBeenCalled();
});

it('keeps legacy frame comments in history and out of rendered exports', async () => {
  const { args, deps, writer } = fixture();
  const advanced = args.snapshot.workspace.advanced;
  advanced.ui.mode = 'advanced';
  advanced.ui.tracks.zoom = true;
  advanced.zoom.enabled = true;
  advanced.zoom.regions = [createQuickEditZoomRegion({ id: 'visual', at: 0, endMax: 4 })];
  args.index = {
    ...args.index,
    processedVideoCodec: 'vp9',
    frameRate: 30,
  };
  args.snapshot.workspace.history.push(
    {
      id: 'op-annotation',
      at: 3,
      target: 'annotation',
      before: null,
      after: { id: 'a1', text: 'Look at this', anchor: { kind: 'point', time: 2 } },
    },
    {
      id: 'op-comment',
      at: 4,
      target: 'canvasComment',
      before: null,
      after: { ...createCanvasComment({ id: 'c', at: 1, annotationId: 'a1' }) },
    }
  );
  args.snapshot.workspace.cursor = 3;
  deps.writeReviewFrames = vi.fn(async () => ({
    videoPackets: 90,
    audioPackets: 0,
    resultDuration: 4,
    audioRanges: [],
  }));
  await exportReviewedVideo(args, deps);
  expect(deps.writeReviewFrames).toHaveBeenCalledWith(
    expect.objectContaining({
      fragmentOffset: 0,
      comments: [],
    })
  );
  expect(deps.writeReviewPackets).not.toHaveBeenCalled();
  expect(writer.abort).not.toHaveBeenCalled();
  expect(args.snapshot.workspace.history.at(-1)?.target).toBe('canvasComment');
});

it('blocks the export with the audio-encoder reason when the indexed probe failed', async () => {
  const { args, deps } = fixture();
  const advanced = args.snapshot.workspace.advanced;
  advanced.ui.mode = 'advanced';
  advanced.audio.original = { muted: false, volume: 1.5 };
  const index = { ...args.index, audioCodec: 'opus' as const, processedAudioCodec: null };
  await expect(exportReviewedVideo({ ...args, index }, deps)).rejects.toMatchObject({
    name: 'QuickEditExportUnavailable',
    reasons: ['audio-encoder'],
  });
  expect(deps.createSeekableAssetObjectWriter).not.toHaveBeenCalled();
});

it('rejects unsupported speed audio before allocating any temporary or published asset', async () => {
  const { args, deps } = fixture();
  args.snapshot.workspace.history[0]!.after = {
    id: 'speed',
    kind: 'speed',
    start: 2,
    end: 4,
    requestedStart: 2,
    requestedEnd: 4,
    rate: 2,
    audio: 'mute',
  };
  await expect(
    exportReviewedVideo(
      { ...args, index: { ...args.index, audioCodec: 'opus', processedAudioCodec: null } },
      deps
    )
  ).rejects.toMatchObject({ name: 'QuickEditExportUnavailable', reasons: ['audio-encoder'] });
  expect(deps.createSeekableAssetObjectWriter).not.toHaveBeenCalled();
  expect(deps.saveRecordingsBatchSafely).not.toHaveBeenCalled();
});
it('aborts uncommitted staging on cancellation or packet write failure', async () => {
  for (const cancel of [true, false]) {
    const { args, deps, writer, controller } = fixture();
    deps.writeReviewPackets.mockImplementationOnce(async () => {
      if (cancel) controller.abort();
      throw new Error(cancel ? 'Cancelled' : 'Quota exceeded');
    });
    await expect(exportReviewedVideo(args, deps)).rejects.toThrow();
    expect(writer.abort).toHaveBeenCalledOnce();
    expect(deps.saveRecordingsBatchSafely).not.toHaveBeenCalled();
  }
});
it('never deletes a journal-owned object after uncertain publication failure', async () => {
  const { args, deps, writer } = fixture();
  deps.saveRecordingsBatchSafely.mockRejectedValueOnce(new Error('Publication pending'));
  await expect(exportReviewedVideo(args, deps)).rejects.toThrow('Publication pending');
  expect(writer.abort).not.toHaveBeenCalled();
  expect(deps.releaseAssetReadyProtection).toHaveBeenCalledWith(['output']);
});
it('completes the publication transaction even if the page cancels at its boundary', async () => {
  const { args, deps, writer, controller } = fixture();
  const result = await exportReviewedVideo(
    { ...args, onPublishing: () => controller.abort() },
    deps
  );
  expect(result.receipt.mediaId).toMatch(/^recording:/);
  expect(writer.abort).not.toHaveBeenCalled();
});

it('publishes the effective canvas dimensions instead of the original source metadata', async () => {
  const { args, deps } = fixture();
  args.snapshot.workspace.advanced.ui.mode = 'advanced';
  args.snapshot.workspace.advanced.canvas = { width: 1080, height: 1920 };
  args.index.processedVideoCodec = 'vp8';
  deps.writeReviewFrames.mockResolvedValue({
    videoPackets: 40,
    audioPackets: 0,
    resultDuration: 4,
    audioRanges: [],
  });
  await exportReviewedVideo(args, deps);
  expect(deps.saveRecordingsBatchSafely).toHaveBeenCalledWith([
    expect.objectContaining({
      mediaMetadata: { kind: 'video', width: 1080, height: 1920, duration: 4 },
    }),
  ]);
});

it('does not load hidden audio assets or render hidden focus during export', async () => {
  const { args, deps } = fixture();
  const advanced = args.snapshot.workspace.advanced;
  advanced.ui.mode = 'advanced';
  advanced.ui.tracks = { actions: true, zoom: false, audio: false };
  advanced.zoom.enabled = true;
  advanced.zoom.regions = [createQuickEditZoomRegion({ id: 'visual', at: 0, endMax: 4 })];
  advanced.audio.music = [
    {
      id: 'hidden',
      assetId: 'missing',
      timelineStart: 0,
      sourceOffset: 0,
      duration: 2,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
    },
  ];
  deps.readProjectAsset.mockResolvedValue(null);
  await exportReviewedVideo(args, deps);
  expect(deps.writeReviewPackets).toHaveBeenCalledOnce();
  expect(deps.writeReviewFrames).not.toHaveBeenCalled();
  expect(deps.readProjectAsset).not.toHaveBeenCalled();
  expect(advanced.audio.music).toHaveLength(1);
});

it('publishes the chosen container, resolution and matching filename for a converted export', async () => {
  const { args, deps } = fixture();
  args.snapshot.workspace.advanced.ui.mode = 'advanced';
  args.snapshot.workspace.advanced.canvas = { width: 1920, height: 1080 };
  args.index.outputCodecs = { mp4: ['avc'], webm: ['vp9'] };
  deps.writeReviewFrames.mockResolvedValue({
    videoPackets: 40,
    audioPackets: 0,
    resultDuration: 4,
    audioRanges: [],
  });
  const renderSettings = {
    format: 'mp4' as const,
    codec: 'avc' as const,
    resolution: '720P' as const,
    quality: 'HIGH' as const,
    frameRate: 30 as const,
  };
  const result = await exportReviewedVideo({ ...args, renderSettings }, deps);
  expect(result.receipt.filename).toMatch(/^Sniptale_video-review_.*_edited\.mp4$/);
  expect(deps.createSeekableAssetObjectWriter).toHaveBeenCalledWith({ mimeType: 'video/mp4' });
  expect(deps.writeReviewFrames).toHaveBeenCalledWith(expect.objectContaining({ renderSettings }));
  expect(deps.saveRecordingsBatchSafely).toHaveBeenCalledWith([
    expect.objectContaining({
      filename: expect.stringMatching(/^Sniptale_video-review_.*_edited\.mp4$/),
      mediaMetadata: { kind: 'video', width: 1280, height: 720, duration: 4 },
    }),
  ]);
  expect(deps.writeReviewPackets).not.toHaveBeenCalled();
});

it('copies Basic video with source gain while ignoring stored external audio', async () => {
  const { args, deps } = fixture();
  const advanced = args.snapshot.workspace.advanced;
  advanced.audio.original = {
    muted: false,
    volume: 0.5,
    ranges: [{ id: 'quiet', start: 0, end: 1, volume: 0 }],
  };
  advanced.audio.music = [
    {
      id: 'hidden',
      assetId: 'missing',
      timelineStart: 0,
      sourceOffset: 0,
      duration: 1,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
    },
  ];
  vi.stubGlobal('OfflineAudioContext', class {});
  try {
    await exportReviewedVideo(
      { ...args, destination: 'download', selection: { kind: 'range', start: 0, end: 6 } },
      deps
    );
    expect(deps.writeReviewFrames).not.toHaveBeenCalled();
    expect(deps.readProjectAsset).not.toHaveBeenCalled();
    expect(deps.writeReviewPackets).toHaveBeenCalledWith(
      expect.objectContaining({
        exportAudio: expect.objectContaining({
          originalVolume: 0.5,
          originalMuted: false,
          originalRanges: advanced.audio.original.ranges,
          entries: [],
        }),
      })
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each([false, true])(
  'mutes disabled original audio in actual export without changing stored gain (fragment %s)',
  async (fragment) => {
    const { args, deps } = fixture();
    args.snapshot.workspace.advanced.ui.tracks.originalAudio = false;
    const before = structuredClone(args.snapshot);
    await exportReviewedVideo(
      {
        ...args,
        destination: 'download',
        ...(fragment ? { selection: { kind: 'range' as const, start: 0, end: 2 } } : {}),
      },
      deps
    );
    expect(deps.writeReviewPackets).toHaveBeenCalledWith(
      expect.objectContaining({
        exportAudio: expect.objectContaining({ originalMuted: true, originalVolume: 1 }),
      })
    );
    expect(args.snapshot).toEqual(before);
  }
);

it.each(['success', 'failure'] as const)(
  'passes one archived visual reader to export and disposes it after %s',
  async (outcome) => {
    if (!isRecordingEventsDescriptor(eventsFixture.descriptor)) throw new Error('Invalid fixture.');
    const { args, deps, writer } = fixture();
    const advanced = args.snapshot.workspace.advanced;
    advanced.ui.mode = 'advanced';
    advanced.ui.tracks.zoom = true;
    advanced.zoom = {
      enabled: true,
      regions: [createQuickEditZoomRegion({ id: 'visual', at: 0, endMax: 4 })],
    };
    args.index = { ...args.index, processedVideoCodec: 'vp9', frameRate: 30 };
    const original = await deps.loadVideoReviewSource();
    const historyProject = createVideoProjectFromRecording({
      ...original.source,
      recordingId: eventsFixture.recordingId,
      filename: 'source.webm',
      recordingEvents: eventsFixture.descriptor,
    });
    deps.loadVideoReviewSource.mockResolvedValue({
      ...original,
      historyProject,
      telemetry: {
        recordingId: eventsFixture.recordingId,
        createdAt: 1,
        updatedAt: 1,
        captureMode: null,
        viewport: null,
        cursorTrack: null,
        actionEvents: [],
        signals: [],
        recordingEvents: eventsFixture.descriptor,
      },
    });
    const recordingHistory = {
      read: vi.fn(async () => {
        throw new Error('unused');
      }),
      dispose: vi.fn(),
    };
    const create = vi
      .spyOn(recordingRender, 'createReviewRecordingRenderSource')
      .mockReturnValue(recordingHistory);
    const render = vi.fn(
      async (_input: Parameters<typeof import('./render-export').writeReviewFrames>[0]) => {
        if (outcome === 'failure') throw new Error('history-render-failed');
        return { videoPackets: 90, audioPackets: 0, resultDuration: 4, audioRanges: [] };
      }
    );
    try {
      const exported = exportReviewedVideo(args, { ...deps, writeReviewFrames: render });
      if (outcome === 'success') await exported;
      else await expect(exported).rejects.toThrow('history-render-failed');
      expect(render.mock.calls[0]![0].recordingHistory).toBe(recordingHistory);
      expect(recordingHistory.dispose).toHaveBeenCalledOnce();
      expect(create.mock.calls[0]![0].edits).toEqual([
        expect.objectContaining({ kind: 'cut', start: 2, end: 4 }),
      ]);
      if (outcome === 'failure') {
        expect(writer.abort).toHaveBeenCalledOnce();
        expect(deps.saveRecordingsBatchSafely).not.toHaveBeenCalled();
      }
    } finally {
      create.mockRestore();
    }
  }
);

it('snapshots preview bytes from the staged stream and releases OPFS before resolving', async () => {
  const { args, deps, writer } = fixture();
  const order: string[] = [];
  const stagedBytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
  let stagedDeleted = false;
  const stagedFile = new File([stagedBytes], 'staged.webm', { type: 'video/webm' });
  vi.spyOn(stagedFile, 'stream').mockImplementation(
    () =>
      new ReadableStream<Uint8Array<ArrayBuffer>>({
        start(controller) {
          if (stagedDeleted) {
            controller.error(new DOMException('Deleted', 'NotFoundError'));
            return;
          }
          order.push('stream-read');
          controller.enqueue(stagedBytes.slice(0, 4));
          controller.enqueue(stagedBytes.slice(4));
          controller.close();
        },
      })
  );
  deps.readAssetFile.mockResolvedValueOnce(stagedFile);
  writer.abort.mockImplementation(async () => {
    stagedDeleted = true;
    order.push('writer-abort');
  });

  const before = structuredClone(args.snapshot);
  const preview = await exportReviewedVideo(
    { ...args, destination: 'preview', selection: { kind: 'range', start: 0.1, end: 2.1 } },
    deps
  );

  expect(order).toEqual(['stream-read', 'writer-abort']);
  expect(writer.abort).toHaveBeenCalledOnce();
  expect(deps.saveRecordingsBatchSafely).not.toHaveBeenCalled();
  expect(preview.release).toBeUndefined();
  expect(preview.receipt.mediaId).toBeNull();
  expect(preview.receipt.filename).toMatch(
    /^Sniptale_video-review_.*_fragment-0\.000-2\.000\.webm$/
  );
  expect(preview.file).not.toBe(stagedFile);
  expect(preview.file.name).toBe(preview.receipt.filename);
  expect(preview.file.type).toBe('video/webm');
  expect(new Uint8Array(await preview.file.arrayBuffer())).toEqual(stagedBytes);
  expect(args.snapshot).toEqual(before);
});

it('cancels an active preview snapshot stream via AbortSignal and releases OPFS once', async () => {
  const { args, deps, writer, controller } = fixture();
  let streamCancelled = false;
  const stagedFile = new File(['part'], 'staged.webm', { type: 'video/webm' });
  vi.spyOn(stagedFile, 'stream').mockImplementation(
    () =>
      new ReadableStream<Uint8Array<ArrayBuffer>>({
        pull() {
          controller.abort(new DOMException('User cancelled', 'AbortError'));
          return new Promise(() => undefined);
        },
        cancel() {
          streamCancelled = true;
        },
      })
  );
  deps.readAssetFile.mockResolvedValueOnce(stagedFile);

  await expect(
    exportReviewedVideo(
      { ...args, destination: 'preview', selection: { kind: 'range', start: 0, end: 2 } },
      deps
    )
  ).rejects.toMatchObject({ name: 'AbortError' });

  expect(streamCancelled).toBe(true);
  expect(writer.abort).toHaveBeenCalledOnce();
  expect(deps.saveRecordingsBatchSafely).not.toHaveBeenCalled();
});

it('releases OPFS once when preview snapshot reading fails or cleanup rejects', async () => {
  const first = fixture();
  const brokenFile = new File(['x'], 'broken.webm', { type: 'video/webm' });
  vi.spyOn(brokenFile, 'stream').mockImplementation(
    () =>
      new ReadableStream<Uint8Array<ArrayBuffer>>({
        pull(streamController) {
          streamController.error(new Error('Disk read failed'));
        },
      })
  );
  first.deps.readAssetFile.mockResolvedValueOnce(brokenFile);
  await expect(
    exportReviewedVideo(
      { ...first.args, destination: 'preview', selection: { kind: 'range', start: 0, end: 2 } },
      first.deps
    )
  ).rejects.toThrow('Disk read failed');
  expect(first.writer.abort).toHaveBeenCalledOnce();

  const second = fixture();
  second.writer.abort.mockRejectedValueOnce(new Error('Release failed'));
  await expect(
    exportReviewedVideo(
      { ...second.args, destination: 'preview', selection: { kind: 'range', start: 0, end: 2 } },
      second.deps
    )
  ).rejects.toThrow('Release failed');
  expect(second.writer.abort).toHaveBeenCalledOnce();
});

it('rejects preview destination with an absent or unrepresentable fragment before staging bytes', async () => {
  const { args, deps } = fixture();
  await expect(exportReviewedVideo({ ...args, destination: 'preview' }, deps)).rejects.toThrow(
    'nonempty fragment'
  );
  await expect(
    exportReviewedVideo(
      { ...args, destination: 'preview', selection: { kind: 'range', start: 2, end: 4 } },
      deps
    )
  ).rejects.toThrow('nonempty fragment');
  await expect(
    exportReviewedVideo(
      { ...args, destination: 'preview', selection: { kind: 'range', start: 1, end: 1 } },
      deps
    )
  ).rejects.toThrow('nonempty fragment');
  expect(deps.assertAssetWriteAdmission).not.toHaveBeenCalled();
  expect(deps.initDB).not.toHaveBeenCalled();
  expect(deps.createSeekableAssetObjectWriter).not.toHaveBeenCalled();
  expect(deps.writeReviewPackets).not.toHaveBeenCalled();
  expect(deps.writeReviewFrames).not.toHaveBeenCalled();
  expect(deps.saveRecordingsBatchSafely).not.toHaveBeenCalled();
});

it('blocks cancelled queued preview before writer I/O and admits a fresh preview retry', async () => {
  const stubbedWindow = typeof window === 'undefined';
  if (stubbedWindow) vi.stubGlobal('window', new EventTarget());
  const onRelease = vi.fn();
  const unsubscribe = subscribeToAssetResourceRelease(onRelease);
  try {
    const deferred = () => {
      let resolve!: () => void;
      const promise = new Promise<void>((done) => {
        resolve = done;
      });
      return { promise, resolve };
    };

    const erasureEntered = deferred();
    const releaseErasure = deferred();
    const order: string[] = [];
    const erasure = runWithPersistentDataErasureBarrier(async () => {
      order.push('erasure-held');
      erasureEntered.resolve();
      await releaseErasure.promise;
      order.push('erasure-released');
    });
    await erasureEntered.promise;

    const first = fixture();
    const previewQueued = deferred();
    const firstAttempt = exportReviewedVideo(
      {
        ...first.args,
        destination: 'preview',
        selection: { kind: 'range', start: 0, end: 2 },
      },
      {
        ...first.deps,
        runWithPersistenceMutationTransition: (operation) => {
          order.push('preview-queued');
          previewQueued.resolve();
          return runWithPersistenceMutationTransition((permit) => {
            order.push('preview-admitted');
            return operation(permit);
          });
        },
      }
    );
    await previewQueued.promise;
    expect(first.deps.initDB).toHaveBeenCalledOnce();
    expect(first.deps.createSeekableAssetObjectWriter).not.toHaveBeenCalled();

    first.controller.abort(new DOMException('Local data deleted', 'AbortError'));
    releaseErasure.resolve();
    await erasure;

    await expect(firstAttempt).rejects.toMatchObject({ name: 'AbortError' });
    expect(onRelease).not.toHaveBeenCalled();
    expect(order).toEqual([
      'erasure-held',
      'preview-queued',
      'erasure-released',
      'preview-admitted',
    ]);
    expect(first.deps.createSeekableAssetObjectWriter).not.toHaveBeenCalled();
    expect(first.deps.writeReviewPackets).not.toHaveBeenCalled();
    expect(first.deps.writeReviewFrames).not.toHaveBeenCalled();
    expect(first.deps.readAssetFile).not.toHaveBeenCalled();
    expect(first.deps.saveRecordingsBatchSafely).not.toHaveBeenCalled();
    expect(first.writer.finalize).not.toHaveBeenCalled();
    expect(first.writer.abort).not.toHaveBeenCalled();

    const retry = fixture();
    const retryBytes = new Uint8Array([9, 8, 7, 6]);
    const retryStaged = new File([retryBytes], 'retry.webm', { type: 'video/webm' });
    retry.deps.readAssetFile.mockResolvedValueOnce(retryStaged);
    let borrowedPermit: PersistenceMutationTransitionPermit | undefined;
    let permitActiveAtWriter = false;
    let permitActiveAtAbort = false;
    const createWriter = vi.fn<
      NonNullable<Parameters<typeof exportReviewedVideo>[1]>['createSeekableAssetObjectWriter']
    >(async (_input, options) => {
      borrowedPermit = options?.persistenceTransitionPermit;
      permitActiveAtWriter = isActivePersistenceMutationTransitionPermit(borrowedPermit);
      return retry.writer;
    });
    retry.writer.abort.mockImplementationOnce(async () => {
      permitActiveAtAbort = isActivePersistenceMutationTransitionPermit(borrowedPermit);
    });

    const preview = await exportReviewedVideo(
      {
        ...retry.args,
        destination: 'preview',
        selection: { kind: 'range', start: 0, end: 2 },
      },
      { ...retry.deps, createSeekableAssetObjectWriter: createWriter }
    );

    expect(onRelease).not.toHaveBeenCalled();
    expect(createWriter).toHaveBeenCalledOnce();
    expect(borrowedPermit).toBeDefined();
    expect(permitActiveAtWriter).toBe(true);
    expect(permitActiveAtAbort).toBe(true);
    expect(isActivePersistenceMutationTransitionPermit(borrowedPermit)).toBe(false);
    expect(retry.deps.initDB).toHaveBeenCalledOnce();
    expect(retry.deps.writeReviewPackets).toHaveBeenCalledOnce();
    expect(retry.writer.finalize).toHaveBeenCalledOnce();
    expect(retry.writer.abort).toHaveBeenCalledOnce();
    expect(retry.deps.saveRecordingsBatchSafely).not.toHaveBeenCalled();
    expect(preview.release).toBeUndefined();
    expect(preview.receipt.mediaId).toBeNull();
    expect(new Uint8Array(await preview.file.arrayBuffer())).toEqual(retryBytes);
  } finally {
    unsubscribe();
    if (stubbedWindow) vi.unstubAllGlobals();
  }
});

it('stops between asynchronous audio decoder opens when aborted and disposes opened clips', async () => {
  const { args, deps, controller } = fixture();
  const advanced = args.snapshot.workspace.advanced;
  advanced.ui.mode = 'advanced';
  advanced.ui.tracks.audio = true;
  advanced.audio.music = [
    {
      id: 'first',
      assetId: 'project-asset:first',
      timelineStart: 0,
      sourceOffset: 0,
      duration: 1,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
    },
    {
      id: 'second',
      assetId: 'project-asset:second',
      timelineStart: 1,
      sourceOffset: 0,
      duration: 1,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
    },
  ];
  const openedClip = {
    sampleRate: 48000,
    numberOfChannels: 2,
    length: 48000,
    read: async (start: number, end: number) => ({
      start,
      planes: [new Float32Array(end - start), new Float32Array(end - start)],
    }),
    dispose: vi.fn(),
  };
  let resolveOpen!: (clip: typeof openedClip) => void;
  deps.openAudioSource.mockImplementationOnce(
    () =>
      new Promise<typeof openedClip>((resolve) => {
        resolveOpen = resolve;
      })
  );

  const pending = exportReviewedVideo(
    { ...args, destination: 'preview', selection: { kind: 'range', start: 0, end: 2 } },
    deps
  );
  await vi.waitFor(() => expect(deps.openAudioSource).toHaveBeenCalledOnce());
  controller.abort(new DOMException('Local data deleted', 'AbortError'));
  resolveOpen(openedClip);

  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(deps.readProjectAsset).toHaveBeenCalledExactlyOnceWith('project-asset:first');
  expect(openedClip.dispose).toHaveBeenCalledOnce();
  expect(deps.assertAssetWriteAdmission).not.toHaveBeenCalled();
  expect(deps.initDB).not.toHaveBeenCalled();
  expect(deps.createSeekableAssetObjectWriter).not.toHaveBeenCalled();
});

it('stops after initDB when aborted before preview transition or writer creation', async () => {
  const stubbedWindow = typeof window === 'undefined';
  if (stubbedWindow) vi.stubGlobal('window', new EventTarget());
  const onRelease = vi.fn();
  const unsubscribe = subscribeToAssetResourceRelease(onRelease);
  try {
    const { args, deps, controller } = fixture();
    let resolveInit!: () => void;
    deps.initDB.mockImplementationOnce(
      () =>
        new Promise<Awaited<ReturnType<typeof deps.initDB>>>((resolve) => {
          resolveInit = () => resolve(undefined as never);
        })
    );
    const transitionRequested = vi.fn();

    const pending = exportReviewedVideo(
      { ...args, destination: 'preview', selection: { kind: 'range', start: 0, end: 2 } },
      {
        ...deps,
        runWithPersistenceMutationTransition: (operation) => {
          transitionRequested();
          return runWithPersistenceMutationTransition(operation);
        },
      }
    );
    await vi.waitFor(() => expect(deps.initDB).toHaveBeenCalledOnce());
    controller.abort(new DOMException('Local data deleted', 'AbortError'));
    resolveInit();

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(onRelease).not.toHaveBeenCalled();
    expect(transitionRequested).not.toHaveBeenCalled();
    expect(deps.createSeekableAssetObjectWriter).not.toHaveBeenCalled();
    expect(deps.writeReviewPackets).not.toHaveBeenCalled();
    expect(deps.writeReviewFrames).not.toHaveBeenCalled();
    expect(deps.saveRecordingsBatchSafely).not.toHaveBeenCalled();
  } finally {
    unsubscribe();
    if (stubbedWindow) vi.unstubAllGlobals();
  }
});

it('copies video in basic mode while suppressing saved freeze, standalone transition, and cut transition', async () => {
  const { args, deps } = fixture();
  args.snapshot.workspace.advanced.ui.mode = 'basic';
  args.snapshot.workspace.history = [
    {
      id: 'op-cut',
      at: 1,
      target: 'edit',
      before: null,
      after: {
        id: 'cut-join',
        kind: 'cut',
        start: 0,
        end: 2,
        requestedStart: 0,
        requestedEnd: 2,
        transition: { type: 'dissolve', before: 0.3, after: 0.3 },
      },
    },
    {
      id: 'op-trans',
      at: 2,
      target: 'edit',
      before: null,
      after: {
        id: 'trans-1',
        kind: 'transition',
        start: 2,
        end: 3,
        split: 2.5,
        requestedStart: 2,
        requestedEnd: 3,
        effect: { type: 'dissolve' },
      },
    },
    {
      id: 'op-freeze',
      at: 3,
      target: 'edit',
      before: null,
      after: {
        id: 'freeze-1',
        kind: 'freeze',
        start: 3,
        end: 3,
        requestedStart: 3,
        requestedEnd: 3,
        duration: 2,
        frameTime: 2.96,
        frameDuration: 0.04,
      },
    },
  ];
  args.snapshot.workspace.cursor = 3;

  await exportReviewedVideo(args, deps);

  expect(deps.writeReviewFrames).not.toHaveBeenCalled();
  expect(deps.writeReviewPackets).toHaveBeenCalledOnce();
  expect(deps.writeReviewPackets).toHaveBeenCalledWith(
    expect.objectContaining({
      edits: [
        {
          id: 'cut-join',
          kind: 'cut',
          start: 0,
          end: 2,
          requestedStart: 0,
          requestedEnd: 2,
        },
      ],
    })
  );
});

it.each([false, true])(
  'records calibration only for a complete fresh rendering (resumed=%s)',
  async (resumed) => {
    const { args, deps } = fixture();
    args.snapshot.workspace.advanced.ui.mode = 'advanced';
    args.index.processedVideoCodec = 'vp8';
    args.index.outputCodecs = { mp4: [], webm: ['vp8'] };
    const record = vi.fn(async () => undefined);
    const read = vi.fn(async () => []);
    const history = vi
      .spyOn(exportTimeHistory, 'createExportTimeHistory')
      .mockReturnValue({ read, record });
    const render = vi.fn<
      NonNullable<Parameters<typeof exportReviewedVideo>[1]>['writeReviewFrames']
    >(async (input) => {
      if (resumed) input.onCheckpointReuse?.();
      input.onTimeEstimate?.({ remainingMs: 10000 });
      return { videoPackets: 40, audioPackets: 0, resultDuration: 4, audioRanges: [] };
    });
    try {
      await exportReviewedVideo(
        {
          ...args,
          renderSettings: { format: 'webm', codec: 'vp8', frameRate: 60, quality: 'HIGH' },
          onTimeEstimate: vi.fn(),
        },
        { ...deps, writeReviewFrames: render }
      );
      expect(render).toHaveBeenCalledOnce();
      expect(read).toHaveBeenCalledOnce();
      expect(record).toHaveBeenCalledTimes(resumed ? 0 : 1);
    } finally {
      history.mockRestore();
    }
  }
);

it('filters hidden mouse/keyboard output in reviewExportPresentations', () => {
  const telemetry = {
    recordingId: 'recording',
    createdAt: 1,
    updatedAt: 1,
    captureMode: null,
    viewport: null,
    cursorTrack: null,
    signals: [],
    actionEvents: [
      {
        id: 'click-1',
        kind: 'CLICK' as const,
        time: 1,
        duration: 0.2,
        point: { x: 0.5, y: 0.5 },
        recordingPoint: { x: 0.5, y: 0.5 },
        label: 'Submit',
        data: { button: 0, clickCount: 1 },
        preset: 'CLICK_RIPPLE' as const,
      },
      {
        id: 'key-1',
        kind: 'KEY' as const,
        time: 1.5,
        duration: 0.2,
        point: null,
        label: 'Cmd+K',
        data: { combo: 'Meta+K' },
        preset: 'NONE' as const,
      },
    ],
  };
  const makeAdvanced = () => {
    const advanced = createQuickEditAdvancedState();
    advanced.ui.mode = 'advanced';
    advanced.ui.tracks = { ...advanced.ui.tracks, actions: true, keyboard: true, mouse: true };
    advanced.clickAnimations = [
      { ...REVIEW_CLICK_DEFAULT, id: 'click-1', effect: 'ripple', x: 0.5, y: 0.5 },
    ];
    advanced.keyAnimations = [{ ...REVIEW_KEY_DEFAULT, id: 'key-1', enabled: true }];
    return advanced;
  };

  const normal = makeAdvanced();
  expect(reviewExportPresentations(telemetry, normal, 6, [])).toMatchObject({
    clickCues: [expect.objectContaining({ id: 'click-1' })],
    keyCues: [
      expect.objectContaining({
        label: 'Cmd+K',
        start: 1.5,
        end: 2.7,
        settings: expect.objectContaining({ id: 'key-1' }),
      }),
    ],
  });

  const mouseHidden = makeAdvanced();
  mouseHidden.ui.outputVisibility = { mouse: false };
  const mouseBefore = structuredClone(mouseHidden);
  expect(reviewExportPresentations(telemetry, mouseHidden, 6, [])).toMatchObject({
    clickCues: [],
    keyCues: [
      expect.objectContaining({
        label: 'Cmd+K',
        start: 1.5,
        end: 2.7,
        settings: expect.objectContaining({ id: 'key-1' }),
      }),
    ],
  });
  expect(mouseHidden).toEqual(mouseBefore);

  const keyboardHidden = makeAdvanced();
  keyboardHidden.ui.outputVisibility = { keyboard: false };
  expect(reviewExportPresentations(telemetry, keyboardHidden, 6, [])).toMatchObject({
    clickCues: [expect.objectContaining({ id: 'click-1' })],
    keyCues: [],
  });

  const legacyActionsDisabled = makeAdvanced();
  legacyActionsDisabled.actionsEnabled = false;
  expect(reviewExportPresentations(telemetry, legacyActionsDisabled, 6, [])).toEqual({
    clickCues: [],
    keyCues: [],
  });

  const legacyTracksDisabled = makeAdvanced();
  legacyTracksDisabled.ui.tracks = { ...legacyTracksDisabled.ui.tracks, actions: false };
  delete legacyTracksDisabled.ui.tracks.keyboard;
  delete legacyTracksDisabled.ui.tracks.mouse;
  expect(reviewExportPresentations(telemetry, legacyTracksDisabled, 6, [])).toEqual({
    clickCues: [],
    keyCues: [],
  });
});

it('filters hidden mouse output from export cues and action audio without mutating state', async () => {
  if (!isRecordingEventsDescriptor(eventsFixture.descriptor)) throw new Error('Invalid fixture.');
  const { args, deps } = fixture();
  const advanced = args.snapshot.workspace.advanced;
  advanced.ui.mode = 'advanced';
  advanced.ui.tracks = { ...advanced.ui.tracks, actions: true, keyboard: true, mouse: true };
  advanced.ui.outputVisibility = { mouse: false };
  advanced.clickAnimations = [
    { ...REVIEW_CLICK_DEFAULT, id: 'click-1', effect: 'ripple', x: 0.5, y: 0.5 },
  ];
  advanced.keyAnimations = [{ ...REVIEW_KEY_DEFAULT, id: 'key-1', enabled: true }];
  advanced.actionAudio = [
    {
      ref: { kind: 'action', id: 'click-1' },
      enabled: true,
      presetId: 'mouse-classic-v1',
      volume: 0.5,
      offset: 0,
    },
    {
      ref: { kind: 'action', id: 'key-1' },
      enabled: true,
      presetId: 'keyboard-v1',
      volume: 0.5,
      offset: 0,
    },
  ];
  args.index = {
    ...args.index,
    processedVideoCodec: 'vp9',
    processedAudioCodec: 'opus',
    outputAudioCodecs: { webm: 'opus', mp4: null },
  };
  const original = await deps.loadVideoReviewSource();
  const cursorTrack = {
    captureMode: 'separate' as const,
    skin: normalizeVideoProjectCursorSkin(undefined),
    samples: [
      {
        id: 'cursor-1',
        time: 1,
        x: 0.5,
        y: 0.5,
        visible: true,
        recordingPoint: { x: 0.5, y: 0.5 },
        captureSegment: 0,
      },
    ],
  };
  const telemetry = {
    recordingId: eventsFixture.recordingId,
    createdAt: 1,
    updatedAt: 1,
    captureMode: 'TAB' as const,
    viewport: null,
    cursorTrack,
    signals: [],
    actionEvents: [
      {
        id: 'click-1',
        kind: 'CLICK' as const,
        time: 1,
        duration: 0.2,
        point: { x: 0.5, y: 0.5 },
        recordingPoint: { x: 0.5, y: 0.5 },
        label: 'Submit',
        data: { button: 0, clickCount: 1 },
        preset: 'CLICK_RIPPLE' as const,
      },
      {
        id: 'key-1',
        kind: 'KEY' as const,
        time: 1.5,
        duration: 0.2,
        point: null,
        label: 'Cmd+K',
        data: { combo: 'Meta+K' },
        preset: 'NONE' as const,
      },
    ],
  };
  const historyProject = createVideoProjectFromRecording({
    ...original.source,
    recordingId: eventsFixture.recordingId,
    filename: 'source.webm',
    recordingEvents: eventsFixture.descriptor,
  });
  deps.loadVideoReviewSource.mockResolvedValue({
    ...original,
    telemetry,
    historyProject,
  });
  const recordingAudioSpy = vi
    .spyOn(recordingActionAudio, 'createReviewRecordingActionAudioSource')
    .mockReturnValue(null);
  const recordingRenderSpy = vi
    .spyOn(recordingRender, 'createReviewRecordingRenderSource')
    .mockReturnValue({
      read: vi.fn(async () => {
        throw new Error('unused');
      }),
      dispose: vi.fn(),
    });
  const render = vi.fn<NonNullable<Parameters<typeof exportReviewedVideo>[1]>['writeReviewFrames']>(
    async () => ({ videoPackets: 10, audioPackets: 10, resultDuration: 4, audioRanges: [] })
  );
  const before = structuredClone(args.snapshot);
  try {
    await exportReviewedVideo(args, { ...deps, writeReviewFrames: render });
    expect(recordingAudioSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        interactionEnabled: { keyboard: true, mouse: false },
      })
    );
    expect(render).toHaveBeenCalledWith(
      expect.objectContaining({
        clickCues: [],
        keyCues: [
          expect.objectContaining({
            label: 'Cmd+K',
            start: 1.5,
            end: 2,
            settings: expect.objectContaining({ id: 'key-1' }),
          }),
        ],
        cursorFacts: expect.objectContaining({
          facts: expect.objectContaining({ cursorTrack }),
        }),
      })
    );
    expect(args.snapshot).toEqual(before);
  } finally {
    recordingAudioSpy.mockRestore();
    recordingRenderSpy.mockRestore();
  }
});

it('routes export to packet copy when the only action audio family is hidden by outputVisibility', async () => {
  const { args, deps } = fixture();
  const advanced = args.snapshot.workspace.advanced;
  advanced.ui.mode = 'advanced';
  advanced.ui.tracks = { ...advanced.ui.tracks, actions: true, keyboard: true, mouse: true };
  advanced.ui.outputVisibility = { mouse: false };
  advanced.actionAudio = [
    {
      ref: { kind: 'action', id: 'click-1' },
      enabled: true,
      presetId: 'mouse-classic-v1',
      volume: 0.5,
      offset: 0,
    },
  ];
  args.index = {
    ...args.index,
    processedVideoCodec: 'vp9',
    processedAudioCodec: 'opus',
    outputAudioCodecs: { webm: 'opus', mp4: null },
  };
  const original = await deps.loadVideoReviewSource();
  deps.loadVideoReviewSource.mockResolvedValue({
    ...original,
    telemetry: {
      recordingId: 'recording',
      createdAt: 1,
      updatedAt: 1,
      captureMode: null,
      viewport: null,
      cursorTrack: null,
      signals: [],
      actionEvents: [
        {
          id: 'click-1',
          kind: 'CLICK',
          time: 1,
          duration: 0.2,
          point: { x: 0.5, y: 0.5 },
          recordingPoint: { x: 0.5, y: 0.5 },
          label: 'Submit',
          data: { button: 0, clickCount: 1 },
          preset: 'CLICK_RIPPLE',
        },
      ],
    },
  });
  await exportReviewedVideo(args, deps);
  expect(deps.writeReviewFrames).not.toHaveBeenCalled();
  expect(deps.writeReviewPackets).toHaveBeenCalledOnce();
  expect(deps.writeReviewPackets).toHaveBeenCalledWith(
    expect.not.objectContaining({ exportAudio: expect.anything() })
  );
});

it('collapses scene gaps for packet export and preserves a trimmed peak in frame export', async () => {
  const { args, deps, original } = fixture();
  const { workspace } = args.snapshot;
  workspace.advanced.ui.mode = 'advanced';
  const item = {
    ...workspace.source,
    id: 'A',
    mediaId: 'recording:original',
    assetId: workspace.sourceAssetId,
    hasAudio: true,
  };
  const sequence = createSequence(item, {
    trackId: 'screen',
    clipId: 'first',
    occurrenceId: 'initial',
  });
  sequence.structure = {
    markers: [],
    scenes: [{ id: 'gap', start: 2, end: 4, title: 'Gap', chapter: false, excluded: true }],
  };
  const baseline = {
    sequence,
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: reviewAdvancedContentBaseline(workspace.advanced),
  };
  workspace.advanced.audio.peakReduction = {
    signal: reviewPeakSignal(baseline, workspace.advanced.ui),
    count: 1,
    dips: [{ start: 216_000, end: 216_480, db: 6 }],
  };
  Object.assign(workspace, { formatVersion: 5, baseline, history: [], cursor: 0 });
  deps.loadVideoReviewSource.mockResolvedValue({
    source: workspace.source,
    snapshot: args.snapshot,
    filename: 'clip.webm',
    file: original,
    telemetry: null,
    sequenceSource: item,
  });
  deps.writeReviewFrames.mockResolvedValue({
    videoPackets: 10,
    audioPackets: 10,
    resultDuration: 0.495,
    audioRanges: [],
  });
  args.index.audioCodec = 'opus';
  args.index.processedVideoCodec = 'vp8';
  const request = { ...args, indexAssetId: item.assetId };
  const before = structuredClone(args.snapshot);
  await exportReviewedVideo(request, deps);
  expect(deps.writeReviewPackets).toHaveBeenCalledWith(
    expect.objectContaining({
      edits: [expect.objectContaining({ kind: 'cut', start: 2, end: 4 })],
      exportAudio: expect.objectContaining({ peakDips: [{ start: 120_000, end: 120_480, db: 6 }] }),
    })
  );
  await exportReviewedVideo(
    { ...request, destination: 'download', selection: { kind: 'range', start: 4.505, end: 5 } },
    deps
  );
  expect(deps.writeReviewFrames).toHaveBeenCalledWith(
    expect.objectContaining({
      fragmentOffset: 4.505,
      exportAudio: expect.objectContaining({ peakDips: [{ start: -240, end: 240, db: 6 }] }),
    })
  );
  expect(args.snapshot).toEqual(before);
  args.index.processedAudioCodec = null;
  await expect(exportReviewedVideo(request, deps)).rejects.toMatchObject({
    reasons: ['audio-encoder'],
  });
  expect(deps.createSeekableAssetObjectWriter).toHaveBeenCalledTimes(2);
});

it.each(['split', 'ripple', 'precise', 'repeat'] as const)(
  'exports the committed sequence for %s without using an empty edits array as proof of direct copy',
  async (kind) => {
    const { args, deps, original } = fixture();
    const workspace = args.snapshot.workspace;
    const item = {
      ...workspace.source,
      id: 'A',
      mediaId: 'recording:original',
      assetId: workspace.sourceAssetId,
      hasAudio: false,
    };
    const initial = createSequence(item, {
      trackId: 'screen',
      clipId: 'first',
      occurrenceId: 'initial',
    });
    const sequence = editSequence(
      initial,
      kind === 'repeat'
        ? {
            kind: 'insert',
            trackId: 'screen',
            source: item,
            time: 3,
            newTrack: false,
            ripple: true,
          }
        : kind === 'split'
          ? { kind: 'split', trackId: 'screen', clipId: 'first', time: 3 }
          : {
              kind: 'cut',
              trackId: 'screen',
              mode: 'ripple',
              range: { start: kind === 'precise' ? 2.1 : 2, end: 4 },
            },
      () => crypto.randomUUID()
    );
    Object.assign(workspace, {
      formatVersion: 5,
      baseline: {
        sequence,
        edits: [],
        annotations: [],
        canvasComments: [],
        advancedContent: reviewAdvancedContentBaseline(workspace.advanced),
      },
      history: [],
      cursor: 0,
    });
    deps.loadVideoReviewSource.mockResolvedValue({
      source: workspace.source,
      snapshot: args.snapshot,
      filename: 'clip.webm',
      file: original,
      telemetry: null,
      sequenceSource: item,
    });
    args.index.processedVideoCodec = 'vp9';
    const duration = kind === 'repeat' ? 12 : kind === 'split' ? 6 : kind === 'ripple' ? 4 : 4.1;
    deps.writeReviewFrames.mockResolvedValue({
      videoPackets: 120,
      audioPackets: 0,
      resultDuration: duration,
      audioRanges: [],
    });
    const inspect = vi.spyOn(mediaIndex, 'inspectReviewMedia').mockResolvedValue(args.index);
    const stale = kind === 'ripple';
    const input = {
      ...args,
      indexAssetId: stale ? 'asset-B' : item.assetId,
      index: stale ? { ...args.index, boundaries: [0, 6] } : args.index,
    };
    try {
      await exportReviewedVideo(input, deps);
      expect(inspect).toHaveBeenCalledTimes(stale ? 1 : 0);
    } finally {
      inspect.mockRestore();
    }
    if (kind === 'split' || kind === 'ripple') {
      expect(deps.writeReviewPackets).toHaveBeenCalledWith(
        expect.objectContaining({
          edits:
            kind === 'split' ? [] : [expect.objectContaining({ kind: 'cut', start: 2, end: 4 })],
        })
      );
      expect(deps.writeReviewFrames).not.toHaveBeenCalled();
    } else {
      expect(deps.writeReviewFrames).toHaveBeenCalledWith(
        expect.objectContaining({
          montage: expect.objectContaining({ sequence }),
          index: expect.objectContaining({ duration }),
        })
      );
      const [target] = deps.writeReviewFrames.mock.calls.at(-1) as unknown as [
        { provenance: string },
      ];
      expect(JSON.parse(target.provenance)).toMatchObject({ source: { duration } });
      expect(deps.writeReviewPackets).not.toHaveBeenCalled();
    }
  }
);

it('refuses another file at the saved cursor and retries with the local Undo source', async () => {
  const { args, deps, original } = fixture();
  const { workspace } = args.snapshot;
  const a = {
    ...workspace.source,
    id: 'A',
    mediaId: 'recording:original',
    assetId: workspace.sourceAssetId,
    hasAudio: false,
  };
  const b = { ...a, id: 'B', mediaId: 'recording:other', assetId: 'other' };
  const sequence = createSequence(a, {
    trackId: 'screen',
    clipId: 'first',
    occurrenceId: 'initial',
  });
  const ids = () => crypto.randomUUID();
  const join = planSequenceEdit(
    sequence,
    { kind: 'insert', time: 6, newTrack: false, trackId: 'screen', source: b, ripple: true },
    ids
  )!;
  const remove = planSequenceEdit(
    join.after,
    { kind: 'remove', trackId: 'screen', clipId: 'first', ripple: true },
    ids
  )!;
  Object.assign(workspace, {
    formatVersion: 5,
    generation: 'same',
    cursor: 0,
    baseline: {
      sequence,
      edits: [],
      annotations: [],
      canvasComments: [],
      advancedContent: reviewAdvancedContentBaseline(workspace.advanced),
    },
    history: [
      { id: 'join', at: 1, target: 'sequence', action: 'insert', change: join.change },
      { id: 'remove', at: 2, target: 'sequence', action: 'remove', change: remove.change },
    ],
  });
  const saved = structuredClone(args.snapshot);
  saved.workspace.cursor = 2;
  const before = structuredClone(args.snapshot);
  const loaded = {
    source: workspace.source,
    snapshot: saved,
    filename: 'clip.webm',
    telemetry: null,
  };
  deps.loadVideoReviewSource
    .mockResolvedValueOnce({
      ...loaded,
      file: new File(['other'], 'other.webm'),
      sequenceSource: b,
    })
    .mockResolvedValue({ ...loaded, file: original, sequenceSource: a });
  const input = { ...args, indexAssetId: a.assetId };
  const inspect = vi.spyOn(mediaIndex, 'inspectReviewMedia').mockResolvedValue(args.index);
  try {
    await expect(exportReviewedVideo(input, deps)).rejects.toThrow('Review source');
    const pendingOriginal = {
      mediaId: a.mediaId,
      createdAt: 1,
      generation: 'opened',
      sequenceSource: a,
    };
    deps.loadVideoReviewSource.mockResolvedValueOnce({
      ...loaded,
      file: new File(['other'], 'other.webm'),
      sequenceSource: b,
      original: { ...pendingOriginal, generation: 'recreated' },
    });
    await expect(
      exportReviewedVideo(
        {
          ...args,
          snapshot: saved,
          indexAssetId: b.assetId,
          pendingOriginal,
        },
        deps
      )
    ).rejects.toThrow('Review source');
    expect(deps.loadVideoReviewSource).toHaveBeenLastCalledWith(
      workspace.aggregateId,
      args.signal,
      a.mediaId,
      false,
      { exportSource: b }
    );
    expect(inspect).not.toHaveBeenCalled();
    expect(deps.createSeekableAssetObjectWriter).not.toHaveBeenCalled();
    expect(deps.saveRecordingsBatchSafely).not.toHaveBeenCalled();
    expect(args.snapshot).toEqual(before);
    await exportReviewedVideo(input, deps);
    expect(deps.loadVideoReviewSource).toHaveBeenLastCalledWith(
      workspace.aggregateId,
      args.signal,
      undefined,
      true,
      { exportSource: a }
    );
    expect(deps.writeReviewPackets).toHaveBeenCalledWith(
      expect.objectContaining({ file: original })
    );
    expect(deps.saveRecordingsBatchSafely).toHaveBeenCalledOnce();
    expect(args.snapshot).toEqual(before);
  } finally {
    inspect.mockRestore();
  }
});

it('rejects an unavailable provider before staging a video', async () => {
  const { args, deps } = fixture();
  args.snapshot.workspace.advanced.ui.mode = 'advanced';
  await expect(
    exportReviewedVideo({ ...args, render: { provider: 'desktop' } }, deps)
  ).rejects.toThrow('unsupported');
  expect(deps.loadVideoReviewSource).not.toHaveBeenCalled();
  expect(deps.createSeekableAssetObjectWriter).not.toHaveBeenCalled();
  expect(deps.saveRecordingsBatchSafely).not.toHaveBeenCalled();
});

it('uses the retained source and the shared copy plan for a video command without a local encoder', async () => {
  const { args, deps } = fixture();
  args.snapshot.workspace.advanced.ui.mode = 'advanced';
  const command = {
    key: crypto.randomUUID(),
    requestId: crypto.randomUUID(),
    version: crypto.randomUUID(),
    container: 'webm' as const,
    verify: true,
  };
  const before = structuredClone(args.snapshot);
  const result = await exportReviewedVideo(
    { ...args, render: { codec: 'vp8', provider: 'browser' }, command },
    deps
  );
  expect(result.receipt.videoPackets).toBe(40);
  expect(deps.writeReviewPackets).toHaveBeenCalledOnce();
  expect(deps.writeReviewFrames).not.toHaveBeenCalled();
  expect(args.snapshot).toEqual(before);
  expect(result.receipt.revision).toBe(before.workspace.revision);
  expect(deps.saveRecordingsBatchSafely).toHaveBeenCalledOnce();
});

it('does not stage output when a size target cannot cover the mandatory audio', async () => {
  const { args, deps } = fixture();
  args.snapshot.workspace.advanced.ui.mode = 'advanced';
  args.index.audioCodec = 'opus';
  await expect(
    exportReviewedVideo({ ...args, render: { preset: 'size', targetBytes: 20000 } }, deps)
  ).rejects.toThrow('unsupported');
  expect(deps.createSeekableAssetObjectWriter).not.toHaveBeenCalled();
  expect(deps.saveRecordingsBatchSafely).not.toHaveBeenCalled();
});

it.each(['download', 'gallery'] as const)(
  'renders an admitted ramp for %s without a false constant edit comment',
  async (destination) => {
    const { args, deps, writer } = fixture();
    args.index.processedVideoCodec = 'vp8';
    const workspace = args.snapshot.workspace;
    workspace.advanced.ui.mode = 'advanced';
    const ramp = SpeedRamp.create(
      { sourceStart: 2, sourceEnd: 4, curve: 'smooth', inSeconds: 1, outSeconds: 0 },
      { mode: 'speed', rate: 2 }
    ).store();
    workspace.history[0]!.after = {
      id: 'speed',
      kind: 'speed',
      start: 2,
      end: 4,
      requestedStart: 2,
      requestedEnd: 4,
      rate: 2,
      audio: 'speed',
      ramp,
    };
    deps.writeReviewFrames.mockResolvedValue({
      videoPackets: 52,
      audioPackets: 0,
      resultDuration: 5.25,
      audioRanges: [],
    });
    await expect(exportReviewedVideo(args, deps)).rejects.toThrow('unsupported');
    expect(deps.loadVideoReviewSource).not.toHaveBeenCalled();
    expect(deps.createSeekableAssetObjectWriter).not.toHaveBeenCalled();
    Object.assign(workspace, { formatVersion: 6 });
    const snapshot = structuredClone(args.snapshot);
    const exported = await exportReviewedVideo({ ...args, destination }, deps);
    expect(deps.writeReviewFrames).toHaveBeenCalledWith(
      expect.objectContaining({ edits: [workspace.history[0]!.after] })
    );
    expect(deps.writeReviewFrames).not.toHaveBeenCalledWith(
      expect.objectContaining({ provenance: expect.anything() })
    );
    expect(deps.writeReviewPackets).not.toHaveBeenCalled();
    expect(args.snapshot).toEqual(snapshot);
    if (destination === 'download') {
      expect(exported.receipt.mediaId).toBeNull();
      expect(deps.saveRecordingsBatchSafely).not.toHaveBeenCalled();
      await exported.release?.();
      expect(writer.abort).toHaveBeenCalledOnce();
    } else {
      expect(exported.receipt.mediaId).toMatch(/^recording:/);
      expect(deps.saveRecordingsBatchSafely).toHaveBeenCalledOnce();
    }
  }
);
