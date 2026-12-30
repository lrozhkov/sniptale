// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest';
import { VideoResolutionPreset } from '@sniptale/runtime-contracts/video/types/types';
import {
  joinedPrivacySequence,
  sequenceFixture,
} from '../../features/video/review/montage/test-support';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { projectReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/timing';
import { createReviewPrivacy } from '../../features/video/review/annotation-effects/shape';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { createNeutralPresentationSettings } from '../../features/video/review/advanced/presentation';
import type { ReviewEdit } from '../../features/video/review/types';
import {
  replayReviewHistory,
  reviewDocumentBaseline,
  reviewAdvancedContentBaseline,
} from '../../features/video/review/document';
import { reviewPeakSignal } from './mix-cache';
import { QuickEditExportUnavailable } from './export-unavailable';
import {
  exportReviewedMaterial,
  hasReviewProjectAudioSources,
  MATERIAL_ANIMATION_MAX_DURATION_SECONDS,
  MATERIAL_AUDIO_SAMPLE_RATE,
  resolveMaterialAnimationDimensions,
  resolveMaterialFrameDimensions,
  ReviewMaterialExportError,
  type ReviewMaterialExportDeps,
} from './material-export';
import type { ReviewMediaIndex } from './media-index';
import type { AudioSample, InputAudioTrack } from 'mediabunny';

vi.mock('./material-encoding', () => ({
  encodePcmWav: vi.fn((channels: readonly Float32Array[], sampleRate: number) => {
    const frames = channels[0]?.length ?? 0;
    return new Blob([`wav:${channels.length}:${frames}:${sampleRate}`], { type: 'audio/wav' });
  }),
  createAnimationEncoder: vi.fn((format: 'gif' | 'webp') => {
    const frames: ImageData[] = [];
    return {
      async add(frame: ImageData) {
        frames.push(frame);
      },
      finish() {
        return new Blob([`${format}:${frames.length}`], {
          type: format === 'gif' ? 'image/gif' : 'image/webp',
        });
      },
    };
  }),
}));

function createFixture(options?: {
  duration?: number;
  width?: number;
  height?: number;
  audioCodec?: 'aac' | 'opus' | null;
  edits?: import('../../features/video/review/types').ReviewEdit[];
  originalMuted?: boolean;
}) {
  const duration = options?.duration ?? 8;
  const width = options?.width ?? 1920;
  const height = options?.height ?? 1080;
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  if (options?.originalMuted) {
    advanced.audio = { ...advanced.audio, original: { ...advanced.audio.original, muted: true } };
  }
  const source = { duration, width, height, mimeType: 'video/webm', size: 1024 };
  const snapshot = {
    workspace: {
      aggregateId: 'recording:r',
      sourceAssetId: 'original',
      formatVersion: 1 as const,
      source,
      revision: 3,
      cursor: options?.edits?.length ?? 0,
      history: (options?.edits ?? []).map((edit, idx) => ({
        id: `op-${idx}`,
        at: idx + 1,
        target: 'edit' as const,
        before: null,
        after: edit,
      })),
      advanced,
      createdAt: 1,
      updatedAt: 2,
    },
    draft: null,
  };
  const index: ReviewMediaIndex = {
    duration,
    width,
    height,
    frameRate: 30,
    boundaries: [0, duration],
    videoCodec: 'vp9',
    audioCodec: options?.audioCodec === undefined ? 'opus' : options.audioCodec,
    container: 'webm',
    rotation: 0,
    processedVideoCodec: 'vp9',
    processedAudioCodec: 'opus',
  };
  const file = new File(['source-video'], 'demo-clip.webm', { type: 'video/webm' });
  const original = {
    source,
    snapshot,
    file,
    filename: 'demo-clip.webm',
    telemetry: null,
    historyProject: null,
    sequenceSource: undefined,
    original: undefined,
  };
  return { snapshot, index, original };
}

function createFakeCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const imageData = {
    width,
    height,
    data: new Uint8ClampedArray(width * height * 4),
    colorSpace: 'srgb' as PredefinedColorSpace,
  } as ImageData;
  const context = {
    getImageData: vi.fn(() => imageData),
    clearRect: vi.fn(),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  return { canvas, context, imageData };
}

function createFakeAudioSample(channels: number, frames: number, value: number): AudioSample {
  return {
    numberOfChannels: channels,
    numberOfFrames: frames,
    sampleRate: MATERIAL_AUDIO_SAMPLE_RATE,
    timestamp: 0,
    duration: frames / MATERIAL_AUDIO_SAMPLE_RATE,
    copyTo(destination: Float32Array, options?: { planeIndex?: number }) {
      const sign = (options?.planeIndex ?? 0) === 0 ? 1 : -1;
      destination.fill(value * sign);
    },
    close: vi.fn(),
  } as unknown as AudioSample;
}

describe('material-export workflow', () => {
  it('caps animation dimensions to 720p while keeping even aspect-preserving sizes', () => {
    const advanced = createQuickEditAdvancedState();
    const source = { width: 2560, height: 1440 };
    const frame = resolveMaterialFrameDimensions(source, advanced);
    const landscape = resolveMaterialAnimationDimensions(
      source,
      advanced,
      VideoResolutionPreset.P720
    );
    expect(frame.backing).toEqual(source);
    expect(landscape.canonical).toEqual(frame.canonical);
    expect(landscape.backing.width).toBeLessThanOrEqual(1280);
    expect(landscape.backing.height).toBeLessThanOrEqual(720);
    expect(landscape.backing.width % 2).toBe(0);
    expect(landscape.backing.height % 2).toBe(0);

    const portrait = resolveMaterialAnimationDimensions(
      { width: 1080, height: 1920 },
      advanced,
      VideoResolutionPreset.P720
    );
    expect(portrait.backing.height).toBeLessThanOrEqual(720);
    expect(portrait.backing.width).toBeLessThanOrEqual(1280);
    expect(portrait.backing.width % 2).toBe(0);
    expect(portrait.backing.height % 2).toBe(0);
  });

  it('keeps an explicit range in an excluded scene and honors cancellation during reindexing', async () => {
    const { snapshot, index, original } = createFixture({ duration: 4 });
    const sequence = sequenceFixture(index.duration);
    sequence.structure = {
      markers: [],
      scenes: [{ id: 'hidden', start: 0, end: 4, title: '', chapter: false, excluded: true }],
    };
    const sequenceSource = sequence.sources[0]!;
    const workspace = {
      ...snapshot.workspace,
      source: sequenceSource,
      sourceAssetId: sequenceSource.assetId,
      formatVersion: 5 as const,
      baseline: {
        ...replayReviewHistory([], 0, sequenceSource, reviewDocumentBaseline(snapshot.workspace)),
        sequence,
      },
    };
    const controller = new AbortController();
    const input = {
      snapshot: { ...snapshot, workspace },
      index,
      indexAssetId: 'previous-source',
      signal: controller.signal,
    };
    const reason = new DOMException('Cancelled', 'AbortError');
    const deps = {
      loadVideoReviewSource: vi
        .fn<ReviewMaterialExportDeps['loadVideoReviewSource']>()
        .mockResolvedValue({
          snapshot: input.snapshot,
          file: original.file,
          filename: original.filename,
          source: sequenceSource,
          telemetry: null,
          sequenceSource,
        }),
      inspectReviewMedia: vi.fn<ReviewMaterialExportDeps['inspectReviewMedia']>(async () => {
        controller.abort(reason);
        return index;
      }),
      createPresentationMain: vi.fn<ReviewMaterialExportDeps['createPresentationMain']>(),
    };
    await expect(
      exportReviewedMaterial({ ...input, material: { kind: 'frame', time: 1 } }, deps)
    ).rejects.toMatchObject({ name: 'ReviewMaterialExportError', code: 'empty-range' });
    expect(deps.loadVideoReviewSource).not.toHaveBeenCalled();

    await expect(
      exportReviewedMaterial(
        {
          ...input,
          material: {
            kind: 'animation',
            format: 'gif',
            fps: 10,
            resolution: VideoResolutionPreset.P480,
            resultRange: { start: 1, end: 2 },
          },
        },
        deps
      )
    ).rejects.toBe(reason);
    expect(deps.loadVideoReviewSource).toHaveBeenCalledWith(
      workspace.aggregateId,
      input.signal,
      undefined,
      true,
      { exportSource: sequenceSource }
    );
    expect(deps.inspectReviewMedia).toHaveBeenCalledWith(original.file, input.signal);
    expect(deps.createPresentationMain).not.toHaveBeenCalled();
  });

  it('refuses disabled areas in PNG and animation before creating a renderer or encoding any material', async () => {
    const { snapshot, index, original } = createFixture({ duration: 6 });
    const area = createReviewPrivacy(1, 3, 0, 'cover');
    const advanced = snapshot.workspace.advanced;
    advanced.annotationEffects = { enabled: true, instances: [], shapeClips: [area] };
    const loadVideoReviewSource = vi.fn(
      async () => original
    ) as unknown as ReviewMaterialExportDeps['loadVideoReviewSource'];
    const deps = {
      loadVideoReviewSource,
      createPresentationMain: vi.fn<ReviewMaterialExportDeps['createPresentationMain']>(),
      createPresentationRenderer: vi.fn<ReviewMaterialExportDeps['createPresentationRenderer']>(),
      canvasToPngBlob: vi.fn<ReviewMaterialExportDeps['canvasToPngBlob']>(),
      createAnimationEncoder: vi.fn<ReviewMaterialExportDeps['createAnimationEncoder']>(),
    };
    const render = (material: Parameters<typeof exportReviewedMaterial>[0]['material']) =>
      exportReviewedMaterial(
        { snapshot, index, signal: new AbortController().signal, material },
        deps
      );
    const refusal = { name: 'QuickEditExportUnavailable', reasons: ['privacy-disabled'] };
    area.enabled = false;
    await expect(render({ kind: 'frame', time: 1 })).rejects.toMatchObject(refusal);
    area.enabled = true;
    advanced.ui.mode = 'basic';
    await expect(render({ kind: 'frame', time: 2 })).rejects.toMatchObject(refusal);
    advanced.ui.mode = 'advanced';
    advanced.annotationEffects.enabled = false;
    for (const format of ['gif', 'webp'] as const) {
      await expect(
        render({
          kind: 'animation',
          format,
          fps: 10,
          resolution: VideoResolutionPreset.P480,
          resultRange: { start: 0.5, end: 1.5 },
        })
      ).rejects.toMatchObject(refusal);
    }
    expect(deps.createPresentationMain).not.toHaveBeenCalled();
    expect(deps.createPresentationRenderer).not.toHaveBeenCalled();
    expect(deps.createAnimationEncoder).not.toHaveBeenCalled();
    expect(deps.canvasToPngBlob).not.toHaveBeenCalled();
  });

  it('blocks a hidden sequence endpoint for PNG and for ranges ending exactly at the join', async () => {
    const { snapshot, index, original } = createFixture({ duration: 4 });
    const area = createReviewPrivacy(2, 3, 0, 'cover');
    const sequence = joinedPrivacySequence(area);
    const advanced = snapshot.workspace.advanced;
    advanced.annotationEffects = { enabled: false, instances: [], shapeClips: [area] };
    const baseline = {
      annotations: [],
      edits: [],
      canvasComments: [],
      advancedContent: reviewAdvancedContentBaseline(advanced),
      sequence,
    };
    const workspace = { ...snapshot.workspace, formatVersion: 5 as const, baseline };
    const sequenceSource = sequence.sources[0]!;
    const file = new File([new Uint8Array(sequenceSource.size)], original.filename, {
      type: sequenceSource.mimeType,
    });
    const deps = {
      loadVideoReviewSource: vi.fn(async () => ({
        ...original,
        file,
        sequenceSource,
      })) as unknown as ReviewMaterialExportDeps['loadVideoReviewSource'],
      createPresentationMain: vi.fn<ReviewMaterialExportDeps['createPresentationMain']>(),
      createAnimationEncoder: vi.fn<ReviewMaterialExportDeps['createAnimationEncoder']>(),
    };
    const render = (material: Parameters<typeof exportReviewedMaterial>[0]['material']) =>
      exportReviewedMaterial(
        {
          snapshot: { ...snapshot, workspace },
          index,
          indexAssetId: sequenceSource.assetId,
          material,
          signal: new AbortController().signal,
        },
        deps
      );
    const refusal = { name: 'QuickEditExportUnavailable', reasons: ['privacy-disabled'] };
    await expect(render({ kind: 'frame', time: 1.75 })).rejects.toMatchObject(refusal);
    for (const format of ['gif', 'webp'] as const) {
      await expect(
        render({
          kind: 'animation',
          format,
          fps: 10,
          resolution: VideoResolutionPreset.P480,
          resultRange: { start: 1, end: 2 },
        })
      ).rejects.toMatchObject(refusal);
    }
    expect(deps.createPresentationMain).not.toHaveBeenCalled();
    expect(deps.createAnimationEncoder).not.toHaveBeenCalled();
  });

  it('checks a standalone transition on the original clock before animating a selection', async () => {
    const { snapshot, index, original } = createFixture({
      duration: 4,
      edits: [
        {
          id: 'transition',
          kind: 'transition',
          start: 1.5,
          end: 2.5,
          split: 2,
          requestedStart: 1.5,
          requestedEnd: 2.5,
          effect: { type: 'dissolve' },
        },
      ],
    });
    snapshot.workspace.advanced.annotationEffects = {
      enabled: false,
      instances: [],
      shapeClips: [createReviewPrivacy(2, 3, 0, 'cover')],
    };
    const createPresentationMain = vi.fn<ReviewMaterialExportDeps['createPresentationMain']>();
    await expect(
      exportReviewedMaterial(
        {
          snapshot,
          index,
          signal: new AbortController().signal,
          material: {
            kind: 'animation',
            format: 'gif',
            fps: 10,
            resolution: VideoResolutionPreset.P480,
            resultRange: { start: 1, end: 2 },
          },
        },
        {
          loadVideoReviewSource: vi.fn(
            async () => original
          ) as unknown as ReviewMaterialExportDeps['loadVideoReviewSource'],
          createPresentationMain,
        }
      )
    ).rejects.toMatchObject({ name: 'QuickEditExportUnavailable', reasons: ['privacy-disabled'] });
    expect(createPresentationMain).not.toHaveBeenCalled();
  });

  it('blocks both disabled cut endpoints when a PNG borrows the other side', async () => {
    const { snapshot, index, original } = createFixture({
      duration: 6,
      edits: [
        {
          id: 'cut',
          kind: 'cut',
          start: 2,
          end: 3,
          requestedStart: 2,
          requestedEnd: 3,
          transition: { type: 'dissolve', before: 0.5, after: 0.5 },
        },
      ],
    });
    const createPresentationMain = vi.fn<ReviewMaterialExportDeps['createPresentationMain']>();
    const frame = (time: number) =>
      exportReviewedMaterial(
        {
          snapshot,
          index,
          signal: new AbortController().signal,
          material: { kind: 'frame', time },
        },
        {
          loadVideoReviewSource: vi.fn(
            async () => original
          ) as unknown as ReviewMaterialExportDeps['loadVideoReviewSource'],
          createPresentationMain,
        }
      );
    const lane = {
      enabled: false,
      instances: [],
      // The baseline precedes the cut. The first retained second on the right is [3, 4).
      shapeClips: [createReviewPrivacy(3, 4, 0, 'cover')],
    };
    const { workspace } = snapshot;
    workspace.advanced.annotationEffects = lane;
    const placement = () => {
      const current = replayReviewHistory(
        workspace.history,
        workspace.cursor,
        workspace.source,
        reviewDocumentBaseline(workspace)
      );
      return projectReviewAnnotationTextClip(
        current.advancedContent.annotationEffects!.shapeClips![0]!,
        buildReviewTimeMap(index.duration, current.edits)
      ).slices;
    };
    expect(placement()).toMatchObject([{ start: 2, end: 3 }]);
    const refusal = { name: 'QuickEditExportUnavailable', reasons: ['privacy-disabled'] };
    await expect(frame(1.75)).rejects.toMatchObject(refusal);
    lane.shapeClips = [createReviewPrivacy(1, 2, 0, 'cover')];
    expect(placement()).toMatchObject([{ start: 1, end: 2 }]);
    await expect(frame(2.25)).rejects.toMatchObject(refusal);
    expect(createPresentationMain).not.toHaveBeenCalled();

    const available = new Error('admitted to renderer');
    createPresentationMain.mockRejectedValue(available);
    await expect(frame(2.5)).rejects.toBe(available);
    expect(createPresentationMain).toHaveBeenCalledOnce();
  });

  it('exports a composed PNG frame at the playhead and releases frame and renderer', async () => {
    const { snapshot, index, original } = createFixture({ duration: 6 });
    snapshot.workspace.advanced.annotationEffects = {
      enabled: false,
      instances: [],
      shapeClips: [createReviewPrivacy(1, 2.5, 0, 'cover')],
    };
    const fake = createFakeCanvas(1280, 720);
    const release = vi.fn();
    const dispose = vi.fn();
    const renderAtTime = vi.fn(async () => ({
      canvas: fake.canvas,
      context: fake.context,
      outputKind: 'canvas2d' as const,
      release,
    }));
    const canvasToPngBlob = vi.fn(async () => new Blob(['png-bytes'], { type: 'image/png' }));
    const onProgress = vi.fn();

    const result = await exportReviewedMaterial(
      {
        snapshot,
        index,
        signal: new AbortController().signal,
        material: { kind: 'frame', time: 2.5, resolution: VideoResolutionPreset.P720 },
        onProgress,
      },
      {
        loadVideoReviewSource: vi.fn(
          async () => original
        ) as unknown as ReviewMaterialExportDeps['loadVideoReviewSource'],
        createPresentationMain: vi.fn(async () => ({
          render: vi.fn(),
          renderAtTime,
          renderAdvisoryAtTime: vi.fn(),
          audioTrack: null,
          dispose,
        })) as unknown as ReviewMaterialExportDeps['createPresentationMain'],
        canvasToPngBlob,
        createOutputFilename: vi.fn(async ({ suffix, extension }) => `demo-${suffix}.${extension}`),
      }
    );

    expect(renderAtTime).toHaveBeenCalledWith(2.5, expect.any(AbortSignal), { output: 'canvas2d' });
    expect(canvasToPngBlob).toHaveBeenCalledWith(fake.canvas, expect.any(AbortSignal));
    expect(release).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledOnce();
    expect(result.file.type).toBe('image/png');
    expect(result.file.name).toBe('demo-frame-2-500.png');
    expect(result.dimensions).toEqual({ width: 1280, height: 720 });
    expect(onProgress).toHaveBeenLastCalledWith(1);
  });

  it('exports 48 kHz WAV audio for full video and respects muted state without falling back to source', async () => {
    const { snapshot, index, original } = createFixture({ duration: 4, audioCodec: 'opus' });
    const disposeTrack = vi.fn();
    const encodePcmWav = vi.fn(
      (channels: readonly Float32Array[], sampleRate: number) =>
        new Blob([`wav:${channels.length}:${channels[0]?.length}:${sampleRate}`], {
          type: 'audio/wav',
        })
    );
    const renderReviewAudio = vi.fn(async function* () {
      yield createFakeAudioSample(2, 4800, 0.25);
      yield createFakeAudioSample(2, 4800, 0.5);
    });

    const result = await exportReviewedMaterial(
      {
        snapshot,
        index,
        signal: new AbortController().signal,
        material: { kind: 'audio', scope: 'full' },
      },
      {
        loadVideoReviewSource: vi.fn(
          async () => original
        ) as unknown as ReviewMaterialExportDeps['loadVideoReviewSource'],
        openAudioTrack: vi.fn(async () => ({
          track: {} as never,
          dispose: disposeTrack,
        })),
        renderReviewAudio:
          renderReviewAudio as unknown as ReviewMaterialExportDeps['renderReviewAudio'],
        encodePcmWav,
        createOutputFilename: vi.fn(async ({ suffix, extension }) => `demo-${suffix}.${extension}`),
      }
    );

    expect(encodePcmWav).toHaveBeenCalledOnce();
    const [channels, rate] = encodePcmWav.mock.calls[0]!;
    expect(rate).toBe(48_000);
    expect(channels).toHaveLength(2);
    expect(channels[0]!.length).toBe(9600);
    expect(channels[0]![0]).toBeCloseTo(0.25);
    expect(channels[1]![0]).toBeCloseTo(-0.25);
    expect(disposeTrack).toHaveBeenCalledOnce();
    expect(result.file.type).toBe('audio/wav');
    expect(result.file.name).toBe('demo-audio.wav');
  });

  it('normalizes the final WAV mix in memory without clipping its input peaks', async () => {
    const { snapshot, index, original } = createFixture({ duration: 1 });
    snapshot.workspace.advanced.audio.normalization = 'tutorial-v1';
    const renderReviewAudio: ReviewMaterialExportDeps['renderReviewAudio'] = async function* () {
      const sample = createFakeAudioSample(2, 48_000, 0);
      sample.copyTo = (destination, options) => {
        if (!(destination instanceof Float32Array)) throw new Error('Expected floating-point PCM.');
        const sign = options?.planeIndex === 0 ? 1 : -1;
        for (let frame = 0; frame < destination.length; frame++)
          destination[frame] = sign * 2 * Math.sin((frame * Math.PI) / 24);
      };
      yield sample;
    };
    const encodePcmWav = vi.fn((_planes: readonly Float32Array[]) => new Blob(['wav']));
    await exportReviewedMaterial(
      {
        snapshot,
        index,
        signal: new AbortController().signal,
        material: { kind: 'audio', scope: 'full' },
      },
      {
        loadVideoReviewSource: async () => ({
          source: original.source,
          filename: original.filename,
          file: original.file,
          snapshot,
          telemetry: null,
        }),
        openAudioTrack: async () => ({ track: {} as InputAudioTrack, dispose() {} }),
        renderReviewAudio,
        encodePcmWav,
        createOutputFilename: async () => 'lesson.wav',
      }
    );
    const planes = encodePcmWav.mock.calls[0]![0];
    expect(planes[0]![12]).toBeCloseTo(0.126, 2);
    expect(planes[0]![4]).toBeCloseTo(planes[0]![12]! / 2, 5);
    expect(planes[1]![12]).toBeCloseTo(-planes[0]![12]!, 5);
  });

  it('rejects WAV export when the project has no audio sources', async () => {
    const { snapshot, index, original } = createFixture({ duration: 4, audioCodec: null });
    expect(
      hasReviewProjectAudioSources({
        index,
        document: {
          edits: [],
          annotations: [],
          canvasComments: [],
          advancedContent: snapshot.workspace.advanced,
        },
        advanced: snapshot.workspace.advanced,
        includeBookends: true,
        actionAudioPresent: false,
      })
    ).toBe(false);

    await expect(
      exportReviewedMaterial(
        {
          snapshot,
          index,
          signal: new AbortController().signal,
          material: { kind: 'audio', scope: 'full' },
        },
        {
          loadVideoReviewSource: vi.fn(
            async () => original
          ) as unknown as ReviewMaterialExportDeps['loadVideoReviewSource'],
        }
      )
    ).rejects.toMatchObject({ name: 'ReviewMaterialExportError', code: 'no-audio' });
  });

  it('rejects WAV selection export when cuts leave the selected range empty', async () => {
    const { snapshot, index, original } = createFixture({
      duration: 6,
      audioCodec: 'opus',
      edits: [{ id: 'c1', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 }],
    });

    await expect(
      exportReviewedMaterial(
        {
          snapshot,
          index,
          signal: new AbortController().signal,
          material: {
            kind: 'audio',
            scope: 'selection',
            selection: { kind: 'range', start: 2, end: 4 },
          },
        },
        {
          loadVideoReviewSource: vi.fn(
            async () => original
          ) as unknown as ReviewMaterialExportDeps['loadVideoReviewSource'],
        }
      )
    ).rejects.toMatchObject({ name: 'ReviewMaterialExportError', code: 'empty-range' });
  });

  it('exports GIF and WebP animations sequentially, enforces 10s limit, and releases leases on abort', async () => {
    const { snapshot, index, original } = createFixture({
      duration: 15,
      width: 1920,
      height: 1080,
    });

    await expect(
      exportReviewedMaterial(
        {
          snapshot,
          index,
          signal: new AbortController().signal,
          material: {
            kind: 'animation',
            format: 'gif',
            fps: 15,
            resolution: VideoResolutionPreset.P720,
            resultRange: { start: 0, end: MATERIAL_ANIMATION_MAX_DURATION_SECONDS + 1 },
          },
        },
        {
          loadVideoReviewSource: vi.fn(
            async () => original
          ) as unknown as ReviewMaterialExportDeps['loadVideoReviewSource'],
        }
      )
    ).rejects.toMatchObject({ name: 'ReviewMaterialExportError', code: 'duration-limit' });

    snapshot.workspace.advanced.annotationEffects = {
      enabled: false,
      instances: [],
      shapeClips: [createReviewPrivacy(0, 1, 0, 'blur')],
    };
    const fake = createFakeCanvas(854, 480);
    const release = vi.fn();
    const dispose = vi.fn();
    const add = vi.fn(async () => {});
    const finish = vi.fn(() => new Blob(['webp-bytes'], { type: 'image/webp' }));
    const createAnimationEncoder = vi.fn(() => ({ add, finish }));

    const result = await exportReviewedMaterial(
      {
        snapshot,
        index,
        signal: new AbortController().signal,
        material: {
          kind: 'animation',
          format: 'webp',
          fps: 10,
          resolution: VideoResolutionPreset.P480,
          resultRange: { start: 1, end: 2 },
        },
      },
      {
        loadVideoReviewSource: vi.fn(
          async () => original
        ) as unknown as ReviewMaterialExportDeps['loadVideoReviewSource'],
        createPresentationMain: vi.fn(async () => ({
          render: vi.fn(),
          renderAtTime: vi.fn(async () => ({
            canvas: fake.canvas,
            context: fake.context,
            outputKind: 'canvas2d' as const,
            release,
          })),
          renderAdvisoryAtTime: vi.fn(),
          audioTrack: null,
          dispose,
        })) as unknown as ReviewMaterialExportDeps['createPresentationMain'],
        createAnimationEncoder,
        createOutputFilename: vi.fn(async ({ suffix, extension }) => `demo-${suffix}.${extension}`),
      }
    );

    expect(createAnimationEncoder).toHaveBeenCalledWith(
      'webp',
      expect.any(Number),
      expect.any(Number),
      10,
      expect.any(AbortSignal)
    );
    expect(add).toHaveBeenCalledTimes(10);
    expect(finish).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledTimes(10);
    expect(dispose).toHaveBeenCalledOnce();
    expect(result.file.type).toBe('image/webp');
    expect(result.file.name).toBe('demo-animation-1-000-2-000.webp');

    delete snapshot.workspace.advanced.annotationEffects;
    // Verify abort mid-encoding releases current frame lease and disposes without finish()
    const controller = new AbortController();
    const abortRelease = vi.fn();
    const abortDispose = vi.fn();
    const abortFinish = vi.fn(() => new Blob());
    let calls = 0;
    await expect(
      exportReviewedMaterial(
        {
          snapshot,
          index,
          signal: controller.signal,
          material: {
            kind: 'animation',
            format: 'gif',
            fps: 10,
            resolution: VideoResolutionPreset.P360,
            resultRange: { start: 0, end: 1 },
          },
        },
        {
          loadVideoReviewSource: vi.fn(
            async () => original
          ) as unknown as ReviewMaterialExportDeps['loadVideoReviewSource'],
          createPresentationMain: vi.fn(async () => ({
            render: vi.fn(),
            renderAtTime: vi.fn(async () => ({
              canvas: fake.canvas,
              context: fake.context,
              outputKind: 'canvas2d' as const,
              release: abortRelease,
            })),
            renderAdvisoryAtTime: vi.fn(),
            audioTrack: null,
            dispose: abortDispose,
          })) as unknown as ReviewMaterialExportDeps['createPresentationMain'],
          createAnimationEncoder: vi.fn(() => ({
            add: async () => {
              calls++;
              if (calls === 2) controller.abort(new DOMException('Cancelled', 'AbortError'));
            },
            finish: abortFinish,
          })),
        }
      )
    ).rejects.toThrow();
    expect(abortRelease).toHaveBeenCalledTimes(2);
    expect(abortDispose).toHaveBeenCalledOnce();
    expect(abortFinish).not.toHaveBeenCalled();
  });

  it('surfaces encoder errors as ReviewMaterialExportError without leaking resources', async () => {
    const { snapshot, index, original } = createFixture({ duration: 4, audioCodec: 'opus' });
    const disposeTrack = vi.fn();

    await expect(
      exportReviewedMaterial(
        {
          snapshot,
          index,
          signal: new AbortController().signal,
          material: { kind: 'audio', scope: 'full' },
        },
        {
          loadVideoReviewSource: vi.fn(
            async () => original
          ) as unknown as ReviewMaterialExportDeps['loadVideoReviewSource'],
          openAudioTrack: vi.fn(async () => ({
            track: {} as never,
            dispose: disposeTrack,
          })),
          renderReviewAudio: vi.fn(async function* () {
            yield createFakeAudioSample(1, 1024, 0.1);
          }) as unknown as ReviewMaterialExportDeps['renderReviewAudio'],
          encodePcmWav: vi.fn(() => {
            throw new Error('wav boom');
          }),
        }
      )
    ).rejects.toBeInstanceOf(ReviewMaterialExportError);
    expect(disposeTrack).toHaveBeenCalledOnce();
  });

  it('caps ultrawide animation scenes exceeding 1280x720 to even aspect-preserving bounds', () => {
    const advanced = createQuickEditAdvancedState();
    const ultrawide = resolveMaterialAnimationDimensions(
      { width: 3200, height: 900 },
      advanced,
      VideoResolutionPreset.P720
    );
    expect(ultrawide.backing.width).toBe(1280);
    expect(ultrawide.backing.height).toBeLessThanOrEqual(720);
    expect(ultrawide.backing.width % 2).toBe(0);
    expect(ultrawide.backing.height % 2).toBe(0);
  });

  it('validates frame time, clamps at end, rejects stale revision, and uses default PNG encoding', async () => {
    const { snapshot, index, original } = createFixture({ duration: 6 });

    await expect(
      exportReviewedMaterial(
        {
          snapshot,
          index,
          signal: new AbortController().signal,
          material: { kind: 'frame', time: -1 },
        },
        {
          loadVideoReviewSource: vi.fn(
            async () => original
          ) as unknown as ReviewMaterialExportDeps['loadVideoReviewSource'],
        }
      )
    ).rejects.toMatchObject({ name: 'ReviewMaterialExportError', code: 'invalid-time' });

    const cutAll = createFixture({
      duration: 6,
      edits: [{ id: 'c1', kind: 'cut', start: 0, end: 6, requestedStart: 0, requestedEnd: 6 }],
    });
    await expect(
      exportReviewedMaterial(
        {
          snapshot: cutAll.snapshot,
          index: cutAll.index,
          signal: new AbortController().signal,
          material: { kind: 'frame', time: 1 },
        },
        {
          loadVideoReviewSource: vi.fn(
            async () => cutAll.original
          ) as unknown as ReviewMaterialExportDeps['loadVideoReviewSource'],
        }
      )
    ).rejects.toMatchObject({ reason: 'entire-video-cut' });

    const staleOriginal = {
      ...original,
      snapshot: {
        ...original.snapshot,
        workspace: { ...original.snapshot.workspace, revision: 99 },
      },
    };
    await expect(
      exportReviewedMaterial(
        {
          snapshot,
          index,
          signal: new AbortController().signal,
          material: { kind: 'frame', time: 1 },
        },
        {
          loadVideoReviewSource: vi.fn(
            async () => staleOriginal
          ) as unknown as ReviewMaterialExportDeps['loadVideoReviewSource'],
        }
      )
    ).rejects.toThrow('Review source or committed revision changed.');

    // Default canvasToPngBlob success + clamping time beyond duration
    const fake = createFakeCanvas(1920, 1080);
    fake.canvas.toBlob = vi.fn((callback) => {
      callback(new Blob(['encoded-png'], { type: 'image/png' }));
    });
    const release = vi.fn();
    const dispose = vi.fn();
    const renderAtTime = vi.fn(async (_time: number) => ({
      canvas: fake.canvas,
      context: fake.context,
      outputKind: 'canvas2d' as const,
      release,
    }));
    const clampedResult = await exportReviewedMaterial(
      {
        snapshot,
        index,
        signal: new AbortController().signal,
        material: { kind: 'frame', time: 99 },
      },
      {
        loadVideoReviewSource: vi.fn(
          async () => original
        ) as unknown as ReviewMaterialExportDeps['loadVideoReviewSource'],
        createPresentationMain: vi.fn(async (args: { plannedMainTimes?: () => number[] }) => {
          expect(args.plannedMainTimes?.()).toHaveLength(1);
          return {
            render: vi.fn(),
            renderAtTime,
            renderAdvisoryAtTime: vi.fn(),
            audioTrack: null,
            dispose,
          };
        }) as unknown as ReviewMaterialExportDeps['createPresentationMain'],
        createOutputFilename: vi.fn(async ({ suffix, extension }) => `demo-${suffix}.${extension}`),
      }
    );
    expect(renderAtTime.mock.calls[0]?.[0]).toBeLessThan(6);
    expect(renderAtTime.mock.calls[0]?.[0]).toBeGreaterThan(5.99);
    expect(clampedResult.file.name).toBe('demo-frame-6-000.png');
    expect(release).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledOnce();

    // Default canvasToPngBlob null blob -> ReviewMaterialExportError('encoding-failed')
    const failRelease = vi.fn();
    const failDispose = vi.fn();
    fake.canvas.toBlob = vi.fn((callback) => {
      callback(null);
    });
    await expect(
      exportReviewedMaterial(
        {
          snapshot,
          index,
          signal: new AbortController().signal,
          material: { kind: 'frame', time: 2 },
        },
        {
          loadVideoReviewSource: vi.fn(
            async () => original
          ) as unknown as ReviewMaterialExportDeps['loadVideoReviewSource'],
          createPresentationMain: vi.fn(async () => ({
            render: vi.fn(),
            renderAtTime: vi.fn(async () => ({
              canvas: fake.canvas,
              context: fake.context,
              outputKind: 'canvas2d' as const,
              release: failRelease,
            })),
            renderAdvisoryAtTime: vi.fn(),
            audioTrack: null,
            dispose: failDispose,
          })) as unknown as ReviewMaterialExportDeps['createPresentationMain'],
        }
      )
    ).rejects.toMatchObject({ name: 'ReviewMaterialExportError', code: 'encoding-failed' });
    expect(failRelease).toHaveBeenCalledOnce();
    expect(failDispose).toHaveBeenCalledOnce();
  });

  it('exports a composed PNG frame through createPresentationRenderer when bookends are enabled', async () => {
    const { snapshot, index, original } = createFixture({ duration: 4 });
    const presentation = createNeutralPresentationSettings();
    presentation.intro = {
      mode: 'image',
      image: {
        assetId: 'project-asset:intro',
        width: 1280,
        height: 720,
        duration: 2,
        fit: 'contain',
        fillColor: '#000000ff',
        crop: { panX: 0, panY: 0 },
      },
    };
    snapshot.workspace.advanced.presentation = presentation;

    const fake = createFakeCanvas(1920, 1080);
    const release = vi.fn();
    const dispose = vi.fn();
    const render = vi.fn(async () => ({
      canvas: fake.canvas,
      context: fake.context,
      outputKind: 'canvas2d' as const,
      release,
    }));
    const createPresentationRenderer = vi.fn(
      async (args: { main: { plannedCandidates?: () => unknown[] } }) => {
        expect(args.main.plannedCandidates?.()).toHaveLength(1);
        return { render, dispose };
      }
    );

    presentation.introTransition = { type: 'dissolve', before: 0.2, after: 0.2 };
    snapshot.workspace.advanced.annotationEffects = {
      enabled: true,
      instances: [],
      shapeClips: [{ ...createReviewPrivacy(0, 1.5, 0, 'cover'), enabled: false }],
    };
    for (const time of [1.9, 2, 3])
      await expect(
        exportReviewedMaterial(
          {
            snapshot,
            index,
            signal: new AbortController().signal,
            material: { kind: 'frame', time },
          },
          {
            loadVideoReviewSource: vi.fn(
              async () => original
            ) as unknown as ReviewMaterialExportDeps['loadVideoReviewSource'],
            createPresentationRenderer:
              createPresentationRenderer as unknown as ReviewMaterialExportDeps['createPresentationRenderer'],
          }
        )
      ).rejects.toMatchObject({
        name: 'QuickEditExportUnavailable',
        reasons: ['privacy-disabled'],
      });
    expect(createPresentationRenderer).not.toHaveBeenCalled();
    const introFrame = await exportReviewedMaterial(
      {
        snapshot,
        index,
        signal: new AbortController().signal,
        material: { kind: 'frame', time: 1 },
      },
      {
        loadVideoReviewSource: vi.fn(
          async () => original
        ) as unknown as ReviewMaterialExportDeps['loadVideoReviewSource'],
        createPresentationRenderer:
          createPresentationRenderer as unknown as ReviewMaterialExportDeps['createPresentationRenderer'],
        canvasToPngBlob: vi.fn(async () => new Blob(['intro-png'], { type: 'image/png' })),
        createOutputFilename: vi.fn(async ({ suffix, extension }) => `demo-${suffix}.${extension}`),
      }
    );
    expect(introFrame.file.name).toBe('demo-frame-1-000.png');
    expect(render).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledOnce();

    // Requesting beyond total presentation duration selects the last candidate
    const endFrame = await exportReviewedMaterial(
      {
        snapshot,
        index,
        signal: new AbortController().signal,
        material: { kind: 'frame', time: 100 },
      },
      {
        loadVideoReviewSource: vi.fn(
          async () => original
        ) as unknown as ReviewMaterialExportDeps['loadVideoReviewSource'],
        createPresentationRenderer:
          createPresentationRenderer as unknown as ReviewMaterialExportDeps['createPresentationRenderer'],
        canvasToPngBlob: vi.fn(async () => new Blob(['end-png'], { type: 'image/png' })),
        createOutputFilename: vi.fn(async ({ suffix, extension }) => `demo-${suffix}.${extension}`),
      }
    );
    expect(endFrame.file.name).toBe('demo-frame-6-000.png');
  });

  it('applies WAV fragment semantics with cuts, muted speed, excluded bookends, and empty-output guard', async () => {
    const edits: ReviewEdit[] = [
      { id: 'c1', kind: 'cut', start: 0, end: 1, requestedStart: 0, requestedEnd: 1 },
      {
        id: 's1',
        kind: 'speed',
        start: 3,
        end: 5,
        requestedStart: 3,
        requestedEnd: 5,
        rate: 2,
        audio: 'mute',
      },
    ];
    const { snapshot, index, original } = createFixture({
      duration: 10,
      audioCodec: 'opus',
      edits,
    });
    const presentation = createNeutralPresentationSettings();
    presentation.intro = {
      mode: 'video',
      video: {
        assetId: 'project-asset:intro-video',
        source: { duration: 2, width: 1280, height: 720, size: 1024, mimeType: 'video/webm' },
        trim: { start: 0, end: 2 },
        audio: { muted: false, gain: 0.8 },
        fit: 'contain',
        fillColor: '#000000ff',
        crop: { panX: 0, panY: 0 },
      },
    };
    snapshot.workspace.advanced.presentation = presentation;
    const { workspace } = snapshot;
    const document = replayReviewHistory(
      workspace.history,
      workspace.cursor,
      workspace.source,
      reviewDocumentBaseline(workspace)
    );
    workspace.advanced.audio.peakReduction = {
      signal: reviewPeakSignal(document, workspace.advanced.ui),
      count: 1,
      dips: [{ start: 47_800, end: 48_200, db: 6 }],
    };

    const disposeTrack = vi.fn();
    const renderPresentationAudio = vi.fn();
    const observedSegments: { sourceStart: number; sourceEnd: number; muted: boolean }[] = [];
    const renderReviewAudio: ReviewMaterialExportDeps['renderReviewAudio'] = async function* (
      _track,
      segment,
      muted,
      _signal,
      clips
    ) {
      expect(clips?.peakDips).toEqual([{ start: -200, end: 200, db: 6 }]);
      observedSegments.push({
        sourceStart: segment.sourceStart,
        sourceEnd: segment.sourceEnd,
        muted,
      });
      yield createFakeAudioSample(2, 2400, muted ? 0 : 0.3);
    };

    const result = await exportReviewedMaterial(
      {
        snapshot,
        index,
        signal: new AbortController().signal,
        material: {
          kind: 'audio',
          scope: 'selection',
          selection: { kind: 'range', start: 2, end: 6 },
        },
      },
      {
        loadVideoReviewSource: vi.fn(
          async () => original
        ) as unknown as ReviewMaterialExportDeps['loadVideoReviewSource'],
        openAudioTrack: vi.fn(async () => ({
          track: {} as unknown as InputAudioTrack,
          dispose: disposeTrack,
        })),
        renderReviewAudio,
        renderPresentationAudio:
          renderPresentationAudio as unknown as ReviewMaterialExportDeps['renderPresentationAudio'],
        createOutputFilename: vi.fn(async ({ suffix, extension }) => `demo-${suffix}.${extension}`),
      }
    );

    expect(renderPresentationAudio).not.toHaveBeenCalled();
    expect(observedSegments).toEqual([
      { sourceStart: 2, sourceEnd: 3, muted: false },
      { sourceStart: 3, sourceEnd: 5, muted: true },
      { sourceStart: 5, sourceEnd: 6, muted: false },
    ]);
    expect(result.file.name).toBe('demo-audio-1-000-4-000.wav');
    expect(result.receipt.resultDuration).toBe(3);
    expect(result.receipt.audioRanges).toEqual([
      { sourceStart: 2, sourceEnd: 3, resultStart: 0, resultEnd: 1 },
      { sourceStart: 3, sourceEnd: 5, resultStart: 1, resultEnd: 2 },
      { sourceStart: 5, sourceEnd: 6, resultStart: 2, resultEnd: 3 },
    ]);
    expect(disposeTrack).toHaveBeenCalledOnce();

    // Missing selection or zero yielded audio frames fails with empty-range
    await expect(
      exportReviewedMaterial(
        {
          snapshot,
          index,
          signal: new AbortController().signal,
          material: { kind: 'audio', scope: 'selection' },
        },
        {
          loadVideoReviewSource: vi.fn(
            async () => original
          ) as unknown as ReviewMaterialExportDeps['loadVideoReviewSource'],
        }
      )
    ).rejects.toMatchObject({ name: 'ReviewMaterialExportError', code: 'empty-range' });

    const emptyDispose = vi.fn();
    await expect(
      exportReviewedMaterial(
        {
          snapshot,
          index,
          signal: new AbortController().signal,
          material: {
            kind: 'audio',
            scope: 'selection',
            selection: { kind: 'range', start: 2, end: 6 },
          },
        },
        {
          loadVideoReviewSource: vi.fn(
            async () => original
          ) as unknown as ReviewMaterialExportDeps['loadVideoReviewSource'],
          openAudioTrack: vi.fn(async () => ({
            track: {} as unknown as InputAudioTrack,
            dispose: emptyDispose,
          })),
          renderReviewAudio: vi.fn(async function* () {
            // yields no samples
          }) as unknown as ReviewMaterialExportDeps['renderReviewAudio'],
        }
      )
    ).rejects.toMatchObject({ name: 'ReviewMaterialExportError', code: 'empty-range' });
    expect(emptyDispose).toHaveBeenCalledOnce();
  });

  it('exports full WAV with presentation video bookend and fails cleanly when bookend asset is missing', async () => {
    const { snapshot, index, original } = createFixture({ duration: 4, audioCodec: null });
    const presentation = createNeutralPresentationSettings();
    presentation.intro = {
      mode: 'video',
      video: {
        assetId: 'project-asset:intro-video',
        source: { duration: 2, width: 1280, height: 720, size: 1024, mimeType: 'video/webm' },
        trim: { start: 0, end: 2 },
        audio: { muted: false, gain: 0.8 },
        fit: 'contain',
        fillColor: '#000000ff',
        crop: { panX: 0, panY: 0 },
      },
    };
    snapshot.workspace.advanced.presentation = presentation;

    expect(
      hasReviewProjectAudioSources({
        index,
        document: {
          edits: [],
          annotations: [],
          canvasComments: [],
          advancedContent: snapshot.workspace.advanced,
        },
        advanced: snapshot.workspace.advanced,
        includeBookends: true,
        actionAudioPresent: false,
      })
    ).toBe(true);
    expect(
      hasReviewProjectAudioSources({
        index,
        document: {
          edits: [],
          annotations: [],
          canvasComments: [],
          advancedContent: snapshot.workspace.advanced,
        },
        advanced: snapshot.workspace.advanced,
        includeBookends: false,
        actionAudioPresent: false,
      })
    ).toBe(false);

    const disposeMain = vi.fn();
    const disposeIntro = vi.fn();
    const openAudioTrack = vi
      .fn()
      .mockResolvedValueOnce({
        track: {} as unknown as InputAudioTrack,
        dispose: disposeMain,
      })
      .mockResolvedValueOnce({
        track: {} as unknown as InputAudioTrack,
        dispose: disposeIntro,
      });
    const onProgress = vi.fn();
    const renderPresentationAudio = vi.fn(async function* (audioArgs: {
      bookends: { intro?: { muted: boolean; gain: number } };
      main: {
        segments: readonly unknown[];
        isOriginalMuted: (segment: unknown) => boolean;
      };
    }) {
      expect(audioArgs.bookends.intro).toMatchObject({ muted: false, gain: 0.8 });
      expect(audioArgs.main.isOriginalMuted(audioArgs.main.segments[0]!)).toBe(false);
      yield createFakeAudioSample(2, 4800, 0.4);
    });

    const result = await exportReviewedMaterial(
      {
        snapshot,
        index,
        signal: new AbortController().signal,
        material: { kind: 'audio', scope: 'full' },
        onProgress,
      },
      {
        loadVideoReviewSource: vi.fn(
          async () => original
        ) as unknown as ReviewMaterialExportDeps['loadVideoReviewSource'],
        readProjectAsset: vi.fn(async () => new Blob(['intro-bytes'], { type: 'video/webm' })),
        openAudioTrack,
        renderPresentationAudio:
          renderPresentationAudio as unknown as ReviewMaterialExportDeps['renderPresentationAudio'],
        createOutputFilename: vi.fn(async ({ suffix, extension }) => `demo-${suffix}.${extension}`),
      }
    );
    expect(result.file.name).toBe('demo-audio.wav');
    expect(result.receipt.resultDuration).toBe(6);
    expect(disposeMain).toHaveBeenCalledOnce();
    expect(disposeIntro).toHaveBeenCalledOnce();
    expect(onProgress).toHaveBeenLastCalledWith(1);

    // Missing bookend video asset fails with QuickEditExportUnavailable and disposes main track
    const missingMainDispose = vi.fn();
    await expect(
      exportReviewedMaterial(
        {
          snapshot,
          index,
          signal: new AbortController().signal,
          material: { kind: 'audio', scope: 'full' },
        },
        {
          loadVideoReviewSource: vi.fn(
            async () => original
          ) as unknown as ReviewMaterialExportDeps['loadVideoReviewSource'],
          readProjectAsset: vi.fn(async () => null),
          openAudioTrack: vi.fn(async () => ({
            track: {} as unknown as InputAudioTrack,
            dispose: missingMainDispose,
          })),
        }
      )
    ).rejects.toBeInstanceOf(QuickEditExportUnavailable);
    expect(missingMainDispose).toHaveBeenCalledOnce();
  });

  it('handles animation scratch-canvas readback, empty ranges, and encoder failure cleanup', async () => {
    const { snapshot, index, original } = createFixture({ duration: 6 });

    await expect(
      exportReviewedMaterial(
        {
          snapshot,
          index,
          signal: new AbortController().signal,
          material: {
            kind: 'animation',
            format: 'gif',
            fps: 10,
            resolution: VideoResolutionPreset.P360,
          },
        },
        {
          loadVideoReviewSource: vi.fn(
            async () => original
          ) as unknown as ReviewMaterialExportDeps['loadVideoReviewSource'],
        }
      )
    ).rejects.toMatchObject({ name: 'ReviewMaterialExportError', code: 'empty-range' });

    const cutFixture = createFixture({
      duration: 6,
      edits: [{ id: 'c1', kind: 'cut', start: 1, end: 3, requestedStart: 1, requestedEnd: 3 }],
    });
    await expect(
      exportReviewedMaterial(
        {
          snapshot: cutFixture.snapshot,
          index: cutFixture.index,
          signal: new AbortController().signal,
          material: {
            kind: 'animation',
            format: 'gif',
            fps: 10,
            resolution: VideoResolutionPreset.P360,
            selection: { kind: 'range', start: 1, end: 3 },
          },
        },
        {
          loadVideoReviewSource: vi.fn(
            async () => cutFixture.original
          ) as unknown as ReviewMaterialExportDeps['loadVideoReviewSource'],
        }
      )
    ).rejects.toMatchObject({ name: 'ReviewMaterialExportError', code: 'empty-range' });

    // Frame without 2D context uses scratch canvas readback and resets scratch size in finally
    const fake = createFakeCanvas(640, 360);
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(fake.context);
    const release = vi.fn();
    const dispose = vi.fn();
    try {
      const readbackResult = await exportReviewedMaterial(
        {
          snapshot,
          index,
          signal: new AbortController().signal,
          material: {
            kind: 'animation',
            format: 'gif',
            fps: 10,
            resolution: VideoResolutionPreset.P360,
            resultRange: { start: 0, end: 0.2 },
          },
        },
        {
          loadVideoReviewSource: vi.fn(
            async () => original
          ) as unknown as ReviewMaterialExportDeps['loadVideoReviewSource'],
          createPresentationMain: vi.fn(async (args: { plannedMainTimes?: () => number[] }) => {
            expect(args.plannedMainTimes?.()).toHaveLength(2);
            return {
              render: vi.fn(),
              renderAtTime: vi.fn(async () => ({
                canvas: fake.canvas,
                context: undefined,
                outputKind: 'canvas2d' as const,
                release,
              })),
              renderAdvisoryAtTime: vi.fn(),
              audioTrack: null,
              dispose,
            };
          }) as unknown as ReviewMaterialExportDeps['createPresentationMain'],
          createOutputFilename: vi.fn(
            async ({ suffix, extension }) => `demo-${suffix}.${extension}`
          ),
        }
      );
      expect(readbackResult.file.type).toBe('image/gif');
      expect(fake.context.drawImage).toHaveBeenCalledTimes(2);
      expect(release).toHaveBeenCalledTimes(2);
      expect(dispose).toHaveBeenCalledOnce();

      // Unavailable 2D context on scratch canvas throws canvas-unavailable
      getContextSpy.mockReturnValue(null);
      const unavailRelease = vi.fn();
      const unavailDispose = vi.fn();
      await expect(
        exportReviewedMaterial(
          {
            snapshot,
            index,
            signal: new AbortController().signal,
            material: {
              kind: 'animation',
              format: 'gif',
              fps: 10,
              resolution: VideoResolutionPreset.P360,
              resultRange: { start: 0, end: 0.2 },
            },
          },
          {
            loadVideoReviewSource: vi.fn(
              async () => original
            ) as unknown as ReviewMaterialExportDeps['loadVideoReviewSource'],
            createPresentationMain: vi.fn(async () => ({
              render: vi.fn(),
              renderAtTime: vi.fn(async () => ({
                canvas: fake.canvas,
                context: undefined,
                outputKind: 'canvas2d' as const,
                release: unavailRelease,
              })),
              renderAdvisoryAtTime: vi.fn(),
              audioTrack: null,
              dispose: unavailDispose,
            })) as unknown as ReviewMaterialExportDeps['createPresentationMain'],
          }
        )
      ).rejects.toMatchObject({ name: 'ReviewMaterialExportError', code: 'canvas-unavailable' });
      expect(unavailRelease).toHaveBeenCalledOnce();
      expect(unavailDispose).toHaveBeenCalledOnce();
    } finally {
      getContextSpy.mockRestore();
    }

    // Encoder init, add, and finish failures surface encoding-failed and dispose resources
    for (const stage of ['init', 'add', 'finish'] as const) {
      const errRelease = vi.fn();
      const errDispose = vi.fn();
      await expect(
        exportReviewedMaterial(
          {
            snapshot,
            index,
            signal: new AbortController().signal,
            material: {
              kind: 'animation',
              format: 'webp',
              fps: 10,
              resolution: VideoResolutionPreset.P360,
              resultRange: { start: 0, end: 0.1 },
            },
          },
          {
            loadVideoReviewSource: vi.fn(
              async () => original
            ) as unknown as ReviewMaterialExportDeps['loadVideoReviewSource'],
            createPresentationMain: vi.fn(async () => ({
              render: vi.fn(),
              renderAtTime: vi.fn(async () => ({
                canvas: fake.canvas,
                context: fake.context,
                outputKind: 'canvas2d' as const,
                release: errRelease,
              })),
              renderAdvisoryAtTime: vi.fn(),
              audioTrack: null,
              dispose: errDispose,
            })) as unknown as ReviewMaterialExportDeps['createPresentationMain'],
            createAnimationEncoder: vi.fn(() => {
              if (stage === 'init') throw new Error('init boom');
              return {
                add: async () => {
                  if (stage === 'add') throw new Error('add boom');
                },
                finish: () => {
                  if (stage === 'finish') throw new Error('finish boom');
                  return new Blob();
                },
              };
            }),
          }
        )
      ).rejects.toMatchObject({ name: 'ReviewMaterialExportError', code: 'encoding-failed' });
      expect(errDispose).toHaveBeenCalledOnce();
      if (stage !== 'init') expect(errRelease).toHaveBeenCalledOnce();
    }
  });
});
