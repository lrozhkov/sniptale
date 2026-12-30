import { createSourceImageFilter } from '../../features/image-filters/contract';
import { compileSourceImageFilters } from '../../features/image-filters/plan';
import { planSourceImageFilterReadback } from '../../features/image-filters/reference';
import type { ExportEnhancer } from '../../features/video/composition/export-enhancement/enhancer';
import { planEnhancedRegion } from '../../features/video/composition/export-enhancement/region-plan';
import { createGlTransitionCanvas } from '../../features/video/composition/canvas/gl-transition';
import { createGlTransitionSelection } from '../../features/video/project/transition/gl-catalog';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { resolveQuickEditEffectiveState } from '../../features/video/review/advanced/effective';
import { planReviewPresentationSequence } from '../../features/video/review/presentation-sequence';
import { createBundledAnimationReader } from '../../features/video/review/annotation-effects/bundled-animation.test-support';
import { resolveEffectControlDefault } from '@sniptale/runtime-contracts/effect-controls';
import type {
  EffectRuntimeFrameResult,
  EffectRuntimeRenderCommand,
} from '../../contracts/effect-runtime/types';
import { createNewWorkspacePresentationSettings } from '../../features/video/review/advanced/presentation';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { RenderResources } from '../../features/video/composition/canvas/render-resources';
import { createReviewPreviewRenderer } from './render-preview';
import { createReviewFramePreparationScheduler } from '../video/preview-frame-preparation';
import * as previewScene from './preview-scene';
import {
  createQuickEditWebcam,
  quickEditWebcamScreenPlacementAt,
} from '../../features/video/review/advanced/webcam';
import { reviewCutTransitionAt } from '../../features/video/review/cuts';
import { DEFAULT_CAMERA_DEPTH as DEFAULT_QUICK_EDIT_DEPTH } from '../../features/video/project/motion/spatial';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import {
  addReviewTextFragment,
  createReviewCaptionSettings,
  createReviewTextDocument,
} from '../../features/video/review/text-document';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { createCanvasComment } from '../../features/video/review/comments';
import { evaluateQuickEditCameraAtTime } from '../../features/video/review/advanced/scene';
import { reviewPresentedGeometry } from './gpu-preview-geometry';
import { protectPreviewInputs } from './privacy';
import { ReviewGpuPreviewOverlapError } from './gpu-preview';
import { createReviewExportDiagnostics } from './export-diagnostics';
import { EffectRuntimeFrameError } from '../../features/video/composition/effect-runtime/runtime/frame-error';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import {
  createReviewPrivacy,
  createReviewRectangle,
  switchReviewShape,
} from '../../features/video/review/annotation-effects/shape';
import { shapeParent } from '../../features/video/project/motion/shape-parent';
import * as annotationGraphics from '../../features/video/composition/draw/annotation-graphics';
import { legacyReviewTextAppearance } from '../../features/video/review/annotation-effects/text-appearance';
import { reviewAnnotationLayers } from '../../features/video/composition/draw/annotation-text';
import {
  createQuickEditSourceStyle,
  projectQuickEditSourceStyles,
} from '../../features/video/review/advanced/source-style';
import * as sourceImageFilter from '../../features/video/composition/canvas/source-image-filter';
import { QuickEditExportUnavailable } from './export-unavailable';
import { anchorReviewVisualSource } from '../../features/video/review/visual-anchor';
import { createPreviewRenderResources } from './preview-render-resources';
import { resolvePreviewRenderAllocation } from './preview-render-allocation';
import { REVIEW_CLICK_DEFAULT } from '../../features/video/review/advanced/click-animation';
import {
  resolveReviewCursorFrame,
  type ReviewCursorRecordedFacts,
} from '../../features/video/review/advanced/cursor-appearance';
import { normalizeVideoProjectCursorSkin } from '../../features/video/project/cursor';
import type { ReviewPreviewStyleResources } from './preview-source-style';

const io = vi.hoisted(() => ({
  order: [] as string[],
  gl: vi.fn(),
  frame: vi.fn(),
  sceneBackground: vi.fn(),
  overlays: vi.fn(),
  webcam: vi.fn(),
  keys: vi.fn(),
  blackout: vi.fn(),
  transition: vi.fn(),
  watermark: vi.fn(),
  header: vi.fn(),
  spatial: vi.fn(),
  background: vi.fn(),
  captionPreparation: vi.fn(),
  gpu: vi.fn(),
}));
vi.mock('../../features/video/composition/canvas/gl-transition', async (original) => {
  const actual =
    await original<typeof import('../../features/video/composition/canvas/gl-transition')>();
  return {
    ...actual,
    createGlTransitionCanvas: (args: Parameters<typeof actual.createGlTransitionCanvas>[0]) =>
      actual.createGlTransitionCanvas(args, io.gl),
  };
});
vi.mock('./gpu-preview', async (original) => ({
  ...(await original<typeof import('./gpu-preview')>()),
  createReviewGpuPreview: (...args: unknown[]) => io.gpu(...args),
}));
vi.mock('./render-captions', async (original) => {
  const actual = await original<typeof import('./render-captions')>();
  return {
    ...actual,
    prepareReviewCaptions: (...args: Parameters<typeof actual.prepareReviewCaptions>) => {
      io.captionPreparation(...args);
      return actual.prepareReviewCaptions(...args);
    },
  };
});
vi.mock('./scene-frame', () => ({
  drawReviewSceneFrame: io.frame,
  drawReviewSceneBackground: io.sceneBackground,
}));
vi.mock('./render-scene-overlays', () => ({ drawReviewSceneOverlays: io.overlays }));
vi.mock('./render-webcam', () => ({ drawReviewWebcam: io.webcam }));
vi.mock('./render-key-animation', () => ({ drawReviewKeys: io.keys }));
vi.mock('./cut-transition-frames', async (original) => ({
  ...(await original<typeof import('./cut-transition-frames')>()),
  paintReviewCutTransition: io.transition,
  paintReviewCutBlackout: io.blackout,
}));
vi.mock('../../features/video/composition/canvas/watermark', () => ({
  createWatermarkRenderer: io.watermark,
  measureWatermark: async (...args: unknown[]) => ({
    cache: null,
    source: null,
    paint: (assets: unknown) => io.watermark(args[0], args[1], assets, args[2], args[3]),
  }),
}));
vi.mock('./window-header', async (original) => ({
  ...(await original<typeof import('./window-header')>()),
  loadReviewWindowHeader: io.header,
  reviewWindowHeaderUrl: () => 'local-header',
}));
vi.mock('../../features/video/composition/canvas/spatial-renderer', () => ({
  createReviewSpatialRenderer: io.spatial,
}));
vi.mock('./scene-background', () => ({ createReviewBackgroundPainter: io.background }));

const size = { width: 1920, height: 1080 };
const dimensions = { canonical: size, backing: { width: 640, height: 360 } };
function scene(): Parameters<ReturnType<typeof createReviewPreviewRenderer>['prepare']>[0] {
  return {
    source: { ...size },
    background: { enabled: false },
    zoomRegions: [],
    comments: [],
    keys: [],
    clicks: [],
  };
}
function frame(): Parameters<ReturnType<typeof createReviewPreviewRenderer>['render']>[1] {
  return {
    generation: 7,
    sourceTime: 1,
    resultTime: 2,
    source: { timestamp: 0.98, backing: dimensions.backing, draw: vi.fn() },
  };
}
function setup() {
  const leases: { release: ReturnType<typeof vi.fn>; context: CanvasRenderingContext2D }[] = [];
  const reservations: ReturnType<typeof vi.fn>[] = [];
  const resources: RenderResources = {
    canvas: vi.fn((_role, bounds) => {
      const canvas = Object.defineProperty({ ...bounds }, 'ownerDocument', {
        value: typeof document === 'undefined' ? null : document,
        configurable: true,
      }) as unknown as HTMLCanvasElement;
      const context = Object.defineProperty(
        {
          save: vi.fn(),
          restore: vi.fn(),
          setTransform: vi.fn(),
          clearRect: vi.fn(),
          rect: vi.fn(),
          clip: vi.fn(),
          scale: vi.fn(),
          rotate: vi.fn(),
          translate: vi.fn(),
          drawImage: vi.fn(),
          fillRect: vi.fn(() => io.order.push('outer-fade')),
          measureText: vi.fn((text: string) => ({ width: text.length * 8 })),
          beginPath: vi.fn(),
          roundRect: vi.fn(),
          fill: vi.fn(),
          strokeText: vi.fn(),
          fillText: vi.fn(() => io.order.push('captions')),
        },
        'canvas',
        { value: canvas, configurable: true }
      ) as unknown as CanvasRenderingContext2D;
      const release = vi.fn();
      leases.push({ release, context });
      return { canvas, context, release };
    }),
    bytes: vi.fn(() => {
      const release = vi.fn();
      reservations.push(release);
      return { release };
    }),
  };
  return { resources, leases, reservations };
}

const readAnimation = createBundledAnimationReader();
async function annotationsFixture() {
  const input = scene();
  const { document, snapshot } = readAnimation('title');
  input.annotationEffects = {
    lane: {
      enabled: true,
      instances: ['content', 'viewport'].map((attachment, order) => ({
        id: `annotation-${attachment}`,
        snapshotId: snapshot.id,
        start: 0,
        end: 12,
        enabled: true,
        attachment: attachment === 'content' ? 'content' : 'viewport',
        order,
        transform: { x: 0.2, y: 0.3, width: 0.4, height: 0.15, rotation: 0 },
        controls: Object.fromEntries(
          document.controls.map((control) => [
            control.id,
            resolveEffectControlDefault(control, 'en'),
          ])
        ),
      })),
    },
    snapshots: [snapshot],
    segments: buildReviewTimeMap(12, []),
  };
  const bitmaps: { width: number; height: number; close: ReturnType<typeof vi.fn> }[] = [];
  const success = (request: EffectRuntimeRenderCommand): EffectRuntimeFrameResult => {
    const bitmap = { width: request.renderWidth, height: request.renderHeight, close: vi.fn() };
    bitmaps.push(bitmap);
    return {
      kind: 'frame',
      bitmap,
      width: bitmap.width,
      height: bitmap.height,
      requestId: request.requestId,
      effectInstanceId: request.effectInstanceId,
      snapshotId: request.snapshotId,
      sequenceId: request.sequenceId,
      acknowledged: {
        documentId: request.documentRef.id,
        assetSelectionId: request.assetSelectionRef.id,
      },
    };
  };
  const executor = {
    renderFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => success(request)),
    dispose: vi.fn(),
  };
  return { input, executor, bitmaps, success };
}

it('renders three same-time annotations once for both Canvas transition endpoints', async () => {
  const f = await annotationsFixture();
  const lane = f.input.annotationEffects!.lane;
  lane.instances = [...lane.instances, { ...lane.instances[0]!, id: 'third-annotation', order: 2 }];
  const { resources } = setup();
  const renderer = createReviewPreviewRenderer({ resources, annotationExecutor: () => f.executor });
  const signal = new AbortController().signal;
  const prepared = await renderer.prepare(f.input, dimensions, signal);
  const moving = { timestamp: 1.8, draw: vi.fn(), close: vi.fn() };
  const fixed = { timestamp: 2, draw: vi.fn(), close: vi.fn() };
  const plan = {
    id: 'join',
    type: 'dissolve' as const,
    seam: 2,
    before: 1,
    after: 1,
    sourceSplit: 2,
    left: { start: 0, end: 2 },
    right: { start: 2, end: 12 },
  };
  try {
    (
      await renderer.render(prepared, {
        ...frame(),
        source: { ...frame().source, ...moving },
        resultTime: 1.8,
        sourceTime: 1.8,
        transition: {
          blend: { plan, incoming: 0.4, beforeSeam: true, black: 0.8 },
          frames: { left: fixed, right: fixed },
        },
      })
    ).release();
    expect(f.executor.renderFrame).toHaveBeenCalledTimes(3);
    const painted = io.overlays.mock.calls.slice(-2).map(([draw]) => draw.annotationFrames);
    expect(painted[0]).toHaveLength(3);
    expect(painted[0]).toBe(painted[1]);
    expect(f.bitmaps.every(({ close }) => close.mock.calls.length === 1)).toBe(true);
  } finally {
    prepared.release();
    renderer.dispose();
  }
});

it('awaits plans, accounts for unique sources/outputs and releases them after painting', async () => {
  const f = await annotationsFixture();
  const { resources, reservations } = setup();
  const replaceLimits = vi.fn();
  const renderer = createReviewPreviewRenderer({
    resources,
    annotationExecutor: () => f.executor,
    allocation: { describe: allocationInput, replaceLimits },
  });
  const prepared = await renderer.prepare(f.input, dimensions, new AbortController().signal);
  expect(resources.bytes).toHaveBeenCalledWith(
    'annotation-immutable-sources',
    f.input.annotationEffects!.snapshots[0]!.retainedByteLength
  );
  const output = await renderer.render(prepared, frame());
  expect(output.context.imageSmoothingEnabled).toBe(true);
  expect(output.context.imageSmoothingQuality).toBe('high');
  expect(f.executor.renderFrame.mock.calls.map(([request]) => request.effectInstanceId)).toEqual([
    'annotation-content',
    'annotation-viewport',
  ]);
  expect(
    io.overlays.mock.calls
      .at(-1)![0]
      .annotationFrames.map(
        (entry: { instance: { attachment: string } }) => entry.instance.attachment
      )
  ).toEqual(['content', 'viewport']);
  const bitmapBytes = f.bitmaps.reduce((sum, bitmap) => sum + bitmap.width * bitmap.height * 4, 0);
  const declared = f.input.annotationEffects!.snapshots[0]!.retainedByteLength;
  expect(replaceLimits.mock.calls.at(-1)![0].maximumManagedBytes).toBeGreaterThanOrEqual(
    dimensions.backing.width * dimensions.backing.height * 4 + 1400 + declared + bitmapBytes
  );
  for (const bitmap of f.bitmaps) {
    expect(resources.bytes).toHaveBeenCalledWith(
      'annotation-output-bitmap',
      bitmap.width * bitmap.height * 4
    );
    expect(bitmap.close).toHaveBeenCalledOnce();
  }
  expect(reservations[0]).not.toHaveBeenCalled();
  renderer.dispose();
  expect(reservations[0]).toHaveBeenCalledOnce();
  output.release();
});

it('refuses parent annotation bitmap admission before sandbox execution and releases staging', async () => {
  const f = await annotationsFixture();
  const { resources, leases } = setup();
  const replaceLimits = vi.fn();
  const renderer = createReviewPreviewRenderer({
    resources,
    annotationExecutor: () => f.executor,
    allocation: { describe: allocationInput, replaceLimits },
  });
  const prepared = await renderer.prepare(f.input, dimensions, new AbortController().signal);
  replaceLimits.mockImplementation(() => {
    // Refuse bitmap admission after staging exists, independently of embedded font byte size.
    if (leases.length > 0) throw new Error('annotation admission refused');
  });
  await expect(renderer.render(prepared, frame())).rejects.toThrow('admission refused');
  expect(f.executor.renderFrame).not.toHaveBeenCalled();
  expect(leases.at(-1)!.release).toHaveBeenCalledOnce();
  renderer.dispose();
});

it.each(['abort', 'dispose', 'supersede'] as const)(
  'late annotation output after %s cannot publish or retain captured raster resources',
  async (kind) => {
    const f = await annotationsFixture();
    f.input.annotationEffects!.lane.instances.splice(1);
    const { resources, leases } = setup();
    const renderer = createReviewPreviewRenderer({
      resources,
      annotationExecutor: () => f.executor,
    });
    const prepared = await renderer.prepare(f.input, dimensions, new AbortController().signal);
    let finish!: (result: EffectRuntimeFrameResult) => void;
    let begin!: () => void;
    const started = new Promise<void>((resolve) => {
      begin = resolve;
    });
    f.executor.renderFrame.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
          begin();
        })
    );
    const controller = new AbortController();
    const rendering = renderer.render(prepared, frame(), controller.signal);
    const rejected = expect(rendering).rejects.toThrow();
    await started;
    await expect(renderer.render(prepared, frame())).rejects.toThrow('already admitted');
    expect(io.frame).not.toHaveBeenCalled();
    if (kind === 'abort') controller.abort();
    else if (kind === 'dispose') renderer.dispose();
    else await renderer.prepare(scene(), dimensions, new AbortController().signal);
    finish(f.success(f.executor.renderFrame.mock.calls[0]![0]));
    await rejected;
    expect(io.frame).not.toHaveBeenCalled();
    expect(f.bitmaps[0]!.close).toHaveBeenCalledOnce();
    expect(leases[0]!.release).toHaveBeenCalledOnce();
    renderer.dispose();
  }
);
beforeEach(() => {
  io.order.length = 0;
  io.frame.mockImplementation((_context, request) => {
    io.order.push('scene');
    request.drawOverlays?.(null);
  });
  io.sceneBackground.mockImplementation(() => {});
  io.overlays.mockImplementation(() => io.order.push('overlays'));
  io.webcam.mockImplementation(() => io.order.push('webcam'));
  io.keys.mockImplementation(() => io.order.push('keys'));
  io.blackout.mockImplementation(() => io.order.push('blackout'));
  io.transition.mockImplementation(() => io.order.push('transition'));
  io.watermark.mockImplementation(async () => ({
    bounds: { x: 1, y: 1, width: 10, height: 10 },
    draw: () => io.order.push('watermark'),
    dispose: vi.fn(),
  }));
  io.background.mockImplementation(() => ({ draw: vi.fn(), dispose: vi.fn() }));
  io.spatial.mockImplementation(() => ({ dispose: vi.fn() }));
  io.header.mockResolvedValue({ width: 640, height: 30, close: vi.fn() });
  vi.stubGlobal('document', {
    fonts: { ready: Promise.resolve(), load: vi.fn(async () => [{ status: 'loaded' }]) },
  });
});

it.each([false, true])(
  'returns Standard geometry for the effective follow/orbit frame and actual camera override: %s',
  async (overridden) => {
    const advanced = createQuickEditAdvancedState();
    advanced.ui.mode = 'advanced';
    advanced.ui.tracks.zoom = true;
    advanced.zoom.enabled = true;
    advanced.cursorFocusPath = {
      version: 1,
      mode: 'follow',
      gapPolicy: 'hold',
      smoothing: 0.5,
      sensitivity: 0.5,
      segments: [
        {
          id: 'path',
          binding: { kind: 'project' },
          start: 0,
          end: 6,
          keys: [
            {
              id: 'a',
              time: 0,
              x: 0.2,
              y: 0.4,
              anchor: 'manual',
              authored: true,
              interpolation: 'smooth',
            },
            {
              id: 'b',
              time: 6,
              x: 0.8,
              y: 0.4,
              anchor: 'manual',
              authored: true,
              interpolation: 'smooth',
            },
          ],
        },
      ],
    };
    advanced.zoom.regions = [
      {
        ...createQuickEditZoomRegion({ id: 'follow', at: 0, duration: 6, endMax: 6 }),
        followCursor: true,
        transform: { scale: 2.5, centerX: 0.5, centerY: 0.5 },
        enter: { type: 'none', duration: 0 },
        exit: { type: 'none', duration: 0 },
        cursorComposition: { mode: 'orbit', amount: 0.5, smoothness: 0.5 },
      },
    ];
    const effective = resolveQuickEditEffectiveState(advanced);
    const input = scene();
    const effectiveScene = { ...input, zoomRegions: effective.zoomRegions };
    const actual = frame();
    const following = evaluateQuickEditCameraAtTime(effective.zoomRegions, actual.resultTime, {
      ...input,
      output: dimensions.backing,
    });
    expect(following.centerX).not.toBe(0.5);
    expect(following.spatial?.rotation).not.toEqual([0, 0, 0, 1]);
    if (overridden) actual.cameraTransform = { ...following, scale: 1.75, centerX: 0.45 };
    actual.recordingHistory = {
      read: vi.fn(async () => ({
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
        effective,
        keyCues: [],
        clickCues: [],
      })),
      dispose() {},
    };
    const expected = reviewPresentedGeometry(
      effectiveScene,
      dimensions,
      actual.resultTime,
      actual.cameraTransform ?? following
    );
    const { resources } = setup();
    const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
    const prepared = await renderer.prepare(input, dimensions, new AbortController().signal);
    const output = await renderer.render(prepared, actual);
    try {
      expect(output.renderer.backend).toBe('legacy');
      expect(output.geometry).toEqual({
        ...expected,
        generation: actual.generation,
        sceneGeneration: prepared.generation,
      });
      expect(output.geometry?.scene.zoomRegions[0]?.cursorFocus).toBeDefined();
      expect(output.geometry?.scene.zoomRegions[0]?.cursorComposition?.mode).toBe('orbit');
      expect(io.frame.mock.lastCall![1].commentSpace.layout).toEqual(expected.layout);
      expect(io.frame.mock.lastCall![1].cameraScale).toBe(expected.camera.scale);
    } finally {
      output.release();
      prepared.release();
      renderer.dispose();
    }
  }
);

it('paints cached captions before blackout and retains editor comment visibility', async () => {
  const { resources, leases } = setup();
  const renderer = createReviewPreviewRenderer({ resources, readAsset: async () => null });
  const input = scene();
  input.showEditorComments = true;
  input.comments = [
    {
      ...createCanvasComment({ id: 'editor', position: { x: 0.5, y: 0.9 } }),
      renderToVideo: false,
      resolvedText: 'Editor only',
    },
  ];
  input.captions = {
    settings: { ...createReviewCaptionSettings(), enabled: true },
    segments: buildReviewTimeMap(5, []),
    document: {
      version: 1,
      fragments: [
        {
          id: 'caption',
          text: 'Caption',
          originalText: 'Caption',
          start: 0,
          end: 5,
          timeDomain: 'result',
          alignment: 'manual',
          revision: 0,
          timingRevision: 0,
          showInVideo: true,
        },
      ],
    },
  };
  const prepared = await renderer.prepare(input, dimensions, new AbortController().signal);
  expect(prepared.captionConflicts).toEqual([]);
  const measured = leases.reduce(
    (total, lease) => total + vi.mocked(lease.context.measureText).mock.calls.length,
    0
  );
  const output = await renderer.render(prepared, frame());
  expect(io.order).toEqual(['scene', 'overlays', 'keys', 'watermark', 'captions', 'blackout']);
  expect(io.overlays.mock.calls[0]![0].scene.comments[0].renderToVideo).toBe(true);
  expect(input.comments[0]!.renderToVideo).toBe(false);
  expect(
    leases.reduce(
      (total, lease) => total + vi.mocked(lease.context.measureText).mock.calls.length,
      0
    )
  ).toBe(measured);
  output.release();
  prepared.release();
  renderer.dispose();
  expect(leases.every((lease) => lease.release.mock.calls.length === 1)).toBe(true);
});
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it('reuses an unchanged scene revision while admitting independent frame leases', async () => {
  const { resources } = setup();
  const renderer = createReviewPreviewRenderer({ resources });
  const key = vi.spyOn(previewScene, 'reviewPreviewSceneKey');
  const input = scene();
  const revision = {};
  const firstFrame = new AbortController();
  const signal = new AbortController().signal;
  try {
    const first = await renderer.prepare(input, dimensions, firstFrame.signal, revision);
    const next = await renderer.prepare(input, structuredClone(dimensions), signal, revision);
    firstFrame.abort();
    const output = await renderer.render(next, frame());
    expect(output).toMatchObject({ resultTime: 2 });
    output.release();
    expect(next).not.toBe(first);
    expect(next.generation).toBe(first.generation);
    expect(key).toHaveBeenCalledOnce();
    next.release();

    await expect(
      renderer.prepare(input, dimensions, firstFrame.signal, revision)
    ).rejects.toThrow();
    expect(key).toHaveBeenCalledOnce();
    const resized = { ...dimensions, backing: { width: 800, height: 450 } };
    const newerRevision = {};
    for (const [source, size, token] of [
      [input, resized, revision],
      [input, resized, newerRevision],
      [{ ...input }, resized, newerRevision],
      [input, resized, undefined],
      [input, resized, undefined],
    ] as const) {
      (await renderer.prepare(source, size, signal, token)).release();
    }
    expect(key).toHaveBeenCalledTimes(6);
  } finally {
    renderer.dispose();
    key.mockRestore();
  }
});

it('composes admitted frames in layer order from frozen settings and reports actual source time', async () => {
  const { resources, leases } = setup();
  const renderer = createReviewPreviewRenderer({ resources });
  const input = scene();
  const prepared = await renderer.prepare(input, dimensions, new AbortController().signal);
  input.source.width = 100;
  const output = await renderer.render(prepared, frame());
  expect(output).not.toBeInstanceOf(Promise);
  expect(io.order).toEqual(['scene', 'overlays', 'keys', 'watermark', 'blackout']);
  expect(output).toMatchObject({
    generation: 7,
    sourceTime: 1,
    resultTime: 2,
    representedMediaTime: 0.98,
  });
  expect(io.frame.mock.calls[0]![1]).toMatchObject({
    canvas: dimensions.backing,
    commentSpace: { canvas: dimensions.canonical },
    sourceTime: 1,
    resources,
  });
  expect(leases[0]!.context.scale).toHaveBeenCalledWith(1 / 3, 1 / 3);
  expect(io.keys.mock.calls[0]![3]).toEqual(dimensions.canonical);
  renderer.dispose();
  expect(leases[0]!.release).not.toHaveBeenCalled();
  output.release();
  expect(leases[0]!.release).toHaveBeenCalledOnce();
});

it('passes the same authored layout inputs at both qualities and scales paint values once', async () => {
  const { resources } = setup();
  const renderer = createReviewPreviewRenderer({ resources });
  const input = scene();
  input.source = { width: 1920, height: 1080 };
  input.background = {
    enabled: true,
    type: 'solid',
    color: '#ffffff',
    layout: { padding: 60, cornerRadius: 30, blur: 12 },
  };
  const prepared = await renderer.prepare(input, dimensions, new AbortController().signal);
  (await renderer.render(prepared, frame())).release();
  const args = io.frame.mock.calls[0]![1];
  expect(args.background.layout).toMatchObject({ padding: 60, cornerRadius: 10, blur: 4 });
  expect(args.sceneScale).toBe(1 / 3);
  expect(args.commentSpace.background.layout).toMatchObject({ cornerRadius: 30, blur: 12 });
  expect(args.layout.videoRect.width * 3).toBeCloseTo(args.commentSpace.layout.videoRect.width);
  renderer.dispose();
});

it('cancels a request lease without destroying the reusable background session cache', async () => {
  const { resources, reservations } = setup();
  const bitmap = { width: 2000, height: 1000, close: vi.fn() };
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => bitmap)
  );
  const renderer = createReviewPreviewRenderer({
    resources,
    readAsset: async () => new Blob(['image']),
  });
  const input = scene();
  input.background = {
    enabled: true,
    type: 'image',
    assetId: 'logo',
    imageFit: 'contain',
    layout: { padding: 0, cornerRadius: 0 },
  };
  const controller = new AbortController();
  const prepared = await renderer.prepare(input, dimensions, controller.signal);
  expect(resources.bytes).toHaveBeenCalledWith('preview-background-bitmap', 8_000_000);
  controller.abort();
  expect(bitmap.close).not.toHaveBeenCalled();
  expect(reservations[0]).not.toHaveBeenCalled();
  await expect(renderer.render(prepared, frame())).rejects.toThrow('stale');
  const next = await renderer.prepare(input, dimensions, new AbortController().signal);
  expect(createImageBitmap).toHaveBeenCalledOnce();
  (await renderer.render(next, frame())).release();
  next.release();
  renderer.dispose();
  expect(bitmap.close).toHaveBeenCalledOnce();
  expect(reservations[0]).toHaveBeenCalledOnce();
});

it('rejects superseded preparation and closes its late decoded bitmap', async () => {
  const { resources } = setup();
  let finish!: (bitmap: ImageBitmap) => void;
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(
      () =>
        new Promise<ImageBitmap>((resolve) => {
          finish = resolve;
        })
    )
  );
  const renderer = createReviewPreviewRenderer({
    resources,
    readAsset: async () => new Blob(['image']),
  });
  const input = scene();
  input.background = {
    enabled: true,
    type: 'image',
    assetId: 'logo',
    imageFit: 'contain',
    layout: { padding: 0, cornerRadius: 0 },
  };
  const pending = renderer.prepare(input, dimensions, new AbortController().signal);
  const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  await Promise.resolve();
  const current = await renderer.prepare(scene(), dimensions, new AbortController().signal);
  const bitmap = { width: 10, height: 10, close: vi.fn() };
  finish(bitmap as unknown as ImageBitmap);
  await rejected;
  expect(bitmap.close).toHaveBeenCalledOnce();
  (await renderer.render(current, frame())).release();
  renderer.dispose();
});

it('passes the prepare owner signal to protected asset reads and rejects late bytes before decoding', async () => {
  const { resources, reservations } = setup();
  let finish!: (value: Blob) => void;
  const readAsset = vi.fn(
    (_reference: string, _signal: AbortSignal) =>
      new Promise<Blob>((resolve) => {
        finish = resolve;
      })
  );
  const decode = vi.fn(async () => ({ width: 10, height: 10, close: vi.fn() }));
  vi.stubGlobal('createImageBitmap', decode);
  const renderer = createReviewPreviewRenderer({ resources, readAsset });
  const input = scene();
  input.background = {
    enabled: true,
    type: 'image',
    assetId: 'project-asset:local',
    imageFit: 'contain',
    layout: { padding: 0, cornerRadius: 0 },
  };
  const controller = new AbortController();
  const pending = renderer.prepare(input, dimensions, controller.signal);
  const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  await vi.waitFor(() => expect(readAsset).toHaveBeenCalledOnce());
  const [reference, ownerSignal] = readAsset.mock.calls[0]!;
  expect(reference).toBe('project-asset:local');
  expect(ownerSignal.aborted).toBe(false);
  controller.abort();
  expect(ownerSignal.aborted).toBe(true);
  finish(new Blob(['private image']));
  await rejected;
  expect(decode).not.toHaveBeenCalled();
  expect(reservations).toHaveLength(0);
  const current = await renderer.prepare(scene(), dimensions, new AbortController().signal);
  (await renderer.render(current, frame())).release();
  renderer.dispose();
});

it('releases staging when a layer fails and permits an explicit render retry', async () => {
  const { resources, leases } = setup();
  const renderer = createReviewPreviewRenderer({ resources });
  const prepared = await renderer.prepare(scene(), dimensions, new AbortController().signal);
  io.overlays.mockImplementationOnce(() => {
    throw new Error('draw failed');
  });
  await expect(renderer.render(prepared, frame())).rejects.toThrow('draw failed');
  expect(leases[0]!.release).toHaveBeenCalledOnce();
  (await renderer.render(prepared, frame())).release();
  expect(leases[1]!.release).toHaveBeenCalledOnce();
  renderer.dispose();
});

it('reuses one spatial renderer over admitted frames and releases it when preparation changes', async () => {
  const { resources } = setup();
  const renderer = createReviewPreviewRenderer({ resources });
  const input = scene();
  input.zoomRegions = [
    {
      ...createQuickEditZoomRegion({ id: 'z', at: 0, duration: 3, endMax: 3 }),
      perspective: { enabled: true, rotateX: 10, rotateY: 20, rotateZ: 0, strength: 0.5 },
    },
  ];
  const prepared = await renderer.prepare(input, dimensions, new AbortController().signal);
  (await renderer.render(prepared, frame())).release();
  (await renderer.render(prepared, frame())).release();
  expect(io.spatial).toHaveBeenCalledOnce();
  const spatial = io.spatial.mock.results[0]!.value;
  await renderer.prepare(scene(), dimensions, new AbortController().signal);
  expect(spatial.dispose).toHaveBeenCalledOnce();
  await expect(renderer.render(prepared, frame())).rejects.toThrow('stale');
  renderer.dispose();
});

it('adapts only pressured live spatial work and retains full paused and output geometry', async () => {
  const { resources } = setup();
  const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
  const input = scene();
  input.zoomRegions = [
    {
      ...createQuickEditZoomRegion({ id: 'z', at: 0, duration: 4, endMax: 4 }),
      perspective: { enabled: true, rotateX: 10, rotateY: 20, rotateZ: 0, strength: 0.5 },
    },
  ];
  const lifetime = new AbortController().signal;
  const prepared = await renderer.prepare(input, dimensions, lifetime);
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  io.frame.mockImplementation(() => {
    now += 80;
  });
  for (let index = 0; index < 4; index++) {
    const resultTime = 1 + index / 30;
    const rendered = await renderer.render(prepared, {
      ...frame(),
      resultTime,
      playback: true,
      fps: 30,
      effectPixelLimit: dimensions.backing.width * dimensions.backing.height,
      preparationSignal: lifetime,
      readEffectPlaybackPressure: () => ({ resultTime, readyFrames: 0 }),
    });
    expect(rendered.canvas).toMatchObject(dimensions.backing);
    rendered.release();
  }
  expect(io.frame.mock.calls[0]![1].spatialWorkingOutput).toEqual({ width: 640, height: 360 });
  expect(io.frame.mock.lastCall![1].spatialWorkingOutput).toEqual({ width: 480, height: 270 });
  (await renderer.render(prepared, { ...frame(), effectPixelLimit: 100_000 })).release();
  expect(io.frame.mock.lastCall![1].spatialWorkingOutput).toBeUndefined();
  renderer.dispose();
});

it('prepares a neutral enabled pose without acquiring a GPU renderer', async () => {
  const { resources } = setup();
  const renderer = createReviewPreviewRenderer({ resources });
  const input = scene();
  input.zoomRegions = [
    {
      ...createQuickEditZoomRegion({ id: 'neutral', at: 0 }),
      perspective: { enabled: true, rotateX: 0, rotateY: 0, rotateZ: 0, strength: 0.9 },
    },
  ];
  const prepared = await renderer.prepare(input, dimensions, new AbortController().signal);
  (await renderer.render(prepared, frame())).release();
  expect(io.spatial).not.toHaveBeenCalled();
  renderer.dispose();
});

it('reuses scene preparation across request leases and rejects a released lease', async () => {
  const { resources } = setup();
  const renderer = createReviewPreviewRenderer({ resources });
  const input = scene();
  const first = await renderer.prepare(input, dimensions, new AbortController().signal);
  (await renderer.render(first, frame())).release();
  first.release();
  await expect(renderer.render(first, frame())).rejects.toThrow('stale');
  const next = await renderer.prepare(
    structuredClone(input),
    structuredClone(dimensions),
    new AbortController().signal
  );
  expect(io.watermark).toHaveBeenCalledOnce();
  expect(io.background).toHaveBeenCalledOnce();
  expect(next.generation).toBe(first.generation);
  (await renderer.render(next, frame())).release();
  next.release();
  renderer.dispose();
});

it('uses admitted transition endpoints and webcam pixels before the final scene blackout', async () => {
  const { resources, leases } = setup();
  const renderer = createReviewPreviewRenderer({ resources });
  const input = scene();
  input.webcam = createQuickEditWebcam('camera', { width: 640, height: 480 }, size);
  const prepared = await renderer.prepare(input, dimensions, new AbortController().signal);
  const admitted = frame();
  const blend = reviewCutTransitionAt(2, [
    {
      id: 'cut',
      type: 'fade-black',
      seam: 2,
      before: 0.5,
      after: 0.5,
      left: { start: 0, end: 1 },
      right: { start: 3, end: 5 },
    },
  ])!;
  const endpoint = { timestamp: 0.99, draw: vi.fn(), close: vi.fn() };
  admitted.transition = { blend, frames: { left: endpoint, right: { ...endpoint, timestamp: 3 } } };
  admitted.camera = {
    representedMediaTime: 0.96,
    generation: 12,
    source: { width: 640, height: 480 },
    placement: input.webcam.placement,
    drawable: { draw: vi.fn() },
  };
  const output = await renderer.render(prepared, admitted);
  expect(io.order).toEqual([
    'transition',
    'scene',
    'overlays',
    'webcam',
    'keys',
    'watermark',
    'blackout',
  ]);
  expect(io.transition.mock.calls[0]!.slice(2)).toEqual([
    blend,
    admitted.transition.frames,
    admitted.source,
  ]);
  expect(io.webcam.mock.calls[0]![5]).toBe(admitted.camera.drawable);
  expect(output).toMatchObject({ cameraMediaTime: 0.96, cameraGeneration: 12 });
  expect(endpoint.close).not.toHaveBeenCalled();
  expect(leases[1]!.release).toHaveBeenCalledOnce();
  output.release();
  prepared.release();
  renderer.dispose();
});

it('closes a decoded background when its retained reservation cannot be admitted', async () => {
  const { resources } = setup();
  vi.mocked(resources.bytes).mockImplementation(() => {
    throw new Error('allocation plan exceeded');
  });
  const bitmap = { width: 2000, height: 1000, close: vi.fn() };
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => bitmap)
  );
  const renderer = createReviewPreviewRenderer({
    resources,
    readAsset: async () => new Blob(['image']),
  });
  const input = scene();
  input.background = {
    enabled: true,
    type: 'image',
    assetId: 'logo',
    imageFit: 'contain',
    layout: { padding: 0, cornerRadius: 0 },
  };
  await expect(renderer.prepare(input, dimensions, new AbortController().signal)).rejects.toThrow(
    'allocation plan exceeded'
  );
  expect(bitmap.close).toHaveBeenCalledOnce();
  renderer.dispose();
  expect(bitmap.close).toHaveBeenCalledOnce();
});

function allocationInput(): NonNullable<
  Parameters<typeof createReviewPreviewRenderer>[0]['allocation']
> extends { describe(): infer T }
  ? T
  : never {
  return {
    publication: { backing: dimensions.backing, previousFront: { width: 10, height: 10 } },
    admission: {
      source: { kind: 'video-frame', allocationBytes: 1000 },
      camera: { retained: null, active: null },
      transition: null,
    },
    assets: {
      backgroundBitmap: null,
      headerBitmap: null,
      watermark: null,
      previousWatermarkCache: null,
    },
    background: null,
    scene: {
      transitionRaster: null,
      windowRaster: null,
      motionPass: null,
      spatial: null,
      spotlight: null,
      border: null,
      denseCommentGradient: null,
      denseBackgroundGradient: null,
    },
  };
}

it('admits bitmap and retained transition bytes before reservation and refreshes cached limits', async () => {
  const { resources } = setup();
  const bitmap = { width: 100, height: 50, close: vi.fn() };
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => bitmap)
  );
  const replaceLimits = vi.fn();
  const input = allocationInput();
  input.admission.transition = [
    { kind: 'video-frame', allocationBytes: 1000 },
    { kind: 'video-frame', allocationBytes: 2000 },
  ];
  const renderer = createReviewPreviewRenderer({
    resources,
    readAsset: async () => new Blob(['image']),
    allocation: { replaceLimits, describe: () => input },
  });
  const snapshot = scene();
  snapshot.background = {
    enabled: true,
    type: 'image',
    assetId: 'asset:background',
    imageFit: 'contain',
    layout: { padding: 0, cornerRadius: 0 },
  };
  const prepared = await renderer.prepare(snapshot, dimensions, new AbortController().signal);
  expect(replaceLimits.mock.calls[0]![0]).toMatchObject({
    maximumManagedBytes: 3400,
    maximumCanvases: 1,
  });
  expect(replaceLimits.mock.calls[1]![0]).toMatchObject({
    maximumManagedBytes: 23400,
    maximumCanvases: 1,
  });
  expect(replaceLimits.mock.invocationCallOrder[1]).toBeLessThan(
    vi.mocked(resources.bytes).mock.invocationCallOrder[0]!
  );
  expect(prepared.allocationAssets.backgroundBitmap).toEqual({ width: 100, height: 50 });
  expect(prepared.watermarkBounds).toEqual({ x: 1, y: 1, width: 10, height: 10 });
  prepared.release();
  const count = replaceLimits.mock.calls.length;
  input.publication.previousFront = { width: 20, height: 20 };
  const next = await renderer.prepare(
    { ...snapshot, zoomRegions: [createQuickEditZoomRegion({ id: 'camera-update', at: 0 })] },
    dimensions,
    new AbortController().signal
  );
  expect(replaceLimits).toHaveBeenCalledTimes(count + 1);
  expect(createImageBitmap).toHaveBeenCalledOnce();
  next.release();
  renderer.dispose();
});

it('closes discovered bitmap when exact admission is refused without reserving it', async () => {
  const { resources } = setup();
  const bitmap = { width: 100, height: 50, close: vi.fn() };
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => bitmap)
  );
  const renderer = createReviewPreviewRenderer({
    resources,
    readAsset: async () => new Blob(['image']),
    allocation: {
      describe: allocationInput,
      replaceLimits: (limits) => {
        if (limits.maximumManagedBytes > 400) throw new Error('admission refused');
      },
    },
  });
  const snapshot = scene();
  snapshot.background = {
    enabled: true,
    type: 'image',
    assetId: 'asset:background',
    imageFit: 'contain',
    layout: { padding: 0, cornerRadius: 0 },
  };
  await expect(
    renderer.prepare(snapshot, dimensions, new AbortController().signal)
  ).rejects.toThrow('admission refused');
  expect(bitmap.close).toHaveBeenCalledOnce();
  expect(resources.bytes).not.toHaveBeenCalled();
  renderer.dispose();
});

it('evaluates the immutable outer plan at each represented frame after watermark and blackout', async () => {
  const { resources, leases } = setup();
  const renderer = createReviewPreviewRenderer({ resources });
  const settings = createNewWorkspacePresentationSettings();
  settings.color = '#ff0000ff';
  const result = planReviewPresentationSequence({
    settings,
    mainDuration: 4,
    fragmentOffset: 0,
    includeBookends: true,
    rate: { numerator: 60, denominator: 1 },
  });
  if (!result.ok) throw new Error('Expected valid plan');
  const input = { ...scene(), outerFadePlan: result.plan };
  const prepared = await renderer.prepare(input, dimensions, new AbortController().signal);
  const first = await renderer.render(prepared, { ...frame(), resultTime: 0.2 });
  expect(io.order.slice(-3)).toEqual(['watermark', 'blackout', 'outer-fade']);
  expect(leases[0]!.context.fillRect).toHaveBeenCalledExactlyOnceWith(0, 0, 640, 360);
  expect(leases[0]!.context.globalAlpha).toBeCloseTo(0.5);
  expect(leases[0]!.context.fillStyle).toBe('#ff0000ff');
  expect(leases[0]!.context.globalCompositeOperation).toBe('source-over');
  first.release();
  (await renderer.render(prepared, { ...frame(), resultTime: 1 })).release();
  expect(leases[1]!.context.globalAlpha).toBe(0);
  expect(io.watermark).toHaveBeenCalledOnce();
  (await renderer.render(prepared, { ...frame(), resultTime: 4 })).release();
  expect(leases[2]!.context.globalAlpha).toBe(1);
  renderer.dispose();
});

it('dissolves independently composed zoom poses instead of blending their source rasters', async () => {
  const { resources, leases } = setup();
  const renderer = createReviewPreviewRenderer({ resources });
  const input = scene();
  input.zoomRegions = [
    {
      ...createQuickEditZoomRegion({ id: 'left', at: 0, duration: 2 }),
      transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
      enter: { type: 'none', duration: 0 },
      exit: { type: 'none', duration: 0 },
      depthOfField: { ...DEFAULT_QUICK_EDIT_DEPTH, enabled: true, strength: 0.25 },
      perspective: { enabled: true, rotateX: 15, rotateY: 0, rotateZ: 0, strength: 0.5 },
    },
    {
      ...createQuickEditZoomRegion({ id: 'right', at: 2, duration: 2 }),
      transform: { scale: 3, centerX: 0.5, centerY: 0.5 },
      enter: { type: 'none', duration: 0 },
      exit: { type: 'none', duration: 0 },
      depthOfField: { ...DEFAULT_QUICK_EDIT_DEPTH, enabled: true, strength: 0.75 },
      perspective: { enabled: true, rotateX: -10, rotateY: 0, rotateZ: 0, strength: 0.5 },
    },
  ];
  const prepared = await renderer.prepare(input, dimensions, new AbortController().signal);
  const left = { timestamp: 1.9, draw: vi.fn(), close: vi.fn() };
  const right = { timestamp: 4, draw: vi.fn(), close: vi.fn() };
  for (const time of [1.8, 2, 2.2]) {
    io.frame.mockClear();
    io.frame.mockImplementation((context, request) => {
      request.sample.draw(context, 0, 0, 10, 10);
      request.drawOverlays?.(null);
    });
    io.overlays.mockClear();
    const admitted = { ...frame(), resultTime: time, sourceTime: time < 2 ? time : time + 2 };
    admitted.source.timestamp = admitted.sourceTime;
    const blend = reviewCutTransitionAt(time, [
      {
        id: 'cut',
        type: 'dissolve',
        seam: 2,
        before: 0.5,
        after: 0.5,
        left: { start: 0, end: 2 },
        right: { start: 4, end: 6 },
      },
    ])!;
    const output = await renderer.render(prepared, {
      ...admitted,
      transition: { blend, frames: { left, right } },
    });
    expect(io.frame).toHaveBeenCalledTimes(2);
    expect(io.frame.mock.calls.map((call) => call[1].cameraScale)).toEqual([2, 3]);
    const poses = io.frame.mock.calls.map((call) => call[1].layout.spatial);
    expect(poses[0].rotation).not.toEqual(poses[1].rotation);
    expect(poses.map((pose) => pose.focus[0].settings.strength)).toEqual([0.25, 0.75]);
    expect(io.overlays.mock.calls.map((call) => call[0].globalResultTime)[0]).toBeLessThan(2);
    expect(
      io.overlays.mock.calls.map((call) => call[0].globalResultTime)[1]
    ).toBeGreaterThanOrEqual(2);
    expect(leases.at(-1)?.release).toHaveBeenCalledOnce();
    output.release();
  }
  expect(left.draw.mock.contexts.every((context) => context === left || context === right)).toBe(
    true
  );
  expect(right.draw.mock.contexts.every((context) => context === right)).toBe(true);
  expect(left.close).not.toHaveBeenCalled();
  expect(right.close).not.toHaveBeenCalled();
  prepared.release();
  renderer.dispose();
});

it('admits the full output dissolve scratch and endpoint overlays before acquiring publication', async () => {
  const { resources } = setup();
  const input = allocationInput();
  input.admission.transition = [
    { kind: 'video-frame', allocationBytes: 100 },
    { kind: 'video-frame', allocationBytes: 200 },
  ];
  input.scene.transitionRaster = { width: 10, height: 10 };
  const replaceLimits = vi.fn();
  const renderer = createReviewPreviewRenderer({
    resources,
    allocation: { describe: () => input, replaceLimits },
  });
  const snapshot = scene();
  snapshot.zoomRegions = [
    {
      ...createQuickEditZoomRegion({ id: 'border', at: 2, duration: 2 }),
      border: (
        await import('../../features/video/project/scene/focus-appearance')
      ).createQuickEditBorder(),
    },
  ];
  const prepared = await renderer.prepare(snapshot, dimensions, new AbortController().signal);
  const blend = reviewCutTransitionAt(1.8, [
    {
      id: 'cut',
      type: 'dissolve',
      seam: 2,
      before: 0.5,
      after: 0.5,
      left: { start: 0, end: 2 },
      right: { start: 4, end: 6 },
    },
  ])!;
  const endpoint = { timestamp: 1.9, draw: vi.fn(), close: vi.fn() };
  const output = await renderer.render(prepared, {
    ...frame(),
    resultTime: 1.8,
    transition: { blend, frames: { left: endpoint, right: { ...endpoint, timestamp: 4 } } },
  });
  const limits = replaceLimits.mock.calls.at(-1)![0];
  expect(limits.maximumManagedBytes).toBeGreaterThanOrEqual(3 * 640 * 360 * 4 + 1300);
  expect(limits.maximumCanvases).toBeGreaterThanOrEqual(4);
  expect(resources.canvas).toHaveBeenCalledWith('preview-transition-source', dimensions.backing);
  output.release();
  prepared.release();
  renderer.dispose();
});

it('retains camera-independent preparation across paused camera edits and cancels only old leases', async () => {
  const { resources, reservations } = setup();
  const bitmap = { width: 100, height: 50, close: vi.fn() };
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => bitmap)
  );
  const readAsset = vi.fn(async () => new Blob(['image']));
  const renderer = createReviewPreviewRenderer({ resources, readAsset });
  const input = captionScene();
  input.background = {
    enabled: true,
    type: 'image',
    assetId: 'background',
    imageFit: 'contain',
    layout: { padding: 0, cornerRadius: 0, blur: 8 },
  };
  const region = {
    ...createQuickEditZoomRegion({ id: 'camera', at: 0, duration: 4 }),
    perspective: { enabled: true, rotateX: 10, rotateY: 20, rotateZ: 0, strength: 0.5 },
  };
  input.zoomRegions = [region];
  const controller = new AbortController();
  const first = await renderer.prepare(input, dimensions, controller.signal);
  (await renderer.render(first, frame())).release();
  const painter = io.background.mock.results[0]!.value;
  const spatial = io.spatial.mock.results[0]!.value;
  const nextScene = {
    ...input,
    zoomRegions: [{ ...region, transform: { ...region.transform, scale: 2, centerX: 0.7 } }],
  };
  const next = await renderer.prepare(nextScene, dimensions, new AbortController().signal);
  controller.abort();
  expect(readAsset).toHaveBeenCalledOnce();
  expect(createImageBitmap).toHaveBeenCalledOnce();
  expect(io.spatial).toHaveBeenCalledOnce();
  expect(io.background).toHaveBeenCalledOnce();
  expect(painter.dispose).not.toHaveBeenCalled();
  expect(spatial.dispose).not.toHaveBeenCalled();
  expect(bitmap.close).not.toHaveBeenCalled();
  await expect(renderer.render(first, frame())).rejects.toThrow('stale');
  (await renderer.render(next, frame())).release();
  expect(io.frame.mock.calls.at(-1)![1].backgroundPainter).toBe(painter);
  expect(io.frame.mock.calls.at(-1)![1].spatialRenderer).toBe(spatial);
  expect(io.overlays.mock.calls.at(-1)![0].regions).toEqual(nextScene.zoomRegions);
  expect(io.frame.mock.calls.at(-1)![1].cameraScale).toBe(2);
  renderer.dispose();
  renderer.dispose();
  expect(bitmap.close).toHaveBeenCalledOnce();
  expect(painter.dispose).toHaveBeenCalledOnce();
  expect(spatial.dispose).toHaveBeenCalledOnce();
  for (const release of reservations) expect(release).toHaveBeenCalledOnce();
});

it.each(['asset', 'style', 'captions', 'dimensions'] as const)(
  'invalidates retained preparation when %s inputs change',
  async (change) => {
    const { resources } = setup();
    const bitmaps: { width: number; height: number; close: ReturnType<typeof vi.fn> }[] = [];
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => {
        const bitmap = { width: 100, height: 50, close: vi.fn() };
        bitmaps.push(bitmap);
        return bitmap;
      })
    );
    const renderer = createReviewPreviewRenderer({
      resources,
      readAsset: async () => new Blob(['image']),
    });
    const input = scene();
    input.background = {
      enabled: true,
      type: 'image',
      assetId: 'one',
      imageFit: 'contain',
      layout: { padding: 0, cornerRadius: 0 },
    };
    const first = await renderer.prepare(input, dimensions, new AbortController().signal);
    const changed = structuredClone(input);
    if (changed.background.enabled && changed.background.type === 'image') {
      if (change === 'asset') changed.background.assetId = 'two';
      if (change === 'style') changed.background.layout.blur = 10;
    }
    if (change === 'captions')
      changed.captions = {
        document: undefined,
        settings: createReviewCaptionSettings(),
        segments: [],
      };
    const next = await renderer.prepare(
      changed,
      change === 'dimensions'
        ? { ...dimensions, backing: { width: 320, height: 180 } }
        : dimensions,
      new AbortController().signal
    );
    expect(createImageBitmap).toHaveBeenCalledTimes(2);
    expect(bitmaps[0]!.close).toHaveBeenCalledOnce();
    await expect(renderer.render(first, frame())).rejects.toThrow('stale');
    (await renderer.render(next, frame())).release();
    renderer.dispose();
    for (const bitmap of bitmaps) expect(bitmap.close).toHaveBeenCalledOnce();
  }
);

it('refreshes captions without disposing camera-independent resources', async () => {
  const { resources } = setup();
  const renderer = createReviewPreviewRenderer({ resources });
  const input = scene();
  input.captions = {
    document: undefined,
    settings: { ...createReviewCaptionSettings(), enabled: true },
    segments: [],
  };
  await renderer.prepare(input, dimensions, new AbortController().signal);
  const painter = io.background.mock.results[0]!.value;
  await renderer.prepare(
    { ...input, zoomRegions: [createQuickEditZoomRegion({ id: 'new-camera', at: 0 })] },
    dimensions,
    new AbortController().signal
  );
  expect(io.background).toHaveBeenCalledOnce();
  expect(painter.dispose).not.toHaveBeenCalled();
  renderer.dispose();
});

it('retains effect resources across camera and annotation edits while painting current inputs', async () => {
  const f = await annotationsFixture();
  const { resources } = setup();
  const createExecutor = vi.fn(() => f.executor);
  const renderer = createReviewPreviewRenderer({ resources, annotationExecutor: createExecutor });
  const first = await renderer.prepare(f.input, dimensions, new AbortController().signal);
  (await renderer.render(first, frame())).release();
  const nextScene = {
    ...f.input,
    zoomRegions: [createQuickEditZoomRegion({ id: 'new-camera', at: 0 })],
  };
  const next = await renderer.prepare(nextScene, dimensions, new AbortController().signal);
  (await renderer.render(next, frame())).release();
  expect(createExecutor).toHaveBeenCalledOnce();
  expect(f.executor.dispose).not.toHaveBeenCalled();
  const changed = structuredClone(nextScene);
  changed.annotationEffects!.lane.instances[0]!.transform.x = 0.4;
  const moved = await renderer.prepare(changed, dimensions, new AbortController().signal);
  expect(f.executor.dispose).not.toHaveBeenCalled();
  (await renderer.render(moved, frame())).release();
  expect(io.overlays.mock.lastCall![0].annotationFrames[0].instance.transform.x).toBe(0.4);
  expect(createExecutor).toHaveBeenCalledOnce();
  const edited = structuredClone(changed);
  const instance = edited.annotationEffects!.lane.instances[0]!;
  instance.transform.width *= 0.75;
  instance.transform.rotation = 0.3;
  instance.controls['title'] = 'Live title';
  const resized = await renderer.prepare(edited, dimensions, new AbortController().signal);
  (await renderer.render(resized, frame())).release();
  expect(f.executor.renderFrame.mock.calls.at(-2)![0].controls['title']).toBe('Live title');
  expect(io.overlays.mock.lastCall![0].annotationFrames[0].instance.transform).toEqual(
    instance.transform
  );
  expect(createExecutor).toHaveBeenCalledOnce();
  const disabled = structuredClone(edited);
  disabled.annotationEffects!.lane.instances[0]!.enabled = false;
  await renderer.prepare(disabled, dimensions, new AbortController().signal);
  expect(f.executor.dispose).toHaveBeenCalledOnce();
  renderer.dispose();
  expect(f.executor.dispose).toHaveBeenCalledOnce();
});

it('readmits retained assets and permits retry after a camera-change admission refusal', async () => {
  const { resources } = setup();
  const replaceLimits = vi.fn();
  const renderer = createReviewPreviewRenderer({
    resources,
    allocation: { describe: allocationInput, replaceLimits },
  });
  const input = scene();
  const first = await renderer.prepare(input, dimensions, new AbortController().signal);
  const painter = io.background.mock.results[0]!.value;
  const changed = {
    ...input,
    zoomRegions: [createQuickEditZoomRegion({ id: 'new-camera', at: 0 })],
  };
  replaceLimits.mockImplementationOnce(() => {
    throw new Error('admission refused');
  });
  await expect(renderer.prepare(changed, dimensions, new AbortController().signal)).rejects.toThrow(
    'admission refused'
  );
  expect(painter.dispose).not.toHaveBeenCalled();
  (await renderer.render(first, frame())).release();
  const calls = replaceLimits.mock.calls.length;
  const next = await renderer.prepare(changed, dimensions, new AbortController().signal);
  expect(replaceLimits).toHaveBeenCalledTimes(calls + 1);
  (await renderer.render(next, frame())).release();
  expect(io.background).toHaveBeenCalledOnce();
  renderer.dispose();
  expect(painter.dispose).toHaveBeenCalledOnce();
});

function captionScene() {
  const input = scene();
  input.captions = {
    settings: { ...createReviewCaptionSettings(), enabled: true },
    segments: buildReviewTimeMap(5, []),
    document: {
      version: 1,
      fragments: [
        {
          id: 'caption',
          text: 'Caption',
          originalText: 'Caption',
          start: 0,
          end: 5,
          timeDomain: 'result',
          alignment: 'manual',
          revision: 0,
          timingRevision: 0,
          showInVideo: true,
        },
      ],
    },
  };
  return input;
}

it('refreshes camera-dependent caption reservations to match a newly prepared scene', async () => {
  const { resources, leases } = setup();
  const renderer = createReviewPreviewRenderer({ resources });
  const input = captionScene();
  input.comments = [
    {
      ...createCanvasComment({ id: 'comment', position: { x: 0.5, y: 0.7 } }),
      attachment: 'content',
      renderToVideo: true,
      resolvedText: 'Comment',
    },
  ];
  const region = createQuickEditZoomRegion({ id: 'camera', at: 0, duration: 5 });
  input.zoomRegions = [region];
  await renderer.prepare(input, dimensions, new AbortController().signal);
  const firstArguments = io.captionPreparation.mock.calls.at(-1)![0];
  const changed = {
    ...input,
    zoomRegions: [{ ...region, transform: { ...region.transform, scale: 2, centerY: 0.4 } }],
  };
  const next = await renderer.prepare(changed, dimensions, new AbortController().signal);
  const nextArguments = io.captionPreparation.mock.calls.at(-1)![0];
  const context = leases[0]!.context;
  expect(nextArguments.reservations(context)).not.toEqual(firstArguments.reservations(context));
  const fresh = createReviewPreviewRenderer({ resources });
  const reference = await fresh.prepare(changed, dimensions, new AbortController().signal);
  expect(next.captionConflicts).toEqual(reference.captionConflicts);
  expect(nextArguments.reservations(context)).toEqual(
    io.captionPreparation.mock.calls.at(-1)![0].reservations(context)
  );
  (await renderer.render(next, frame())).release();
  expect(io.order).toContain('captions');
  renderer.dispose();
  fresh.dispose();
});

it.each(['abort', 'newer', 'revert', 'dispose', 'font-failure'] as const)(
  'does not install or release shared assets after caption refresh %s',
  async (action) => {
    const { resources } = setup();
    const renderer = createReviewPreviewRenderer({ resources });
    const input = captionScene();
    const first = await renderer.prepare(input, dimensions, new AbortController().signal);
    const painter = io.background.mock.results[0]!.value;
    const faces = await document.fonts.load('font');
    let finish!: (faces: FontFace[]) => void;
    vi.mocked(document.fonts.load).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const controller = new AbortController();
    const changed = {
      ...input,
      zoomRegions: [createQuickEditZoomRegion({ id: 'pending', at: 0 })],
    };
    const pending = renderer.prepare(changed, dimensions, controller.signal);
    const rejected = expect(pending).rejects.toThrow();
    let latest = first;
    if (action === 'abort') controller.abort();
    if (action === 'dispose') renderer.dispose();
    if (action === 'revert')
      latest = await renderer.prepare(input, dimensions, new AbortController().signal);
    if (action === 'newer')
      latest = await renderer.prepare(
        { ...changed, zoomRegions: [createQuickEditZoomRegion({ id: 'latest', at: 1 })] },
        dimensions,
        new AbortController().signal
      );
    finish(action === 'font-failure' ? [] : faces);
    await rejected;
    if (action !== 'dispose') {
      expect(painter.dispose).not.toHaveBeenCalled();
      (await renderer.render(latest, frame())).release();
      const retry = await renderer.prepare(changed, dimensions, new AbortController().signal);
      (await renderer.render(retry, frame())).release();
      expect(io.background).toHaveBeenCalledOnce();
      renderer.dispose();
    }
    expect(painter.dispose).toHaveBeenCalledOnce();
  }
);

it('admits caption measurement beside retained render allocations in the real resource ledger', async () => {
  const { createPreviewRenderResources } = await import('./preview-render-resources');
  const { calculatePreviewRenderAllocation } = await import('./preview-render-allocation');
  const context = setup().resources.canvas('context', { width: 1, height: 1 }).context;
  const resources = createPreviewRenderResources({
    maximumManagedBytes: 1,
    maximumCanvases: 1,
    createCanvas: () =>
      ({ width: 0, height: 0, getContext: () => context }) as unknown as HTMLCanvasElement,
  });
  const graph = allocationInput();
  graph.scene.spatial = { output: dimensions.backing, plane: dimensions.backing, halfFloat: true };
  const limits: { maximumManagedBytes: number; maximumCanvases: number }[] = [];
  const renderer = createReviewPreviewRenderer({
    resources,
    allocation: {
      describe: () => graph,
      replaceLimits(value) {
        resources.replaceLimits(value);
        limits.push(value);
      },
    },
  });
  const input = captionScene();
  const first = await renderer.prepare(input, dimensions, new AbortController().signal);
  const plan = calculatePreviewRenderAllocation({ ...graph, assets: first.allocationAssets });
  const peak = plan.phases.find((phase) => phase.name === 'scene')!;
  // Occupy the admitted worst-case phase, including retained GPU storage, before refreshing captions.
  const retained = peak.allocations.map((allocation) =>
    allocation.canvases
      ? resources.canvas(allocation.role, { width: allocation.bytes / 4, height: 1 })
      : resources.bytes(allocation.role, allocation.bytes)
  );
  const changed = { ...input, zoomRegions: [createQuickEditZoomRegion({ id: 'camera', at: 0 })] };
  const next = await renderer.prepare(changed, dimensions, new AbortController().signal);
  expect(limits.at(-2)).toEqual({
    maximumManagedBytes: plan.maximumManagedBytes + 4,
    maximumCanvases: plan.maximumCanvases + 1,
  });
  expect(limits.at(-1)).toEqual({
    maximumManagedBytes: plan.maximumManagedBytes,
    maximumCanvases: plan.maximumCanvases,
  });
  expect(resources.counters.peakManagedBytes).toBe(peak.bytes + 4);
  expect(resources.counters.peakCanvasCount).toBe(peak.canvases + 1);
  expect(next.captionConflicts).toEqual(first.captionConflicts);
  for (const resource of retained) resource.release();
  renderer.dispose();
  resources.dispose();
  expect(resources.counters.managedBytes).toBe(0);
});

it('preserves scene and preparation identity across persisted property reordering', async () => {
  const { resources } = setup();
  const renderer = createReviewPreviewRenderer({ resources });
  const input = captionScene();
  input.background = {
    enabled: true,
    type: 'solid',
    color: '#000000',
    layout: { blur: 8, padding: 40, cornerRadius: 12 },
  };
  const first = await renderer.prepare(input, dimensions, new AbortController().signal);
  const reordered = {
    ...input,
    background: {
      type: 'solid' as const,
      enabled: true as const,
      color: '#000000',
      layout: { padding: 40, cornerRadius: 12, blur: 8 },
    },
  };
  const same = await renderer.prepare(reordered, dimensions, new AbortController().signal);
  expect(same.generation).toBe(first.generation);
  expect(io.background).toHaveBeenCalledOnce();
  expect(io.captionPreparation).toHaveBeenCalledOnce();
  const region = createQuickEditZoomRegion({ id: 'camera', at: 0 });
  const changedCamera = await renderer.prepare(
    { ...reordered, zoomRegions: [region] },
    dimensions,
    new AbortController().signal
  );
  expect(changedCamera.generation).not.toBe(first.generation);
  expect(io.background).toHaveBeenCalledOnce();
  expect(io.captionPreparation).toHaveBeenCalledTimes(2);
  const changed = {
    ...reordered,
    background: {
      ...reordered.background,
      layout: { ...reordered.background.layout, padding: 50 },
    },
  };
  await renderer.prepare(changed, dimensions, new AbortController().signal);
  expect(io.background).toHaveBeenCalledTimes(2);
  const regions = [region, createQuickEditZoomRegion({ id: 'second', at: 3 })];
  const ordered = await renderer.prepare(
    { ...changed, zoomRegions: regions },
    dimensions,
    new AbortController().signal
  );
  const reversed = await renderer.prepare(
    { ...changed, zoomRegions: [...regions].reverse() },
    dimensions,
    new AbortController().signal
  );
  expect(reversed.generation).not.toBe(ordered.generation);
  (await renderer.render(reversed, frame())).release();
  expect(
    io.overlays.mock.calls.at(-1)![0].regions.map((entry: { id: string }) => entry.id)
  ).toEqual(['second', 'camera']);
  renderer.dispose();
});

it('retains isolated native camera snapshots across a neighboring geometry refresh', async () => {
  const { resources } = setup();
  const renderer = createReviewPreviewRenderer({ resources });
  const input = scene();
  const camera = {
    ...createQuickEditZoomRegion({ id: 'camera', at: 0 }),
    cursorFocus: {
      path: {
        version: 1 as const,
        mode: 'fixed' as const,
        smoothing: 0.5,
        sensitivity: 0.5,
        gapPolicy: 'hold' as const,
        segments: [
          {
            id: 'native',
            start: 0,
            end: 4,
            binding: { kind: 'project' as const },
            keys: [
              {
                id: 'point',
                time: 0,
                x: 0.5,
                y: 0.5,
                anchor: 'movement' as const,
                interpolation: 'linear' as const,
              },
            ],
          },
        ],
      },
    },
  };
  const neighbor = createQuickEditZoomRegion({ id: 'neighbor', at: 5 });
  input.zoomRegions = [camera, neighbor];
  const first = await renderer.prepare(input, dimensions, new AbortController().signal);
  const output = await renderer.render(first, frame());
  output.release();
  const previous = io.overlays.mock.lastCall![0].regions[0].cursorFocus;
  expect(previous).not.toBe(camera.cursorFocus);
  expect(previous.path.segments).not.toBe(camera.cursorFocus.path.segments);
  const second = await renderer.prepare(
    {
      ...input,
      zoomRegions: [camera, { ...neighbor, transform: { ...neighbor.transform, centerX: 0.6 } }],
    },
    dimensions,
    new AbortController().signal
  );
  const rendered = await renderer.render(second, frame());
  rendered.release();
  expect(io.overlays.mock.lastCall![0].regions[0].cursorFocus).toBe(previous);
  first.release();
  second.release();
  renderer.dispose();
});

it.each([false, true])(
  'reads distinct archive endpoint clocks with prepared current history=%s',
  async (currentPrepared) => {
    const { resources } = setup();
    const renderer = createReviewPreviewRenderer({ resources });
    const read = vi.fn(
      async (
        sourceTime: number,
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
        effective: {
          ...resolveQuickEditEffectiveState(createQuickEditAdvancedState()),
          zoomRegions: [
            {
              ...createQuickEditZoomRegion({ id: 'archived', at: 0, duration: 20 }),
              transform: { scale: sourceTime < 4 ? 2 : 3, centerX: 0.5, centerY: 0.5 },
              enter: { type: 'none' as const, duration: 0 },
              exit: { type: 'none' as const, duration: 0 },
            },
          ],
        },
        keyCues: [],
        clickCues: [],
      })
    );
    const current = scene();
    if (currentPrepared) {
      const history = await read(4, 2, { ...dimensions.backing, frameDuration: 1 / 30 });
      current.zoomRegions = history.effective.zoomRegions;
      read.mockClear();
    }
    const prepared = await renderer.prepare(current, dimensions, new AbortController().signal);
    const blend = reviewCutTransitionAt(2, [
      {
        id: 'cut',
        type: 'dissolve',
        seam: 2,
        before: 0.5,
        after: 0.5,
        left: { start: 0, end: 2 },
        right: { start: 4, end: 6 },
      },
    ])!;
    const output = await renderer.render(prepared, {
      ...frame(),
      resultTime: 2,
      sourceTime: 4,
      recordingHistory: { read, dispose() {} },
      ...(currentPrepared ? { recordingHistoryPrepared: true } : {}),
      transition: {
        blend,
        frames: {
          left: { timestamp: 1.9, draw: vi.fn(), close: vi.fn() },
          right: { timestamp: 4, draw: vi.fn(), close: vi.fn() },
        },
      },
    });
    expect(read.mock.calls.map((call) => call[0])).toEqual(currentPrepared ? [1.9] : [4, 1.9]);
    expect(io.frame.mock.calls.map((call) => call[1].cameraScale)).toEqual([2, 3]);
    output.release();
    prepared.release();
    renderer.dispose();
  }
);

it('preserves explicit annotation executor ownership during prepared-scene replacement', async () => {
  const f = await annotationsFixture();
  const { resources } = setup();
  const factory = vi.fn(() => f.executor);
  const renderer = createReviewPreviewRenderer({ resources, annotationExecutor: factory });
  const first = await renderer.prepare(f.input, dimensions, new AbortController().signal);
  const completed = await renderer.render(first, frame());
  completed.release();
  expect(factory).toHaveBeenCalledWith();
  expect(factory).toHaveBeenCalledOnce();
  const changed = structuredClone(f.input);
  changed.annotationEffects!.lane.enabled = false;
  const replacement = await renderer.prepare(changed, dimensions, new AbortController().signal);
  await expect(renderer.render(first, frame())).rejects.toThrow('stale');
  (await renderer.render(replacement, frame())).release();
  renderer.dispose();
  expect(f.executor.dispose).toHaveBeenCalledOnce();
  expect(f.bitmaps.every((bitmap) => bitmap.close.mock.calls.length === 1)).toBe(true);
});

it('retains two publication leases while serializing their shared Canvas fallback', async () => {
  const { resources } = setup();
  const renderer = createReviewPreviewRenderer({ resources, renderer: 'gpu', maximumInFlight: 2 });
  const signal = new AbortController().signal;
  const prepared = await renderer.prepare(scene(), dimensions, signal);
  const one = Promise.withResolvers<void>(),
    two = Promise.withResolvers<void>();
  const beganOne = Promise.withResolvers<void>(),
    beganTwo = Promise.withResolvers<void>();
  const prepareOne = vi.fn(() => {
      beganOne.resolve();
      return one.promise;
    }),
    prepareTwo = vi.fn(() => {
      beganTwo.resolve();
      return two.promise;
    });
  const first = renderer.render(
    prepared,
    { ...frame(), source: { ...frame().source, prepare: prepareOne } },
    signal
  );
  const second = renderer.render(
    prepared,
    { ...frame(), sourceTime: 2, source: { ...frame().source, prepare: prepareTwo } },
    signal
  );
  void first.catch(() => {});
  void second.catch(() => {});
  try {
    await beganOne.promise;
    expect(prepareOne).toHaveBeenCalledOnce();
    expect(prepareTwo).not.toHaveBeenCalled();
    await expect(renderer.render(prepared, frame(), signal)).rejects.toThrow('already admitted');
    one.resolve();
    const earlier = await first;
    await beganTwo.promise;
    expect(prepareTwo).toHaveBeenCalledOnce();
    two.resolve();
    const later = await second;
    expect(earlier.canvas).not.toBe(later.canvas);
    expect(earlier.sourceTime).toBe(1);
    expect(later.sourceTime).toBe(2);
    earlier.release();
    later.release();
  } finally {
    one.resolve();
    two.resolve();
    await Promise.allSettled([first, second]);
    prepared.release();
    renderer.dispose();
  }
});

it.each(['dispose', 'replace'] as const)(
  'retains prepared assets until both pending GPU requests retire after %s',
  async (operation) => {
    const { resources } = setup();
    const one = Promise.withResolvers<boolean>();
    const two = Promise.withResolvers<boolean>();
    const gpu = {
      allocatedBytes: 0,
      render: vi.fn().mockReturnValueOnce(one.promise).mockReturnValueOnce(two.promise),
      releaseScene: vi.fn(),
      dispose: vi.fn(),
    };
    io.gpu.mockReturnValue(gpu);
    vi.stubGlobal('navigator', { gpu: {} });
    const renderer = createReviewPreviewRenderer({ resources, maximumInFlight: 2 });
    const signal = new AbortController().signal;
    const prepared = await renderer.prepare(scene(), dimensions, signal);
    const painter = io.background.mock.results[0]!.value;
    const source = { ...frame().source, videoFrame: () => ({}) as VideoFrame };
    const first = renderer.render(prepared, { ...frame(), source }, signal);
    const second = renderer.render(
      prepared,
      { ...frame(), source, sourceTime: 3, resultTime: 3 },
      signal
    );
    const firstRejected = expect(first).rejects.toThrow();
    const secondRejected = expect(second).rejects.toThrow();
    try {
      await vi.waitFor(() => expect(gpu.render).toHaveBeenCalledTimes(2));
      if (operation === 'dispose') renderer.dispose();
      else
        await renderer.prepare(
          { ...scene(), source: { width: 1280, height: 720 } },
          dimensions,
          signal
        );
      expect(gpu.releaseScene).toHaveBeenCalledOnce();
      expect(painter.dispose).not.toHaveBeenCalled();
      one.resolve(true);
      await firstRejected;
      expect(painter.dispose).not.toHaveBeenCalled();
      two.resolve(true);
      await secondRejected;
      expect(painter.dispose).toHaveBeenCalledOnce();
      expect(gpu.releaseScene).toHaveBeenCalledOnce();
    } finally {
      one.resolve(true);
      two.resolve(true);
      await Promise.allSettled([first, second]);
      await Promise.all([firstRejected, secondRejected]);
      renderer.dispose();
    }
    expect(gpu.releaseScene).toHaveBeenCalledTimes(operation === 'replace' ? 2 : 1);
  }
);

it.each([false, true])(
  'serializes simultaneous annotated GPU fallback and preserves each captured clock (abort next: %s)',
  async (abortNext) => {
    const { resources } = setup();
    const annotations = await annotationsFixture();
    const gpuOne = Promise.withResolvers<boolean>(),
      gpuTwo = Promise.withResolvers<boolean>();
    const gpuStarted = Promise.withResolvers<void>();
    let gpuCalls = 0;
    const gpu = {
      allocatedBytes: 0,
      fallbackReason: 'device-failed' as const,
      render: vi.fn(
        (_input: {
          annotations?: Awaited<
            ReturnType<typeof import('./annotation-renderer').createReviewAnnotationRenderer>
          > | null;
          signal: AbortSignal;
        }) => {
          gpuCalls++;
          if (gpuCalls === 2) gpuStarted.resolve();
          return gpuCalls === 1 ? gpuOne.promise : gpuTwo.promise;
        }
      ),
      releaseScene: vi.fn(),
      dispose: vi.fn(),
    };
    io.gpu.mockReturnValue(gpu);
    vi.stubGlobal('navigator', { gpu: {} });
    const renderer = createReviewPreviewRenderer({
      resources,
      maximumInFlight: 2,
      annotationExecutor: () => ({
        ...annotations.executor,
        maximumGpuFramesInFlight: 2,
        prepareGpuFrame: async (request) => annotations.success(request),
      }),
    });
    const signal = new AbortController().signal;
    const nextController = new AbortController();
    const prepared = await renderer.prepare(annotations.input, dimensions, signal);
    gpu.render.mockImplementationOnce(async (input) => {
      const density = { content: { width: 1, height: 1 }, viewport: { width: 1, height: 1 } };
      const batch = await input.annotations!.prepareGpu(2, density, 30, input.signal);
      batch.release();
      return true;
    });
    (
      await renderer.render(
        prepared,
        {
          ...frame(),
          source: { ...frame().source, videoFrame: () => ({}) as VideoFrame },
        },
        signal
      )
    ).release();
    expect(renderer.maximumInFlight(annotations.input)).toBe(2);
    const one = Promise.withResolvers<void>(),
      two = Promise.withResolvers<void>();
    const beganOne = Promise.withResolvers<void>(),
      beganTwo = Promise.withResolvers<void>();
    const prepareOne = vi.fn(() => {
      beganOne.resolve();
      return one.promise;
    });
    const prepareTwo = vi.fn(() => {
      beganTwo.resolve();
      return two.promise;
    });
    const first = renderer.render(
      prepared,
      {
        ...frame(),
        source: { ...frame().source, prepare: prepareOne, videoFrame: () => ({}) as VideoFrame },
      },
      signal
    );
    const second = renderer.render(
      prepared,
      {
        ...frame(),
        sourceTime: 3,
        resultTime: 3,
        source: {
          ...frame().source,
          timestamp: 2.98,
          prepare: prepareTwo,
          videoFrame: () => ({}) as VideoFrame,
        },
      },
      nextController.signal
    );
    const secondResult = second.then(
      (value) => ({ ok: true as const, value }),
      (error) => ({ ok: false as const, error })
    );
    try {
      await gpuStarted.promise;
      gpuOne.resolve(false);
      gpuTwo.resolve(false);
      await beganOne.promise;
      expect(prepareTwo).not.toHaveBeenCalled();
      if (abortNext) nextController.abort();
      one.resolve();
      const earlier = await first;
      expect(earlier).toMatchObject({
        sourceTime: 1,
        resultTime: 2,
        representedMediaTime: 0.98,
        renderer: { backend: 'legacy', fallback: 'device-failed' },
      });
      earlier.release();
      if (!abortNext) {
        await beganTwo.promise;
        two.resolve();
      }
      const later = await secondResult;
      if (abortNext) {
        expect(later.ok).toBe(false);
        if (!later.ok) expect(later.error).toMatchObject({ name: 'AbortError' });
        expect(prepareTwo).not.toHaveBeenCalled();
      } else {
        expect(later.ok).toBe(true);
        if (later.ok) {
          expect(later.value).toMatchObject({
            sourceTime: 3,
            resultTime: 3,
            representedMediaTime: 2.98,
            renderer: { backend: 'legacy', fallback: 'device-failed' },
          });
          later.value.release();
        }
      }
    } finally {
      gpuOne.resolve(false);
      gpuTwo.resolve(false);
      one.resolve();
      two.resolve();
      await Promise.allSettled([first, second]);
      renderer.dispose();
    }
  }
);

it('does not enter the annotation producer when all instances are disabled during GPU overlap', async () => {
  const f = await annotationsFixture();
  for (const instance of f.input.annotationEffects!.lane.instances) instance.enabled = false;
  const { resources } = setup();
  const finished = Promise.withResolvers<boolean>();
  const started = Promise.withResolvers<void>();
  let requests = 0;
  const gpu = {
    allocatedBytes: 0,
    render: vi.fn((_request: { annotations?: unknown }) => {
      if (++requests === 2) started.resolve();
      return finished.promise;
    }),
    releaseScene: vi.fn(),
    dispose: vi.fn(),
  };
  io.gpu.mockReturnValue(gpu);
  vi.stubGlobal('navigator', { gpu: {} });
  const renderer = createReviewPreviewRenderer({
    resources,
    maximumInFlight: 2,
    annotationExecutor: () => f.executor,
  });
  const signal = new AbortController().signal;
  const prepared = await renderer.prepare(f.input, dimensions, signal);
  const input = { ...frame(), source: { ...frame().source, videoFrame: () => ({}) as VideoFrame } };
  const first = renderer.render(prepared, input, signal);
  const second = renderer.render(prepared, { ...input, sourceTime: 3, resultTime: 3 }, signal);
  try {
    await started.promise;
    expect(gpu.render.mock.calls.every(([request]) => request.annotations === null)).toBe(true);
    expect(f.executor.renderFrame).not.toHaveBeenCalled();
    finished.resolve(true);
    const results = await Promise.all([first, second]);
    for (const result of results) {
      expect(result.renderer.backend).toBe('gpu');
      result.release();
    }
  } finally {
    finished.resolve(true);
    await Promise.allSettled([first, second]);
    renderer.dispose();
  }
});

it.each([false, true])(
  'admits GPU work according to the proof of independent inputs (%s)',
  async (decoded) => {
    const { resources } = setup();
    const { createQuickEditWebcam } = await import('../../features/video/review/advanced/webcam');
    const input = scene();
    const sceneWithCamera = {
      ...input,
      webcam: createQuickEditWebcam('camera', input.source, input.source),
    };
    const entered = Promise.withResolvers<void>();
    const fence = Promise.withResolvers<void>();
    const output = {
      canvas: { ...dimensions.backing } as HTMLCanvasElement,
      release: vi.fn(),
      outputKind: 'gpu-surface' as const,
      retainedProviderBytes: () => 0,
      isRetiredProvider: () => false,
    };
    const gpu = {
      allocatedBytes: 0,
      render: vi.fn(),
      renderPresentation: vi.fn(async () => {
        entered.resolve();
        await fence.promise;
        return output;
      }),
      releaseScene: vi.fn(),
      dispose: vi.fn(),
    };
    io.gpu.mockReturnValue(gpu);
    vi.stubGlobal('navigator', { gpu: {} });
    const renderer = createReviewPreviewRenderer({
      resources,
      maximumInFlight: 2,
      allowCameraCaptureOverlap: true,
      allowBoundaryStaging: true,
    });
    const signal = new AbortController().signal;
    const prepared = await renderer.prepare(sceneWithCamera, dimensions, signal);
    expect(renderer.maximumInFlight(sceneWithCamera)).toBe(2);
    const source = { ...frame().source, videoFrame: () => ({}) as VideoFrame };
    const camera = {
      representedMediaTime: 0.96,
      generation: 1,
      source: input.source,
      placement: sceneWithCamera.webcam.placement,
      drawable: { draw: vi.fn(), videoFrame: () => ({}) as VideoFrame },
    };
    const request = {
      ...frame(),
      source,
      camera,
      playback: true,
      ...(decoded ? { hasDecodedInputs: true as const } : {}),
    };
    const first = renderer.renderPresentation(prepared, request, signal, vi.fn());
    await entered.promise;
    const next = renderer.renderPresentation(
      prepared,
      {
        ...request,
        sourceTime: 2,
        resultTime: 3,
        camera: { ...camera, representedMediaTime: 1.96 },
      },
      signal,
      vi.fn()
    );
    try {
      await expect(renderer.renderPresentation(prepared, request, signal, vi.fn())).rejects.toThrow(
        'already admitted'
      );
      if (decoded) {
        await vi.waitFor(() => expect(gpu.renderPresentation).toHaveBeenCalledTimes(2));
        expect(gpu.renderPresentation).toHaveBeenLastCalledWith(
          expect.objectContaining({ execution: 'parallel' })
        );
      } else expect(gpu.renderPresentation).toHaveBeenCalledOnce();
    } finally {
      fence.resolve();
      const results = await Promise.allSettled([first, next]);
      for (const result of results) if (result.status === 'fulfilled') result.value.release();
      renderer.dispose();
    }
    expect((await first).sourceTime).toBe(request.sourceTime);
    expect((await next).sourceTime).toBe(2);
    expect((await next).cameraMediaTime).toBe(1.96);
    expect(gpu.renderPresentation).toHaveBeenCalledTimes(2);
  }
);

it('publishes a completed GPU surface without acquiring a Canvas2D publication lease', async () => {
  const { resources } = setup();
  const output = {
    canvas: { ...dimensions.backing } as HTMLCanvasElement,
    release: vi.fn(),
    outputKind: 'gpu-surface' as const,
    retainedProviderBytes: () => 1234,
    isRetiredProvider: () => false,
  };
  const gpu = {
    allocatedBytes: 0,
    render: vi.fn(),
    renderPresentation: vi.fn(async () => output),
    releaseScene: vi.fn(),
    dispose: vi.fn(),
  };
  io.gpu.mockReturnValue(gpu);
  vi.stubGlobal('navigator', { gpu: {} });
  const renderer = createReviewPreviewRenderer({ resources });
  const signal = new AbortController().signal;
  const prepared = await renderer.prepare(scene(), dimensions, signal);
  vi.mocked(resources.canvas).mockClear();
  const acquireOutput = vi.fn();
  const source = { ...frame().source, videoFrame: () => ({}) as VideoFrame };
  const completed = await renderer.renderPresentation(
    prepared,
    { ...frame(), source },
    signal,
    acquireOutput
  );
  expect(resources.canvas).not.toHaveBeenCalled();
  expect(gpu.render).not.toHaveBeenCalled();
  expect(gpu.renderPresentation).toHaveBeenCalledWith(
    expect.objectContaining({ acquireOutput, sourceTime: 1 })
  );
  expect(completed).toMatchObject({
    canvas: output.canvas,
    outputKind: 'gpu-surface',
    generation: 7,
    sceneGeneration: prepared.generation,
    sourceTime: 1,
    resultTime: 2,
    representedMediaTime: 0.98,
  });
  expect(completed.geometry?.generation).toBe(7);
  expect(completed.retainedProviderBytes?.()).toBe(1234);
  expect(completed.isRetiredProvider?.()).toBe(false);
  expect(output.release).not.toHaveBeenCalled();
  completed.release();
  expect(output.release).toHaveBeenCalledOnce();
  renderer.dispose();
});

it('keeps a video-only dissolve with native endpoints on the direct GPU presentation route', async () => {
  vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW', '1');
  vi.stubGlobal('navigator', { gpu: {} });
  const { resources } = setup();
  const output = {
    canvas: { ...dimensions.backing } as HTMLCanvasElement,
    release: vi.fn(),
    outputKind: 'gpu-surface' as const,
    retainedProviderBytes: () => 0,
    isRetiredProvider: () => false,
  };
  const renderPresentation = vi.fn(async () => output);
  io.gpu.mockReturnValue({
    allocatedBytes: 0,
    render: vi.fn(),
    renderPresentation,
    releaseScene: vi.fn(),
    dispose: vi.fn(),
  });
  const renderer = createReviewPreviewRenderer({ resources });
  const signal = new AbortController().signal;
  const prepared = await renderer.prepare(scene(), dimensions, signal);
  const blend = reviewCutTransitionAt(1.8, [
    {
      id: 'video-join',
      type: 'dissolve',
      scope: 'video',
      seam: 2,
      before: 1,
      after: 1,
      left: { start: 0, end: 2 },
      right: { start: 4, end: 8 },
    },
  ])!;
  const toVideoFrame = () => ({}) as VideoFrame;
  const frames = {
    left: { timestamp: 1.9, draw: vi.fn(), close: vi.fn(), toVideoFrame },
    right: { timestamp: 4, draw: vi.fn(), close: vi.fn(), toVideoFrame },
  };
  vi.mocked(resources.canvas).mockClear();
  try {
    const presented = await renderer.renderPresentation(
      prepared,
      {
        ...frame(),
        resultTime: 1.8,
        sourceTime: 1.8,
        source: { ...frame().source, timestamp: 1.8, videoFrame: toVideoFrame },
        transition: { blend, frames },
      },
      signal,
      vi.fn()
    );
    expect(presented.outputKind).toBe('gpu-surface');
    expect(renderPresentation).toHaveBeenCalledWith(
      expect.objectContaining({
        videoDissolveRaster: frame().source.backing,
      })
    );
    expect(resources.canvas).not.toHaveBeenCalled();
    presented.release();
  } finally {
    prepared.release();
    renderer.dispose();
  }
});

it.each(['abort', 'dispose', 'replace'] as const)(
  'releases a stale direct receipt after GPU completion on %s',
  async (operation) => {
    const { resources } = setup();
    const ready = Promise.withResolvers<void>(),
      finished = Promise.withResolvers<void>();
    const output = {
      canvas: { ...dimensions.backing } as HTMLCanvasElement,
      release: vi.fn(),
      outputKind: 'gpu-surface' as const,
      retainedProviderBytes: () => 10,
      isRetiredProvider: () => false,
    };
    const gpu = {
      allocatedBytes: 0,
      render: vi.fn(),
      renderPresentation: vi.fn(async () => {
        ready.resolve();
        await finished.promise;
        return output;
      }),
      releaseScene: vi.fn(),
      dispose: vi.fn(),
    };
    io.gpu.mockReturnValue(gpu);
    vi.stubGlobal('navigator', { gpu: {} });
    const renderer = createReviewPreviewRenderer({ resources });
    const control = new AbortController();
    const prepared = await renderer.prepare(scene(), dimensions, control.signal);
    const source = { ...frame().source, videoFrame: () => ({}) as VideoFrame };
    const pending = renderer.renderPresentation(
      prepared,
      { ...frame(), source },
      control.signal,
      vi.fn()
    );
    const rejected = expect(pending).rejects.toThrow();
    await ready.promise;
    if (operation === 'abort') control.abort();
    else if (operation === 'dispose') renderer.dispose();
    else
      await renderer.prepare(
        { ...scene(), source: { width: 1280, height: 720 } },
        dimensions,
        new AbortController().signal
      );
    expect(output.release).not.toHaveBeenCalled();
    finished.resolve();
    await rejected;
    expect(output.release).toHaveBeenCalledOnce();
    renderer.dispose();
  }
);

it('lazily acquires a separate Canvas2D publication when direct GPU rendering is unavailable', async () => {
  const { resources } = setup();
  const gpu = {
    allocatedBytes: 0,
    fallbackReason: 'unavailable' as const,
    render: vi.fn(),
    renderPresentation: vi.fn(async () => {
      expect(
        vi.mocked(resources.canvas).mock.calls.some(([role]) => role === 'preview-publication')
      ).toBe(false);
      return false as const;
    }),
    releaseScene: vi.fn(),
    dispose: vi.fn(),
  };
  io.gpu.mockReturnValue(gpu);
  vi.stubGlobal('navigator', { gpu: {} });
  const renderer = createReviewPreviewRenderer({ resources });
  const signal = new AbortController().signal;
  const prepared = await renderer.prepare(scene(), dimensions, signal);
  vi.mocked(resources.canvas).mockClear();
  const source = { ...frame().source, videoFrame: () => ({}) as VideoFrame };
  const completed = await renderer.renderPresentation(
    prepared,
    { ...frame(), source },
    signal,
    vi.fn()
  );
  expect(completed.outputKind).toBe('canvas2d');
  expect(completed.renderer).toEqual({ backend: 'legacy', fallback: 'unavailable' });
  expect(resources.canvas).toHaveBeenCalledWith('preview-publication', dimensions.backing, {
    alpha: false,
  });
  expect(io.frame).toHaveBeenCalledOnce();
  completed.release();
  renderer.dispose();
});

it('does not hide a direct composition error behind a Canvas fallback', async () => {
  const { resources } = setup();
  const failure = new Error('invalid direct composition');
  const gpu = {
    allocatedBytes: 0,
    render: vi.fn(),
    renderPresentation: vi.fn(async () => {
      throw failure;
    }),
    releaseScene: vi.fn(),
    dispose: vi.fn(),
  };
  io.gpu.mockReturnValue(gpu);
  vi.stubGlobal('navigator', { gpu: {} });
  const renderer = createReviewPreviewRenderer({ resources });
  const signal = new AbortController().signal;
  const prepared = await renderer.prepare(scene(), dimensions, signal);
  vi.mocked(resources.canvas).mockClear();
  const source = { ...frame().source, videoFrame: () => ({}) as VideoFrame };
  await expect(
    renderer.renderPresentation(prepared, { ...frame(), source }, signal, vi.fn())
  ).rejects.toBe(failure);
  expect(resources.canvas).not.toHaveBeenCalled();
  expect(io.frame).not.toHaveBeenCalled();
  renderer.dispose();
});

it('preserves the real Canvas2D context for the default GPU bitmap caller', async () => {
  const { resources, leases } = setup();
  const gpu = {
    allocatedBytes: 0,
    render: vi.fn(async () => true),
    renderPresentation: vi.fn(),
    releaseScene: vi.fn(),
    dispose: vi.fn(),
  };
  io.gpu.mockReturnValue(gpu);
  vi.stubGlobal('navigator', { gpu: {} });
  const renderer = createReviewPreviewRenderer({ resources });
  const signal = new AbortController().signal;
  const prepared = await renderer.prepare(scene(), dimensions, signal);
  const source = { ...frame().source, videoFrame: () => ({}) as VideoFrame };
  const output = await renderer.render(prepared, { ...frame(), source }, signal);
  expect(output.context).toBe(leases.at(-1)?.context);
  expect(gpu.render).toHaveBeenCalledWith(expect.objectContaining({ context: output.context }));
  expect(gpu.renderPresentation).not.toHaveBeenCalled();
  expect(output.renderer.backend).toBe('gpu');
  output.release();
  renderer.dispose();
});

it.each([
  { previousFrontKind: 'gpu-surface', previousProviderBytes: 0, expectedRetainedBytes: 1000 },
  { previousFrontKind: 'gpu-surface', previousProviderBytes: 1500, expectedRetainedBytes: 2500 },
  { previousFrontKind: 'bitmap', previousProviderBytes: 0, expectedRetainedBytes: 1400 },
  { previousFrontKind: 'bitmap', previousProviderBytes: 1500, expectedRetainedBytes: 2900 },
] as const)(
  'accounts preparation for a $previousFrontKind front with retired provider bytes $previousProviderBytes',
  async ({ previousFrontKind, previousProviderBytes, expectedRetainedBytes }) => {
    const { resources } = setup();
    const bitmap = { width: 100, height: 50, close: vi.fn() };
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => bitmap)
    );
    vi.stubGlobal('navigator', { gpu: {} });
    io.gpu.mockReturnValue({ allocatedBytes: 1000, releaseScene: vi.fn(), dispose: vi.fn() });
    const input = allocationInput();
    input.publication.previousFrontKind = previousFrontKind;
    input.publication.previousProviderBytes = previousProviderBytes;
    const replaceLimits = vi.fn();
    const renderer = createReviewPreviewRenderer({
      resources,
      readAsset: async () => new Blob(['image']),
      allocation: { describe: () => input, replaceLimits },
    });
    const snapshot = scene();
    snapshot.background = {
      enabled: true,
      type: 'image',
      assetId: 'asset:background',
      imageFit: 'contain',
      layout: { padding: 0, cornerRadius: 0 },
    };
    const prepared = await renderer.prepare(snapshot, dimensions, new AbortController().signal);
    expect(replaceLimits.mock.calls[0]![0]).toMatchObject({
      maximumManagedBytes: expectedRetainedBytes,
    });
    expect(replaceLimits.mock.calls[1]![0]).toMatchObject({
      maximumManagedBytes: expectedRetainedBytes + 20_000,
    });
    prepared.release();
    renderer.dispose();
  }
);

it.each([undefined, 2] as const)(
  'derives annotated frame admission from initialized executor capability %s',
  async (maximumGpuFramesInFlight) => {
    const f = await annotationsFixture();
    const { resources } = setup();
    vi.stubGlobal('navigator', { gpu: {} });
    const executor = {
      ...f.executor,
      ...(maximumGpuFramesInFlight ? { maximumGpuFramesInFlight } : {}),
      prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => f.success(request)),
    };
    let gate: Promise<void> | undefined;
    const gpu = {
      allocatedBytes: 0,
      releaseScene: vi.fn(),
      dispose: vi.fn(),
      render: vi.fn(
        async (input: {
          annotations: Awaited<
            ReturnType<typeof import('./annotation-renderer').createReviewAnnotationRenderer>
          >;
          signal: AbortSignal;
        }) => {
          const density = { content: { width: 1, height: 1 }, viewport: { width: 1, height: 1 } };
          const batch = await input.annotations.prepareGpu(2, density, 30, input.signal);
          const borrow = batch.retain();
          batch.release();
          try {
            await gate;
            return true;
          } finally {
            borrow.release();
          }
        }
      ),
    };
    io.gpu.mockReturnValue(gpu);
    const renderer = createReviewPreviewRenderer({
      resources,
      maximumInFlight: 2,
      annotationExecutor: () => executor,
    });
    const signal = new AbortController().signal;
    const prepared = await renderer.prepare(f.input, dimensions, signal);
    expect(renderer.maximumInFlight(f.input)).toBe(1);
    const input = {
      ...frame(),
      source: { ...frame().source, videoFrame: () => ({}) as VideoFrame },
    };
    (await renderer.render(prepared, input, signal)).release();
    expect(renderer.maximumInFlight(f.input)).toBe(maximumGpuFramesInFlight ?? 1);
    expect(renderer.maximumInFlight(structuredClone(f.input))).toBe(1);
    const fence = Promise.withResolvers<void>();
    gate = fence.promise;
    const a = renderer.render(prepared, input, signal);
    // Admission is synchronous before the first asynchronous GPU preparation.
    if (maximumGpuFramesInFlight === 2) {
      const b = renderer.render(prepared, input, signal);
      await expect(renderer.render(prepared, input, signal)).rejects.toThrow('already admitted');
      fence.resolve();
      (await b).release();
    } else {
      await expect(renderer.render(prepared, input, signal)).rejects.toThrow('already admitted');
      fence.resolve();
    }
    (await a).release();
    renderer.dispose();
    expect(f.bitmaps.every((bitmap) => bitmap.close.mock.calls.length === 1)).toBe(true);
  }
);

it.each(['gpu', 'legacy', 'disabled'] as const)(
  'keeps a bounded advisory packet allowance separate from foreground admission (%s)',
  async (mode) => {
    const observed: { preparation: number; rendering: number }[] = [];
    for (const explicitWarm of [false, true]) {
      const f = await annotationsFixture(),
        { resources } = setup(),
        replaceLimits = vi.fn();
      if (mode === 'disabled')
        for (const instance of f.input.annotationEffects!.lane.instances) instance.enabled = false;
      vi.stubGlobal('navigator', { gpu: {} });
      io.gpu.mockReturnValue({
        allocatedBytes: 0,
        render: vi.fn(async () => true),
        releaseScene: vi.fn(),
        dispose: vi.fn(),
      });
      const renderer = createReviewPreviewRenderer({
        resources,
        renderer: mode === 'legacy' ? 'legacy' : 'gpu',
        annotationExecutor: () => f.executor,
        ...(explicitWarm ? { annotationWarmExecutor: () => f.executor } : {}),
        allocation: { describe: allocationInput, replaceLimits },
      });
      const prepared = await renderer.prepare(f.input, dimensions, new AbortController().signal);
      const preparation = replaceLimits.mock.calls.at(-1)![0].maximumManagedBytes;
      const output = await renderer.render(prepared, frame());
      observed.push({
        preparation,
        rendering: replaceLimits.mock.calls.at(-1)![0].maximumManagedBytes,
      });
      output.release();
      prepared.release();
      renderer.dispose();
    }
    const extra = mode === 'gpu' ? 128 * 1024 * 1024 + 4 : 0;
    expect(observed[1]!.preparation - observed[0]!.preparation).toBe(extra);
    expect(observed[1]!.rendering - observed[0]!.rendering).toBe(extra);
  }
);

async function cutExecutionFixture(
  preparationScheduler?: ReturnType<typeof createReviewFramePreparationScheduler>
) {
  const { resources, leases } = setup();
  const gates = Array.from({ length: 6 }, () => Promise.withResolvers<boolean>());
  const started = gates.map(() => Promise.withResolvers<void>());
  const gpu = {
    allocatedBytes: 0,
    render: vi.fn((_input: unknown) => {
      const index = gpu.render.mock.calls.length - 1;
      started[index]!.resolve();
      return gates[index]!.promise;
    }),
    releaseScene: vi.fn(),
    dispose: vi.fn(),
  };
  io.gpu.mockReturnValue(gpu);
  vi.stubGlobal('navigator', { gpu: {} });
  const renderer = createReviewPreviewRenderer({
    resources,
    maximumInFlight: 2,
    ...(preparationScheduler ? { preparationScheduler } : {}),
  });
  const signal = new AbortController().signal;
  const prepared = await renderer.prepare(scene(), dimensions, signal);
  const input = () => ({
    ...frame(),
    source: { ...frame().source, videoFrame: () => ({}) as VideoFrame },
  });
  const transition = () => {
    const value = input();
    const blend = reviewCutTransitionAt(2, [
      {
        id: 'cut',
        type: 'dissolve',
        seam: 2,
        before: 0.5,
        after: 0.5,
        left: { start: 0, end: 1 },
        right: { start: 3, end: 5 },
      },
    ])!;
    const endpoint = { timestamp: 0.99, draw: vi.fn(), close: vi.fn() };
    return {
      ...value,
      transition: { blend, frames: { left: endpoint, right: { ...endpoint, timestamp: 3 } } },
    };
  };
  const requests: Promise<
    { ok: true; value: Awaited<ReturnType<typeof renderer.render>> } | { ok: false; error: unknown }
  >[] = [];
  const render = (value: ReturnType<typeof input>, control?: AbortSignal) => {
    let settled = false;
    const result = renderer.render(prepared, value, control ?? signal).then(
      (value) => {
        settled = true;
        return { ok: true as const, value };
      },
      (error) => {
        settled = true;
        return { ok: false as const, error };
      }
    );
    requests.push(result);
    return {
      result,
      get settled() {
        return settled;
      },
    };
  };
  return {
    renderer,
    prepared,
    gpu,
    gates,
    started,
    input,
    transition,
    render,
    leases,
    async close() {
      for (const gate of gates) gate.resolve(true);
      for (const result of await Promise.all(requests)) if (result.ok) result.value.release();
      prepared.release();
      renderer.dispose();
    },
  };
}

// Drain the finite promise-only renderer path without a timer or a GPU completion.
async function flushCutExecution() {
  for (let step = 0; step < 24; step++) await Promise.resolve();
}

it.each(['normal-to-transition', 'transition-to-normal'] as const)(
  'waits for the held actual frame at the %s execution boundary',
  async (direction) => {
    const f = await cutExecutionFixture();
    try {
      const first = f.render(direction === 'normal-to-transition' ? f.input() : f.transition());
      await f.started[0]!.promise;
      const second = f.render(direction === 'normal-to-transition' ? f.transition() : f.input());
      await flushCutExecution();
      expect(second.settled).toBe(false);
      expect(f.gpu.render).toHaveBeenCalledTimes(1);
      f.gates[0]!.resolve(true);
      expect((await first.result).ok).toBe(true);
      await f.started[1]!.promise;
      f.gates[1]!.resolve(true);
      expect((await second.result).ok).toBe(true);
    } finally {
      await f.close();
    }
  }
);

it('returns the completed frame while an upcoming transition holds its execution slot', async () => {
  const f = await cutExecutionFixture();
  const warming = Promise.withResolvers<void>();
  const ready = Promise.withResolvers<void>();
  const returned = Promise.withResolvers<void>();
  const boundaryLifetime = new AbortController();
  const releaseInputs = vi.fn(() => returned.resolve());
  const output = () => ({
    canvas: { ...dimensions.backing } as HTMLCanvasElement,
    outputKind: 'gpu-surface' as const,
    retainedProviderBytes: () => 0,
    isRetiredProvider: () => false,
    release: vi.fn(),
  });
  let activeWarmup = false;
  const renderPresentation = vi.fn(async () => {
    if (activeWarmup) throw new Error('GPU preview overlap is unavailable.');
    return output();
  });
  const prepareBoundaryPipelines = vi.fn(async () => {
    activeWarmup = true;
    warming.resolve();
    await ready.promise;
    activeWarmup = false;
    return { completion: Promise.resolve(true) };
  });
  Object.assign(f.gpu, { renderPresentation, prepareBoundaryPipelines });
  const signal = new AbortController().signal;
  let firstOutput: Awaited<ReturnType<typeof f.renderer.renderPresentation>> | undefined;
  const first = f.renderer
    .renderPresentation(
      f.prepared,
      {
        ...f.input(),
        resultTime: 1.75,
        boundary: {
          key: {},
          firstUse: 2,
          resultTime: 2,
          transition: f.transition().transition,
          signal: boundaryLifetime.signal,
          retainInputs: () => releaseInputs,
        },
      },
      signal,
      vi.fn()
    )
    .then((completed) => (firstOutput = completed));
  await warming.promise;
  const next = f.renderer.renderPresentation(
    f.prepared,
    { ...f.input(), sourceTime: 3, resultTime: 3 },
    signal,
    vi.fn()
  );
  const completed = Promise.allSettled([first, next]);
  try {
    await flushCutExecution();
    expect(firstOutput?.outputKind).toBe('gpu-surface');
    expect(renderPresentation).toHaveBeenCalledOnce();
    expect(releaseInputs).not.toHaveBeenCalled();
    boundaryLifetime.abort();
    expect(releaseInputs).not.toHaveBeenCalled();
  } finally {
    ready.resolve();
    for (const result of await completed) if (result.status === 'fulfilled') result.value.release();
    await f.close();
  }
  await returned.promise;
  expect(releaseInputs).toHaveBeenCalledOnce();
  expect((await completed).map((result) => result.status)).toEqual(['fulfilled', 'fulfilled']);
  expect(renderPresentation).toHaveBeenCalledTimes(2);
});

it('releases the graph and inputs while advisory compilation retains its scheduler admission', async () => {
  const turns: (() => void)[] = [];
  const runTurn = () => {
    expect(turns.length).toBeGreaterThan(0);
    turns.shift()!();
  };
  const f = await cutExecutionFixture(
    createReviewFramePreparationScheduler(
      (dispatch) => turns.push(dispatch),
      undefined,
      () => true
    )
  );
  const compilation = Promise.withResolvers<boolean>();
  const firstLifetime = new AbortController();
  const nextLifetime = new AbortController();
  const releaseFirst = vi.fn();
  const releaseNext = vi.fn();
  const renderPresentation = vi.fn(async () => ({
    canvas: { ...dimensions.backing } as HTMLCanvasElement,
    outputKind: 'gpu-surface' as const,
    retainedProviderBytes: () => 0,
    isRetiredProvider: () => false,
    release: vi.fn(),
  }));
  const prepareBoundaryPipelines = vi.fn(async () => ({ completion: compilation.promise }));
  Object.assign(f.gpu, { renderPresentation, prepareBoundaryPipelines });
  const signal = new AbortController().signal;
  const render = (lifetime: AbortController, release: () => void, firstUse: number) =>
    f.renderer.renderPresentation(
      f.prepared,
      {
        ...f.input(),
        resultTime: 1.75,
        boundary: {
          key: {},
          firstUse,
          resultTime: firstUse,
          signal: lifetime.signal,
          retainInputs: () => release,
        },
      },
      signal,
      vi.fn()
    );
  try {
    (await render(firstLifetime, releaseFirst, 2)).release();
    runTurn();
    await vi.waitFor(() => expect(releaseFirst).toHaveBeenCalledOnce());
    expect(prepareBoundaryPipelines).toHaveBeenCalledOnce();
    firstLifetime.abort();
    (await render(nextLifetime, releaseNext, 3)).release();
    runTurn();
    await flushCutExecution();
    expect(renderPresentation).toHaveBeenCalledTimes(2);
    expect(prepareBoundaryPipelines).toHaveBeenCalledOnce();
    expect(releaseNext).not.toHaveBeenCalled();
    compilation.resolve(false);
    await flushCutExecution();
    runTurn();
    await vi.waitFor(() => expect(prepareBoundaryPipelines).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(releaseNext).toHaveBeenCalledOnce());
    expect(releaseFirst).toHaveBeenCalledOnce();
  } finally {
    compilation.resolve(false);
    firstLifetime.abort();
    nextLifetime.abort();
    await f.close();
  }
});

it('resumes two independent normal GPU frames after the exclusive transition drains', async () => {
  const f = await cutExecutionFixture();
  try {
    const transition = f.render(f.transition());
    await f.started[0]!.promise;
    f.gates[0]!.resolve(true);
    expect((await transition.result).ok).toBe(true);
    const first = f.render(f.input());
    const second = f.render({ ...f.input(), sourceTime: 3 });
    await Promise.all([f.started[1]!.promise, f.started[2]!.promise]);
    expect(f.gpu.render).toHaveBeenCalledTimes(3);
    expect(first.settled).toBe(false);
    expect(second.settled).toBe(false);
    const third = await f.render(f.input()).result;
    expect(third.ok).toBe(false);
    if (!third.ok)
      expect(third.error).toEqual(
        expect.objectContaining({ message: 'Preview frame is already admitted.' })
      );
    f.gates[1]!.resolve(true);
    f.gates[2]!.resolve(true);
    expect((await first.result).ok).toBe(true);
    expect((await second.result).ok).toBe(true);
  } finally {
    await f.close();
  }
});

it('removes an aborted queued frame without letting its replacement bypass the held transition', async () => {
  const f = await cutExecutionFixture();
  const queuedController = new AbortController();
  try {
    const active = f.render(f.transition());
    await f.started[0]!.promise;
    const queued = f.render({ ...f.input(), sourceTime: 3 }, queuedController.signal);
    queuedController.abort();
    await flushCutExecution();
    expect(queued.settled).toBe(true);
    const refused = await queued.result;
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error).toMatchObject({ name: 'AbortError' });
    const replacement = f.render({ ...f.input(), sourceTime: 4 });
    await flushCutExecution();
    expect(f.gpu.render).toHaveBeenCalledTimes(1);
    expect(replacement.settled).toBe(false);
    f.gates[0]!.resolve(true);
    expect((await active.result).ok).toBe(true);
    await f.started[1]!.promise;
    f.gates[1]!.resolve(true);
    const completed = await replacement.result;
    expect(completed.ok).toBe(true);
    if (completed.ok) expect(completed.value.sourceTime).toBe(4);
  } finally {
    await f.close();
  }
});

it.each(['abort', 'dispose'] as const)(
  'holds an executing GPU lease through its fence on %s while a transition waits',
  async (operation) => {
    const f = await cutExecutionFixture();
    const controller = new AbortController();
    try {
      const active = f.render(f.input(), controller.signal);
      await f.started[0]!.promise;
      const queued = f.render(f.transition());
      if (operation === 'abort') controller.abort();
      else f.renderer.dispose();
      await flushCutExecution();
      expect(active.settled).toBe(false);
      expect(f.gpu.render).toHaveBeenCalledTimes(1);
      expect(f.leases[0]!.release).not.toHaveBeenCalled();
      if (operation === 'abort') expect(queued.settled).toBe(false);
      f.gates[0]!.resolve(true);
      const cancelled = await active.result;
      expect(cancelled.ok).toBe(false);
      if (operation === 'abort') {
        if (!cancelled.ok) expect(cancelled.error).toMatchObject({ name: 'AbortError' });
        await f.started[1]!.promise;
        f.gates[1]!.resolve(true);
        expect((await queued.result).ok).toBe(true);
      } else {
        expect((await queued.result).ok).toBe(false);
        expect(f.gpu.render).toHaveBeenCalledTimes(1);
        expect(f.gpu.dispose).toHaveBeenCalledOnce();
      }
    } finally {
      await f.close();
    }
  }
);

it.each(['legacy', 'gpu'] as const)(
  'awaits camera normalization before %s Canvas fallback',
  async (backend) => {
    const { resources } = setup();
    const gpu = {
      allocatedBytes: 0,
      render: vi.fn(async () => false),
      renderPresentation: vi.fn(),
      releaseScene: vi.fn(),
      dispose: vi.fn(),
    };
    io.gpu.mockReturnValue(gpu);
    vi.stubGlobal('navigator', { gpu: {} });
    const renderer = createReviewPreviewRenderer({ resources, renderer: backend });
    const webcam = createQuickEditWebcam('camera', size, dimensions.canonical);
    const signal = new AbortController().signal;
    const prepared = await renderer.prepare({ ...scene(), webcam }, dimensions, signal);
    const gate = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const drawable = {
      prepare: vi.fn((_signal: AbortSignal) => {
        started.resolve();
        return gate.promise;
      }),
      draw: vi.fn(),
    };
    const input = {
      ...frame(),
      source: { ...frame().source, videoFrame: () => ({}) as VideoFrame },
      camera: {
        representedMediaTime: 0.4,
        generation: 1,
        source: size,
        placement: webcam.placement,
        drawable,
      },
    };
    const pending = renderer.render(prepared, input, signal);
    await started.promise;
    expect(io.webcam).not.toHaveBeenCalled();
    gate.resolve();
    const output = await pending;
    expect(drawable.prepare).toHaveBeenCalledOnce();
    expect(drawable.prepare.mock.calls[0]![0].aborted).toBe(false);
    expect(io.webcam).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      webcam.placement,
      size,
      drawable,
      undefined
    );
    expect(gpu.render).toHaveBeenCalledTimes(backend === 'gpu' ? 1 : 0);
    output.release();
    renderer.dispose();
  }
);

it('paints camera and repeated samples only from the covered raster and retries a failed input', async () => {
  const { resources, leases } = setup();
  const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
  const signal = new AbortController().signal;
  const input = scene();
  input.annotationEffects = {
    lane: { enabled: true, instances: [], shapeClips: [createReviewPrivacy(1, 3, 0, 'cover')] },
    snapshots: [],
    segments: [],
  };
  const prepared = await renderer.prepare(input, dimensions, signal);
  const target = frame();
  const draw = vi.fn().mockImplementationOnce(() => {
    throw Error('source unavailable');
  });
  target.source.draw = draw;
  target.source.pausedSampleIdentity = {};
  io.frame.mockClear();
  io.frame.mockImplementation((ctx, request) => {
    request.sample.draw(ctx, 0, 0, 20, 20);
    request.sample.draw(ctx, 30, 30, 40, 40);
  });
  await expect(renderer.render(prepared, target, signal)).rejects.toThrow('source unavailable');
  expect(io.frame).not.toHaveBeenCalled();
  expect(leases.every((lease) => lease.release.mock.calls.length)).toBe(true);
  for (const playback of [false, true]) {
    const output = await renderer.render(prepared, { ...target, playback }, signal);
    const painted = draw.mock.calls.at(-1)![0] as CanvasRenderingContext2D;
    expect(painted.fill).toHaveBeenCalledOnce();
    expect(painted.fillStyle).toBe('#17191fff');
    expect(leases.find((lease) => lease.context === painted)?.release).toHaveBeenCalledOnce();
    output.release();
  }
  expect(draw).toHaveBeenCalledTimes(3);
  renderer.dispose();
});

it('protects GPU uploads and both retained sides at their own cut clocks', async () => {
  const { resources, leases } = setup();
  const input = scene();
  const left = createReviewPrivacy(1, 2, 0, 'cover');
  const right = { ...createReviewPrivacy(2, 3, 1, 'cover'), fill: '#aa4422ff' };
  input.annotationEffects = {
    lane: { enabled: true, instances: [], shapeClips: [left, right] },
    snapshots: [],
    segments: [],
  };
  const upload = vi.fn();
  const close = vi.fn();
  vi.stubGlobal(
    'VideoFrame',
    class {
      constructor(canvas: HTMLCanvasElement) {
        upload(canvas);
      }
      close = close;
    }
  );
  const sample = (timestamp: number) => ({
    timestamp,
    draw: vi.fn(),
    toVideoFrame: vi.fn(),
    close: vi.fn(),
  });
  const blend = reviewCutTransitionAt(1.8, [
    {
      id: 'cut',
      type: 'dissolve',
      seam: 2,
      before: 0.5,
      after: 0.5,
      left: { start: 0, end: 2 },
      right: { start: 4, end: 6 },
    },
  ])!;
  const source = { ...frame().source, videoFrame: vi.fn(), prepare: vi.fn(async () => {}) };
  const frames = { left: sample(1.99), right: sample(4) };
  const protectedInput = await protectPreviewInputs(
    input,
    { source, resultTime: 1.8, transition: { blend, frames } },
    resources,
    new AbortController().signal
  );
  expect(source.prepare).toHaveBeenCalledOnce();
  const borrowed = protectedInput!.source.videoFrame!();
  expect(protectedInput!.source.videoFrame!()).toBe(borrowed);
  protectedInput!.transition!.frames.left.toVideoFrame!().close();
  protectedInput!.transition!.frames.right.toVideoFrame!().close();
  expect(source.videoFrame).not.toHaveBeenCalled();
  expect(frames.left.toVideoFrame).not.toHaveBeenCalled();
  expect(frames.right.toVideoFrame).not.toHaveBeenCalled();
  expect(
    upload.mock.calls.map(
      ([canvas]) => leases.find((item) => item.context.canvas === canvas)?.context.fillStyle
    )
  ).toEqual([left.fill, left.fill, right.fill]);
  protectedInput!.release();
  expect(close).toHaveBeenCalledTimes(3);
  expect(leases.every((lease) => lease.release.mock.calls.length === 1)).toBe(true);

  // The standalone transition keeps both camera clocks moving but borrows a fixed media frame.
  for (const before of [true, false]) {
    const time = before ? 1.8 : 2.2;
    const split = reviewCutTransitionAt(time, [
      { ...blend.plan, sourceSplit: 2, right: { start: 2, end: 6 } },
    ])!;
    input.annotationEffects.lane.shapeClips = [before ? right : left];
    const sides = { left: sample(1.99), right: sample(2) };
    const safe = await protectPreviewInputs(
      input,
      { source, resultTime: time, transition: { blend: split, frames: sides } },
      resources,
      new AbortController().signal
    );
    const side = before ? 'right' : 'left';
    safe!.transition!.frames[side].toVideoFrame!().close();
    expect(sides[side].toVideoFrame).not.toHaveBeenCalled();
    safe!.release();
  }
  expect(leases.every((lease) => lease.release.mock.calls.length === 1)).toBe(true);
});

it('renders draw-only RGB with unknown PTS and reports an unknown represented time', async () => {
  const { resources } = setup();
  const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
  const signal = new AbortController().signal;
  const prepared = await renderer.prepare(scene(), dimensions, signal);
  const input = frame();
  const { timestamp: _timestamp, ...rgb } = input.source;
  const output = await renderer.render(prepared, { ...input, source: rgb }, signal);
  expect(output.representedMediaTime).toBeNull();
  expect(output.sourceTime).toBe(1);
  expect(output.resultTime).toBe(2);
  output.release();
  renderer.dispose();
});

it('does not reuse a PTS-keyed window raster for unknown RGB snapshots', async () => {
  const { resources } = setup();
  const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
  const signal = new AbortController().signal;
  const prepared = await renderer.prepare(
    { ...scene(), windowHeader: { ...DEFAULT_WINDOW_HEADER } },
    dimensions,
    signal
  );
  io.frame.mockImplementation((context, request) => {
    if (!request.windowRaster) request.sample.draw(context, 0, 0, 10, 10);
  });
  (await renderer.render(prepared, frame(), signal)).release();
  expect(io.frame.mock.lastCall![1].windowRaster).toBeDefined();
  const first = vi.fn(),
    second = vi.fn();
  for (const draw of [first, second]) {
    const source = { backing: dimensions.backing, draw };
    (await renderer.render(prepared, { ...frame(), source }, signal)).release();
    expect(io.frame.mock.lastCall![1].windowRaster).toBeUndefined();
  }
  expect(first).toHaveBeenCalledOnce();
  expect(second).toHaveBeenCalledOnce();
  renderer.dispose();
});

it.each([NaN, Infinity])('rejects a supplied invalid source PTS %s', async (timestamp) => {
  const { resources } = setup();
  const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
  const signal = new AbortController().signal;
  const prepared = await renderer.prepare(scene(), dimensions, signal);
  await expect(
    renderer.render(prepared, { ...frame(), source: { ...frame().source, timestamp } }, signal)
  ).rejects.toThrow('Invalid preview frame time');
  expect(io.frame).not.toHaveBeenCalled();
  renderer.dispose();
});

it('requires actual PTS for a native source accessor', async () => {
  const { resources } = setup();
  const renderer = createReviewPreviewRenderer({ resources });
  const signal = new AbortController().signal;
  const prepared = await renderer.prepare(scene(), dimensions, signal);
  const source = {
    backing: dimensions.backing,
    draw: vi.fn(),
    videoFrame: () => ({}) as VideoFrame,
  };
  await expect(renderer.render(prepared, { ...frame(), source }, signal)).rejects.toThrow(
    'Invalid preview frame time'
  );
  renderer.dispose();
});

it('requires actual PTS only when a transition needs retained membership', async () => {
  const { resources } = setup();
  const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
  const signal = new AbortController().signal;
  const prepared = await renderer.prepare(scene(), dimensions, signal);
  const blend = reviewCutTransitionAt(2, [
    {
      id: 'cut',
      type: 'fade-black',
      seam: 2,
      before: 0.5,
      after: 0.5,
      left: { start: 0, end: 1 },
      right: { start: 3, end: 5 },
    },
  ])!;
  const endpoint = { timestamp: 0.99, draw: vi.fn(), close: vi.fn() };
  const source = { backing: dimensions.backing, draw: vi.fn() };
  await expect(
    renderer.render(
      prepared,
      {
        ...frame(),
        source,
        transition: { blend, frames: { left: endpoint, right: { ...endpoint, timestamp: 3 } } },
      },
      signal
    )
  ).rejects.toThrow('Transition source timestamp is unavailable');
  expect(endpoint.draw).not.toHaveBeenCalled();
  renderer.dispose();
});

it('preserves enhancement preparation estimates but refuses an unknown source PTS', async () => {
  const { resources } = setup();
  const enhancer = {
    mode: 'bicubic-sharpen' as const,
    withEnhancedRegion: vi.fn(),
    dispose: vi.fn(),
  };
  const renderer = createReviewPreviewRenderer({ resources, exportEnhancer: enhancer });
  const signal = new AbortController().signal;
  const prepared = await renderer.prepare(scene(), dimensions, signal);
  const source = { backing: dimensions.backing, draw: vi.fn() };
  await expect(renderer.render(prepared, { ...frame(), source }, signal)).rejects.toThrow(
    'Export enhancement source timestamp is unavailable'
  );
  expect(enhancer.withEnhancedRegion).not.toHaveBeenCalled();
  renderer.dispose();
});

it('admits the enlarged source for each blur radius in a Canvas export dissolve', async () => {
  vi.stubGlobal('navigator', {});
  const backing = dimensions.backing;
  const output = { backing, canonical: backing };
  const time = 2.25;
  const blur = (radius: number) => {
    const filter = createSourceImageFilter('blur', 'soft-' + radius);
    if (filter.kind !== 'blur') throw new Error('Expected blur');
    filter.parameters.radius = radius;
    return { version: 1 as const, filters: [filter] };
  };
  const input = scene();
  input.source = backing;
  input.sourceFilters = blur(64);
  input.zoomRegions = [
    {
      ...createQuickEditZoomRegion({ id: 'zoom', at: 0, duration: 6, endMax: 6 }),
      transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
      enter: { type: 'none', duration: 0 },
      exit: { type: 'none', duration: 0 },
    },
  ];
  const style = createQuickEditSourceStyle({
    id: 'softer',
    placement: { start: 2, end: 6, visualAnchor: anchorReviewVisualSource({ start: 2, end: 6 }) },
    appearance: { background: input.background, sourceFilters: blur(8) },
    enter: { type: 'dissolve', duration: 1 },
  })!;
  input.sourceStyles = projectQuickEditSourceStyles([style], buildReviewTimeMap(6, []), {
    background: input.background,
    sourceFilters: input.sourceFilters,
  });
  vi.stubGlobal('document', {
    fonts: document.fonts,
    createElement() {
      const { canvas, context } = setup().resources.canvas('test', backing);
      return Object.assign(canvas, { getContext: () => context });
    },
  });
  const resources = createPreviewRenderResources({ maximumManagedBytes: 1, maximumCanvases: 1 });
  const withEnhancedRegion = vi.fn<ExportEnhancer['withEnhancedRegion']>(
    async (request, consume) => {
      const plan = planEnhancedRegion({ ...request, mode: 'bicubic-sharpen' });
      for (const { destination } of plan.tiles) {
        await consume({
          image: document.createElement('canvas'),
          sourceRect: destination,
          destination,
        });
      }
      return { applied: true, tileCount: plan.tiles.length };
    }
  );
  const exportEnhancer = { mode: 'bicubic-sharpen' as const, withEnhancedRegion, dispose: vi.fn() };
  const renderer = createReviewPreviewRenderer({
    resources,
    renderer: 'legacy',
    exportEnhancer,
    allocation: {
      describe: () =>
        resolvePreviewRenderAllocation({
          scene: input,
          dimensions: output,
          resultTime: time,
          sourceTime: time,
          sourceAllocationBytes: null,
          sourceBacking: backing,
          camera: { retainedBytes: null, activeBytes: null },
          transitionBytes: null,
          previousFront: null,
          assets: allocationInput().assets,
        }),
      replaceLimits: (limits) => resources.replaceLimits(limits),
    },
  });
  const sides: string[] = [];
  io.frame.mockImplementation((_context, request) => {
    expect(request.exportSampling).toBeDefined();
    const raster = withEnhancedRegion.mock.lastCall![0].targetSize;
    expect(raster).toEqual({ width: 1280, height: 720 });
    const program = compileSourceImageFilters(request.sourceFilters, backing, time);
    const { bytes } = planSourceImageFilterReadback(program, raster);
    const scratch = resources.bytes('source-image-filter-working', bytes);
    try {
      resources.canvas('source-image-filter', raster).release();
      sides.push(request.sourceFilters.filters[0].id);
    } finally {
      scratch.release();
    }
  });
  try {
    const prepared = await renderer.prepare(input, output, new AbortController().signal);
    const result = await renderer.render(prepared, {
      ...frame(),
      sourceTime: time,
      resultTime: time,
      exportEnhancer,
      source: { ...frame().source, timestamp: time },
    });
    result.release();
    expect(sides).toEqual(['soft-64', 'soft-8']);
  } finally {
    renderer.dispose();
    resources.dispose();
  }
});

it('admits the GPU resource ledger for an enhanced export before submitting its frame', async () => {
  const { createPreviewRenderResources } = await import('./preview-render-resources');
  const { resources } = setup();
  const ledger = createPreviewRenderResources({ maximumManagedBytes: 1, maximumCanvases: 1 });
  const reservation = vi.fn(() => ledger.bytes('gpu-targets', 256 * 1024 * 1024));
  const gpu = {
    allocatedBytes: 0,
    render: vi.fn(async () => {
      const lease = reservation();
      lease.release();
      return true;
    }),
    releaseScene: vi.fn(),
    dispose: vi.fn(),
  };
  io.gpu.mockReturnValue(gpu);
  vi.stubGlobal('navigator', { gpu: {} });
  const enhancer = {
    mode: 'bicubic-sharpen' as const,
    withEnhancedRegion: vi.fn(),
    dispose: vi.fn(),
  };
  const renderer = createReviewPreviewRenderer({
    resources,
    exportEnhancer: enhancer,
    allocation: {
      describe: allocationInput,
      replaceLimits: (limits) => ledger.replaceLimits(limits),
    },
  });
  try {
    const signal = new AbortController().signal;
    const prepared = await renderer.prepare(scene(), dimensions, signal);
    const output = await renderer.render(
      prepared,
      {
        ...frame(),
        source: { ...frame().source, videoFrame: () => ({}) as VideoFrame },
      },
      signal
    );
    expect(output.renderer.backend).toBe('gpu');
    expect(reservation).toHaveBeenCalledOnce();
    expect(io.frame).not.toHaveBeenCalled();
    output.release();
  } finally {
    renderer.dispose();
    ledger.dispose();
  }
});

it('reuses the pinned GLSL fallback for decorated endpoints and releases it with the scene', async () => {
  const { resources, leases } = setup();
  const lose = vi.fn();
  const getExtension = vi.fn(() => ({ loseContext: lose }));
  const glCanvas = { width: 0, height: 0, getContext: vi.fn(() => ({ getExtension })) };
  vi.stubGlobal('document', { fonts: document.fonts, createElement: vi.fn(() => glCanvas) });
  const backend = {
    render: vi.fn(async (_request: unknown) => {
      io.order.push('join');
    }),
    dispose: vi.fn(async () => undefined),
  };
  io.gl.mockReturnValue(backend);
  const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
  const signal = new AbortController().signal;
  const viewport = createReviewAnnotationTextClip('screen', 'Screen', 1.7, 1.9, 0);
  const content = { ...viewport, id: 'content', attachment: 'content' as const, order: 1 };
  const titled = scene();
  titled.annotationEffects = {
    lane: { enabled: true, instances: [], textClips: [viewport, content] },
    segments: [],
    snapshots: [],
  };
  io.frame.mockImplementation((_context, request) => request.drawOverlays(null));
  io.overlays.mockImplementation(({ annotationText }) => {
    expect(annotationText.includeViewport).toBe(false);
    const layers = reviewAnnotationLayers(
      [],
      annotationText.clips,
      annotationText.resultTime,
      'content'
    );
    expect(layers).toEqual([{ kind: 'text', order: content.order, clip: content }]);
    io.order.push('content');
  });
  const prepared = await renderer.prepare(titled, dimensions, signal);
  const selection = createGlTransitionSelection('BowTie')!;
  const blend = reviewCutTransitionAt(1.8, [
    {
      id: 'cut',
      type: 'gl',
      selection,
      easing: 'LINEAR',
      before: 0.5,
      after: 0.5,
      seam: 2,
      left: { start: 0, end: 2 },
      right: { start: 4, end: 6 },
    },
  ])!;
  const endpoint = { timestamp: 1.9, draw: vi.fn(), close: vi.fn() };
  const input = {
    ...frame(),
    resultTime: 1.8,
    sourceTime: 1.8,
    source: { ...frame().source, timestamp: 1.8 },
    transition: { blend, frames: { left: endpoint, right: { ...endpoint, timestamp: 4 } } },
  };
  for (let i = 0; i < 2; i++) {
    const output = await renderer.render(prepared, input, signal);
    output.release();
  }
  expect(io.gl).toHaveBeenCalledOnce();
  expect(backend.render).toHaveBeenCalledTimes(2);
  expect(backend.render.mock.calls[0]![0]).toMatchObject({
    selection,
    progress: blend.incoming,
    ratio: 16 / 9,
    width: 640,
    height: 360,
  });
  expect(io.frame).toHaveBeenCalledTimes(4);
  expect(io.overlays).toHaveBeenCalledTimes(4);
  expect(io.order.filter((event) => ['content', 'join', 'captions'].includes(event))).toEqual([
    'content',
    'content',
    'join',
    'captions',
    'content',
    'content',
    'join',
    'captions',
  ]);
  const glyphs = leases.flatMap(({ context }) => vi.mocked(context.fillText).mock.calls);
  expect(glyphs.map(([text]) => text)).toEqual(['Screen', 'Screen']);
  expect(io.transition).not.toHaveBeenCalled();
  expect(resources.bytes).toHaveBeenCalledWith('preview-gl-transition', 640 * 360 * 12 + 32768);
  expect(lose).not.toHaveBeenCalled();
  renderer.dispose();
  await vi.waitFor(() => expect(lose).toHaveBeenCalledOnce());
  expect(backend.dispose).toHaveBeenCalledOnce();
});

it.each(['abort', 'dispose'] as const)(
  'retains GL resources during pending execution and refuses late publication after %s',
  async (kind) => {
    const { resources, leases, reservations } = setup();
    const lose = vi.fn();
    const glCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ({ getExtension: () => ({ loseContext: lose }) })),
    };
    vi.stubGlobal('document', { fonts: document.fonts, createElement: vi.fn(() => glCanvas) });
    let started!: () => void, finish!: () => void;
    const entered = new Promise<void>((resolve) => {
      started = resolve;
    });
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const backend = {
      render: vi.fn(async () => {
        started();
        await pending;
      }),
      dispose: vi.fn(async () => undefined),
    };
    io.gl.mockReturnValue(backend);
    const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
    const prepared = await renderer.prepare(scene(), dimensions, new AbortController().signal);
    const selection = createGlTransitionSelection('BowTie')!;
    const blend = reviewCutTransitionAt(1.8, [
      {
        id: 'cut',
        type: 'gl',
        selection,
        easing: 'LINEAR',
        before: 0.5,
        after: 0.5,
        seam: 2,
        left: { start: 0, end: 2 },
        right: { start: 4, end: 6 },
      },
    ])!;
    const endpoint = { timestamp: 1.9, draw: vi.fn(), close: vi.fn() };
    const controller = new AbortController();
    const rendering = renderer.render(
      prepared,
      {
        ...frame(),
        resultTime: 1.8,
        sourceTime: 1.8,
        source: { ...frame().source, timestamp: 1.8 },
        transition: { blend, frames: { left: endpoint, right: { ...endpoint, timestamp: 4 } } },
      },
      controller.signal
    );
    const rejected = expect(rendering).rejects.toThrow();
    await entered;
    const reservation = reservations.at(-1)!;
    if (kind === 'abort') controller.abort();
    else renderer.dispose();
    expect(lose).not.toHaveBeenCalled();
    expect(reservation).not.toHaveBeenCalled();
    finish();
    await rejected;
    expect(
      leases.some((lease) =>
        vi.mocked(lease.context.drawImage).mock.calls.some((call) => Object.is(call[0], glCanvas))
      )
    ).toBe(false);
    renderer.dispose();
    await vi.waitFor(() => expect(lose).toHaveBeenCalledOnce());
    expect(reservation).toHaveBeenCalledOnce();
    expect(backend.dispose).toHaveBeenCalledOnce();
  }
);

it('releases a refused GL context allocation and retries without leaking its reservation', async () => {
  const { resources, reservations, leases } = setup();
  const lose = vi.fn();
  const glCanvas = {
    width: 0,
    height: 0,
    getContext: vi.fn(() => ({ getExtension: () => ({ loseContext: lose }) })),
  };
  const createElement = vi
    .fn()
    .mockImplementationOnce(() => {
      throw new Error('Controlled context refusal');
    })
    .mockReturnValue(glCanvas);
  vi.stubGlobal('document', { createElement });
  const backend = { render: vi.fn(async () => undefined), dispose: vi.fn(async () => undefined) };
  io.gl.mockReturnValue(backend);
  const output = resources.canvas('test-output', { width: 8, height: 4 });
  const runtime = createGlTransitionCanvas({
    ownerDocument: document,
    reserve: (bytes) => resources.bytes('test-gl', bytes),
  });
  const request = {
    context: output.context,
    from: output.canvas,
    to: output.canvas,
    width: 8,
    height: 4,
    selection: createGlTransitionSelection('Fade')!,
    progress: 0.5,
    ratio: 2,
    signal: new AbortController().signal,
  };
  await expect(runtime.render(request)).rejects.toThrow('Controlled context refusal');
  expect(reservations[0]).toHaveBeenCalledOnce();
  expect(io.gl).not.toHaveBeenCalled();
  await runtime.render(request);
  expect(backend.render).toHaveBeenCalledOnce();
  expect(leases[0]!.context.drawImage).toHaveBeenCalledWith(glCanvas, 0, 0);
  expect(reservations[1]).not.toHaveBeenCalled();
  runtime.dispose();
  await vi.waitFor(() => expect(lose).toHaveBeenCalledOnce());
  expect(reservations[1]).toHaveBeenCalledOnce();
  output.release();
});

it('uses the ordered Canvas path before allocating GPU text rasters for a dense mixed viewport stack', async () => {
  const { createReviewAnnotationTextClip } =
    await import('../../features/video/review/annotation-effects/text-animation');
  const fixture = await annotationsFixture();
  const lane = fixture.input.annotationEffects!.lane;
  const template = lane.instances[1]!;
  lane.instances = Array.from({ length: 32 }, (_, index) => ({
    ...template,
    id: `package-${index}`,
    order: index * 2 + 1,
    transform: { ...template.transform, width: 0.025, height: 0.025 },
  }));
  lane.textClips = Array.from({ length: 33 }, (_, index) =>
    createReviewAnnotationTextClip(`text-${index}`, 'A', 0, 4, index * 2)
  );
  const { resources } = setup();
  const gpu = { allocatedBytes: 0, render: vi.fn(), releaseScene: vi.fn(), dispose: vi.fn() };
  io.gpu.mockReturnValue(gpu);
  vi.stubGlobal('navigator', { gpu: {} });
  const renderer = createReviewPreviewRenderer({
    resources,
    annotationExecutor: () => fixture.executor,
  });
  const signal = new AbortController().signal;
  const prepared = await renderer.prepare(fixture.input, dimensions, signal);
  const source = { ...frame().source, videoFrame: () => ({}) as VideoFrame };
  const result = await renderer.render(prepared, { ...frame(), source }, signal);
  try {
    expect(result.renderer.backend).toBe('legacy');
    expect(gpu.render).not.toHaveBeenCalled();
    expect(fixture.executor.renderFrame).toHaveBeenCalledTimes(32);
    const imageCalls = vi.mocked(result.context.drawImage).mock;
    const textCalls = vi.mocked(result.context.fillText).mock.invocationCallOrder;
    expect(textCalls).toHaveLength(33);
    for (const [index, bitmap] of fixture.bitmaps.entries()) {
      const imageIndex = imageCalls.calls.findIndex(([image]) => Object.is(image, bitmap));
      expect(imageIndex).toBeGreaterThanOrEqual(0);
      const packageCall = imageCalls.invocationCallOrder[imageIndex]!;
      expect(packageCall).toBeGreaterThan(textCalls[index]!);
      expect(packageCall).toBeLessThan(textCalls[index + 1]!);
      expect(bitmap.close).toHaveBeenCalledOnce();
    }
  } finally {
    result.release();
    renderer.dispose();
  }
});

it('retains one cumulative raster budget across streamed viewport packages', async () => {
  const { createReviewAnnotationTextClip } =
    await import('../../features/video/review/annotation-effects/text-animation');
  const fixture = await annotationsFixture();
  const lane = fixture.input.annotationEffects!.lane;
  const template = lane.instances[1]!;
  lane.instances = Array.from({ length: 18 }, (_, index) => ({
    ...template,
    id: `package-${index}`,
    order: index,
    transform: { ...template.transform, width: 1, height: 1 },
  }));
  lane.textClips = [createReviewAnnotationTextClip('text', 'Title', 5, 6, 18)];
  const { resources, leases } = setup();
  const renderer = createReviewPreviewRenderer({
    resources,
    annotationExecutor: () => fixture.executor,
  });
  const signal = new AbortController().signal;
  const prepared = await renderer.prepare(
    fixture.input,
    { canonical: size, backing: size },
    signal
  );
  try {
    const sink = vi.fn();
    const diagnostics = createReviewExportDiagnostics(
      { destination: 'preview', route: 'render' },
      sink
    );
    const rendering = diagnostics.phase('compose', () =>
      renderer.render(prepared, frame(), signal)
    );
    await expect(
      rendering.catch((error: unknown) => {
        diagnostics.reportFailure(error);
        throw error;
      })
    ).rejects.toThrow();
    diagnostics.reportFailure(new EffectRuntimeFrameError('circuitOpen'), 'compose');
    expect(sink).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('effectCode=resourceLimit')
    );
    expect(fixture.executor.renderFrame.mock.calls.length).toBeLessThan(lane.instances.length);
    expect(fixture.bitmaps.length).toBeGreaterThan(0);
    for (const bitmap of fixture.bitmaps) expect(bitmap.close).toHaveBeenCalledOnce();
    expect(leases[0]?.release).toHaveBeenCalledOnce();
  } finally {
    prepared.release();
    renderer.dispose();
  }
});

it('admits Canvas after a text edit with retained GPU artwork and front leases', async () => {
  const { createReviewAnnotationTextClip } =
    await import('../../features/video/review/annotation-effects/text-animation');
  const { createPreviewRenderResources } = await import('./preview-render-resources');
  const fixture = await annotationsFixture();
  const lane = fixture.input.annotationEffects!.lane;
  lane.textClips = [createReviewAnnotationTextClip('first', 'First', 0, 4, 0)];
  lane.instances[0]!.order = 1;
  lane.instances[1]!.order = 2;
  const backing = { width: 3840, height: 2160 };
  const context = setup().resources.canvas('context', { width: 1, height: 1 }).context;
  const resources = createPreviewRenderResources({
    maximumManagedBytes: 1,
    maximumCanvases: 1,
    createCanvas: () =>
      ({ width: 0, height: 0, getContext: () => context }) as unknown as HTMLCanvasElement,
  });
  const graph = allocationInput();
  graph.publication.backing = backing;
  const retained: { release(): void }[] = [];
  const gpu = {
    allocatedBytes: 0,
    renderPresentation: vi.fn(async () => {
      for (const role of [
        'preview-gpu-background',
        'preview-gpu-decoration',
        'preview-gpu-captions',
      ])
        retained.push(resources.canvas(role, { width: 640, height: 360 }));
      const front = resources.canvas('preview-publication', backing);
      return {
        canvas: front.canvas,
        release: front.release,
        outputKind: 'gpu-surface' as const,
        retainedProviderBytes: () => 0,
        isRetiredProvider: () => false,
      };
    }),
    releaseScene: vi.fn(),
    dispose: vi.fn(),
  };
  io.gpu.mockReturnValue(gpu);
  vi.stubGlobal('navigator', { gpu: {} });
  const renderer = createReviewPreviewRenderer({
    resources,
    annotationExecutor: () => fixture.executor,
    allocation: { describe: () => graph, replaceLimits: resources.replaceLimits.bind(resources) },
  });
  const signal = new AbortController().signal;
  const dims = { canonical: size, backing };
  const source = { ...frame().source, videoFrame: () => ({}) as VideoFrame };
  const first = await renderer.prepare(fixture.input, dims, signal);
  const acquireOutput = vi.fn();
  const front = await renderer.renderPresentation(
    first,
    { ...frame(), source },
    signal,
    acquireOutput
  );
  try {
    expect(front.renderer.backend).toBe('gpu');
    graph.publication.previousFront = backing;
    graph.publication.previousFrontKind = 'gpu-surface';
    const second = createReviewAnnotationTextClip('second', 'Second', 0, 4, 3);
    const changed = {
      ...fixture.input,
      annotationEffects: {
        ...fixture.input.annotationEffects!,
        lane: { ...lane, textClips: [...lane.textClips, second] },
      },
    };
    const dense = await renderer.prepare(changed, dims, signal);
    const result = await renderer.renderPresentation(
      dense,
      { ...frame(), source },
      signal,
      acquireOutput
    );
    expect(result.renderer.backend).toBe('legacy');
    expect(gpu.renderPresentation).toHaveBeenCalledOnce();
    result.release();
    dense.release();
  } finally {
    front.release();
    first.release();
    for (const lease of retained) lease.release();
    renderer.dispose();
    resources.dispose();
  }
});

it('admits prepared GL programs for offline composition without live boundary staging', async () => {
  const { resources } = setup();
  io.gpu.mockReturnValue({ allocatedBytes: 0, releaseScene: vi.fn(), dispose: vi.fn() });
  vi.stubGlobal('navigator', { gpu: {} });
  vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW', '1');
  const renderer = createReviewPreviewRenderer({
    resources,
    renderer: 'gpu',
    prepareTransitions: true,
  });
  try {
    const prepared = await renderer.prepare(scene(), dimensions, new AbortController().signal);
    expect(io.gpu).toHaveBeenCalledWith(expect.objectContaining({ prepareTransitions: true }));
    expect(io.gpu.mock.lastCall?.[0]).not.toHaveProperty('allowEarlyEffectsWarm');
    prepared.release();
  } finally {
    renderer.dispose();
  }
});

it('schedules a transition program across a compatible refresh without blocking ready GPU output', async () => {
  const fixture = await annotationsFixture();
  const { resources } = setup();
  const output = {
    canvas: { ...dimensions.backing } as HTMLCanvasElement,
    outputKind: 'gpu-surface' as const,
    retainedProviderBytes: () => 0,
    isRetiredProvider: () => false,
    release: vi.fn(),
  };
  const compile = Promise.withResolvers<boolean>();
  const turns: (() => void)[] = [];
  const preparationScheduler = createReviewFramePreparationScheduler((turn) => turns.push(turn));
  const prepareBoundaryPipelines = vi.fn();
  const prepareGlTransition = vi.fn(() => compile.promise);
  io.gpu.mockReturnValue({
    fallbackReason: undefined,
    allocatedBytes: 0,
    render: vi.fn(),
    renderPresentation: vi.fn(async () => output),
    prepareBoundaryPipelines,
    prepareGlTransition,
    releaseScene: vi.fn(),
    dispose: vi.fn(),
  });
  vi.stubGlobal('navigator', { gpu: {} });
  const renderer = createReviewPreviewRenderer({
    resources,
    renderer: 'gpu',
    maximumInFlight: 2,
    allowBoundaryStaging: true,
    preparationScheduler,
    annotationExecutor: () => fixture.executor,
  });
  const signal = new AbortController().signal;
  const playback = new AbortController();
  const original = await renderer.prepare(fixture.input, dimensions, signal);
  let prepared = original;
  const selection = createGlTransitionSelection('DefocusBlur')!;
  const source = { ...frame().source, videoFrame: () => ({}) as VideoFrame };
  const dependency = { key: {}, firstUse: 2.8, selection };
  const draw = (transitionProgram = dependency) => {
    const request = {
      ...frame(),
      source,
      playback: true,
      preparationSignal: playback.signal,
      transitionPrograms: [transitionProgram],
    };
    return renderer.renderPresentation(prepared, request, signal, vi.fn());
  };
  try {
    const first = await draw();
    expect(first.renderer.backend).toBe('gpu');
    expect(prepareGlTransition).not.toHaveBeenCalled();
    first.release();
    prepared = await renderer.prepare(
      {
        ...fixture.input,
        zoomRegions: [createQuickEditZoomRegion({ id: 'later-camera', at: 5 })],
      },
      dimensions,
      signal
    );
    expect(prepared.generation).not.toBe(original.generation);
    expect(io.gpu).toHaveBeenCalledOnce();
    (await draw()).release();
    original.release();

    const earlierInput = vi.fn(() => Promise.resolve());
    preparationScheduler.offer({
      key: {},
      scope: playback.signal,
      firstUse: 2.4,
      signal: playback.signal,
      tryStart: earlierInput,
    });
    turns.shift()?.();
    expect(prepareGlTransition).toHaveBeenCalledOnce();
    expect(earlierInput).toHaveBeenCalledBefore(prepareGlTransition);
    expect(prepareGlTransition).toHaveBeenCalledWith(selection, expect.any(AbortSignal));
    expect(prepareBoundaryPipelines).not.toHaveBeenCalled();

    const next = await draw();
    expect(next.renderer.backend).toBe('gpu');
    next.release();
    expect(prepareGlTransition).toHaveBeenCalledOnce();
    compile.resolve(true);
    await vi.waitFor(() => expect(turns).toHaveLength(0));

    (await draw()).release();
    expect(turns).toHaveLength(0);
    (await draw({ ...dependency, key: {} })).release();
    expect(turns).toHaveLength(1);
    playback.abort();
    turns.shift()?.();
    expect(prepareGlTransition).toHaveBeenCalledOnce();
  } finally {
    compile.resolve(false);
    original.release();
    prepared.release();
    renderer.dispose();
  }
});

it('submits declared programs in the scene lifetime without delaying ready foreground', async () => {
  const { resources } = setup();
  const turns: (() => void)[] = [];
  const preparationScheduler = createReviewFramePreparationScheduler((turn) => turns.push(turn));
  const compile = Promise.withResolvers<boolean>();
  const prepareSourceFilterPrograms = vi.fn(() => compile.promise);
  const prepareGlTransition = vi.fn(async () => true);
  const prepareRasterProgram = vi.fn(async () => true);
  const output = () => ({
    canvas: { ...dimensions.backing } as HTMLCanvasElement,
    outputKind: 'gpu-surface' as const,
    retainedProviderBytes: () => 0,
    isRetiredProvider: () => false,
    release: vi.fn(),
  });
  io.gpu.mockReturnValue({
    fallbackReason: undefined,
    allocatedBytes: 0,
    renderPresentation: vi.fn(async () => output()),
    prepareSourceFilterPrograms,
    prepareGlTransition,
    prepareRasterProgram,
    releaseScene: vi.fn(),
    dispose: vi.fn(),
  });
  vi.stubGlobal('navigator', { gpu: {} });
  const renderer = createReviewPreviewRenderer({
    resources,
    renderer: 'gpu',
    preparedScene: true,
    allowBoundaryStaging: true,
    preparationScheduler,
  });
  const signal = new AbortController().signal;
  const lifetime = new AbortController();
  const prepared = await renderer.prepare(scene(), dimensions, signal);
  const dependency = { kind: 'source-filter' as const, key: {}, firstUse: 2, includeBloom: true };
  const transition = {
    kind: 'transition' as const,
    key: {},
    firstUse: 1.75,
    selection: createGlTransitionSelection('BowTie')!,
  };
  const raster = {
    kind: 'raster-pipeline' as const,
    key: {},
    firstUse: 1.85,
    variant: 'border' as const,
  };
  const rasterEffects = {
    kind: 'raster-pipeline' as const,
    key: {},
    firstUse: 2.64,
    variant: 'raster-effects' as const,
  };
  const maskedRasterEffects = {
    kind: 'raster-pipeline' as const,
    key: {},
    firstUse: 3.08,
    variant: 'masked-raster-effects' as const,
  };
  const distant = { kind: 'source-filter' as const, key: {}, firstUse: 9, includeBloom: false };
  const draw = (
    sourceProgram: typeof dependency & { playbackPlane?: true } = dependency,
    resultTime = 1,
    playback = false
  ) =>
    renderer.renderPresentation(
      prepared,
      {
        ...frame(),
        resultTime,
        playback,
        source: { ...frame().source, videoFrame: () => ({}) as VideoFrame },
        scenePreparationSignal: lifetime.signal,
        sceneResources: {
          gpuPrograms: [
            sourceProgram,
            transition,
            raster,
            rasterEffects,
            maskedRasterEffects,
            distant,
          ],
          styleMaterials: [],
        },
      },
      signal,
      vi.fn()
    );
  try {
    (await draw()).release();
    expect(prepareSourceFilterPrograms).not.toHaveBeenCalled();
    const earlier = vi.fn(() => Promise.resolve());
    preparationScheduler.offer({
      key: {},
      scope: lifetime.signal,
      firstUse: 1.5,
      signal: lifetime.signal,
      tryStart: earlier,
    });
    turns.shift()?.();
    expect(prepareSourceFilterPrograms).toHaveBeenCalledOnce();
    expect(prepareGlTransition).toHaveBeenCalledExactlyOnceWith(
      transition.selection,
      expect.any(AbortSignal)
    );
    expect(earlier).toHaveBeenCalledBefore(prepareGlTransition);
    expect(prepareRasterProgram).toHaveBeenCalledTimes(3);
    expect(prepareRasterProgram).toHaveBeenNthCalledWith(1, 'border', expect.any(AbortSignal));
    expect(prepareRasterProgram).toHaveBeenNthCalledWith(
      2,
      'raster-effects',
      expect.any(AbortSignal)
    );
    expect(prepareRasterProgram).toHaveBeenNthCalledWith(
      3,
      'masked-raster-effects',
      expect.any(AbortSignal)
    );
    expect(prepareGlTransition).toHaveBeenCalledBefore(prepareRasterProgram);
    expect(prepareRasterProgram).toHaveBeenCalledBefore(prepareSourceFilterPrograms);
    expect(prepareSourceFilterPrograms.mock.invocationCallOrder[0]).toBeLessThan(
      prepareRasterProgram.mock.invocationCallOrder[1]!
    );
    (await draw()).release();
    expect(prepareSourceFilterPrograms).toHaveBeenCalledOnce();
    expect(prepareRasterProgram).toHaveBeenCalledTimes(3);
    compile.resolve(true);
    await flushCutExecution();
    (await draw()).release();
    expect(turns).toHaveLength(0);
    (await draw(dependency, 8)).release();
    turns.shift()?.();
    expect(prepareSourceFilterPrograms).toHaveBeenCalledTimes(2);
    await flushCutExecution();
    const plane = { ...dependency, key: {}, firstUse: 0, playbackPlane: true as const };
    (await draw(plane, 8, true)).release();
    expect(turns).toHaveLength(0);
    (await draw(plane, 8)).release();
    expect(prepareSourceFilterPrograms).toHaveBeenCalledTimes(2);
    turns.shift()?.();
    expect(prepareSourceFilterPrograms).toHaveBeenCalledTimes(3);
    await flushCutExecution();
    (await draw(plane, 8)).release();
    expect(turns).toHaveLength(0);
    (await draw({ ...dependency, key: {}, firstUse: 10.08 }, 8)).release();
    expect(turns).toHaveLength(1);
    lifetime.abort();
    turns.shift()?.();
    expect(prepareSourceFilterPrograms).toHaveBeenCalledTimes(3);
    expect(prepareGlTransition).toHaveBeenCalledOnce();
    expect(prepareRasterProgram).toHaveBeenCalledTimes(3);
  } finally {
    compile.resolve(false);
    lifetime.abort();
    prepared.release();
    renderer.dispose();
  }
});

it('runs beforePresentationDraw after exclusive admission and skips allocation on refusal', async () => {
  const fixture = await annotationsFixture();
  const { resources } = setup();
  const replaceLimits = vi.fn();
  const makeOutput = () => ({
    canvas: { ...dimensions.backing } as HTMLCanvasElement,
    outputKind: 'gpu-surface' as const,
    retainedProviderBytes: () => 0,
    isRetiredProvider: () => false,
    release: vi.fn(),
  });
  const started = Promise.withResolvers<void>();
  const releaseFirst = Promise.withResolvers<void>();
  const renderPresentation = vi.fn(async () => {
    if (renderPresentation.mock.calls.length === 1) {
      started.resolve();
      await releaseFirst.promise;
    }
    return makeOutput();
  });
  io.gpu.mockReturnValue({
    fallbackReason: undefined,
    allocatedBytes: 0,
    render: vi.fn(),
    renderPresentation,
    prepareBoundaryPipelines: vi.fn(),
    prepareGlTransition: vi.fn(() => true),
    releaseScene: vi.fn(),
    dispose: vi.fn(),
  });
  vi.stubGlobal('navigator', { gpu: {} });
  const renderer = createReviewPreviewRenderer({
    resources,
    renderer: 'gpu',
    maximumInFlight: 2,
    allowBoundaryStaging: true,
    annotationExecutor: () => fixture.executor,
    allocation: { describe: allocationInput, replaceLimits },
  });
  const signal = new AbortController().signal;
  const prepared = await renderer.prepare(fixture.input, dimensions, signal);
  const blend = reviewCutTransitionAt(2, [
    {
      id: 'cut',
      type: 'dissolve',
      seam: 2,
      before: 0.5,
      after: 0.5,
      left: { start: 0, end: 1 },
      right: { start: 3, end: 5 },
    },
  ])!;
  const endpoint = { timestamp: 0.99, draw: vi.fn(), close: vi.fn() };
  const transition = { blend, frames: { left: endpoint, right: { ...endpoint, timestamp: 3 } } };
  const source = { ...frame().source, videoFrame: () => ({}) as VideoFrame };
  const acquireOutput = vi.fn();
  const first = renderer.renderPresentation(
    prepared,
    { ...frame(), source, playback: true, deadlineSlots: 4, transition },
    signal,
    acquireOutput
  );
  try {
    await started.promise;
    replaceLimits.mockClear();
    const skip = new DOMException('Presentation frame became obsolete before draw.', 'AbortError');
    const beforePresentationDraw = vi.fn(() => {
      throw skip;
    });
    const skippedFrame = Object.assign(
      { ...frame(), source, playback: true, deadlineSlots: 4 as const, transition },
      { beforePresentationDraw }
    );
    const second = renderer.renderPresentation(prepared, skippedFrame, signal, acquireOutput);
    await Promise.resolve();
    await Promise.resolve();
    expect(beforePresentationDraw).not.toHaveBeenCalled();
    releaseFirst.resolve();
    const firstResult = await first;
    firstResult.release();
    await expect(second).rejects.toBe(skip);
    expect(beforePresentationDraw).toHaveBeenCalledOnce();
    expect(replaceLimits).not.toHaveBeenCalled();
    expect(renderPresentation).toHaveBeenCalledOnce();
    const next = await renderer.renderPresentation(
      prepared,
      { ...frame(), source, playback: true, deadlineSlots: 4, transition },
      signal,
      acquireOutput
    );
    expect(next.renderer.backend).toBe('gpu');
    expect(renderPresentation).toHaveBeenCalledTimes(2);
    expect(replaceLimits).toHaveBeenCalled();
    next.release();
  } finally {
    releaseFirst.resolve();
    prepared.release();
    renderer.dispose();
  }
});

it('retains static resources and annotation executor across source filter edits', async () => {
  const f = await annotationsFixture();
  const { resources } = setup();
  const bitmap = { width: 100, height: 50, close: vi.fn() };
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => bitmap)
  );
  f.input.background = {
    enabled: true,
    type: 'image',
    assetId: 'bg-logo',
    imageFit: 'contain',
    layout: { padding: 0, cornerRadius: 0 },
  };
  const createExecutor = vi.fn(() => f.executor);
  const renderer = createReviewPreviewRenderer({
    resources,
    readAsset: async () => new Blob(['image']),
    annotationExecutor: createExecutor,
  });
  const signal = new AbortController().signal;
  const initial = await renderer.prepare(f.input, dimensions, signal);
  const painter = io.background.mock.results[0]!.value;
  const watermark = await io.watermark.mock.results[0]!.value;
  try {
    const initialOut = await renderer.render(initial, frame());
    expect(initialOut.sceneGeneration).toBe(initial.generation);
    expect(io.frame.mock.lastCall![1].sourceFilters).toBeUndefined();
    initialOut.release();

    const blur = createSourceImageFilter('blur', 'blur-1');
    if (blur.kind !== 'blur') throw new Error('Expected a blur filter.');
    const enabledScene = { ...f.input, sourceFilters: { version: 1 as const, filters: [blur] } };
    const enabled = await renderer.prepare(enabledScene, dimensions, signal);
    expect(enabled.generation).toBeGreaterThan(initial.generation);
    const enabledOut = await renderer.render(enabled, frame());
    expect(enabledOut.sceneGeneration).toBe(enabled.generation);
    expect(io.frame.mock.lastCall![1].sourceFilters).toEqual(enabledScene.sourceFilters);
    enabledOut.release();

    const editedScene = {
      ...f.input,
      sourceFilters: { version: 1 as const, filters: [{ ...blur, parameters: { radius: 24 } }] },
    };
    const edited = await renderer.prepare(editedScene, dimensions, signal);
    expect(edited.generation).toBeGreaterThan(enabled.generation);
    const editedOut = await renderer.render(edited, frame());
    expect(editedOut.sceneGeneration).toBe(edited.generation);
    expect(io.frame.mock.lastCall![1].sourceFilters).toEqual(editedScene.sourceFilters);
    editedOut.release();

    const restored = await renderer.prepare(f.input, dimensions, signal);
    expect(restored.generation).toBeGreaterThan(edited.generation);
    const restoredOut = await renderer.render(restored, frame());
    expect(restoredOut.sceneGeneration).toBe(restored.generation);
    expect(io.frame.mock.lastCall![1].sourceFilters).toBeUndefined();
    restoredOut.release();

    expect(createExecutor).toHaveBeenCalledOnce();
    expect(f.executor.dispose).not.toHaveBeenCalled();
    expect(createImageBitmap).toHaveBeenCalledOnce();
    expect(bitmap.close).not.toHaveBeenCalled();
    expect(io.background).toHaveBeenCalledOnce();
    expect(painter.dispose).not.toHaveBeenCalled();
    expect(io.watermark).toHaveBeenCalledOnce();
    expect(watermark.dispose).not.toHaveBeenCalled();
  } finally {
    renderer.dispose();
  }
  expect(f.executor.dispose).toHaveBeenCalledOnce();
  expect(bitmap.close).toHaveBeenCalledOnce();
  expect(painter.dispose).toHaveBeenCalledOnce();
  expect(watermark.dispose).toHaveBeenCalledOnce();
});

it('keeps the previous ready scene intact when source filter admission fails', async () => {
  const f = await annotationsFixture();
  const { resources } = setup();
  const replaceLimits = vi.fn();
  let activeFilter: ReturnType<typeof allocationInput>['scene']['sourceFilter'];
  const describe = () => ({
    ...allocationInput(),
    scene: {
      ...allocationInput().scene,
      ...(activeFilter ? { sourceFilter: activeFilter } : {}),
    },
  });
  const createExecutor = vi.fn(() => f.executor);
  const renderer = createReviewPreviewRenderer({
    resources,
    annotationExecutor: createExecutor,
    allocation: { describe, replaceLimits },
  });
  const signal = new AbortController().signal;
  const initial = await renderer.prepare(f.input, dimensions, signal);
  const painter = io.background.mock.results[0]!.value;
  const baseBytes = replaceLimits.mock.calls.at(-1)![0].maximumManagedBytes;
  try {
    const warm = await renderer.render(initial, frame());
    warm.release();
    const filtered = {
      ...f.input,
      sourceFilters: { version: 1 as const, filters: [createSourceImageFilter('blur', 'blur-1')] },
    };
    activeFilter = {
      raster: size,
      programs: [compileSourceImageFilters(filtered.sourceFilters, size)],
    };
    let refused = false;
    replaceLimits.mockImplementation((limits) => {
      if (!refused && limits.maximumManagedBytes > baseBytes) {
        refused = true;
        throw new Error('filter admission refused');
      }
    });
    await expect(renderer.prepare(filtered, dimensions, signal)).rejects.toThrow(
      'filter admission refused'
    );
    expect(refused).toBe(true);
    expect(painter.dispose).not.toHaveBeenCalled();
    expect(f.executor.dispose).not.toHaveBeenCalled();
    expect(createExecutor).toHaveBeenCalledOnce();

    const kept = await renderer.render(initial, frame());
    expect(kept.sceneGeneration).toBe(initial.generation);
    expect(io.frame.mock.lastCall![1].sourceFilters).toBeUndefined();
    kept.release();

    const admitted = await renderer.prepare(filtered, dimensions, signal);
    expect(admitted.generation).toBeGreaterThan(initial.generation);
    expect(replaceLimits.mock.calls.at(-1)![0].maximumManagedBytes).toBeGreaterThan(baseBytes);
    expect(createExecutor).toHaveBeenCalledOnce();
    const nextOut = await renderer.render(admitted, frame());
    expect(nextOut.sceneGeneration).toBe(admitted.generation);
    expect(io.frame.mock.lastCall![1].sourceFilters).toEqual(filtered.sourceFilters);
    nextOut.release();
  } finally {
    renderer.dispose();
  }
  expect(f.executor.dispose).toHaveBeenCalledOnce();
  expect(painter.dispose).toHaveBeenCalledOnce();
});

async function glAnnotatedCutFixture(
  range: { start: number; end: number },
  count = 1,
  borrowFixedCutSide?: () => { bitmap: ImageBitmap; release(): void } | undefined,
  revision: object = {}
) {
  const f = await annotationsFixture();
  const lane = f.input.annotationEffects!.lane;
  lane.instances = Array.from({ length: count }, (_, order) => ({
    ...lane.instances[0]!,
    id: `annotation-${order}`,
    order,
    start: range.start,
    end: range.end,
  }));
  const { resources } = setup();
  const gates = Array.from({ length: 4 }, () => Promise.withResolvers<boolean>());
  const started = gates.map(() => Promise.withResolvers<void>());
  const renderPresentation = vi.fn(
    async (_input: {
      annotations?: { prepareGpu: (...args: unknown[]) => Promise<{ release(): void }> } | null;
      execution?: 'capture-ahead' | 'parallel';
      annotationOverlap?: 'one-required-batch' | 'borrow-ready-input';
      geometry: { resultTime: number };
      signal: AbortSignal;
    }) => {
      const index = renderPresentation.mock.calls.length - 1;
      started[index]!.resolve();
      const ok = await gates[index]!.promise;
      if (!ok) return false;
      return {
        canvas: {} as HTMLCanvasElement,
        outputKind: 'gpu-surface' as const,
        retainedProviderBytes: () => 0,
        isRetiredProvider: () => false,
        release: vi.fn(),
      };
    }
  );
  const gpu = {
    allocatedBytes: 0,
    render: vi.fn(async () => true),
    renderPresentation,
    prepareBoundaryPipelines: vi.fn(async () => ({ completion: Promise.resolve(true) })),
    ...(borrowFixedCutSide ? { borrowFixedCutSide } : {}),
    prepareFixedCutSide: vi.fn(async () => true),
    releaseScene: vi.fn(),
    dispose: vi.fn(),
  };
  io.gpu.mockReturnValue(gpu);
  vi.stubGlobal('navigator', { gpu: {} });
  const executor = {
    maximumGpuFramesInFlight: 2 as const,
    renderFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => f.success(request)),
    prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => f.success(request)),
    dispose: vi.fn(),
  };
  const renderer = createReviewPreviewRenderer({
    resources,
    maximumInFlight: 2,
    allowBoundaryStaging: true,
    annotationExecutor: () => executor,
  });
  const signal = new AbortController().signal;
  const prepared = await renderer.prepare(f.input, dimensions, signal, revision);
  const acquireOutput = vi.fn();
  const source = { ...frame().source, videoFrame: () => ({ timestamp: 1_800_000 }) as VideoFrame };
  const endpoint = { timestamp: 0.99, draw: vi.fn(), close: vi.fn() };
  const makeTransition = (
    type: 'gl' | 'dissolve' | 'fade-black',
    resultTime = 1.8,
    resultOffset = 0
  ) => {
    const plan =
      type === 'gl'
        ? {
            id: 'cut',
            type: 'gl' as const,
            selection: createGlTransitionSelection('BowTie')!,
            easing: 'LINEAR' as const,
            seam: 2,
            before: 0.5,
            after: 0.5,
            left: { start: 0, end: 1 },
            right: { start: 3, end: 5 },
          }
        : {
            id: 'cut',
            type,
            seam: 2,
            before: 0.5,
            after: 0.5,
            left: { start: 0, end: 1 },
            right: { start: 3, end: 5 },
          };
    const blend = reviewCutTransitionAt(resultTime - resultOffset, [plan])!;
    return {
      blend,
      frames: { left: endpoint, right: { ...endpoint, timestamp: 3 } },
      ...(resultOffset ? { resultOffset } : {}),
    };
  };
  // Warm executor once so annotations.maximumInFlight transitions from 1 to 2.
  const initPromise = renderer.renderPresentation(
    prepared,
    { ...frame(), resultTime: 0.5, source, playback: true, deadlineSlots: 4 },
    signal,
    acquireOutput
  );
  await started[0]!.promise;
  const gpuInput = renderPresentation.mock.calls[0]![0];
  const warmBatch = await gpuInput.annotations!.prepareGpu(
    0.5,
    { content: { width: 1, height: 1 }, viewport: { width: 1, height: 1 } },
    30,
    signal
  );
  warmBatch.release();
  gates[0]!.resolve(true);
  const initOut = await initPromise;
  initOut.release();
  renderPresentation.mockClear();
  const nextGates = Array.from({ length: 4 }, () => Promise.withResolvers<boolean>());
  const nextStarted = nextGates.map(() => Promise.withResolvers<void>());
  renderPresentation.mockImplementation(async () => {
    const index = renderPresentation.mock.calls.length - 1;
    nextStarted[index]!.resolve();
    const ok = await nextGates[index]!.promise;
    if (!ok) return false;
    return {
      canvas: {} as HTMLCanvasElement,
      outputKind: 'gpu-surface' as const,
      retainedProviderBytes: () => 0,
      isRetiredProvider: () => false,
      release: vi.fn(),
    };
  });
  return {
    renderer,
    prepared,
    revision,
    signal,
    acquireOutput,
    source,
    makeTransition,
    renderPresentation,
    prepareFixedCutSide: gpu.prepareFixedCutSide,
    gates: nextGates,
    started: nextStarted,
    close() {
      for (const gate of nextGates) gate.resolve(true);
      prepared.release();
      renderer.dispose();
    },
  };
}

it('waits for exclusive GPU execution after the prepared frame cannot overlap', async () => {
  const g = await glAnnotatedCutFixture({ start: 0, end: 6 });
  try {
    const submit = (resultTime: number) =>
      g.renderer.renderPresentation(
        g.prepared,
        { ...frame(), resultTime, source: g.source, playback: true, hasDecodedInputs: true },
        g.signal,
        g.acquireOutput
      );
    const first = submit(1.8);
    await g.started[0]!.promise;
    g.renderPresentation.mockRejectedValueOnce(new ReviewGpuPreviewOverlapError());
    const second = submit(1.85);
    const settled = Promise.allSettled([first, second]);
    await flushCutExecution();
    expect(g.renderPresentation).toHaveBeenCalledTimes(2);
    g.gates[0]!.resolve(true);
    g.gates[2]!.resolve(true);
    const results = await settled;
    for (const result of results) if (result.status === 'fulfilled') result.value.release();
    expect(results.map((result) => result.status)).toEqual(['fulfilled', 'fulfilled']);
    expect(
      g.renderPresentation.mock.calls.map(([input]) => [input.geometry.resultTime, input.execution])
    ).toEqual([
      [1.8, 'parallel'],
      [1.85, 'parallel'],
      [1.85, 'capture-ahead'],
    ]);
  } finally {
    g.close();
  }
});

it('gives the compositor the ready-input route for a declared fixed annotation sample', async () => {
  vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW', '1');
  const g = await glAnnotatedCutFixture({ start: 0, end: 6 });
  try {
    const transition = g.makeTransition('gl', 1.8);
    const submit = (resultTime: number) =>
      g.renderer.renderPresentation(
        g.prepared,
        {
          ...frame(),
          resultTime,
          source: g.source,
          playback: true,
          deadlineSlots: 4,
          transition,
          annotationCutInputs: {
            cut: transition.blend.plan,
            samples: [{ time: transition.blend.plan.seam, firstUse: 1.5 }],
            mapRevision: 1,
          },
        },
        g.signal,
        g.acquireOutput
      );
    const first = submit(1.8);
    await g.started[0]!.promise;
    const second = submit(1.85);
    await flushCutExecution();
    const routes = g.renderPresentation.mock.calls.map(([input]) => [
      input.execution,
      input.annotationOverlap,
    ]);
    g.gates.forEach((gate) => gate.resolve(true));
    (await first).release();
    (await second).release();
    expect(routes).toEqual([
      ['parallel', 'borrow-ready-input'],
      ['parallel', 'borrow-ready-input'],
    ]);
  } finally {
    g.close();
  }
});

it('uses both GPU presentation slots for an annotated standalone GL transition without cut deadlines', async () => {
  const g = await glAnnotatedCutFixture({ start: 0, end: 6 }, 3);
  try {
    const transition = g.makeTransition('gl', 1.8);
    transition.blend.plan = { ...transition.blend.plan, sourceSplit: 2 };
    const submit = (resultTime: number) =>
      g.renderer.renderPresentation(
        g.prepared,
        { ...frame(), resultTime, source: g.source, playback: true, transition },
        g.signal,
        g.acquireOutput
      );
    const first = submit(1.8);
    await g.started[0]!.promise;
    const second = submit(1.85);
    await flushCutExecution();
    const drawsBeforeRelease = g.renderPresentation.mock.calls.length;
    g.gates[0]!.resolve(true);
    g.gates[1]!.resolve(true);
    (await first).release();
    (await second).release();
    expect(drawsBeforeRelease).toBe(2);
  } finally {
    g.close();
  }
});

it('admits both GPU executions for a queued video-only dissolve with an active annotation', async () => {
  vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW', '1');
  const g = await glAnnotatedCutFixture({ start: 0, end: 6 });
  const toVideoFrame = () => ({}) as VideoFrame;
  const authored = g.makeTransition('dissolve');
  const transition = {
    ...authored,
    blend: { ...authored.blend, plan: { ...authored.blend.plan, scope: 'video' as const } },
    frames: {
      left: { ...authored.frames.left, toVideoFrame },
      right: { ...authored.frames.right, toVideoFrame },
    },
  };
  const submit = (resultTime: number) =>
    g.renderer.renderPresentation(
      g.prepared,
      {
        ...frame(),
        resultTime,
        source: g.source,
        playback: true,
        deadlineSlots: 4,
        transition,
      },
      g.signal,
      g.acquireOutput
    );
  try {
    const first = submit(1.8);
    await g.started[0]!.promise;
    const second = submit(1.85);
    await flushCutExecution();
    const drawsBeforeRelease = g.renderPresentation.mock.calls.length;
    g.gates[0]!.resolve(true);
    g.gates[1]!.resolve(true);
    (await first).release();
    (await second).release();
    expect(drawsBeforeRelease).toBe(2);
  } finally {
    g.close();
  }
});

it('overlaps annotated scene dissolves after borrowing the completed fixed endpoint', async () => {
  const release = vi.fn();
  const bitmap = {} as ImageBitmap;
  const borrow = vi.fn(() => ({ bitmap, release }));
  const g = await glAnnotatedCutFixture({ start: 0, end: 6 }, 1, borrow);
  const transition = g.makeTransition('dissolve');
  const submit = (resultTime: number) =>
    g.renderer.renderPresentation(
      g.prepared,
      {
        ...frame(),
        resultTime,
        source: g.source,
        playback: true,
        deadlineSlots: 4,
        transition,
      },
      g.signal,
      g.acquireOutput
    );
  try {
    const first = submit(1.8);
    await g.started[0]!.promise;
    const second = submit(1.85);
    await flushCutExecution();
    const drawsBeforeRelease = g.renderPresentation.mock.calls.length;
    const releasedTooSoon = release.mock.calls.length;
    g.gates[0]!.resolve(true);
    g.gates[1]!.resolve(true);
    (await first).release();
    (await second).release();
    expect(drawsBeforeRelease).toBe(2);
    expect(releasedTooSoon).toBe(0);
    expect(borrow).toHaveBeenCalledTimes(2);
    expect(release).toHaveBeenCalledTimes(2);
  } finally {
    g.close();
  }
});

it('keeps endpoint preparation behind queued foreground work', async () => {
  const g = await glAnnotatedCutFixture({ start: 0, end: 6 });
  const transition = g.makeTransition('dissolve');
  const submit = (resultTime: number, cut?: typeof transition) =>
    g.renderer.renderPresentation(
      g.prepared,
      {
        ...frame(),
        resultTime,
        source: g.source,
        playback: true,
        deadlineSlots: 4,
        ...(cut ? { transition: cut } : {}),
      },
      g.signal,
      g.acquireOutput
    );
  const prepare = () => g.renderer.prepareFixedCutSide(g.revision, transition, 30, g.signal);
  try {
    const ordinary = submit(0.7);
    await g.started[0]!.promise;
    const pending = submit(1.8, transition);
    await flushCutExecution();
    expect(prepare()).toBeUndefined();
    expect(g.prepareFixedCutSide).not.toHaveBeenCalled();

    g.gates[0]!.resolve(true);
    (await ordinary).release();
    await g.started[1]!.promise;
    expect(prepare()).toBeUndefined();

    g.gates[1]!.resolve(true);
    (await pending).release();
    expect(await prepare()).toBe(true);
    expect(g.prepareFixedCutSide).toHaveBeenCalledOnce();
    expect(g.renderPresentation).toHaveBeenCalledTimes(2);
  } finally {
    g.close();
  }
});

it('gives an admitted exact dependency the next existing slot while the completed draw is publishable', async () => {
  const g = await glAnnotatedCutFixture({ start: 0, end: 6 });
  const transition = g.makeTransition('dissolve');
  const submit = (resultTime: number, cut?: typeof transition) =>
    g.renderer.renderPresentation(
      g.prepared,
      {
        ...frame(),
        resultTime,
        source: g.source,
        playback: true,
        deadlineSlots: 4,
        ...(cut ? { transition: cut } : {}),
      },
      g.signal,
      g.acquireOutput
    );
  const material = Promise.withResolvers<boolean>();
  g.prepareFixedCutSide.mockReturnValueOnce(material.promise);
  try {
    const ordinary = submit(0.7);
    void ordinary.catch(() => undefined);
    await g.started[0]!.promise;
    const next = submit(1.8, transition);
    void next.catch(() => undefined);
    await flushCutExecution();
    const prepare = g.renderer.prepareFixedCutSide(g.revision, transition, 30, g.signal, {
      resultTime: 1.8,
      admit: () => true,
    });
    expect(prepare).toBeDefined();
    g.gates[0]!.resolve(true);
    (await ordinary).release();
    await vi.waitFor(() => expect(g.prepareFixedCutSide).toHaveBeenCalledOnce());
    expect(g.renderPresentation).toHaveBeenCalledOnce();
    material.resolve(true);
    expect(await prepare).toBe(true);
    await g.started[1]!.promise;
    g.gates[1]!.resolve(true);
    (await next).release();
  } finally {
    material.resolve(false);
    g.close();
  }
});

it('admits a fixed side for the accepted scene after releasing the foreground handle', async () => {
  const revision = {};
  const g = await glAnnotatedCutFixture({ start: 0, end: 6 }, 1, undefined, revision);
  const transition = g.makeTransition('dissolve');
  try {
    g.prepared.release();
    expect(g.renderer.prepareFixedCutSide({}, transition, 30, g.signal)).toBeUndefined();
    expect(g.prepareFixedCutSide).not.toHaveBeenCalled();

    expect(await g.renderer.prepareFixedCutSide(revision, transition, 30, g.signal)).toBe(true);
    expect(g.prepareFixedCutSide).toHaveBeenCalledOnce();
  } finally {
    g.close();
  }
});

it('prepares a sampled fixed side from its physical cursor sample, not the output clock', async () => {
  const g = await glAnnotatedCutFixture({ start: 0, end: 6 });
  const transition = g.makeTransition('gl');
  const facts: ReviewCursorRecordedFacts = { cursorTrack: null, actionEvents: [], signals: [] };
  const recordedCursorAt = vi.fn(async (_time: number, _signal: AbortSignal) => facts);
  try {
    expect(
      await g.renderer.prepareFixedCutSide(g.revision, transition, 30, g.signal, {
        resultTime: 1.8,
        effectPixelLimit: 160 * 90,
        recordedCursorAt,
      })
    ).toBe(true);
    expect(recordedCursorAt).toHaveBeenCalledExactlyOnceWith(3, expect.any(AbortSignal));
    expect(g.prepareFixedCutSide).toHaveBeenCalledWith(
      expect.objectContaining({
        scene: expect.objectContaining({ recordedCursor: facts }),
        reusableFixedScene: expect.any(Object),
        fixedPreparation: { resultTime: 1.8, effectPixelLimit: 160 * 90 },
      })
    );
    g.prepareFixedCutSide.mockClear();
    expect(
      await g.renderer.prepareFixedCutSide(g.revision, transition, 30, g.signal, {
        resultTime: 1.8,
        recordedCursorAt: async () => null,
      })
    ).toBe(false);
    expect(g.prepareFixedCutSide).not.toHaveBeenCalled();
  } finally {
    g.close();
  }
});

it('revalidates the pixel reservation after its asynchronous input resolves', async () => {
  const g = await glAnnotatedCutFixture({ start: 0, end: 6 });
  const transition = g.makeTransition('gl');
  const cursor = Promise.withResolvers<ReviewCursorRecordedFacts>();
  const read = vi.fn(() => cursor.promise);
  let permitted = true;
  try {
    const pending = g.renderer.prepareFixedCutSide(g.revision, transition, 30, g.signal, {
      resultTime: 1.8,
      admit: () => permitted,
      recordedCursorAt: read,
    });
    await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
    permitted = false;
    cursor.resolve({ cursorTrack: null, actionEvents: [], signals: [] });
    expect(await pending).toBe(false);
    expect(g.prepareFixedCutSide).not.toHaveBeenCalled();
    expect(await g.renderer.prepareFixedCutSide(g.revision, transition, 30, g.signal)).toBe(true);
  } finally {
    cursor.resolve({ cursorTrack: null, actionEvents: [], signals: [] });
    g.close();
  }
});

it('keeps foreground execution available with two eligible fixed sides', async () => {
  const g = await glAnnotatedCutFixture({ start: 0, end: 6 });
  const heldEntry = Promise.withResolvers<boolean>();
  const heldExit = Promise.withResolvers<boolean>();
  g.prepareFixedCutSide
    .mockReturnValueOnce(heldEntry.promise)
    .mockReturnValueOnce(heldExit.promise);
  const prepare = (time: number) =>
    g.renderer.prepareFixedCutSide(g.revision, g.makeTransition('dissolve', time), 30, g.signal);
  const first = prepare(1.8);
  const second = prepare(2);
  const foreground = g.renderer.renderPresentation(
    g.prepared,
    { ...frame(), resultTime: 0.7, source: g.source, playback: true, deadlineSlots: 4 },
    g.signal,
    g.acquireOutput
  );
  try {
    await flushCutExecution();
    expect(g.renderPresentation).toHaveBeenCalledOnce();
    expect(second).toBeUndefined();
    expect(g.prepareFixedCutSide).toHaveBeenCalledOnce();

    g.gates[0]!.resolve(true);
    const displayed = await foreground;
    expect(displayed.renderer.backend).toBe('gpu');

    heldEntry.resolve(true);
    expect(await first).toBe(true);
    const next = prepare(2);
    expect(g.prepareFixedCutSide).toHaveBeenCalledTimes(2);
    heldExit.resolve(true);
    expect(await next).toBe(true);
  } finally {
    g.gates[0]!.resolve(true);
    heldEntry.resolve(false);
    heldExit.resolve(false);
    (await foreground.catch(() => undefined))?.release();
    g.close();
  }
});

it('reports prepared cut material for the current scene and returns the probe lease', async () => {
  const revision = {};
  const release = vi.fn();
  const borrow = vi.fn<() => { bitmap: ImageBitmap; release(): void } | undefined>();
  const g = await glAnnotatedCutFixture({ start: 0, end: 6 }, 1, borrow, revision);
  const transition = g.makeTransition('dissolve');
  try {
    expect(g.renderer.hasPreparedCutSide({}, transition, 1.8, 30)).toBe(false);
    expect(borrow).not.toHaveBeenCalled();
    expect(g.renderer.hasPreparedCutSide(revision, transition, 1.8, 30)).toBe(false);
    borrow.mockReturnValueOnce({ bitmap: {} as ImageBitmap, release });
    expect(g.renderer.hasPreparedCutSide(revision, transition, 1.8, 30)).toBe(true);
    expect(borrow).toHaveBeenLastCalledWith(
      expect.objectContaining({ transition, fps: 30, resultTime: 1.8 })
    );
    expect(release).toHaveBeenCalledOnce();
  } finally {
    g.close();
  }
});

it('advertises queued decoded inputs while drawing their transitions in sequence', async () => {
  const g = await glAnnotatedCutFixture({ start: 0, end: 6 });
  const submit = (resultTime: number, hasDecodedInputs?: true) =>
    g.renderer.renderPresentation(
      g.prepared,
      {
        ...frame(),
        resultTime,
        source: g.source,
        playback: true,
        deadlineSlots: 4,
        ...(hasDecodedInputs ? { hasDecodedInputs } : {}),
        transition: g.makeTransition('dissolve', resultTime),
      },
      g.signal,
      g.acquireOutput
    );
  try {
    const first = submit(1.8, true);
    await g.started[0]!.promise;
    const next = submit(1.85);
    await flushCutExecution();
    expect(g.renderPresentation).toHaveBeenCalledTimes(1);
    expect(g.renderPresentation.mock.calls[0]![0].execution).toBe('capture-ahead');
    g.gates[0]!.resolve(true);
    (await first).release();
    await g.started[1]!.promise;
    expect(g.renderPresentation.mock.calls[1]![0].execution).toBeUndefined();
    g.gates[1]!.resolve(true);
    (await next).release();
  } finally {
    g.close();
  }
});

it('overlaps queued single-batch GL cuts and normal siblings at exact endpoint times', async () => {
  const g = await glAnnotatedCutFixture({ start: 0, end: 2 });
  try {
    const transition = g.makeTransition('gl', 1.8);
    const first = g.renderer.renderPresentation(
      g.prepared,
      {
        ...frame(),
        resultTime: 1.8,
        source: g.source,
        playback: true,
        deadlineSlots: 4,
        transition,
      },
      g.signal,
      g.acquireOutput
    );
    await g.started[0]!.promise;
    const second = g.renderer.renderPresentation(
      g.prepared,
      {
        ...frame(),
        resultTime: 1.85,
        source: g.source,
        playback: true,
        deadlineSlots: 4,
        transition,
      },
      g.signal,
      g.acquireOutput
    );
    await flushCutExecution();
    const drawsBeforeRelease = g.renderPresentation.mock.calls.length;
    g.gates[0]!.resolve(true);
    g.gates[1]!.resolve(true);
    (await first).release();
    (await second).release();
    expect(drawsBeforeRelease).toBe(2);
  } finally {
    g.close();
  }

  const offsetCase = await glAnnotatedCutFixture({ start: 0, end: 12 });
  try {
    const transition = offsetCase.makeTransition('gl', 12.1, 10);
    const first = offsetCase.renderer.renderPresentation(
      offsetCase.prepared,
      {
        ...frame(),
        resultTime: 12.1,
        source: offsetCase.source,
        playback: true,
        deadlineSlots: 4,
        transition,
      },
      offsetCase.signal,
      offsetCase.acquireOutput
    );
    await offsetCase.started[0]!.promise;
    const sibling = offsetCase.renderer.renderPresentation(
      offsetCase.prepared,
      {
        ...frame(),
        resultTime: 12.15,
        source: offsetCase.source,
        playback: true,
        deadlineSlots: 4,
      },
      offsetCase.signal,
      offsetCase.acquireOutput
    );
    await flushCutExecution();
    const drawsBeforeRelease = offsetCase.renderPresentation.mock.calls.length;
    offsetCase.gates[0]!.resolve(true);
    offsetCase.gates[1]!.resolve(true);
    (await first).release();
    (await sibling).release();
    expect(drawsBeforeRelease).toBe(2);
  } finally {
    offsetCase.close();
  }
});

it('keeps two-batch GL, dissolve, non-queued, boundary, and non-playback annotated cuts serialized', async () => {
  const twoBatch = await glAnnotatedCutFixture({ start: 0, end: 6 });
  try {
    const transition = twoBatch.makeTransition('gl', 1.8);
    const first = twoBatch.renderer.renderPresentation(
      twoBatch.prepared,
      {
        ...frame(),
        resultTime: 1.8,
        source: twoBatch.source,
        playback: true,
        deadlineSlots: 4,
        transition,
      },
      twoBatch.signal,
      twoBatch.acquireOutput
    );
    await twoBatch.started[0]!.promise;
    const second = twoBatch.renderer.renderPresentation(
      twoBatch.prepared,
      {
        ...frame(),
        resultTime: 1.85,
        source: twoBatch.source,
        playback: true,
        deadlineSlots: 4,
        transition,
      },
      twoBatch.signal,
      twoBatch.acquireOutput
    );
    await flushCutExecution();
    expect(twoBatch.renderPresentation).toHaveBeenCalledTimes(1);
    twoBatch.gates[0]!.resolve(true);
    await twoBatch.started[1]!.promise;
    twoBatch.gates[1]!.resolve(true);
    (await first).release();
    (await second).release();
  } finally {
    twoBatch.close();
  }

  const single = await glAnnotatedCutFixture({ start: 0, end: 2 });
  try {
    const excludedFrames = [
      {
        ...frame(),
        resultTime: 1.8,
        source: single.source,
        playback: true,
        deadlineSlots: 4 as const,
        transition: single.makeTransition('dissolve', 1.8),
      },
      {
        ...frame(),
        resultTime: 1.8,
        source: single.source,
        playback: true,
        transition: single.makeTransition('gl', 1.8),
      },
      {
        ...frame(),
        resultTime: 1.8,
        source: single.source,
        playback: false,
        deadlineSlots: 4 as const,
        transition: single.makeTransition('gl', 1.8),
      },
      {
        ...frame(),
        resultTime: 1.8,
        source: single.source,
        playback: true,
        deadlineSlots: 4 as const,
        transition: single.makeTransition('gl', 1.8),
        boundary: {
          key: {},
          firstUse: 2.5,
          resultTime: 2.5,
          signal: single.signal,
          retainInputs: () => vi.fn(),
        },
      },
    ];
    for (const excluded of excludedFrames) {
      let calls = 0;
      const g1 = Promise.withResolvers<boolean>();
      const g2 = Promise.withResolvers<boolean>();
      const s1 = Promise.withResolvers<void>();
      const s2 = Promise.withResolvers<void>();
      single.renderPresentation.mockImplementation(async () => {
        calls++;
        if (calls === 1) {
          s1.resolve();
          await g1.promise;
        } else {
          s2.resolve();
          await g2.promise;
        }
        return {
          canvas: {} as HTMLCanvasElement,
          outputKind: 'gpu-surface' as const,
          retainedProviderBytes: () => 0,
          isRetiredProvider: () => false,
          release: vi.fn(),
        };
      });
      const a = single.renderer.renderPresentation(
        single.prepared,
        excluded,
        single.signal,
        single.acquireOutput
      );
      await s1.promise;
      const b = single.renderer.renderPresentation(
        single.prepared,
        excluded,
        single.signal,
        single.acquireOutput
      );
      await flushCutExecution();
      expect(calls).toBe(1);
      g1.resolve(true);
      await s2.promise;
      g2.resolve(true);
      (await a).release();
      (await b).release();
    }
  } finally {
    single.close();
  }
});

it('falls back to exclusive Canvas2D for both overlapping GL frames without deadlock', async () => {
  const glCanvas = {
    width: 0,
    height: 0,
    getContext: vi.fn(() => ({ getExtension: vi.fn(() => ({ loseContext: vi.fn() })) })),
  };
  vi.stubGlobal('document', { fonts: document.fonts, createElement: vi.fn(() => glCanvas) });
  io.gl.mockReturnValue({
    render: vi.fn(async () => undefined),
    dispose: vi.fn(async () => undefined),
  });
  const g = await glAnnotatedCutFixture({ start: 0, end: 2 });
  try {
    const transition = g.makeTransition('gl', 1.8);
    const first = g.renderer.renderPresentation(
      g.prepared,
      {
        ...frame(),
        resultTime: 1.8,
        source: g.source,
        playback: true,
        deadlineSlots: 4,
        transition,
      },
      g.signal,
      g.acquireOutput
    );
    await g.started[0]!.promise;
    const second = g.renderer.renderPresentation(
      g.prepared,
      {
        ...frame(),
        resultTime: 1.85,
        source: g.source,
        playback: true,
        deadlineSlots: 4,
        transition,
      },
      g.signal,
      g.acquireOutput
    );
    await flushCutExecution();
    const drawsBeforeRelease = g.renderPresentation.mock.calls.length;
    g.gates[0]!.resolve(false);
    g.gates[1]!.resolve(false);
    const [out1, out2] = await Promise.all([first, second]);
    expect(out1.outputKind).toBe('canvas2d');
    expect(out2.outputKind).toBe('canvas2d');
    out1.release();
    out2.release();
    expect(drawsBeforeRelease).toBe(2);
  } finally {
    g.close();
  }
});

it('opts into early effects pipeline warm-up only for mounted GPU staging without export enhancement', async () => {
  const { resources } = setup();
  const makeGpu = () => ({
    fallbackReason: undefined,
    allocatedBytes: 0,
    render: vi.fn(),
    renderPresentation: vi.fn(),
    prepareBoundaryPipelines: vi.fn(),
    prepareGlTransition: vi.fn(() => true),
    releaseScene: vi.fn(),
    dispose: vi.fn(),
  });
  io.gpu.mockImplementation(makeGpu);
  vi.stubGlobal('navigator', { gpu: {} });
  const signal = new AbortController().signal;

  const mounted = createReviewPreviewRenderer({
    resources,
    renderer: 'gpu',
    allowBoundaryStaging: true,
  });
  const generic = createReviewPreviewRenderer({
    resources,
    renderer: 'gpu',
  });
  const exporting = createReviewPreviewRenderer({
    resources,
    renderer: 'gpu',
    allowBoundaryStaging: true,
    exportEnhancer: { withEnhancedRegion: vi.fn(), dispose: vi.fn() },
  });
  try {
    const p1 = await mounted.prepare(scene(), dimensions, signal);
    const p2 = await generic.prepare(scene(), dimensions, signal);
    const p3 = await exporting.prepare(scene(), dimensions, signal);
    expect(io.gpu).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        maximumPresentationSurfaces: 8,
        maximumInFlight: 1,
        allowEarlyEffectsWarm: true,
      })
    );
    expect(io.gpu.mock.calls[1]![0]).not.toHaveProperty('allowEarlyEffectsWarm', true);
    expect(io.gpu.mock.calls[2]![0]).not.toHaveProperty('allowEarlyEffectsWarm', true);
    expect(io.gpu.mock.calls[2]![0]).toHaveProperty('maximumPresentationSurfaces', 5);
    p1.release();
    p2.release();
    p3.release();
  } finally {
    mounted.dispose();
    generic.dispose();
    exporting.dispose();
  }
});

it.each([
  ['transition', 1.8],
  ['transition', 1.6],
  ['cut', 1.8],
  ['cut', 1.6],
] as const)(
  'composes only admitted %s dissolve pixels on the video plane at PTS %s',
  async (kind, timestamp) => {
    const { resources, leases } = setup();
    const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
    const signal = new AbortController().signal;
    const decorated = scene();
    decorated.background = {
      enabled: true,
      type: 'solid',
      color: '#ffffff',
      layout: { padding: 60, cornerRadius: 10 },
    };
    decorated.windowHeader = { ...DEFAULT_WINDOW_HEADER };
    const prepared = await renderer.prepare(decorated, dimensions, signal);
    const actual =
      await vi.importActual<typeof import('./cut-transition-frames')>('./cut-transition-frames');
    io.transition.mockImplementationOnce(actual.paintReviewCutTransition);
    const source = { ...frame().source, timestamp, draw: vi.fn() };
    const left = { timestamp: 1.9, draw: vi.fn(), close: vi.fn() };
    const incoming = kind === 'cut' ? 4 : 2;
    const right = { timestamp: incoming + 0.1, draw: vi.fn(), close: vi.fn() };
    const blend = reviewCutTransitionAt(1.8, [
      {
        id: kind,
        scope: 'video',
        type: 'dissolve',
        seam: 2,
        ...(kind === 'transition' ? { sourceSplit: 2 } : {}),
        before: 0.5,
        after: 0.5,
        left: { start: 1.7, end: 2 },
        right: { start: incoming, end: 5 },
      },
    ])!;
    const output = await renderer.render(
      prepared,
      {
        ...frame(),
        source,
        sourceTime: 1.8,
        resultTime: 1.8,
        transition: { blend, frames: { left, right } },
      },
      signal
    );
    expect(io.frame).toHaveBeenCalledOnce();
    expect(io.frame.mock.calls[0]![1]).toMatchObject({
      sourceTime: 1.8,
      currentTime: 1.8,
      background: { enabled: true, color: '#ffffff' },
      headerImage: { width: 640, height: 30 },
    });
    const expectedSource = timestamp < 1.7 ? left.draw : source.draw;
    if (timestamp < 1.7) expect(source.draw).not.toHaveBeenCalled();
    const scratch = leases.find((lease) => lease.context === expectedSource.mock.calls[0]?.[0]);
    expect(scratch).toBeDefined();
    expect(right.draw).toHaveBeenCalledWith(
      scratch?.context,
      0,
      0,
      source.backing.width,
      source.backing.height
    );
    expect(io.blackout.mock.calls[0]![0]).toBe(scratch?.context);
    expect(io.frame.mock.calls[0]![0]).not.toBe(scratch?.context);
    output.release();
    renderer.dispose();
  }
);

it('keeps an excluded pre-cut decoded sample out of a standalone GL transition', async () => {
  const { resources } = setup();
  const glCanvas = {
    width: 0,
    height: 0,
    getContext: vi.fn(() => ({ getExtension: () => ({ loseContext: vi.fn() }) })),
  };
  vi.stubGlobal('document', { fonts: document.fonts, createElement: vi.fn(() => glCanvas) });
  const backend = { render: vi.fn(async () => undefined), dispose: vi.fn(async () => undefined) };
  io.gl.mockReturnValue(backend);
  const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
  const signal = new AbortController().signal;
  const prepared = await renderer.prepare(scene(), dimensions, signal);
  const source = { ...frame().source, timestamp: 1.6, draw: vi.fn() };
  const left = { timestamp: 1.9, draw: vi.fn(), close: vi.fn() };
  const right = { timestamp: 2.0, draw: vi.fn(), close: vi.fn() };
  const blend = reviewCutTransitionAt(1.8, [
    {
      id: 'standalone',
      scope: 'video',
      type: 'gl',
      selection: createGlTransitionSelection('BowTie')!,
      easing: 'LINEAR',
      seam: 2,
      sourceSplit: 2,
      before: 0.3,
      after: 0.5,
      left: { start: 1.7, end: 2 },
      right: { start: 2, end: 4 },
    },
  ])!;
  const output = await renderer.render(
    prepared,
    {
      ...frame(),
      source,
      sourceTime: 1.8,
      resultTime: 1.8,
      transition: { blend, frames: { left, right } },
    },
    signal
  );
  expect(source.draw).not.toHaveBeenCalled();
  expect(left.draw).toHaveBeenCalledOnce();
  expect(right.draw).toHaveBeenCalledOnce();
  expect(backend.render).toHaveBeenCalledOnce();
  expect(io.frame).toHaveBeenCalledOnce();
  output.release();
  renderer.dispose();
});

it('renders a standalone fade over the whole output canvas by default', async () => {
  const { resources } = setup();
  const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
  const signal = new AbortController().signal;
  const prepared = await renderer.prepare(scene(), dimensions, signal);
  const source = { ...frame().source, timestamp: 2, draw: vi.fn() };
  const held = { timestamp: 2, draw: vi.fn(), close: vi.fn() };
  const blend = reviewCutTransitionAt(2, [
    {
      id: 'transition',
      type: 'fade-black',
      seam: 2,
      sourceSplit: 2,
      before: 0.5,
      after: 0.5,
      left: { start: 0, end: 2 },
      right: { start: 2, end: 4 },
    },
  ])!;
  const output = await renderer.render(
    prepared,
    {
      ...frame(),
      source,
      sourceTime: 2,
      resultTime: 2,
      transition: { blend, frames: { left: held, right: held } },
    },
    signal
  );
  expect(io.blackout).toHaveBeenCalledOnce();
  expect(io.blackout.mock.calls[0]![0]).toBe(io.frame.mock.calls[0]![0]);
  output.release();
  renderer.dispose();
});

it('previews a standalone transition with verified endpoints when the HTML capture has no PTS', async () => {
  const { resources } = setup();
  const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
  const signal = new AbortController().signal;
  const prepared = await renderer.prepare(scene(), dimensions, signal);
  const blend = reviewCutTransitionAt(1.8, [
    {
      id: 'join',
      type: 'dissolve',
      seam: 2,
      before: 1,
      after: 1,
      sourceSplit: 2,
      left: { start: 0, end: 2 },
      right: { start: 2, end: 6 },
    },
  ])!;
  const source = { backing: dimensions.backing, draw: vi.fn() };
  const left = { timestamp: 1.95, draw: vi.fn(), close: vi.fn() };
  const right = { timestamp: 2, draw: vi.fn(), close: vi.fn() };
  const input = {
    ...frame(),
    resultTime: 1.8,
    source,
    transition: { blend, frames: { left, right } },
  };
  try {
    const presented = await renderer.renderPresentation(prepared, input, signal, vi.fn());
    expect(presented.outputKind).toBe('canvas2d');
    expect(presented.representedMediaTime).toBe(left.timestamp);
    presented.release();
    expect(io.frame).toHaveBeenCalledTimes(2);
    for (const [context, scene] of io.frame.mock.calls) scene.sample.draw(context, 0, 0, 10, 10);
    expect(left.draw).toHaveBeenCalledOnce();
    expect(right.draw).toHaveBeenCalledOnce();
    expect(source.draw).not.toHaveBeenCalled();
    await expect(renderer.render(prepared, input, signal)).rejects.toThrow(
      'Transition source timestamp is unavailable.'
    );
  } finally {
    prepared.release();
    renderer.dispose();
  }
});

function makePngBlob(width: number, height: number): Blob {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13, false);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  bytes[24] = 8;
  bytes[25] = 6;
  return new Blob([bytes], { type: 'image/png' });
}

it('loads style bitmaps on demand and keeps annotation preparation across style edits', async () => {
  const { resources, reservations } = setup();
  const baseBlob = new Blob(['base']);
  const styleBlob = makePngBlob(160, 90);
  const baseBitmap = { width: 320, height: 180, close: vi.fn() } as unknown as ImageBitmap;
  const styleBitmap = { width: 160, height: 90, close: vi.fn() } as unknown as ImageBitmap;
  const headerBitmap = { width: 640, height: 30, close: vi.fn() } as unknown as ImageBitmap;
  io.header.mockResolvedValueOnce(headerBitmap);
  const readAsset = vi.fn(async (assetId: string) =>
    assetId === 'asset:base' ? baseBlob : assetId === 'asset:style' ? styleBlob : null
  );
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async (blob: Blob) => (blob === baseBlob ? baseBitmap : styleBitmap))
  );
  const f = await annotationsFixture();
  const createExecutor = vi.fn(() => f.executor);
  const segments = buildReviewTimeMap(10, []);
  const makeStyle = (filterKind: 'blur' | 'sepia', padding = 72) =>
    createQuickEditSourceStyle({
      id: 'style-1',
      placement: { start: 2, end: 4, visualAnchor: anchorReviewVisualSource({ start: 2, end: 4 }) },
      appearance: {
        background: {
          enabled: true,
          type: 'image',
          assetId: 'asset:style',
          imageFit: 'contain',
          layout: { padding, cornerRadius: 18 },
        },
        sourceFilters: {
          version: 1,
          filters: [createSourceImageFilter(filterKind, `f-${filterKind}`)],
        },
      },
    })!;
  const baseInput = {
    ...f.input,
    background: {
      enabled: true as const,
      type: 'image' as const,
      assetId: 'asset:base',
      imageFit: 'cover' as const,
      layout: { padding: 12, cornerRadius: 8 },
    },
    windowHeader: { ...DEFAULT_WINDOW_HEADER, style: 'macos' as const, title: 'Base' },
    sourceStyles: projectQuickEditSourceStyles([makeStyle('blur')], segments),
  };
  const renderer = createReviewPreviewRenderer({
    resources,
    renderer: 'legacy',
    readAsset,
    annotationExecutor: createExecutor,
  });
  const signal = new AbortController().signal;
  try {
    const prepared = await renderer.prepare(baseInput, dimensions, signal);
    // Preparation loads only base assets; local Style assets remain demand-driven.
    expect(readAsset.mock.calls.map(([id]) => id)).toEqual(['asset:base']);
    expect(prepared.allocationAssets.backgroundBitmap).toEqual({ width: 320, height: 180 });
    expect(prepared.allocationAssets.extraBackgroundBitmaps).toBeUndefined();
    expect(resources.bytes).toHaveBeenCalledWith('preview-background-bitmap', 320 * 180 * 4);
    expect(resources.bytes).not.toHaveBeenCalledWith('preview-background-bitmap', 160 * 90 * 4);

    // Base frame (1.99) does not demand the styled asset.
    (
      await renderer.render(
        prepared,
        {
          ...frame(),
          sourceTime: 1.5,
          resultTime: 1.99,
          source: { timestamp: 1.5, backing: dimensions.backing, draw: vi.fn() },
        },
        signal
      )
    ).release();
    expect(readAsset.mock.calls.map(([id]) => id)).toEqual(['asset:base']);

    // The styled frame caches its bitmap while the base frame uses baseBitmap.
    for (const resultTime of [2, 4]) {
      const out = await renderer.render(
        prepared,
        {
          ...frame(),
          sourceTime: 1.5,
          resultTime,
          source: { timestamp: 1.5, backing: dimensions.backing, draw: vi.fn() },
        },
        signal
      );
      out.release();
    }
    expect(readAsset.mock.calls.map(([id]) => id)).toEqual(['asset:base', 'asset:style']);
    expect(resources.bytes).toHaveBeenCalledWith('preview-background-bitmap', 160 * 90 * 4);
    const calls = io.frame.mock.calls.slice(-3).map(([, req]) => req);
    expect(calls[0]!.image).toBe(baseBitmap);
    expect(calls[0]!.headerImage).toBe(headerBitmap);
    expect(calls[0]!.sourceFilters).toBeUndefined();

    expect(calls[1]!.image).toBe(styleBitmap);
    expect(calls[1]!.headerImage).toBeNull();
    expect(calls[1]!.sourceFilters?.filters[0]?.kind).toBe('blur');
    // Styled interval has heavier padding inside the same fixed backing dimensions.
    expect(calls[1]!.layout.videoRect.width).toBeLessThan(calls[0]!.layout.videoRect.width);

    expect(calls[2]!.image).toBe(baseBitmap);
    expect(calls[2]!.headerImage).toBe(headerBitmap);
    expect(calls[2]!.sourceFilters).toBeUndefined();

    // Filter and layout edits keep the cached bitmaps and annotation preparation.
    const filterOnly = await renderer.prepare(
      {
        ...baseInput,
        sourceStyles: projectQuickEditSourceStyles([makeStyle('sepia', 96)], segments),
      },
      dimensions,
      signal
    );
    expect(readAsset).toHaveBeenCalledTimes(2);
    expect(io.header).toHaveBeenCalledTimes(1);
    expect(createExecutor).toHaveBeenCalledTimes(1);
    const updatedOut = await renderer.render(
      filterOnly,
      {
        ...frame(),
        sourceTime: 1.5,
        resultTime: 2.5,
        source: { timestamp: 1.5, backing: dimensions.backing, draw: vi.fn() },
      },
      signal
    );
    expect(io.frame.mock.calls.at(-1)![1].sourceFilters?.filters[0]?.kind).toBe('sepia');
    expect(io.frame.mock.calls.at(-1)![1].image).toBe(styleBitmap);
    expect(createExecutor).toHaveBeenCalledTimes(1);
    updatedOut.release();
    prepared.release();
    filterOnly.release();
  } finally {
    renderer.dispose();
    vi.unstubAllGlobals();
  }
  expect(baseBitmap.close).toHaveBeenCalledOnce();
  expect(styleBitmap.close).toHaveBeenCalledOnce();
  expect(headerBitmap.close).toHaveBeenCalledOnce();
  expect(reservations.every((release) => release.mock.calls.length === 1)).toBe(true);
});

it('rejects missing style background assets on demand without disturbing prepared base bitmaps', async () => {
  const { resources, reservations } = setup();
  const baseBlob = new Blob(['base']);
  const baseBitmap = { width: 320, height: 180, close: vi.fn() } as unknown as ImageBitmap;
  const readAsset = vi.fn(async (assetId: string) => (assetId === 'asset:base' ? baseBlob : null));
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => baseBitmap)
  );
  const segments = buildReviewTimeMap(10, []);
  const style = createQuickEditSourceStyle({
    id: 'style-missing',
    placement: { start: 1, end: 3, visualAnchor: anchorReviewVisualSource({ start: 1, end: 3 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'image',
        assetId: 'asset:missing',
        imageFit: 'cover',
        layout: { padding: 12, cornerRadius: 8 },
      },
    },
  })!;
  const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy', readAsset });
  const signal = new AbortController().signal;
  try {
    const prepared = await renderer.prepare(
      {
        ...scene(),
        background: {
          enabled: true,
          type: 'image',
          assetId: 'asset:base',
          imageFit: 'cover',
          layout: { padding: 12, cornerRadius: 8 },
        },
        sourceStyles: projectQuickEditSourceStyles([style], segments),
      },
      dimensions,
      signal
    );
    // Base frame succeeds without touching the missing style asset.
    const baseOut = await renderer.render(prepared, { ...frame(), resultTime: 0.5 }, signal);
    baseOut.release();
    expect(readAsset).toHaveBeenCalledTimes(1);
    // Rendering inside the styled interval fails on demand with asset-missing.
    await expect(renderer.render(prepared, { ...frame(), resultTime: 2 }, signal)).rejects.toThrow(
      QuickEditExportUnavailable
    );
    expect(baseBitmap.close).not.toHaveBeenCalled();
    prepared.release();
  } finally {
    renderer.dispose();
    vi.unstubAllGlobals();
  }
  expect(baseBitmap.close).toHaveBeenCalledOnce();
  expect(reservations.every((release) => release.mock.calls.length === 1)).toBe(true);
});

it('resolves distinct styled endpoints across a scene transition using fragment resultOffset', async () => {
  const { resources } = setup();
  const segments = buildReviewTimeMap(10, []);
  const style = createQuickEditSourceStyle({
    id: 'style-right',
    placement: { start: 6, end: 9, visualAnchor: anchorReviewVisualSource({ start: 6, end: 9 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'solid',
        color: '#224466ff',
        layout: { padding: 48, cornerRadius: 16 },
      },
      sourceFilters: {
        version: 1,
        filters: [createSourceImageFilter('sepia', 'right-sepia')],
      },
    },
  })!;
  const styled = {
    ...scene(),
    background: {
      enabled: true as const,
      type: 'solid' as const,
      color: '#111111ff',
      layout: { padding: 8, cornerRadius: 4 },
    },
    sourceStyles: projectQuickEditSourceStyles([style], segments),
  };
  const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
  const signal = new AbortController().signal;
  const prepared = await renderer.prepare(styled, dimensions, signal);
  // Local transition seam is at 2.0; fragment resultOffset=4.0 shifts sides to global 5.8 (base) and 6.0 (style).
  const blend = reviewCutTransitionAt(1.8, [
    {
      id: 'cut-join',
      type: 'dissolve',
      seam: 2,
      before: 1,
      after: 1,
      left: { start: 0, end: 2 },
      right: { start: 4, end: 8 },
    },
  ])!;
  const left = { timestamp: 1.9, draw: vi.fn(), close: vi.fn() };
  const right = { timestamp: 4, draw: vi.fn(), close: vi.fn() };
  try {
    const out = await renderer.render(
      prepared,
      {
        ...frame(),
        sourceTime: 1.8,
        resultTime: 5.8,
        source: { timestamp: 1.8, backing: dimensions.backing, draw: vi.fn() },
        transition: { blend, frames: { left, right }, resultOffset: 4 },
      },
      signal
    );
    out.release();
    expect(io.frame).toHaveBeenCalledTimes(2);
    const [leftCall, rightCall] = io.frame.mock.calls.map(([, req]) => req);
    expect(leftCall!.background).toMatchObject({ enabled: true, color: '#111111ff' });
    expect(leftCall!.sourceFilters).toBeUndefined();
    expect(rightCall!.background).toMatchObject({ enabled: true, color: '#224466ff' });
    expect(rightCall!.sourceFilters?.filters[0]?.kind).toBe('sepia');
  } finally {
    prepared.release();
    renderer.dispose();
  }
});

it('filters styled video-only transition sides before blending without double-filtering the scene', async () => {
  const { resources, leases } = setup();
  const segments = buildReviewTimeMap(10, []);
  const style = createQuickEditSourceStyle({
    id: 'style-left',
    placement: { start: 0, end: 2, visualAnchor: anchorReviewVisualSource({ start: 0, end: 2 }) },
    appearance: {
      background: { enabled: false },
      sourceFilters: {
        version: 1,
        filters: [createSourceImageFilter('monochrome', 'mono')],
      },
    },
  })!;
  const styled = {
    ...scene(),
    sourceStyles: projectQuickEditSourceStyles([style], segments),
  };
  const events: string[] = [];
  let filteredCanvas: HTMLCanvasElement | undefined;
  const filterSpy = vi
    .spyOn(sourceImageFilter, 'withSourceImageFilterCanvas')
    .mockImplementation((args, use) => {
      events.push('filter:start');
      const target = { drawImage: vi.fn() } as unknown as CanvasRenderingContext2D;
      args.paint(target, args.raster);
      filteredCanvas = {
        width: args.raster.width,
        height: args.raster.height,
      } as HTMLCanvasElement;
      const result = use(filteredCanvas);
      events.push('filter:end');
      return result;
    });
  const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
  const signal = new AbortController().signal;
  const prepared = await renderer.prepare(styled, dimensions, signal);
  const blend = reviewCutTransitionAt(1.8, [
    {
      id: 'video-join',
      type: 'dissolve',
      scope: 'video',
      seam: 2,
      before: 1,
      after: 1,
      left: { start: 0, end: 2 },
      right: { start: 4, end: 8 },
    },
  ])!;
  const movingDraw = vi.fn(() => {
    events.push('side0:paint');
  });
  let side1Alpha: number | undefined;
  const left = { timestamp: 1.9, draw: vi.fn(), close: vi.fn() };
  const right = {
    timestamp: 4,
    draw: vi.fn((ctx: CanvasRenderingContext2D) => {
      side1Alpha = ctx.globalAlpha;
      events.push('side1:blend');
    }),
    close: vi.fn(),
  };
  try {
    const out = await renderer.render(
      prepared,
      {
        ...frame(),
        sourceTime: 1.8,
        resultTime: 1.8,
        source: { timestamp: 1.8, backing: dimensions.backing, draw: movingDraw },
        transition: { blend, frames: { left, right } },
      },
      signal
    );
    out.release();
    // Side 0 (1.8, inside style) is filtered pre-blend using the admitted lease's ownerDocument;
    // side 1 (2.0, outside style) is unfiltered.
    expect(filterSpy).toHaveBeenCalledTimes(1);
    expect(filterSpy.mock.calls[0]![0]).toMatchObject({
      stack: style.sourceFilters,
      projectTime: 1.8,
      logical: styled.source,
      ownerDocument: document,
    });
    expect(events).toEqual(['filter:start', 'side0:paint', 'filter:end', 'side1:blend']);
    const transitionLease = leases[1]!;
    expect(transitionLease.context.drawImage).toHaveBeenCalledTimes(1);
    expect(transitionLease.context.drawImage).toHaveBeenCalledWith(
      filteredCanvas,
      0,
      0,
      dimensions.backing.width,
      dimensions.backing.height
    );
    expect(movingDraw).toHaveBeenCalledOnce();
    expect(right.draw).toHaveBeenCalledOnce();
    expect(right.draw).toHaveBeenCalledWith(
      transitionLease.context,
      0,
      0,
      dimensions.backing.width,
      dimensions.backing.height
    );
    expect(side1Alpha).toBe(blend.incoming);
    // Final scene composition runs once after the single transition blend with sourceFilters suppressed.
    expect(io.frame).toHaveBeenCalledTimes(1);
    expect(io.frame.mock.invocationCallOrder[0]!).toBeGreaterThan(
      right.draw.mock.invocationCallOrder[0]!
    );
    expect(io.frame.mock.calls[0]![1].sourceFilters).toBeUndefined();
  } finally {
    filterSpy.mockRestore();
    prepared.release();
    renderer.dispose();
  }
});

it('keeps output dimensions fixed to base while local geometry and text follow style', async () => {
  const { resources } = setup();
  const segments = buildReviewTimeMap(10, []);
  const style = createQuickEditSourceStyle({
    id: 'style-pad',
    placement: { start: 2, end: 5, visualAnchor: anchorReviewVisualSource({ start: 2, end: 5 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'solid',
        color: '#334455ff',
        layout: { padding: 96, cornerRadius: 20 },
      },
    },
  })!;
  const zoom = createQuickEditZoomRegion({ id: 'z1', at: 0, duration: 8 });
  zoom.enter.duration = 0;
  zoom.exit.duration = 0;
  zoom.transform = { scale: 2, centerX: 0.5, centerY: 0.5 };
  const viewportClip = {
    ...createReviewAnnotationTextClip('vp-text', 'Viewport', 0, 8, 0),
    attachment: 'viewport' as const,
  };
  const contentClip = {
    ...createReviewAnnotationTextClip('ct-text', 'Content', 0, 8, 1),
    attachment: 'content' as const,
  };
  const styled = {
    ...scene(),
    zoomRegions: [zoom],
    annotationEffects: {
      lane: { enabled: true, instances: [], textClips: [viewportClip, contentClip] },
      snapshots: [],
      segments,
    },
    sourceStyles: projectQuickEditSourceStyles([style], segments),
  };
  const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
  const signal = new AbortController().signal;
  const prepared = await renderer.prepare(styled, dimensions, signal);
  try {
    const baseOut = await renderer.render(prepared, { ...frame(), resultTime: 1 }, signal);
    const styleOut = await renderer.render(prepared, { ...frame(), resultTime: 3 }, signal);
    expect(baseOut.canvas.width).toBe(dimensions.backing.width);
    expect(styleOut.canvas.width).toBe(dimensions.backing.width);
    expect(styleOut.geometry!.logical).toEqual(dimensions.canonical);
    // Styled padding changes the content videoTransform while canonical viewport dimensions stay unchanged.
    expect(styleOut.geometry!.layout.videoTransform.width).toBeLessThan(
      baseOut.geometry!.layout.videoTransform.width
    );
    const overlayArgs = io.overlays.mock.calls.slice(-2).map(([arg]) => arg);
    expect(overlayArgs[0]!.annotationText.viewport).toEqual(dimensions.canonical);
    expect(overlayArgs[1]!.annotationText.viewport).toEqual(dimensions.canonical);
    expect(overlayArgs[1]!.scene.layout.videoTransform.width).toBeLessThan(
      overlayArgs[0]!.scene.layout.videoTransform.width
    );
    baseOut.release();
    styleOut.release();
  } finally {
    prepared.release();
    renderer.dispose();
  }
});

it.each(['none', 'distant'] as const)(
  'joins raw video then applies base filters once for video-only transitions with %s local style',
  async (mode) => {
    const { resources, leases } = setup();
    const baseFilters = {
      version: 1 as const,
      filters: [createSourceImageFilter('blur', 'base-blur')],
    };
    const segments = buildReviewTimeMap(12, []);
    const distantStyle = createQuickEditSourceStyle({
      id: 'distant-style',
      placement: {
        start: 8,
        end: 10,
        visualAnchor: anchorReviewVisualSource({ start: 8, end: 10 }),
      },
      appearance: {
        background: { enabled: false },
        sourceFilters: {
          version: 1,
          filters: [createSourceImageFilter('sepia', 'distant-sepia')],
        },
      },
    })!;
    const inputScene = {
      ...scene(),
      sourceFilters: baseFilters,
      ...(mode === 'distant'
        ? { sourceStyles: projectQuickEditSourceStyles([distantStyle], segments) }
        : {}),
    };
    const filterSpy = vi.spyOn(sourceImageFilter, 'withSourceImageFilterCanvas');
    const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
    const signal = new AbortController().signal;
    const prepared = await renderer.prepare(inputScene, dimensions, signal);
    const blend = reviewCutTransitionAt(1.8, [
      {
        id: 'video-join',
        type: 'dissolve',
        scope: 'video',
        seam: 2,
        before: 1,
        after: 1,
        left: { start: 0, end: 2 },
        right: { start: 4, end: 8 },
      },
    ])!;
    const movingDraw = vi.fn();
    const left = { timestamp: 1.9, draw: vi.fn(), close: vi.fn() };
    const right = { timestamp: 4, draw: vi.fn(), close: vi.fn() };
    try {
      const out = await renderer.render(
        prepared,
        {
          ...frame(),
          sourceTime: 1.8,
          resultTime: 1.8,
          source: { timestamp: 1.8, backing: dimensions.backing, draw: movingDraw },
          transition: { blend, frames: { left, right } },
        },
        signal
      );
      out.release();
      // Neither side is pre-filtered before joining; both raw sides draw directly into the transition raster.
      expect(filterSpy).not.toHaveBeenCalled();
      const transitionLease = leases[1]!;
      expect(movingDraw).toHaveBeenCalledWith(
        transitionLease.context,
        0,
        0,
        dimensions.backing.width,
        dimensions.backing.height
      );
      expect(right.draw).toHaveBeenCalledWith(
        transitionLease.context,
        0,
        0,
        dimensions.backing.width,
        dimensions.backing.height
      );
      // Base filters are applied once after the raw join at current resultTime (1.8).
      expect(io.frame).toHaveBeenCalledTimes(1);
      expect(io.frame.mock.calls[0]![1].sourceFilters).toEqual(baseFilters);
      expect(io.frame.mock.calls[0]![1].currentTime).toBe(1.8);
    } finally {
      filterSpy.mockRestore();
      prepared.release();
      renderer.dispose();
    }
  }
);

it('pre-filters the base side of a video transition with a filterless styled side', async () => {
  const { resources, leases } = setup();
  const baseFilters = {
    version: 1 as const,
    filters: [createSourceImageFilter('blur', 'base-blur')],
  };
  const segments = buildReviewTimeMap(10, []);
  const clearStyle = createQuickEditSourceStyle({
    id: 'clear-right',
    placement: { start: 2, end: 5, visualAnchor: anchorReviewVisualSource({ start: 2, end: 5 }) },
    appearance: {
      background: { enabled: false },
    },
  })!;
  const inputScene = {
    ...scene(),
    sourceFilters: baseFilters,
    sourceStyles: projectQuickEditSourceStyles([clearStyle], segments),
  };
  const filterSpy = vi
    .spyOn(sourceImageFilter, 'withSourceImageFilterCanvas')
    .mockImplementation((args, use) => {
      const target = { drawImage: vi.fn() } as unknown as CanvasRenderingContext2D;
      args.paint(target, args.raster);
      return use({
        width: args.raster.width,
        height: args.raster.height,
      } as HTMLCanvasElement);
    });
  const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
  const signal = new AbortController().signal;
  const prepared = await renderer.prepare(inputScene, dimensions, signal);
  const blend = reviewCutTransitionAt(1.8, [
    {
      id: 'video-join-mixed',
      type: 'dissolve',
      scope: 'video',
      seam: 2,
      before: 1,
      after: 1,
      left: { start: 0, end: 2 },
      right: { start: 4, end: 8 },
    },
  ])!;
  const movingDraw = vi.fn();
  const left = { timestamp: 1.9, draw: vi.fn(), close: vi.fn() };
  const right = { timestamp: 4, draw: vi.fn(), close: vi.fn() };
  try {
    const out = await renderer.render(
      prepared,
      {
        ...frame(),
        sourceTime: 1.8,
        resultTime: 1.8,
        source: { timestamp: 1.8, backing: dimensions.backing, draw: movingDraw },
        transition: { blend, frames: { left, right } },
      },
      signal
    );
    out.release();
    // Side 0 (1.8, base) is pre-filtered with baseFilters; side 1 (2.0, local style without filters) stays raw.
    expect(filterSpy).toHaveBeenCalledTimes(1);
    expect(filterSpy.mock.calls[0]![0]).toMatchObject({
      stack: baseFilters,
      projectTime: 1.8,
    });
    const transitionLease = leases[1]!;
    expect(right.draw).toHaveBeenCalledWith(
      transitionLease.context,
      0,
      0,
      dimensions.backing.width,
      dimensions.backing.height
    );
    // Scene composition suppresses post-filtering so side 1 is not filtered and side 0 is not double-filtered.
    expect(io.frame).toHaveBeenCalledTimes(1);
    expect(io.frame.mock.calls[0]![1].sourceFilters).toBeUndefined();
  } finally {
    filterSpy.mockRestore();
    prepared.release();
    renderer.dispose();
  }
});

it('bounds style bitmaps across 120 slots, offset transitions, and resize', async () => {
  const { resources, reservations } = setup();
  const liveBitmaps = new Set<ImageBitmap>();
  let peakLiveBitmaps = 0;
  const trackBitmap = (width: number, height: number) => {
    const bitmap = {
      width,
      height,
      close: vi.fn(() => {
        liveBitmaps.delete(bitmap);
      }),
    } as unknown as ImageBitmap;
    liveBitmaps.add(bitmap);
    peakLiveBitmaps = Math.max(peakLiveBitmaps, liveBitmaps.size);
    return bitmap;
  };
  const readAsset = vi.fn(async (_assetId: string) => makePngBlob(160, 90));
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => trackBitmap(160, 90))
  );
  io.header.mockImplementation(
    async (
      _url: string,
      _signal: AbortSignal,
      options?: { backing: { width: number; height: number } }
    ) => trackBitmap(options?.backing.width ?? 640, options?.backing.height ?? 30)
  );

  const f = await annotationsFixture();
  const createExecutor = vi.fn(() => f.executor);
  const segments = buildReviewTimeMap(120, []);
  const styles = Array.from({ length: 120 }, (_, index) =>
    createQuickEditSourceStyle({
      id: `style-${index}`,
      placement: {
        start: index,
        end: index + 1,
        visualAnchor: anchorReviewVisualSource({ start: index, end: index + 1 }),
      },
      appearance: {
        background: {
          enabled: true,
          type: 'image',
          assetId: `asset:slot-${index}`,
          imageFit: 'cover',
          layout: { padding: 16, cornerRadius: 8 },
        },
        windowHeader: { ...DEFAULT_WINDOW_HEADER, style: 'macos', title: `Slot ${index}` },
      },
    })!
  );
  const inputScene = {
    ...f.input,
    sourceStyles: projectQuickEditSourceStyles(styles, segments),
  };
  const renderer = createReviewPreviewRenderer({
    resources,
    renderer: 'legacy',
    readAsset,
    annotationExecutor: createExecutor,
  });
  const signal = new AbortController().signal;
  try {
    const prepared = await renderer.prepare(inputScene, dimensions, signal);
    // Zero style assets are eagerly decoded during prepare().
    expect(readAsset).not.toHaveBeenCalled();
    expect(io.header).not.toHaveBeenCalled();

    // Render all 120 styled slots sequentially; live bitmaps stay strictly bounded.
    for (let index = 0; index < 120; index++) {
      const out = await renderer.render(
        prepared,
        {
          ...frame(),
          sourceTime: index + 0.5,
          resultTime: index + 0.5,
          source: { timestamp: index + 0.5, backing: dimensions.backing, draw: vi.fn() },
        },
        signal
      );
      out.release();
    }
    expect(readAsset).toHaveBeenCalledTimes(120);
    // In this suite reviewWindowHeaderUrl is mocked to a constant URL, so identical header keys deduplicate to 1 load.
    expect(io.header).toHaveBeenCalledTimes(1);
    expect(peakLiveBitmaps).toBeLessThanOrEqual(9);
    // Late styled asset readiness never re-prepared annotations.
    expect(createExecutor).toHaveBeenCalledTimes(1);

    // Scene transition with fragment resultOffset=10 resolves endpoint style assets at global 11.8 and 12.0.
    const blend = reviewCutTransitionAt(1.8, [
      {
        id: 'offset-join',
        type: 'dissolve',
        seam: 2,
        before: 1,
        after: 1,
        left: { start: 0, end: 2 },
        right: { start: 4, end: 8 },
      },
    ])!;
    const left = { timestamp: 1.9, draw: vi.fn(), close: vi.fn() };
    const right = { timestamp: 4, draw: vi.fn(), close: vi.fn() };
    const beforeOffsetReads = readAsset.mock.calls.length;
    const offsetOut = await renderer.render(
      prepared,
      {
        ...frame(),
        sourceTime: 1.8,
        resultTime: 11.8,
        source: { timestamp: 1.8, backing: dimensions.backing, draw: vi.fn() },
        transition: { blend, frames: { left, right }, resultOffset: 10 },
      },
      signal
    );
    offsetOut.release();
    expect(readAsset.mock.calls.slice(beforeOffsetReads).map(([id]) => id)).toEqual([
      'asset:slot-11',
      'asset:slot-12',
    ]);

    // Resizing backing dimensions disposes old style bitmaps and loads style header at the resized backing.
    const resizedDimensions = {
      canonical: dimensions.canonical,
      backing: { width: 1280, height: 720 },
    };
    const resizedPrepared = await renderer.prepare(inputScene, resizedDimensions, signal);
    expect(liveBitmaps.size).toBe(0);
    const headersBeforeResize = io.header.mock.calls.length;
    const resizedOut = await renderer.render(
      resizedPrepared,
      {
        ...frame(),
        sourceTime: 0.5,
        resultTime: 0.5,
        source: { timestamp: 0.5, backing: resizedDimensions.backing, draw: vi.fn() },
      },
      signal
    );
    resizedOut.release();
    const resizedHeaderCall = io.header.mock.calls[headersBeforeResize]!;
    expect(resizedHeaderCall[2]?.backing.width).toBeGreaterThan(
      io.header.mock.calls[0]![2]?.backing.width
    );
    prepared.release();
    resizedPrepared.release();
  } finally {
    renderer.dispose();
    vi.unstubAllGlobals();
  }
  expect(liveBitmaps.size).toBe(0);
  expect(reservations.every((release) => release.mock.calls.length === 1)).toBe(true);
});

it('reserves 40MP probed style bytes through real allocation limits and bounds rapid seek aborts', async () => {
  const resources = createPreviewRenderResources({
    maximumManagedBytes: 1024 * 1024,
    maximumCanvases: 16,
    createCanvas: () => {
      const canvas = Object.defineProperty({ width: 0, height: 0 }, 'ownerDocument', {
        value: typeof document === 'undefined' ? null : document,
        configurable: true,
      }) as unknown as HTMLCanvasElement;
      const context = Object.defineProperty(
        {
          save: vi.fn(),
          restore: vi.fn(),
          setTransform: vi.fn(),
          clearRect: vi.fn(),
          rect: vi.fn(),
          clip: vi.fn(),
          scale: vi.fn(),
          rotate: vi.fn(),
          translate: vi.fn(),
          drawImage: vi.fn(),
          fillRect: vi.fn(),
          measureText: vi.fn(() => ({ width: 10 })),
          beginPath: vi.fn(),
          roundRect: vi.fn(),
          fill: vi.fn(),
          strokeText: vi.fn(),
          fillText: vi.fn(),
        },
        'canvas',
        { value: canvas, configurable: true }
      ) as unknown as CanvasRenderingContext2D;
      (canvas as unknown as { getContext: () => CanvasRenderingContext2D }).getContext = () =>
        context;
      return canvas;
    },
  });

  const gates = new Map<string, ReturnType<typeof Promise.withResolvers<ImageBitmap>>>();
  const blobIds = new WeakMap<Blob, string>();
  let activeDecodes = 0;
  let peakDecodes = 0;
  const closedBitmaps: { id: string; closed: boolean }[] = [];
  const makeTracked = (id: string, width: number, height: number) => {
    const record = { id, closed: false };
    closedBitmaps.push(record);
    return {
      width,
      height,
      close: vi.fn(() => {
        record.closed = true;
      }),
    } as unknown as ImageBitmap;
  };
  const readAsset = vi.fn(async (assetId: string) => {
    const blob = makePngBlob(8000, 5000);
    blobIds.set(blob, assetId);
    return blob;
  });
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn((blob: Blob) => {
      const id = blobIds.get(blob)!;
      activeDecodes++;
      peakDecodes = Math.max(peakDecodes, activeDecodes);
      const gate = Promise.withResolvers<ImageBitmap>();
      gates.set(id, gate);
      return gate.promise.finally(() => {
        activeDecodes--;
      });
    })
  );

  const segments = buildReviewTimeMap(10, []);
  const styles = Array.from({ length: 8 }, (_, index) =>
    createQuickEditSourceStyle({
      id: `style-40mp-${index}`,
      placement: {
        start: index,
        end: index + 1,
        visualAnchor: anchorReviewVisualSource({ start: index, end: index + 1 }),
      },
      appearance: {
        background: {
          enabled: true,
          type: 'image',
          assetId: `asset:40mp-${index}`,
          imageFit: 'cover',
          layout: { padding: 12, cornerRadius: 8 },
        },
      },
    })!
  );
  const inputScene = {
    ...scene(),
    sourceStyles: projectQuickEditSourceStyles(styles, segments),
  };
  const renderer = createReviewPreviewRenderer({
    resources,
    renderer: 'legacy',
    readAsset,
    allocation: {
      describe: () => ({
        publication: { backing: dimensions.backing, previousFront: null },
        admission: {
          source: null,
          camera: { retained: null, active: null },
          transition: null,
        },
        assets: {
          headerBitmap: null,
          backgroundBitmap: null,
          watermark: null,
          previousWatermarkCache: null,
        },
        background: null,
        scene: {
          transitionRaster: null,
          windowRaster: null,
          motionPass: null,
          spatial: null,
          spotlight: null,
          border: null,
          denseCommentGradient: null,
          denseBackgroundGradient: null,
        },
      }),
      replaceLimits: (limits) => resources.replaceLimits(limits),
    },
  });
  const signal = new AbortController().signal;
  try {
    const prepared = await renderer.prepare(inputScene, dimensions, signal);

    // 1. Two legal 40MP transition endpoints coexist simultaneously through real PreviewRenderResources.
    const blend = reviewCutTransitionAt(0.8, [
      {
        id: 'join-40mp',
        type: 'dissolve',
        seam: 1,
        before: 0.5,
        after: 0.5,
        left: { start: 0, end: 1 },
        right: { start: 1, end: 2 },
      },
    ])!;
    const left = { timestamp: 0.9, draw: vi.fn(), close: vi.fn() };
    const right = { timestamp: 1, draw: vi.fn(), close: vi.fn() };
    const transitionRender = renderer.render(
      prepared,
      {
        ...frame(),
        sourceTime: 0.8,
        resultTime: 0.8,
        source: { timestamp: 0.8, backing: dimensions.backing, draw: vi.fn() },
        transition: { blend, frames: { left, right } },
      },
      signal
    );
    await vi.waitFor(() => {
      expect(gates.has('asset:40mp-0')).toBe(true);
      expect(gates.has('asset:40mp-1')).toBe(true);
    });
    // Both 40MP conservative reservations (320,000,000 bytes) are admitted before createImageBitmap settles.
    expect(resources.counters.managedBytes).toBeGreaterThanOrEqual(2 * 40_000_000 * 4);
    gates.get('asset:40mp-0')!.resolve(makeTracked('asset:40mp-0', 8000, 5000));
    gates.get('asset:40mp-1')!.resolve(makeTracked('asset:40mp-1', 8000, 5000));
    const out = await transitionRender;
    out.release();
    // Both oversized 40MP bitmaps retire promptly after the transition lease releases.
    expect(closedBitmaps.filter((entry) => entry.closed)).toHaveLength(2);

    // 2. Rapid sequential seeks that abort during createImageBitmap stay bounded at <= 2 physical decodes.
    for (let i = 2; i < 8; i++) {
      const seekAbort = new AbortController();
      const pending = renderer.render(
        prepared,
        {
          ...frame(),
          sourceTime: i + 0.5,
          resultTime: i + 0.5,
          source: { timestamp: i + 0.5, backing: dimensions.backing, draw: vi.fn() },
        },
        seekAbort.signal
      );
      if (i < 4) {
        await vi.waitFor(() => expect(gates.has(`asset:40mp-${i}`)).toBe(true));
      } else {
        await Promise.resolve();
        await Promise.resolve();
      }
      seekAbort.abort();
      await expect(pending).rejects.toThrow();
    }
    expect(peakDecodes).toBeLessThanOrEqual(2);
    expect(gates.has('asset:40mp-2')).toBe(true);
    expect(gates.has('asset:40mp-3')).toBe(true);
    expect(gates.has('asset:40mp-4')).toBe(false);
    // Orphaned decodes keep their probed 40MP charge until settlement, then close stale bitmaps.
    expect(resources.counters.managedBytes).toBeGreaterThanOrEqual(2 * 40_000_000 * 4);
    gates.get('asset:40mp-2')!.resolve(makeTracked('asset:40mp-2', 8000, 5000));
    gates.get('asset:40mp-3')!.resolve(makeTracked('asset:40mp-3', 8000, 5000));
    await vi.waitFor(() => expect(closedBitmaps.every((entry) => entry.closed)).toBe(true));
    prepared.release();
  } finally {
    renderer.dispose();
    resources.dispose();
    vi.unstubAllGlobals();
  }
  expect(resources.counters.managedBytes).toBe(0);
});

it('verifies local style background even when matching retained unvalidated base bitmap', async () => {
  const { resources } = setup();
  const baseBitmap = { width: 320, height: 180, close: vi.fn() } as unknown as ImageBitmap;
  const unverifiedBlob = new Blob(['unverified-base-blob']);
  const readAsset = vi.fn(async () => unverifiedBlob);
  const createBitmapSpy = vi.fn(async () => baseBitmap);
  vi.stubGlobal('createImageBitmap', createBitmapSpy);

  const noStyleScene = {
    ...scene(),
    background: {
      enabled: true as const,
      type: 'image' as const,
      assetId: 'asset:same',
      imageFit: 'cover' as const,
      layout: { padding: 8, cornerRadius: 4 },
    },
  };
  const segments = buildReviewTimeMap(10, []);
  const sameIdStyle = createQuickEditSourceStyle({
    id: 'style-same',
    placement: { start: 2, end: 4, visualAnchor: anchorReviewVisualSource({ start: 2, end: 4 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'image',
        assetId: 'asset:same',
        imageFit: 'contain',
        layout: { padding: 40, cornerRadius: 12 },
      },
    },
  })!;
  const styledScene = {
    ...noStyleScene,
    sourceStyles: projectQuickEditSourceStyles([sameIdStyle], segments),
  };

  const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy', readAsset });
  const signal = new AbortController().signal;
  try {
    // 1. Normal no-Style scene prepares and renders with its base bitmap as before.
    const basePrepared = await renderer.prepare(noStyleScene, dimensions, signal);
    const baseOut = await renderer.render(basePrepared, { ...frame(), resultTime: 1 }, signal);
    expect(io.frame.mock.calls.at(-1)![1].image).toBe(baseBitmap);
    baseOut.release();
    expect(createBitmapSpy).toHaveBeenCalledTimes(1);

    // 2. Adding a local Style referencing the same assetId retains base assets on prepare,
    //    keeps base intervals working, and rejects the unverified blob inside the Style without
    //    reusing the unvalidated base bitmap or calling createImageBitmap again.
    const styledPrepared = await renderer.prepare(styledScene, dimensions, signal);
    const outsideOut = await renderer.render(styledPrepared, { ...frame(), resultTime: 1 }, signal);
    expect(io.frame.mock.calls.at(-1)![1].image).toBe(baseBitmap);
    outsideOut.release();

    await expect(
      renderer.render(styledPrepared, { ...frame(), resultTime: 2.5 }, signal)
    ).rejects.toThrow();
    expect(createBitmapSpy).toHaveBeenCalledTimes(1);
    basePrepared.release();
    styledPrepared.release();
  } finally {
    renderer.dispose();
    vi.unstubAllGlobals();
  }
  expect(baseBitmap.close).toHaveBeenCalledOnce();
});

it('probes and validates cold shared base/style background before decoding, and loads valid typed PNGs', async () => {
  const segments = buildReviewTimeMap(10, []);
  const sharedStyle = createQuickEditSourceStyle({
    id: 'style-shared-cold',
    placement: { start: 2, end: 4, visualAnchor: anchorReviewVisualSource({ start: 2, end: 4 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'image',
        assetId: 'asset:shared',
        imageFit: 'contain',
        layout: { padding: 40, cornerRadius: 12 },
      },
    },
  })!;
  const coldStyledScene = {
    ...scene(),
    background: {
      enabled: true as const,
      type: 'image' as const,
      assetId: 'asset:shared',
      imageFit: 'cover' as const,
      layout: { padding: 8, cornerRadius: 4 },
    },
    sourceStyles: projectQuickEditSourceStyles([sharedStyle], segments),
  };
  const signal = new AbortController().signal;

  // 1. Malformed shared image in cold one-scene case is refused before createImageBitmap or reservation.
  {
    const { resources, reservations } = setup();
    const malformedBlob = new Blob(
      ['<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'],
      { type: 'image/png' }
    );
    const createBitmapSpy = vi.fn();
    vi.stubGlobal('createImageBitmap', createBitmapSpy);
    const renderer = createReviewPreviewRenderer({
      resources,
      renderer: 'legacy',
      readAsset: vi.fn(async () => malformedBlob),
    });
    try {
      await expect(renderer.prepare(coldStyledScene, dimensions, signal)).rejects.toThrow();
      expect(createBitmapSpy).not.toHaveBeenCalled();
      expect(reservations).toHaveLength(0);
    } finally {
      renderer.dispose();
    }
  }

  // 2. Decoded size mismatch on cold shared base/style rejects, closes bitmap, and releases reservation.
  {
    const { resources, reservations } = setup();
    const mismatchedBitmap = { width: 320, height: 181, close: vi.fn() } as unknown as ImageBitmap;
    const createBitmapSpy = vi.fn(async () => mismatchedBitmap);
    vi.stubGlobal('createImageBitmap', createBitmapSpy);
    const renderer = createReviewPreviewRenderer({
      resources,
      renderer: 'legacy',
      readAsset: vi.fn(async () => makePngBlob(320, 180)),
    });
    try {
      await expect(renderer.prepare(coldStyledScene, dimensions, signal)).rejects.toThrow(
        'do not match declared dimensions'
      );
      expect(createBitmapSpy).toHaveBeenCalledTimes(1);
      expect(mismatchedBitmap.close).toHaveBeenCalledOnce();
      expect(reservations).toHaveLength(1);
      expect(reservations[0]).toHaveBeenCalledOnce();
    } finally {
      renderer.dispose();
    }
  }

  // 3. Valid typed PNG shared asset prepares, reserves exact bytes, renders both intervals, and disposes cleanly.
  {
    const { resources, reservations } = setup();
    const baseBitmap = { width: 320, height: 180, close: vi.fn() } as unknown as ImageBitmap;
    const localBitmap = { width: 320, height: 180, close: vi.fn() } as unknown as ImageBitmap;
    const createBitmapSpy = vi
      .fn()
      .mockResolvedValueOnce(baseBitmap)
      .mockResolvedValueOnce(localBitmap);
    vi.stubGlobal('createImageBitmap', createBitmapSpy);
    const renderer = createReviewPreviewRenderer({
      resources,
      renderer: 'legacy',
      readAsset: vi.fn(async () => makePngBlob(320, 180)),
    });
    try {
      const prepared = await renderer.prepare(coldStyledScene, dimensions, signal);
      expect(resources.bytes).toHaveBeenCalledWith('preview-background-bitmap', 320 * 180 * 4);
      const outside = await renderer.render(prepared, { ...frame(), resultTime: 1 }, signal);
      expect(io.frame.mock.calls.at(-1)![1].image).toBe(baseBitmap);
      outside.release();
      const inside = await renderer.render(prepared, { ...frame(), resultTime: 2.5 }, signal);
      expect(io.frame.mock.calls.at(-1)![1].image).toBe(localBitmap);
      inside.release();
      prepared.release();
    } finally {
      renderer.dispose();
    }
    expect(baseBitmap.close).toHaveBeenCalledOnce();
    expect(localBitmap.close).toHaveBeenCalledOnce();
    expect(reservations.every((release) => release.mock.calls.length === 1)).toBe(true);
  }
});

it('keeps cold shared base reservation until deferred decode settles on abort or rejection', async () => {
  const segments = buildReviewTimeMap(10, []);
  const sharedStyle = createQuickEditSourceStyle({
    id: 'style-shared-deferred',
    placement: { start: 2, end: 4, visualAnchor: anchorReviewVisualSource({ start: 2, end: 4 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'image',
        assetId: 'asset:shared-deferred',
        imageFit: 'contain',
        layout: { padding: 40, cornerRadius: 12 },
      },
    },
  })!;
  const coldStyledScene = {
    ...scene(),
    background: {
      enabled: true as const,
      type: 'image' as const,
      assetId: 'asset:shared-deferred',
      imageFit: 'cover' as const,
      layout: { padding: 8, cornerRadius: 4 },
    },
    sourceStyles: projectQuickEditSourceStyles([sharedStyle], segments),
  };
  const expectedBytes = 320 * 180 * 4;

  // 1. Aborting after createImageBitmap starts retains accounting until settlement, then closes and releases once.
  {
    const baseResources = createPreviewRenderResources({
      maximumManagedBytes: 1024 * 1024,
      maximumCanvases: 4,
    });
    const releases: ReturnType<typeof vi.fn>[] = [];
    const resources: RenderResources = {
      canvas: (...args) => baseResources.canvas(...args),
      bytes: (role, bytes) => {
        const lease = baseResources.bytes(role, bytes);
        const release = vi.fn(() => lease.release());
        releases.push(release);
        return { release };
      },
    };
    const decodeGate = Promise.withResolvers<ImageBitmap>();
    const createBitmapSpy = vi.fn(() => decodeGate.promise);
    vi.stubGlobal('createImageBitmap', createBitmapSpy);
    const renderer = createReviewPreviewRenderer({
      resources,
      renderer: 'legacy',
      readAsset: vi.fn(async () => makePngBlob(320, 180)),
    });
    const controller = new AbortController();
    try {
      const pending = renderer.prepare(coldStyledScene, dimensions, controller.signal);
      const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
      await vi.waitFor(() => expect(createBitmapSpy).toHaveBeenCalledTimes(1));
      expect(releases).toHaveLength(1);
      expect(baseResources.counters.managedBytes).toBe(expectedBytes);

      controller.abort();
      await Promise.resolve();
      expect(releases[0]).not.toHaveBeenCalled();
      expect(baseResources.counters.managedBytes).toBe(expectedBytes);

      const staleBitmap = { width: 320, height: 180, close: vi.fn() } as unknown as ImageBitmap;
      decodeGate.resolve(staleBitmap);
      await rejected;
      expect(staleBitmap.close).toHaveBeenCalledOnce();
      expect(releases[0]).toHaveBeenCalledOnce();
      expect(baseResources.counters.managedBytes).toBe(0);
    } finally {
      renderer.dispose();
      baseResources.dispose();
    }
    expect(releases[0]).toHaveBeenCalledOnce();
    expect(baseResources.counters.managedBytes).toBe(0);
  }

  // 2. Rejecting createImageBitmap before a bitmap exists releases the local reservation once.
  {
    const baseResources = createPreviewRenderResources({
      maximumManagedBytes: 1024 * 1024,
      maximumCanvases: 4,
    });
    const releases: ReturnType<typeof vi.fn>[] = [];
    const resources: RenderResources = {
      canvas: (...args) => baseResources.canvas(...args),
      bytes: (role, bytes) => {
        const lease = baseResources.bytes(role, bytes);
        const release = vi.fn(() => lease.release());
        releases.push(release);
        return { release };
      },
    };
    const decodeGate = Promise.withResolvers<ImageBitmap>();
    const createBitmapSpy = vi.fn(() => decodeGate.promise);
    vi.stubGlobal('createImageBitmap', createBitmapSpy);
    const renderer = createReviewPreviewRenderer({
      resources,
      renderer: 'legacy',
      readAsset: vi.fn(async () => makePngBlob(320, 180)),
    });
    try {
      const pending = renderer.prepare(coldStyledScene, dimensions, new AbortController().signal);
      const rejected = expect(pending).rejects.toThrow('decode failed');
      await vi.waitFor(() => expect(createBitmapSpy).toHaveBeenCalledTimes(1));
      expect(releases).toHaveLength(1);
      expect(baseResources.counters.managedBytes).toBe(expectedBytes);

      decodeGate.reject(new Error('decode failed'));
      await rejected;
      expect(releases[0]).toHaveBeenCalledOnce();
      expect(baseResources.counters.managedBytes).toBe(0);
    } finally {
      renderer.dispose();
      baseResources.dispose();
    }
    expect(releases[0]).toHaveBeenCalledOnce();
    expect(baseResources.counters.managedBytes).toBe(0);
  }
});

it('publishes GPU foreground without awaiting cold boundary style assets', async () => {
  const { resources } = setup();
  const bgGate = Promise.withResolvers<Blob | null>();
  const hdrGate = Promise.withResolvers<ImageBitmap>();
  const bgBitmap = { width: 160, height: 90, close: vi.fn() } as unknown as ImageBitmap;
  const hdrBitmap = { width: 640, height: 30, close: vi.fn() } as unknown as ImageBitmap;
  const readAsset = vi.fn(() => bgGate.promise);
  io.header.mockImplementation(() => hdrGate.promise);
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => bgBitmap)
  );
  vi.stubGlobal('navigator', { ...navigator, gpu: {} });

  const renderPresentation = vi.fn(
    async (_input: { styleResources?: ReviewPreviewStyleResources }) => ({
      canvas: {} as HTMLCanvasElement,
      release: vi.fn(),
      outputKind: 'gpu-surface' as const,
      retainedProviderBytes: () => 0,
      isRetiredProvider: () => false,
    })
  );
  const prepareBoundaryPipelines = vi.fn(
    async (_input: { styleResources?: ReviewPreviewStyleResources }) => ({
      completion: Promise.resolve(true),
    })
  );
  const prepareFixedCutSide = vi.fn(
    async (_input: { styleResources?: ReviewPreviewStyleResources; annotations?: unknown }) => true
  );
  io.gpu.mockReturnValue({
    fallbackReason: undefined,
    allocatedBytes: 0,
    render: vi.fn(),
    renderPresentation,
    prepareBoundaryPipelines,
    prepareFixedCutSide,
    prepareGlTransition: vi.fn(() => false),
    releaseScene: vi.fn(),
    dispose: vi.fn(),
  });

  const segments = buildReviewTimeMap(10, []);
  const futureStyle = createQuickEditSourceStyle({
    id: 'future-style',
    placement: { start: 2, end: 4, visualAnchor: anchorReviewVisualSource({ start: 2, end: 4 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'image',
        assetId: 'asset:future-bg',
        imageFit: 'cover',
        layout: { padding: 24, cornerRadius: 12 },
      },
      windowHeader: { ...DEFAULT_WINDOW_HEADER, style: 'macos', title: 'Future' },
    },
  })!;
  const styled = {
    ...scene(),
    sourceStyles: projectQuickEditSourceStyles([futureStyle], segments),
    annotationEffects: {
      lane: {
        enabled: true,
        instances: [],
        textClips: [createReviewAnnotationTextClip('screen', 'Title', 1, 4, 0)],
      },
      segments,
      snapshots: [],
    },
  };
  const fakeVideoFrame = { timestamp: 1_500_000, close: vi.fn() } as unknown as VideoFrame;
  const acquireOutput = vi.fn();
  const renderer = createReviewPreviewRenderer({
    resources,
    renderer: 'gpu',
    readAsset,
    allowBoundaryStaging: true,
  });
  const cut = {
    blend: reviewCutTransitionAt(1.8, [
      {
        id: 'style-seam',
        type: 'dissolve',
        seam: 2,
        before: 0.5,
        after: 0.5,
        left: { start: 0, end: 2 },
        right: { start: 3, end: 5 },
      },
    ])!,
    frames: {
      left: { timestamp: 1.99, draw: vi.fn(), close: vi.fn() },
      right: { timestamp: 3, draw: vi.fn(), close: vi.fn() },
    },
  };
  const signal = new AbortController().signal;
  const boundaryAt = (resultTime: number) => ({
    key: {},
    firstUse: resultTime,
    resultTime,
    signal,
    retainInputs: () => vi.fn(),
  });
  try {
    const revision = {};
    const prepared = await renderer.prepare(styled, dimensions, signal, revision);

    // 1. Cold future boundary: foreground publishes immediately with zero future IO or pipeline warm.
    const coldOut = await renderer.renderPresentation(
      prepared,
      {
        ...frame(),
        sourceTime: 1.5,
        resultTime: 1.5,
        source: {
          timestamp: 1.5,
          backing: dimensions.backing,
          draw: vi.fn(),
          videoFrame: () => fakeVideoFrame,
        },
        boundary: boundaryAt(2),
      },
      signal,
      acquireOutput
    );
    coldOut.release();
    expect(readAsset).not.toHaveBeenCalled();
    expect(io.header).not.toHaveBeenCalled();
    expect(prepareBoundaryPipelines).not.toHaveBeenCalled();
    expect(renderer.prepareFixedCutSide(revision, cut, 30, signal)).toBeUndefined();
    expect(prepareFixedCutSide).not.toHaveBeenCalled();

    // 2. Boundary with no style demands still runs advisory prepareBoundaryPipelines.
    const emptyBoundaryOut = await renderer.renderPresentation(
      prepared,
      {
        ...frame(),
        sourceTime: 1.5,
        resultTime: 1.5,
        source: {
          timestamp: 1.5,
          backing: dimensions.backing,
          draw: vi.fn(),
          videoFrame: () => fakeVideoFrame,
        },
        boundary: boundaryAt(4.5),
      },
      signal,
      acquireOutput
    );
    emptyBoundaryOut.release();
    await vi.waitFor(() => expect(prepareBoundaryPipelines).toHaveBeenCalledTimes(1));
    expect(readAsset).not.toHaveBeenCalled();
    expect(io.header).not.toHaveBeenCalled();

    // 3. Actual requested boundary frame loads and resolves its deferred assets normally.
    const actualPending = renderer.renderPresentation(
      prepared,
      {
        ...frame(),
        sourceTime: 2.0,
        resultTime: 2.0,
        source: {
          timestamp: 2.0,
          backing: dimensions.backing,
          draw: vi.fn(),
          videoFrame: () => fakeVideoFrame,
        },
      },
      signal,
      acquireOutput
    );
    await vi.waitFor(() => {
      expect(readAsset).toHaveBeenCalledTimes(1);
      expect(io.header).toHaveBeenCalledTimes(1);
    });
    bgGate.resolve(makePngBlob(160, 90));
    hdrGate.resolve(hdrBitmap);
    const actualOut = await actualPending;
    actualOut.release();
    const actualStyle = renderPresentation.mock.calls.at(-1)![0].styleResources!;
    expect(actualStyle.backgrounds.get('asset:future-bg')).toBe(bgBitmap);
    expect([...actualStyle.headers.values()]).toEqual([hdrBitmap]);

    // 4. Subsequent foreground with now-warm boundary reuses cached assets synchronously without IO.
    const warmOut = await renderer.renderPresentation(
      prepared,
      {
        ...frame(),
        sourceTime: 1.5,
        resultTime: 1.5,
        source: {
          timestamp: 1.5,
          backing: dimensions.backing,
          draw: vi.fn(),
          videoFrame: () => fakeVideoFrame,
        },
        boundary: boundaryAt(2),
      },
      signal,
      acquireOutput
    );
    warmOut.release();
    expect(readAsset).toHaveBeenCalledTimes(1);
    expect(io.header).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(prepareBoundaryPipelines).toHaveBeenCalledTimes(2));
    const warmStyle = prepareBoundaryPipelines.mock.calls.at(-1)![0].styleResources!;
    expect(warmStyle.backgrounds.get('asset:future-bg')).toBe(bgBitmap);
    expect([...warmStyle.headers.values()]).toEqual([hdrBitmap]);
    expect(await renderer.prepareFixedCutSide(revision, cut, 30, signal)).toBe(true);
    expect(prepareFixedCutSide.mock.calls.at(-1)![0].annotations).toBeNull();
    const fixedStyle = prepareFixedCutSide.mock.calls.at(-1)![0].styleResources!;
    expect(fixedStyle.backgrounds.get('asset:future-bg')).toBe(bgBitmap);
    expect([...fixedStyle.headers.values()]).toEqual([hdrBitmap]);
    expect(readAsset).toHaveBeenCalledTimes(1);
    expect(io.header).toHaveBeenCalledTimes(1);

    prepared.release();
  } finally {
    renderer.dispose();
    vi.unstubAllGlobals();
  }
  expect(bgBitmap.close).toHaveBeenCalledOnce();
  expect(hdrBitmap.close).toHaveBeenCalledOnce();
});

it.each([
  { withShadow: true, beforeReady: false, earlierIncoming: false },
  { withShadow: false, beforeReady: false, earlierIncoming: false },
  { withShadow: true, beforeReady: true, earlierIncoming: false },
  { withShadow: true, beforeReady: true, earlierIncoming: true },
  { withShadow: false, beforeReady: true, earlierIncoming: false, declaredPaused: true },
])(
  'prepares incoming artwork independently ($withShadow, $beforeReady, $earlierIncoming, $declaredPaused)',
  async ({ withShadow, beforeReady, earlierIncoming, declaredPaused }) => {
    vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW', '1');
    vi.stubGlobal('navigator', { ...navigator, gpu: {} });
    const { resources } = setup();
    const headerGate = Promise.withResolvers<ImageBitmap>();
    const header = { width: 640, height: 30, close: vi.fn() } as unknown as ImageBitmap;
    io.header.mockImplementation(() => headerGate.promise);
    const prepareStyleArtwork = vi.fn(async () => true);
    const currentOutput = Promise.withResolvers<void>();
    let blockCurrent = false;
    const renderPresentation = vi.fn(
      async (_input: { styleResources: { headers: ReadonlyMap<string, ImageBitmap> } }) => {
        if (blockCurrent) await currentOutput.promise;
        return {
          canvas: {} as HTMLCanvasElement,
          outputKind: 'gpu-surface' as const,
          release: vi.fn(),
          retainedProviderBytes: () => 0,
          isRetiredProvider: () => false,
        };
      }
    );
    io.gpu.mockReturnValue({
      allocatedBytes: 0,
      render: vi.fn(),
      renderPresentation,
      prepareStyleArtwork,
      releaseScene: vi.fn(),
      dispose: vi.fn(),
    });
    const segments = buildReviewTimeMap(10, []);
    const style = createQuickEditSourceStyle({
      id: 'incoming-decoration',
      placement: { start: 2, end: 4, visualAnchor: anchorReviewVisualSource({ start: 2, end: 4 }) },
      appearance: {
        background: {
          enabled: true,
          type: 'solid',
          color: '#315f7dff',
          layout: {
            padding: 38,
            cornerRadius: 16,
            ...(withShadow ? { shadow: { color: '#181828cc', intensity: 55 } } : {}),
          },
        },
        windowHeader: { ...DEFAULT_WINDOW_HEADER, style: 'macos', title: 'Incoming' },
      },
    })!;
    const previous = createQuickEditSourceStyle({
      id: 'outgoing-decoration',
      placement: { start: 0, end: 2, visualAnchor: anchorReviewVisualSource({ start: 0, end: 2 }) },
      appearance: { background: scene().background },
      exit: { type: 'dissolve', duration: 0.5 },
    })!;
    const styled = {
      ...scene(),
      sourceStyles: projectQuickEditSourceStyles(
        earlierIncoming ? [previous, style] : [style],
        segments
      ),
    };
    const startingTime = earlierIncoming ? 0.4 : 1;
    const turns: (() => void)[] = [];
    const preparationScheduler = createReviewFramePreparationScheduler((turn) => turns.push(turn));
    const renderer = createReviewPreviewRenderer({
      resources,
      renderer: 'gpu',
      allowBoundaryStaging: true,
      preparationScheduler,
    });
    const signal = new AbortController().signal;
    let playing = new AbortController();
    try {
      const prepared = await renderer.prepare(styled, dimensions, signal);
      const source = {
        ...frame().source,
        videoFrame: () => ({ timestamp: 1_000_000, close: vi.fn() }) as unknown as VideoFrame,
      };
      const draw = (resultTime: number) =>
        renderer.renderPresentation(
          prepared,
          {
            ...frame(),
            resultTime,
            sourceTime: resultTime,
            playback: !declaredPaused || resultTime === 2,
            ...(!declaredPaused ? { preparationSignal: playing.signal } : {}),
            ...(declaredPaused
              ? {
                  scenePreparationSignal: playing.signal,
                  sceneResources: {
                    gpuPrograms: [],
                    styleMaterials: [{ sliceIndex: 0, firstUse: 2 }],
                  },
                }
              : {}),
            source,
          },
          signal,
          vi.fn()
        );
      const first = await draw(startingTime);
      expect(first.outputKind).toBe('gpu-surface');
      first.release();
      playing.abort();
      turns.shift()?.();
      await flushCutExecution();
      expect(io.header).not.toHaveBeenCalled();
      playing = new AbortController();
      blockCurrent = beforeReady;
      const pending = draw(startingTime);
      void pending.catch(() => {});
      if (beforeReady) {
        await vi.waitFor(() => expect(renderPresentation).toHaveBeenCalledTimes(2));
        expect(turns.length).toBeGreaterThan(0);
        turns.shift()?.();
        await vi.waitFor(() => expect(io.header).toHaveBeenCalledOnce());
        currentOutput.resolve();
      }
      (await pending).release();
      if (!beforeReady) turns.shift()?.();
      await vi.waitFor(() => expect(io.header).toHaveBeenCalledOnce());
      expect(prepareStyleArtwork).not.toHaveBeenCalled();
      headerGate.resolve(header);
      if (withShadow) {
        await vi.waitFor(() => expect(turns.length).toBeGreaterThan(0));
        turns.shift()?.();
        await vi.waitFor(() =>
          expect(prepareStyleArtwork).toHaveBeenCalledWith(
            expect.objectContaining({ resultTime: 2, dimensions })
          )
        );
      }
      (await draw(2)).release();
      expect([...renderPresentation.mock.lastCall![0].styleResources.headers.values()]).toEqual([
        header,
      ]);
      expect(io.header).toHaveBeenCalledOnce();
      expect(prepareStyleArtwork).toHaveBeenCalledTimes(withShadow ? 1 : 0);
      prepared.release();
    } finally {
      currentOutput.resolve();
      headerGate.resolve(header);
      renderer.dispose();
    }
    expect(header.close).toHaveBeenCalledOnce();
  }
);

it('resolves per-side history Magnify headers once across scene transitions', async () => {
  const { resources } = setup();
  const headersByWidth = new Map<number, ImageBitmap>();
  io.header.mockImplementation(
    async (
      _url: string,
      _signal: AbortSignal,
      options?: { backing: { width: number; height: number } }
    ) => {
      const width = options?.backing.width ?? 640;
      const height = options?.backing.height ?? 30;
      const bitmap = { width, height, close: vi.fn() } as unknown as ImageBitmap;
      headersByWidth.set(width, bitmap);
      return bitmap;
    }
  );

  const segments = buildReviewTimeMap(12, []);
  const localHeaderStyle = createQuickEditSourceStyle({
    id: 'local-header-style',
    placement: { start: 5, end: 9, visualAnchor: anchorReviewVisualSource({ start: 5, end: 9 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'solid',
        color: '#223344ff',
        layout: { padding: 24, cornerRadius: 8 },
      },
      windowHeader: { ...DEFAULT_WINDOW_HEADER, style: 'macos', title: 'Local' },
    },
  })!;
  const styled = {
    ...scene(),
    sourceStyles: projectQuickEditSourceStyles([localHeaderStyle], segments),
  };

  const magnifyCue = {
    settings: { ...REVIEW_CLICK_DEFAULT, effect: 'magnify' as const, magnification: 1.6 },
    point: { x: 0.5, y: 0.5 },
    anchor: 6.0,
    start: 5.8,
    end: 6.4,
  };
  let historyReading = false;
  const readHistory = vi.fn(async (sourceTime: number, resultTime: number) => {
    if (historyReading) throw new Error('Recording render history read is already active.');
    historyReading = true;
    try {
      await Promise.resolve();
      return {
        effective: { zoomRegions: [] },
        clickCues: sourceTime >= 4 && resultTime >= 6 ? [magnifyCue] : [],
        keyCues: [],
      };
    } finally {
      historyReading = false;
    }
  });
  const recordingHistory = {
    read: readHistory,
    dispose: vi.fn(),
  } as unknown as NonNullable<
    Parameters<ReturnType<typeof createReviewPreviewRenderer>['render']>[1]['recordingHistory']
  >;

  // Local seam is 2.0 with resultOffset=4 -> global endpoints are (1.8, 5.8) and (4.0, 6.0).
  const blend = reviewCutTransitionAt(1.8, [
    {
      id: 'history-join',
      type: 'dissolve',
      seam: 2,
      before: 1,
      after: 1,
      left: { start: 0, end: 2 },
      right: { start: 4, end: 8 },
    },
  ])!;
  const left = { timestamp: 1.9, draw: vi.fn(), close: vi.fn() };
  const right = { timestamp: 4, draw: vi.fn(), close: vi.fn() };

  const renderer2d = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
  const signal = new AbortController().signal;
  try {
    const prepared2d = await renderer2d.prepare(styled, dimensions, signal);
    const out2d = await renderer2d.render(
      prepared2d,
      {
        ...frame(),
        sourceTime: 1.8,
        resultTime: 5.8,
        source: { timestamp: 1.8, backing: dimensions.backing, draw: vi.fn() },
        recordingHistory,
        transition: { blend, frames: { left, right }, resultOffset: 4 },
      },
      signal
    );
    out2d.release();

    // Each endpoint history window is read exactly once for both asset demand and 2D composition.
    expect(readHistory).toHaveBeenCalledTimes(2);
    expect(readHistory.mock.calls.map(([s, r]) => [s, r])).toEqual([
      [1.8, 5.8],
      [4, 6],
    ]);
    // Both non-magnified and magnified local headers were loaded with distinct backing widths.
    expect(io.header).toHaveBeenCalledTimes(2);
    const widths = [...headersByWidth.keys()].sort((a, b) => a - b);
    expect(widths).toHaveLength(2);
    const [normalHeader, magnifyHeader] = widths.map((w) => headersByWidth.get(w)!);
    expect(io.frame).toHaveBeenCalledTimes(2);
    expect(io.frame.mock.calls[0]![1].headerImage).toBe(normalHeader);
    expect(io.frame.mock.calls[1]![1].headerImage).toBe(magnifyHeader);
    prepared2d.release();
  } finally {
    renderer2d.dispose();
  }

  // GPU path also reuses the same two history reads and supplies both headers in styleResources.
  readHistory.mockClear();
  io.header.mockClear();
  headersByWidth.clear();
  vi.stubGlobal('navigator', { ...navigator, gpu: {} });
  let capturedGpuHeaders: ImageBitmap[] = [];
  io.gpu.mockReturnValue({
    fallbackReason: undefined,
    allocatedBytes: 0,
    render: vi.fn(
      async (input: {
        styleResources?: { headers: ReadonlyMap<string, ImageBitmap> };
        sceneAt?: (resultTime: number, sourceTime: number) => Promise<unknown>;
      }) => {
        await input.sceneAt?.(5.8, 1.8);
        await input.sceneAt?.(6, 4);
        capturedGpuHeaders = [...(input.styleResources?.headers.values() ?? [])];
        return true;
      }
    ),
    renderPresentation: vi.fn(),
    prepareBoundaryPipelines: vi.fn(),
    prepareGlTransition: vi.fn(() => false),
    releaseScene: vi.fn(),
    dispose: vi.fn(),
  });
  const fakeVideoFrame = { timestamp: 1_800_000, close: vi.fn() } as unknown as VideoFrame;
  const rendererGpu = createReviewPreviewRenderer({ resources, renderer: 'gpu' });
  try {
    const preparedGpu = await rendererGpu.prepare(styled, dimensions, signal);
    const outGpu = await rendererGpu.render(
      preparedGpu,
      {
        ...frame(),
        sourceTime: 1.8,
        resultTime: 5.8,
        source: {
          timestamp: 1.8,
          backing: dimensions.backing,
          draw: vi.fn(),
          videoFrame: () => fakeVideoFrame,
        },
        recordingHistory,
        transition: { blend, frames: { left, right }, resultOffset: 4 },
      },
      signal
    );
    outGpu.release();
    expect(readHistory).toHaveBeenCalledTimes(2);
    expect(io.header).toHaveBeenCalledTimes(2);
    expect(capturedGpuHeaders).toHaveLength(2);
    preparedGpu.release();
  } finally {
    rendererGpu.dispose();
    vi.unstubAllGlobals();
  }
});

it('renders legacy Canvas2D style transitions with one sample and bounded memory', async () => {
  const segments = buildReviewTimeMap(10, []);
  const glSelection = createGlTransitionSelection('BowTie')!;
  const styleFilter = {
    version: 1 as const,
    filters: [createSourceImageFilter('blur', 'style-blur')],
  };
  const makeStyledScene = (
    enter: Parameters<typeof createQuickEditSourceStyle>[0]['enter'],
    exit?: Parameters<typeof createQuickEditSourceStyle>[0]['exit']
  ) => {
    const style = createQuickEditSourceStyle({
      id: 'style-trans',
      placement: { start: 2, end: 6, visualAnchor: anchorReviewVisualSource({ start: 2, end: 6 }) },
      appearance: {
        background: {
          enabled: true,
          type: 'solid',
          color: '#224466ff',
          layout: { padding: 80, cornerRadius: 20 },
        },
        sourceFilters: styleFilter,
      },
      ...(enter ? { enter } : {}),
      ...(exit ? { exit } : {}),
    })!;
    return {
      ...scene(),
      background: {
        enabled: true as const,
        type: 'solid' as const,
        color: '#112233ff',
        layout: { padding: 12, cornerRadius: 8 },
      },
      sourceStyles: projectQuickEditSourceStyles([style], segments),
    };
  };
  const mockCanvasElement = () => {
    const canvas = {
      width: 0,
      height: 0,
      getContext: vi.fn((kind: string) =>
        kind === 'webgl2'
          ? { getExtension: vi.fn(() => ({ loseContext: vi.fn() })) }
          : {
              save: vi.fn(),
              restore: vi.fn(),
              setTransform: vi.fn(),
              clearRect: vi.fn(),
              rect: vi.fn(),
              clip: vi.fn(),
              scale: vi.fn(),
              rotate: vi.fn(),
              translate: vi.fn(),
              drawImage: vi.fn(),
              fillRect: vi.fn(),
              measureText: vi.fn((text: string) => ({ width: text.length * 8 })),
              beginPath: vi.fn(),
              roundRect: vi.fn(),
              fill: vi.fn(),
              strokeText: vi.fn(),
              fillText: vi.fn(),
              canvas: null as unknown,
            }
      ),
    };
    return canvas as unknown as HTMLCanvasElement;
  };
  vi.stubGlobal('document', {
    fonts: { ready: Promise.resolve(), load: vi.fn(async () => [{ status: 'loaded' }]) },
    createElement: vi.fn(() => mockCanvasElement()),
  });

  // 1. Dissolve with real createPreviewRenderResources + resolvePreviewRenderAllocation admission.
  {
    const resources = createPreviewRenderResources({
      maximumManagedBytes: 1,
      maximumCanvases: 1,
    });
    const dissolveScene = makeStyledScene({ type: 'dissolve', duration: 1 });
    const renderer = createReviewPreviewRenderer({
      resources,
      renderer: 'legacy',
      allocation: {
        describe: () =>
          resolvePreviewRenderAllocation({
            scene: dissolveScene,
            dimensions,
            resultTime: 2.25,
            sourceTime: 2.25,
            sourceAllocationBytes: null,
            sourceBacking: dimensions.backing,
            camera: { retainedBytes: null, activeBytes: null },
            transitionBytes: null,
            previousFront: null,
            assets: {
              headerBitmap: null,
              backgroundBitmap: null,
              watermark: null,
              previousWatermarkCache: null,
            },
          }),
        replaceLimits: (limits) => resources.replaceLimits(limits),
      },
    });
    const signal = new AbortController().signal;
    const drawSample = vi.fn();
    try {
      const prepared = await renderer.prepare(dissolveScene, dimensions, signal);
      const out = await renderer.render(
        prepared,
        {
          ...frame(),
          sourceTime: 2.25,
          resultTime: 2.25,
          source: { timestamp: 2.25, backing: dimensions.backing, draw: drawSample },
        },
        signal
      );
      // Both endpoints rendered with the same presented sample & clocks: fromSlice=base, toSlice=style.
      expect(io.frame).toHaveBeenCalledTimes(2);
      expect(io.frame.mock.calls[0]![1].sourceFilters).toBeUndefined();
      expect(io.frame.mock.calls[1]![1].sourceFilters).toEqual(styleFilter);
      expect(io.frame.mock.calls[0]![1].sample).toBe(io.frame.mock.calls[1]![1].sample);
      expect(io.frame.mock.calls[0]![1].currentTime).toBe(2.25);
      expect(io.frame.mock.calls[1]![1].currentTime).toBe(2.25);
      expect(io.frame.mock.calls[0]![1].sourceTime).toBe(2.25);
      expect(io.frame.mock.calls[1]![1].sourceTime).toBe(2.25);
      out.release();
      prepared.release();
    } finally {
      renderer.dispose();
      resources.dispose();
    }
    expect(resources.counters.managedBytes).toBe(0);
    expect(resources.counters.canvasCount).toBe(0);
  }

  // 2. Fade-through-color: before midpoint shows fromSlice, after midpoint switches to toSlice, paints fill.
  {
    io.frame.mockClear();
    io.blackout.mockClear();
    const { resources } = setup();
    const fadeScene = makeStyledScene({
      type: 'fade-black',
      duration: 1,
      color: '#334455',
    });
    const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
    const signal = new AbortController().signal;
    try {
      const prepared = await renderer.prepare(fadeScene, dimensions, signal);
      const beforeOut = await renderer.render(
        prepared,
        {
          ...frame(),
          sourceTime: 2.25,
          resultTime: 2.25,
          source: { timestamp: 2.25, backing: dimensions.backing, draw: vi.fn() },
        },
        signal
      );
      expect(io.frame).toHaveBeenCalledTimes(1);
      expect(io.frame.mock.calls[0]![1].sourceFilters).toBeUndefined();
      expect(beforeOut.context.fillRect).toHaveBeenCalledWith(
        0,
        0,
        dimensions.backing.width,
        dimensions.backing.height
      );
      expect(io.blackout).toHaveBeenCalledWith(beforeOut.context, dimensions.backing, null);
      beforeOut.release();

      io.frame.mockClear();
      const afterOut = await renderer.render(
        prepared,
        {
          ...frame(),
          sourceTime: 2.75,
          resultTime: 2.75,
          source: { timestamp: 2.75, backing: dimensions.backing, draw: vi.fn() },
        },
        signal
      );
      expect(io.frame).toHaveBeenCalledTimes(1);
      expect(io.frame.mock.calls[0]![1].sourceFilters).toEqual(styleFilter);
      expect(afterOut.context.fillRect).toHaveBeenCalledWith(
        0,
        0,
        dimensions.backing.width,
        dimensions.backing.height
      );
      afterOut.release();
      prepared.release();
    } finally {
      renderer.dispose();
    }
  }

  // 3. GL style transition uses domain selection and eased progress, and re-editing edge invalidates prepare key.
  {
    io.frame.mockClear();
    io.gl.mockClear();
    const glRender = vi.fn(async (_request: { selection: unknown; progress: number }) => {});
    io.gl.mockReturnValue({ render: glRender, dispose: vi.fn(async () => {}) });
    const { resources } = setup();
    const glScene = makeStyledScene({
      type: 'gl',
      duration: 1,
      selection: glSelection,
      easing: 'EASE_IN_OUT',
    });
    const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
    const signal = new AbortController().signal;
    try {
      const prepared = await renderer.prepare(glScene, dimensions, signal);
      const out = await renderer.render(
        prepared,
        {
          ...frame(),
          sourceTime: 2.25,
          resultTime: 2.25,
          source: { timestamp: 2.25, backing: dimensions.backing, draw: vi.fn() },
        },
        signal
      );
      expect(io.frame).toHaveBeenCalledTimes(2);
      expect(glRender).toHaveBeenCalledTimes(1);
      const glCall = glRender.mock.calls[0]![0];
      expect(glCall.selection).toEqual(glSelection);
      expect(glCall.progress).toBeCloseTo(0.0625, 5);
      out.release();

      // Re-editing edge from GL to dissolve updates scene generation so re-prepare is not stale.
      const updatedScene = makeStyledScene({ type: 'dissolve', duration: 1 });
      const prepared2 = await renderer.prepare(updatedScene, dimensions, signal);
      expect(prepared2.generation).toBeGreaterThan(prepared.generation);
      glRender.mockClear();
      io.frame.mockClear();
      const out2 = await renderer.render(
        prepared2,
        {
          ...frame(),
          sourceTime: 2.25,
          resultTime: 2.25,
          source: { timestamp: 2.25, backing: dimensions.backing, draw: vi.fn() },
        },
        signal
      );
      expect(glRender).not.toHaveBeenCalled();
      expect(io.frame).toHaveBeenCalledTimes(2);
      out2.release();
      prepared.release();
      prepared2.release();
    } finally {
      renderer.dispose();
    }
  }
});

it('prioritizes Cut transitions and checks annotation density across Style endpoints', async () => {
  const { resources } = setup();
  const segments = buildReviewTimeMap(10, []);
  const styleWithPadding = createQuickEditSourceStyle({
    id: 'padded-style',
    placement: { start: 2, end: 6, visualAnchor: anchorReviewVisualSource({ start: 2, end: 6 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'solid',
        color: '#224466ff',
        layout: { padding: 120, cornerRadius: 24 },
      },
    },
    enter: { type: 'dissolve', duration: 1 },
  })!;
  const styleSameLayout = createQuickEditSourceStyle({
    id: 'same-layout-style',
    placement: { start: 2, end: 6, visualAnchor: anchorReviewVisualSource({ start: 2, end: 6 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'solid',
        color: '#224466ff',
        layout: { padding: 12, cornerRadius: 8 },
      },
    },
    enter: { type: 'dissolve', duration: 1 },
  })!;

  const baseBg = {
    enabled: true as const,
    type: 'solid' as const,
    color: '#112233ff',
    layout: { padding: 12, cornerRadius: 8 },
  };
  const cutBlend = reviewCutTransitionAt(2.25, [
    {
      id: 'cut-takes-precedence',
      type: 'dissolve',
      seam: 2.5,
      before: 0.5,
      after: 0.5,
      left: { start: 0, end: 2.5 },
      right: { start: 4, end: 8 },
    },
  ])!;
  const left = { timestamp: 2.25, draw: vi.fn(), close: vi.fn() };
  const right = { timestamp: 4.0, draw: vi.fn(), close: vi.fn() };

  // 1. Cut transition takes precedence: exactly 2 endpoint draws (not 4 nested passes).
  {
    io.frame.mockClear();
    const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
    const signal = new AbortController().signal;
    const styled = {
      ...scene(),
      background: baseBg,
      sourceStyles: projectQuickEditSourceStyles([styleWithPadding], segments),
    };
    try {
      const prepared = await renderer.prepare(styled, dimensions, signal);
      const out = await renderer.render(
        prepared,
        {
          ...frame(),
          sourceTime: 2.25,
          resultTime: 2.25,
          source: { timestamp: 2.25, backing: dimensions.backing, draw: vi.fn() },
          transition: { blend: cutBlend, frames: { left, right } },
        },
        signal
      );
      expect(io.frame).toHaveBeenCalledTimes(2);
      out.release();
      prepared.release();
    } finally {
      renderer.dispose();
    }
  }

  // 2. Annotation batch density validation across Style endpoints.
  // Different padding -> different content density -> annotation executor runs TWICE (no incompatible sharing).
  {
    const f = await annotationsFixture();
    f.input.annotationEffects!.lane.instances = [f.input.annotationEffects!.lane.instances[0]!];
    const diffScene = {
      ...f.input,
      background: baseBg,
      sourceStyles: projectQuickEditSourceStyles([styleWithPadding], segments),
    };
    const renderer = createReviewPreviewRenderer({
      resources,
      renderer: 'legacy',
      annotationExecutor: () => f.executor,
    });
    const signal = new AbortController().signal;
    try {
      const prepared = await renderer.prepare(diffScene, dimensions, signal);
      const out = await renderer.render(
        prepared,
        {
          ...frame(),
          sourceTime: 2.25,
          resultTime: 2.25,
          source: { timestamp: 2.25, backing: dimensions.backing, draw: vi.fn() },
        },
        signal
      );
      expect(f.executor.renderFrame).toHaveBeenCalledTimes(2);
      const [firstCmd, secondCmd] = f.executor.renderFrame.mock.calls.map(
        (call) => call[0] as EffectRuntimeRenderCommand
      );
      expect(firstCmd!.renderWidth).not.toBe(secondCmd!.renderWidth);
      out.release();
      prepared.release();
    } finally {
      renderer.dispose();
    }
  }

  // Same padding/layout -> identical density -> annotation batch is shared (executor runs ONCE).
  {
    const f = await annotationsFixture();
    f.input.annotationEffects!.lane.instances = [f.input.annotationEffects!.lane.instances[0]!];
    const sameScene = {
      ...f.input,
      background: baseBg,
      sourceStyles: projectQuickEditSourceStyles([styleSameLayout], segments),
    };
    const renderer = createReviewPreviewRenderer({
      resources,
      renderer: 'legacy',
      annotationExecutor: () => f.executor,
    });
    const signal = new AbortController().signal;
    try {
      const prepared = await renderer.prepare(sameScene, dimensions, signal);
      const out = await renderer.render(
        prepared,
        {
          ...frame(),
          sourceTime: 2.25,
          resultTime: 2.25,
          source: { timestamp: 2.25, backing: dimensions.backing, draw: vi.fn() },
        },
        signal
      );
      expect(f.executor.renderFrame).toHaveBeenCalledTimes(1);
      out.release();
      prepared.release();
    } finally {
      renderer.dispose();
    }
  }
});

it('keeps ordered viewport packages and text fixed outside Style fade, dissolve, and GL composition', async () => {
  const segments = buildReviewTimeMap(12, []);
  const glSelection = createGlTransitionSelection('BowTie')!;
  const baseBg = {
    enabled: true as const,
    type: 'solid' as const,
    color: '#112233ff',
    layout: { padding: 12, cornerRadius: 8 },
  };
  const makeStyledAnnotationScene = async (
    enter: NonNullable<Parameters<typeof createQuickEditSourceStyle>[0]['enter']>,
    padding = 120
  ) => {
    const f = await annotationsFixture();
    const lane = f.input.annotationEffects!.lane;
    const contentPkg = { ...lane.instances[0]!, order: 0 };
    const viewportPkg = { ...lane.instances[1]!, order: 1 };
    const textBefore = createReviewAnnotationTextClip('vp-before', 'Before', 0, 12, 0);
    const textAfter = createReviewAnnotationTextClip('vp-after', 'After', 0, 12, 2);
    lane.instances = [contentPkg, viewportPkg];
    lane.textClips = [textAfter, textBefore];
    const style = createQuickEditSourceStyle({
      id: 'viewport-annotation-style',
      placement: { start: 2, end: 8, visualAnchor: anchorReviewVisualSource({ start: 2, end: 8 }) },
      appearance: {
        background: {
          enabled: true,
          type: 'solid',
          color: '#224466ff',
          layout: { padding, cornerRadius: 24 },
        },
      },
      enter,
    })!;
    const styled = {
      ...f.input,
      background: baseBg,
      sourceStyles: projectQuickEditSourceStyles([style], segments),
    };
    return { f, styled };
  };

  // 1. Opaque Style fade-through-color midpoint (t=2.5, fadeOpacity=1):
  //    ordered viewport text + package paint once AFTER the opaque fade fill and BEFORE keys.
  {
    const events: string[] = [];
    const { f, styled } = await makeStyledAnnotationScene({
      type: 'fade-black',
      duration: 1,
      color: '#334455',
    });
    const { resources } = setup();
    const originalCanvas = resources.canvas;
    resources.canvas = vi.fn((role, bounds, options) => {
      const lease = originalCanvas(role, bounds, options);
      if (role === 'preview-publication') {
        lease.context.fillRect = vi.fn(() => {
          events.push(`fade-fill:${lease.context.fillStyle}:${lease.context.globalAlpha}`);
        });
        lease.context.drawImage = vi.fn((image: CanvasImageSource) => {
          const bitmap = f.bitmaps.find((candidate) => candidate === (image as unknown));
          events.push(bitmap ? 'viewport-package' : 'draw-image');
        });
        lease.context.fillText = vi.fn((text: string) => {
          events.push(`viewport-text:${text}`);
        });
      }
      return lease;
    });
    io.overlays.mockClear();
    io.overlays.mockImplementationOnce(() => {
      events.push('scene-overlays');
    });
    io.keys.mockClear();
    io.keys.mockImplementationOnce(() => {
      events.push('keys');
    });
    const renderer = createReviewPreviewRenderer({
      resources,
      renderer: 'legacy',
      annotationExecutor: () => f.executor,
    });
    const signal = new AbortController().signal;
    try {
      const prepared = await renderer.prepare(styled, dimensions, signal);
      const out = await renderer.render(
        prepared,
        {
          ...frame(),
          sourceTime: 2.5,
          resultTime: 2.5,
          source: { timestamp: 2.5, backing: dimensions.backing, draw: vi.fn() },
        },
        signal
      );
      const overlayCall = io.overlays.mock.calls[0]![0];
      expect(
        overlayCall.annotationFrames.map((entry: { instance: { id: string } }) => entry.instance.id)
      ).toEqual(['annotation-content']);
      expect(overlayCall.annotationText.includeViewport).toBe(false);
      expect(events).toEqual([
        'scene-overlays',
        'fade-fill:#334455:1',
        'viewport-text:Before',
        'viewport-package',
        'viewport-text:After',
        'keys',
      ]);
      expect(
        f.executor.renderFrame.mock.calls.map(([request]) => request.effectInstanceId)
      ).toEqual(['annotation-content', 'annotation-viewport']);
      expect(f.bitmaps.every(({ close }) => close.mock.calls.length === 1)).toBe(true);
      out.release();
      prepared.release();
    } finally {
      renderer.dispose();
    }
  }

  // 2. Spatial Style GL with different endpoint padding:
  //    neither GL endpoint receives viewport packages/text; viewport package rasterizes ONCE and paints AFTER GL.
  {
    const events: string[] = [];
    const { f, styled } = await makeStyledAnnotationScene({
      type: 'gl',
      duration: 1,
      selection: glSelection,
      easing: 'EASE_IN_OUT',
    });
    const { resources } = setup();
    const originalCanvas = resources.canvas;
    resources.canvas = vi.fn((role, bounds, options) => {
      const lease = originalCanvas(role, bounds, options);
      if (role === 'preview-publication') {
        lease.context.drawImage = vi.fn((image: CanvasImageSource) => {
          const bitmap = f.bitmaps.find((candidate) => candidate === (image as unknown));
          if (bitmap) events.push('viewport-package');
        });
        lease.context.fillText = vi.fn((text: string) => {
          events.push(`viewport-text:${text}`);
        });
      }
      return lease;
    });
    const glRender = vi.fn(async () => {
      events.push('style-gl');
    });
    const glCanvas = { width: 0, height: 0, getContext: vi.fn(() => ({ getExtension: vi.fn() })) };
    vi.stubGlobal('document', { fonts: document.fonts, createElement: vi.fn(() => glCanvas) });
    io.gl.mockReset();
    io.gl.mockReturnValue({ render: glRender, dispose: vi.fn(async () => {}) });
    io.overlays.mockClear();
    io.overlays.mockImplementation(() => {
      events.push('endpoint-overlays');
    });
    io.keys.mockClear();
    io.keys.mockImplementationOnce(() => {
      events.push('keys');
    });
    const renderer = createReviewPreviewRenderer({
      resources,
      renderer: 'legacy',
      annotationExecutor: () => f.executor,
    });
    const signal = new AbortController().signal;
    try {
      const prepared = await renderer.prepare(styled, dimensions, signal);
      const out = await renderer.render(
        prepared,
        {
          ...frame(),
          sourceTime: 2.25,
          resultTime: 2.25,
          source: { timestamp: 2.25, backing: dimensions.backing, draw: vi.fn() },
        },
        signal
      );
      expect(io.overlays).toHaveBeenCalledTimes(2);
      for (const [overlayArg] of io.overlays.mock.calls) {
        expect(
          overlayArg.annotationFrames.map(
            (entry: { instance: { id: string } }) => entry.instance.id
          )
        ).toEqual(['annotation-content']);
        expect(overlayArg.annotationText.includeViewport).toBe(false);
      }
      expect(events).toEqual([
        'endpoint-overlays',
        'endpoint-overlays',
        'style-gl',
        'viewport-text:Before',
        'viewport-package',
        'viewport-text:After',
        'keys',
      ]);
      const requestedIds = f.executor.renderFrame.mock.calls.map(
        ([request]) => request.effectInstanceId
      );
      expect(requestedIds.filter((id) => id === 'annotation-content')).toHaveLength(2);
      expect(requestedIds.filter((id) => id === 'annotation-viewport')).toHaveLength(1);
      expect(f.bitmaps.every(({ close }) => close.mock.calls.length === 1)).toBe(true);
      out.release();
      prepared.release();
    } finally {
      renderer.dispose();
    }
  }

  // 3. Style dissolve with different endpoint padding:
  //    Viewport packages and text render once after the dissolve.
  {
    const events: string[] = [];
    const { f, styled } = await makeStyledAnnotationScene({ type: 'dissolve', duration: 1 });
    const { resources } = setup();
    const originalCanvas = resources.canvas;
    resources.canvas = vi.fn((role, bounds, options) => {
      const lease = originalCanvas(role, bounds, options);
      if (role === 'preview-publication') {
        lease.context.drawImage = vi.fn((image: CanvasImageSource) => {
          const bitmap = f.bitmaps.find((candidate) => candidate === (image as unknown));
          events.push(bitmap ? 'viewport-package' : 'dissolve-composite');
        });
        lease.context.fillText = vi.fn((text: string) => {
          events.push(`viewport-text:${text}`);
        });
      }
      return lease;
    });
    io.overlays.mockClear();
    io.overlays.mockImplementation(() => {
      events.push('endpoint-overlays');
    });
    io.keys.mockClear();
    io.keys.mockImplementationOnce(() => {
      events.push('keys');
    });
    const renderer = createReviewPreviewRenderer({
      resources,
      renderer: 'legacy',
      annotationExecutor: () => f.executor,
    });
    const signal = new AbortController().signal;
    try {
      const prepared = await renderer.prepare(styled, dimensions, signal);
      const out = await renderer.render(
        prepared,
        {
          ...frame(),
          sourceTime: 2.25,
          resultTime: 2.25,
          source: { timestamp: 2.25, backing: dimensions.backing, draw: vi.fn() },
        },
        signal
      );
      expect(io.overlays).toHaveBeenCalledTimes(2);
      for (const [overlayArg] of io.overlays.mock.calls) {
        expect(
          overlayArg.annotationFrames.map(
            (entry: { instance: { id: string } }) => entry.instance.id
          )
        ).toEqual(['annotation-content']);
        expect(overlayArg.annotationText.includeViewport).toBe(false);
      }
      expect(events).toEqual([
        'endpoint-overlays',
        'endpoint-overlays',
        'dissolve-composite',
        'viewport-text:Before',
        'viewport-package',
        'viewport-text:After',
        'keys',
      ]);
      const requestedIds = f.executor.renderFrame.mock.calls.map(
        ([request]) => request.effectInstanceId
      );
      expect(requestedIds.filter((id) => id === 'annotation-content')).toHaveLength(2);
      expect(requestedIds.filter((id) => id === 'annotation-viewport')).toHaveLength(1);
      expect(f.bitmaps.every(({ close }) => close.mock.calls.length === 1)).toBe(true);
      out.release();
      prepared.release();
    } finally {
      renderer.dispose();
    }
  }
});

it.each([
  { mode: 'bulk', viewportCount: 2, viewportSize: 1 },
  { mode: 'streamed', viewportCount: 17, viewportSize: 0.25 },
])(
  'keeps the Canvas raster budget during a Style fade with $mode viewport layers',
  async ({ mode, viewportCount, viewportSize }) => {
    const fixture = await annotationsFixture();
    const lane = fixture.input.annotationEffects!.lane;
    const [content, viewport] = lane.instances;
    lane.instances = Array.from({ length: 3 + viewportCount }, (_, index) => {
      const template = index < 3 ? content! : viewport!;
      const dimension = index < 3 ? 1 : viewportSize;
      return {
        ...template,
        id: `full-frame-package-${index}`,
        order: index,
        transform: { x: 0, y: 0, width: dimension, height: dimension, rotation: 0 },
      };
    });
    if (mode === 'streamed')
      lane.textClips = [createReviewAnnotationTextClip('viewport-text', 'Title', 0, 12, 3)];
    const raster = { width: 3840, height: 2160 };
    const style = createQuickEditSourceStyle({
      id: 'style-budget',
      placement: { start: 2, end: 4, visualAnchor: anchorReviewVisualSource({ start: 2, end: 4 }) },
      appearance: { background: { enabled: false } },
      enter: { type: 'fade-black', duration: 1 },
    })!;
    const sourceStyles = projectQuickEditSourceStyles([style], buildReviewTimeMap(12, []));
    const { resources, leases } = setup();
    const renderer = createReviewPreviewRenderer({
      resources,
      renderer: 'legacy',
      annotationExecutor: () => fixture.executor,
    });
    const signal = new AbortController().signal;
    const prepared = await renderer.prepare(
      { ...fixture.input, source: raster, sourceStyles },
      { canonical: raster, backing: raster },
      signal
    );
    try {
      const report = vi.fn();
      const diagnostics = createReviewExportDiagnostics(
        { destination: 'preview', route: 'render' },
        report
      );
      const rendering = diagnostics.phase('compose', () =>
        renderer.render(
          prepared,
          {
            ...frame(),
            sourceTime: 2.5,
            resultTime: 2.5,
            source: { timestamp: 2.5, backing: raster, draw: vi.fn() },
          },
          signal
        )
      );
      const outcome = await Promise.resolve(rendering).then(
        (output) => {
          output.release();
          return 'rendered';
        },
        (error: unknown) => {
          diagnostics.reportFailure(error);
          return error;
        }
      );
      expect(outcome).toMatchObject({ stage: 'compose', cause: { code: 'resourceLimit' } });
      diagnostics.reportFailure(new EffectRuntimeFrameError('circuitOpen'), 'compose');
      expect(report).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining('effectCode=resourceLimit')
      );
      expect(fixture.bitmaps.length).toBeGreaterThan(0);
      for (const bitmap of fixture.bitmaps) expect(bitmap.close).toHaveBeenCalledOnce();
      expect(leases[0]?.release).toHaveBeenCalledOnce();
    } finally {
      prepared.release();
      renderer.dispose();
    }
  }
);

it('resolves distant endpoint recordedCursor through recordedCursorAt on Canvas and GPU transitions', async () => {
  const windowA: ReviewCursorRecordedFacts = {
    cursorTrack: {
      captureMode: 'separate',
      skin: normalizeVideoProjectCursorSkin(undefined),
      samples: [
        {
          id: 'a0',
          time: 1,
          x: 0.15,
          y: 0.25,
          visible: true,
          recordingPoint: { x: 0.15, y: 0.25 },
          captureSegment: 0,
        },
      ],
    },
    actionEvents: [
      {
        id: 'btn-a',
        kind: 'CLICK',
        time: 1,
        duration: 0,
        point: { x: 0.15, y: 0.25 },
        recordingPoint: { x: 0.15, y: 0.25 },
        label: 'Click',
        data: { targetKind: 'button', targetSource: 'html' },
        preset: 'NONE',
      },
    ],
    signals: [],
  };
  const windowB: ReviewCursorRecordedFacts = {
    cursorTrack: {
      captureMode: 'separate',
      skin: normalizeVideoProjectCursorSkin(undefined),
      samples: [
        {
          id: 'b0',
          time: 40,
          x: 0.85,
          y: 0.75,
          visible: true,
          recordingPoint: { x: 0.85, y: 0.75 },
          captureSegment: 0,
        },
      ],
    },
    actionEvents: [
      {
        id: 'drag-b',
        kind: 'CLICK',
        time: 39.95,
        duration: 0,
        point: { x: 0.8, y: 0.75 },
        recordingPoint: { x: 0.8, y: 0.75 },
        label: 'Click',
        data: { completion: 'released', upTime: 40.05, upX: 0.85, upY: 0.75, gestureType: 'drag' },
        preset: 'NONE',
      },
    ],
    signals: [],
  };
  const dynamicAppearance = {
    mode: 'dynamic' as const,
    set: 'apple' as const,
    shape: 'arrow' as const,
    size: 48,
    color: '#000000',
    outline: '#ffffff',
    shadow: true,
  };
  const transition = {
    blend: reviewCutTransitionAt(1.25, [
      {
        id: 'cut-long',
        type: 'dissolve' as const,
        seam: 1.5,
        before: 0.5,
        after: 0.5,
        left: { start: 0, end: 1.5 },
        right: { start: 40, end: 60 },
      },
    ])!,
    frames: {
      left: { timestamp: 1, draw: vi.fn(), close: vi.fn() },
      right: { timestamp: 40, draw: vi.fn(), close: vi.fn() },
    },
  };
  const recordedCursorAt = vi.fn(async (sourceTime: number) =>
    sourceTime >= 20 ? windowB : windowA
  );
  const baseScene = {
    ...scene(),
    cursorAppearance: dynamicAppearance,
    recordedCursor: windowA,
  };

  // Canvas2D route resolves independent endpoint cursor windows and distinct positions/shapes.
  {
    const { resources } = setup();
    const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
    const signal = new AbortController().signal;
    io.frame.mockImplementation((_ctx, req) => req.drawOverlays?.());
    io.overlays.mockClear();
    const prepared = await renderer.prepare(baseScene, dimensions, signal);
    try {
      const out = await renderer.render(
        prepared,
        {
          ...frame(),
          sourceTime: 1,
          resultTime: 1.25,
          source: { timestamp: 1, backing: dimensions.backing, draw: vi.fn() },
          transition,
          recordedCursorAt,
        },
        signal
      );
      expect(io.overlays).toHaveBeenCalledTimes(2);
      const first = resolveReviewCursorFrame({
        cursorAppearance: io.overlays.mock.calls[0]![0].scene.cursorAppearance,
        recordedFacts: io.overlays.mock.calls[0]![0].scene.recordedCursor,
        sourceTime: io.overlays.mock.calls[0]![0].scene.sourceTime,
        resultTime: 1.25,
      });
      const second = resolveReviewCursorFrame({
        cursorAppearance: io.overlays.mock.calls[1]![0].scene.cursorAppearance,
        recordedFacts: io.overlays.mock.calls[1]![0].scene.recordedCursor,
        sourceTime: io.overlays.mock.calls[1]![0].scene.sourceTime,
        resultTime: 1.25,
      });
      expect(first).toMatchObject({ x: 0.15, y: 0.25, style: { shape: 'pointer' } });
      expect(second).toMatchObject({ x: 0.85, y: 0.75, style: { shape: 'grab' } });
      out.release();
    } finally {
      prepared.release();
      renderer.dispose();
    }
  }

  // GPU route receives sceneAt backed by recordedCursorAt for both distant endpoints.
  {
    const { resources } = setup();
    let capturedSceneAt:
      | ((resultTime: number, sourceTime: number) => Promise<typeof baseScene>)
      | undefined;
    const gpu = {
      allocatedBytes: 0,
      render: vi.fn(async (input: { sceneAt?: typeof capturedSceneAt }) => {
        capturedSceneAt = input.sceneAt;
        return true;
      }),
      renderPresentation: vi.fn(),
      releaseScene: vi.fn(),
      dispose: vi.fn(),
    };
    io.gpu.mockReturnValue(gpu);
    vi.stubGlobal('navigator', { gpu: {} });
    const renderer = createReviewPreviewRenderer({ resources, renderer: 'gpu' });
    const signal = new AbortController().signal;
    const prepared = await renderer.prepare(baseScene, dimensions, signal);
    try {
      const out = await renderer.render(
        prepared,
        {
          ...frame(),
          sourceTime: 1,
          resultTime: 1.25,
          source: {
            timestamp: 1,
            backing: dimensions.backing,
            draw: vi.fn(),
            videoFrame: () => ({}) as VideoFrame,
          },
          transition,
          recordedCursorAt,
        },
        signal
      );
      expect(capturedSceneAt).toBeDefined();
      const leftScene = await capturedSceneAt!(1.25, 1);
      const rightScene = await capturedSceneAt!(1.25, 40);
      expect(
        resolveReviewCursorFrame({
          cursorAppearance: leftScene.cursorAppearance,
          recordedFacts: leftScene.recordedCursor,
          sourceTime: 1,
          resultTime: 1.25,
        })
      ).toMatchObject({ x: 0.15, y: 0.25, style: { shape: 'pointer' } });
      expect(
        resolveReviewCursorFrame({
          cursorAppearance: rightScene.cursorAppearance,
          recordedFacts: rightScene.recordedCursor,
          sourceTime: 40,
          resultTime: 1.25,
        })
      ).toMatchObject({ x: 0.85, y: 0.75, style: { shape: 'grab' } });
      out.release();
    } finally {
      prepared.release();
      renderer.dispose();
    }
  }
});

it('passes annotation segments to scene overlays so anchored textClips project across Cut cleanly', async () => {
  const { resources } = setup();
  const segments = buildReviewTimeMap(10, [
    { id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
  ]);
  const textA = {
    ...createReviewAnnotationTextClip('text-a', 'Before', 1, 4, 0),
    visualAnchor: anchorReviewVisualSource({ start: 1, end: 4 }),
  };
  const textB = {
    ...createReviewAnnotationTextClip('text-b', 'Across', 2, 5, 1),
    visualAnchor: anchorReviewVisualSource({ start: 2, end: 5 }),
  };
  const textC = {
    ...createReviewAnnotationTextClip('text-c', 'After', 6, 8, 2),
    visualAnchor: anchorReviewVisualSource({ start: 6, end: 8 }),
  };
  const testScene = {
    ...scene(),
    annotationEffects: {
      lane: { enabled: true, instances: [], textClips: [textA, textB, textC] },
      snapshots: [],
      segments,
    },
  };
  io.frame.mockImplementation(
    (_ctx: unknown, args: { drawOverlays?: (raster: unknown) => void }) => {
      args.drawOverlays?.(null);
    }
  );
  const renderer = createReviewPreviewRenderer({ resources });
  const signal = new AbortController().signal;
  const prepared = await renderer.prepare(testScene, dimensions, signal);
  try {
    for (const [resultTime, sourceTime, expectedIds] of [
      [1.5, 1.5, ['text-a']],
      [2.5, 4.5, ['text-b']],
      [4.5, 6.5, ['text-c']],
      [6.5, 8.5, []],
    ] as const) {
      io.overlays.mockClear();
      const out = await renderer.render(prepared, { ...frame(), resultTime, sourceTime }, signal);
      const overlayArgs = io.overlays.mock.calls.at(-1)?.[0] as {
        annotationText?: {
          clips: readonly (typeof textA)[];
          resultTime: number;
          segments?: typeof segments;
        };
      };
      expect(overlayArgs?.annotationText?.segments).toEqual(segments);
      const active = reviewAnnotationLayers(
        [],
        overlayArgs!.annotationText!.clips,
        overlayArgs!.annotationText!.resultTime,
        'viewport',
        overlayArgs!.annotationText!.segments
      ).map((layer) => (layer.kind === 'text' ? layer.clip.id : ''));
      expect(active).toEqual([...expectedIds]);
      out.release();
    }
  } finally {
    prepared.release();
    renderer.dispose();
  }
});

it('passes the exact prepared package receipt into the accepted GPU draw and retires it after the fence', async () => {
  const f = await annotationsFixture();
  const { resources } = setup();
  const density = { content: { width: 1, height: 1 }, viewport: { width: 1, height: 1 } };
  const fence = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<void>();
  const executor = {
    ...f.executor,
    maximumGpuFramesInFlight: 2 as const,
    prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => f.success(request)),
  };
  type Gpu = ReturnType<typeof import('./gpu-preview').createReviewGpuPreview>;
  const planAnnotationInputs = vi.fn<Gpu['planAnnotationInputs']>((input) => [
    { time: input.resultTime, firstUse: input.firstUse, density, fps: input.fps },
  ]);
  const gpu = {
    planAnnotationInputs,
    allocatedBytes: 0,
    releaseScene: vi.fn(),
    dispose: vi.fn(),
    render: vi.fn<Gpu['render']>(async (input) => {
      const batch = await input.annotationInputs!.prepareGpu(2, density, 30, input.signal);
      try {
        entered.resolve();
        await fence.promise;
        return true;
      } finally {
        batch.release();
      }
    }),
  };
  io.gpu.mockReturnValue(gpu);
  vi.stubGlobal('navigator', { gpu: {} });
  const renderer = createReviewPreviewRenderer({
    resources,
    preparedScene: true,
    renderer: 'gpu',
    annotationExecutor: () => executor,
  });
  const signal = new AbortController().signal;
  const prepared = await renderer.prepare(f.input, dimensions, signal);
  const scope = renderer.prepareFrameInputs(
    prepared,
    { resultTime: 2, firstUse: 2, fps: 30 },
    signal
  )!;
  try {
    await scope.ready;
    expect(executor.prepareGpuFrame).toHaveBeenCalledTimes(2);
    const release = vi.spyOn(scope, 'release');
    const drawing = renderer.render(
      prepared,
      {
        ...frame(),
        annotationInputs: scope,
        source: { ...frame().source, videoFrame: () => ({}) as VideoFrame },
      },
      signal
    );
    await entered.promise;
    expect(gpu.render.mock.calls[0]![0].annotationInputs).toBe(scope);
    expect(executor.prepareGpuFrame).toHaveBeenCalledTimes(2);
    expect(release).not.toHaveBeenCalled();
    fence.resolve();
    (await drawing).release();
    expect(release).toHaveBeenCalledOnce();
    await scope.release();
  } finally {
    fence.resolve();
    await scope.release();
    prepared.release();
    renderer.dispose();
  }
});

it('admits a declared future camera program through the same scene scheduler and ignores stale revisions', async () => {
  const { resources } = setup();
  const turns: (() => void)[] = [];
  const preparationScheduler = createReviewFramePreparationScheduler((turn) => turns.push(turn));
  const prepareRasterProgram = vi.fn(async () => true);
  io.gpu.mockReturnValue({
    allocatedBytes: 0,
    prepareRasterProgram,
    releaseScene: vi.fn(),
    dispose: vi.fn(),
  });
  vi.stubGlobal('navigator', { gpu: {} });
  const renderer = createReviewPreviewRenderer({
    resources,
    renderer: 'gpu',
    preparedScene: true,
    allowBoundaryStaging: true,
    preparationScheduler,
  });
  const signal = new AbortController().signal;
  const revision = {};
  const prepared = await renderer.prepare(scene(), dimensions, signal, revision);
  const cameraInterest = new AbortController();
  const dependency = {
    kind: 'raster-pipeline' as const,
    variant: 'masked-video' as const,
    key: {},
    firstUse: 2,
  };
  try {
    renderer.offerSceneProgram({}, dependency, cameraInterest.signal);
    expect(turns).toHaveLength(0);
    renderer.offerSceneProgram(revision, dependency, cameraInterest.signal);
    renderer.offerSceneProgram(revision, dependency, cameraInterest.signal);
    expect(prepareRasterProgram).not.toHaveBeenCalled();
    expect(turns).toHaveLength(1);
    turns.shift()?.();
    expect(prepareRasterProgram).toHaveBeenCalledExactlyOnceWith(
      'masked-video',
      expect.any(AbortSignal)
    );
    await flushCutExecution();
    renderer.offerSceneProgram(revision, dependency, cameraInterest.signal);
    expect(turns).toHaveLength(0);
    renderer.offerSceneProgram(
      revision,
      { ...dependency, key: {}, firstUse: 3 },
      cameraInterest.signal
    );
    cameraInterest.abort();
    turns.shift()?.();
    expect(prepareRasterProgram).toHaveBeenCalledOnce();
  } finally {
    cameraInterest.abort();
    prepared.release();
    renderer.dispose();
  }
});

it('applies controls on retained fast path, isolates mutations, and keeps prior scene on abort', async () => {
  const f = await annotationsFixture();
  f.input.annotationEffects!.lane.instances.splice(1);
  const segments = f.input.annotationEffects!.segments;
  const added = addReviewTextFragment(createReviewTextDocument(), {
    id: 'caption-1',
    start: 0,
    end: 5,
    text: 'Caption line',
  });
  if (!added.ok) throw new Error('Expected valid review text document.');
  const region = createQuickEditZoomRegion({ id: 'camera-1', at: 0, duration: 6 });
  const comment = {
    ...createCanvasComment({ id: 'comment-1', start: 0, end: 6, position: { x: 0.5, y: 0.8 } }),
    text: 'Anchored note',
    resolvedText: 'Anchored note',
    renderToVideo: true,
  };
  const baseScene = {
    ...f.input,
    zoomRegions: [region],
    comments: [comment],
    captions: {
      document: added.document,
      settings: { ...createReviewCaptionSettings(), enabled: true },
      segments,
    },
  };
  const { resources, leases, reservations } = setup();
  const createExecutor = vi.fn(() => f.executor);
  const renderer = createReviewPreviewRenderer({ resources, annotationExecutor: createExecutor });
  const first = await renderer.prepare(baseScene, dimensions, new AbortController().signal);
  let second: Awaited<ReturnType<typeof renderer.prepare>> | null = null;
  let releaseFontLoad: ((faces: { status: string }[]) => void) | undefined;
  try {
    (await renderer.render(first, frame())).release();
    expect(f.executor.renderFrame.mock.calls.at(-1)![0].controls['radius']).toBe(0);
    const captionsAfterFirst = io.captionPreparation.mock.calls.length;
    expect(captionsAfterFirst).toBe(1);
    expect(createExecutor).toHaveBeenCalledOnce();

    const baseInstance = baseScene.annotationEffects!.lane.instances[0]!;
    const controlEditedScene = {
      ...baseScene,
      annotationEffects: {
        ...baseScene.annotationEffects!,
        lane: {
          ...baseScene.annotationEffects!.lane,
          instances: [{ ...baseInstance, controls: { ...baseInstance.controls, radius: 18 } }],
        },
      },
    };
    second = await renderer.prepare(controlEditedScene, dimensions, new AbortController().signal);
    expect(second.generation).toBeGreaterThan(first.generation);
    expect(createExecutor).toHaveBeenCalledOnce();
    expect(io.captionPreparation).toHaveBeenCalledTimes(captionsAfterFirst);

    // Caller mutation after prepare must not leak into the prepared scene.
    controlEditedScene.annotationEffects.lane.instances[0]!.controls['radius'] = 99;
    f.executor.renderFrame.mockClear();
    (await renderer.render(second, frame())).release();
    expect(f.executor.renderFrame).toHaveBeenCalledOnce();
    expect(f.executor.renderFrame.mock.calls[0]![0].controls['radius']).toBe(18);
    await expect(renderer.render(first, frame())).rejects.toThrow('Preview scene is stale.');

    // Aborting a subsequent fast-path async refresh must leave the previous prepared scene intact.
    const fontLoadStarted = Promise.withResolvers<void>();
    const fontLoadDeferred = Promise.withResolvers<{ status: string }[]>();
    releaseFontLoad = fontLoadDeferred.resolve;
    vi.mocked(document.fonts.load).mockImplementationOnce(() => {
      fontLoadStarted.resolve();
      return fontLoadDeferred.promise as unknown as ReturnType<typeof document.fonts.load>;
    });
    const abortController = new AbortController();
    const cameraEditedScene = {
      ...controlEditedScene,
      zoomRegions: [{ ...region, transform: { ...region.transform, scale: 2 } }],
    };
    const pendingRefresh = renderer.prepare(cameraEditedScene, dimensions, abortController.signal);
    const rejected = expect(pendingRefresh).rejects.toThrow();
    await fontLoadStarted.promise;
    abortController.abort();
    fontLoadDeferred.resolve([{ status: 'loaded' }]);
    await rejected;

    f.executor.renderFrame.mockClear();
    (await renderer.render(second, frame())).release();
    expect(f.executor.renderFrame).toHaveBeenCalledOnce();
    expect(f.executor.renderFrame.mock.calls[0]![0].controls['radius']).toBe(18);
  } finally {
    releaseFontLoad?.([{ status: 'loaded' }]);
    second?.release();
    first.release();
    renderer.dispose();
  }
  expect(f.executor.dispose).toHaveBeenCalledOnce();
  expect(f.bitmaps.every(({ close }) => close.mock.calls.length === 1)).toBe(true);
  expect(leases.every((lease) => lease.release.mock.calls.length === 1)).toBe(true);
  expect(reservations.every((release) => release.mock.calls.length === 1)).toBe(true);
});

it('detects in-place mutations to zoomRegions, textClips, and sourceStyles before retained prepare', async () => {
  const f = await annotationsFixture();
  f.input.annotationEffects!.lane.instances.splice(1);
  const segments = f.input.annotationEffects!.segments;
  const added = addReviewTextFragment(createReviewTextDocument(), {
    id: 'caption-1',
    start: 0,
    end: 5,
    text: 'Caption line',
  });
  if (!added.ok) throw new Error('Expected valid review text document.');
  const region = createQuickEditZoomRegion({ id: 'camera-1', at: 0, duration: 6 });
  region.transform = { ...region.transform, scale: 1.2 };
  const comment = {
    ...createCanvasComment({ id: 'comment-1', start: 0, end: 6, position: { x: 0.5, y: 0.8 } }),
    text: 'Anchored note',
    resolvedText: 'Anchored note',
    renderToVideo: true,
  };
  const style = createQuickEditSourceStyle({
    id: 'style-1',
    placement: { start: 0, end: 6, visualAnchor: anchorReviewVisualSource({ start: 0, end: 6 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'solid',
        color: '#112233ff',
        layout: { padding: 12, cornerRadius: 8 },
      },
    },
  })!;
  const sourceStyles = projectQuickEditSourceStyles([style], segments);
  const textClip: ReturnType<typeof createReviewAnnotationTextClip> = {
    ...createReviewAnnotationTextClip('text-1', 'Headline', 0, 6, 1),
    appearance: { ...legacyReviewTextAppearance, family: 'golos', weight: 600 },
  };
  const baseScene = {
    ...f.input,
    zoomRegions: [region],
    comments: [comment],
    sourceStyles,
    captions: {
      document: added.document,
      settings: { ...createReviewCaptionSettings(), enabled: true },
      segments,
    },
    annotationEffects: {
      ...f.input.annotationEffects!,
      lane: {
        ...f.input.annotationEffects!.lane,
        textClips: [textClip],
      },
    },
  };
  const { resources, leases, reservations } = setup();
  const createExecutor = vi.fn(() => f.executor);
  const renderer = createReviewPreviewRenderer({ resources, annotationExecutor: createExecutor });
  const handles: Awaited<ReturnType<typeof renderer.prepare>>[] = [];
  try {
    const first = await renderer.prepare(baseScene, dimensions, new AbortController().signal);
    handles.push(first);
    (await renderer.render(first, frame())).release();
    const captionsAfterFirst = io.captionPreparation.mock.calls.length;
    expect(captionsAfterFirst).toBe(1);
    expect(createExecutor).toHaveBeenCalledOnce();

    // Mutate zoomRegions, sourceStyles, and textClip in place BEFORE the subsequent retained prepare.
    region.transform.scale = 1.8;
    if (
      sourceStyles[0]!.appearance.background?.enabled &&
      sourceStyles[0]!.appearance.background.type === 'solid'
    ) {
      sourceStyles[0]!.appearance.background.color = '#665544ff';
    }
    textClip.appearance = { ...legacyReviewTextAppearance, family: 'literata', weight: 600 };
    const baseInstance = baseScene.annotationEffects.lane.instances[0]!;
    const mutatedScene = {
      ...baseScene,
      annotationEffects: {
        ...baseScene.annotationEffects,
        lane: {
          ...baseScene.annotationEffects.lane,
          instances: [{ ...baseInstance, controls: { ...baseInstance.controls, radius: 14 } }],
        },
      },
    };
    const fontLoadsBeforeSecond = vi.mocked(document.fonts.load).mock.calls.length;
    const second = await renderer.prepare(mutatedScene, dimensions, new AbortController().signal);
    handles.push(second);
    expect(second.generation).toBeGreaterThan(first.generation);
    expect(createExecutor).toHaveBeenCalledOnce();
    // In-place zoomRegion mutation triggered caption refresh (for burned-in comment occlusion).
    expect(io.captionPreparation.mock.calls.length).toBeGreaterThan(captionsAfterFirst);
    // In-place textClip font family mutation triggered font load for the new family.
    expect(
      vi
        .mocked(document.fonts.load)
        .mock.calls.slice(fontLoadsBeforeSecond)
        .some(([font]) => font.includes('Literata Variable'))
    ).toBe(true);

    io.frame.mockClear();
    f.executor.renderFrame.mockClear();
    (await renderer.render(second, frame())).release();
    expect(f.executor.renderFrame.mock.calls[0]![0].controls['radius']).toBe(14);
    expect(io.frame.mock.calls.at(-1)![1].background).toMatchObject({ color: '#665544ff' });
  } finally {
    for (const handle of handles) handle.release();
    renderer.dispose();
  }
  expect(f.executor.dispose).toHaveBeenCalledOnce();
  expect(f.bitmaps.every(({ close }) => close.mock.calls.length === 1)).toBe(true);
  expect(leases.every((lease) => lease.release.mock.calls.length === 1)).toBe(true);
  expect(reservations.every((release) => release.mock.calls.length === 1)).toBe(true);
});

it.each(['serial', 'cold-parallel'] as const)(
  'overlaps GPU renders on inactive-annotation frames without waking a %s executor and serializes active/transition',
  async (mode) => {
    const f = await annotationsFixture();
    const segments = buildReviewTimeMap(15, []);
    const style = createQuickEditSourceStyle({
      id: 'style-blend',
      placement: { start: 5, end: 8, visualAnchor: anchorReviewVisualSource({ start: 5, end: 8 }) },
      appearance: {
        background: {
          enabled: true,
          type: 'solid',
          color: '#112233ff',
          layout: { padding: 12, cornerRadius: 8 },
        },
      },
      enter: { type: 'dissolve', duration: 1 },
    })!;
    const futureInstance = {
      ...f.input.annotationEffects!.lane.instances[0]!,
      id: 'future-annotation',
      enabled: true,
      start: 10,
      end: 12,
      visualAnchor: anchorReviewVisualSource({ start: 10, end: 12 }),
      order: 0,
    };
    const annotatedScene = {
      ...f.input,
      sourceStyles: projectQuickEditSourceStyles([style], segments),
      annotationEffects: {
        ...f.input.annotationEffects!,
        lane: {
          ...f.input.annotationEffects!.lane,
          enabled: true,
          instances: [futureInstance],
        },
        segments,
      },
    };
    const { resources } = setup();
    const gates: ReturnType<typeof Promise.withResolvers<boolean>>[] = [];
    const started: ReturnType<typeof Promise.withResolvers<void>>[] = [];
    let inFlight = 0;
    let peak = 0;
    const renderPresentation = vi.fn(
      async (_input: {
        execution?: 'capture-ahead' | 'parallel';
        geometry: { resultTime: number };
      }) => {
        const index = renderPresentation.mock.calls.length - 1;
        const gate = gates[index]!;
        started[index]!.resolve();
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        try {
          const ok = await gate.promise;
          if (!ok) return false;
          return {
            canvas: {} as HTMLCanvasElement,
            outputKind: 'gpu-surface' as const,
            retainedProviderBytes: () => 0,
            isRetiredProvider: () => false,
            release: vi.fn(),
          };
        } finally {
          inFlight -= 1;
        }
      }
    );
    const gpu = {
      allocatedBytes: 0,
      render: vi.fn(async () => true),
      renderPresentation,
      prepareBoundaryPipelines: vi.fn(async () => ({ completion: Promise.resolve(true) })),
      prepareFixedCutSide: vi.fn(async () => true),
      releaseScene: vi.fn(),
      dispose: vi.fn(),
    };
    io.gpu.mockReturnValue(gpu);
    vi.stubGlobal('navigator', { gpu: {} });
    const createExecutor = vi.fn(() =>
      mode === 'cold-parallel'
        ? {
            maximumGpuFramesInFlight: 2 as const,
            renderFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => f.success(request)),
            prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) =>
              f.success(request)
            ),
            dispose: vi.fn(),
          }
        : {
            renderFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => f.success(request)),
            dispose: vi.fn(),
          }
    );
    const renderer = createReviewPreviewRenderer({
      resources,
      renderer: 'gpu',
      maximumInFlight: 2,
      annotationExecutor: createExecutor,
    });
    const signal = new AbortController().signal;
    const prepared = await renderer.prepare(annotatedScene, dimensions, signal, annotatedScene);
    const acquireOutput = vi.fn();
    const source = {
      ...frame().source,
      videoFrame: () => ({ timestamp: 3_000_000 }) as VideoFrame,
    };
    const pushGate = () => {
      const gate = Promise.withResolvers<boolean>();
      const entered = Promise.withResolvers<void>();
      gates.push(gate);
      started.push(entered);
      return { gate, entered };
    };
    try {
      expect(renderer.maximumInFlight(annotatedScene)).toBe(1);
      expect(renderer.maximumInFlight(annotatedScene, 3)).toBe(2);
      expect(renderer.maximumInFlight(annotatedScene, 5.5)).toBe(1);
      expect(renderer.maximumInFlight(annotatedScene, 10)).toBe(1);
      expect(renderer.maximumInFlight(annotatedScene, 12)).toBe(2);

      // Two concurrent ordinary frames at 3.0s and 3.033s overlap in parallel without waking executor.
      const g0 = pushGate();
      const g1 = pushGate();
      const first = renderer.renderPresentation(
        prepared,
        { ...frame(), resultTime: 3.0, sourceTime: 3.0, source },
        signal,
        acquireOutput
      );
      await g0.entered.promise;
      const second = renderer.renderPresentation(
        prepared,
        { ...frame(), resultTime: 3.033, sourceTime: 3.033, source },
        signal,
        acquireOutput
      );
      await g1.entered.promise;
      expect(peak).toBe(2);
      expect(renderPresentation.mock.calls[0]![0].execution).toBe('parallel');
      expect(renderPresentation.mock.calls[1]![0].execution).toBe('parallel');
      expect(createExecutor).not.toHaveBeenCalled();
      g0.gate.resolve(true);
      g1.gate.resolve(true);
      (await first).release();
      (await second).release();

      // Active annotation frame at 10.0s stays exclusive (capacity = 1, execution = undefined).
      const gActive = pushGate();
      const activeRender = renderer.renderPresentation(
        prepared,
        { ...frame(), resultTime: 10.0, sourceTime: 10.0, source },
        signal,
        acquireOutput
      );
      await gActive.entered.promise;
      expect(renderPresentation.mock.calls[2]![0].execution).toBeUndefined();
      await expect(
        renderer.renderPresentation(
          prepared,
          { ...frame(), resultTime: 10.033, sourceTime: 10.033, source },
          signal,
          acquireOutput
        )
      ).rejects.toThrow('Preview frame is already admitted.');
      gActive.gate.resolve(true);
      (await activeRender).release();

      // Style-blend frame at 5.5s stays exclusive (capacity = 1, execution = undefined).
      const gStyle = pushGate();
      const styleRender = renderer.renderPresentation(
        prepared,
        { ...frame(), resultTime: 5.5, sourceTime: 5.5, source },
        signal,
        acquireOutput
      );
      await gStyle.entered.promise;
      expect(renderPresentation.mock.calls[3]![0].execution).toBeUndefined();
      await expect(
        renderer.renderPresentation(
          prepared,
          { ...frame(), resultTime: 5.533, sourceTime: 5.533, source },
          signal,
          acquireOutput
        )
      ).rejects.toThrow('Preview frame is already admitted.');
      gStyle.gate.resolve(true);
      (await styleRender).release();

      // Cut-transition frame at 3.0s stays exclusive (capacity = 1, execution = undefined).
      const cutPlans = [
        {
          id: 'cut',
          type: 'dissolve' as const,
          seam: 3.2,
          before: 0.5,
          after: 0.5,
          left: { start: 0, end: 3.2 },
          right: { start: 4.2, end: 6.2 },
        },
      ];
      const blend = reviewCutTransitionAt(3.0, cutPlans)!;
      const nextBlend = reviewCutTransitionAt(3.033, cutPlans)!;
      const endpoint = { timestamp: 3.0, draw: vi.fn(), close: vi.fn() };
      const gCut = pushGate();
      const cutRender = renderer.renderPresentation(
        prepared,
        {
          ...frame(),
          resultTime: 3.0,
          sourceTime: 3.0,
          source,
          transition: { blend, frames: { left: endpoint, right: { ...endpoint, timestamp: 4.2 } } },
        },
        signal,
        acquireOutput
      );
      await gCut.entered.promise;
      expect(renderPresentation.mock.calls[4]![0].execution).toBeUndefined();
      await expect(
        renderer.renderPresentation(
          prepared,
          {
            ...frame(),
            resultTime: 3.033,
            sourceTime: 3.033,
            source,
            transition: {
              blend: nextBlend,
              frames: { left: endpoint, right: { ...endpoint, timestamp: 4.2 } },
            },
          },
          signal,
          acquireOutput
        )
      ).rejects.toThrow('Preview frame is already admitted.');
      const gAfterCut = pushGate();
      const afterCutRender = renderer.renderPresentation(
        prepared,
        { ...frame(), resultTime: 3.033, sourceTime: 3.033, source },
        signal,
        acquireOutput
      );
      await Promise.resolve();
      await Promise.resolve();
      expect(renderPresentation).toHaveBeenCalledTimes(5);
      gCut.gate.resolve(true);
      (await cutRender).release();
      await gAfterCut.entered.promise;
      expect(renderPresentation.mock.calls[5]![0].execution).toBe('parallel');
      gAfterCut.gate.resolve(true);
      (await afterCutRender).release();
    } finally {
      for (const gate of gates) gate.resolve(true);
      prepared.release();
      renderer.dispose();
    }
  }
);

it('retains the active annotation executor and readmits paint during shadow drags', async () => {
  const { resources } = setup();
  const f = await annotationsFixture();
  const createExecutor = vi.fn(() => f.executor);
  const replaceLimits = vi.fn();
  const renderer = createReviewPreviewRenderer({
    resources,
    annotationExecutor: createExecutor,
    allocation: { describe: allocationInput, replaceLimits },
  });
  const sceneAt = (intensity: number) => ({
    ...f.input,
    background: {
      enabled: true as const,
      type: 'solid' as const,
      color: '#ffffff',
      layout: { padding: 20, cornerRadius: 4, shadow: { color: '#000000ff', intensity } },
    },
  });
  try {
    const signal = new AbortController().signal;
    const first = await renderer.prepare(sceneAt(0), dimensions, signal);
    (await renderer.render(first, frame())).release();
    for (const intensity of [80, 31, 0]) {
      replaceLimits.mockClear();
      const next = await renderer.prepare(sceneAt(intensity), dimensions, signal);
      expect(replaceLimits).toHaveBeenCalled();
      await expect(renderer.render(first, frame())).rejects.toThrow('stale');
      (await renderer.render(next, frame())).release();
      expect(io.frame.mock.lastCall![1].background.layout.shadow.intensity).toBe(intensity);
      expect(createExecutor).toHaveBeenCalledOnce();
      expect(f.executor.dispose).not.toHaveBeenCalled();
    }
  } finally {
    renderer.dispose();
  }
  expect(f.executor.dispose).toHaveBeenCalledOnce();
});

it('keeps stationary background separate from split foreground across shrink, shift, and overlay', async () => {
  const { resources, leases } = setup();
  const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
  const camera = createQuickEditWebcam('project-asset:camera', { width: 640, height: 480 }, size);
  camera.split = 'right';
  camera.screenBehavior = 'shrink';
  camera.positions = [
    {
      id: 'shift',
      time: 2,
      split: 'right',
      screenBehavior: 'shift',
      splitFraming: { ratio: '1/2', screenPan: { x: 0.4, y: 0 } },
      placement: camera.placement,
      transition: { type: 'ease-in-out', duration: 1 },
    },
    {
      id: 'overlay',
      time: 4,
      split: 'right',
      screenBehavior: 'overlay',
      placement: camera.placement,
      transition: { type: 'none', duration: 0 },
    },
  ];
  const input = scene();
  input.background = {
    enabled: true,
    type: 'solid',
    color: '#1e3a5f',
    layout: { padding: 40, cornerRadius: 16 },
  };
  input.webcam = camera;
  const cameraFrame = {
    representedMediaTime: 1,
    generation: 1,
    source: { width: 640, height: 480 },
    placement: camera.placement,
    drawable: { draw: vi.fn() },
  };
  const signal = new AbortController().signal;
  const prepared = await renderer.prepare(input, dimensions, signal);
  try {
    // 1. Settled shrink (t = 1)
    io.order.length = 0;
    io.frame.mockClear();
    io.sceneBackground.mockClear();
    vi.mocked(resources.canvas).mockClear();
    io.sceneBackground.mockImplementation(() => io.order.push('scene-background'));
    const shrinkOut = await renderer.render(prepared, {
      ...frame(),
      sourceTime: 1,
      resultTime: 1,
      camera: cameraFrame,
    });
    expect(resources.canvas).toHaveBeenCalledWith('preview-publication', dimensions.backing);
    expect(io.frame.mock.calls[0]![1].planeOnly).toBe(true);
    expect(io.sceneBackground).toHaveBeenCalledOnce();
    expect(io.sceneBackground.mock.calls[0]![1].canvas).toEqual(dimensions.backing);
    expect(io.order.indexOf('scene')).toBeLessThan(io.order.indexOf('scene-background'));
    expect(io.order.indexOf('scene-background')).toBeLessThan(io.order.indexOf('webcam'));
    shrinkOut.release();

    // 2. Mid-transition shrink -> shift (t = 2.5) and settled shift (t = 3.5)
    for (const time of [2.5, 3.5]) {
      io.order.length = 0;
      io.frame.mockClear();
      io.sceneBackground.mockClear();
      vi.mocked(resources.canvas).mockClear();
      const out = await renderer.render(prepared, {
        ...frame(),
        sourceTime: time,
        resultTime: time,
        camera: cameraFrame,
      });
      expect(resources.canvas).toHaveBeenCalledWith('preview-publication', dimensions.backing);
      expect(io.frame.mock.calls[0]![1].planeOnly).toBe(true);
      expect(io.sceneBackground).toHaveBeenCalledOnce();
      expect(out.context.clip).toHaveBeenCalled();
      expect(io.order.indexOf('scene')).toBeLessThan(io.order.indexOf('scene-background'));
      expect(io.order.indexOf('scene-background')).toBeLessThan(io.order.indexOf('webcam'));
      out.release();
    }

    // 3. Settled overlay (t = 4.5) preserves no-transform fast path
    io.frame.mockClear();
    io.sceneBackground.mockClear();
    vi.mocked(resources.canvas).mockClear();
    const overlayOut = await renderer.render(prepared, {
      ...frame(),
      sourceTime: 4.5,
      resultTime: 4.5,
      camera: cameraFrame,
    });
    expect(resources.canvas).toHaveBeenCalledWith('preview-publication', dimensions.backing, {
      alpha: false,
    });
    expect(io.frame.mock.calls[0]![1].planeOnly).toBeUndefined();
    expect(io.sceneBackground).not.toHaveBeenCalled();
    expect(
      vi.mocked(resources.canvas).mock.calls.some(([role]) => role === 'camera-split-source')
    ).toBe(false);
    overlayOut.release();
  } finally {
    prepared.release();
    renderer.dispose();
  }
  expect(leases.every((lease) => lease.release.mock.calls.length === 1)).toBe(true);
});

it('dissolves stationary full-canvas backgrounds across style transitions during camera split', async () => {
  const { resources, leases } = setup();
  const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
  const camera = createQuickEditWebcam('project-asset:camera', { width: 640, height: 480 }, size);
  camera.split = 'right';
  camera.screenBehavior = 'shrink';
  const input = scene();
  input.webcam = camera;
  const styleA = createQuickEditSourceStyle({
    id: 'style-a',
    placement: { start: 0, end: 2, visualAnchor: anchorReviewVisualSource({ start: 0, end: 2 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'solid',
        color: '#112233',
        layout: { padding: 40, cornerRadius: 12 },
      },
    },
  })!;
  const styleB = createQuickEditSourceStyle({
    id: 'style-b',
    placement: { start: 2, end: 6, visualAnchor: anchorReviewVisualSource({ start: 2, end: 6 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'solid',
        color: '#445566',
        layout: { padding: 40, cornerRadius: 12 },
      },
    },
    enter: { type: 'dissolve', duration: 1 },
  })!;
  input.sourceStyles = projectQuickEditSourceStyles([styleA, styleB], buildReviewTimeMap(6, []), {
    background: input.background,
  });
  const prepared = await renderer.prepare(input, dimensions, new AbortController().signal);
  try {
    io.frame.mockClear();
    io.sceneBackground.mockClear();
    const out = await renderer.render(prepared, {
      ...frame(),
      sourceTime: 2.5,
      resultTime: 2.5,
      camera: {
        representedMediaTime: 2.5,
        generation: 1,
        source: { width: 640, height: 480 },
        placement: camera.placement,
        drawable: { draw: vi.fn() },
      },
    });
    expect(io.frame).toHaveBeenCalledTimes(2);
    expect(io.frame.mock.calls[0]![1].planeOnly).toBe(true);
    expect(io.frame.mock.calls[1]![1].planeOnly).toBe(true);
    expect(io.sceneBackground).toHaveBeenCalledTimes(2);
    expect(io.sceneBackground.mock.calls[0]![1].background.color).toBe('#112233');
    expect(io.sceneBackground.mock.calls[1]![1].background.color).toBe('#445566');
    out.release();
  } finally {
    prepared.release();
    renderer.dispose();
  }
  expect(leases.every((lease) => lease.release.mock.calls.length === 1)).toBe(true);
});

it('keeps shapes and primary-scene graphics inside split foreground across split transitions', async () => {
  const { resources, leases } = setup();
  const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
  const camera = createQuickEditWebcam('project-asset:camera', { width: 640, height: 480 }, size);
  camera.split = 'right';
  camera.screenBehavior = 'shrink';
  camera.positions = [
    {
      id: 't-shift',
      time: 1.7,
      placement: camera.placement,
      split: 'right',
      screenBehavior: 'shift',
      splitFraming: { ratio: '1/2', screenPan: { x: 0.3, y: 0 } },
      transition: { type: 'ease-in-out', duration: 0.6 },
    },
  ];
  const rectShape = { ...createReviewRectangle(0, 6, 0), id: 'shape-rect' };
  const ellipseShape = {
    ...switchReviewShape(createReviewRectangle(0, 6, 1), 'ellipse'),
    id: 'shape-ellipse',
  };
  const lineShape = {
    ...switchReviewShape(createReviewRectangle(0, 6, 2), 'line'),
    id: 'shape-line',
  };
  const arrowShape = {
    ...switchReviewShape(createReviewRectangle(0, 6, 3), 'arrow'),
    id: 'shape-arrow',
  };
  const liveShape = { ...createReviewRectangle(0, 6, 4, true), id: 'shape-live' };
  const parentedTitle = {
    ...createReviewAnnotationTextClip('title-parented', 'Attached', 0, 6, 5),
    parent: shapeParent(rectShape.id, rectShape),
  };
  const contentText = {
    ...createReviewAnnotationTextClip('title-content', 'Content', 0, 6, 6),
    attachment: 'content' as const,
  };
  const input = scene();
  input.webcam = camera;
  input.background = {
    enabled: true,
    type: 'solid',
    color: '#1b2640',
    layout: { padding: 32, cornerRadius: 12 },
  };
  input.annotationEffects = {
    lane: {
      enabled: true,
      instances: [],
      shapeClips: [rectShape, ellipseShape, lineShape, arrowShape, liveShape],
      textClips: [parentedTitle, contentText],
    },
    segments: [],
    snapshots: [],
  };
  const drawGraphicSpy = vi
    .spyOn(annotationGraphics, 'drawReviewGraphic')
    .mockImplementation((_ctx, clip) => {
      io.order.push(`graphic:${clip.id}`);
    });
  io.frame.mockImplementation((_context, request) => {
    io.order.push('scene');
    request.drawOverlays(null);
  });
  io.sceneBackground.mockImplementation(() => {
    io.order.push('scene-background');
  });
  io.webcam.mockImplementation(() => {
    io.order.push('webcam');
  });
  const cameraFrame = {
    representedMediaTime: 1,
    generation: 1,
    source: { width: 640, height: 480 },
    placement: camera.placement,
    drawable: { draw: vi.fn() },
  };
  const prepared = await renderer.prepare(input, dimensions, new AbortController().signal);
  try {
    // 1. Settled shrink (t = 1), mid-transition shrink -> shift (t = 2.0), settled shift (t = 3.0):
    //    all shape kinds + parented title stay inside drawReviewSceneOverlays (before split background).
    const midScreen = quickEditWebcamScreenPlacementAt(camera, 2.0, 2.0)!;
    expect(midScreen.width).toBeGreaterThan(0.49);
    expect(midScreen.width).toBeLessThan(1);
    expect(midScreen.clip).toBeDefined();
    for (const t of [1, 2.0, 3.0]) {
      io.order.length = 0;
      io.overlays.mockClear();
      drawGraphicSpy.mockClear();
      const out = await renderer.render(prepared, {
        ...frame(),
        sourceTime: t,
        resultTime: t,
        camera: { ...cameraFrame, representedMediaTime: t },
      });
      expect(io.overlays).toHaveBeenCalledOnce();
      const overlayArgs = io.overlays.mock.calls[0]![0];
      expect(overlayArgs.annotationText.includeViewport).toBe(true);
      expect(overlayArgs.annotationText.clips.map((c: { id: string }) => c.id)).toEqual(
        expect.arrayContaining([
          'shape-rect',
          'shape-ellipse',
          'shape-line',
          'shape-arrow',
          'shape-live',
          'title-parented',
          'title-content',
        ])
      );
      expect(drawGraphicSpy).not.toHaveBeenCalled();
      expect(io.order.indexOf('scene')).toBeLessThan(io.order.indexOf('scene-background'));
      expect(io.order.indexOf('scene-background')).toBeLessThan(io.order.indexOf('webcam'));
      out.release();
    }

    // 2. Simultaneous style dissolve + shrink split: deferred graphics paint BEFORE split composition.
    const segments = buildReviewTimeMap(6, []);
    const styleDissolve = createQuickEditSourceStyle({
      id: 'style-dissolve-split',
      placement: { start: 1, end: 5, visualAnchor: anchorReviewVisualSource({ start: 1, end: 5 }) },
      appearance: {
        background: {
          enabled: true,
          type: 'solid',
          color: '#223344',
          layout: { padding: 32, cornerRadius: 12 },
        },
      },
      enter: { type: 'dissolve', duration: 1 },
    })!;
    const dissolveScene = {
      ...input,
      sourceStyles: projectQuickEditSourceStyles([styleDissolve], segments, {
        background: input.background,
      }),
    };
    const dissolvePrepared = await renderer.prepare(
      dissolveScene,
      dimensions,
      new AbortController().signal
    );
    try {
      io.order.length = 0;
      io.overlays.mockClear();
      drawGraphicSpy.mockClear();
      const out = await renderer.render(dissolvePrepared, {
        ...frame(),
        sourceTime: 1.25,
        resultTime: 1.25,
        camera: { ...cameraFrame, representedMediaTime: 1.25 },
      });
      expect(io.overlays).toHaveBeenCalledTimes(2);
      expect(io.overlays.mock.calls[0]![0].annotationText.includeViewport).toBe(false);
      expect(io.overlays.mock.calls[1]![0].annotationText.includeViewport).toBe(false);
      expect(io.order.indexOf('graphic:shape-arrow')).toBeGreaterThan(-1);
      expect(io.order.indexOf('graphic:title-parented')).toBeGreaterThan(-1);
      expect(io.order.indexOf('graphic:shape-arrow')).toBeLessThan(
        io.order.indexOf('scene-background')
      );
      expect(io.order.indexOf('graphic:title-parented')).toBeLessThan(
        io.order.indexOf('scene-background')
      );
      out.release();
    } finally {
      dissolvePrepared.release();
    }

    // 3. Simultaneous style fade-black + shrink split: deferred graphics paint AFTER fade, scaled by split.
    const styleFade = createQuickEditSourceStyle({
      id: 'style-fade-split',
      placement: { start: 1, end: 5, visualAnchor: anchorReviewVisualSource({ start: 1, end: 5 }) },
      appearance: {
        background: {
          enabled: true,
          type: 'solid',
          color: '#334455',
          layout: { padding: 32, cornerRadius: 12 },
        },
      },
      enter: { type: 'fade-black', duration: 1, color: '#000000' },
    })!;
    const fadeScene = {
      ...input,
      sourceStyles: projectQuickEditSourceStyles([styleFade], segments, {
        background: input.background,
      }),
    };
    const fadePrepared = await renderer.prepare(
      fadeScene,
      dimensions,
      new AbortController().signal
    );
    try {
      io.order.length = 0;
      drawGraphicSpy.mockClear();
      const out = await renderer.render(fadePrepared, {
        ...frame(),
        sourceTime: 1.25,
        resultTime: 1.25,
        camera: { ...cameraFrame, representedMediaTime: 1.25 },
      });
      expect(io.order.indexOf('scene-background')).toBeLessThan(
        io.order.indexOf('graphic:shape-arrow')
      );
      expect(io.order.indexOf('scene-background')).toBeLessThan(
        io.order.indexOf('graphic:title-parented')
      );
      expect(io.order.indexOf('graphic:shape-arrow')).toBeLessThan(io.order.indexOf('webcam'));
      expect(io.order.indexOf('graphic:title-parented')).toBeLessThan(io.order.indexOf('webcam'));
      const expectedScreen = quickEditWebcamScreenPlacementAt(camera, 1.25, 1.25)!;
      expect(out.context.translate).toHaveBeenCalledWith(
        expectedScreen.x * dimensions.backing.width,
        expectedScreen.y * dimensions.backing.height
      );
      expect(out.context.scale).toHaveBeenCalledWith(expectedScreen.width, expectedScreen.height);
      out.release();
    } finally {
      fadePrepared.release();
    }
  } finally {
    drawGraphicSpy.mockRestore();
    prepared.release();
    renderer.dispose();
  }
  expect(leases.every((lease) => lease.release.mock.calls.length === 1)).toBe(true);
});

it('interpolates transparent split dissolve foregrounds in premultiplied alpha for cut and style', async () => {
  type Pixel = [number, number, number, number];
  const surfaces = new WeakMap<
    HTMLCanvasElement,
    { width: number; height: number; pixels: Pixel[] }
  >();
  const parseHex = (color: string): Pixel => [
    parseInt(color.slice(1, 3), 16) / 255,
    parseInt(color.slice(3, 5), 16) / 255,
    parseInt(color.slice(5, 7), 16) / 255,
    1,
  ];
  const blendPixel = (dst: Pixel, src: Pixel, op: string, alpha: number): Pixel => {
    if (op === 'copy') return [src[0] * alpha, src[1] * alpha, src[2] * alpha, src[3] * alpha];
    const sr = src[0] * alpha;
    const sg = src[1] * alpha;
    const sb = src[2] * alpha;
    const sa = src[3] * alpha;
    if (op === 'destination-in') return [dst[0] * sa, dst[1] * sa, dst[2] * sa, dst[3] * sa];
    if (op === 'lighter') {
      return [
        Math.min(1, dst[0] + sr),
        Math.min(1, dst[1] + sg),
        Math.min(1, dst[2] + sb),
        Math.min(1, dst[3] + sa),
      ];
    }
    const inv = 1 - sa;
    return [sr + dst[0] * inv, sg + dst[1] * inv, sb + dst[2] * inv, sa + dst[3] * inv];
  };
  const smallDims = { canonical: size, backing: { width: 16, height: 4 } };
  const leases: { release: ReturnType<typeof vi.fn>; ops: string[] }[] = [];
  const resources: RenderResources = {
    canvas: vi.fn((_role, bounds) => {
      const { width, height } = bounds;
      const pixels: Pixel[] = Array.from({ length: width * height }, () => [0, 0, 0, 0]);
      const canvas = Object.defineProperty({ width, height }, 'ownerDocument', {
        value: document,
        configurable: true,
      }) as unknown as HTMLCanvasElement;
      surfaces.set(canvas, { width, height, pixels });
      const ops: string[] = [];
      const stack: { alpha: number; op: string; fill: string }[] = [];
      let state = { alpha: 1, op: 'source-over', fill: '#000000' };
      const context = Object.defineProperty(
        {
          get globalAlpha() {
            return state.alpha;
          },
          set globalAlpha(value: number) {
            state.alpha = value;
          },
          get globalCompositeOperation() {
            return state.op;
          },
          set globalCompositeOperation(value: string) {
            state.op = value;
          },
          get fillStyle() {
            return state.fill;
          },
          set fillStyle(value: string) {
            state.fill = value;
          },
          save: () => stack.push({ ...state }),
          restore: () => {
            state = stack.pop() ?? state;
          },
          setTransform: vi.fn(),
          scale: vi.fn(),
          translate: vi.fn(),
          beginPath: vi.fn(),
          rect: vi.fn(),
          clip: vi.fn(),
          clearRect: (x: number, y: number, w: number, h: number) => {
            for (
              let py = Math.max(0, Math.floor(y));
              py < Math.min(height, Math.ceil(y + h));
              py++
            ) {
              for (
                let px = Math.max(0, Math.floor(x));
                px < Math.min(width, Math.ceil(x + w));
                px++
              ) {
                pixels[py * width + px] = [0, 0, 0, 0];
              }
            }
          },
          fillRect: (x: number, y: number, w: number, h: number) => {
            ops.push(state.op);
            const src = parseHex(state.fill);
            for (
              let py = Math.max(0, Math.floor(y));
              py < Math.min(height, Math.ceil(y + h));
              py++
            ) {
              for (
                let px = Math.max(0, Math.floor(x));
                px < Math.min(width, Math.ceil(x + w));
                px++
              ) {
                const idx = py * width + px;
                pixels[idx] = blendPixel(pixels[idx]!, src, state.op, state.alpha);
              }
            }
          },
          drawImage: (source: HTMLCanvasElement, dx = 0, dy = 0, dw?: number, dh?: number) => {
            ops.push(state.op);
            const src = surfaces.get(source);
            if (!src) return;
            const targetW = dw ?? src.width;
            const targetH = dh ?? src.height;
            if (targetW <= 0 || targetH <= 0) return;
            const x0 = Math.max(0, Math.floor(dx));
            const y0 = Math.max(0, Math.floor(dy));
            const x1 = Math.min(width, Math.ceil(dx + targetW));
            const y1 = Math.min(height, Math.ceil(dy + targetH));
            for (let py = y0; py < y1; py++) {
              const sy = Math.floor(((py + 0.5 - dy) / targetH) * src.height);
              for (let px = x0; px < x1; px++) {
                const sx = Math.floor(((px + 0.5 - dx) / targetW) * src.width);
                const srcPixel: Pixel =
                  sx >= 0 && sx < src.width && sy >= 0 && sy < src.height
                    ? src.pixels[sy * src.width + sx]!
                    : [0, 0, 0, 0];
                const idx = py * width + px;
                pixels[idx] = blendPixel(pixels[idx]!, srcPixel, state.op, state.alpha);
              }
            }
          },
        },
        'canvas',
        { value: canvas, configurable: true }
      ) as unknown as CanvasRenderingContext2D;
      const release = vi.fn();
      leases.push({ release, ops });
      return { canvas, context, release };
    }),
    bytes: vi.fn(() => ({ release: vi.fn() })),
  };
  const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
  const camera = createQuickEditWebcam('project-asset:camera', { width: 640, height: 480 }, size);
  camera.split = 'right';
  camera.screenBehavior = 'shrink';
  const cameraFrame = {
    representedMediaTime: 2,
    generation: 1,
    source: { width: 640, height: 480 },
    placement: camera.placement,
    drawable: { draw: vi.fn() },
  };
  const bgColor = '#142850';
  const bgPixel = parseHex(bgColor);
  const expectPixel = (actual: Pixel, expected: Pixel) => {
    for (let c = 0; c < 4; c++) expect(actual[c]).toBeCloseTo(expected[c]!, 4);
  };
  let drawSide = 0;
  io.frame.mockImplementation((ctx: CanvasRenderingContext2D) => {
    const side = drawSide++ % 2;
    if (side === 0) {
      // Outgoing-only x=[0..4), overlap x=[4..8), transparent x=[8..16)
      ctx.fillStyle = '#ff0000';
      ctx.fillRect(0, 0, 8, 4);
    } else {
      // Transparent x=[0..4), overlap x=[4..8), incoming-only x=[8..12)
      ctx.fillStyle = '#0000ff';
      ctx.fillRect(4, 0, 4, 4);
      ctx.fillStyle = '#00ff00';
      ctx.fillRect(8, 0, 4, 4);
    }
  });
  io.sceneBackground.mockImplementation((ctx: CanvasRenderingContext2D) => {
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, 16, 4);
  });

  const input = {
    ...scene(),
    webcam: camera,
    background: {
      enabled: true as const,
      type: 'solid' as const,
      color: bgColor,
      layout: { padding: 40, cornerRadius: 8 },
    },
  };
  const cutPrepared = await renderer.prepare(input, smallDims, new AbortController().signal);
  const cutPlan = {
    id: 'cut-dissolve',
    type: 'dissolve' as const,
    seam: 2,
    before: 0.5,
    after: 0.5,
    left: { start: 0, end: 2 },
    right: { start: 4, end: 6 },
  };
  const left = { timestamp: 1.9, draw: vi.fn(), close: vi.fn() };
  const right = { timestamp: 4, draw: vi.fn(), close: vi.fn() };
  const screen = quickEditWebcamScreenPlacementAt(camera, 2, 2)!;
  const sampleX = (srcX: number) =>
    Math.floor(
      screen.x * smallDims.backing.width +
        (srcX / smallDims.backing.width) * (screen.width * smallDims.backing.width)
    );
  const sampleY = Math.floor((screen.y + screen.height / 2) * smallDims.backing.height);

  try {
    for (const progress of [0, 0.5, 1] as const) {
      drawSide = 0;
      const out = await renderer.render(cutPrepared, {
        ...frame(),
        sourceTime: 1.8,
        resultTime: 1.8,
        source: { timestamp: 1.8, backing: smallDims.backing, draw: vi.fn() },
        camera: cameraFrame,
        transition: {
          blend: { plan: cutPlan, incoming: progress, beforeSeam: true, black: 0 },
          frames: { left, right },
        },
      });
      const buf = surfaces.get(out.canvas)!;
      const outWeight = 1 - progress;
      const inWeight = progress;
      const outgoingOnly = buf.pixels[sampleY * smallDims.backing.width + sampleX(2)]!;
      const overlap = buf.pixels[sampleY * smallDims.backing.width + sampleX(6)]!;
      const incomingOnly = buf.pixels[sampleY * smallDims.backing.width + sampleX(10)]!;
      expectPixel(outgoingOnly, [
        outWeight + bgPixel[0] * inWeight,
        bgPixel[1] * inWeight,
        bgPixel[2] * inWeight,
        1,
      ]);
      expectPixel(overlap, [outWeight, 0, inWeight, 1]);
      expectPixel(incomingOnly, [
        bgPixel[0] * outWeight,
        inWeight + bgPixel[1] * outWeight,
        bgPixel[2] * outWeight,
        1,
      ]);
      out.release();
    }

    // Style dissolve at midpoint (p = 0.5) uses the same weighted premultiplied foreground blend.
    const styleA = createQuickEditSourceStyle({
      id: 'style-a',
      placement: { start: 0, end: 2, visualAnchor: anchorReviewVisualSource({ start: 0, end: 2 }) },
      appearance: {
        background: {
          enabled: true,
          type: 'solid',
          color: bgColor,
          layout: { padding: 16, cornerRadius: 8 },
        },
      },
    })!;
    const styleB = createQuickEditSourceStyle({
      id: 'style-b',
      placement: { start: 2, end: 6, visualAnchor: anchorReviewVisualSource({ start: 2, end: 6 }) },
      appearance: {
        background: {
          enabled: true,
          type: 'solid',
          color: bgColor,
          layout: { padding: 48, cornerRadius: 8 },
        },
      },
      enter: { type: 'dissolve', duration: 1 },
    })!;
    const stylePrepared = await renderer.prepare(
      {
        ...input,
        sourceStyles: projectQuickEditSourceStyles([styleA, styleB], buildReviewTimeMap(6, []), {
          background: input.background,
        }),
      },
      smallDims,
      new AbortController().signal
    );
    try {
      drawSide = 0;
      const out = await renderer.render(stylePrepared, {
        ...frame(),
        sourceTime: 2.5,
        resultTime: 2.5,
        source: { timestamp: 2.5, backing: smallDims.backing, draw: vi.fn() },
        camera: cameraFrame,
      });
      const buf = surfaces.get(out.canvas)!;
      expectPixel(buf.pixels[sampleY * smallDims.backing.width + sampleX(2)]!, [
        0.5 + bgPixel[0] * 0.5,
        bgPixel[1] * 0.5,
        bgPixel[2] * 0.5,
        1,
      ]);
      expectPixel(buf.pixels[sampleY * smallDims.backing.width + sampleX(10)]!, [
        bgPixel[0] * 0.5,
        0.5 + bgPixel[1] * 0.5,
        bgPixel[2] * 0.5,
        1,
      ]);
      out.release();
    } finally {
      stylePrepared.release();
    }

    // Ordinary non-split dissolve keeps opaque source-over fast path without destination-in/lighter.
    const ordinaryPrepared = await renderer.prepare(
      { ...scene(), background: input.background },
      smallDims,
      new AbortController().signal
    );
    try {
      const leaseCountBefore = leases.length;
      drawSide = 0;
      const out = await renderer.render(ordinaryPrepared, {
        ...frame(),
        sourceTime: 1.8,
        resultTime: 1.8,
        source: { timestamp: 1.8, backing: smallDims.backing, draw: vi.fn() },
        transition: {
          blend: { plan: cutPlan, incoming: 0.5, beforeSeam: true, black: 0 },
          frames: { left, right },
        },
      });
      const newLeases = leases.slice(leaseCountBefore);
      expect(newLeases.some((entry) => entry.ops.includes('destination-in'))).toBe(false);
      expect(newLeases.some((entry) => entry.ops.includes('lighter'))).toBe(false);
      out.release();
    } finally {
      ordinaryPrepared.release();
    }
  } finally {
    cutPrepared.release();
    renderer.dispose();
  }
  expect(leases.every((lease) => lease.release.mock.calls.length === 1)).toBe(true);
});

it('runs authored GL transition on stationary split backgrounds for cut and style at midpoint', async () => {
  type Pixel = [number, number, number, number];
  const surfaces = new WeakMap<
    HTMLCanvasElement,
    { width: number; height: number; pixels: Pixel[] }
  >();
  const parseHex = (color: string): Pixel => [
    parseInt(color.slice(1, 3), 16) / 255,
    parseInt(color.slice(3, 5), 16) / 255,
    parseInt(color.slice(5, 7), 16) / 255,
    1,
  ];
  const smallDims = { canonical: size, backing: { width: 8, height: 2 } };
  const glPixels: Pixel[] = Array.from({ length: 16 }, () => [0, 0, 0, 0]);
  const glCanvas = {
    width: 8,
    height: 2,
    getContext: vi.fn(() => ({
      getExtension: () => ({ loseContext: vi.fn() }),
    })),
  } as unknown as HTMLCanvasElement;
  surfaces.set(glCanvas, { width: 8, height: 2, pixels: glPixels });
  vi.stubGlobal('document', {
    fonts: { ready: Promise.resolve(), load: vi.fn(async () => [{ status: 'loaded' }]) },
    createElement: vi.fn(() => glCanvas),
  });
  const glCalls: {
    selectionName: string;
    progress: number;
    from: HTMLCanvasElement;
    to: HTMLCanvasElement;
  }[] = [];
  let failNextGl = false;
  const glRender = vi.fn(
    async (req: {
      selection: { name: string };
      progress: number;
      from: HTMLCanvasElement;
      to: HTMLCanvasElement;
    }) => {
      glCalls.push({
        selectionName: req.selection.name,
        progress: req.progress,
        from: req.from,
        to: req.to,
      });
      if (failNextGl) {
        failNextGl = false;
        throw new DOMException('Aborted', 'AbortError');
      }
      const fromBuf = surfaces.get(req.from)!;
      const toBuf = surfaces.get(req.to)!;
      const splitCol = Math.round(fromBuf.width * req.progress);
      for (let py = 0; py < fromBuf.height; py++) {
        for (let px = 0; px < fromBuf.width; px++) {
          const idx = py * fromBuf.width + px;
          // Wipe: left columns keep outgoing pixels, right columns show incoming pixels.
          glPixels[idx] = px < splitCol ? [...fromBuf.pixels[idx]!] : [...toBuf.pixels[idx]!];
        }
      }
    }
  );
  io.gl.mockImplementation(() => ({
    render: glRender,
    dispose: vi.fn(async () => {}),
  }));
  const leases: { release: ReturnType<typeof vi.fn> }[] = [];
  const resources: RenderResources = {
    canvas: vi.fn((_role, bounds) => {
      const { width, height } = bounds;
      const pixels: Pixel[] = Array.from({ length: width * height }, () => [0, 0, 0, 0]);
      const canvas = Object.defineProperty({ width, height }, 'ownerDocument', {
        value: document,
        configurable: true,
      }) as unknown as HTMLCanvasElement;
      surfaces.set(canvas, { width, height, pixels });
      const stack: { alpha: number; op: string; fill: string }[] = [];
      let state = { alpha: 1, op: 'source-over', fill: '#000000' };
      const context = Object.defineProperty(
        {
          get globalAlpha() {
            return state.alpha;
          },
          set globalAlpha(value: number) {
            state.alpha = value;
          },
          get globalCompositeOperation() {
            return state.op;
          },
          set globalCompositeOperation(value: string) {
            state.op = value;
          },
          get fillStyle() {
            return state.fill;
          },
          set fillStyle(value: string) {
            state.fill = value;
          },
          save: () => stack.push({ ...state }),
          restore: () => {
            state = stack.pop() ?? state;
          },
          setTransform: vi.fn(),
          scale: vi.fn(),
          translate: vi.fn(),
          beginPath: vi.fn(),
          rect: vi.fn(),
          clip: vi.fn(),
          clearRect: () => {
            for (let i = 0; i < pixels.length; i++) pixels[i] = [0, 0, 0, 0];
          },
          fillRect: (x: number, y: number, w: number, h: number) => {
            const src = parseHex(state.fill);
            for (
              let py = Math.max(0, Math.floor(y));
              py < Math.min(height, Math.ceil(y + h));
              py++
            ) {
              for (
                let px = Math.max(0, Math.floor(x));
                px < Math.min(width, Math.ceil(x + w));
                px++
              ) {
                pixels[py * width + px] = [...src];
              }
            }
          },
          drawImage: (source: HTMLCanvasElement, dx = 0, dy = 0, dw?: number, dh?: number) => {
            const src = surfaces.get(source);
            if (!src) return;
            const targetW = dw ?? src.width;
            const targetH = dh ?? src.height;
            if (targetW <= 0 || targetH <= 0) return;
            for (
              let py = Math.max(0, Math.floor(dy));
              py < Math.min(height, Math.ceil(dy + targetH));
              py++
            ) {
              const sy = Math.floor(((py + 0.5 - dy) / targetH) * src.height);
              for (
                let px = Math.max(0, Math.floor(dx));
                px < Math.min(width, Math.ceil(dx + targetW));
                px++
              ) {
                const sx = Math.floor(((px + 0.5 - dx) / targetW) * src.width);
                const p: Pixel =
                  sx >= 0 && sx < src.width && sy >= 0 && sy < src.height
                    ? src.pixels[sy * src.width + sx]!
                    : [0, 0, 0, 0];
                const idx = py * width + px;
                if (state.op === 'copy') {
                  pixels[idx] = [...p];
                } else {
                  const sa = p[3] * state.alpha;
                  const inv = 1 - sa;
                  const dst = pixels[idx]!;
                  pixels[idx] = [
                    p[0] * state.alpha + dst[0] * inv,
                    p[1] * state.alpha + dst[1] * inv,
                    p[2] * state.alpha + dst[2] * inv,
                    sa + dst[3] * inv,
                  ];
                }
              }
            }
          },
        },
        'canvas',
        { value: canvas, configurable: true }
      ) as unknown as CanvasRenderingContext2D;
      const release = vi.fn();
      leases.push({ release });
      return { canvas, context, release };
    }),
    bytes: vi.fn(() => ({ release: vi.fn() })),
  };
  const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
  const camera = createQuickEditWebcam('project-asset:camera', { width: 640, height: 480 }, size);
  camera.split = 'right';
  camera.screenBehavior = 'shrink';
  const cameraFrame = {
    representedMediaTime: 2.5,
    generation: 1,
    source: { width: 640, height: 480 },
    placement: camera.placement,
    drawable: { draw: vi.fn() },
  };
  const selection = createGlTransitionSelection('BowTie')!;
  const leftColor = '#112233';
  const rightColor = '#445566';
  const expectPixel = (actual: Pixel, expected: Pixel) => {
    for (let c = 0; c < 4; c++) expect(actual[c]).toBeCloseTo(expected[c]!, 4);
  };
  // Keep foreground transparent so stationary background pixels are directly observable across full width.
  io.frame.mockImplementation(() => {});
  io.sceneBackground.mockImplementation(
    (ctx: CanvasRenderingContext2D, req: { background: { color?: string } }) => {
      ctx.fillStyle = req.background.color ?? '#000000';
      ctx.fillRect(0, 0, 8, 2);
    }
  );
  const styleA = createQuickEditSourceStyle({
    id: 'style-gl-a',
    placement: { start: 0, end: 2, visualAnchor: anchorReviewVisualSource({ start: 0, end: 2 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'solid',
        color: leftColor,
        layout: { padding: 40, cornerRadius: 12 },
      },
    },
  })!;
  const styleB = createQuickEditSourceStyle({
    id: 'style-gl-b',
    placement: { start: 2, end: 6, visualAnchor: anchorReviewVisualSource({ start: 2, end: 6 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'solid',
        color: rightColor,
        layout: { padding: 40, cornerRadius: 12 },
      },
    },
    enter: { type: 'gl', selection, easing: 'LINEAR', duration: 1 },
  })!;
  const styleScene = {
    ...scene(),
    webcam: camera,
    sourceStyles: projectQuickEditSourceStyles([styleA, styleB], buildReviewTimeMap(6, []), {
      background: scene().background,
    }),
  };
  let stylePrepared: Awaited<ReturnType<typeof renderer.prepare>> | undefined =
    await renderer.prepare(styleScene, smallDims, new AbortController().signal);
  const cutScene = {
    ...scene(),
    webcam: camera,
    background: {
      enabled: true as const,
      type: 'solid' as const,
      color: leftColor,
      layout: { padding: 40, cornerRadius: 12 },
    },
    sourceStyles: projectQuickEditSourceStyles(
      [
        createQuickEditSourceStyle({
          id: 'style-cut-right',
          placement: {
            start: 2,
            end: 6,
            visualAnchor: anchorReviewVisualSource({ start: 2, end: 6 }),
          },
          appearance: {
            background: {
              enabled: true,
              type: 'solid',
              color: rightColor,
              layout: { padding: 40, cornerRadius: 12 },
            },
          },
        })!,
      ],
      buildReviewTimeMap(6, []),
      { background: scene().background }
    ),
  };
  let cutPrepared: Awaited<ReturnType<typeof renderer.prepare>> | undefined;

  try {
    // 1. Style GL at midpoint (progress = 0.5): foreground AND stationary background use authored GL.
    glCalls.length = 0;
    const styleOut = await renderer.render(stylePrepared, {
      ...frame(),
      sourceTime: 2.5,
      resultTime: 2.5,
      source: { timestamp: 2.5, backing: smallDims.backing, draw: vi.fn() },
      camera: cameraFrame,
    });
    expect(glCalls).toHaveLength(2);
    expect(glCalls.map((c) => [c.selectionName, c.progress])).toEqual([
      [selection.name, 0.5],
      [selection.name, 0.5],
    ]);
    const styleBuf = surfaces.get(styleOut.canvas)!;
    // Left half has outgoing solid background, right half has incoming solid background (authored wipe).
    expectPixel(styleBuf.pixels[0]!, parseHex(leftColor));
    expectPixel(styleBuf.pixels[7]!, parseHex(rightColor));
    styleOut.release();

    // 2. Background GL failure/abort releases both bgScratch and camera-split-source leases.
    glCalls.length = 0;
    let calls = 0;
    glRender.mockImplementationOnce(async () => {
      calls++;
    });
    failNextGl = true;
    await expect(
      renderer.render(stylePrepared, {
        ...frame(),
        sourceTime: 2.5,
        resultTime: 2.5,
        source: { timestamp: 2.5, backing: smallDims.backing, draw: vi.fn() },
        camera: cameraFrame,
      })
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls).toBe(1);
    stylePrepared.release();
    stylePrepared = undefined;

    // 3. Cut GL at midpoint (progress = 0.5): foreground AND stationary background use authored GL.
    cutPrepared = await renderer.prepare(cutScene, smallDims, new AbortController().signal);
    glCalls.length = 0;
    const cutGlPlan = {
      id: 'cut-gl',
      type: 'gl' as const,
      selection,
      easing: 'LINEAR' as const,
      seam: 2,
      before: 0.5,
      after: 0.5,
      left: { start: 0, end: 2 },
      right: { start: 4, end: 6 },
    };
    const left = { timestamp: 1.9, draw: vi.fn(), close: vi.fn() };
    const right = { timestamp: 4, draw: vi.fn(), close: vi.fn() };
    const cutOut = await renderer.render(cutPrepared, {
      ...frame(),
      sourceTime: 1.75,
      resultTime: 1.75,
      source: { timestamp: 1.75, backing: smallDims.backing, draw: vi.fn() },
      camera: cameraFrame,
      transition: {
        blend: { plan: cutGlPlan, incoming: 0.5, beforeSeam: true, black: 0 },
        frames: { left, right },
      },
    });
    expect(glCalls).toHaveLength(2);
    expect(glCalls.map((c) => [c.selectionName, c.progress])).toEqual([
      [selection.name, 0.5],
      [selection.name, 0.5],
    ]);
    const cutBuf = surfaces.get(cutOut.canvas)!;
    expectPixel(cutBuf.pixels[0]!, parseHex(leftColor));
    expectPixel(cutBuf.pixels[7]!, parseHex(rightColor));
    cutOut.release();
  } finally {
    stylePrepared?.release();
    cutPrepared?.release();
    renderer.dispose();
  }
  expect(leases.every((lease) => lease.release.mock.calls.length === 1)).toBe(true);
});
