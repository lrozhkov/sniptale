import { SpeedRamp } from '../../features/video/review/speed-ramp';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseAnimationTemplateSource } from '@sniptale/runtime-contracts/animation-template';
import { createQuickEditSpotlight } from '../../features/video/project/scene/focus-appearance';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { drawReviewSceneFrame } from './scene-frame';
import { state, contextFixture, argsFixture } from './render-export.test-support';
import { computeQuickEditSceneLayout } from '../../features/video/review/advanced/scene';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';

import { drawSceneSpotlights } from '../../features/video/composition/draw/spotlight';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReviewEdit } from '../../features/video/review/types';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { createCanvasComment } from '../../features/video/review/comments';
import {
  drainSegmentAudio,
  renderSharedCompositionWindow,
  writeReviewFrames,
} from './render-export';
import * as mediaOutput from './media-output';
import type { VideoSample } from 'mediabunny';
import { renderRenderWindowFrames } from './render-export-composition.test-support';
import { createNewWorkspacePresentationSettings } from '../../features/video/review/advanced/presentation';
import { buildReviewTimeMap } from '../../features/video/review/timeline';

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
const presentationExport = vi.hoisted(() => vi.fn());
const annotationMain = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock('./presentation-main', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./presentation-main')>();
  return {
    createReviewPresentationMain: (
      ...args: Parameters<typeof actual.createReviewPresentationMain>
    ) =>
      annotationMain.open.getMockImplementation()
        ? annotationMain.open(...args)
        : actual.createReviewPresentationMain(...args),
  };
});
afterEach(() => annotationMain.open.mockReset());
vi.mock('./render-presentation-export', () => ({
  writeReviewPresentationFrames: presentationExport,
}));

function segmentStub(sourceStart: number, sourceEnd: number) {
  return {
    sourceStart,
    sourceEnd,
    resultStart: sourceStart,
    resultEnd: sourceEnd,
    kind: 'keep' as const,
    rate: 1,
  };
}

function cutEdit(start: number, end: number) {
  return {
    id: `cut-${start}`,
    kind: 'cut' as const,
    start,
    end,
    requestedStart: start,
    requestedEnd: end,
  };
}

function annotationExportArgs() {
  const args = argsFixture();
  args.advanced.annotationEffects = {
    enabled: true,
    instances: [
      {
        id: 'frame',
        snapshotId: FRAME_SNAPSHOT.id,
        enabled: true,
        start: 0,
        end: 2,
        attachment: 'viewport',
        transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
        controls: {},
        order: 0,
      },
    ],
  };
  return args;
}

it('uses the shared compositor for a frame export without annotations', async () => {
  const args = argsFixture({ frameRate: 2 });
  const release = vi.fn();
  const main = {
    renderAtTime: vi.fn(
      async (
        _time: number,
        _signal?: AbortSignal,
        _options?: { output?: 'canvas2d' | 'gpu-surface' }
      ) => ({
        canvas: { width: 320, height: 180 } as HTMLCanvasElement,
        context: contextFixture(),
        release,
      })
    ),
    dispose: vi.fn(),
  };
  annotationMain.open.mockReset().mockResolvedValue(main);
  // Load after render-export.test-support installs the shared media doubles.
  const checkpoints = await import('./export-checkpoints');
  const ranges = vi.spyOn(checkpoints, 'reviewRetainedTimeRanges');
  const chunks = vi.spyOn(checkpoints, 'reviewCheckpointFrameCount');
  try {
    await writeReviewFrames(args);
    expect(ranges).not.toHaveBeenCalled();
    expect(chunks).not.toHaveBeenCalled();
    expect(annotationMain.open).toHaveBeenCalledOnce();
    expect(main.renderAtTime.mock.calls).toEqual([
      [0, expect.any(AbortSignal), { output: 'gpu-surface' }],
      [0.5, expect.any(AbortSignal), { output: 'gpu-surface' }],
      [1, expect.any(AbortSignal), { output: 'gpu-surface' }],
      [1.5, expect.any(AbortSignal), { output: 'gpu-surface' }],
    ]);
    const renderSignals = main.renderAtTime.mock.calls.map(([, signal]) => signal);
    expect(renderSignals[0]).toBeInstanceOf(AbortSignal);
    expect(renderSignals[0]).not.toBe(args.signal);
    expect(renderSignals.every((signal) => signal === renderSignals[0] && !signal?.aborted)).toBe(
      true
    );
    expect(state.encoded.map((sample) => sample.timestamp)).toEqual([0, 0.5, 1, 1.5]);
    expect(release).toHaveBeenCalledTimes(4);
    expect(main.dispose).toHaveBeenCalledOnce();
  } finally {
    chunks.mockRestore();
    ranges.mockRestore();
    annotationMain.open.mockReset();
  }
});

it('composes annotations without extra decoding and preserves fractional cadence', async () => {
  const args = annotationExportArgs();
  args.edits = [cutEdit(0.2, 0.5)];
  const frames: { release: ReturnType<typeof vi.fn> }[] = [];
  const main = {
    renderAtTime: vi.fn(async (_time: number) => {
      const canvas = { width: 320, height: 180 } as HTMLCanvasElement;
      const frame = { canvas, context: contextFixture(), release: vi.fn() };
      frames.push(frame);
      return frame;
    }),
    dispose: vi.fn(),
  };
  annotationMain.open.mockReset().mockResolvedValue(main);
  const effectSnapshots = [{ ...FRAME_SNAPSHOT }];
  const fullMap = buildReviewTimeMap(10, []);
  const receipt = await writeReviewFrames({
    ...args,
    fragmentOffset: 5,
    effectSnapshots,
    captionTimeMap: fullMap,
  });
  expect(main.renderAtTime.mock.calls.map(([time]) => time)).toEqual([0, 0.2, 0.7, 1.2]);
  expect(state.encoded.map((sample) => [sample.timestamp, sample.duration])).toEqual([
    [0, 0.2],
    [0.2, 0.5],
    [0.7, 0.5],
    [1.2, 0.5],
  ]);
  expect(annotationMain.open).toHaveBeenCalledWith(
    expect.objectContaining({
      effectSnapshots,
      captionTimeMap: fullMap,
      fragmentOffset: 5,
      fps: 2,
      effective: expect.objectContaining({ annotationEffects: args.advanced.annotationEffects }),
      dimensions: { canonical: { width: 320, height: 180 }, backing: { width: 320, height: 180 } },
    })
  );
  expect(state.drawn).toHaveLength(0);
  expect(args.readProjectAsset).not.toHaveBeenCalled();
  expect(frames.every((frame) => frame.release.mock.calls.length === 1)).toBe(true);
  expect(main.dispose).toHaveBeenCalledOnce();
  expect(receipt).toMatchObject({ videoPackets: 4, audioReencoded: false });
});

it('keeps original audio copy admission for annotation-only probes without requiring an audio encoder', async () => {
  const args = annotationExportArgs();
  state.audioTrack = {
    codec: 'opus',
    getDecoderConfig: async () => ({ codec: 'opus', sampleRate: 48000, numberOfChannels: 2 }),
    getSampleRate: async () => 48000,
  };
  const main = {
    renderAtTime: vi.fn(async () => ({
      canvas: { width: 320, height: 180 } as HTMLCanvasElement,
      context: contextFixture(),
      release: vi.fn(),
    })),
    dispose: vi.fn(),
  };
  annotationMain.open.mockReset().mockResolvedValue(main);
  const probe = vi.fn(async () => undefined);
  const receipt = await writeReviewFrames({
    ...args,
    index: { ...args.index, audioCodec: 'opus' },
    frameProbe: { add: probe },
  });
  expect(receipt).toMatchObject({ audioReencoded: false, outputAudioCodec: 'opus' });
  expect(probe).toHaveBeenCalled();
  expect(args.writer.writeAt).not.toHaveBeenCalled();
  expect(main.dispose).toHaveBeenCalledOnce();
});

it.each(['compose', 'encode', 'abort'] as const)(
  'releases shared annotation frame ownership after %s failure',
  async (failure) => {
    const args = annotationExportArgs();
    const controller = new AbortController();
    const release = vi.fn();
    const main = {
      renderAtTime: vi.fn(async () => {
        if (failure === 'compose') throw new Error('effect source unavailable');
        if (failure === 'abort') controller.abort();
        return {
          canvas: { width: 320, height: 180 } as HTMLCanvasElement,
          context: contextFixture(),
          release,
        };
      }),
      dispose: vi.fn(),
    };
    annotationMain.open.mockReset().mockResolvedValue(main);
    const encode = vi.fn(async () => {
      throw new Error('encode failed');
    });
    await expect(
      writeReviewFrames({ ...args, signal: controller.signal, frameProbe: { add: encode } })
    ).rejects.toThrow();
    expect(release).toHaveBeenCalledTimes(failure === 'compose' ? 0 : 1);
    expect(main.dispose).toHaveBeenCalledOnce();
    expect(state.drawn).toHaveLength(0);
    if (failure !== 'encode') expect(encode).not.toHaveBeenCalled();
  }
);

describe('drawReviewSceneFrame', () => {
  const layout = {
    contentRect: { x: 8, y: 8, width: 160, height: 88 },
    videoRect: { x: 8, y: 8, width: 160, height: 88 },
    videoTransform: { x: 4, y: 2, width: 168, height: 104 },
  };

  it('paints the background, clips the content rect, and draws the camera-transformed frame', () => {
    const context = contextFixture();
    const draw = vi.fn();
    drawReviewSceneFrame(context, {
      canvas: { width: 176, height: 104 },
      layout,
      background: {
        enabled: true,
        type: 'solid',
        color: '#123456ff',
        layout: { padding: 8, cornerRadius: 0 },
      },
      image: null,
      sample: { draw } as never,
    });
    expect(context.fillRect).toHaveBeenCalledWith(0, 0, 176, 104);
    expect(context.beginPath).toHaveBeenCalled();
    expect(context.rect).toHaveBeenCalledWith(8, 8, 160, 88);
    expect(context.clip).toHaveBeenCalled();
    expect(draw).toHaveBeenCalledWith(context, 4, 2, 168, 104);
    expect(context.restore).toHaveBeenCalled();
  });

  it('clips with the rounded content rect when a corner radius is set', () => {
    const context = contextFixture();
    const draw = vi.fn();
    drawReviewSceneFrame(context, {
      canvas: { width: 176, height: 104 },
      layout,
      background: {
        enabled: true,
        type: 'solid',
        color: '#000000ff',
        layout: { padding: 8, cornerRadius: 24 },
      },
      image: null,
      sample: { draw } as never,
    });
    expect(context.roundRect).toHaveBeenCalledWith(8, 8, 160, 88, 24);
    expect(context.rect).not.toHaveBeenCalled();
  });

  it('draws a contained image background under the unclipped full-frame video', () => {
    const context = contextFixture();
    const draw = vi.fn();
    const image = { width: 40, height: 40 } as ImageBitmap;
    drawReviewSceneFrame(context, {
      canvas: { width: 160, height: 90 },
      layout: {
        ...layout,
        contentRect: { x: 0, y: 0, width: 160, height: 90 },
        videoTransform: { x: 0, y: 0, width: 160, height: 90 },
      },
      background: {
        enabled: true,
        type: 'image',
        assetId: 'asset:pic',
        imageFit: 'contain',
        layout: { padding: 0, cornerRadius: 0 },
      },
      image,
      sample: { draw } as never,
    });
    expect(context.drawImage).toHaveBeenCalledWith(image, 35, 0, 90, 90);
    expect(context.clip).toHaveBeenCalled();
    expect(draw).toHaveBeenCalledWith(context, 0, 0, 160, 90);
  });
});

describe('renderRenderWindowFrames', () => {
  it('draws and encodes every scheduled frame at its output timestamp', async () => {
    const videoOut = { add: vi.fn(async () => undefined), close: vi.fn() };
    const onProgress = vi.fn();
    const frameSink = {
      samplesAtTimestamps: async function* (times: readonly number[]) {
        for (const _time of times) yield { draw: vi.fn(), close: vi.fn() } as never;
      },
    };
    await renderRenderWindowFrames({
      window: { segment: segmentStub(0, 1), timestamps: [0, 0.5], sourceTimes: [0, 0.5] },
      fps: 2,
      fragmentOffset: 1,
      zoomRegions: [
        {
          id: 'z',
          start: 1,
          end: 2,
          transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
          enter: { type: 'none', duration: 0 },
          exit: { type: 'none', duration: 0 },
        },
      ],
      background: { enabled: false },
      comments: [],
      canvas: { width: 320, height: 180 } as HTMLCanvasElement,
      sourceSize: { width: 320, height: 180 },
      context: contextFixture(),
      image: null,
      frameSink: frameSink as never,
      videoOut,
      resultDuration: 1,
      onProgress,
      signal: new AbortController().signal,
    });
    expect(videoOut.add).toHaveBeenCalledTimes(2);
    expect(onProgress).toHaveBeenLastCalledWith(1);
  });

  it('fails loudly when a source frame is missing', async () => {
    const frameSink = {
      samplesAtTimestamps: async function* () {
        yield null;
      },
    };
    await expect(
      renderRenderWindowFrames({
        window: { segment: segmentStub(0, 1), timestamps: [0], sourceTimes: [0] },
        fps: 2,
        fragmentOffset: 0,
        zoomRegions: [],
        background: { enabled: false },
        comments: [],
        canvas: { width: 320, height: 180 } as HTMLCanvasElement,
        sourceSize: { width: 320, height: 180 },
        context: contextFixture(),
        image: null,
        frameSink: frameSink as never,
        videoOut: { add: vi.fn(), close: vi.fn() },
        resultDuration: 1,
        onProgress: undefined,
        signal: new AbortController().signal,
      })
    ).rejects.toThrow('Source frame is unavailable.');
  });
});

describe('drainSegmentAudio', () => {
  it('fails when processed audio has no audio output track', async () => {
    await expect(
      drainSegmentAudio({
        segment: segmentStub(0, 1),
        track: null,
        sink: null,
        audioOut: null,
        processedAudio: 'opus',
        audioConfig: null,
        muted: false,
        exportAudio: undefined,
        sampleRate: 48_000,
        audioCodec: null,
        clock: { time: 0 },
        receipt: {
          videoPackets: 0,
          audioPackets: 0,
          resultDuration: 1,
          audioRanges: [],
        },
        signal: new AbortController().signal,
      })
    ).rejects.toThrow('Audio output configuration changed.');
  });
});

describe('writeReviewFrames', () => {
  it('blocks the render without a probed video encoder', async () => {
    await expect(
      writeReviewFrames(argsFixture({ processedVideoCodec: null }))
    ).rejects.toMatchObject({ name: 'QuickEditExportUnavailable', reasons: ['video-encoder'] });
  });

  it('blocks invalid edit ranges before staging', async () => {
    const args = argsFixture();
    args.edits = [cutEdit(-0.5, 1.5)] as ReviewEdit[];
    await expect(writeReviewFrames(args)).rejects.toThrow(
      'Export requires valid non-overlapping edit ranges.'
    );
  });

  it('renders every scheduled frame through the scene draw and encodes the output', async () => {
    const args = argsFixture({ frameRate: 2 });
    const receipt = await writeReviewFrames(args);
    expect(args.readProjectAsset).not.toHaveBeenCalled();
    expect(receipt).toMatchObject({
      videoPackets: 4,
      audioPackets: 0,
      resultDuration: 2,
      audioReencoded: false,
      outputAudioCodec: null,
    });
    expect(state.encoded.map((sample) => sample.timestamp)).toEqual([0, 0.5, 1, 1.5]);
    expect(
      state.encoded.every(
        (sample) => (sample.close as ReturnType<typeof vi.fn>).mock.calls.length === 1
      )
    ).toBe(true);
    expect(
      state.drawn.every(
        (sample) => (sample.close as ReturnType<typeof vi.fn>).mock.calls.length === 1
      )
    ).toBe(true);
    expect(
      state.drawn.every(
        (sample) => (sample.draw as ReturnType<typeof vi.fn>).mock.calls.length === 1
      )
    ).toBe(true);
  });

  it('loads a missing image background as a typed unavailable export', async () => {
    const args = argsFixture();
    args.advanced.background = {
      enabled: true,
      type: 'image',
      assetId: 'asset:pic',
      imageFit: 'cover',
      layout: { padding: 0, cornerRadius: 0 },
    };
    await expect(writeReviewFrames(args)).rejects.toMatchObject({
      name: 'QuickEditExportUnavailable',
      reasons: ['asset-missing'],
    });
  });
});

describe('writeReviewFrames background lifecycle', () => {
  it('closes a decoded background image after a successful render', async () => {
    const bitmap = { width: 320, height: 180, close: vi.fn() } as unknown as ImageBitmap;
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => bitmap)
    );
    const args = argsFixture();
    args.advanced.background = {
      enabled: true,
      type: 'image',
      assetId: 'project-asset:pic',
      imageFit: 'cover',
      layout: { padding: 0, cornerRadius: 0 },
    };
    args.readProjectAsset.mockResolvedValue(new Blob(['image']));
    await writeReviewFrames(args);
    expect(bitmap.close).toHaveBeenCalledTimes(1);
  });

  it('closes a decoded background image when rendering throws', async () => {
    const bitmap = { width: 320, height: 180, close: vi.fn() } as unknown as ImageBitmap;
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => bitmap)
    );
    const args = argsFixture();
    args.advanced.background = {
      enabled: true,
      type: 'image',
      assetId: 'project-asset:pic',
      imageFit: 'cover',
      layout: { padding: 0, cornerRadius: 0 },
    };
    args.readProjectAsset.mockResolvedValue(new Blob(['image']));
    await expect(
      writeReviewFrames({
        ...args,
        onProgress: () => {
          throw new Error('progress failed');
        },
      })
    ).rejects.toThrow('progress failed');
    expect(bitmap.close).toHaveBeenCalledTimes(1);
  });

  it('fails source acquisition before allocating optional background resources', async () => {
    const bitmap = { width: 320, height: 180, close: vi.fn() } as unknown as ImageBitmap;
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => bitmap)
    );
    state.audioTrack = {
      codec: 'opus',
      getDecoderConfig: async () => ({
        codec: 'opus',
        sampleRate: 48_000,
        numberOfChannels: 2,
      }),
      getSampleRate: async () => {
        throw new Error('sample rate failed');
      },
    };
    const args = argsFixture({ audioCodec: 'opus' });
    args.advanced.background = {
      enabled: true,
      type: 'image',
      assetId: 'project-asset:pic',
      imageFit: 'cover',
      layout: { padding: 0, cornerRadius: 0 },
    };
    args.readProjectAsset.mockResolvedValue(new Blob(['image']));
    await expect(writeReviewFrames(args)).rejects.toThrow('sample rate failed');
    expect(args.readProjectAsset).not.toHaveBeenCalled();
    expect(createImageBitmap).not.toHaveBeenCalled();
    expect(bitmap.close).not.toHaveBeenCalled();
    expect(state.encoded).toEqual([]);
  });
});

it('burns visible comments inside the clip and viewport comments after restore', async () => {
  const calls: string[] = [];
  const context = {
    ...contextFixture(),
    save: vi.fn(() => calls.push('save')),
    clip: vi.fn(() => calls.push('clip')),
    restore: vi.fn(() => calls.push('restore')),
    arc: vi.fn(() => calls.push('point')),
    fillText: vi.fn(() => calls.push('text')),
    roundRect: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  const frameSink = {
    samplesAtTimestamps: async function* (times: readonly number[]) {
      for (const _time of times) yield { draw: vi.fn(), close: vi.fn() } as never;
    },
  };
  const videoOut = { add: vi.fn(async () => undefined), close: vi.fn() };
  await renderRenderWindowFrames({
    window: { segment: segmentStub(0, 1), timestamps: [0], sourceTimes: [0.5] },
    fps: 2,
    fragmentOffset: 0,
    zoomRegions: [],
    background: { enabled: false },
    comments: [
      { ...createCanvasComment({ id: 'in', at: 0 }), resolvedText: 'burn me' },
      { ...createCanvasComment({ id: 'out', at: 0.9 }), resolvedText: 'too late' },
      {
        ...createCanvasComment({ id: 'flat', at: 0 }),
        renderToVideo: false,
        resolvedText: 'never',
      },
    ] as never,
    canvas: { width: 320, height: 180 } as HTMLCanvasElement,
    sourceSize: { width: 320, height: 180 },
    context,
    image: null,
    frameSink: frameSink as never,
    videoOut,
    resultDuration: 1,
    onProgress: undefined,
    signal: new AbortController().signal,
  });
  expect(calls.filter((call) => call === 'point')).toHaveLength(2);
  expect(calls.filter((call) => call === 'text')).toHaveLength(1);
  expect(calls.indexOf('clip')).toBeLessThan(calls.indexOf('point'));
});

it('uses the selected render frame rate and rejects an unprobed codec', async () => {
  const args = argsFixture();
  state.encoded.length = 0;
  await writeReviewFrames({ ...args, renderSettings: { quality: 'MEDIUM', frameRate: 24 } });
  expect(state.encoded).toHaveLength(48);
  expect(state.encoded[1]!.timestamp).toBeCloseTo(1 / 24);
  expect(state.configurations.at(-1)).toMatchObject({
    codec: 'vp9',
    quality: expect.objectContaining({ _quantizer: 40 }),
    keyFrameInterval: 2,
    onEncoderConfig: expect.any(Function),
  });
  await expect(
    writeReviewFrames({ ...args, renderSettings: { quality: 'HIGH', frameRate: 30, codec: 'avc' } })
  ).rejects.toMatchObject({ name: 'QuickEditExportUnavailable' });
});

it('encodes the selected portrait canvas while fitting the native landscape source', async () => {
  state.encoded.length = 0;
  state.drawn.length = 0;
  const advanced = createQuickEditAdvancedState();
  advanced.canvas = { width: 1080, height: 1920 };
  await writeReviewFrames(argsFixture({ advanced }));
  expect(state.encoded.length).toBeGreaterThan(0);
  expect(state.encoded.every((frame) => frame.width === 1080 && frame.height === 1920)).toBe(true);
  expect(state.drawn[0]!.draw).toHaveBeenCalledWith(
    expect.objectContaining({ imageSmoothingQuality: 'high' }),
    0,
    656.25,
    1080,
    607.5
  );
});

it('shares the rational Current rate with the output profile', async () => {
  const args = argsFixture({ frameRate: 30000 / 1001 + 1e-10 });
  const { resolveReviewOutputProfile } = await import('./render-settings');
  const profile = resolveReviewOutputProfile(args.index, args.advanced);
  state.encoded.length = 0;
  await writeReviewFrames(args);
  expect(state.encoded[1]!.timestamp).toBe(1 / profile.fps);
});

it.each([NaN, Infinity, 0, 121])(
  'rejects an invalid Current rate before decoding: %s',
  async (frameRate) => {
    state.drawn.length = 0;
    await expect(writeReviewFrames(argsFixture({ frameRate }))).rejects.toThrow(
      'Invalid output frame rate.'
    );
    expect(state.drawn).toHaveLength(0);
  }
);

it('renders exact non-keyframe cuts while keeping output timestamps continuous', async () => {
  state.encoded.length = 0;
  const args = argsFixture();
  args.edits = [cutEdit(0, 0.25), cutEdit(1.75, 2)];
  const receipt = await writeReviewFrames(args);
  expect(receipt.resultDuration).toBeCloseTo(1.5);
  expect(state.encoded.map((sample) => sample.timestamp)).toEqual([0, 0.5, 1]);
});

it('filters the shared normalized source at the requested composition size', async () => {
  state.drawn.length = 0;
  const args = argsFixture();
  args.advanced.canvas = { width: 1920, height: 1080 };
  await writeReviewFrames(args);
  expect(state.drawn[0]!.draw).toHaveBeenCalledWith(
    expect.objectContaining({ imageSmoothingEnabled: true, imageSmoothingQuality: 'high' }),
    0,
    0,
    1920,
    1080
  );
});

it('passes constant quality with the calibrated VBR fallback to the actual encoder source', async () => {
  const args = argsFixture({ frameRate: 30 });
  args.advanced.canvas = { width: 1920, height: 1080 };
  await writeReviewFrames({
    ...args,
    renderSettings: { quality: 'HIGH', frameRate: 30, resolution: '720P' },
  });
  expect(state.configurations.at(-1)).toMatchObject({
    codec: 'vp9',
    quality: expect.objectContaining({ _quantizer: 24, _bitrate: 5_000_000 }),
    bitrateMode: 'variable',
    latencyMode: 'quality',
    hardwareAcceleration: 'no-preference',
  });
  expect(state.encoded.at(-1)).toMatchObject({ width: 1280, height: 720 });
});

it('scales spotlight blur with export resolution, preserving the scene effect', async () => {
  vi.mocked(drawSceneSpotlights).mockClear();
  const args = argsFixture({ frameRate: 30 });
  args.advanced.canvas = { width: 1920, height: 1080 };
  args.advanced.zoom.enabled = true;
  args.advanced.ui.tracks.zoom = true;
  const region = createQuickEditZoomRegion({ id: 'spot', at: 0, duration: 2, endMax: 2 });
  region.spotlight = { ...createQuickEditSpotlight(), effect: 'blur', blur: 12 };
  region.enter = { type: 'none', duration: 0 };
  region.exit = { type: 'none', duration: 0 };
  args.advanced.zoom.regions = [region];
  await writeReviewFrames({
    ...args,
    renderSettings: { quality: 'HIGH', frameRate: 30, resolution: '720P' },
  });
  const frames = vi.mocked(drawSceneSpotlights).mock.calls.flatMap((call) => call[3]);
  expect(frames.length).toBeGreaterThan(0);
  for (const frame of frames) expect(frame.blur).toBe(8);
});

it.each(['fixed', 'follow-video'] as const)(
  'exports %s image motion with a matching rounded video boundary',
  (zoomBehavior) => {
    const context = contextFixture();
    const canvas = { width: 800, height: 450 };
    const image = { width: 800, height: 450 } as ImageBitmap;
    const background = {
      enabled: true as const,
      type: 'image' as const,
      assetId: 'image',
      imageFit: 'cover' as const,
      zoomBehavior,
      layout: { padding: 40, cornerRadius: 20 },
    };
    for (const scale of [1, 1.5, 2]) {
      vi.clearAllMocks();
      const layout = computeQuickEditSceneLayout({
        output: canvas,
        canvas,
        source: canvas,
        background,
        camera: { scale, centerX: 0.5, centerY: 0.5 },
      });
      const draw = vi.fn();
      drawReviewSceneFrame(context, { canvas, layout, background, image, sample: { draw } });
      const follows = zoomBehavior === 'follow-video';
      const clip = follows ? layout.videoTransform : layout.videoRect;
      expect(context.roundRect).toHaveBeenCalledWith(
        clip.x,
        clip.y,
        clip.width,
        clip.height,
        20 * (follows ? scale : 1)
      );
      expect(draw).toHaveBeenCalledWith(
        context,
        layout.videoTransform.x,
        layout.videoTransform.y,
        layout.videoTransform.width,
        layout.videoTransform.height
      );
      if (follows && scale > 1) {
        expect(context.translate).toHaveBeenCalledWith((1 - scale) * 400, (1 - scale) * 225);
        expect(context.scale).toHaveBeenCalledWith(scale, scale);
        expect(vi.mocked(context.restore).mock.invocationCallOrder[0]).toBeLessThan(
          draw.mock.invocationCallOrder[0]!
        );
      } else expect(context.scale).not.toHaveBeenCalled();
    }
  }
);

it('renders a transition on the unchanged result clock and releases endpoint samples', async () => {
  state.drawn.length = 0;
  state.encoded.length = 0;
  const args = argsFixture();
  args.edits = [{ ...cutEdit(0.5, 1), transition: { type: 'dissolve', before: 0.5, after: 0.5 } }];
  const receipt = await writeReviewFrames(args);
  expect(receipt.resultDuration).toBe(1.5);
  expect(state.encoded.map((sample) => sample.timestamp)).toEqual([0, 0.5, 1]);
  expect(state.drawn).toHaveLength(7); // The strict preflight reads and releases both endpoints.
  for (const sample of state.drawn) expect(sample.close).toHaveBeenCalledOnce();
  state.drawn.length = 0;
  await expect(
    writeReviewFrames({
      ...args,
      onProgress() {
        throw new Error('stop render');
      },
    })
  ).rejects.toThrow('stop render');
  for (const sample of state.drawn) expect(sample.close).toHaveBeenCalledOnce();
});

it('refuses a late missing retained transition endpoint before encoding any frame', async () => {
  state.drawn.length = 0;
  state.encoded.length = 0;
  const args = argsFixture();
  args.edits = [
    { ...cutEdit(1.5, 1.75), transition: { type: 'dissolve', before: 0.25, after: 0.25 } },
  ];
  await expect(writeReviewFrames(args)).rejects.toMatchObject({
    name: 'QuickEditExportUnavailable',
    reasons: ['transition-frames'],
    transitionConflict: { resultTime: 1.5, sourceStart: 1.5, sourceEnd: 1.75 },
  });
  expect(state.encoded).toHaveLength(0);
  for (const sample of state.drawn) expect(sample.close).toHaveBeenCalledOnce();
});

it('ends the final rendered frame at the exact retained duration instead of adding a full frame', async () => {
  state.encoded.length = 0;
  const args = argsFixture();
  args.index.duration = 2.03;
  await writeReviewFrames(args);
  const last = state.encoded.at(-1)!;
  expect(last.timestamp + last.duration).toBeCloseTo(2.03, 8);
});

it.each([false, true])(
  'uses identical probe and rendered HEVC parameters at explicit 30fps (header=%s)',
  async (header) => {
    const probe = vi.fn(async (config: VideoEncoderConfig) => ({
      config,
      supported:
        config.codec.startsWith('hvc1') &&
        config.framerate === 30 &&
        config.width <= 1920 &&
        config.height <= 1080,
    }));
    vi.stubGlobal('VideoEncoder', { isConfigSupported: probe });
    state.sourceWidth = 1904;
    state.sourceHeight = 1064;
    state.encoded.length = 0;
    const args = argsFixture({ frameRate: 40 });
    if (header)
      args.advanced.windowHeader = {
        ...DEFAULT_WINDOW_HEADER,
        kind: 'browser' as const,
        title: 'Header',
      };
    const { resolveReviewOutputProfile } = await import('./render-settings');
    const index = {
      ...args.index,
      width: 1904,
      height: 1064,
      outputCodecs: { mp4: ['hevc' as const], webm: [] },
    };
    const renderSettings = {
      format: 'mp4' as const,
      codec: 'hevc' as const,
      resolution: '1080P' as const,
      quality: 'HIGH' as const,
      frameRate: 30 as const,
    };
    const profile = resolveReviewOutputProfile(index, args.advanced, renderSettings);
    await writeReviewFrames({ ...args, index, renderSettings });
    expect(profile.width).toBeLessThanOrEqual(1920);
    expect(profile.height).toBeLessThanOrEqual(1080);
    if (!header) expect(profile).toMatchObject({ width: 1904, height: 1064 });
    expect(probe).toHaveBeenCalledWith(
      expect.objectContaining({
        width: profile.width,
        height: profile.height,
        framerate: 30,
        bitrateMode: 'quantizer',
      })
    );
    expect(state.encoded).toHaveLength(60);
    for (const frame of state.encoded) {
      expect(frame.width).toBe(profile.width);
      expect(frame.height).toBe(profile.height);
      expect(frame.duration).toBeCloseTo(1 / 30);
    }
    expect(state.configurations.at(-1)).toMatchObject({
      codec: 'hevc',
      quality: expect.objectContaining({ _quantizer: 20 }),
    });
  }
);

it('publishes a warmed estimate during rendering and clears it before returning', async () => {
  const args = argsFixture();
  const onTimeEstimate = vi.fn();
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => state.encoded.length * 1000);
  state.encoded.length = 0;
  try {
    await writeReviewFrames({
      ...args,
      onTimeEstimate,
      renderSettings: { quality: 'MEDIUM', frameRate: 24 },
    });
    expect(onTimeEstimate.mock.calls.some(([estimate]) => estimate?.remainingMs > 0)).toBe(true);
    expect(onTimeEstimate).toHaveBeenLastCalledWith(null);
  } finally {
    clock.mockRestore();
  }
});

it('does not publish a render time estimate for the size-only frame probe', async () => {
  const onTimeEstimate = vi.fn();
  await writeReviewFrames({
    ...argsFixture(),
    onTimeEstimate,
    frameProbe: { add: async () => undefined },
  });
  expect(onTimeEstimate.mock.calls.every(([estimate]) => estimate === null)).toBe(true);
});

it('clears a render estimate on cancellation without retaining machine state', async () => {
  const controller = new AbortController();
  const onTimeEstimate = vi.fn();
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => state.encoded.length * 1000);
  state.encoded.length = 0;
  try {
    await expect(
      writeReviewFrames({
        ...argsFixture(),
        signal: controller.signal,
        onTimeEstimate,
        renderSettings: { quality: 'MEDIUM', frameRate: 24 },
        onProgress: () => {
          if (state.encoded.length >= 5) controller.abort();
        },
      })
    ).rejects.toThrow();
    expect(onTimeEstimate).toHaveBeenLastCalledWith(null);
  } finally {
    clock.mockRestore();
  }
});

it('routes only effective advanced presentation through the sequence writer', async () => {
  const args = argsFixture();
  args.advanced.presentation = createNewWorkspacePresentationSettings();
  const receipt = { resultDuration: 3, videoPackets: 90, audioPackets: 0, audioRanges: [] };
  presentationExport.mockResolvedValueOnce(receipt);
  expect(await writeReviewFrames({ ...args, includeBookends: false })).toBe(receipt);
  expect(presentationExport).toHaveBeenLastCalledWith(
    expect.objectContaining({ includeBookends: false })
  );
  presentationExport.mockClear();
  args.advanced.ui.mode = 'basic';
  const basic = await writeReviewFrames(args);
  expect(presentationExport).not.toHaveBeenCalled();
  expect(basic.resultDuration).toBe(2);
});

it('applies each dissolve side camera on the global clock during a fragment render', async () => {
  const left = { timestamp: 1.9, draw: vi.fn(), close: vi.fn() };
  const right = { timestamp: 4, draw: vi.fn(), close: vi.fn() };
  const context = contextFixture();
  const canvas = { width: 320, height: 180 } as HTMLCanvasElement;
  const { VideoSample } = await import('mediabunny');
  const moving = new VideoSample(canvas, { timestamp: 4.1 });
  const movingDraw = vi.spyOn(moving, 'draw');
  const movingClose = vi.spyOn(moving, 'close');
  const regions = [
    {
      ...createQuickEditZoomRegion({ id: 'left', at: 10, duration: 2 }),
      transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
      enter: { type: 'none' as const, duration: 0 },
      exit: { type: 'none' as const, duration: 0 },
    },
    {
      ...createQuickEditZoomRegion({ id: 'right', at: 12, duration: 2 }),
      transform: { scale: 3, centerX: 0.5, centerY: 0.5 },
      enter: { type: 'none' as const, duration: 0 },
      exit: { type: 'none' as const, duration: 0 },
    },
  ];
  await renderRenderWindowFrames({
    window: {
      segment: { ...segmentStub(4, 6), resultStart: 2, resultEnd: 4 },
      timestamps: [2.1],
      sourceTimes: [4.1],
    },
    fps: 30,
    fragmentOffset: 10,
    zoomRegions: regions,
    background: { enabled: false },
    comments: [],
    canvas,
    context,
    sourceSize: canvas,
    image: null,
    frameSink: {
      async *samplesAtTimestamps() {
        yield moving;
      },
    },
    transitions: [
      {
        id: 'cut',
        type: 'dissolve',
        seam: 2,
        before: 0.5,
        after: 0.5,
        left: { start: 0, end: 2 },
        right: { start: 4, end: 6 },
      },
    ],
    transitionFrames: { load: async () => ({ left, right }), dispose: vi.fn() },
    videoOut: { add: vi.fn(), close: vi.fn() },
    resultDuration: 4,
    onProgress: undefined,
    signal: new AbortController().signal,
  });
  expect(left.draw.mock.calls[0]!.slice(3)).toEqual([640, 360]);
  expect(movingDraw.mock.calls[0]!.slice(3)).toEqual([960, 540]);
  expect(movingClose).toHaveBeenCalledOnce();
  expect(left.close).not.toHaveBeenCalled();
  expect(right.close).not.toHaveBeenCalled();
});

it('admits a bounded leading source frame without shifting any plain export output tick', async () => {
  state.firstTimestamp = 0.025;
  state.packetRate = 30;
  const args = argsFixture({ frameRate: 60 });
  args.edits = [cutEdit(0.25, 2)];
  const receipt = await writeReviewFrames(args);
  expect(state.packetStats).toHaveBeenCalledExactlyOnceWith(256, { metadataOnly: true });
  expect(state.sampleTimes.slice(0, 3)).toEqual([0.025, 0.025, 0.033]);
  expect(state.encoded.map((sample) => sample.timestamp)).toEqual(
    Array.from({ length: 15 }, (_, index) => index / 60)
  );
  expect(receipt.videoPackets).toBe(15);
  for (const sample of state.drawn) expect(sample.close).toHaveBeenCalledOnce();
});

it.each(['oversized', 'outside-retained-interval'] as const)(
  'rejects a %s leading source gap in plain export',
  async (reason) => {
    state.firstTimestamp = 0.025;
    state.packetRate = reason === 'oversized' ? 60 : 30;
    const args = argsFixture({ frameRate: 30 });
    args.edits = [cutEdit(reason === 'oversized' ? 0.25 : 0.02, 2)];
    await expect(writeReviewFrames(args)).rejects.toThrow('Source frame is unavailable.');
    expect(state.encoded).toEqual([]);
  }
);

it.each([0, NaN, Infinity])(
  'does not admit plain export leading gap from invalid prefix rate %s',
  async (rate) => {
    state.firstTimestamp = 0.025;
    state.packetRate = rate;
    await expect(writeReviewFrames(argsFixture({ frameRate: 30 }))).rejects.toThrow(
      'Source frame is unavailable.'
    );
    expect(state.encoded).toEqual([]);
  }
);

it.each(['error', 'abort'] as const)(
  'preserves plain export leading metadata %s',
  async (failure) => {
    state.firstTimestamp = 0.025;
    const args = argsFixture();
    const controller = new AbortController();
    args.signal = controller.signal;
    state.packetStats.mockImplementation(() => {
      if (failure === 'error') throw new Error('leading-metadata-failed');
      controller.abort();
    });
    const request = writeReviewFrames(args);
    if (failure === 'error') await expect(request).rejects.toThrow('leading-metadata-failed');
    else await expect(request).rejects.toMatchObject({ name: 'AbortError' });
    expect(state.encoded).toEqual([]);
  }
);

it('routes anchored tail textClips into export rendering after Cut and excludes wholly cut textClips', async () => {
  const { createReviewAnnotationTextClip } =
    await import('../../features/video/review/annotation-effects/text-animation');
  const { resolveQuickEditEffectiveState, resolveQuickEditExportPlan } =
    await import('../../features/video/review/advanced/effective');
  const { anchorReviewVisualSource } = await import('../../features/video/review/visual-anchor');
  const cut = cutEdit(2, 4);
  const segments = buildReviewTimeMap(10, [cut]);

  const tailClip = {
    ...createReviewAnnotationTextClip('tail', 'Tail Title', 8, 10, 0),
    visualAnchor: anchorReviewVisualSource({ start: 8, end: 10 }),
  };
  const tailAdvanced = createQuickEditAdvancedState();
  tailAdvanced.ui.mode = 'advanced';
  tailAdvanced.audio.voiceoverSegments = segments;
  tailAdvanced.annotationEffects = { enabled: true, instances: [], textClips: [tailClip] };
  expect(resolveQuickEditEffectiveState(tailAdvanced).annotationEffects?.textClips).toEqual([
    tailClip,
  ]);
  expect(
    resolveQuickEditExportPlan({
      document: { edits: [cut], canvasComments: [] },
      advanced: tailAdvanced,
    })
  ).toMatchObject({
    kind: 'ready',
    video: 'render',
    reasons: expect.arrayContaining(['annotation-effects']),
  });

  const coveredClip = {
    ...createReviewAnnotationTextClip('covered', 'Hidden Title', 2.5, 3.5, 0),
    visualAnchor: anchorReviewVisualSource({ start: 2.5, end: 3.5 }),
  };
  const coveredAdvanced = createQuickEditAdvancedState();
  coveredAdvanced.ui.mode = 'advanced';
  coveredAdvanced.audio.voiceoverSegments = segments;
  coveredAdvanced.annotationEffects = { enabled: true, instances: [], textClips: [coveredClip] };
  expect(resolveQuickEditEffectiveState(coveredAdvanced).annotationEffects).toBeUndefined();
});

it('enables preparedScene and direct gpu-surface output without 2D context for normal CFR export', async () => {
  const args = argsFixture({ frameRate: 2 });
  let activeLeases = 0;
  const release = vi.fn(() => {
    activeLeases--;
  });
  const main = {
    renderAtTime: vi.fn(
      async (
        _time: number,
        _signal?: AbortSignal,
        _options?: { output?: 'canvas2d' | 'gpu-surface' }
      ) => {
        activeLeases++;
        return {
          canvas: { width: 320, height: 180 } as HTMLCanvasElement,
          outputKind: 'gpu-surface' as const,
          isRetiredProvider: () => false,
          retainedProviderBytes: () => 0,
          release,
        };
      }
    ),
    dispose: vi.fn(),
  };
  annotationMain.open.mockReset().mockResolvedValue(main);
  const receipt = await writeReviewFrames(args);
  expect(annotationMain.open).toHaveBeenCalledOnce();
  expect(annotationMain.open).toHaveBeenCalledWith(
    expect.objectContaining({ renderer: 'gpu', preparedScene: true })
  );
  expect(main.renderAtTime.mock.calls.map(([time, , options]) => [time, options])).toEqual([
    [0, { output: 'gpu-surface' }],
    [0.5, { output: 'gpu-surface' }],
    [1, { output: 'gpu-surface' }],
    [1.5, { output: 'gpu-surface' }],
  ]);
  expect(
    state.encoded.map((sample) => [sample.timestamp, sample.duration, sample.width, sample.height])
  ).toEqual([
    [0, 0.5, 320, 180],
    [0.5, 0.5, 320, 180],
    [1, 0.5, 320, 180],
    [1.5, 0.5, 320, 180],
  ]);
  expect(activeLeases).toBe(0);
  expect(release).toHaveBeenCalledTimes(4);
  expect(main.dispose).toHaveBeenCalledOnce();
  expect(receipt.videoPackets).toBe(4);
});

it('continues CFR export when mid-export GPU device loss falls back from gpu-surface to canvas2d', async () => {
  const args = argsFixture({ frameRate: 2 });
  const release = vi.fn();
  let frameIndex = 0;
  const main = {
    renderAtTime: vi.fn(
      async (
        _time: number,
        _signal?: AbortSignal,
        _options?: { output?: 'canvas2d' | 'gpu-surface' }
      ) => {
        const index = frameIndex++;
        if (index === 0) {
          return {
            canvas: { width: 320, height: 180 } as HTMLCanvasElement,
            outputKind: 'gpu-surface' as const,
            isRetiredProvider: () => false,
            retainedProviderBytes: () => 0,
            release,
          };
        }
        return {
          canvas: { width: 320, height: 180 } as HTMLCanvasElement,
          context: contextFixture(),
          outputKind: 'canvas2d' as const,
          release,
        };
      }
    ),
    dispose: vi.fn(),
  };
  annotationMain.open.mockReset().mockResolvedValue(main);
  const receipt = await writeReviewFrames(args);
  expect(annotationMain.open).toHaveBeenCalledWith(
    expect.objectContaining({ renderer: 'gpu', preparedScene: true, cacheExportShadow: true })
  );
  expect(main.renderAtTime.mock.calls.map(([, , options]) => options)).toEqual([
    { output: 'gpu-surface' },
    { output: 'gpu-surface' },
    { output: 'gpu-surface' },
    { output: 'gpu-surface' },
  ]);
  expect(state.encoded.map((sample) => [sample.timestamp, sample.duration])).toEqual([
    [0, 0.5],
    [0.5, 0.5],
    [1, 0.5],
    [1.5, 0.5],
  ]);
  expect(release).toHaveBeenCalledTimes(4);
  expect(main.dispose).toHaveBeenCalledOnce();
  expect(receipt.videoPackets).toBe(4);
});

it('keeps detailEnhancement exports off preparedScene and on the canvas2d context path', async () => {
  const args = argsFixture({ frameRate: 2 });
  const release = vi.fn();
  const main = {
    renderAtTime: vi.fn(
      async (
        _time: number,
        _signal?: AbortSignal,
        _options?: { output?: 'canvas2d' | 'gpu-surface' }
      ) => ({
        canvas: { width: 320, height: 180 } as HTMLCanvasElement,
        context: contextFixture(),
        release,
      })
    ),
    dispose: vi.fn(),
  };
  annotationMain.open.mockReset().mockResolvedValue(main);
  const receipt = await writeReviewFrames({
    ...args,
    renderSettings: { quality: 'HIGH', frameRate: 0, detailEnhancement: 'bicubic-sharpen' },
  });
  expect(annotationMain.open).toHaveBeenCalledOnce();
  const openInput = annotationMain.open.mock.calls[0]![0];
  expect(openInput.exportEnhancer).toBeDefined();
  expect(openInput.preparedScene).not.toBe(true);
  expect(
    main.renderAtTime.mock.calls.every(([, , options]) => options?.output !== 'gpu-surface')
  ).toBe(true);
  expect(release).toHaveBeenCalledTimes(4);
  expect(main.dispose).toHaveBeenCalledOnce();
  expect(receipt.videoPackets).toBe(4);
});

async function flushPipelineMicrotasks(ticks = 8) {
  for (let i = 0; i < ticks; i += 1) await Promise.resolve();
}

type PipelineMainOpenInput = Record<string, unknown> & {
  maximumLeasedFrames?: 1 | 2;
  maximumInFlight?: 1 | 2;
};

describe('bounded two-frame CFR export pipeline', () => {
  it('overlaps next CFR render during current encode with at most two leased outputs', async () => {
    const encode0Entered = Promise.withResolvers<void>();
    const encode0Gate = Promise.withResolvers<void>();
    const render1Gate = Promise.withResolvers<void>();
    const renderCalls: number[] = [];
    const emitted: Array<[number, number]> = [];
    const progress: number[] = [];
    const releases: ReturnType<typeof vi.fn>[] = [];
    let activeLeases = 0;
    let peakLeases = 0;

    const main = {
      renderAtTime: vi.fn(
        async (
          time: number,
          _signal?: AbortSignal,
          _options?: { output?: 'canvas2d' | 'gpu-surface' }
        ) => {
          renderCalls.push(time);
          if (time === 0.5) await render1Gate.promise;
          activeLeases += 1;
          peakLeases = Math.max(peakLeases, activeLeases);
          let released = false;
          const release = vi.fn(() => {
            if (released) return;
            released = true;
            activeLeases -= 1;
          });
          releases.push(release);
          const canvas = { width: 320, height: 180 } as HTMLCanvasElement;
          // Frame 0 uses direct gpu-surface; frames 1..3 exercise canvas2d fallback mid-window.
          if (time === 0) {
            return {
              canvas,
              outputKind: 'gpu-surface' as const,
              isRetiredProvider: () => false,
              retainedProviderBytes: () => 0,
              release,
            };
          }
          return {
            canvas,
            context: contextFixture(),
            outputKind: 'canvas2d' as const,
            release,
          };
        }
      ),
    };

    const videoOut = {
      add: vi.fn(async (sample: VideoSample) => {
        if (sample.timestamp === 0) {
          encode0Entered.resolve();
          await encode0Gate.promise;
        }
        emitted.push([sample.timestamp, sample.duration]);
      }),
    };

    const run = renderSharedCompositionWindow({
      window: {
        segment: segmentStub(0, 2),
        timestamps: [0, 0.5, 1, 1.5],
        sourceTimes: [0, 0.5, 1, 1.5],
      },
      main: main as unknown as Parameters<typeof renderSharedCompositionWindow>[0]['main'],
      videoOut,
      fps: 2,
      allowDirectGpuOutput: true,
      resultDuration: 2,
      onProgress: (fraction) => progress.push(fraction),
      signal: new AbortController().signal,
    });

    let startedNextDuringEncode0 = false;
    let startedThirdBeforeRelease = false;
    let startedThirdAfterFrame1Ready = false;
    let peakWhileEncode0Blocked = 0;
    try {
      await encode0Entered.promise;
      await flushPipelineMicrotasks();
      startedNextDuringEncode0 = renderCalls.includes(0.5);
      startedThirdBeforeRelease = renderCalls.includes(1);
      render1Gate.resolve();
      await flushPipelineMicrotasks();
      peakWhileEncode0Blocked = peakLeases;
      startedThirdAfterFrame1Ready = renderCalls.includes(1);
    } finally {
      render1Gate.resolve();
      encode0Gate.resolve();
    }
    const count = await run;

    expect(startedNextDuringEncode0).toBe(true);
    expect(startedThirdBeforeRelease).toBe(false);
    expect(startedThirdAfterFrame1Ready).toBe(false);
    expect(peakWhileEncode0Blocked).toBe(2);
    expect(peakLeases).toBeLessThanOrEqual(2);
    expect(activeLeases).toBe(0);
    expect(count).toBe(4);
    expect(emitted).toEqual([
      [0, 0.5],
      [0.5, 0.5],
      [1, 0.5],
      [1.5, 0.5],
    ]);
    expect(progress).toEqual([0.25, 0.5, 0.75, 1]);
    expect(releases).toHaveLength(4);
    expect(releases.every((release) => release.mock.calls.length === 1)).toBe(true);
  });

  it.each(['ready-lease', 'next-render-error'] as const)(
    'earliest encode error wins over %s and releases leased frames once',
    async (nextOutcome) => {
      const unhandled: unknown[] = [];
      const onUnhandled = (reason: unknown) => unhandled.push(reason);
      process.on('unhandledRejection', onUnhandled);
      const encode0Entered = Promise.withResolvers<void>();
      const encode0Gate = Promise.withResolvers<'fail'>();
      const render1Gate = Promise.withResolvers<'ok' | 'fail'>();
      const renderCalls: number[] = [];
      const releases: ReturnType<typeof vi.fn>[] = [];
      let activeLeases = 0;

      const main = {
        renderAtTime: vi.fn(async (time: number) => {
          renderCalls.push(time);
          if (time === 0.5) {
            const outcome = await render1Gate.promise;
            if (outcome === 'fail') throw new Error('render-1-failed');
          }
          activeLeases += 1;
          const release = vi.fn(() => {
            activeLeases -= 1;
          });
          releases.push(release);
          return {
            canvas: { width: 320, height: 180 } as HTMLCanvasElement,
            outputKind: 'gpu-surface' as const,
            isRetiredProvider: () => false,
            retainedProviderBytes: () => 0,
            release,
          };
        }),
      };

      const videoOut = {
        add: vi.fn(async (sample: VideoSample) => {
          if (sample.timestamp === 0) {
            encode0Entered.resolve();
            await encode0Gate.promise;
            throw new Error('encode-0-failed');
          }
        }),
      };

      const run = renderSharedCompositionWindow({
        window: {
          segment: segmentStub(0, 2),
          timestamps: [0, 0.5, 1, 1.5],
          sourceTimes: [0, 0.5, 1, 1.5],
        },
        main: main as unknown as Parameters<typeof renderSharedCompositionWindow>[0]['main'],
        videoOut,
        fps: 2,
        allowDirectGpuOutput: true,
        resultDuration: 2,
        onProgress: undefined,
        signal: new AbortController().signal,
      });

      let overlapped = false;
      try {
        await encode0Entered.promise;
        await flushPipelineMicrotasks();
        overlapped = renderCalls.includes(0.5);
        render1Gate.resolve(nextOutcome === 'ready-lease' ? 'ok' : 'fail');
        await flushPipelineMicrotasks();
        encode0Gate.resolve('fail');
        await expect(run).rejects.toThrow('encode-0-failed');
        await flushPipelineMicrotasks();
      } finally {
        render1Gate.resolve('ok');
        encode0Gate.resolve('fail');
        process.off('unhandledRejection', onUnhandled);
      }

      expect(overlapped).toBe(true);
      expect(activeLeases).toBe(0);
      expect(releases).toHaveLength(nextOutcome === 'ready-lease' ? 2 : 1);
      expect(releases.every((release) => release.mock.calls.length === 1)).toBe(true);
      expect(unhandled).toEqual([]);
    }
  );

  it('emits ready current frame before next render error surfaces without unhandled rejections', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    const encode0Entered = Promise.withResolvers<void>();
    const encode0Gate = Promise.withResolvers<void>();
    const render1Gate = Promise.withResolvers<'fail'>();
    const renderCalls: number[] = [];
    const emitted: number[] = [];
    const releases: ReturnType<typeof vi.fn>[] = [];
    const closed: ReturnType<typeof vi.fn>[] = [];

    const main = {
      renderAtTime: vi.fn(async (time: number) => {
        renderCalls.push(time);
        if (time === 0.5) {
          await render1Gate.promise;
          throw new Error('render-1-failed');
        }
        const release = vi.fn();
        releases.push(release);
        return {
          canvas: { width: 320, height: 180 } as HTMLCanvasElement,
          outputKind: 'gpu-surface' as const,
          isRetiredProvider: () => false,
          retainedProviderBytes: () => 0,
          release,
        };
      }),
    };

    const videoOut = {
      add: vi.fn(async (sample: VideoSample) => {
        closed.push(sample.close as unknown as ReturnType<typeof vi.fn>);
        if (sample.timestamp === 0) {
          encode0Entered.resolve();
          await encode0Gate.promise;
        }
        emitted.push(sample.timestamp);
      }),
    };

    let settled = false;
    const run = renderSharedCompositionWindow({
      window: {
        segment: segmentStub(0, 2),
        timestamps: [0, 0.5, 1, 1.5],
        sourceTimes: [0, 0.5, 1, 1.5],
      },
      main: main as unknown as Parameters<typeof renderSharedCompositionWindow>[0]['main'],
      videoOut,
      fps: 2,
      allowDirectGpuOutput: true,
      resultDuration: 2,
      onProgress: undefined,
      signal: new AbortController().signal,
    });
    void run.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      }
    );

    let overlapped = false;
    let settledBeforeEncode0Finished = false;
    try {
      await encode0Entered.promise;
      await flushPipelineMicrotasks();
      overlapped = renderCalls.includes(0.5);
      render1Gate.resolve('fail');
      await flushPipelineMicrotasks();
      settledBeforeEncode0Finished = settled;
      encode0Gate.resolve();
      await expect(run).rejects.toThrow('render-1-failed');
      await flushPipelineMicrotasks();
    } finally {
      render1Gate.resolve('fail');
      encode0Gate.resolve();
      process.off('unhandledRejection', onUnhandled);
    }

    expect(overlapped).toBe(true);
    expect(settledBeforeEncode0Finished).toBe(false);
    expect(emitted).toEqual([0]);
    expect(closed[0]).toHaveBeenCalledOnce();
    expect(releases[0]).toHaveBeenCalledOnce();
    expect(unhandled).toEqual([]);
  });

  it('requests two leased frames for ordinary CFR export and keeps detailEnhancement serial', async () => {
    const cfrMain = {
      renderAtTime: vi.fn(async () => ({
        canvas: { width: 320, height: 180 } as HTMLCanvasElement,
        outputKind: 'gpu-surface' as const,
        isRetiredProvider: () => false,
        retainedProviderBytes: () => 0,
        release: vi.fn(),
      })),
      dispose: vi.fn(),
    };
    annotationMain.open.mockReset().mockResolvedValueOnce(cfrMain);
    await writeReviewFrames(argsFixture({ frameRate: 2 }));
    const cfrOpenInput = annotationMain.open.mock.calls[0]?.[0] as PipelineMainOpenInput;
    expect(cfrOpenInput.maximumLeasedFrames).toBe(2);

    const encode0Entered = Promise.withResolvers<void>();
    const encode0Gate = Promise.withResolvers<void>();
    const enhancedRenderCalls: number[] = [];
    const enhancedMain = {
      renderAtTime: vi.fn(async (time: number) => {
        enhancedRenderCalls.push(time);
        return {
          canvas: { width: 320, height: 180 } as HTMLCanvasElement,
          context: contextFixture(),
          release: vi.fn(),
        };
      }),
      dispose: vi.fn(),
    };
    annotationMain.open.mockReset().mockResolvedValueOnce(enhancedMain);
    const createOutput = mediaOutput.createReviewMediaOutput;
    const factory = vi
      .spyOn(mediaOutput, 'createReviewMediaOutput')
      .mockImplementationOnce((input) => {
        const tracks = createOutput(input);
        const originalAdd = tracks.video.source.add;
        tracks.video.source.add = vi.fn(async (sample) => {
          if (sample.timestamp === 0) {
            encode0Entered.resolve();
            await encode0Gate.promise;
          }
          return originalAdd(sample);
        });
        return tracks;
      });

    let startedNextDuringEnhancedEncode = false;
    try {
      const running = writeReviewFrames({
        ...argsFixture({ frameRate: 2 }),
        renderSettings: { quality: 'HIGH', frameRate: 0, detailEnhancement: 'bicubic-sharpen' },
      });
      await encode0Entered.promise;
      await flushPipelineMicrotasks();
      startedNextDuringEnhancedEncode = enhancedRenderCalls.length > 1;
      encode0Gate.resolve();
      await running;
    } finally {
      encode0Gate.resolve();
      factory.mockRestore();
    }

    const enhancedOpenInput = annotationMain.open.mock.calls[0]?.[0] as PipelineMainOpenInput;
    expect(enhancedOpenInput.maximumLeasedFrames).not.toBe(2);
    expect(startedNextDuringEnhancedEncode).toBe(false);
  });

  it('passes maximumInFlight 2 for CFR GPU export and overlaps two renders before first finishes', async () => {
    const render0Entered = Promise.withResolvers<void>();
    const render0Gate = Promise.withResolvers<void>();
    const render1Entered = Promise.withResolvers<void>();
    const render1Gate = Promise.withResolvers<void>();
    const renderedTimes: number[] = [];
    let activeRenders = 0;
    let peakRenders = 0;

    const cfrMain = {
      renderAtTime: vi.fn(async (time: number) => {
        renderedTimes.push(time);
        activeRenders += 1;
        peakRenders = Math.max(peakRenders, activeRenders);
        try {
          if (time === 0) {
            render0Entered.resolve();
            await render0Gate.promise;
          } else if (time === 0.5) {
            render1Entered.resolve();
            await render1Gate.promise;
          }
          return {
            canvas: { width: 320, height: 180 } as HTMLCanvasElement,
            outputKind: 'gpu-surface' as const,
            isRetiredProvider: () => false,
            retainedProviderBytes: () => 0,
            release: vi.fn(),
          };
        } finally {
          activeRenders -= 1;
        }
      }),
      dispose: vi.fn(),
    };
    annotationMain.open.mockReset().mockResolvedValueOnce(cfrMain);

    let bothSubmittedBefore0Done = false;
    const running = writeReviewFrames(argsFixture({ frameRate: 2 }));
    try {
      await render0Entered.promise;
      await Promise.race([render1Entered.promise, flushPipelineMicrotasks(32)]);
      bothSubmittedBefore0Done =
        renderedTimes.includes(0) && renderedTimes.includes(0.5) && peakRenders === 2;
    } finally {
      render0Gate.resolve();
      render1Gate.resolve();
    }
    await running;

    const openInput = annotationMain.open.mock.calls[0]?.[0] as PipelineMainOpenInput;
    expect(openInput.maximumLeasedFrames).toBe(2);
    expect(openInput.maximumInFlight).toBe(2);
    expect(bothSubmittedBefore0Done).toBe(true);
    expect(peakRenders).toBe(2);
  });

  it.each(['frameProbe', 'detailEnhancement'] as const)(
    'keeps %s ordinary export at single-flight maximumInFlight',
    async (mode) => {
      const render0Entered = Promise.withResolvers<void>();
      const render0Gate = Promise.withResolvers<void>();
      const renderedTimes: number[] = [];
      let activeRenders = 0;
      let peakRenders = 0;

      const main = {
        renderAtTime: vi.fn(async (time: number) => {
          renderedTimes.push(time);
          activeRenders += 1;
          peakRenders = Math.max(peakRenders, activeRenders);
          try {
            if (renderedTimes.length === 1) {
              render0Entered.resolve();
              await render0Gate.promise;
            }
            return {
              canvas: { width: 320, height: 180 } as HTMLCanvasElement,
              context: contextFixture(),
              release: vi.fn(),
            };
          } finally {
            activeRenders -= 1;
          }
        }),
        dispose: vi.fn(),
      };
      annotationMain.open.mockReset().mockResolvedValueOnce(main);

      let startedSecondBeforeFirstDone = false;
      try {
        const base = argsFixture({ frameRate: 2 });
        const running = writeReviewFrames(
          mode === 'frameProbe'
            ? { ...base, frameProbe: { add: vi.fn(async () => undefined) } }
            : {
                ...base,
                renderSettings: {
                  quality: 'HIGH',
                  frameRate: 0,
                  detailEnhancement: 'bicubic-sharpen',
                },
              }
        );
        await render0Entered.promise;
        await flushPipelineMicrotasks(32);
        startedSecondBeforeFirstDone = renderedTimes.length > 1;
        render0Gate.resolve();
        await running;
      } finally {
        render0Gate.resolve();
      }

      const openInput = annotationMain.open.mock.calls[0]?.[0] as PipelineMainOpenInput;
      expect(openInput.maximumInFlight).not.toBe(2);
      expect(startedSecondBeforeFirstDone).toBe(false);
      expect(peakRenders).toBe(1);
    }
  );
});

it('encodes the exact VBR target without applying a quality quantizer', async () => {
  const args = argsFixture();
  await writeReviewFrames({ ...args, renderSettings: { frameRate: 24, videoBitrate: 321000 } });
  expect(state.configurations.at(-1)).toMatchObject({
    codec: 'vp9',
    bitrateMode: 'variable',
    quality: expect.objectContaining({ _bitrate: 321000 }),
  });
  expect(state.configurations.at(-1)).not.toMatchObject({
    quality: { _quantizer: expect.any(Number) },
  });
});

it.each([
  ['smooth', [0, 0.453, 0.75, 1, 1.25, 1.547]],
  ['linear', [0, 0.438, 0.75, 1, 1.25, 1.563]],
] as const)(
  'renders %s slow motion on the same output clock with distinct source frames',
  async (curve, samples) => {
    const args = argsFixture({ frameRate: 2 });
    const ramp = SpeedRamp.create(
      { sourceStart: 0, sourceEnd: 2, curve, inSeconds: 1, outSeconds: 1 },
      { mode: 'speed', rate: 0.5 }
    ).store();
    args.edits = [
      {
        id: 'slow',
        kind: 'speed',
        start: 0,
        end: 2,
        requestedStart: 0,
        requestedEnd: 2,
        rate: 0.5,
        audio: 'speed',
        ramp,
      },
    ];
    const receipt = await writeReviewFrames(args);
    expect(receipt).toMatchObject({ resultDuration: 3, videoPackets: 6, audioPackets: 0 });
    expect(state.encoded.map((sample) => sample.timestamp)).toEqual([0, 0.5, 1, 1.5, 2, 2.5]);
    expect(state.sampleTimes).toEqual(samples);
    for (const sample of state.drawn) expect(sample.close).toHaveBeenCalledOnce();
  }
);
