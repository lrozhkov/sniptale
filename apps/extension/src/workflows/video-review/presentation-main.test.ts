import { SpeedRamp } from '../../features/video/review/speed-ramp';
import { createNewWorkspacePresentationSettings } from '../../features/video/review/advanced/presentation';
import { planReviewPresentationSequence } from '../../features/video/review/presentation-sequence';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseAnimationTemplateSource } from '@sniptale/runtime-contracts/animation-template';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createReviewPresentationMain,
  type ReviewAdvisorySceneOverride,
  type ReviewPresentationMainInput,
} from './presentation-main';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { resolveQuickEditEffectiveState } from '../../features/video/review/advanced/effective';
import { createQuickEditWebcam } from '../../features/video/review/advanced/webcam';
import { createQuickEditSourceStyle } from '../../features/video/review/advanced/source-style';
import type { PresentationCandidate } from '../../features/video/review/presentation-sequence';
import type { ReviewCaptionConflict } from '../../features/video/review/caption-plan';
import { createReviewCaptionSettings } from '../../features/video/review/text-document';
import {
  calculatePreviewRenderAllocation,
  type PreviewRenderAllocationInput,
} from './preview-render-allocation';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { prepareSequenceExecution } from './sequence-frames';
import * as sequenceDrawing from './sequence-draw';
import { createSourceImageFilter } from '../../features/image-filters/contract';
import * as gpu from '../../features/video/composition/canvas/gpu-preview';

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
  maximumInFlight: vi.fn((_scene: unknown, _resultTime?: number): 1 | 2 => 2),
  preparedReleases: [] as ReturnType<typeof vi.fn>[],
  prepareDevice: vi.fn(),
  prepare: vi.fn(),
  prepareFrameInputs: vi.fn(),
  previewOptions: vi.fn(),
  previewAcquire: vi.fn(),
  readingSource: vi.fn(() => false),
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
  createPreviewSourceProvider: (options: unknown) => {
    io.previewOptions(options);
    return {
      get readingInteractiveSample() {
        return io.readingSource();
      },
      acquire: io.previewAcquire,
      retainSources: vi.fn(),
      dispose: io.previewDispose,
    };
  },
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
            prepareDevice: io.prepareDevice,
            prepare: async (...input: unknown[]) => {
              await io.prepare(...input);
              if (io.retainedSpatialBytes) {
                args.allocation!.replaceLimits({
                  maximumManagedBytes: 100_000_000,
                  maximumCanvases: 10,
                });
                args.resources.bytes('retained-dense-spatial', io.retainedSpatialBytes);
              }
              const release = vi.fn();
              io.preparedReleases.push(release);
              return {
                captionConflicts: io.captionConflicts,
                allocationAssets: {
                  headerBitmap: null,
                  backgroundBitmap: null,
                  watermark: null,
                  previousWatermarkCache: null,
                },
                release,
              };
            },
            maximumInFlight: (scene: unknown, resultTime?: number): 1 | 2 =>
              args.maximumInFlight === 2 ? io.maximumInFlight(scene, resultTime) : 1,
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
  io.preparedReleases.length = 0;
  io.maximumInFlight.mockReset().mockReturnValue(2);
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

it.each([
  ['gpu', true, true],
  ['legacy', true, false],
  ['gpu', false, false],
] as const)(
  'uses the montage filter prepass for %s with advisory reader=%s',
  async (renderer, advisory, useGpu) => {
    const drawing = vi.spyOn(sequenceDrawing, 'createSequenceDrawing');
    try {
      const args = fixture();
      const sequence = sequenceFixture(3);
      await open({
        ...args,
        fragmentOffset: 0,
        montage: prepareSequenceExecution(sequence, args.dimensions.canonical, { read: vi.fn() }),
        renderer,
        ...(advisory ? { advisorySourceUrl: 'blob:recording' } : {}),
      });
      expect(drawing.mock.calls[0]?.[0].useGpu?.()).toBe(useGpu);
      expect(io.prepareDevice).toHaveBeenCalledTimes(useGpu ? 1 : 0);
    } finally {
      drawing.mockRestore();
    }
  }
);

it('binds the isolated montage to the file while ordinary playback keeps the default opener', async () => {
  const args = fixture();
  const montage = prepareSequenceExecution(sequenceFixture(3), args.dimensions.canonical, {
    read: vi.fn(),
  });
  await open({ ...args, montage, fragmentOffset: 0 });
  expect(io.previewOptions).toHaveBeenLastCalledWith({
    preparedPlayback: true,
    bidirectional: true,
  });
  await open({
    ...args,
    montage: { ...montage, isolatedSource: { key: 'input', file: new Blob(['verified']) } },
    fragmentOffset: 0,
  });
  expect(io.previewOptions).toHaveBeenLastCalledWith({
    preparedPlayback: true,
    bidirectional: true,
    open: expect.any(Function),
  });
  const options = io.previewOptions.mock.calls.at(-1)![0] as {
    open: (key: string, signal: AbortSignal) => Promise<unknown>;
  };
  await expect(options.open('other', args.signal)).rejects.toThrow('unavailable');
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

it('publishes an unfiltered hover while a later style is still opening its filter device', async () => {
  const sequence = sequenceFixture(3);
  sequence.tracks[0]!.styles = [
    {
      id: 'later',
      start: 2,
      end: 3,
      appearance: {
        sourceFilters: { version: 1, filters: [createSourceImageFilter('monochrome', 'gray')] },
      },
    },
  ];
  const { backend } = createGpuPresentationBackend();
  const device = Promise.withResolvers<gpu.GpuPreviewRenderer>();
  const create = vi.spyOn(gpu, 'createGpuPreviewRenderer').mockReturnValueOnce(device.promise);
  const canonical = { width: 1920, height: 1080 };
  io.previewAcquire.mockImplementation(async ([demand]) => ({
    bindings: new Map([
      [
        demand.id,
        {
          timestamp: demand.time,
          source: { sourceWidth: 1920, sourceHeight: 1080, draw: vi.fn() },
        },
      ],
    ]),
    release: vi.fn(),
  }));
  try {
    const owner = await open({
      ...fixture(),
      fragmentOffset: 0,
      renderer: 'gpu',
      advisorySourceUrl: 'blob:recording',
      dimensions: { canonical, backing: { width: 64, height: 36 } },
      montage: prepareSequenceExecution(sequence, canonical, {
        read: vi.fn().mockResolvedValue({ url: 'blob:recording' }),
      }),
    });
    expect(create).toHaveBeenCalledOnce();
    const hover = await owner.renderAdvisoryAtTime(1, new AbortController().signal, vi.fn());
    expect(io.renderPresentation).toHaveBeenCalledOnce();
    hover.release();
    owner.dispose();
    device.resolve(backend);
    await device.promise;
    expect(backend.render).not.toHaveBeenCalled();
    expect(backend.dispose).toHaveBeenCalledOnce();
  } finally {
    device.resolve(backend);
    create.mockRestore();
  }
});

it('lets each montage hover cursor continue at its mapped source time and retains the direct sample', async () => {
  const sequence = sequenceFixture(3);
  sequence.tracks[0]!.clips[0]!.rate = 2;
  const sampleIdentity = {};
  const release = vi.fn();
  const canonical = { width: 1920, height: 1080 };
  io.previewAcquire.mockImplementation(async ([demand]) => ({
    bindings: new Map([
      [
        demand.id,
        {
          sampleIdentity,
          timestamp: demand.time,
          source: { sourceWidth: 1920, sourceHeight: 1080, draw: vi.fn() },
        },
      ],
    ]),
    release,
  }));
  const owner = await open({
    ...fixture(),
    fragmentOffset: 0,
    dimensions: { canonical, backing: { width: 64, height: 36 } },
    montage: prepareSequenceExecution(sequence, canonical, {
      read: vi.fn().mockResolvedValue({ url: 'blob:recording' }),
    }),
    advisorySourceUrl: 'blob:recording',
  });
  const signal = new AbortController().signal;
  for (const time of [0.5, 0.55, 0.55, 0.4]) {
    const hover = await owner.renderAdvisoryAtTime(time, signal, vi.fn());
    hover.release();
    const [[demand], , options] = io.previewAcquire.mock.calls.at(-1)!;
    expect(demand.time).toBeCloseTo(time * 2);
    expect(demand.cursor).toBe(io.previewAcquire.mock.calls[0]![0][0].cursor);
    expect(options).toMatchObject({
      interactiveSeek: true,
      sampleIdentity: true,
      outputTime: time,
    });
    expect(options.discontinuity).toBeFalsy();
    expect(io.renderPresentation.mock.calls.at(-1)![0].source.pausedSampleIdentity).toBe(
      sampleIdentity
    );
  }
  expect(release).toHaveBeenCalledTimes(4);
});

it('declares an exact advisory frame before capture and reuses the shared source provider', async () => {
  const sampleIdentity = {};
  const scope = { ready: Promise.resolve(), release: vi.fn() };
  io.prepareFrameInputs.mockReturnValue(scope);
  const release = vi.fn(),
    draw = vi.fn();
  io.previewAcquire.mockImplementation(async ([demand]) => ({
    bindings: new Map([
      [
        'source',
        {
          sampleIdentity,
          timestamp: demand.time,
          source: { sourceWidth: 64, sourceHeight: 36, draw },
        },
      ],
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
    expect.objectContaining({ discontinuity: true, sampleIdentity: true })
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
      source: expect.objectContaining({ timestamp: 1.25, pausedSampleIdentity: sampleIdentity }),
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
  const hover = await owner.renderAdvisoryAtTime(0.75, new AbortController().signal, vi.fn());
  expect(io.renderPresentation.mock.calls.at(-1)![0].source.pausedSampleIdentity).toBe(
    sampleIdentity
  );
  hover.release();
  expect(release).toHaveBeenCalledTimes(4);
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
  io.readingSource.mockReturnValueOnce(true);
  expect(owner.readingAdvisorySource).toBe(true);
  expect(io.render).not.toHaveBeenCalled();
  blocked.resolve({
    bindings: new Map([
      ['source', { timestamp: 1.25, source: { sourceWidth: 64, sourceHeight: 36, draw: vi.fn() } }],
    ]),
    release: vi.fn(),
  });
  const output = await pending;
  expect(owner.readingAdvisorySource).toBe(false);
  expect(io.render).toHaveBeenCalledWith(
    expect.objectContaining({ camera: expect.objectContaining({ representedMediaTime: 0.75 }) })
  );
  output.release();
});

it('renders one advisory candidate override without mutating accepted state or reopening decoders', async () => {
  const args = fixture();
  args.fragmentOffset = 0;
  args.advisorySourceUrl = 'blob:recording';
  args.preparedScene = true;
  const acceptedWebcam = createQuickEditWebcam(
    'project-asset:camera',
    { width: 64, height: 36 },
    { width: 64, height: 36 }
  );
  acceptedWebcam.offsetSeconds = 0.5;
  acceptedWebcam.positions = [
    {
      id: 'cam-1',
      time: 0.5,
      placement: { x: 0.1, y: 0.1, width: 0.25, height: 0.25 },
      transition: { type: 'none', duration: 0 },
    },
  ];
  args.effective.webcam = acceptedWebcam;
  const historyKeys = [{ key: 'K', start: 0.5, end: 1.5, text: 'K' }] as unknown as NonNullable<
    ReviewPresentationMainInput['keyCues']
  >[number][];
  const acceptedZoomRegions = args.effective.zoomRegions;
  args.recordingHistory = {
    read: vi.fn(async (sourceTime: number) => ({
      telemetry: {} as never,
      effective: {
        ...args.effective,
        zoomRegions: acceptedZoomRegions,
      },
      keyCues: sourceTime === 0 ? [] : historyKeys,
      clickCues: [],
    })),
    dispose: vi.fn(),
  };
  const sourceReleases: ReturnType<typeof vi.fn>[] = [];
  io.previewAcquire.mockImplementation(async ([demand]) => {
    const release = vi.fn();
    sourceReleases.push(release);
    return {
      bindings: new Map([
        [
          'source',
          { timestamp: demand.time, source: { sourceWidth: 64, sourceHeight: 36, draw: vi.fn() } },
        ],
      ]),
      release,
    };
  });
  const owner = await open(args);
  expect(io.rendererOptions).toHaveBeenCalledOnce();
  expect(io.inputs).toHaveLength(2);

  const candidateZoomRegions: NonNullable<ReviewAdvisorySceneOverride['zoomRegions']> = [
    {
      id: 'zoom-1',
      start: 0.5,
      end: 2,
      transform: { scale: 1.5, centerX: 0.5, centerY: 0.5 },
      perspective: { enabled: true, rotateX: 0, rotateY: 12, rotateZ: 0, strength: 1 },
      enter: { type: 'none', duration: 0 },
      exit: { type: 'none', duration: 0 },
    },
  ];
  const candidateWebcam = structuredClone(acceptedWebcam);
  candidateWebcam.offsetSeconds = 0.25;
  candidateWebcam.positions = [
    {
      id: 'cam-1',
      time: 0.5,
      placement: { x: 0.6, y: 0.2, width: 0.25, height: 0.25 },
      transition: { type: 'none', duration: 0 },
    },
  ];
  const override: ReviewAdvisorySceneOverride = {
    zoomRegions: candidateZoomRegions,
    webcam: candidateWebcam,
  };
  const interest = new AbortController().signal;
  const first = await owner.renderAdvisoryAtTime(1.25, interest, vi.fn(), override);
  const second = await owner.renderAdvisoryAtTime(1.25, interest, vi.fn());

  const firstScene = io.prepare.mock.calls[0]?.[0];
  const firstRevision = io.prepare.mock.calls[0]?.[3];
  const secondScene = io.prepare.mock.calls[1]?.[0];
  const secondRevision = io.prepare.mock.calls[1]?.[3];
  expect(firstRevision).toBe(firstScene);
  expect(secondRevision).toBe(secondScene);
  expect(firstScene).not.toBe(secondScene);
  expect(firstScene).toMatchObject({
    zoomRegions: candidateZoomRegions,
    webcam: candidateWebcam,
    keys: historyKeys,
  });
  expect(secondScene).toMatchObject({
    zoomRegions: acceptedZoomRegions,
    webcam: acceptedWebcam,
    keys: historyKeys,
  });
  expect(io.allocations[0]?.scene.spatial).toMatchObject({
    output: args.dimensions.backing,
  });
  expect(io.allocations[1]?.scene.spatial).toBeNull();
  expect(io.renderPresentation.mock.calls[0]?.[0]).toMatchObject({
    camera: {
      representedMediaTime: 1,
      placement: { x: 0.6, y: 0.2, width: 0.25, height: 0.25 },
    },
  });
  expect(io.renderPresentation.mock.calls[1]?.[0]).toMatchObject({
    camera: {
      representedMediaTime: 0.75,
      placement: { x: 0.1, y: 0.1, width: 0.25, height: 0.25 },
    },
  });
  expect(io.rendererOptions).toHaveBeenCalledOnce();
  expect(io.inputs).toHaveLength(2);
  expect(io.previewDispose).not.toHaveBeenCalled();

  first.release();
  second.release();
  owner.dispose();
  expect(io.previewDispose).toHaveBeenCalledOnce();
  expect(sourceReleases).toHaveLength(2);
  expect(sourceReleases.every((release) => release.mock.calls.length === 1)).toBe(true);
  expect(io.samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
});

it('cancels a stale advisory override before publication and keeps the accepted scene', async () => {
  const args = fixture();
  args.fragmentOffset = 0;
  args.advisorySourceUrl = 'blob:recording';
  args.preparedScene = true;
  const acceptedWebcam = createQuickEditWebcam(
    'project-asset:camera',
    { width: 64, height: 36 },
    { width: 64, height: 36 }
  );
  acceptedWebcam.offsetSeconds = 0.5;
  args.effective.webcam = acceptedWebcam;
  const owner = await open(args);

  const begun = Promise.withResolvers<void>();
  const blocked = Promise.withResolvers<unknown>();
  const staleSourceRelease = vi.fn();
  const staleScope = { ready: Promise.resolve(), release: vi.fn() };
  io.prepareFrameInputs.mockReturnValueOnce(staleScope);
  io.previewAcquire.mockImplementationOnce(() => {
    begun.resolve();
    return blocked.promise;
  });

  const candidateWebcam = structuredClone(acceptedWebcam);
  candidateWebcam.offsetSeconds = 0.25;
  const attachStale = vi.fn();
  const controller = new AbortController();
  const obsolete = owner.renderAdvisoryAtTime(1, controller.signal, attachStale, {
    webcam: candidateWebcam,
  });
  await begun.promise;
  controller.abort();
  blocked.resolve({
    bindings: new Map([
      ['source', { timestamp: 1, source: { sourceWidth: 64, sourceHeight: 36, draw: vi.fn() } }],
    ]),
    release: staleSourceRelease,
  });

  await expect(obsolete).rejects.toMatchObject({ name: 'AbortError' });
  expect(attachStale).not.toHaveBeenCalled();
  expect(io.renderPresentation).not.toHaveBeenCalled();
  expect(staleSourceRelease).toHaveBeenCalledOnce();
  expect(staleScope.release).toHaveBeenCalledOnce();
  expect(io.preparedReleases[0]).toHaveBeenCalledOnce();
  expect(io.samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);

  const nextSourceRelease = vi.fn();
  io.previewAcquire.mockResolvedValueOnce({
    bindings: new Map([
      ['source', { timestamp: 1, source: { sourceWidth: 64, sourceHeight: 36, draw: vi.fn() } }],
    ]),
    release: nextSourceRelease,
  });
  const next = await owner.renderAdvisoryAtTime(1, new AbortController().signal, vi.fn());
  expect(io.prepare.mock.calls[1]?.[0]).toMatchObject({ webcam: acceptedWebcam });
  expect(io.renderPresentation).toHaveBeenCalledOnce();
  expect(io.renderPresentation.mock.calls[0]?.[0]).toMatchObject({
    camera: { representedMediaTime: 0.5 },
  });
  expect(nextSourceRelease).toHaveBeenCalledOnce();
  next.release();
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

type ParallelGpuMainInput = PipelineMainInput & {
  maximumInFlight?: 1 | 2;
};

async function flushParallelMainMicrotasks(ticks = 48) {
  for (let i = 0; i < ticks; i += 1) await Promise.resolve();
}

function observeSettlement<T>(
  promise: Promise<T>
): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
  return promise.then(
    (value) => ({ ok: true as const, value }),
    (error) => ({ ok: false as const, error })
  );
}

it('submits two concurrent gpu-surface renders with sequential immutable capture', async () => {
  const args = fixture();
  const unchangedKeys: Array<NonNullable<ReviewPresentationMainInput['keyCues']>[number]> = [];
  const unchangedClicks: Array<NonNullable<ReviewPresentationMainInput['clickCues']>[number]> = [];
  let activeHistoryReads = 0;
  let peakHistoryReads = 0;
  const recordingHistory = {
    read: vi.fn(
      async (
        _source: number,
        _result: number,
        _output: { width: number; height: number; frameDuration: number },
        _signal?: AbortSignal
      ) => {
        activeHistoryReads += 1;
        peakHistoryReads = Math.max(peakHistoryReads, activeHistoryReads);
        await Promise.resolve();
        activeHistoryReads -= 1;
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
          keyCues: unchangedKeys,
          clickCues: unchangedClicks,
        };
      }
    ),
    dispose: vi.fn(),
  };

  const capture0Entered = Promise.withResolvers<void>();
  const capture0Gate = Promise.withResolvers<void>();
  let activeCaptures = 0;
  let peakCaptures = 0;
  const sampleOrder: number[] = [];
  const baseSample = io.sample.getMockImplementation()!;
  io.sample.mockImplementation(async (time: number) => {
    activeCaptures += 1;
    peakCaptures = Math.max(peakCaptures, activeCaptures);
    sampleOrder.push(time);
    try {
      if (sampleOrder.length === 1) {
        capture0Entered.resolve();
        await capture0Gate.promise;
      }
      return await baseSample(time);
    } finally {
      activeCaptures -= 1;
    }
  });

  const render0Entered = Promise.withResolvers<void>();
  const render0Gate = Promise.withResolvers<void>();
  const render1Entered = Promise.withResolvers<void>();
  const render1Gate = Promise.withResolvers<void>();
  let activeRenders = 0;
  let peakRenders = 0;
  let renderCount = 0;
  const capturedFrames: Array<Record<string, unknown>> = [];
  const gpu = createGpuPresentationBackend();
  io.renderPresentation.mockImplementation(
    async (frame: Record<string, unknown>, acquireOutput: GpuPresentationAcquireOutput) => {
      const index = renderCount++;
      capturedFrames.push(frame);
      activeRenders += 1;
      peakRenders = Math.max(peakRenders, activeRenders);
      try {
        if (index === 0) {
          render0Entered.resolve();
          await render0Gate.promise;
        } else if (index === 1) {
          render1Entered.resolve();
          await render1Gate.promise;
        }
        return gpuPresentationSurfaceLease(acquireOutput, gpu.backend);
      } finally {
        activeRenders -= 1;
      }
    }
  );

  const input: ParallelGpuMainInput = {
    ...args,
    renderer: 'gpu',
    preparedScene: true,
    maximumLeasedFrames: 2,
    maximumInFlight: 2,
    recordingHistory,
  };
  const owner = await open(input);

  const s0 = observeSettlement(renderAtTimeWithOutput(owner, 0, { output: 'gpu-surface' }));
  const s1 = observeSettlement(renderAtTimeWithOutput(owner, 0.5, { output: 'gpu-surface' }));
  let captured1DuringCapture0 = false;
  let bothSubmittedBefore0Done = false;
  let peakRendersBefore0Done = 0;
  let frame0SampleClosedWhile1Active = false;
  let frame1SampleStillOpenWhile1Active = false;
  let r0: Awaited<typeof s0> | undefined;
  let r1: Awaited<typeof s1> | undefined;
  try {
    await capture0Entered.promise;
    await flushParallelMainMicrotasks();
    captured1DuringCapture0 = sampleOrder.length > 1;
    capture0Gate.resolve();

    await render0Entered.promise;
    await Promise.race([render1Entered.promise, s1, flushParallelMainMicrotasks()]);
    bothSubmittedBefore0Done = activeRenders === 2;
    peakRendersBefore0Done = peakRenders;

    render0Gate.resolve();
    r0 = await s0;
    await flushParallelMainMicrotasks(16);
    frame0SampleClosedWhile1Active = io.samples[0]?.close.mock.calls.length === 1;
    frame1SampleStillOpenWhile1Active = (io.samples[1]?.close.mock.calls.length ?? 1) === 0;

    render1Gate.resolve();
    r1 = await s1;
  } finally {
    capture0Gate.resolve();
    render0Gate.resolve();
    render1Gate.resolve();
    const settled0 = r0 ?? (await s0);
    const settled1 = r1 ?? (await s1);
    if (settled0.ok) settled0.value.release();
    if (settled1.ok) settled1.value.release();
    owner.dispose();
  }

  expect(io.rendererOptions).toHaveBeenCalledWith(expect.objectContaining({ maximumInFlight: 2 }));
  expect(captured1DuringCapture0).toBe(false);
  expect(peakCaptures).toBe(1);
  expect(peakHistoryReads).toBe(1);
  expect(bothSubmittedBefore0Done).toBe(true);
  expect(peakRendersBefore0Done).toBe(2);
  expect(r0?.ok).toBe(true);
  expect(r1?.ok).toBe(true);
  expect(capturedFrames).toHaveLength(2);
  expect(capturedFrames[0]).toMatchObject({ sourceTime: 0, resultTime: 7 });
  expect(capturedFrames[1]).toMatchObject({ sourceTime: 0.5, resultTime: 7.5 });
  expect(capturedFrames[0]?.['generation']).not.toBe(capturedFrames[1]?.['generation']);
  expect(capturedFrames[0]?.['recordingHistory']).toBeUndefined();
  expect(capturedFrames[1]?.['recordingHistory']).toBeUndefined();
  expect(frame0SampleClosedWhile1Active).toBe(true);
  expect(frame1SampleStillOpenWhile1Active).toBe(true);
  expect(io.samples).toHaveLength(2);
  expect(io.samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
  expect(io.preparedReleases).toHaveLength(2);
  expect(io.preparedReleases.every((release) => release.mock.calls.length === 1)).toBe(true);
});

it('drains active gpu render before prepare when recordingHistory changes scene', async () => {
  const args = fixture();
  const unchangedKeys: Array<NonNullable<ReviewPresentationMainInput['keyCues']>[number]> = [];
  const changedKeys: Array<NonNullable<ReviewPresentationMainInput['keyCues']>[number]> = [];
  const unchangedClicks: Array<NonNullable<ReviewPresentationMainInput['clickCues']>[number]> = [];
  let historyCalls = 0;
  const recordingHistory = {
    read: vi.fn(
      async (
        _source: number,
        _result: number,
        _output: { width: number; height: number; frameDuration: number },
        _signal?: AbortSignal
      ) => {
        const index = historyCalls++;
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
          // Call 0 is open() warmup; call 1 is frame 0 (unchanged); call 2 is frame 1 (changed).
          keyCues: index >= 2 ? changedKeys : unchangedKeys,
          clickCues: unchangedClicks,
        };
      }
    ),
    dispose: vi.fn(),
  };

  const render0Entered = Promise.withResolvers<void>();
  const render0Gate = Promise.withResolvers<void>();
  let activeRenders = 0;
  let peakRenders = 0;
  let renderCount = 0;
  const gpu = createGpuPresentationBackend();
  io.renderPresentation.mockImplementation(
    async (_frame: unknown, acquireOutput: GpuPresentationAcquireOutput) => {
      const index = renderCount++;
      activeRenders += 1;
      peakRenders = Math.max(peakRenders, activeRenders);
      try {
        if (index === 0) {
          render0Entered.resolve();
          await render0Gate.promise;
        }
        return gpuPresentationSurfaceLease(acquireOutput, gpu.backend);
      } finally {
        activeRenders -= 1;
      }
    }
  );

  const input: ParallelGpuMainInput = {
    ...args,
    renderer: 'gpu',
    preparedScene: true,
    maximumLeasedFrames: 2,
    maximumInFlight: 2,
    recordingHistory,
  };
  const owner = await open(input);

  const s0 = observeSettlement(renderAtTimeWithOutput(owner, 0, { output: 'gpu-surface' }));
  let s1:
    | ReturnType<typeof observeSettlement<Awaited<ReturnType<typeof renderAtTimeWithOutput>>>>
    | undefined;
  let preparedNewSceneWhile0Active = false;
  let r0: Awaited<typeof s0> | undefined;
  let r1: Awaited<typeof s0> | undefined;
  try {
    await render0Entered.promise;
    s1 = observeSettlement(renderAtTimeWithOutput(owner, 0.5, { output: 'gpu-surface' }));
    await flushParallelMainMicrotasks();
    preparedNewSceneWhile0Active = io.prepare.mock.calls.length > 1;
    render0Gate.resolve();
    r0 = await s0;
    r1 = await s1;
  } finally {
    render0Gate.resolve();
    const settled0 = r0 ?? (await s0);
    const settled1 = r1 ?? (s1 ? await s1 : undefined);
    if (settled0.ok) settled0.value.release();
    if (settled1?.ok) settled1.value.release();
    owner.dispose();
  }

  expect(preparedNewSceneWhile0Active).toBe(false);
  expect(peakRenders).toBe(1);
  expect(r0?.ok).toBe(true);
  expect(r1?.ok).toBe(true);
  expect(io.prepare).toHaveBeenCalledTimes(2);
  expect(io.prepare.mock.calls[1]?.[0]).not.toBe(io.prepare.mock.calls[0]?.[0]);
});

it('publishes ready current frame while future frame capture remains blocked', async () => {
  const sample1Entered = Promise.withResolvers<void>();
  const sample1Gate = Promise.withResolvers<void>();
  let sampleCalls = 0;
  const baseSample = io.sample.getMockImplementation()!;
  io.sample.mockImplementation(async (time: number) => {
    const index = sampleCalls++;
    if (index === 1) {
      sample1Entered.resolve();
      await sample1Gate.promise;
    }
    return baseSample(time);
  });

  const render0Entered = Promise.withResolvers<void>();
  const render0Gate = Promise.withResolvers<void>();
  let renderCalls = 0;
  const gpu = createGpuPresentationBackend();
  io.renderPresentation.mockImplementation(
    async (_frame: unknown, acquireOutput: GpuPresentationAcquireOutput) => {
      if (renderCalls++ === 0) {
        render0Entered.resolve();
        await render0Gate.promise;
      }
      return gpuPresentationSurfaceLease(acquireOutput, gpu.backend);
    }
  );

  const input: ParallelGpuMainInput = {
    ...fixture(),
    renderer: 'gpu',
    preparedScene: true,
    maximumLeasedFrames: 2,
    maximumInFlight: 2,
  };
  const owner = await open(input);

  const s0 = observeSettlement(renderAtTimeWithOutput(owner, 0, { output: 'gpu-surface' }));
  const s1 = observeSettlement(renderAtTimeWithOutput(owner, 0.5, { output: 'gpu-surface' }));
  let frame0Settled = false;
  void s0.then(() => {
    frame0Settled = true;
  });

  let frame1CaptureStartedWhile0Rendering = false;
  let frame0PublishedWhile1CaptureBlocked = false;
  let r0: Awaited<typeof s0> | undefined;
  let r1: Awaited<typeof s1> | undefined;
  try {
    await render0Entered.promise;
    await Promise.race([sample1Entered.promise, s1, flushParallelMainMicrotasks()]);
    frame1CaptureStartedWhile0Rendering = sampleCalls >= 2;

    render0Gate.resolve();
    await Promise.race([s0, flushParallelMainMicrotasks()]);
    frame0PublishedWhile1CaptureBlocked = frame0Settled;

    sample1Gate.resolve();
    r0 = await s0;
    r1 = await s1;
  } finally {
    render0Gate.resolve();
    sample1Gate.resolve();
    const settled0 = r0 ?? (await s0);
    const settled1 = r1 ?? (await s1);
    if (settled0.ok) settled0.value.release();
    if (settled1.ok) settled1.value.release();
    owner.dispose();
  }

  expect(frame1CaptureStartedWhile0Rendering).toBe(true);
  expect(frame0PublishedWhile1CaptureBlocked).toBe(true);
  expect(r0?.ok).toBe(true);
  expect(r1?.ok).toBe(true);
});

it.each(['cut-transition', 'style-transition', 'webcam', 'cold-renderer'] as const)(
  'enforces exclusive drain (peak 1) for %s with maximumInFlight 2',
  async (mode) => {
    const args = fixture();
    if (mode === 'cut-transition') {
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
    } else if (mode === 'style-transition') {
      const style = createQuickEditSourceStyle({
        id: 'style-1',
        placement: {
          start: 0,
          end: 2,
          visualAnchor: [{ start: 0, end: 2, offset: 0, rate: 1 }],
        },
        appearance: { background: { enabled: false } },
        enter: { type: 'dissolve', duration: 1 },
      });
      if (!style) throw new Error('Expected valid source style');
      args.fragmentOffset = 0;
      args.effective = { ...args.effective, sourceStyles: [style] };
    } else if (mode === 'webcam') {
      args.fragmentOffset = 0;
      args.effective = {
        ...args.effective,
        webcam: createQuickEditWebcam(
          'project-asset:camera',
          { width: 64, height: 36 },
          { width: 64, height: 36 }
        ),
      };
    } else if (mode === 'cold-renderer') {
      io.maximumInFlight.mockReturnValueOnce(1).mockReturnValue(2);
    }

    const render0Entered = Promise.withResolvers<void>();
    const render0Gate = Promise.withResolvers<void>();
    let activeRenders = 0;
    let peakRenders = 0;
    let renderCount = 0;
    const gpu = createGpuPresentationBackend();
    io.renderPresentation.mockImplementation(
      async (_frame: unknown, acquireOutput: GpuPresentationAcquireOutput) => {
        const index = renderCount++;
        activeRenders += 1;
        peakRenders = Math.max(peakRenders, activeRenders);
        try {
          if (index === 0) {
            render0Entered.resolve();
            await render0Gate.promise;
          }
          return gpuPresentationSurfaceLease(acquireOutput, gpu.backend);
        } finally {
          activeRenders -= 1;
        }
      }
    );

    const input: ParallelGpuMainInput = {
      ...args,
      renderer: 'gpu',
      preparedScene: true,
      maximumLeasedFrames: 2,
      maximumInFlight: 2,
    };
    const owner = await open(input);

    const t0 = mode === 'cut-transition' || mode === 'style-transition' ? 0.25 : 0;
    const t1 = mode === 'cut-transition' || mode === 'style-transition' ? 0.3 : 0.5;
    const s0 = observeSettlement(renderAtTimeWithOutput(owner, t0, { output: 'gpu-surface' }));
    let s1:
      | ReturnType<typeof observeSettlement<Awaited<ReturnType<typeof renderAtTimeWithOutput>>>>
      | undefined;
    let peakDuring0 = 0;
    let r0: Awaited<typeof s0> | undefined;
    let r1: Awaited<typeof s0> | undefined;
    try {
      await render0Entered.promise;
      s1 = observeSettlement(renderAtTimeWithOutput(owner, t1, { output: 'gpu-surface' }));
      await flushParallelMainMicrotasks();
      peakDuring0 = peakRenders;

      render0Gate.resolve();
      r0 = await s0;
      r1 = await s1;
    } finally {
      render0Gate.resolve();
      const settled0 = r0 ?? (await s0);
      const settled1 = r1 ?? (s1 ? await s1 : undefined);
      if (settled0.ok) settled0.value.release();
      if (settled1?.ok) settled1.value.release();
      owner.dispose();
    }

    expect(peakDuring0).toBe(1);
    expect(peakRenders).toBe(1);
    expect(r0?.ok).toBe(true);
    expect(r1?.ok).toBe(true);
  }
);

it('caps active gpu renders plus leased outputs at three and defers retire until all release', async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);

  const render1Entered = Promise.withResolvers<void>();
  const render1Gate = Promise.withResolvers<void>();
  const render2Entered = Promise.withResolvers<void>();
  const render2Gate = Promise.withResolvers<void>();
  let activeRenders = 0;
  let peakRenders = 0;
  let renderCount = 0;
  const gpu = createGpuPresentationBackend();
  io.renderPresentation.mockImplementation(
    async (_frame: unknown, acquireOutput: GpuPresentationAcquireOutput) => {
      const index = renderCount++;
      activeRenders += 1;
      peakRenders = Math.max(peakRenders, activeRenders);
      try {
        if (index === 1) {
          render1Entered.resolve();
          await render1Gate.promise;
        } else if (index === 2) {
          render2Entered.resolve();
          await render2Gate.promise;
        }
        return gpuPresentationSurfaceLease(acquireOutput, gpu.backend);
      } finally {
        activeRenders -= 1;
      }
    }
  );

  const input: ParallelGpuMainInput = {
    ...fixture(),
    renderer: 'gpu',
    preparedScene: true,
    maximumLeasedFrames: 2,
    maximumInFlight: 2,
  };
  const owner = await open(input);

  const leasedFrame0 = await renderAtTimeWithOutput(owner, 0, { output: 'gpu-surface' });
  const s1 = observeSettlement(renderAtTimeWithOutput(owner, 0.5, { output: 'gpu-surface' }));
  const s2 = observeSettlement(renderAtTimeWithOutput(owner, 1, { output: 'gpu-surface' }));

  let bothActiveWith1Leased = false;
  let retiredWhileActive = false;
  let retiredWhileFrame0Held = false;
  try {
    await render1Entered.promise;
    await Promise.race([render2Entered.promise, s2, flushParallelMainMicrotasks()]);
    bothActiveWith1Leased = activeRenders === 2;

    owner.dispose();
    await flushParallelMainMicrotasks(16);
    retiredWhileActive =
      io.rendererDispose.mock.calls.length > 0 || io.inputs[0]!.dispose.mock.calls.length > 0;

    render1Gate.resolve();
    render2Gate.resolve();
    const [r1, r2] = await Promise.all([s1, s2]);
    if (r1.ok) r1.value.release();
    if (r2.ok) r2.value.release();
    await flushParallelMainMicrotasks(16);
    retiredWhileFrame0Held =
      io.rendererDispose.mock.calls.length > 0 || io.inputs[0]!.dispose.mock.calls.length > 0;

    leasedFrame0.release();
    await flushParallelMainMicrotasks(16);
  } finally {
    render1Gate.resolve();
    render2Gate.resolve();
    leasedFrame0.release();
    owner.dispose();
    process.off('unhandledRejection', onUnhandled);
  }

  expect(bothActiveWith1Leased).toBe(true);
  expect(peakRenders).toBe(2);
  expect(retiredWhileActive).toBe(false);
  expect(retiredWhileFrame0Held).toBe(false);
  expect(io.rendererDispose).toHaveBeenCalledOnce();
  expect(io.inputs[0]!.dispose).toHaveBeenCalledOnce();
  expect(io.samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
  expect(io.preparedReleases.every((release) => release.mock.calls.length === 1)).toBe(true);
  expect(unhandled).toEqual([]);
});

it('isolates single job failure without corrupting sibling in-flight gpu render', async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);

  const render0Entered = Promise.withResolvers<void>();
  const render0Gate = Promise.withResolvers<void>();
  const render1Entered = Promise.withResolvers<void>();
  const render1Gate = Promise.withResolvers<void>();
  let activeRenders = 0;
  let renderCount = 0;
  const gpu = createGpuPresentationBackend();
  io.renderPresentation.mockImplementation(
    async (_frame: unknown, acquireOutput: GpuPresentationAcquireOutput) => {
      const index = renderCount++;
      activeRenders += 1;
      try {
        if (index === 0) {
          render0Entered.resolve();
          await render0Gate.promise;
        } else if (index === 1) {
          render1Entered.resolve();
          await render1Gate.promise;
          throw new Error('job-1-gpu-failed');
        }
        return gpuPresentationSurfaceLease(acquireOutput, gpu.backend);
      } finally {
        activeRenders -= 1;
      }
    }
  );

  const input: ParallelGpuMainInput = {
    ...fixture(),
    renderer: 'gpu',
    preparedScene: true,
    maximumLeasedFrames: 2,
    maximumInFlight: 2,
  };
  const owner = await open(input);

  const s0 = observeSettlement(renderAtTimeWithOutput(owner, 0, { output: 'gpu-surface' }));
  const s1 = observeSettlement(renderAtTimeWithOutput(owner, 0.5, { output: 'gpu-surface' }));
  let bothActive = false;
  let retiredAfterSiblingError = false;
  let r0: Awaited<typeof s0> | undefined;
  let r1: Awaited<typeof s1> | undefined;
  try {
    await render0Entered.promise;
    await Promise.race([render1Entered.promise, s1, flushParallelMainMicrotasks()]);
    bothActive = activeRenders === 2;

    render1Gate.resolve();
    r1 = await s1;
    await flushParallelMainMicrotasks(16);
    retiredAfterSiblingError = io.rendererDispose.mock.calls.length > 0;

    render0Gate.resolve();
    r0 = await s0;
  } finally {
    render0Gate.resolve();
    render1Gate.resolve();
    const settled0 = r0 ?? (await s0);
    if (settled0.ok) settled0.value.release();
    owner.dispose();
    process.off('unhandledRejection', onUnhandled);
  }

  expect(bothActive).toBe(true);
  expect(retiredAfterSiblingError).toBe(false);
  expect(r1?.ok).toBe(false);
  if (r1 && !r1.ok)
    expect(r1.error).toEqual(expect.objectContaining({ message: 'job-1-gpu-failed' }));
  expect(r0?.ok).toBe(true);
  expect(io.samples).toHaveLength(2);
  expect(io.samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
  expect(io.preparedReleases).toHaveLength(2);
  expect(io.preparedReleases.every((release) => release.mock.calls.length === 1)).toBe(true);
  expect(io.rendererDispose).toHaveBeenCalledOnce();
  expect(unhandled).toEqual([]);
});

it('overlaps inactive-annotation frames, drains before active annotations, and resumes overlap after', async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);

  io.maximumInFlight.mockImplementation((_scene: unknown, resultTime?: number): 1 | 2 =>
    resultTime === undefined || (resultTime >= 8 && resultTime < 8.5) ? 1 : 2
  );

  const gates = Array.from({ length: 5 }, () => Promise.withResolvers<void>());
  const entered = gates.map(() => Promise.withResolvers<void>());
  let activeRenders = 0;
  let peakBeforeActive = 0;
  let peakDuringActive = 0;
  let peakAfterActive = 0;
  let renderCount = 0;
  const enteredOrder: number[] = [];
  const gpu = createGpuPresentationBackend();
  io.renderPresentation.mockImplementation(
    async (_frame: unknown, acquireOutput: GpuPresentationAcquireOutput) => {
      const index = renderCount++;
      enteredOrder.push(index);
      activeRenders += 1;
      if (index < 2) peakBeforeActive = Math.max(peakBeforeActive, activeRenders);
      else if (index === 2) peakDuringActive = Math.max(peakDuringActive, activeRenders);
      else peakAfterActive = Math.max(peakAfterActive, activeRenders);
      try {
        entered[index]!.resolve();
        await gates[index]!.promise;
        return gpuPresentationSurfaceLease(acquireOutput, gpu.backend);
      } finally {
        activeRenders -= 1;
      }
    }
  );

  const input: ParallelGpuMainInput = {
    ...fixture(),
    renderer: 'gpu',
    preparedScene: true,
    maximumLeasedFrames: 2,
    maximumInFlight: 2,
  };
  const owner = await open(input);

  const settled: Array<
    Awaited<
      ReturnType<typeof observeSettlement<Awaited<ReturnType<typeof renderAtTimeWithOutput>>>>
    >
  > = [];
  let activeEnteredBeforeDrain = false;
  let resumedBeforeActiveFinished = false;
  try {
    // Two ordinary frames (resultTime 7.0 and 7.5) overlap to peak = 2.
    const s0 = observeSettlement(renderAtTimeWithOutput(owner, 0, { output: 'gpu-surface' }));
    const s1 = observeSettlement(renderAtTimeWithOutput(owner, 0.5, { output: 'gpu-surface' }));
    await entered[0]!.promise;
    await entered[1]!.promise;

    // Frame 2 (resultTime 8.0) enters the active-annotation window and must drain frames 0 & 1.
    const s2 = observeSettlement(renderAtTimeWithOutput(owner, 1.0, { output: 'gpu-surface' }));
    await flushParallelMainMicrotasks(16);
    activeEnteredBeforeDrain = enteredOrder.includes(2);

    gates[0]!.resolve();
    gates[1]!.resolve();
    const [r0, r1] = await Promise.all([s0, s1]);
    settled.push(r0, r1);
    if (r0.ok) r0.value.release();
    if (r1.ok) r1.value.release();

    await entered[2]!.promise;
    // While active-annotation frame 2 is rendering exclusively, frame 3 must not enter.
    const s3 = observeSettlement(renderAtTimeWithOutput(owner, 2.0, { output: 'gpu-surface' }));
    await flushParallelMainMicrotasks(16);
    resumedBeforeActiveFinished = enteredOrder.includes(3);

    gates[2]!.resolve();
    const r2 = await s2;
    settled.push(r2);
    if (r2.ok) r2.value.release();

    // Subsequent ordinary frames (resultTime 9.0 and 9.5) resume parallel overlap to peak = 2.
    await entered[3]!.promise;
    const s4 = observeSettlement(renderAtTimeWithOutput(owner, 2.5, { output: 'gpu-surface' }));
    await entered[4]!.promise;

    gates[3]!.resolve();
    gates[4]!.resolve();
    const [r3, r4] = await Promise.all([s3, s4]);
    settled.push(r3, r4);
    if (r3.ok) r3.value.release();
    if (r4.ok) r4.value.release();
  } finally {
    for (const gate of gates) gate.resolve();
    owner.dispose();
    process.off('unhandledRejection', onUnhandled);
  }

  expect(enteredOrder).toEqual([0, 1, 2, 3, 4]);
  expect(peakBeforeActive).toBe(2);
  expect(activeEnteredBeforeDrain).toBe(false);
  expect(peakDuringActive).toBe(1);
  expect(resumedBeforeActiveFinished).toBe(false);
  expect(peakAfterActive).toBe(2);
  expect(settled).toHaveLength(5);
  expect(settled.every((result) => result.ok)).toBe(true);
  expect(io.samples).toHaveLength(5);
  expect(io.samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
  expect(io.preparedReleases).toHaveLength(5);
  expect(io.preparedReleases.every((release) => release.mock.calls.length === 1)).toBe(true);
  expect(io.rendererDispose).toHaveBeenCalledOnce();
  expect(unhandled).toEqual([]);
});

it('drains active ordinary gpu render before active-annotation decode, lease, and prepareFrameInputs', async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);

  vi.stubGlobal('VideoFrame', class {});
  const rawFrames: Array<{ close: ReturnType<typeof vi.fn> }> = [];
  const baseSample = io.sample.getMockImplementation()!;
  io.sample.mockImplementation(async (time: number) => {
    const sample = await baseSample(time);
    if (!sample) return null;
    return {
      ...sample,
      toVideoFrame: vi.fn(() => {
        const raw = { close: vi.fn() };
        rawFrames.push(raw);
        return raw;
      }),
    };
  });

  const annotationScopeRelease = vi.fn();
  const annotationScope = { ready: Promise.resolve(), release: annotationScopeRelease };
  io.prepareFrameInputs.mockImplementation((_prepared: unknown, request: { resultTime?: number }) =>
    request?.resultTime === 8 ? annotationScope : undefined
  );
  io.maximumInFlight.mockImplementation((_scene: unknown, resultTime?: number): 1 | 2 =>
    resultTime === undefined || (resultTime >= 8 && resultTime < 8.5) ? 1 : 2
  );

  const render0Entered = Promise.withResolvers<void>();
  const render0Gate = Promise.withResolvers<void>();
  const render1Entered = Promise.withResolvers<void>();
  const render1Gate = Promise.withResolvers<void>();
  let activeRenders = 0;
  let peakRenders = 0;
  let renderCount = 0;
  const gpu = createGpuPresentationBackend();
  io.renderPresentation.mockImplementation(
    async (_frame: unknown, acquireOutput: GpuPresentationAcquireOutput) => {
      const index = renderCount++;
      activeRenders += 1;
      peakRenders = Math.max(peakRenders, activeRenders);
      try {
        if (index === 0) {
          render0Entered.resolve();
          await render0Gate.promise;
        } else if (index === 1) {
          render1Entered.resolve();
          await render1Gate.promise;
        }
        return gpuPresentationSurfaceLease(acquireOutput, gpu.backend);
      } finally {
        activeRenders -= 1;
      }
    }
  );

  const input: ParallelGpuMainInput = {
    ...fixture(),
    renderer: 'gpu',
    preparedScene: true,
    maximumLeasedFrames: 2,
    maximumInFlight: 2,
    plannedMainTimes: () => [0, 1, 1.5],
  };
  const owner = await open(input);

  let preparedBeforeDrain = 0;
  let timesBeforeDrain: number[] = [];
  let rawCountBeforeDrain = 0;
  let prepareFrameInputsBeforeDrain = 0;
  let rendersBeforeDrain = 0;
  let timesDuringExclusive: number[] = [];
  let rawCountDuringExclusive = 0;
  let prepareFrameInputsDuringExclusive = 0;
  let rendersDuringExclusive = 0;
  let annotationReleasedDuringExclusive = 0;
  let annotationReleasedAfterExclusive = 0;
  let frame1SampleClosedAfterExclusive = 0;
  let frame1RawClosedAfterExclusive = 0;
  let r0:
    | Awaited<
        ReturnType<typeof observeSettlement<Awaited<ReturnType<typeof renderAtTimeWithOutput>>>>
      >
    | undefined;
  let r1: typeof r0;
  let r2: typeof r0;
  const s0 = observeSettlement(renderAtTimeWithOutput(owner, 0, { output: 'gpu-surface' }));
  let s1:
    | ReturnType<typeof observeSettlement<Awaited<ReturnType<typeof renderAtTimeWithOutput>>>>
    | undefined;
  let s2: typeof s1;
  try {
    // Ordinary frame 0 (resultTime 7.0) enters GPU render and blocks on its fence.
    await render0Entered.promise;

    // Active-annotation frame 1 (resultTime 8.0) must drain frame 0 before any capture or input lease.
    s1 = observeSettlement(renderAtTimeWithOutput(owner, 1, { output: 'gpu-surface' }));
    await flushParallelMainMicrotasks(32);
    preparedBeforeDrain = io.prepare.mock.calls.length;
    timesBeforeDrain = [...io.times];
    rawCountBeforeDrain = rawFrames.length;
    prepareFrameInputsBeforeDrain = io.prepareFrameInputs.mock.calls.length;
    rendersBeforeDrain = io.renderPresentation.mock.calls.length;

    // Drain ordinary frame 0.
    render0Gate.resolve();
    r0 = await s0;
    if (r0.ok) r0.value.release();

    // After drain, active-annotation frame 1 captures and runs exclusively.
    await render1Entered.promise;
    s2 = observeSettlement(renderAtTimeWithOutput(owner, 1.5, { output: 'gpu-surface' }));
    await flushParallelMainMicrotasks(32);
    timesDuringExclusive = [...io.times];
    rawCountDuringExclusive = rawFrames.length;
    prepareFrameInputsDuringExclusive = io.prepareFrameInputs.mock.calls.length;
    rendersDuringExclusive = io.renderPresentation.mock.calls.length;
    annotationReleasedDuringExclusive = annotationScopeRelease.mock.calls.length;

    // Complete active-annotation frame 1; its leases release and frame 2 then completes.
    render1Gate.resolve();
    r1 = await s1;
    if (r1.ok) r1.value.release();
    annotationReleasedAfterExclusive = annotationScopeRelease.mock.calls.length;
    frame1SampleClosedAfterExclusive = io.samples[1]?.close.mock.calls.length ?? 0;
    frame1RawClosedAfterExclusive = rawFrames[1]?.close.mock.calls.length ?? 0;

    r2 = await s2;
    if (r2.ok) r2.value.release();
  } finally {
    render0Gate.resolve();
    render1Gate.resolve();
    const settled0 = r0 ?? (await s0);
    const settled1 = r1 ?? (s1 ? await s1 : undefined);
    const settled2 = r2 ?? (s2 ? await s2 : undefined);
    if (settled0.ok) settled0.value.release();
    if (settled1?.ok) settled1.value.release();
    if (settled2?.ok) settled2.value.release();
    owner.dispose();
    process.off('unhandledRejection', onUnhandled);
  }

  expect(preparedBeforeDrain).toBe(2);
  expect(timesBeforeDrain).toEqual([0]);
  expect(rawCountBeforeDrain).toBe(1);
  expect(prepareFrameInputsBeforeDrain).toBe(1);
  expect(rendersBeforeDrain).toBe(1);
  expect(timesDuringExclusive).toEqual([0, 1]);
  expect(rawCountDuringExclusive).toBe(2);
  expect(prepareFrameInputsDuringExclusive).toBe(2);
  expect(rendersDuringExclusive).toBe(2);
  expect(annotationReleasedDuringExclusive).toBe(0);
  expect(annotationReleasedAfterExclusive).toBe(1);
  expect(frame1SampleClosedAfterExclusive).toBe(1);
  expect(frame1RawClosedAfterExclusive).toBe(1);
  expect(peakRenders).toBe(1);
  expect(r0?.ok).toBe(true);
  expect(r1?.ok).toBe(true);
  expect(r2?.ok).toBe(true);
  expect(io.stream).toHaveBeenCalledOnce();
  expect(io.single).not.toHaveBeenCalled();
  expect(io.times).toEqual([0, 1, 1.5]);
  expect(io.samples).toHaveLength(3);
  expect(io.samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
  expect(rawFrames).toHaveLength(3);
  expect(rawFrames.every((frame) => frame.close.mock.calls.length === 1)).toBe(true);
  expect(io.preparedReleases).toHaveLength(3);
  expect(io.preparedReleases.every((release) => release.mock.calls.length === 1)).toBe(true);
  expect(annotationScopeRelease).toHaveBeenCalledOnce();
  expect(io.rendererDispose).toHaveBeenCalledOnce();
  expect(io.inputs[0]!.dispose).toHaveBeenCalledOnce();
  expect(unhandled).toEqual([]);
});

it('reuses the covering freeze sample for a sub-tick tail before a cut', async () => {
  io.resolution = 60;
  const args = fixture();
  args.edits = [
    {
      id: 'hold',
      kind: 'freeze',
      start: 1.19,
      end: 1.19,
      requestedStart: 1.19,
      requestedEnd: 1.19,
      duration: 1,
      frameTime: 71 / 60,
      frameDuration: 2 / 60,
    },
    { id: 'cut', kind: 'cut', start: 1.2, end: 2, requestedStart: 1.2, requestedEnd: 2 },
  ];
  const owner = await open(args);
  for (const time of [2.18, 2.193, 2.2]) {
    const frame = await owner.renderAtTime(time);
    frame.release();
  }
  expect(io.times).toEqual([71 / 60, 71 / 60, 2]);
});

it('refuses a sub-tick gap across a cut without a covering freeze', async () => {
  io.resolution = 60;
  const args = fixture();
  args.edits = [
    { id: 'cut1', kind: 'cut', start: 0.5, end: 1.19, requestedStart: 0.5, requestedEnd: 1.19 },
    { id: 'cut2', kind: 'cut', start: 1.2, end: 2, requestedStart: 1.2, requestedEnd: 2 },
  ];
  const owner = await open(args);
  await expect(owner.renderAtTime(0.503)).rejects.toThrow('no representable tick');
});

it('renders the physical frame inside a smooth speed ramp at global effect time', async () => {
  io.resolution = 80000;
  const args = fixture();
  const ramp = SpeedRamp.create(
    { sourceStart: 0, sourceEnd: 3, inSeconds: 1, outSeconds: 0, curve: 'smooth' },
    { mode: 'speed', rate: 2 }
  ).store();
  args.edits = [
    {
      id: 'speed',
      kind: 'speed',
      start: 0,
      end: 3,
      requestedStart: 0,
      requestedEnd: 3,
      rate: 2,
      audio: 'speed',
      ramp,
    },
  ];
  const owner = await open(args);
  const frame = await owner.render(candidate(0.5));
  expect(io.times).toEqual([0.59375]);
  expect(io.render).toHaveBeenCalledWith(
    expect.objectContaining({ sourceTime: 0.59375, resultTime: 7.5 })
  );
  frame.release();
});
