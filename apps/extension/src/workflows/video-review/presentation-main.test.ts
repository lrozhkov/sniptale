import { createNewWorkspacePresentationSettings } from '../../features/video/review/advanced/presentation';
import { planReviewPresentationSequence } from '../../features/video/review/presentation-sequence';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseAnimationTemplateSource } from '@sniptale/runtime-contracts/animation-template';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createReviewPresentationMain,
  type ReviewPresentationMainInput,
} from './presentation-main';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { resolveQuickEditEffectiveState } from '../../features/video/review/advanced/effective';
import { createQuickEditWebcam } from '../../features/video/review/advanced/webcam';
import type { PresentationCandidate } from '../../features/video/review/presentation-sequence';
import type { ReviewCaptionConflict } from '../../features/video/review/caption-plan';
import { createReviewCaptionSettings } from '../../features/video/review/text-document';
import {
  calculatePreviewRenderAllocation,
  type PreviewRenderAllocationInput,
} from './preview-render-allocation';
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
const io = vi.hoisted(() => ({
  samples: [] as {
    timestamp: number;
    draw: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
  }[],
  times: [] as number[],
  inputs: [] as { dispose: ReturnType<typeof vi.fn> }[],
  canvases: [] as HTMLCanvasElement[],
  sample: vi.fn(),
  single: vi.fn(),
  stream: vi.fn(),
  streamClosed: vi.fn(),
  audio: vi.fn(),
  rendererOptions: vi.fn(),
  prepare: vi.fn(),
  prepareFrameInputs: vi.fn(),
  previewAcquire: vi.fn(),
  previewDispose: vi.fn(),
  render: vi.fn(),
  renderPresentation: vi.fn(),
  rendererDispose: vi.fn(),
  allocations: [] as PreviewRenderAllocationInput[],
  realRenderer: false,
  retainedSpatialBytes: 0,
  resolution: 1000,
  firstTimestamp: 0,
  packetStats: vi.fn(),
  missingTrack: false,
  decode: true,
  missingSample: false,
  allocation: 4096,
  captionConflicts: [] as ReviewCaptionConflict[],
}));

vi.mock('../video/preview-source', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../video/preview-source')>()),
  createPreviewSourceProvider: () => ({
    acquire: io.previewAcquire,
    retainSources: vi.fn(),
    dispose: io.previewDispose,
  }),
}));

it('forwards the borrowed export enhancer without transferring its job ownership', async () => {
  const enhancer = { withEnhancedRegion: vi.fn(), dispose: vi.fn(async () => undefined) };
  const main = await createReviewPresentationMain({ ...fixture(), exportEnhancer: enhancer });
  try {
    const frame = await main.renderAtTime(0);
    expect(io.render).toHaveBeenCalledWith(expect.objectContaining({ exportEnhancer: enhancer }));
    frame.release();
  } finally {
    main.dispose();
  }
  expect(enhancer.dispose).not.toHaveBeenCalled();
  for (const sample of io.samples) expect(sample.close).toHaveBeenCalledOnce();
});
vi.mock('mediabunny', () => ({
  ALL_FORMATS: [],
  BlobSource: class {},
  Input: class {
    dispose = vi.fn();
    constructor() {
      io.inputs.push(this);
    }
    async getPrimaryAudioTrack() {
      return io.audio();
    }
    async getPrimaryVideoTrack() {
      return io.missingTrack
        ? null
        : {
            codec: 'avc',
            getDecoderConfig: async () => ({ codec: 'avc1.42001e' }),
            canDecode: async () => io.decode,
            getDisplayWidth: async () => 64,
            getDisplayHeight: async () => 36,
            getTimeResolution: async () => io.resolution,
            getFirstTimestamp: async () => io.firstTimestamp,
            computePacketStats: (...args: unknown[]) => io.packetStats(...args),
            computeDuration: async () => 3,
          };
    }
  },
  VideoSampleSink: class {
    async getSample(time: number) {
      io.single(time);
      return io.sample(time);
    }
    async *samples(start: number) {
      const sample = await io.sample(start);
      if (sample) yield sample;
    }
    async *samplesAtTimestamps(times: Iterable<number>) {
      io.stream();
      try {
        for (const time of times) yield await io.sample(time);
      } finally {
        io.streamClosed();
      }
    }
  },
}));
// The shared renderer has independent pixel-parity proof. This boundary probe retains
// the real ledger and decoders to prove clocks, admission and ownership around its API.
vi.mock('./render-preview', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./render-preview')>();
  return {
    createReviewPreviewRenderer: (
      args: Parameters<typeof actual.createReviewPreviewRenderer>[0]
    ) => {
      io.rendererOptions(args);
      return io.realRenderer
        ? actual.createReviewPreviewRenderer(args)
        : {
            prepare: async (...input: unknown[]) => {
              await io.prepare(...input);
              if (io.retainedSpatialBytes) {
                args.allocation!.replaceLimits({
                  maximumManagedBytes: 100_000_000,
                  maximumCanvases: 10,
                });
                args.resources.bytes('retained-dense-spatial', io.retainedSpatialBytes);
              }
              return {
                captionConflicts: io.captionConflicts,
                allocationAssets: {
                  headerBitmap: null,
                  backgroundBitmap: null,
                  watermark: null,
                  previousWatermarkCache: null,
                },
                release: vi.fn(),
              };
            },
            admit: () => {
              const described = args.allocation!.describe();
              io.allocations.push(described);
              const graph = calculatePreviewRenderAllocation(described);
              args.allocation!.replaceLimits({
                ...graph,
                maximumManagedBytes: graph.maximumManagedBytes + io.retainedSpatialBytes,
              });
            },
            prepareFrameInputs: io.prepareFrameInputs,
            render: async (_prepared: unknown, frame: unknown) => {
              await io.render(frame);
              return args.resources.canvas('publication', { width: 64, height: 36 });
            },
            renderPresentation: async (
              _prepared: unknown,
              frame: unknown,
              signal: AbortSignal,
              acquireOutput?: (
                size: { width: number; height: number },
                renderer: import('../../features/video/composition/canvas/gpu-preview').GpuPreviewRenderer
              ) => import('./preview-render-resources').PreviewGpuCanvasLease
            ) => {
              const custom = await io.renderPresentation(frame, acquireOutput, signal);
              if (custom) return custom;
              return {
                ...args.resources.canvas('publication', { width: 64, height: 36 }),
                outputKind: 'canvas2d',
              };
            },
            dispose: io.rendererDispose,
          };
    },
  };
});

function candidate(time = 0, holdLast = false): PresentationCandidate {
  return {
    tick: 90,
    timestampUs: 3000000 + time * 1e6,
    durationUs: 33333,
    segment: 'main',
    segmentLocalTimeUs: time * 1e6,
    retainEndpoint: false,
    mapping: {
      kind: 'main',
      mainLocalTime: time,
      globalMainTime: 7 + time,
      range: { start: time, end: time + 1 / 30 },
      holdLast,
    },
  };
}
function fixture(): ReviewPresentationMainInput {
  return {
    file: new Blob(['primary']),
    index: {
      duration: 3,
      boundaries: [0, 3],
      videoCodec: 'avc',
      audioCodec: null,
      container: 'mp4',
      rotation: 0,
    },
    edits: [],
    effective: resolveQuickEditEffectiveState(createQuickEditAdvancedState()),
    fragmentOffset: 7,
    dimensions: { canonical: { width: 64, height: 36 }, backing: { width: 64, height: 36 } },
    readAsset: async () => new Blob(['camera']),
    signal: new AbortController().signal,
  };
}
const owners: Awaited<ReturnType<typeof createReviewPresentationMain>>[] = [];
async function open(args = fixture()) {
  const owner = await createReviewPresentationMain(args);
  owners.push(owner);
  return owner;
}
beforeEach(() => {
  vi.clearAllMocks();
  io.samples.length = io.times.length = io.inputs.length = io.canvases.length = 0;
  io.allocations.length = 0;
  io.realRenderer = false;
  io.retainedSpatialBytes = 0;
  io.resolution = 1000;
  io.firstTimestamp = 0;
  io.packetStats.mockResolvedValue({ averagePacketRate: 30 });
  io.missingTrack = false;
  io.decode = true;
  io.missingSample = false;
  io.allocation = 4096;
  io.captionConflicts = [];
  io.prepare.mockResolvedValue(undefined);
  io.prepareFrameInputs.mockReturnValue(undefined);
  io.previewAcquire.mockResolvedValue(null);
  io.audio.mockResolvedValue(null);
  io.render.mockImplementation(() => undefined);
  io.renderPresentation.mockReset();
  io.sample.mockImplementation(async (time: number) => {
    io.times.push(time);
    if (io.missingSample) return null;
    const sample = {
      timestamp: time,
      format: 'RGBA',
      allocationSize: () => io.allocation,
      close: vi.fn(),
      draw: vi.fn(),
    };
    io.samples.push(sample);
    return sample;
  });
  vi.stubGlobal('document', {
    createElement: () => {
      const canvas = {
        width: 0,
        height: 0,
        remove: vi.fn(),
        getContext: () => ({
          reset: vi.fn(),
          save: vi.fn(),
          restore: vi.fn(),
          clearRect: vi.fn(),
          fillRect: vi.fn(),
          drawImage: vi.fn(),
          scale: vi.fn(),
          translate: vi.fn(),
          beginPath: vi.fn(),
          rect: vi.fn(),
          roundRect: vi.fn(),
          clip: vi.fn(),
          setTransform: vi.fn(),
        }),
      } as unknown as HTMLCanvasElement;
      io.canvases.push(canvas);
      return canvas;
    },
  });
});

it('publishes advisory surfaces through the live renderer and retains the previous result until release', async () => {
  const owner = await open({
    ...fixture(),
    fragmentOffset: 0,
    advisorySourceUrl: 'blob:recording',
  });
  const interest = new AbortController().signal;
  const first = await owner.renderAdvisoryAtTime(1.2, interest, vi.fn());
  const second = await owner.renderAdvisoryAtTime(1.3, interest, vi.fn());
  expect(first.canvas).not.toBe(second.canvas);
  expect(io.renderPresentation).toHaveBeenCalledTimes(2);
  expect(io.render).not.toHaveBeenCalled();
  const firstRevision = io.prepare.mock.calls[0]?.[3];
  expect(firstRevision).toBe(io.prepare.mock.calls[0]?.[0]);
  expect(io.prepare.mock.calls[1]?.[3]).toBe(firstRevision);
  first.release();
  owner.dispose();
  // The main player can take over after the advisory owner has retired.
  expect(second.canvas.width).toBe(64);
  expect(io.inputs[0]?.dispose).not.toHaveBeenCalled();
  second.release();
  expect(io.inputs[0]?.dispose).toHaveBeenCalledOnce();
});

it('declares an exact advisory frame before capture and reuses the shared source provider', async () => {
  const scope = { ready: Promise.resolve(), release: vi.fn() };
  io.prepareFrameInputs.mockReturnValue(scope);
  const release = vi.fn(),
    draw = vi.fn();
  io.previewAcquire.mockImplementation(async ([demand]) => ({
    bindings: new Map([
      ['source', { timestamp: demand.time, source: { sourceWidth: 64, sourceHeight: 36, draw } }],
    ]),
    release,
  }));
  const owner = await open({
    ...fixture(),
    fragmentOffset: 0,
    renderer: 'gpu',
    preparedScene: true,
    advisorySourceUrl: 'blob:recording',
  });
  const frame = await owner.renderAtTime(1.25);
  expect(io.previewAcquire).toHaveBeenCalledWith(
    [
      expect.objectContaining({
        id: 'source',
        url: 'blob:recording',
        time: 1.25,
        sourceTimeGrid: { start: 0, end: 3 },
      }),
    ],
    expect.any(AbortSignal),
    expect.objectContaining({ discontinuity: true })
  );
  expect(io.prepareFrameInputs).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ resultTime: 1.25, firstUse: 1.25 }),
    expect.any(AbortSignal)
  );
  expect(io.prepareFrameInputs.mock.invocationCallOrder[0]).toBeLessThan(
    io.previewAcquire.mock.invocationCallOrder[0]!
  );
  expect(io.single).not.toHaveBeenCalled();
  expect(io.render).toHaveBeenCalledWith(
    expect.objectContaining({
      resultTime: 1.25,
      source: expect.objectContaining({ timestamp: 1.25 }),
      annotationInputs: scope,
    })
  );
  expect(release).toHaveBeenCalledOnce();
  expect(scope.release).toHaveBeenCalledOnce();
  frame.release();
  (await owner.renderAtTime(1.5)).release();
  (await owner.renderAtTime(0.75)).release();
  expect(io.previewAcquire.mock.calls.map(([, , options]) => options.discontinuity)).toEqual([
    true,
    false,
    true,
  ]);
  expect(release).toHaveBeenCalledTimes(3);
  owner.dispose();
  expect(io.previewDispose).toHaveBeenCalledOnce();
});

it('retires an obsolete advisory lease and all required inputs before accepting a new sample', async () => {
  const begun = Promise.withResolvers<void>();
  const result = Promise.withResolvers<unknown>();
  const release = vi.fn();
  const scope = { ready: Promise.resolve(), release: vi.fn() };
  io.prepareFrameInputs.mockReturnValue(scope);
  io.previewAcquire.mockImplementationOnce(() => {
    begun.resolve();
    return result.promise;
  });
  const owner = await open({
    ...fixture(),
    fragmentOffset: 0,
    preparedScene: true,
    advisorySourceUrl: 'blob:recording',
  });
  const controller = new AbortController();
  const obsolete = owner.renderAtTime(1, controller.signal);
  await begun.promise;
  controller.abort();
  result.resolve({
    bindings: new Map([
      ['source', { timestamp: 1, source: { sourceWidth: 64, sourceHeight: 36, draw: vi.fn() } }],
    ]),
    release,
  });
  await expect(obsolete).rejects.toMatchObject({ name: 'AbortError' });
  expect(release).toHaveBeenCalledOnce();
  expect(scope.release).toHaveBeenCalledOnce();
  expect(io.render).not.toHaveBeenCalled();
  const next = await owner.renderAtTime(2);
  expect(io.render).toHaveBeenCalledWith(expect.objectContaining({ resultTime: 2 }));
  next.release();
});

it('starts the declared independent camera sample while the advisory primary decoder waits', async () => {
  const args = fixture();
  args.fragmentOffset = 0;
  args.advisorySourceUrl = 'blob:recording';
  args.preparedScene = true;
  args.effective.webcam = createQuickEditWebcam(
    'project-asset:camera',
    { width: 64, height: 36 },
    { width: 64, height: 36 }
  );
  args.effective.webcam.offsetSeconds = 0.5;
  const owner = await open(args);
  const blocked = Promise.withResolvers<unknown>();
  const cameraStarted = Promise.withResolvers<void>();
  const implementation = io.sample.getMockImplementation()!;
  io.sample.mockImplementation(async (time: number) => {
    cameraStarted.resolve();
    return implementation(time);
  });
  io.previewAcquire.mockReturnValueOnce(blocked.promise);
  const pending = owner.renderAtTime(1.25);
  await cameraStarted.promise;
  expect(io.render).not.toHaveBeenCalled();
  blocked.resolve({
    bindings: new Map([
      ['source', { timestamp: 1.25, source: { sourceWidth: 64, sourceHeight: 36, draw: vi.fn() } }],
    ]),
    release: vi.fn(),
  });
  const output = await pending;
  expect(io.render).toHaveBeenCalledWith(
    expect.objectContaining({ camera: expect.objectContaining({ representedMediaTime: 0.75 }) })
  );
  output.release();
});
afterEach(() => {
  for (const owner of owners.splice(0)) owner.dispose();
  vi.unstubAllGlobals();
});

it('forwards prepared GL programs only to an opted-in offline composition', async () => {
  const normal = await createReviewPresentationMain({ ...fixture(), renderer: 'gpu' });
  owners.push(normal);
  expect(io.rendererOptions.mock.lastCall?.[0]).not.toHaveProperty('prepareTransitions');
  const range = await createReviewPresentationMain({
    ...fixture(),
    renderer: 'gpu',
    prepareTransitions: true,
  });
  owners.push(range);
  expect(io.rendererOptions.mock.lastCall?.[0]).toMatchObject({ prepareTransitions: true });
});

it('maps cuts and speed into source time while effects use global main time without intro placement', async () => {
  const args = fixture();
  args.edits = [
    { id: 'cut', kind: 'cut', start: 0, end: 0.5, requestedStart: 0, requestedEnd: 0.5 },
    {
      id: 'speed',
      kind: 'speed',
      start: 0.5,
      end: 2,
      requestedStart: 0.5,
      requestedEnd: 2,
      rate: 2,
      audio: 'speed',
    },
  ];
  const owner = await open(args);
  const frame = await owner.render(candidate(0.25));
  expect(io.times).toEqual([1]);
  expect(io.render).toHaveBeenCalledWith(
    expect.objectContaining({ sourceTime: 1, resultTime: 7.25 })
  );
  expect(io.samples[0]!.close).toHaveBeenCalledOnce();
  expect(frame.canvas.width).toBe(64);
  await expect(owner.render(candidate(0.5))).rejects.toThrow('unavailable');
  frame.release();
  frame.release();
  const next = await owner.render(candidate(0.75));
  expect(io.times).toEqual([1, 2]);
  next.release();
  owner.dispose();
  expect(io.canvases.every((canvas) => canvas.width === 0 && canvas.height === 0)).toBe(true);
  expect(io.inputs[0]!.dispose).toHaveBeenCalledOnce();
});

it('holds the complete last output composition using its lattice clock and actual source ticks', async () => {
  io.resolution = 90_000;
  const owner = await open();
  await expect(owner.render(candidate(3, true))).rejects.toThrow('last valid output clock');
  const frame = await owner.render(candidate(3, true), { heldMainLocalTime: 2.983333 });
  expect(io.times).toEqual([268500 / 90000]);
  expect(io.render).toHaveBeenCalledWith(expect.objectContaining({ resultTime: 9.983333 }));
  frame.release();
  await expect(owner.render(candidate(3, true), { heldMainLocalTime: 3 })).rejects.toThrow('clock');
  const wrong = candidate();
  wrong.mapping = { kind: 'image', assetId: 'image' };
  await expect(owner.render(wrong)).rejects.toThrow('main presentation candidate');
  const misplaced = candidate();
  if (misplaced.mapping.kind === 'main') misplaced.mapping.globalMainTime = 99;
  await expect(owner.render(misplaced)).rejects.toThrow('clock');
});

it('clamps a last-in-range request to the final actual track tick without crossing the edit boundary', async () => {
  io.resolution = 1000;
  io.firstTimestamp = 0;
  const owner = await open();
  const frame = await owner.render(candidate(2.9999));
  expect(io.times).toEqual([2.999]);
  frame.release();
});

it('composes immutable annotations with full clocks and export fps', async () => {
  const args = fixture();
  args.edits = [
    { id: 'cut', kind: 'cut', start: 0, end: 0.2001, requestedStart: 0, requestedEnd: 0.2001 },
  ];
  args.captionTimeMap = buildReviewTimeMap(10, []);
  args.fps = 60;
  args.effective.annotationEffects = {
    enabled: true,
    instances: [
      {
        id: 'frame',
        snapshotId: FRAME_SNAPSHOT.id,
        enabled: true,
        start: 0,
        end: 10,
        attachment: 'viewport',
        transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
        controls: {},
        order: 0,
      },
    ],
  };
  args.effectSnapshots = [{ ...FRAME_SNAPSHOT }];
  const owner = await open(args);
  const frame = await owner.renderAtTime(0.3001);
  expect(io.times).toEqual([0.5]);
  expect(io.prepare.mock.calls[0]![0]).toMatchObject({
    annotationEffects: {
      lane: args.effective.annotationEffects,
      snapshots: args.effectSnapshots,
      segments: args.captionTimeMap,
    },
  });
  expect(io.render.mock.calls[0]![0]).toMatchObject({
    sourceTime: 0.5,
    resultTime: 7.3001,
    fps: 60,
  });
  await expect(owner.renderAtTime(0.4)).rejects.toThrow('unavailable');
  frame.release();
  await expect(owner.renderAtTime(3)).rejects.toThrow('clock');
  const second = await owner.renderAtTime(0.4);
  second.release();
  expect(io.samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
});

it('refuses fragment annotations before allocation without the full document clock', async () => {
  const args = fixture();
  args.effective.annotationEffects = { enabled: true, instances: [] };
  await expect(open(args)).rejects.toThrow('full document time map');
  expect(io.prepare).not.toHaveBeenCalled();
  expect(io.sample).not.toHaveBeenCalled();
  expect(io.inputs[0]!.dispose).toHaveBeenCalledOnce();
});

it('passes effective scene settings and independent camera pixels through the shared painter', async () => {
  const args = fixture();
  args.effective.webcam = createQuickEditWebcam(
    'project-asset:camera',
    { width: 64, height: 36 },
    { width: 64, height: 36 }
  );
  args.effective.webcam.offsetSeconds = 0.5;
  const owner = await open(args);
  const frame = await owner.render(candidate(1));
  expect(io.inputs).toHaveLength(2);
  expect(io.times).toEqual([1, 0.5]);
  expect(io.prepare.mock.calls[0]![0]).toMatchObject({
    webcam: args.effective.webcam,
    background: args.effective.background,
    zoomRegions: args.effective.zoomRegions,
  });
  expect(io.render).toHaveBeenCalledWith(
    expect.objectContaining({
      camera: expect.objectContaining({
        representedMediaTime: 0.5,
        source: { width: 64, height: 36 },
      }),
    })
  );
  expect(io.samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
  frame.release();
});

it('reuses transition endpoint admission in edit-local time and closes the endpoint pair after paint', async () => {
  const args = fixture();
  args.edits = [
    {
      id: 'cut',
      kind: 'cut',
      start: 0.5,
      end: 1,
      requestedStart: 0.5,
      requestedEnd: 1,
      transition: { type: 'dissolve', before: 0.5, after: 0.5 },
    },
  ];
  const owner = await open(args);
  const frame = await owner.render(candidate(0.25));
  expect(io.render).toHaveBeenCalledWith(
    expect.objectContaining({
      resultTime: 7.25,
      transition: expect.objectContaining({ frames: expect.any(Object) }),
    })
  );
  expect(io.samples).toHaveLength(3);
  expect(io.single).toHaveBeenCalledWith(0.499);
  expect(io.samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
  frame.release();
});

it.each(['missing', 'decode', 'resolution'])(
  'disposes input when opening fails: %s',
  async (failure) => {
    if (failure === 'missing') io.missingTrack = true;
    if (failure === 'decode') io.decode = false;
    if (failure === 'resolution') io.resolution = 0;
    await expect(open()).rejects.toThrow();
    expect(io.inputs[0]!.dispose).toHaveBeenCalledOnce();
  }
);

it.each(['sample', 'allocation', 'paint'])(
  'releases failed frame work and admits a later retry: %s',
  async (failure) => {
    const owner = await open();
    if (failure === 'sample') io.missingSample = true;
    if (failure === 'allocation') io.allocation = NaN;
    if (failure === 'paint')
      io.render.mockImplementationOnce(() => {
        throw new Error('paint failed');
      });
    await expect(owner.render(candidate())).rejects.toThrow();
    expect(io.samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
    io.missingSample = false;
    io.allocation = 4096;
    const frame = await owner.render(candidate(1));
    frame.release();
  }
);

it('refuses overlapping requests and cancels a delayed preparation without decoding or publication', async () => {
  const controller = new AbortController();
  const owner = await open({ ...fixture(), signal: controller.signal });
  let finish!: () => void;
  io.prepare.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      })
  );
  const pending = owner.render(candidate());
  await expect(owner.render(candidate(1))).rejects.toThrow('unavailable');
  controller.abort();
  finish();
  await expect(pending).rejects.toThrow();
  expect(io.sample).not.toHaveBeenCalled();
  expect(io.render).not.toHaveBeenCalled();
  await expect(owner.render(candidate())).rejects.toThrow('unavailable');
});

it('cancels during decode and closes the late sample before any paint', async () => {
  const controller = new AbortController();
  const owner = await open({ ...fixture(), signal: controller.signal });
  const close = vi.fn();
  io.sample.mockImplementationOnce(async () => {
    controller.abort();
    return { timestamp: 0, format: 'RGBA', draw: vi.fn(), close, allocationSize: () => 4096 };
  });
  await expect(owner.render(candidate())).rejects.toThrow();
  expect(close).toHaveBeenCalledOnce();
  expect(io.render).not.toHaveBeenCalled();
});

it('renders through the real prepared renderer and ledger across multiple offline frames', async () => {
  io.realRenderer = true;
  const owner = await open();
  for (const time of [0, 1, 2]) {
    const frame = await owner.render(candidate(time));
    expect(frame.canvas.width).toBe(64);
    expect(io.samples.at(-1)!.draw).toHaveBeenCalled();
    expect(io.samples.at(-1)!.close).toHaveBeenCalledOnce();
    frame.release();
  }
  owner.dispose();
  expect(io.canvases.every((canvas) => canvas.width === 0 && canvas.height === 0)).toBe(true);
});

it('borrows the primary audio track from its one existing Input', async () => {
  const audio = { codec: 'aac' };
  io.audio.mockResolvedValue(audio);
  const owner = await open();
  expect(owner.audioTrack).toBe(audio);
  expect(io.inputs).toHaveLength(1);
  owner.dispose();
  expect(io.inputs[0]!.dispose).toHaveBeenCalledOnce();
  await expect(owner.render(candidate())).rejects.toThrow('unavailable');
});

it('disposes the Input when cancellation interrupts primary audio metadata', async () => {
  let complete!: (value: { codec: string }) => void;
  io.audio.mockReturnValue(
    new Promise((resolve) => {
      complete = resolve;
    })
  );
  const args = fixture();
  const controller = new AbortController();
  args.signal = controller.signal;
  const opening = createReviewPresentationMain(args);
  await vi.waitFor(() => expect(io.audio).toHaveBeenCalledOnce());
  controller.abort();
  complete({ codec: 'aac' });
  await expect(opening).rejects.toMatchObject({ name: 'AbortError' });
  expect(io.inputs).toHaveLength(1);
  expect(io.inputs[0]!.dispose).toHaveBeenCalledOnce();
});

it('joins only retained main endpoints when both source edges are cut and the middle is sped up', async () => {
  const args = fixture();
  args.edits = [
    { id: 'head', kind: 'cut', start: 0, end: 0.5, requestedStart: 0, requestedEnd: 0.5 },
    { id: 'tail', kind: 'cut', start: 2.5, end: 3, requestedStart: 2.5, requestedEnd: 3 },
    {
      id: 'speed',
      kind: 'speed',
      start: 0.5,
      end: 2.5,
      requestedStart: 0.5,
      requestedEnd: 2.5,
      rate: 2,
      audio: 'speed',
    },
  ];
  const owner = await open(args);
  const first = await owner.render(candidate(0));
  first.release();
  const last = await owner.render(candidate(1, true), { heldMainLocalTime: 29 / 30 });
  last.release();
  expect(io.times).toEqual([0.5, 2.433]);
});

it('starts a retained interval at its first representable source tick after a fractional leading cut', async () => {
  const args = fixture();
  args.edits = [
    { id: 'cut', kind: 'cut', start: 0, end: 0.5001, requestedStart: 0, requestedEnd: 0.5001 },
  ];
  const owner = await open(args);
  const frame = await owner.render(candidate(0));
  expect(io.times).toEqual([0.501]);
  frame.release();
});

it('prepares caption layout before publishing main frames and forwards the authoritative global time map', async () => {
  const args = fixture();
  args.effective.captions = { ...createReviewCaptionSettings(), enabled: true };
  args.effective.text = { version: 1, fragments: [] };
  args.captionTimeMap = buildReviewTimeMap(10, []);
  const owner = await open(args);
  expect(io.prepare).toHaveBeenCalledOnce();
  expect(io.prepare.mock.calls[0]![0]).toMatchObject({
    captions: {
      document: args.effective.text,
      settings: args.effective.captions,
      segments: args.captionTimeMap,
    },
  });
  const frame = await owner.render(candidate(1));
  expect(io.render.mock.calls[0]![0]).toMatchObject({ resultTime: 8 });
  frame.release();
});

it('treats caption layout conflicts as advisory in Gallery while still preparing captions', async () => {
  const args = fixture();
  args.effective.captions = { ...createReviewCaptionSettings(), enabled: true };
  args.effective.text = { version: 1, fragments: [] };
  args.captionTimeMap = buildReviewTimeMap(10, []);
  io.captionConflicts = [{ fragmentId: 'caption', reason: 'space', start: 8, end: 9 }];
  const owner = await open(args);
  const frame = await owner.render(candidate(1));
  expect(io.prepare).toHaveBeenCalledTimes(2);
  expect(io.render).toHaveBeenCalledOnce();
  frame.release();
  io.captionConflicts = [{ fragmentId: 'outside', reason: 'space', start: 0, end: 2 }];
  await expect(open(args)).resolves.toBeDefined();
});

it('decodes planned presentation frames in one stream at the exact mapped clocks', async () => {
  const frames = [0.1001, 0.2002, 0.3003].map((time, index) => ({
    ...candidate(time),
    tick: index + 1,
  }));
  const args = { ...fixture(), plannedCandidates: () => frames };
  const owner = await open(args);
  for (const frame of frames) (await owner.render(frame)).release();
  expect(io.single).not.toHaveBeenCalled();
  expect(io.stream).toHaveBeenCalledOnce();
  expect(io.times).toEqual([0.1, 0.2, 0.3]);
  expect(io.samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
});

it.each(['presentation', 'export'] as const)(
  'streams the visible camera frames once on the planned %s route',
  async (route) => {
    const args = fixture();
    const times = [0.2, 0.6, 1, 1.4];
    const frames = times.map((time, tick) => ({ ...candidate(time), tick }));
    if (route === 'presentation') args.plannedCandidates = () => frames;
    else args.plannedMainTimes = () => times;
    args.effective.webcam = {
      ...createQuickEditWebcam(
        'project-asset:camera',
        { width: 64, height: 36 },
        args.dimensions.canonical
      ),
      offsetSeconds: 0.1,
      timeDomain: 'result',
      hiddenRanges: [{ id: 'hidden', start: 7.55, end: 7.65 }],
    };
    const owner = await open(args);
    for (const [tick, time] of times.entries()) {
      const output =
        route === 'presentation'
          ? await owner.render(frames[tick]!)
          : await owner.renderAtTime(time);
      output.release();
    }

    expect(io.render.mock.calls.map(([frame]) => frame.camera?.representedMediaTime)).toEqual([
      0.1,
      undefined,
      0.9,
      1.3,
    ]);
    expect(io.single).not.toHaveBeenCalled();
    expect(io.stream).toHaveBeenCalledTimes(2);
    owner.dispose();
    await vi.waitFor(() => expect(io.streamClosed).toHaveBeenCalledTimes(2));
    expect(io.samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
  }
);

it('keeps the planned camera stream aligned across a held endpoint and a backward request', async () => {
  const args = fixture();
  const frames = [0.2, 0.6, 1].map((time, tick) => ({ ...candidate(time), tick }));
  const held = { ...candidate(0.2, true), tick: 3 };
  args.plannedCandidates = () => [...frames, held];
  args.effective.webcam = createQuickEditWebcam(
    'project-asset:camera',
    { width: 64, height: 36 },
    args.dimensions.canonical
  );
  args.effective.webcam.offsetSeconds = 0.1;
  const owner = await open(args);
  (await owner.render(frames[0]!)).release();
  (await owner.render(held, { heldMainLocalTime: 0.2 })).release();
  (await owner.render(frames[1]!)).release();
  (await owner.render(frames[0]!)).release();
  (await owner.render(frames[2]!)).release();

  expect(io.render.mock.calls.map(([frame]) => frame.camera?.representedMediaTime)).toEqual([
    0.1, 0.1, 0.5, 0.1, 0.9,
  ]);
  expect(io.single.mock.calls.filter(([time]) => [0.1, 0.5, 0.9].includes(time))).toEqual([
    [0.1],
    [0.1],
  ]);
  expect(io.stream).toHaveBeenCalledTimes(2);
  expect(io.samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
});

it('opens no camera decode stream for a fully hidden presentation schedule', async () => {
  const args = fixture();
  const frames = [0.2, 0.6].map((time, tick) => ({ ...candidate(time), tick }));
  args.plannedCandidates = () => frames;
  args.effective.webcam = createQuickEditWebcam(
    'project-asset:camera',
    { width: 64, height: 36 },
    args.dimensions.canonical
  );
  args.effective.webcam.hiddenRanges = [{ id: 'hidden', start: 0, end: 3 }];
  const owner = await open(args);
  for (const frame of frames) (await owner.render(frame)).release();
  expect(io.times).toEqual([0.2, 0.6]);
  expect(io.render.mock.calls.every(([frame]) => !frame.camera)).toBe(true);
  expect(io.single).not.toHaveBeenCalled();
  expect(io.stream).toHaveBeenCalledOnce();
});

it('reads a forward camera endpoint without decoding the camera ticks replaced by a join', async () => {
  const args = fixture();
  const frames = [0.2, 0.6, 1, 1.4].map((time, tick) => ({ ...candidate(time), tick }));
  args.plannedCandidates = () => frames;
  args.skipCameraSchedule = ({ tick }) => tick >= 1;
  args.effective.webcam = createQuickEditWebcam(
    'project-asset:camera',
    { width: 64, height: 36 },
    args.dimensions.canonical
  );
  args.effective.webcam.offsetSeconds = 0.1;
  const owner = await open(args);
  (await owner.render(frames[0]!)).release();
  (await owner.render(frames[3]!, { cameraEndpoint: true })).release();

  expect(io.times).toEqual([0.2, 0.1, 0.6, 1, 1.4, 1.3]);
  expect(io.single.mock.calls).toEqual([[1.3]]);
  expect(io.render.mock.calls.map(([frame]) => frame.camera.representedMediaTime)).toEqual([
    0.1, 1.3,
  ]);
});

it('keeps each result-clock camera pose when a Freeze repeats the same decoded sample', async () => {
  const args = fixture();
  const times = [0.8, 1, 10, 20, 599, 601.2];
  args.plannedMainTimes = () => times;
  args.edits = [
    {
      id: 'long-freeze',
      kind: 'freeze',
      start: 1,
      end: 1,
      requestedStart: 1,
      requestedEnd: 1,
      duration: 600,
      frameTime: 0.98,
      frameDuration: 0.04,
    },
  ];
  const camera = createQuickEditWebcam(
    'project-asset:camera',
    { width: 64, height: 36 },
    args.dimensions.canonical
  );
  camera.timeDomain = 'result';
  camera.positions = [
    {
      id: 'later-during-freeze',
      time: 17,
      placement: { ...camera.placement, x: 0.5 },
      transition: { type: 'none', duration: 0 },
    },
  ];
  args.effective.webcam = camera;
  const owner = await open(args);
  for (const time of times) (await owner.renderAtTime(time)).release();

  expect(io.single).not.toHaveBeenCalled();
  expect(io.stream).toHaveBeenCalledTimes(2);
  const renderedCameras = io.render.mock.calls.map(([frame]) => frame.camera);
  expect(renderedCameras.map((frame) => frame.representedMediaTime)).toEqual([
    0.8, 0.98, 0.98, 0.98, 0.98, 1.2,
  ]);
  expect(renderedCameras[1].placement.x).toBe(camera.placement.x);
  expect(renderedCameras[2].placement.x).toBe(0.5);
  expect(io.samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
});

it('bounds planned camera requests even when different times resolve to the same sparse frame', async () => {
  const args = fixture();
  const times = Array.from({ length: 70 }, (_, tick) => 1 + (tick + 1) / 100);
  args.plannedMainTimes = () => times;
  args.effective.webcam = createQuickEditWebcam(
    'project-asset:camera',
    { width: 64, height: 36 },
    args.dimensions.canonical
  );
  args.effective.webcam.offsetSeconds = 1;
  const read = io.sample.getMockImplementation()!;
  io.sample.mockImplementation(async (time: number) => {
    const sample = await read(time);
    if (sample && time < 1) sample.timestamp = 0;
    return sample;
  });

  const owner = await open(args);
  for (const time of times) (await owner.renderAtTime(time)).release();
  expect(io.render).toHaveBeenCalledTimes(70);
  expect(io.render.mock.calls.every(([frame]) => frame.camera?.representedMediaTime === 0)).toBe(
    true
  );
  expect(io.single).not.toHaveBeenCalled();
  expect(io.stream).toHaveBeenCalledTimes(3);
  expect(io.streamClosed).toHaveBeenCalledOnce();
  owner.dispose();
  await vi.waitFor(() => expect(io.streamClosed).toHaveBeenCalledTimes(3));
  expect(io.samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
});

it('releases a late planned camera sample and its stream on abort', async () => {
  const args = fixture();
  const controller = new AbortController();
  args.signal = controller.signal;
  const frame = candidate(1);
  args.plannedCandidates = () => [frame];
  args.effective.webcam = createQuickEditWebcam(
    'project-asset:camera',
    { width: 64, height: 36 },
    args.dimensions.canonical
  );
  args.effective.webcam.offsetSeconds = 0.5;
  const entered = Promise.withResolvers<void>();
  const pending = Promise.withResolvers<void>();
  const read = io.sample.getMockImplementation()!;
  io.sample.mockImplementation(async (time: number) => {
    const sample = await read(time);
    if (time === 0.5) {
      entered.resolve();
      await pending.promise;
    }
    return sample;
  });
  const owner = await open(args);
  const rejected = expect(owner.render(frame)).rejects.toThrow();
  await entered.promise;
  controller.abort();
  pending.resolve();
  await rejected;
  expect(io.render).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(io.streamClosed).toHaveBeenCalledTimes(2));
  expect(io.samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
});

it(
  'prepares archived frame facts on the global output clock and passes the same reader ' +
    'to endpoint drawing',
  async () => {
    const args = fixture();
    const recordingHistory = {
      read: vi.fn(
        async (
          _source: number,
          _result: number,
          _output: { width: number; height: number; frameDuration: number },
          _signal?: AbortSignal
        ) => ({
          telemetry: {
            recordingId: 'recording',
            createdAt: 1,
            updatedAt: 1,
            captureMode: null,
            viewport: null,
            cursorTrack: null,
            actionEvents: [],
            signals: [],
          },
          effective: args.effective,
          keyCues: [],
          clickCues: [],
        })
      ),
      dispose: vi.fn(),
    };
    const owner = await open({ ...args, recordingHistory });
    const output = await owner.render(candidate(1));
    expect(recordingHistory.read.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      [0, 7],
      [1, 8],
    ]);
    expect(io.render.mock.calls.at(-1)![0]).toMatchObject({
      recordingHistory,
      resultTime: 8,
      sourceTime: 1,
    });
    output.release();
    owner.dispose();
    expect(recordingHistory.dispose).not.toHaveBeenCalled();
  }
);
it('closes the decoder when the first archived frame fails admission', async () => {
  const recordingHistory = {
    read: vi.fn(async () => {
      throw new Error('history-unavailable');
    }),
    dispose: vi.fn(),
  };
  await expect(open({ ...fixture(), recordingHistory })).rejects.toThrow('history-unavailable');
  expect(io.inputs[0]!.dispose).toHaveBeenCalledOnce();
});

it('admits retained dense spatial resources before reserving the next decoded source without GPU', async () => {
  vi.stubGlobal('navigator', {});
  io.retainedSpatialBytes = 75_346_756;
  const owner = await open();
  const output = await owner.render(candidate(0.2));
  expect(io.render).toHaveBeenCalledOnce();
  output.release();
  expect(io.samples.at(-1)!.close).toHaveBeenCalledOnce();
});

it.each(['ordinary', 'planned'] as const)(
  'admits a one-frame leading video gap without moving %s export clocks',
  async (route) => {
    io.resolution = 60_000;
    io.firstTimestamp = 1 / 60;
    const make = io.sample.getMockImplementation()!;
    io.sample.mockImplementation((time: number) => (time < io.firstTimestamp ? null : make(time)));
    const first = candidate(0);
    const args = fixture();
    args.index.frameRate = 60;
    if (route === 'planned') args.plannedCandidates = () => [first];
    const owner = await open(args);
    const frame = await (route === 'planned' ? owner.render(first) : owner.renderAtTime(0));
    expect(io.times).toEqual([1 / 60]);
    expect(io.render).toHaveBeenLastCalledWith(
      expect.objectContaining({ sourceTime: 0, resultTime: 7 })
    );
    frame.release();
    expect(io.samples[0]!.close).toHaveBeenCalledOnce();
    if (route === 'planned') expect(io.stream).toHaveBeenCalledOnce();
  }
);

it.each(['long-leading-gap', 'outside-retained-interval'] as const)(
  'keeps missing video a failure for %s',
  async (reason) => {
    io.firstTimestamp = reason === 'long-leading-gap' ? 0.2 : 1 / 60;
    io.resolution = 60_000;
    const make = io.sample.getMockImplementation()!;
    io.sample.mockImplementation((time: number) => (time < io.firstTimestamp ? null : make(time)));
    const args = fixture();
    args.index.frameRate = 60;
    if (reason === 'outside-retained-interval')
      args.edits = [
        {
          id: 'cut',
          kind: 'cut',
          start: 0.01,
          end: 3,
          requestedStart: 0.01,
          requestedEnd: 3,
        },
      ];
    const owner = await open(args);
    await expect(owner.renderAtTime(0)).rejects.toThrow('Source frame is unavailable.');
    expect(io.render).not.toHaveBeenCalled();
    expect(io.samples).toEqual([]);
  }
);

it.each([false, true])(
  'borrows an owned GPU source clone with SDK orientation until render settlement (enhancement %s)',
  async (enhanced) => {
    vi.stubGlobal('VideoFrame', class {});
    const raw = { close: vi.fn() };
    const source = {
      timestamp: 0,
      draw: vi.fn(),
      close: vi.fn(),
      allocationSize: () => 4096,
      toVideoFrame: vi.fn(() => raw),
      rotation: 90,
      flip: true,
    };
    io.sample.mockResolvedValueOnce(source);
    let complete!: () => void;
    io.render.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          complete = resolve;
        })
    );
    const args = {
      ...fixture(),
      renderer: 'gpu' as const,
      ...(enhanced ? { exportEnhancer: { withEnhancedRegion: vi.fn(), dispose: vi.fn() } } : {}),
    };
    const owner = await open(args);
    const pending = owner.renderAtTime(0);
    await vi.waitFor(() => expect(io.render).toHaveBeenCalledOnce());
    const frame = io.render.mock.calls[0]![0];
    expect(frame.source.videoFrame()).toBe(raw);
    expect(frame.source.orientation).toEqual({ rotation: 90, flip: true });
    owner.dispose();
    expect(raw.close).not.toHaveBeenCalled();
    expect(source.close).not.toHaveBeenCalled();
    expect(io.inputs[0]!.dispose).not.toHaveBeenCalled();
    complete();
    await expect(pending).rejects.toThrow();
    expect(raw.close).toHaveBeenCalledOnce();
    expect(source.close).toHaveBeenCalledOnce();
    expect(io.inputs[0]!.dispose).toHaveBeenCalledOnce();
  }
);

it.each(['ordinary', 'planned'] as const)(
  'uses bounded-prefix metadata rather than index average for %s leading admission',
  async (route) => {
    io.firstTimestamp = 0.025;
    io.packetStats.mockResolvedValue({ averagePacketRate: 30 });
    const make = io.sample.getMockImplementation()!;
    io.sample.mockImplementation((time: number) => (time < io.firstTimestamp ? null : make(time)));
    const args = fixture();
    args.index.frameRate = 60;
    const candidates = [0, 1 / 60, 2 / 60].map((time, index) => ({
      ...candidate(time),
      tick: 90 + index,
    }));
    if (route === 'planned') args.plannedCandidates = () => candidates;
    const owner = await open(args);
    for (const item of candidates) {
      const output = await (route === 'planned'
        ? owner.render(item)
        : owner.renderAtTime(item.mapping.kind === 'main' ? item.mapping.mainLocalTime : 0));
      output.release();
    }
    expect(io.packetStats).toHaveBeenCalledExactlyOnceWith(256, { metadataOnly: true });
    expect(io.times).toEqual([0.025, 0.025, 0.033]);
    expect(io.render.mock.calls.map(([frame]) => [frame.sourceTime, frame.resultTime])).toEqual([
      [0, 7],
      [0.017, 7 + 1 / 60],
      [0.033, 7 + 2 / 60],
    ]);
    for (const sample of io.samples) expect(sample.close).toHaveBeenCalledOnce();
  }
);

it('rejects a leading gap that only the whole-file average would admit', async () => {
  io.firstTimestamp = 0.025;
  io.packetStats.mockResolvedValue({ averagePacketRate: 60 });
  const make = io.sample.getMockImplementation()!;
  io.sample.mockImplementation((time: number) => (time < io.firstTimestamp ? null : make(time)));
  const args = fixture();
  args.index.frameRate = 30;
  const owner = await open(args);
  await expect(owner.renderAtTime(0)).rejects.toThrow('Source frame is unavailable.');
  expect(io.render).not.toHaveBeenCalled();
});

it.each([0, NaN, Infinity])(
  'does not admit a leading gap from invalid prefix rate %s',
  async (rate) => {
    io.firstTimestamp = 0.025;
    io.packetStats.mockResolvedValue({ averagePacketRate: rate });
    const make = io.sample.getMockImplementation()!;
    io.sample.mockImplementation((time: number) => (time < io.firstTimestamp ? null : make(time)));
    const args = fixture();
    args.index.frameRate = 30;
    const owner = await open(args);
    await expect(owner.renderAtTime(0)).rejects.toThrow('Source frame is unavailable.');
  }
);

it.each(['error', 'abort'] as const)(
  'retires Main input after leading metadata %s',
  async (failure) => {
    io.firstTimestamp = 0.025;
    const controller = new AbortController();
    const error = new Error('leading-metadata-failed');
    io.packetStats.mockImplementation(async () => {
      if (failure === 'error') throw error;
      controller.abort();
      return { averagePacketRate: 30 };
    });
    const request = open({ ...fixture(), signal: controller.signal });
    if (failure === 'error') await expect(request).rejects.toBe(error);
    else await expect(request).rejects.toMatchObject({ name: 'AbortError' });
    expect(io.inputs[0]!.dispose).toHaveBeenCalledOnce();
    expect(io.render).not.toHaveBeenCalled();
  }
);

it('retains one accounted transition pair for sequential export and releases it at the seam exit', async () => {
  const args = fixture();
  args.transitionFrameRetention = 'transition';
  args.edits = [
    {
      id: 'cut',
      kind: 'cut',
      start: 0.5,
      end: 1,
      requestedStart: 0.5,
      requestedEnd: 1,
      transition: { type: 'dissolve', before: 0.5, after: 0.5 },
    },
  ];
  const owner = await open(args);
  const first = await owner.renderAtTime(0.25);
  const endpoints = io.samples.slice(1);
  expect(endpoints).toHaveLength(2);
  expect(endpoints.every((sample) => sample.close.mock.calls.length === 0)).toBe(true);
  first.release();
  const next = await owner.renderAtTime(0.4);
  expect(io.samples).toHaveLength(4);
  expect(io.render.mock.calls[1]![0].transition.frames).toEqual(
    io.render.mock.calls[0]![0].transition.frames
  );
  next.release();
  const outside = await owner.renderAtTime(1.25);
  for (const sample of endpoints) expect(sample.close).toHaveBeenCalledOnce();
  outside.release();
  owner.dispose();
  for (const sample of io.samples) expect(sample.close).toHaveBeenCalledOnce();
});

it('retains exact advisory transition endpoints across pointer samples and reversal', async () => {
  const args = fixture();
  args.fragmentOffset = 0;
  args.advisorySourceUrl = 'blob:recording';
  args.preparedScene = true;
  args.edits = [
    {
      id: 'cut',
      kind: 'cut',
      start: 0.5,
      end: 1,
      requestedStart: 0.5,
      requestedEnd: 1,
      transition: { type: 'dissolve', before: 0.5, after: 0.5 },
    },
  ];
  const owner = await open(args);
  const first = await owner.renderAtTime(0.25);
  const endpoints = io.render.mock.calls[0]![0].transition.frames;
  first.release();
  (await owner.renderAtTime(0.4)).release();
  (await owner.renderAtTime(0.25, new AbortController().signal)).release();
  expect(
    io.render.mock.calls.slice(1).every(([frame]) => frame.transition.frames === endpoints)
  ).toBe(true);
  expect(endpoints.left.close).not.toHaveBeenCalled();
  expect(endpoints.right.close).not.toHaveBeenCalled();
  (await owner.renderAtTime(1.25)).release();
  expect(endpoints.left.close).toHaveBeenCalledOnce();
  expect(endpoints.right.close).toHaveBeenCalledOnce();
});

it('holds export transition sources until an interrupted render settles', async () => {
  const args = fixture();
  args.transitionFrameRetention = 'transition';
  args.edits = [
    {
      id: 'cut',
      kind: 'cut',
      start: 0.5,
      end: 1,
      requestedStart: 0.5,
      requestedEnd: 1,
      transition: { type: 'dissolve', before: 0.5, after: 0.5 },
    },
  ];
  const entered = Promise.withResolvers<void>();
  const pending = Promise.withResolvers<void>();
  io.render.mockImplementationOnce(() => {
    entered.resolve();
    return pending.promise;
  });
  const owner = await open(args);
  const rendering = owner.renderAtTime(0.25);
  const rejected = expect(rendering).rejects.toThrow();
  await entered.promise;
  owner.dispose();
  expect(io.samples).toHaveLength(3);
  for (const sample of io.samples) expect(sample.close).not.toHaveBeenCalled();
  pending.resolve();
  await rejected;
  for (const sample of io.samples) expect(sample.close).toHaveBeenCalledOnce();
});

it('streams the ordinary export schedule through one decoder without random per-frame reads', async () => {
  const args = fixture();
  args.plannedMainTimes = function* () {
    yield 0;
    yield 0.5;
    yield 1;
  };
  const closed = Promise.withResolvers<void>();
  io.streamClosed.mockImplementationOnce(() => closed.resolve());
  const owner = await open(args);
  for (const time of [0, 0.5, 1]) {
    const frame = await owner.renderAtTime(time);
    frame.release();
  }
  expect(io.stream).toHaveBeenCalledOnce();
  expect(io.single).not.toHaveBeenCalled();
  expect(io.render.mock.calls.map(([frame]) => frame.source.timestamp)).toEqual([0, 0.5, 1]);
  owner.dispose();
  await closed.promise;
  for (const sample of io.samples) expect(sample.close).toHaveBeenCalledOnce();
});

it('keeps the common outer fade plan in a sparse hover composition', async () => {
  const settings = createNewWorkspacePresentationSettings();
  const planned = planReviewPresentationSequence({
    settings,
    mainDuration: 3,
    fragmentOffset: 0,
    includeBookends: true,
    rate: { numerator: 30, denominator: 1 },
  });
  if (!planned.ok) throw new Error('Expected a valid fade plan');
  const main = await open({ ...fixture(), fragmentOffset: 0, outerFadePlan: planned.plan });
  const frame = await main.renderAtTime(0.1);
  expect(io.prepare.mock.calls.at(-1)![0]).toMatchObject({ outerFadePlan: planned.plan });
  frame.release();
});

it.each(['success', 'reject', 'abort', 'camera-frame-throw'] as const)(
  'borrows GPU camera VideoFrame and orientation and closes all frames on %s',
  async (outcome) => {
    vi.stubGlobal('VideoFrame', class {});
    const mainRaw = { close: vi.fn() };
    const cameraRaw = { close: vi.fn() };
    const mainSample = {
      timestamp: 1,
      format: 'RGBA',
      draw: vi.fn(),
      close: vi.fn(),
      allocationSize: () => 4096,
      toVideoFrame: vi.fn(() => mainRaw),
      rotation: 0,
      flip: false,
    };
    const cameraSample = {
      timestamp: 0.5,
      format: 'RGBA',
      draw: vi.fn(),
      close: vi.fn(),
      allocationSize: () => 2048,
      toVideoFrame: vi.fn(() => {
        if (outcome === 'camera-frame-throw') throw new Error('camera-video-frame-failed');
        return cameraRaw;
      }),
      rotation: 270,
      flip: true,
    };
    io.sample.mockResolvedValueOnce(mainSample).mockResolvedValueOnce(cameraSample);
    const args = {
      ...fixture(),
      renderer: 'gpu' as const,
    };
    args.effective.webcam = createQuickEditWebcam(
      'project-asset:camera',
      { width: 64, height: 36 },
      { width: 64, height: 36 }
    );
    args.effective.webcam.offsetSeconds = 0.5;
    let complete!: () => void;
    if (outcome === 'reject') {
      io.render.mockRejectedValueOnce(new Error('gpu-render-failed'));
    } else if (outcome === 'abort') {
      io.render.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            complete = resolve;
          })
      );
    }
    const owner = await open(args);
    if (outcome === 'success') {
      const frame = await owner.render(candidate(1));
      const rendered = io.render.mock.calls[0]![0];
      expect(rendered.source.videoFrame()).toBe(mainRaw);
      expect(rendered.camera.drawable.videoFrame()).toBe(cameraRaw);
      expect(rendered.camera.drawable.orientation).toEqual({ rotation: 270, flip: true });
      expect(mainRaw.close).toHaveBeenCalledOnce();
      expect(cameraRaw.close).toHaveBeenCalledOnce();
      expect(mainSample.close).toHaveBeenCalledOnce();
      expect(cameraSample.close).toHaveBeenCalledOnce();
      frame.release();
      return;
    }
    if (outcome === 'abort') {
      const pending = owner.render(candidate(1));
      await vi.waitFor(() => expect(io.render).toHaveBeenCalledOnce());
      const rendered = io.render.mock.calls[0]![0];
      expect(rendered.camera.drawable.videoFrame()).toBe(cameraRaw);
      expect(rendered.camera.drawable.orientation).toEqual({ rotation: 270, flip: true });
      owner.dispose();
      expect(cameraRaw.close).not.toHaveBeenCalled();
      expect(mainRaw.close).not.toHaveBeenCalled();
      complete();
      await expect(pending).rejects.toThrow();
      expect(cameraRaw.close).toHaveBeenCalledOnce();
      expect(mainRaw.close).toHaveBeenCalledOnce();
      expect(mainSample.close).toHaveBeenCalledOnce();
      expect(cameraSample.close).toHaveBeenCalledOnce();
      return;
    }
    await expect(owner.render(candidate(1))).rejects.toThrow(
      outcome === 'reject' ? 'gpu-render-failed' : 'camera-video-frame-failed'
    );
    expect(mainRaw.close).toHaveBeenCalledOnce();
    if (outcome === 'reject') expect(cameraRaw.close).toHaveBeenCalledOnce();
    else expect(cameraRaw.close).not.toHaveBeenCalled();
    expect(mainSample.close).toHaveBeenCalledOnce();
    expect(cameraSample.close).toHaveBeenCalledOnce();
  }
);

it('decodes the persisted original frame throughout inserted time, including an EOF hold', async () => {
  const args = fixture();
  args.edits = [
    {
      id: 'hold',
      kind: 'freeze',
      start: 1,
      end: 1,
      requestedStart: 1,
      requestedEnd: 1,
      duration: 2,
      frameTime: 0.98,
      frameDuration: 0.04,
    },
    {
      id: 'eof',
      kind: 'freeze',
      start: 3,
      end: 3,
      requestedStart: 3,
      requestedEnd: 3,
      duration: 2,
      frameTime: 2.96,
      frameDuration: 0.04,
    },
  ];
  const owner = await open(args);
  for (const time of [1, 2, 2.99, 3, 5, 6.99]) {
    const frame = await owner.renderAtTime(time);
    frame.release();
  }
  expect(io.times).toEqual([0.98, 0.98, 0.98, 1, 2.96, 2.96]);
});

type RenderAtTimeOptions = { output?: 'canvas2d' | 'gpu-surface' };
type RenderAtTimeWithOutput = (
  localTime: number,
  signal?: AbortSignal,
  options?: RenderAtTimeOptions
) => Promise<{
  canvas: HTMLCanvasElement;
  context?: CanvasRenderingContext2D;
  outputKind?: 'gpu-surface' | 'canvas2d';
  release(): void;
}>;

function renderAtTimeWithOutput(
  owner: Awaited<ReturnType<typeof createReviewPresentationMain>>,
  localTime: number,
  options?: RenderAtTimeOptions,
  signal?: AbortSignal
) {
  return (owner.renderAtTime as unknown as RenderAtTimeWithOutput)(localTime, signal, options);
}

type GpuPresentationAcquireOutput = (
  size: { width: number; height: number },
  renderer: import('../../features/video/composition/canvas/gpu-preview').GpuPreviewRenderer
) => import('./preview-render-resources').PreviewGpuCanvasLease;

function createGpuPresentationBackend() {
  const surfaces: Array<{
    canvas: HTMLCanvasElement;
    present: ReturnType<typeof vi.fn>;
    releaseImage: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
  }> = [];
  const backend = {
    allocatedBytes: 0,
    render:
      vi.fn<
        import('../../features/video/composition/canvas/gpu-preview').GpuPreviewRenderer['render']
      >(),
    dispose: vi.fn(),
    createSurface: vi.fn((canvas: HTMLCanvasElement) => {
      const surface = {
        canvas,
        present: vi.fn(async () => undefined),
        releaseImage: vi.fn(),
        dispose: vi.fn(),
      };
      surfaces.push(surface);
      return surface;
    }),
  } satisfies import('../../features/video/composition/canvas/gpu-preview').GpuPreviewRenderer;
  return { backend, surfaces };
}

function gpuPresentationSurfaceLease(
  acquireOutput: GpuPresentationAcquireOutput,
  backend: import('../../features/video/composition/canvas/gpu-preview').GpuPreviewRenderer,
  onRelease?: () => void
) {
  const lease = acquireOutput({ width: 64, height: 36 }, backend);
  return {
    canvas: lease.canvas,
    outputKind: 'gpu-surface' as const,
    isRetiredProvider: () => false,
    retainedProviderBytes: () => 0,
    release: vi.fn(() => {
      onRelease?.();
      lease.release();
    }),
  };
}

it('renders direct gpu-surface export frames with full quality and single-front ownership', async () => {
  const released = vi.fn();
  const gpu = createGpuPresentationBackend();
  io.renderPresentation.mockImplementation(
    (_frame: unknown, acquireOutput: GpuPresentationAcquireOutput) =>
      gpuPresentationSurfaceLease(acquireOutput, gpu.backend, released)
  );
  const owner = await open({
    ...fixture(),
    renderer: 'gpu',
    preparedScene: true,
  });
  const frame = await renderAtTimeWithOutput(owner, 0, { output: 'gpu-surface' });
  expect(io.renderPresentation).toHaveBeenCalledOnce();
  expect(io.render).not.toHaveBeenCalled();
  expect(frame.outputKind).toBe('gpu-surface');
  expect(frame.canvas.width).toBe(64);
  expect(frame.context).toBeUndefined();
  const renderedFrame = io.renderPresentation.mock.calls[0]![0];
  expect(renderedFrame.playback).toBeFalsy();
  expect(renderedFrame.effectPixelLimit).toBeUndefined();
  expect(io.allocations.at(-1)?.publication.outputKind).toBe('gpu-surface');
  await expect(renderAtTimeWithOutput(owner, 0.5, { output: 'gpu-surface' })).rejects.toThrow(
    'unavailable'
  );
  frame.release();
  expect(released).toHaveBeenCalledOnce();
  const next = await renderAtTimeWithOutput(owner, 0.5, { output: 'gpu-surface' });
  expect(next.outputKind).toBe('gpu-surface');
  expect(next.canvas).toBe(frame.canvas);
  next.release();
  expect(released).toHaveBeenCalledTimes(2);
  expect(gpu.backend.createSurface).toHaveBeenCalledOnce();
  expect(gpu.surfaces[0]!.releaseImage).toHaveBeenCalledTimes(2);
  owner.dispose();
  expect(io.rendererDispose).toHaveBeenCalledOnce();
  expect(gpu.surfaces[0]!.dispose).toHaveBeenCalledOnce();
  expect(frame.canvas.remove).toHaveBeenCalledOnce();
});

it('defers retire until an active direct gpu-surface lease is released after abort or dispose', async () => {
  const controller = new AbortController();
  const released = vi.fn();
  const gpu = createGpuPresentationBackend();
  io.renderPresentation.mockImplementationOnce(
    (_frame: unknown, acquireOutput: GpuPresentationAcquireOutput) =>
      gpuPresentationSurfaceLease(acquireOutput, gpu.backend, released)
  );
  const owner = await open({
    ...fixture(),
    renderer: 'gpu',
    preparedScene: true,
    signal: controller.signal,
  });
  const frame = await renderAtTimeWithOutput(owner, 0, { output: 'gpu-surface' });
  expect(frame.outputKind).toBe('gpu-surface');
  controller.abort();
  expect(io.rendererDispose).not.toHaveBeenCalled();
  expect(io.inputs[0]!.dispose).not.toHaveBeenCalled();
  expect(gpu.surfaces[0]!.dispose).not.toHaveBeenCalled();
  expect(frame.canvas.remove).not.toHaveBeenCalled();
  expect(frame.canvas.width).toBe(64);
  frame.release();
  frame.release();
  expect(released).toHaveBeenCalledOnce();
  expect(gpu.surfaces[0]!.releaseImage).toHaveBeenCalledOnce();
  expect(gpu.surfaces[0]!.dispose).toHaveBeenCalledOnce();
  expect(frame.canvas.remove).toHaveBeenCalledOnce();
  expect(io.rendererDispose).toHaveBeenCalledOnce();
  expect(io.inputs[0]!.dispose).toHaveBeenCalledOnce();
});

it.each(['abort', 'error'] as const)(
  'releases direct gpu-surface work and retires cleanly on %s during renderPresentation',
  async (outcome) => {
    const controller = new AbortController();
    const entered = Promise.withResolvers<void>();
    const pending = Promise.withResolvers<void>();
    const released = vi.fn();
    const gpu = createGpuPresentationBackend();
    io.renderPresentation.mockImplementationOnce(
      async (_frame: unknown, acquireOutput: GpuPresentationAcquireOutput) => {
        if (outcome === 'error') throw new Error('gpu-compose-failed');
        const leased = gpuPresentationSurfaceLease(acquireOutput, gpu.backend, released);
        entered.resolve();
        await pending.promise;
        return leased;
      }
    );
    const owner = await open({
      ...fixture(),
      renderer: 'gpu',
      preparedScene: true,
      signal: controller.signal,
    });
    if (outcome === 'error') {
      await expect(renderAtTimeWithOutput(owner, 0, { output: 'gpu-surface' })).rejects.toThrow(
        'gpu-compose-failed'
      );
      expect(io.renderPresentation).toHaveBeenCalledOnce();
      expect(io.samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
      owner.dispose();
      expect(io.rendererDispose).toHaveBeenCalledOnce();
      expect(io.inputs[0]!.dispose).toHaveBeenCalledOnce();
      return;
    }
    const rendering = renderAtTimeWithOutput(owner, 0, { output: 'gpu-surface' });
    const rejected = expect(rendering).rejects.toMatchObject({ name: 'AbortError' });
    await entered.promise;
    controller.abort();
    expect(released).not.toHaveBeenCalled();
    expect(gpu.surfaces[0]!.dispose).not.toHaveBeenCalled();
    expect(io.rendererDispose).not.toHaveBeenCalled();
    expect(io.inputs[0]!.dispose).not.toHaveBeenCalled();
    expect(io.samples.every((sample) => sample.close.mock.calls.length === 0)).toBe(true);
    pending.resolve();
    await rejected;
    expect(io.renderPresentation).toHaveBeenCalledOnce();
    expect(released).toHaveBeenCalledOnce();
    expect(gpu.surfaces[0]!.releaseImage).toHaveBeenCalledOnce();
    expect(gpu.surfaces[0]!.dispose).toHaveBeenCalledOnce();
    expect(gpu.surfaces[0]!.canvas.remove).toHaveBeenCalledOnce();
    expect(io.rendererDispose).toHaveBeenCalledOnce();
    expect(io.inputs[0]!.dispose).toHaveBeenCalledOnce();
    expect(io.samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
  }
);

it('falls back transparently from gpu-surface to canvas2d on mid-export device loss', async () => {
  const gpu = createGpuPresentationBackend();
  io.renderPresentation.mockImplementationOnce(
    (_frame: unknown, acquireOutput: GpuPresentationAcquireOutput) =>
      gpuPresentationSurfaceLease(acquireOutput, gpu.backend)
  );
  const owner = await open({
    ...fixture(),
    renderer: 'gpu',
    preparedScene: true,
  });
  const first = await renderAtTimeWithOutput(owner, 0, { output: 'gpu-surface' });
  expect(first.outputKind).toBe('gpu-surface');
  first.release();
  const second = await renderAtTimeWithOutput(owner, 0.5, { output: 'gpu-surface' });
  expect(second.outputKind).toBe('canvas2d');
  expect(second.context).toBeDefined();
  second.release();
  const third = await renderAtTimeWithOutput(owner, 1, { output: 'gpu-surface' });
  expect(third.outputKind).toBe('canvas2d');
  expect(third.context).toBeDefined();
  third.release();
  expect(io.renderPresentation).toHaveBeenCalledTimes(3);
  expect(io.render).not.toHaveBeenCalled();
  expect(io.samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
  owner.dispose();
  expect(gpu.surfaces[0]!.releaseImage).toHaveBeenCalledOnce();
  expect(gpu.surfaces[0]!.dispose).toHaveBeenCalledOnce();
  expect(first.canvas.remove).toHaveBeenCalledOnce();
  expect(
    io.canvases
      .filter((canvas) => canvas !== first.canvas)
      .every((canvas) => canvas.width === 0 && canvas.height === 0)
  ).toBe(true);
});

it('keeps exportEnhancer on the canvas2d path even when direct gpu-surface output is requested', async () => {
  const enhancer = { withEnhancedRegion: vi.fn(), dispose: vi.fn(async () => undefined) };
  const owner = await open({
    ...fixture(),
    renderer: 'gpu',
    exportEnhancer: enhancer,
  });
  const frame = await renderAtTimeWithOutput(owner, 0, { output: 'gpu-surface' });
  expect(io.render).toHaveBeenCalledOnce();
  expect(io.render).toHaveBeenCalledWith(expect.objectContaining({ exportEnhancer: enhancer }));
  expect(io.renderPresentation).not.toHaveBeenCalled();
  expect(frame.context).toBeDefined();
  expect(io.allocations.at(-1)?.publication.outputKind).not.toBe('gpu-surface');
  frame.release();
  owner.dispose();
  expect(enhancer.dispose).not.toHaveBeenCalled();
});

it('passes scene revision, deduplicates recordingHistory reads, and invalidates on change', async () => {
  const args = fixture();
  const unchangedKeys: Array<NonNullable<ReviewPresentationMainInput['keyCues']>[number]> = [];
  const changedKeys: Array<NonNullable<ReviewPresentationMainInput['keyCues']>[number]> = [];
  const unchangedClicks: Array<NonNullable<ReviewPresentationMainInput['clickCues']>[number]> = [];
  let callIndex = 0;
  const recordingHistory = {
    read: vi.fn(
      async (
        _source: number,
        _result: number,
        _output: { width: number; height: number; frameDuration: number },
        _signal?: AbortSignal
      ) => {
        const index = callIndex++;
        return {
          telemetry: {
            recordingId: 'recording',
            createdAt: 1,
            updatedAt: 1,
            captureMode: null,
            viewport: null,
            cursorTrack: null,
            actionEvents: [],
            signals: [],
          },
          effective: args.effective,
          keyCues: index >= 3 ? changedKeys : unchangedKeys,
          clickCues: unchangedClicks,
        };
      }
    ),
    dispose: vi.fn(),
  };
  const gpu = createGpuPresentationBackend();
  io.renderPresentation.mockImplementation(
    (_frame: unknown, acquireOutput: GpuPresentationAcquireOutput) =>
      gpuPresentationSurfaceLease(acquireOutput, gpu.backend)
  );
  const owner = await open({
    ...args,
    renderer: 'gpu',
    preparedScene: true,
    recordingHistory,
  });
  for (const time of [0, 0.5, 1]) {
    const frame = await renderAtTimeWithOutput(owner, time, { output: 'gpu-surface' });
    frame.release();
  }
  const scene0 = io.prepare.mock.calls[0]?.[0];
  const rev0 = io.prepare.mock.calls[0]?.[3];
  const scene1 = io.prepare.mock.calls[1]?.[0];
  const rev1 = io.prepare.mock.calls[1]?.[3];
  const scene2 = io.prepare.mock.calls[2]?.[0];
  const rev2 = io.prepare.mock.calls[2]?.[3];
  expect(rev0).toBe(scene0);
  expect(rev1).toBe(scene0);
  expect(scene1).toBe(scene0);
  expect(scene2).not.toBe(scene0);
  expect(rev2).toBe(scene2);
  expect(
    io.renderPresentation.mock.calls.every(([frame]) => frame.recordingHistoryPrepared === true)
  ).toBe(true);
  owner.dispose();

  // Prove with the real renderer that recordingHistory.read is not called twice per export frame.
  io.realRenderer = true;
  callIndex = 0;
  recordingHistory.read.mockClear();
  const realOwner = await open({
    ...fixture(),
    recordingHistory,
  });
  for (const time of [0, 0.5]) {
    const frame = await realOwner.renderAtTime(time);
    frame.release();
  }
  expect(recordingHistory.read).toHaveBeenCalledTimes(3);
  realOwner.dispose();
});

type RenderCandidateOptions = {
  heldMainLocalTime?: number;
  cameraEndpoint?: true;
  output?: 'canvas2d' | 'gpu-surface';
};
type RenderCandidateWithOutput = (
  item: PresentationCandidate,
  options?: RenderCandidateOptions
) => Promise<{
  canvas: HTMLCanvasElement;
  context?: CanvasRenderingContext2D;
  outputKind?: 'gpu-surface' | 'canvas2d';
  release(): void;
}>;

function renderCandidateWithOutput(
  owner: Awaited<ReturnType<typeof createReviewPresentationMain>>,
  item: PresentationCandidate,
  options?: RenderCandidateOptions
) {
  return (owner.render as unknown as RenderCandidateWithOutput)(item, options);
}

it('renders presentation main candidates directly to gpu-surface with reuse and deferred retire', async () => {
  const controller = new AbortController();
  const released = vi.fn();
  const gpu = createGpuPresentationBackend();
  io.renderPresentation.mockImplementation(
    (_frame: unknown, acquireOutput: GpuPresentationAcquireOutput) =>
      gpuPresentationSurfaceLease(acquireOutput, gpu.backend, released)
  );
  const owner = await open({
    ...fixture(),
    renderer: 'gpu',
    preparedScene: true,
    signal: controller.signal,
  });
  const first = await renderCandidateWithOutput(owner, candidate(0), { output: 'gpu-surface' });
  expect(io.renderPresentation).toHaveBeenCalledOnce();
  expect(io.render).not.toHaveBeenCalled();
  expect(first.outputKind).toBe('gpu-surface');
  expect(first.canvas.width).toBe(64);
  expect(first.context).toBeUndefined();
  const renderedFrame = io.renderPresentation.mock.calls[0]![0];
  expect(renderedFrame.playback).toBeFalsy();
  expect(renderedFrame.effectPixelLimit).toBeUndefined();
  expect(io.allocations.at(-1)?.publication.outputKind).toBe('gpu-surface');
  await expect(
    renderCandidateWithOutput(owner, candidate(0.5), { output: 'gpu-surface' })
  ).rejects.toThrow('unavailable');
  first.release();
  expect(released).toHaveBeenCalledOnce();

  const second = await renderCandidateWithOutput(owner, candidate(0.5), { output: 'gpu-surface' });
  expect(second.outputKind).toBe('gpu-surface');
  expect(second.canvas).toBe(first.canvas);
  expect(gpu.backend.createSurface).toHaveBeenCalledOnce();

  controller.abort();
  expect(io.rendererDispose).not.toHaveBeenCalled();
  expect(io.inputs[0]!.dispose).not.toHaveBeenCalled();
  expect(gpu.surfaces[0]!.dispose).not.toHaveBeenCalled();
  expect(second.canvas.width).toBe(64);

  second.release();
  second.release();
  expect(released).toHaveBeenCalledTimes(2);
  expect(gpu.surfaces[0]!.releaseImage).toHaveBeenCalledTimes(2);
  expect(gpu.surfaces[0]!.dispose).toHaveBeenCalledOnce();
  expect(second.canvas.remove).toHaveBeenCalledOnce();
  expect(io.rendererDispose).toHaveBeenCalledOnce();
  expect(io.inputs[0]!.dispose).toHaveBeenCalledOnce();
});

it('routes presentation main cut transitions to gpu-surface and keeps strict endpoint refusal', async () => {
  const cutEdits: ReviewPresentationMainInput['edits'] = [
    {
      id: 'cut',
      kind: 'cut',
      start: 0.5,
      end: 1,
      requestedStart: 0.5,
      requestedEnd: 1,
      transition: { type: 'dissolve', before: 0.5, after: 0.5 },
    },
  ];
  const gpu = createGpuPresentationBackend();
  io.renderPresentation.mockImplementation(
    (_frame: unknown, acquireOutput: GpuPresentationAcquireOutput) =>
      gpuPresentationSurfaceLease(acquireOutput, gpu.backend)
  );
  const owner = await open({
    ...fixture(),
    edits: cutEdits,
    renderer: 'gpu',
    preparedScene: true,
  });
  const frame = await renderCandidateWithOutput(owner, candidate(0.25), { output: 'gpu-surface' });
  expect(io.renderPresentation).toHaveBeenCalledOnce();
  expect(io.renderPresentation.mock.calls[0]![0]).toEqual(
    expect.objectContaining({
      resultTime: 7.25,
      transition: expect.objectContaining({ frames: expect.any(Object) }),
    })
  );
  expect(io.render).not.toHaveBeenCalled();
  expect(frame.outputKind).toBe('gpu-surface');
  expect(frame.context).toBeUndefined();
  expect(io.samples).toHaveLength(3);
  expect(io.single).toHaveBeenCalledWith(0.499);
  expect(io.samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
  frame.release();
  owner.dispose();

  // Strict failure for unavailable transition endpoint frames must remain unchanged.
  io.samples.length = 0;
  io.renderPresentation.mockClear();
  io.render.mockClear();
  const baseSample = io.sample.getMockImplementation()!;
  io.sample.mockImplementation(async (time: number) =>
    time === 0.499 || time === 0 ? null : baseSample(time)
  );
  const strictOwner = await open({
    ...fixture(),
    edits: cutEdits,
    renderer: 'gpu',
    preparedScene: true,
  });
  await expect(
    renderCandidateWithOutput(strictOwner, candidate(0.25), { output: 'gpu-surface' })
  ).rejects.toMatchObject({
    name: 'QuickEditExportUnavailable',
    reasons: ['transition-frames'],
  });
  expect(io.renderPresentation).not.toHaveBeenCalled();
  expect(io.render).not.toHaveBeenCalled();
  expect(io.samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
  strictOwner.dispose();
});

it.each(['exportEnhancer', 'legacy', 'cameraEndpoint', 'default'] as const)(
  'keeps noneligible presentation main renders on canvas2d: %s',
  async (mode) => {
    const enhancer = { withEnhancedRegion: vi.fn(), dispose: vi.fn(async () => undefined) };
    const owner = await open({
      ...fixture(),
      renderer: mode === 'legacy' ? 'legacy' : 'gpu',
      ...(mode === 'exportEnhancer' ? { exportEnhancer: enhancer } : { preparedScene: true }),
    });
    const frame =
      mode === 'default'
        ? await renderCandidateWithOutput(owner, candidate(0))
        : await renderCandidateWithOutput(owner, candidate(0), {
            output: 'gpu-surface',
            ...(mode === 'cameraEndpoint' ? { cameraEndpoint: true } : {}),
          });
    expect(io.render).toHaveBeenCalledOnce();
    if (mode === 'exportEnhancer')
      expect(io.render).toHaveBeenCalledWith(expect.objectContaining({ exportEnhancer: enhancer }));
    expect(io.renderPresentation).not.toHaveBeenCalled();
    expect(frame.context).toBeDefined();
    expect(io.allocations.at(-1)?.publication.outputKind).not.toBe('gpu-surface');
    frame.release();
    owner.dispose();
    if (mode === 'exportEnhancer') expect(enhancer.dispose).not.toHaveBeenCalled();
  }
);

it('falls back from gpu-surface to canvas2d on device loss during presentation main render', async () => {
  const gpu = createGpuPresentationBackend();
  io.renderPresentation.mockImplementationOnce(
    (_frame: unknown, acquireOutput: GpuPresentationAcquireOutput) =>
      gpuPresentationSurfaceLease(acquireOutput, gpu.backend)
  );
  const owner = await open({
    ...fixture(),
    renderer: 'gpu',
    preparedScene: true,
  });
  const first = await renderCandidateWithOutput(owner, candidate(0), { output: 'gpu-surface' });
  expect(first.outputKind).toBe('gpu-surface');
  first.release();
  const second = await renderCandidateWithOutput(owner, candidate(0.5), { output: 'gpu-surface' });
  expect(second.outputKind).toBe('canvas2d');
  expect(second.context).toBeDefined();
  second.release();
  expect(io.renderPresentation).toHaveBeenCalledTimes(2);
  expect(io.render).not.toHaveBeenCalled();
  expect(io.samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
  owner.dispose();
  expect(gpu.surfaces[0]!.releaseImage).toHaveBeenCalledOnce();
  expect(gpu.surfaces[0]!.dispose).toHaveBeenCalledOnce();
  expect(first.canvas.remove).toHaveBeenCalledOnce();
});

async function flushMainPipelineMicrotasks() {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

type PipelineMainInput = ReviewPresentationMainInput & {
  maximumLeasedFrames?: 1 | 2;
};

it('leases two mixed gpu-surface and canvas2d fallback frames, refuses third, defers retire', async () => {
  const gpu = createGpuPresentationBackend();
  io.renderPresentation.mockImplementationOnce(
    (_frame: unknown, acquireOutput: GpuPresentationAcquireOutput) =>
      gpuPresentationSurfaceLease(acquireOutput, gpu.backend)
  );
  const input: PipelineMainInput = {
    ...fixture(),
    renderer: 'gpu',
    preparedScene: true,
    maximumLeasedFrames: 2,
  };
  const owner = await open(input);

  const first = await renderCandidateWithOutput(owner, candidate(0), { output: 'gpu-surface' });
  expect(first.outputKind).toBe('gpu-surface');
  expect(first.context).toBeUndefined();

  // Hold first (gpu-surface) while rendering second (device-failed -> canvas2d fallback).
  const second = await renderCandidateWithOutput(owner, candidate(0.5), { output: 'gpu-surface' });
  expect(second.outputKind).toBe('canvas2d');
  expect(second.context).toBeDefined();

  // A third simultaneous lease must be refused while two outputs are active.
  await expect(
    renderCandidateWithOutput(owner, candidate(1), { output: 'gpu-surface' })
  ).rejects.toThrow('unavailable');

  owner.dispose();
  expect(io.rendererDispose).not.toHaveBeenCalled();
  expect(io.inputs[0]!.dispose).not.toHaveBeenCalled();
  expect(gpu.surfaces[0]!.dispose).not.toHaveBeenCalled();

  first.release();
  // Retire must stay deferred while the fallback canvas2d lease is still active.
  expect(io.rendererDispose).not.toHaveBeenCalled();
  expect(io.inputs[0]!.dispose).not.toHaveBeenCalled();

  second.release();
  second.release();
  expect(gpu.surfaces[0]!.releaseImage).toHaveBeenCalledOnce();
  expect(gpu.surfaces[0]!.dispose).toHaveBeenCalledOnce();
  expect(first.canvas.remove).toHaveBeenCalledOnce();
  expect(io.rendererDispose).toHaveBeenCalledOnce();
  expect(io.inputs[0]!.dispose).toHaveBeenCalledOnce();
});

it('starts full-quality prepareFrameInputs during export decode and releases on decode error', async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  const gpu = createGpuPresentationBackend();
  io.renderPresentation.mockImplementation(
    (_frame: unknown, acquireOutput: GpuPresentationAcquireOutput) =>
      gpuPresentationSurfaceLease(acquireOutput, gpu.backend)
  );

  const scopeRelease1 = vi.fn();
  const scope1 = { ready: Promise.resolve(), release: scopeRelease1 };
  const scopeRelease2 = vi.fn();
  const scope2 = { ready: Promise.resolve(), release: scopeRelease2 };
  io.prepareFrameInputs.mockReturnValueOnce(scope1).mockReturnValueOnce(scope2);

  const decodeEntered = Promise.withResolvers<void>();
  const decodeGate = Promise.withResolvers<void>();
  const baseSample = io.sample.getMockImplementation()!;
  io.sample
    .mockImplementationOnce(async (time: number) => {
      decodeEntered.resolve();
      await decodeGate.promise;
      return baseSample(time);
    })
    .mockImplementationOnce(async () => {
      throw new Error('export-decode-failed');
    });

  const owner = await open({
    ...fixture(),
    renderer: 'gpu',
    preparedScene: true,
  });

  let preparedDuringDecode = false;
  try {
    const pending = renderAtTimeWithOutput(owner, 0.5, { output: 'gpu-surface' });
    await decodeEntered.promise;
    await flushMainPipelineMicrotasks();
    preparedDuringDecode = io.prepareFrameInputs.mock.calls.length === 1;
    decodeGate.resolve();
    const frame = await pending;
    frame.release();

    await expect(renderAtTimeWithOutput(owner, 1, { output: 'gpu-surface' })).rejects.toThrow(
      'export-decode-failed'
    );
    await flushMainPipelineMicrotasks();
  } finally {
    decodeGate.resolve();
    owner.dispose();
    process.off('unhandledRejection', onUnhandled);
  }

  expect(preparedDuringDecode).toBe(true);
  expect(io.prepareFrameInputs).toHaveBeenNthCalledWith(
    1,
    expect.anything(),
    expect.objectContaining({ resultTime: 7.5, firstUse: 7.5 }),
    expect.any(AbortSignal)
  );
  const firstPrepArg = io.prepareFrameInputs.mock.calls[0]?.[1] as
    | Record<string, unknown>
    | undefined;
  expect(firstPrepArg?.['effectPixelLimit']).toBeUndefined();
  expect(firstPrepArg?.['playback']).toBeFalsy();
  const renderedFrame = io.renderPresentation.mock.calls[0]?.[0] as
    | Record<string, unknown>
    | undefined;
  expect(renderedFrame?.['annotationInputs']).toBe(scope1);
  expect(renderedFrame?.['effectPixelLimit']).toBeUndefined();
  expect(renderedFrame?.['playback']).toBeFalsy();
  expect(scopeRelease1).toHaveBeenCalledOnce();
  expect(scopeRelease2).toHaveBeenCalledOnce();
  expect(unhandled).toEqual([]);
});

it.each(['exportEnhancer', 'unprepared'] as const)(
  'skips export prepareFrameInputs overlap when %s is active',
  async (mode) => {
    const enhancer = { withEnhancedRegion: vi.fn(), dispose: vi.fn(async () => undefined) };
    const scope = { ready: Promise.resolve(), release: vi.fn() };
    io.prepareFrameInputs.mockReturnValue(scope);

    const owner = await open({
      ...fixture(),
      renderer: 'gpu',
      ...(mode === 'exportEnhancer' ? { exportEnhancer: enhancer } : { preparedScene: false }),
    });
    try {
      const frame = await owner.renderAtTime(0.5);
      frame.release();
    } finally {
      owner.dispose();
    }

    expect(io.prepareFrameInputs).not.toHaveBeenCalled();
    expect(scope.release).not.toHaveBeenCalled();
  }
);

it.each(['decode-error', 'decode-error-release-rejects', 'abort'] as const)(
  'awaits strict export annotationInputs retirement before settling or retiring on %s',
  async (scenario) => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    const controller = new AbortController();
    const readyGate = Promise.withResolvers<void>();
    const releaseEntered = Promise.withResolvers<void>();
    const releaseGate = Promise.withResolvers<void>();
    const scopeRelease = vi.fn(() => {
      releaseEntered.resolve();
      return releaseGate.promise;
    });
    io.prepareFrameInputs.mockReturnValueOnce({
      ready: readyGate.promise,
      release: scopeRelease,
    });

    const decodeEntered = Promise.withResolvers<void>();
    const decodeGate = Promise.withResolvers<void>();
    const baseSample = io.sample.getMockImplementation()!;
    io.sample.mockImplementationOnce(async (time: number) => {
      decodeEntered.resolve();
      await decodeGate.promise;
      if (scenario === 'abort') return baseSample(time);
      throw new Error('export-decode-failed');
    });

    const owner = await open({
      ...fixture(),
      renderer: 'gpu',
      preparedScene: true,
      signal: controller.signal,
    });

    let settled = false;
    try {
      const pending = renderAtTimeWithOutput(owner, 0.5, { output: 'gpu-surface' });
      const observed = pending.then(
        () => {
          settled = true;
        },
        (reason) => {
          settled = true;
          throw reason;
        }
      );
      void observed.catch(() => undefined);

      await decodeEntered.promise;
      expect(io.prepareFrameInputs).toHaveBeenCalledOnce();

      if (scenario === 'abort') controller.abort();
      decodeGate.resolve();

      await releaseEntered.promise;
      if (scenario !== 'abort') owner.dispose();
      readyGate.reject(new Error('annotation-ready-aborted'));
      await flushMainPipelineMicrotasks();

      expect(settled).toBe(false);
      expect(scopeRelease).toHaveBeenCalledOnce();
      expect(io.rendererDispose).not.toHaveBeenCalled();
      expect(io.inputs[0]!.dispose).not.toHaveBeenCalled();
      expect(io.renderPresentation).not.toHaveBeenCalled();
      expect(io.render).not.toHaveBeenCalled();

      if (scenario === 'decode-error-release-rejects') {
        releaseGate.reject(new Error('annotation-release-failed'));
      } else {
        releaseGate.resolve();
      }

      if (scenario === 'abort') {
        await expect(observed).rejects.toMatchObject({ name: 'AbortError' });
      } else {
        await expect(observed).rejects.toThrow('export-decode-failed');
      }
      await flushMainPipelineMicrotasks();
    } finally {
      decodeGate.resolve();
      releaseGate.resolve();
      readyGate.resolve();
      owner.dispose();
      process.off('unhandledRejection', onUnhandled);
    }

    expect(scopeRelease).toHaveBeenCalledOnce();
    expect(io.rendererDispose).toHaveBeenCalledOnce();
    expect(io.inputs[0]!.dispose).toHaveBeenCalledOnce();
    expect(io.samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
    expect(unhandled).toEqual([]);
  }
);

it('awaits strict export annotationInputs retirement and releases unpublished gpu-surface on abort', async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  const controller = new AbortController();
  const outputReleased = vi.fn();
  const gpu = createGpuPresentationBackend();
  io.renderPresentation.mockImplementationOnce(
    (_frame: unknown, acquireOutput: GpuPresentationAcquireOutput) =>
      gpuPresentationSurfaceLease(acquireOutput, gpu.backend, outputReleased)
  );

  const releaseEntered = Promise.withResolvers<void>();
  const releaseGate = Promise.withResolvers<void>();
  const scopeRelease = vi.fn(() => {
    releaseEntered.resolve();
    return releaseGate.promise;
  });
  io.prepareFrameInputs.mockReturnValueOnce({
    ready: Promise.resolve(),
    release: scopeRelease,
  });

  const owner = await open({
    ...fixture(),
    renderer: 'gpu',
    preparedScene: true,
    signal: controller.signal,
  });

  let settled = false;
  try {
    const pending = renderAtTimeWithOutput(owner, 0.5, { output: 'gpu-surface' });
    const observed = pending.then(
      () => {
        settled = true;
      },
      (reason) => {
        settled = true;
        throw reason;
      }
    );
    void observed.catch(() => undefined);

    await releaseEntered.promise;
    await flushMainPipelineMicrotasks();

    expect(io.renderPresentation).toHaveBeenCalledOnce();
    expect(settled).toBe(false);
    expect(scopeRelease).toHaveBeenCalledOnce();
    expect(outputReleased).not.toHaveBeenCalled();
    expect(gpu.surfaces[0]!.dispose).not.toHaveBeenCalled();

    controller.abort();
    await flushMainPipelineMicrotasks();

    expect(settled).toBe(false);
    expect(outputReleased).not.toHaveBeenCalled();
    expect(gpu.surfaces[0]!.dispose).not.toHaveBeenCalled();
    expect(io.rendererDispose).not.toHaveBeenCalled();
    expect(io.inputs[0]!.dispose).not.toHaveBeenCalled();

    releaseGate.resolve();
    await expect(observed).rejects.toMatchObject({ name: 'AbortError' });
    await flushMainPipelineMicrotasks();
  } finally {
    releaseGate.resolve();
    owner.dispose();
    process.off('unhandledRejection', onUnhandled);
  }

  expect(scopeRelease).toHaveBeenCalledOnce();
  expect(outputReleased).toHaveBeenCalledOnce();
  expect(gpu.surfaces[0]!.releaseImage).toHaveBeenCalledOnce();
  expect(gpu.surfaces[0]!.dispose).toHaveBeenCalledOnce();
  expect(gpu.surfaces[0]!.canvas.remove).toHaveBeenCalledOnce();
  expect(io.rendererDispose).toHaveBeenCalledOnce();
  expect(io.inputs[0]!.dispose).toHaveBeenCalledOnce();
  expect(io.samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
  expect(unhandled).toEqual([]);
});
