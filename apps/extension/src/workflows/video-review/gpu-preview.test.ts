import * as sceneBuilder from './gpu-preview-scene';
import { gpuPreviewTextureBytes } from '../../features/video/composition/canvas/gpu-preview-plan';
import { createSourceImageFilter } from '../../features/image-filters/contract';
import { createGlTransitionSelection } from '../../features/video/project/transition/gl-catalog';
import { REVIEW_CLICK_DEFAULT } from '../../features/video/review/advanced/click-animation';
import * as sourceSampling from './export-source-sampling';
import { planReviewExportSource } from './export-source-plan';
import { afterEach, expect, it, vi } from 'vitest';
import {
  createReviewGpuPreview,
  reviewGpuPreviewConcurrency,
  ReviewGpuPreviewOverlapError,
} from './gpu-preview';
import type { createReviewBackgroundPainter } from './scene-background';
import {
  reviewPresentedGeometry,
  reviewPresentedStageProjection,
  reviewGpuPreviewAllocation,
} from './gpu-preview-geometry';
import {
  GpuPreviewDeviceError,
  type GpuPreviewGroup,
  type GpuPreviewLayer,
  type GpuPreviewRenderer,
} from '../../features/video/composition/canvas/gpu-preview';
import { projectQuickEditPoint } from '../../features/video/composition/motion/spatial-geometry';
import type { RenderResources } from '../../features/video/composition/canvas/render-resources';
import { PreviewRenderResourceError } from './preview-render-resources';
import type { PreviewScene } from './preview-scene';
import * as gpuLayers from './gpu-preview-layers';
import {
  computeQuickEditSpatialRasterLayout,
  computeQuickEditWindowTransform,
} from '../../features/video/review/advanced/scene';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { planReviewPresentationSequence } from '../../features/video/review/presentation-sequence';
import { createNeutralPresentationSettings } from '../../features/video/review/advanced/presentation';
import { createQuickEditWatermark } from '../../features/video/project/scene/watermark';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import {
  createQuickEditBorder,
  createQuickEditSpotlight,
} from '../../features/video/project/scene/focus-appearance';
import { createCanvasComment } from '../../features/video/review/comments';
import { REVIEW_KEY_DEFAULT } from '../../features/video/project/action-feedback/key-animation';
import * as borderDrawing from '../../features/video/composition/draw/border';
import * as mediaShadow from '../../features/video/composition/draw/media-shadow';
import { updateQuickEditBackground } from '../../features/video/review/advanced/background';
import {
  evaluateSceneBackgroundMotion,
  sceneBackgroundDriftRect,
} from '../../features/video/project/scene/background-motion';
import { cameraSplitScreenInverse } from '../../features/video/composition/camera-split';
import {
  createQuickEditWebcam,
  quickEditWebcamScreenPlacementAt,
} from '../../features/video/review/advanced/webcam';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import {
  createReviewRectangle,
  switchReviewShape,
} from '../../features/video/review/annotation-effects/shape';
import { shapeParent } from '../../features/video/project/motion/shape-parent';
import * as annotationText from '../../features/video/composition/draw/annotation-text';
import * as preparedText from './prepared-annotation-text';
import {
  createQuickEditSourceStyle,
  projectQuickEditSourceStyles,
  resolveQuickEditSourceStyleAppearance,
} from '../../features/video/review/advanced/source-style';
import { reviewPreviewHeaderKeyForAppearance } from './preview-source-style';
import { reviewCutTransitionAt } from '../../features/video/review/cuts';
import { anchorReviewVisualSource } from '../../features/video/review/visual-anchor';

const io = vi.hoisted(() => ({
  create: vi.fn(),
  render: vi.fn(),
  dispose: vi.fn(),
  createPainter: vi.fn(),
}));
vi.mock('../../features/video/composition/canvas/gpu-preview', async (original) => ({
  ...(await original<typeof import('../../features/video/composition/canvas/gpu-preview')>()),
  createGpuPreviewRenderer: io.create,
}));
vi.mock('./scene-background', async (original) => ({
  ...(await original<typeof import('./scene-background')>()),
  createReviewBackgroundPainter: io.createPainter,
}));
afterEach(() => vi.clearAllMocks());
const scene: PreviewScene = {
  source: { width: 640, height: 360 },
  background: { enabled: false },
  zoomRegions: [],
  comments: [],
  keys: [],
  clicks: [],
};
const dimensions = { canonical: { width: 640, height: 360 }, backing: { width: 320, height: 180 } };

function fixture(maximumInFlight: 1 | 2 = 1, preparedScene = false, managedScenePrograms = false) {
  const released = vi.fn();
  const ctx = () => ({
    translate: vi.fn(),
    arc: vi.fn(),
    ellipse: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    closePath: vi.fn(),
    stroke: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    fill: vi.fn(),
    fillRect: vi.fn(),
    measureText: (text: string) => ({ width: text.length * 12 }),
    rotate: vi.fn(),
    fillText: vi.fn(),
    strokeText: vi.fn(),
    clearRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    scale: vi.fn(),
    drawImage: vi.fn(),
  });
  const allocate = vi.fn((_role: string, size: { width: number; height: number }) => ({
    canvas: { ...size },
    context: ctx(),
    release: released,
  }));
  const resources = {
    canvas: allocate,
    bytes: vi.fn(() => ({ release: vi.fn() })),
  } as unknown as RenderResources;
  const bitmap = { close: vi.fn() };
  const painter = {
    draw: vi.fn(
      (
        _context: CanvasRenderingContext2D,
        _paint: Parameters<ReturnType<typeof createReviewBackgroundPainter>['draw']>[1]
      ) => {}
    ),
    dispose: vi.fn(),
    retainedCacheSize: null,
  };
  const painters: (typeof painter)[] = [];
  io.createPainter.mockImplementation(() => {
    const owned = { ...painter, draw: vi.fn(painter.draw), dispose: vi.fn() };
    painters.push(owned);
    return owned;
  });
  io.render.mockResolvedValue(bitmap);
  io.create.mockResolvedValue({ render: io.render, dispose: io.dispose, allocatedBytes: 0 });
  const owner = createReviewGpuPreview({
    resources,
    reserve: resources.bytes.bind(null, 'gpu'),
    maximumInFlight,
    preparedScene,
    managedScenePrograms,
  });
  const frame = { close: vi.fn(), copyTo: vi.fn() } as unknown as VideoFrame;
  const context = ctx();
  const input = {
    scene,
    dimensions,
    geometry: reviewPresentedGeometry(scene, dimensions, 2),
    frame,
    sourceTime: 2,
    context: context as unknown as CanvasRenderingContext2D,
    header: null,
    image: null,
    painter,
    captions: null,
    signal: new AbortController().signal,
  };
  return {
    owner,
    input,
    bitmap,
    frame,
    context,
    allocate,
    released,
    resources,
    painters,
    canvasContext: ctx,
  };
}

it.each(['scene', 'dispose', 'device'] as const)(
  'retains shared artwork until both requests retire after %s',
  async (reason) => {
    const f = fixture(2);
    const first = Promise.withResolvers<typeof f.bitmap>();
    const second = Promise.withResolvers<typeof f.bitmap>();
    const entered = Promise.withResolvers<void>();
    io.render
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => {
        entered.resolve();
        return second.promise;
      });
    const a = f.owner.render(f.input);
    const b = f.owner.render({
      ...f.input,
      context: { drawImage: vi.fn() } as unknown as CanvasRenderingContext2D,
    });
    await entered.promise;
    expect(io.create).toHaveBeenCalledWith(expect.objectContaining({ maximumInFlight: 2 }));
    if (reason === 'scene') f.owner.releaseScene();
    if (reason === 'dispose') f.owner.dispose();
    const aProof =
      reason === 'device'
        ? expect(a).resolves.toBe(false)
        : expect(a).rejects.toMatchObject({ name: 'AbortError' });
    if (reason === 'device') first.reject(new GpuPreviewDeviceError('Device lost'));
    else first.resolve(f.bitmap);
    await aProof;
    expect(f.released).not.toHaveBeenCalled();
    for (const painter of f.painters) expect(painter.dispose).not.toHaveBeenCalled();
    const bProof =
      reason === 'device'
        ? expect(b).resolves.toBe(false)
        : expect(b).rejects.toMatchObject({ name: 'AbortError' });
    second.resolve(f.bitmap);
    await bProof;
    expect(f.released).toHaveBeenCalledTimes(2);
    for (const painter of f.painters) expect(painter.dispose).toHaveBeenCalledTimes(1);
    expect(f.context.drawImage).not.toHaveBeenCalled();
    f.owner.dispose();
  }
);

it('admits authored camera, watermark and edge fades while excluding independent producers and joins', () => {
  const planned = planReviewPresentationSequence({
    settings: createNeutralPresentationSettings(),
    mainDuration: 4,
    fragmentOffset: 0,
    includeBookends: true,
    rate: { numerator: 30, denominator: 1 },
  });
  if (!planned.ok) throw new Error('Expected identity plan');
  const outerFadePlan = planned.plan;
  expect(reviewGpuPreviewConcurrency({ ...scene, outerFadePlan })).toBe(2);
  expect(
    reviewGpuPreviewConcurrency({
      ...scene,
      outerFadePlan: {
        ...outerFadePlan,
        visualEnvelope: { ...outerFadePlan.visualEnvelope, fadeIn: 0.2 },
      },
    })
  ).toBe(2);
  expect(
    reviewGpuPreviewConcurrency({
      ...scene,
      outerFadePlan: {
        ...outerFadePlan,
        segments: outerFadePlan.segments.map((segment) => ({
          ...segment,
          name: 'intro',
          content: { kind: 'image', assetId: 'asset' },
        })),
      },
    })
  ).toBe(1);
  expect(
    reviewGpuPreviewConcurrency({
      ...scene,
      outerFadePlan: {
        ...outerFadePlan,
        joins: [
          {
            type: 'dissolve',
            color: '#000000ff',
            seamUs: 1000000,
            beforeUs: 100000,
            afterUs: 100000,
            outgoingTick: 29,
            incomingTick: 30,
          },
        ],
      },
    })
  ).toBe(1);
  expect(
    reviewGpuPreviewConcurrency({
      ...scene,
      zoomRegions: [createQuickEditZoomRegion({ id: 'zoom', at: 0, duration: 4 })],
    })
  ).toBe(2);
  const watermark = createQuickEditWatermark('text');
  expect(reviewGpuPreviewConcurrency({ ...scene, watermark: { ...watermark, mode: 'none' } })).toBe(
    2
  );
  expect(reviewGpuPreviewConcurrency({ ...scene, watermark: { ...watermark, mode: 'text' } })).toBe(
    2
  );
  const captions = {
    document: undefined,
    segments: [],
    settings: {
      enabled: true,
      style: {
        position: 'bottom' as const,
        fontSize: 0.04,
        color: '#ffffffff',
        background: '#000000ff',
      },
    },
  };
  expect(reviewGpuPreviewConcurrency({ ...scene, captions })).toBe(2);
  expect(
    reviewGpuPreviewConcurrency({
      ...scene,
      captions: { ...captions, settings: { ...captions.settings, enabled: false } },
    })
  ).toBe(2);
  const annotationEffects: NonNullable<PreviewScene['annotationEffects']> = {
    lane: {
      enabled: true,
      instances: [
        {
          id: 'effect',
          snapshotId: 'snapshot',
          enabled: true,
          start: 0,
          end: 4,
          attachment: 'viewport',
          transform: { x: 0.1, y: 0.1, width: 0.2, height: 0.2, rotation: 0 },
          controls: {},
          order: 0,
        },
      ],
    },
    snapshots: [],
    segments: [],
  };
  expect(reviewGpuPreviewConcurrency({ ...scene, annotationEffects })).toBe(1);
  expect(reviewGpuPreviewConcurrency({ ...scene, annotationEffects }, 2)).toBe(2);
  expect(
    reviewGpuPreviewConcurrency({
      ...scene,
      annotationEffects: {
        ...annotationEffects,
        lane: { ...annotationEffects.lane, enabled: false },
      },
    })
  ).toBe(2);
  const webcam = createQuickEditWebcam('camera', scene.source, scene.source);
  expect(reviewGpuPreviewConcurrency({ ...scene, webcam })).toBe(1);
  expect(reviewGpuPreviewConcurrency({ ...scene, webcam }, 1, true)).toBe(2);
  expect(reviewGpuPreviewConcurrency({ ...scene, webcam: { ...webcam, enabled: false } })).toBe(2);
});

it.each([1, 2] as const)(
  'enforces capacity %s and keeps each completed bitmap with its own output',
  async (maximumInFlight) => {
    const f = fixture(maximumInFlight),
      first = Promise.withResolvers<typeof f.bitmap>(),
      entered = Promise.withResolvers<void>();
    io.render.mockImplementationOnce(() => {
      entered.resolve();
      return first.promise;
    });
    const a = f.owner.render(f.input);
    await entered.promise;
    const secondContext = { drawImage: vi.fn() };
    let b: Promise<boolean> | undefined;
    if (maximumInFlight === 2)
      b = f.owner.render({
        ...f.input,
        context: secondContext as unknown as CanvasRenderingContext2D,
      });
    const refused = f.owner.render(f.input);
    await expect(refused).rejects.toThrow('overlap');
    first.resolve(f.bitmap);
    expect(await a).toBe(true);
    if (b) {
      expect(await b).toBe(true);
      expect(secondContext.drawImage).toHaveBeenCalledWith(f.bitmap, 0, 0);
    }
    f.owner.dispose();
    expect(f.released).toHaveBeenCalledTimes(maximumInFlight);
  }
);

it('binds immutable scene inputs and keeps unsafe requests out of live artwork', async () => {
  expect(reviewGpuPreviewConcurrency(scene)).toBe(2);
  expect(
    reviewGpuPreviewConcurrency({
      ...scene,
      background: updateQuickEditBackground(scene.background, { enabled: true }),
    })
  ).toBe(2);
  expect(reviewGpuPreviewConcurrency({ ...scene, windowHeader: DEFAULT_WINDOW_HEADER })).toBe(2);
  const f = fixture(2),
    completion = Promise.withResolvers<typeof f.bitmap>(),
    entered = Promise.withResolvers<void>();
  io.render.mockImplementationOnce(() => {
    entered.resolve();
    return completion.promise;
  });
  const pending = f.owner.render(f.input);
  await entered.promise;
  await expect(f.owner.render({ ...f.input, scene: { ...scene } })).rejects.toThrow('overlap');
  await expect(f.owner.render({ ...f.input, dimensions: { ...dimensions } })).rejects.toThrow(
    'overlap'
  );
  await expect(
    f.owner.render({ ...f.input, cameraOverride: { scale: 1, centerX: 0.5, centerY: 0.5 } })
  ).rejects.toThrow('overlap');
  for (const field of ['header', 'image'] as const) {
    await expect(
      f.owner.render({ ...f.input, [field]: { width: 20, height: 10 } as ImageBitmap })
    ).rejects.toThrow('overlap');
  }
  expect(f.allocate).toHaveBeenCalledTimes(1);
  completion.resolve(f.bitmap);
  await pending;
  f.owner.dispose();
});

it('keeps pending authored drift and zoom frames in distinct artwork destinations', async () => {
  const f = fixture(2);
  const background = updateQuickEditBackground(scene.background, {
    enabled: true,
    type: 'image',
    assetId: 'background',
    motion: { mode: 'drift', speed: 100, intensity: 100 },
  });
  const authored = {
    ...scene,
    background,
    zoomRegions: [createQuickEditZoomRegion({ id: 'zoom', at: 0, duration: 4 })],
  };
  const image = { width: 320, height: 180 } as ImageBitmap;
  const header = { width: 640, height: 40 } as ImageBitmap;
  const watermark = {
    bounds: { x: 0, y: 0, width: 10, height: 10 },
    draw: vi.fn(),
    dispose: vi.fn(),
  };
  const input = {
    ...f.input,
    scene: authored,
    image,
    header,
    watermark,
    geometry: reviewPresentedGeometry(authored, dimensions, 1),
  };
  const first = Promise.withResolvers<typeof f.bitmap>();
  const second = Promise.withResolvers<typeof f.bitmap>();
  const entered = Promise.withResolvers<void>();
  io.render
    .mockImplementationOnce(() => first.promise)
    .mockImplementationOnce(() => {
      entered.resolve();
      return second.promise;
    });
  const a = f.owner.render(input);
  await expect(f.owner.render({ ...input, watermark: { ...watermark } })).rejects.toThrow(
    'overlap'
  );
  await expect(f.owner.render({ ...input, image: { ...image } })).rejects.toThrow('overlap');
  const b = f.owner.render({
    ...input,
    geometry: reviewPresentedGeometry(authored, dimensions, 2),
    sourceTime: 3,
  });
  await entered.promise;
  const destinations = f.input.painter.draw.mock.calls.map(([context]) => context);
  expect(destinations).toHaveLength(2);
  expect(destinations[0]).not.toBe(destinations[1]);
  await expect(f.owner.render(input)).rejects.toThrow('overlap');
  first.resolve(f.bitmap);
  await a;
  expect(f.painters.every((painter) => painter.dispose.mock.calls.length === 0)).toBe(true);
  second.resolve(f.bitmap);
  await b;
  await f.owner.render(input);
  expect(
    f.allocate.mock.calls.filter(([role]) =>
      ['preview-gpu-background', 'preview-gpu-decoration', 'preview-gpu-captions'].includes(role)
    )
  ).toHaveLength(2);
  expect(f.painters).toHaveLength(2);
  f.owner.dispose();
  for (const painter of f.painters) expect(painter.dispose).toHaveBeenCalledTimes(1);
  expect(f.input.painter.dispose).not.toHaveBeenCalled();
});

it('keeps caption artwork isolated while two GPU frames complete out of order', async () => {
  const f = fixture(2);
  const style = {
    position: 'bottom' as const,
    fontSize: 0.04,
    color: '#ffffff',
    background: '#000000',
  };
  const authored = {
    ...scene,
    captions: { document: undefined, segments: [], settings: { enabled: true, style } },
  };
  const draw = vi.fn();
  const captions = {
    plan: {
      conflicts: [],
      cues: [1, 2, 3].map((time) => ({
        id: String(time),
        fragmentId: String(time),
        start: time,
        end: time + 1,
        x: 0,
        y: 0,
        width: 100,
        height: 30,
        lines: [String(time)],
        pixels: 16,
        padding: 2,
        lineHeight: 18,
        style,
      })),
    },
    draw,
    assertExportable() {},
  };
  const first = Promise.withResolvers<typeof f.bitmap>();
  const second = Promise.withResolvers<typeof f.bitmap>();
  const firstEntered = Promise.withResolvers<void>();
  const secondEntered = Promise.withResolvers<void>();
  io.render
    .mockImplementationOnce(() => {
      firstEntered.resolve();
      return first.promise;
    })
    .mockImplementationOnce(() => {
      secondEntered.resolve();
      return second.promise;
    });
  const render = (time: number) =>
    f.owner.render({
      ...f.input,
      scene: authored,
      captions,
      sourceTime: time,
      geometry: reviewPresentedGeometry(authored, dimensions, time),
    });
  const a = render(1);
  await firstEntered.promise;
  const b = render(2);
  await secondEntered.promise;
  expect(draw).toHaveBeenCalledTimes(2);
  const firstContext = draw.mock.calls[0]![0];
  const secondContext = draw.mock.calls[1]![0];
  expect(firstContext).not.toBe(secondContext);
  await expect(render(3)).rejects.toThrow('overlap');
  second.resolve(f.bitmap);
  await b;
  await render(3);
  expect(draw.mock.calls[2]![0]).toBe(secondContext);
  expect(draw.mock.calls[0]![0]).toBe(firstContext);
  first.resolve(f.bitmap);
  await a;
  f.owner.dispose();
});

it('borrows the unmodified frame through GPU completion and closes only the completed bitmap', async () => {
  const f = fixture();
  expect(await f.owner.render(f.input)).toBe(true);
  const sources: unknown[] = [];
  const visit = (layers: readonly { source: unknown }[]) => {
    for (const layer of layers) {
      sources.push(layer.source);
      if (
        typeof layer.source === 'object' &&
        layer.source !== null &&
        'layers' in layer.source &&
        Array.isArray(layer.source.layers)
      )
        visit(layer.source.layers);
    }
  };
  visit(io.render.mock.calls[0]![0].layers);
  expect(sources).toContain(f.frame);
  expect(f.frame.copyTo).not.toHaveBeenCalled();
  expect(f.frame.close).not.toHaveBeenCalled();
  expect(f.context.drawImage).toHaveBeenCalledWith(f.bitmap, 0, 0);
  expect(f.bitmap.close).toHaveBeenCalledOnce();
  expect(f.allocate).toHaveBeenCalledTimes(1);
  await f.owner.render({ ...f.input, geometry: reviewPresentedGeometry(scene, dimensions, 3) });
  expect(f.allocate).toHaveBeenCalledTimes(1);
  expect(f.input.painter.draw).toHaveBeenCalledOnce();
  f.owner.dispose();
  expect(f.released).toHaveBeenCalledTimes(1);
});

it('retains the Canvas path when no adapter is available without allocating GPU artwork', async () => {
  const f = fixture();
  io.create.mockResolvedValue(null);
  expect(await f.owner.render(f.input)).toBe(false);
  expect(f.allocate).not.toHaveBeenCalled();
  expect(f.frame.close).not.toHaveBeenCalled();
  f.owner.releaseScene();
  expect(await f.owner.render(f.input)).toBe(false);
  expect(io.create).toHaveBeenCalledOnce();
  f.owner.dispose();
});

it('blends native video inside one source plane before building the rest of the scene', async () => {
  const f = fixture(1, true);
  const buildScene = vi.spyOn(sceneBuilder, 'buildReviewGpuScene');
  const canvas = {} as HTMLCanvasElement;
  const surface = {
    canvas,
    present: vi.fn(async (_args: { layers: readonly GpuPreviewLayer[] }) => {}),
    dispose: vi.fn(),
  };
  io.create.mockResolvedValue({
    render: io.render,
    dispose: io.dispose,
    allocatedBytes: 0,
    createSurface: () => surface,
  });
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
  const rightFrame = { close: vi.fn() } as unknown as VideoFrame;
  const frames = {
    left: { timestamp: 1.9, draw: vi.fn(), close: vi.fn() },
    right: {
      timestamp: 4,
      draw: vi.fn(),
      close: vi.fn(),
      rotation: 90 as const,
      toVideoFrame: () => rightFrame,
    },
  };
  try {
    const input = {
      ...f.input,
      sourceTime: 1.8,
      geometry: reviewPresentedGeometry(scene, dimensions, 1.8),
      sourceSample: { timestamp: 1.8, draw: vi.fn() },
      transition: { blend, frames },
      videoDissolveRaster: scene.source,
      acquireOutput: () => ({ canvas, surface, release: vi.fn() }),
      playback: true,
    };
    const presented = await f.owner.renderPresentation(input);
    if (!presented) throw new Error('Expected direct GPU output');
    const mixed = groups(surface.present.mock.lastCall![0].layers).find(
      (group) =>
        group.layers.some((layer) => layer.source === f.frame) &&
        group.layers.some((layer) => layer.source === rightFrame)
    );
    expect(mixed?.logical).toEqual(scene.source);
    expect(mixed?.output).toEqual(scene.source);
    expect(mixed?.layers).toHaveLength(3);
    expect(mixed?.layers[1]?.source).toBe(f.frame);
    expect(mixed?.layers[1]?.opacity).toBe(1);
    expect(mixed?.layers[2]?.source).toBe(rightFrame);
    expect(mixed?.layers[2]?.opacity).toBe(blend.incoming);
    expect(mixed?.layers[2]?.orientation).toEqual({ rotation: 90, flip: false });
    expect(buildScene).toHaveBeenCalledOnce();
    expect(buildScene.mock.lastCall?.[0].geometry.resultTime).toBe(1.8);
    expect(io.render).not.toHaveBeenCalled();
    expect(rightFrame.close).toHaveBeenCalledOnce();
    expect(f.frame.close).not.toHaveBeenCalled();
    presented.release();
  } finally {
    f.owner.dispose();
  }
});

it('masks only the upper plane of a playback group without mutating its input', async () => {
  const f = fixture();
  const paint = vi.fn();
  const top = { close: vi.fn() } as unknown as VideoFrame;
  const group: GpuPreviewGroup = {
    kind: 'group',
    logical: scene.source,
    output: scene.source,
    layers: [f.frame, top].map((source) => ({
      source,
      rect: { x: 0, y: 0, ...scene.source },
      inverse: [1, 0, 0, 0, 1, 0, 0, 0, 1] as const,
    })),
  };
  try {
    expect(
      await f.owner.render({
        ...f.input,
        playbackGroup: { primary: f.frame, group, mask: { key: 'test-mask', paint } },
      })
    ).toBe(true);
    const layers = io.render.mock.lastCall![0].layers as GpuPreviewLayer[];
    const stack = groups(layers).find((s) => s.layers.some((l) => l.source === top));
    expect(paint).toHaveBeenCalledOnce();
    expect(stack?.layers[0]?.source).toBe(f.frame);
    expect(stack?.layers[0]?.alphaMask).toBeUndefined();
    expect(stack?.layers[1]?.alphaMask?.rect).toEqual({ x: 0, y: 0, ...scene.source });
    expect(group.layers[1]?.alphaMask).toBeUndefined();
  } finally {
    f.owner.dispose();
  }
});

it('reuses an unchanged camera silhouette while lending fresh video frames', async () => {
  const f = fixture();
  const webcam = createQuickEditWebcam('camera', scene.source, scene.source);
  const cameraScene = { ...scene, webcam };
  const cameraFrame = { close: vi.fn() } as unknown as VideoFrame;
  const laterFrame = { close: vi.fn() } as unknown as VideoFrame;
  const releaseMask = vi.fn();
  const allocate = f.allocate.getMockImplementation()!;
  f.allocate.mockImplementation((role, size) => {
    const lease = allocate(role, size);
    return role === gpuLayers.reviewGpuCameraMaskRole ? { ...lease, release: releaseMask } : lease;
  });
  const at = (frame: VideoFrame, placement = webcam.placement) => ({
    ...f.input,
    scene: cameraScene,
    camera: { source: scene.source, placement, drawable: { videoFrame: () => frame } },
  });
  const masks = () =>
    f.allocate.mock.calls.filter(([role]) => role === gpuLayers.reviewGpuCameraMaskRole);
  const layers = () => io.render.mock.lastCall?.[0].layers as GpuPreviewLayer[];
  const mask = (frame: VideoFrame) => layers().find((layer) => layer.source === frame)?.alphaMask;

  expect(await f.owner.render(at(cameraFrame))).toBe(true);
  const first = mask(cameraFrame);
  expect(await f.owner.render(at(laterFrame))).toBe(true);
  expect(masks()).toHaveLength(1);
  expect(mask(laterFrame)?.source).toBe(first?.source);
  expect(mask(laterFrame)?.cache?.revision).toBe(first?.cache?.revision);
  expect(first?.cache?.revision).toBeDefined();

  const mirrored = { ...cameraScene, webcam: { ...webcam, mirrored: true } };
  expect(await f.owner.render({ ...at(laterFrame), scene: mirrored })).toBe(true);
  const mirror = layers()
    .map((layer) => layer.source)
    .find(
      (source) => 'layers' in source && source.layers.some((layer) => layer.source === laterFrame)
    );
  expect(mirror).toMatchObject({
    layers: [
      expect.objectContaining({ source: laterFrame }),
      expect.objectContaining({
        blend: 'mask',
        source: first?.source,
        cache: first?.cache,
      }),
    ],
  });
  expect(masks()).toHaveLength(1);
  expect(releaseMask).not.toHaveBeenCalled();

  const moved = { ...webcam.placement, x: webcam.placement.x / 2 };
  expect(await f.owner.render(at(laterFrame, moved))).toBe(true);
  expect(masks()).toHaveLength(2);
  expect(releaseMask).toHaveBeenCalledTimes(1);
  expect(mask(laterFrame)?.cache?.revision).not.toBe(first?.cache?.revision);
  const square = {
    ...cameraScene,
    webcam: { ...webcam, appearance: { ...webcam.appearance, roundness: 0 } },
  };
  expect(await f.owner.render({ ...at(laterFrame, moved), scene: square })).toBe(true);
  expect(masks()).toHaveLength(3);
  expect(releaseMask).toHaveBeenCalledTimes(2);
  expect(await f.owner.render({ ...f.input, scene: cameraScene })).toBe(true);
  expect(masks()).toHaveLength(3);
  expect(releaseMask).toHaveBeenCalledTimes(3);
  expect(await f.owner.render(at(laterFrame, moved))).toBe(true);
  expect(masks()).toHaveLength(4);
  f.owner.dispose();
  expect(releaseMask).toHaveBeenCalledTimes(4);
  expect(cameraFrame.close).not.toHaveBeenCalled();
  expect(laterFrame.close).not.toHaveBeenCalled();
});

it('marks a completed prepared camera frame as bufferable without enabling overlapping GPU work', async () => {
  const f = directFixture(2, true);
  const webcam = createQuickEditWebcam('camera', scene.source, dimensions.canonical);
  const cameraScene = { ...scene, webcam };
  const frame = { close: vi.fn() } as unknown as VideoFrame;
  const input = {
    ...f.input,
    scene: cameraScene,
    geometry: reviewPresentedGeometry(cameraScene, dimensions, 1),
    camera: {
      source: scene.source,
      placement: webcam.placement,
      drawable: { videoFrame: () => frame },
    },
    playback: true,
  };
  const pending = deferred<void>();
  f.present.mockReturnValueOnce(pending.promise);
  const first = f.owner.renderPresentation(input);
  try {
    await vi.waitFor(() => expect(f.present).toHaveBeenCalledOnce());
    await expect(f.owner.renderPresentation(input)).rejects.toThrow(
      'GPU preview overlap is unavailable'
    );
    pending.resolve();
    const output = await first;
    if (!output) throw new Error('Expected the composed camera frame');
    try {
      expect(output.bufferedPlayback).toBe(true);
    } finally {
      output.release();
    }
  } finally {
    pending.resolve();
    await first.catch(() => undefined);
    f.owner.dispose();
  }
});

it('draws two independently decoded inputs without replacing a borrowed camera mask', async () => {
  const f = directFixture(2, true);
  const webcam = createQuickEditWebcam('camera', scene.source, dimensions.canonical);
  const cameraScene = { ...scene, webcam };
  const frames = [0, 1000].map(
    (timestamp) => ({ timestamp, close: vi.fn() }) as unknown as VideoFrame
  );
  const maskReleases: ReturnType<typeof vi.fn>[] = [];
  const allocate = f.allocate.getMockImplementation()!;
  f.allocate.mockImplementation((role, size) => {
    const lease = allocate(role, size);
    if (role !== gpuLayers.reviewGpuCameraMaskRole) return lease;
    const release = vi.fn(() => lease.release());
    maskReleases.push(release);
    return { ...lease, release };
  });
  const input = {
    ...f.input,
    scene: cameraScene,
    geometry: reviewPresentedGeometry(cameraScene, dimensions, 1),
    playback: true,
    execution: 'parallel' as const,
    camera: {
      source: scene.source,
      placement: webcam.placement,
      drawable: { videoFrame: () => frames[0]! },
    },
  };
  const firstFence = deferred<void>();
  const secondFence = deferred<void>();
  const secondEntered = deferred<void>();
  f.present.mockReturnValueOnce(firstFence.promise).mockImplementationOnce(() => {
    secondEntered.resolve();
    return secondFence.promise;
  });
  const first = f.owner.renderPresentation(input);
  let second: typeof first | undefined;
  try {
    await vi.waitFor(() => expect(f.present).toHaveBeenCalledOnce());
    second = f.owner.renderPresentation({
      ...input,
      camera: {
        ...input.camera,
        placement: { ...webcam.placement, x: webcam.placement.x / 2 },
        drawable: { videoFrame: () => frames[1]! },
      },
    });
    await Promise.race([secondEntered.promise, second]);
    const masks = f.present.mock.calls.map(
      ([request], index) =>
        request.layers.find((layer) => layer.source === frames[index])?.alphaMask?.source
    );
    expect(masks[0]).toBeDefined();
    expect(masks[1]).toBeDefined();
    expect(masks[0]).not.toBe(masks[1]);
    expect(maskReleases).toHaveLength(2);
    expect(maskReleases.every((release) => release.mock.calls.length === 0)).toBe(true);
    secondFence.resolve();
    const incoming = await second;
    if (!incoming) throw new Error('Expected the prepared camera frame');
    expect(incoming.bufferedPlayback).toBe(true);
    expect(incoming.canStageAdditionalFrames).toBeUndefined();
    incoming.release();
    expect(maskReleases[0]).not.toHaveBeenCalled();
    expect(maskReleases[1]).not.toHaveBeenCalled();
    f.owner.releaseScene();
    firstFence.resolve();
    await expect(first).rejects.toThrow();
    expect(maskReleases.map((release) => release.mock.calls.length)).toEqual([1, 1]);
    expect(frames.every((frame) => vi.mocked(frame.close).mock.calls.length === 0)).toBe(true);
  } finally {
    firstFence.resolve();
    secondFence.resolve();
    for (const result of await Promise.allSettled([first, second])) {
      if (result.status === 'fulfilled' && result.value) result.value.release();
    }
    f.owner.dispose();
  }
});

it('retains the exact screen mask while the camera split clip is unchanged', async () => {
  const f = directFixture(2, true);
  const camera = createQuickEditWebcam('camera', scene.source, dimensions.canonical);
  const webcam = { ...camera, split: 'right' as const, screenBehavior: 'shift' as const };
  const frame = { close: vi.fn() } as unknown as VideoFrame;
  const releaseMask = vi.fn();
  const allocate = f.allocate.getMockImplementation()!;
  f.allocate.mockImplementation((role, size) => {
    const lease = allocate(role, size);
    return role === 'preview-gpu-split-mask' ? { ...lease, release: releaseMask } : lease;
  });
  const allocations = () =>
    f.allocate.mock.calls.filter(([role]) => role === 'preview-gpu-split-mask');
  const present = async (webcam: typeof camera, resultTime: number) => {
    const cameraScene = { ...scene, webcam };
    const output = await f.owner.renderPresentation({
      ...f.input,
      scene: cameraScene,
      sourceTime: resultTime,
      geometry: reviewPresentedGeometry(cameraScene, dimensions, resultTime),
      camera: {
        source: scene.source,
        placement: webcam.placement,
        drawable: { videoFrame: () => frame },
      },
      playback: true,
    });
    if (!output) throw new Error('Expected the composed camera split');
    output.release();
    const pane = f.present.mock.lastCall![0].layers[1]?.source;
    return pane && 'layers' in pane
      ? pane.layers.find((layer) => layer.blend === 'mask')
      : undefined;
  };
  try {
    const first = await present(webcam, 1);
    const held = await present(webcam, 2);
    expect(allocations()).toHaveLength(1);
    expect(held?.source).toBe(first?.source);
    expect(first?.cache?.revision).toBeDefined();
    expect(held?.cache?.revision).toBe(first?.cache?.revision);
    expect(releaseMask).not.toHaveBeenCalled();

    const changed = await present(
      {
        ...webcam,
        splitFraming: {
          ratio: '1/3',
          screenPan: { x: 0.2, y: 0 },
        },
      },
      3
    );
    expect(allocations()).toHaveLength(2);
    expect(changed?.source).not.toBe(first?.source);
    expect(releaseMask).toHaveBeenCalledOnce();
    expect(await present({ ...webcam, screenBehavior: 'shrink' }, 4)).toBeUndefined();
    expect(releaseMask).toHaveBeenCalledTimes(2);
  } finally {
    f.owner.dispose();
  }
});

it('retains a painted camera shadow until its geometry changes and retries a refused raster', async () => {
  const f = directFixture(2, true);
  const camera = createQuickEditWebcam('camera', scene.source, dimensions.canonical);
  const webcam = {
    ...camera,
    shadow: { intensity: 83, color: '#061743df' },
    shadowDirection: { mode: 'angle' as const, angle: 132 },
  };
  const frame = { close: vi.fn() } as unknown as VideoFrame;
  const role = 'preview-gpu-camera-shadow';
  const releaseShadow = vi.fn();
  const drawShadow = vi.spyOn(mediaShadow, 'drawMediaFrameShadow').mockReturnValue(true);
  const allocate = f.allocate.getMockImplementation()!;
  f.allocate.mockImplementation((rasterRole, size) => {
    const lease = allocate(rasterRole, size);
    return rasterRole === role ? { ...lease, release: releaseShadow } : lease;
  });
  const shadowAllocations = () => f.allocate.mock.calls.filter(([name]) => name === role);

  const present = async (webcam: typeof camera, resultTime: number) => {
    const cameraScene = { ...scene, webcam };
    const output = await f.owner.renderPresentation({
      ...f.input,
      scene: cameraScene,
      sourceTime: resultTime,
      geometry: reviewPresentedGeometry(cameraScene, dimensions, resultTime),
      camera: {
        source: scene.source,
        placement: webcam.placement,
        drawable: { videoFrame: () => frame },
      },
      playback: true,
    });
    if (!output) throw new Error('Expected the composed camera frame');
    output.release();
    return f.present.mock.lastCall![0].layers.find(
      (layer: GpuPreviewLayer) => layer.cache?.key === role
    );
  };

  try {
    const first = await present(webcam, 1);
    const held = await present(webcam, 2);
    expect(shadowAllocations()).toHaveLength(1);
    expect(drawShadow).toHaveBeenCalledOnce();
    expect(first?.cache?.revision).toBeDefined();
    expect(held?.source).toBe(first?.source);
    expect(held?.cache?.revision).toBe(first?.cache?.revision);
    expect(releaseShadow).not.toHaveBeenCalled();

    const moved = { ...webcam, placement: { ...webcam.placement, x: webcam.placement.x - 0.1 } };
    expect((await present(moved, 3))?.cache?.revision).not.toBe(first?.cache?.revision);
    expect(drawShadow).toHaveBeenCalledTimes(2);
    expect(releaseShadow).toHaveBeenCalledOnce();
    expect(
      await present({ ...moved, shadow: { ...moved.shadow, intensity: 0 } }, 4)
    ).toBeUndefined();
    expect(releaseShadow).toHaveBeenCalledTimes(2);

    drawShadow.mockReturnValueOnce(false);
    expect(await present(moved, 5)).toBeUndefined();
    expect(releaseShadow).toHaveBeenCalledTimes(3);
    expect((await present(moved, 6))?.cache?.revision).toBeDefined();
    expect(drawShadow).toHaveBeenCalledTimes(4);
    expect(shadowAllocations()).toHaveLength(4);
  } finally {
    f.owner.dispose();
    drawShadow.mockRestore();
  }
});

it('refreshes pooled scene artwork without reusing a previous texture revision', async () => {
  const f = fixture();
  await f.owner.render(f.input);
  const firstLayers = io.render.mock.calls[0]![0].layers as GpuPreviewLayer[];
  const revisions = (layers: GpuPreviewLayer[]): (object | string | number)[] =>
    layers.flatMap((layer) => [
      ...(layer.cache ? [layer.cache.revision] : []),
      ...('layers' in layer.source ? revisions([...layer.source.layers]) : []),
    ]);
  const previousRevisions = revisions(firstLayers).filter((value) => typeof value === 'number');
  const pooled = f.allocate.mock.results.map((result) => result.value);
  let next = 0;
  f.allocate.mockImplementation(() => pooled[next++ % pooled.length]!);
  f.owner.releaseScene();
  expect(f.released).toHaveBeenCalledTimes(1);
  expect(io.dispose).not.toHaveBeenCalled();
  const image = { width: 320, height: 180 } as ImageBitmap;
  await f.owner.render({ ...f.input, image });
  expect(io.create).toHaveBeenCalledOnce();
  expect(f.input.painter.draw).toHaveBeenCalledTimes(2);
  expect(f.input.painter.draw.mock.calls[1]![1]).toEqual(expect.objectContaining({ image }));
  const nextRevisions = revisions(io.render.mock.calls[1]![0].layers).filter(
    (value) => typeof value === 'number'
  );
  expect(previousRevisions).toHaveLength(1);
  expect(nextRevisions).toHaveLength(1);
  expect(nextRevisions.every((value) => !previousRevisions.includes(value))).toBe(true);
  f.owner.dispose();
  expect(f.released).toHaveBeenCalledTimes(2);
});

it('retains released scene artwork until the active GPU render settles', async () => {
  const f = fixture();
  const completion = Promise.withResolvers<typeof f.bitmap>();
  const entered = Promise.withResolvers<void>();
  io.render.mockImplementationOnce(() => {
    entered.resolve();
    return completion.promise;
  });
  const controller = new AbortController();
  const pending = f.owner.render({ ...f.input, signal: controller.signal });
  await entered.promise;
  f.owner.releaseScene();
  expect(f.released).not.toHaveBeenCalled();
  expect(io.dispose).not.toHaveBeenCalled();
  completion.resolve(f.bitmap);
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(f.released).toHaveBeenCalledTimes(1);
  expect(f.context.drawImage).not.toHaveBeenCalled();
  expect(f.bitmap.close).toHaveBeenCalledOnce();
  expect(await f.owner.render(f.input)).toBe(true);
  expect(io.create).toHaveBeenCalledOnce();
  f.owner.dispose();
});

it('reuses initialization after the requesting scene is cancelled', async () => {
  const f = fixture();
  const renderer = { render: io.render, dispose: io.dispose, allocatedBytes: 0 };
  const initialization = Promise.withResolvers<typeof renderer>();
  io.create.mockReturnValueOnce(initialization.promise);
  const controller = new AbortController();
  const pending = f.owner.render({ ...f.input, signal: controller.signal });
  expect(io.create).toHaveBeenCalledOnce();
  controller.abort();
  f.owner.releaseScene();
  initialization.resolve(renderer);
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(io.dispose).not.toHaveBeenCalled();
  expect(f.context.drawImage).not.toHaveBeenCalled();
  expect(await f.owner.render(f.input)).toBe(true);
  expect(io.create).toHaveBeenCalledOnce();
  f.owner.dispose();
});

it('does not publish a late GPU result after an abort and releases its bitmap', async () => {
  const f = fixture();
  let finish!: (value: typeof f.bitmap) => void;
  io.render.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    })
  );
  const controller = new AbortController();
  const pending = f.owner.render({ ...f.input, signal: controller.signal });
  await Promise.resolve();
  await Promise.resolve();
  controller.abort();
  finish(f.bitmap);
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(f.context.drawImage).not.toHaveBeenCalled();
  expect(f.bitmap.close).toHaveBeenCalledOnce();
  expect(f.frame.close).not.toHaveBeenCalled();
  f.owner.dispose();
});

it('falls back after GPU failure and releases artwork while preserving the borrowed source', async () => {
  const f = fixture();
  io.render.mockRejectedValue(new GpuPreviewDeviceError('Device lost'));
  expect(await f.owner.render(f.input)).toBe(false);
  expect(f.released).toHaveBeenCalledTimes(1);
  expect(f.frame.close).not.toHaveBeenCalled();
  f.owner.releaseScene();
  expect(await f.owner.render(f.input)).toBe(false);
  expect(io.render).toHaveBeenCalledOnce();
  f.owner.dispose();
});

it('uses the same canonical inverse for rendering and pointer round trips at zoom and 3D', () => {
  const geometry = reviewPresentedGeometry(scene, dimensions, 2, {
    scale: 1.4,
    centerX: 0.6,
    centerY: 0.4,
    spatial: {
      rotation: [0, Math.sin(0.15), 0, Math.cos(0.15)],
      perspective: 0.7,
      windowMotion: 1,
      lockBackground: true,
      focus: [],
    },
  });
  const point = { x: 210, y: 120 };
  const output = projectQuickEditPoint(geometry.projection, point)!;
  const restored = projectQuickEditPoint(geometry.inverse, output)!;
  expect(restored.x).toBeCloseTo(point.x, 9);
  expect(restored.y).toBeCloseTo(point.y, 9);
  expect(geometry.logical).toEqual(dimensions.canonical);
  const zoomed = geometry.layout.videoTransform;
  const base = geometry.layout.videoRect;
  const stagePoint = {
    x: (zoomed.x + ((point.x - base.x) * zoomed.width) / base.width) / 2,
    y: (zoomed.y + ((point.y - base.y) * zoomed.height) / base.height) / 2,
  };
  const stageOutput = projectQuickEditPoint(
    reviewPresentedStageProjection(geometry, dimensions.backing),
    stagePoint
  )!;
  expect(stageOutput.x).toBeCloseTo(output.x / 2, 9);
  expect(stageOutput.y).toBeCloseTo(output.y / 2, 9);
  const allocation = reviewGpuPreviewAllocation(scene, dimensions);
  expect(allocation.maximumManagedBytes).toBeGreaterThan(640 * 360 * 4 * 2);
  expect(allocation.maximumCanvases).toBeGreaterThanOrEqual(3);
});

it('propagates scene or resource planning failures without silently switching backends', async () => {
  const f = fixture();
  io.render.mockRejectedValueOnce(new Error('Invalid layer contract'));
  await expect(f.owner.render(f.input)).rejects.toThrow('Invalid layer contract');
  expect(f.frame.close).not.toHaveBeenCalled();
  expect(await f.owner.render(f.input)).toBe(true);
  f.owner.dispose();
});

it('reuses the advisory device and retires a late device when the owner closes', async () => {
  const f = fixture();
  await f.owner.prepareDevice();
  expect(io.create).toHaveBeenCalledOnce();
  expect(f.allocate).not.toHaveBeenCalled();
  expect(await f.owner.render(f.input)).toBe(true);
  expect(io.create).toHaveBeenCalledOnce();
  f.owner.dispose();
  const late = fixture();
  const gate = Promise.withResolvers<void>();
  const dispose = vi.fn();
  io.create.mockReturnValueOnce(
    gate.promise.then(() => ({ render: io.render, dispose, allocatedBytes: 0 }))
  );
  const opening = late.owner.prepareDevice();
  late.owner.dispose();
  gate.resolve();
  await opening;
  expect(dispose).toHaveBeenCalledOnce();
});

it('surfaces initialization validation failures but falls back on typed device failures', async () => {
  const f = fixture();
  io.create.mockRejectedValueOnce(new Error('Shader validation failed'));
  await f.owner.prepareDevice();
  await expect(f.owner.render(f.input)).rejects.toThrow('Shader validation failed');
  f.owner.dispose();
  const next = fixture();
  io.create.mockRejectedValueOnce(new GpuPreviewDeviceError('Adapter unavailable'));
  await next.owner.prepareDevice();
  expect(await next.owner.render(next.input)).toBe(false);
  expect(next.allocate).not.toHaveBeenCalled();
  next.owner.dispose();
});

it('weights complete source-over windows when accumulating camera exposure', async () => {
  const f = fixture();
  const { createQuickEditZoomRegion } = await import('../../features/video/review/advanced/zoom');
  const region = createQuickEditZoomRegion({ id: 'blur', at: 0, duration: 4 });
  region.transform.scale = 2;
  region.enter.duration = 2;
  region.motionBlur = { enter: { enabled: true, strength: 1 } };
  const moving = { ...scene, zoomRegions: [region] };
  await f.owner.render({
    ...f.input,
    scene: moving,
    geometry: reviewPresentedGeometry(moving, dimensions, 1),
  });
  const weighted: { source: unknown; opacity?: number; blend?: string }[] = [];
  const visit = (layers: readonly { source: unknown; opacity?: number; blend?: string }[]) => {
    for (const layer of layers) {
      if (layer.blend === 'add') weighted.push(layer);
      if (
        typeof layer.source === 'object' &&
        layer.source !== null &&
        'layers' in layer.source &&
        Array.isArray(layer.source.layers)
      )
        visit(layer.source.layers);
    }
  };
  visit(io.render.mock.calls[0]![0].layers);
  expect(weighted.length).toBeGreaterThan(1);
  expect(
    weighted.every(
      (layer) =>
        typeof layer.source === 'object' &&
        layer.source !== null &&
        'kind' in layer.source &&
        layer.source.kind === 'group'
    )
  ).toBe(true);
  expect(weighted.reduce((sum, layer) => sum + (layer.opacity ?? 1), 0)).toBeCloseTo(1, 8);
  f.owner.dispose();
});

it('preserves exposure quantization while removing the extra composed-scene identity group', async () => {
  const f = fixture();
  const camera = {
    scale: 1.5,
    centerX: 0.5,
    centerY: 0.5,
    spatial: {
      rotation: [0, Math.sin(0.15), 0, Math.cos(0.15)] as const,
      perspective: 0.7,
      windowMotion: 1,
      lockBackground: true,
      focus: [
        {
          weight: 1,
          settings: {
            enabled: true,
            mode: 'depth' as const,
            x: 0.5,
            y: 0.5,
            width: 0.2,
            softness: 0.3,
            strength: 0.5,
          },
        },
      ],
    },
  };
  await f.owner.render({
    ...f.input,
    cameraOverride: camera,
    geometry: reviewPresentedGeometry(scene, dimensions, 2, camera),
  });
  const composed = io.render.mock.calls[0]![0].layers[0].source;
  expect(composed.layers).toHaveLength(2);
  expect(composed.layers[1].source.output).toEqual(dimensions.backing);
  const depth = composed.layers[1].source.layers[0];
  expect(depth.depth.frame).toBe(camera.spatial);
  expect(depth.blend ?? 'over').toBe('over');
  expect(depth.source.output).toEqual(dimensions.canonical);
  expect(depth.source.layers).toHaveLength(1);
  expect(depth.source.layers[0].source).toBe(f.frame);
  f.owner.dispose();
});

it.each([0, 0.5, 1])(
  'preserves the raster-local source zoom with window motion %s',
  async (windowMotion) => {
    const f = fixture();
    const camera = {
      scale: 2,
      centerX: 0.6,
      centerY: 0.4,
      spatial: {
        rotation: [0, 0, 0, 1] as const,
        perspective: 0.5,
        windowMotion,
        lockBackground: true,
        focus: [],
      },
    };
    const geometry = reviewPresentedGeometry(scene, dimensions, 2, camera);
    await f.owner.render({ ...f.input, geometry, cameraOverride: camera });
    const expected = computeQuickEditSpatialRasterLayout(
      geometry.layout,
      scene.background
    ).videoTransform;
    const sources: { source: unknown; rect: unknown }[] = [];
    const visit = (layers: readonly GpuPreviewLayer[]) => {
      for (const layer of layers) {
        sources.push(layer);
        if ('kind' in layer.source && layer.source.kind === 'group') visit(layer.source.layers);
      }
    };
    visit(io.render.mock.calls[0]![0].layers);
    expect(sources.find((layer) => layer.source === f.frame)?.rect).toEqual(expected);
    f.owner.dispose();
  }
);

it.each(['content', 'window', 'fixed'] as const)(
  'zooms the header and cropped source together with %s framing',
  async (zoomBehavior) => {
    const f = fixture();
    const canvas = { width: 640, height: 360, crop: { x: 0.2, y: 0.1, width: 0.6, height: 0.8 } };
    const currentScene: PreviewScene = {
      ...scene,
      canvas,
      windowHeader: { ...DEFAULT_WINDOW_HEADER, kind: 'browser' },
      background: {
        enabled: true,
        type: 'solid',
        color: '#000000',
        zoomBehavior,
        layout: { padding: 12, cornerRadius: 0, shadow: { intensity: 0, color: '#000000' } },
      },
    };
    const camera = {
      scale: 2,
      centerX: 0.6,
      centerY: 0.4,
      spatial: {
        rotation: [0, 0, 0, 1] as const,
        perspective: 0.5,
        windowMotion: 0.5,
        lockBackground: true,
        focus: [],
      },
    };
    const header = { width: 640, height: 20 } as ImageBitmap;
    const geometry = reviewPresentedGeometry(currentScene, dimensions, 2, camera);
    await f.owner.render({
      ...f.input,
      scene: currentScene,
      header,
      geometry,
      cameraOverride: camera,
    });
    const raster = computeQuickEditSpatialRasterLayout(geometry.layout, currentScene.background);
    const window = computeQuickEditWindowTransform(raster);
    const layers: GpuPreviewLayer[] = [];
    const visit = (values: readonly GpuPreviewLayer[]) => {
      for (const layer of values) {
        layers.push(layer);
        if ('kind' in layer.source && layer.source.kind === 'group') visit(layer.source.layers);
      }
    };
    visit(io.render.mock.calls[0]![0].layers);
    const videoLayer = layers.find((layer) => layer.source === f.frame)!;
    const headerLayer = layers.find((layer) => layer.source === header)!;
    expect(videoLayer.rect).toEqual(raster.videoTransform);
    const expectedHeader = {
      x: window.x,
      y: window.y,
      width: window.width,
      height:
        (((raster.visibleVideoRect ?? raster.videoRect).y - raster.windowRect.y) * window.width) /
        raster.windowRect.width,
    };
    // Equivalent affine operations can differ by floating point rounding, far below one pixel.
    for (const key of ['x', 'y', 'width', 'height'] as const) {
      expect(headerLayer.rect[key]).toBeCloseTo(expectedHeader[key], 9);
      expect(videoLayer.clip!.rect[key]).toBeCloseTo(geometry.layout.windowRect[key], 9);
    }
    expect(headerLayer.clip?.rect).toEqual(videoLayer.clip?.rect);
    f.owner.dispose();
  }
);

it('moves the cached shadow with a non-3D following window', async () => {
  const f = fixture();
  const currentScene: PreviewScene = {
    ...scene,
    background: {
      enabled: true,
      type: 'solid',
      color: '#000000',
      zoomBehavior: 'window',
      layout: { padding: 12, cornerRadius: 0, shadow: { intensity: 30, color: '#000000' } },
    },
  };
  const camera = { scale: 2, centerX: 0.6, centerY: 0.4 };
  const geometry = reviewPresentedGeometry(currentScene, dimensions, 2, camera);
  await f.owner.render({ ...f.input, scene: currentScene, geometry, cameraOverride: camera });
  const index = f.allocate.mock.calls.findIndex(([role]) => role === 'preview-gpu-decoration');
  const decoration = f.allocate.mock.results[index]!.value.canvas;
  const originalRect = f.allocate.mock.calls[index]![1];
  const layers: GpuPreviewLayer[] = [];
  const visit = (values: readonly GpuPreviewLayer[]) => {
    for (const layer of values) {
      layers.push(layer);
      if ('kind' in layer.source && layer.source.kind === 'group') visit(layer.source.layers);
    }
  };
  visit(io.render.mock.calls[0]![0].layers);
  const shadow = layers.find((layer) => layer.source === decoration)!;
  expect(shadow.rect.width).toBeCloseTo(originalRect.width * camera.scale, 9);
  expect(shadow.rect.height).toBeCloseTo(originalRect.height * camera.scale, 9);
  f.owner.dispose();
});

it('retains a composed spotlight snapshot instead of inlining its scene input', async () => {
  const f = fixture();
  const snapshot = vi
    .spyOn(gpuLayers, 'reviewGpuSpotlightLayers')
    .mockImplementationOnce((args) => ({
      kind: 'group',
      output: dimensions.backing,
      logical: dimensions.canonical,
      layers: [
        {
          source: args.source,
          rect: { x: 0, y: 0, ...dimensions.canonical },
          inverse: [1, 0, 0, 0, 1, 0, 0, 0, 1],
          lens: {
            bounds: { x: 100, y: 100, width: 200, height: 100 },
            scale: 2,
            optics: 'flat',
            edgeWidth: 8,
            corner: 0,
          },
        },
      ],
    }));
  try {
    await f.owner.render(f.input);
    const composed = io.render.mock.calls[0]![0].layers[0].source;
    expect(composed.layers).toHaveLength(1);
    const isolated = composed.layers[0].source;
    expect(isolated).toBe(snapshot.mock.results[0]!.value);
    expect(isolated.layers[0].lens.scale).toBe(2);
  } finally {
    snapshot.mockRestore();
    f.owner.dispose();
  }
});

it.each(['shared', 'changed'] as const)(
  'keeps dissolve %s background clocks, orientation and owned clone lifetime through GPU completion',
  async (settings) => {
    const f = fixture();
    Object.assign(f.frame, { timestamp: 1_800_000 });
    const animated: PreviewScene = {
      ...scene,
      background: {
        enabled: true,
        type: 'image',
        assetId: 'bg',
        imageFit: 'cover',
        motion: { mode: 'drift', speed: 50, intensity: 50 },
        layout: { padding: 0, cornerRadius: 0 },
      },
    };
    const { reviewCutTransitionAt } = await import('../../features/video/review/cuts');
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
    const clone = { timestamp: 4_000_000, close: vi.fn() } as unknown as VideoFrame;
    const retained = {
      timestamp: 4,
      rotation: 90 as const,
      flip: true,
      draw: vi.fn(),
      close: vi.fn(),
      toVideoFrame: () => clone,
    };
    if (!animated.background.enabled) throw new Error('Expected background');
    const changed: PreviewScene = {
      ...animated,
      background: { ...animated.background, layout: { ...animated.background.layout, blur: 1 } },
    };
    const sceneAt = vi.fn(async (resultTime: number, _sourceTime: number) =>
      settings === 'changed' && resultTime === 2 ? changed : animated
    );
    let finish!: (value: typeof f.bitmap) => void;
    io.render.mockImplementationOnce(async () => {
      expect(clone.close).not.toHaveBeenCalled();
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    const pending = f.owner.render({
      ...f.input,
      scene: animated,
      sourceTime: 1.8,
      geometry: reviewPresentedGeometry(animated, dimensions, 1.8),
      sceneAt,
      transition: { blend, frames: { left: { ...retained, timestamp: 1.9 }, right: retained } },
    });
    await vi.waitFor(() => expect(io.render).toHaveBeenCalledOnce());
    expect(sceneAt.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      [1.8, 1.8],
      [2, 4],
    ]);
    expect(f.input.painter.draw.mock.calls.map((call) => call[1].currentTime)).toEqual(
      settings === 'shared' ? [1.8] : [1.8, 2]
    );
    const orientations: unknown[] = [];
    const backgrounds: GpuPreviewLayer[] = [];
    const visit = (layers: readonly GpuPreviewLayer[]) => {
      for (const layer of layers) {
        if (layer.orientation) orientations.push(layer.orientation);
        if (layer.cache?.key === 'background') backgrounds.push(layer);
        if ('kind' in layer.source && layer.source.kind === 'group') visit(layer.source.layers);
      }
    };
    visit(io.render.mock.calls[0]![0].layers);
    expect(orientations).toContainEqual({ rotation: 90, flip: true });
    expect(backgrounds).toHaveLength(settings === 'shared' ? 2 : 1);
    if (settings === 'shared') {
      expect(backgrounds[0]!.source).toBe(backgrounds[1]!.source);
      expect(backgrounds[0]!.cache).toEqual(backgrounds[1]!.cache);
    }
    expect(backgrounds.map((layer) => layer.rect)).toEqual(
      (settings === 'shared' ? [1.8, 2] : [1.8]).map((time) =>
        sceneBackgroundDriftRect(
          evaluateSceneBackgroundMotion(animated.background.motion!, time),
          dimensions.canonical.width,
          dimensions.canonical.height
        )
      )
    );
    finish(f.bitmap);
    expect(await pending).toBe(true);
    expect(clone.close).toHaveBeenCalledOnce();
    expect(retained.close).not.toHaveBeenCalled();
    f.owner.dispose();
  }
);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function borrowedAnnotations(attachment: 'viewport' | 'content' = 'viewport') {
  let active = false;
  const bitmaps: Array<{ width: number; height: number; close: ReturnType<typeof vi.fn> }> = [];
  const render = vi.fn(async (_time: number) => {
    if (active) throw new Error('Annotation bitmap batch is already admitted.');
    active = true;
    let requested = false,
      borrowers = 0;
    const bitmap = { width: 100, height: 80, close: vi.fn() };
    bitmaps.push(bitmap);
    const finish = () => {
      if (requested && borrowers === 0 && active) {
        bitmap.close();
        active = false;
      }
    };
    return {
      entries: [
        {
          instance: {
            attachment,
            transform: { x: 0.2, y: 0.3, width: 0.3, height: 0.2, rotation: 0.3 },
          },
          bitmap,
          bitmapBounds: { x: 0, y: 0, width: 1, height: 1 },
        },
      ],
      release() {
        requested = true;
        finish();
      },
      retain() {
        borrowers += 1;
        let released = false;
        return {
          release() {
            if (released) return;
            released = true;
            borrowers -= 1;
            finish();
          },
        };
      },
    };
  });
  const annotations = {
    describe: () => [],
    render,
    prepareGpu: async (...args: Parameters<typeof render>) => {
      const batch = await render(...args);
      return {
        ...batch,
        independent: false,
        entries: batch.entries.map((entry) => ({ ...entry, source: entry.bitmap })),
      };
    },
  } as unknown as NonNullable<
    Parameters<ReturnType<typeof createReviewGpuPreview>['render']>[0]['annotations']
  >;
  return { annotations, bitmaps, render };
}
async function dissolveInput(
  f: ReturnType<typeof fixture>,
  type: 'dissolve' | 'fade-black' = 'dissolve'
) {
  const { reviewCutTransitionAt } = await import('../../features/video/review/cuts');
  Object.assign(f.frame, { timestamp: 1_800_000 });
  const blend = reviewCutTransitionAt(1.8, [
    {
      id: 'cut',
      type,
      seam: 2,
      before: 0.5,
      after: 0.5,
      left: { start: 0, end: 2 },
      right: { start: 4, end: 6 },
    },
  ])!;
  const clone = { timestamp: 4_000_000, close: vi.fn() } as unknown as VideoFrame;
  const retained = { timestamp: 4, draw: vi.fn(), close: vi.fn(), toVideoFrame: () => clone };
  return {
    ...f.input,
    sourceTime: 1.8,
    geometry: reviewPresentedGeometry(scene, dimensions, 1.8),
    transition: { blend, frames: { left: { ...retained, timestamp: 1.9 }, right: retained } },
  };
}

it('scales the live GL pass and both inputs while retaining the display raster and frame phase', async () => {
  const f = fixture(1, true);
  const base = await dissolveInput(f);
  const selection = createGlTransitionSelection('BowTie')!;
  const { color: _color, ...timing } = base.transition.blend.plan;
  const plan = { ...timing, type: 'gl' as const, selection, easing: 'LINEAR' as const };
  const transition = { ...base.transition, blend: { ...base.transition.blend, plan } };
  const present = vi.fn(async (_draw: Parameters<GpuPreviewRenderer['render']>[0]) => {});
  const canvas = {} as HTMLCanvasElement;
  const surface = { canvas, present, dispose: vi.fn() };
  io.create.mockResolvedValue({
    render: io.render,
    dispose: io.dispose,
    allocatedBytes: 0,
    createSurface: () => surface,
  });
  const acquireOutput = vi.fn((_size: typeof dimensions.backing) => ({
    canvas,
    surface,
    release: vi.fn(),
  }));
  const request = {
    ...base,
    transition,
    effectPixelLimit: 160 * 90,
    acquireOutput,
  };

  try {
    const playing = await f.owner.renderPresentation({ ...request, playback: true });
    if (playing) playing.release();
    const paused = await f.owner.renderPresentation({ ...request, playback: false });
    if (paused) paused.release();
    const ordinary = await f.owner.renderPresentation({
      ...f.input,
      acquireOutput,
      effectPixelLimit: request.effectPixelLimit,
      playback: true,
    });
    if (ordinary) ordinary.release();
    const [liveDraw, pausedDraw, ordinaryDraw] = present.mock.calls.map(([draw]) => draw);
    const transitionGroup = (draw: typeof liveDraw) => {
      const source = draw?.layers[0]?.source;
      if (!source || !('kind' in source) || source.kind !== 'group')
        throw new Error('Expected the GL group.');
      return source;
    };
    const live = transitionGroup(liveDraw);
    const full = transitionGroup(pausedDraw);
    const working = { width: 160, height: 90 };
    expect(liveDraw?.output).toEqual(dimensions.backing);
    expect(live).toMatchObject({
      output: working,
      logical: dimensions.canonical,
      composition: { kind: 'gl-transition', selection, progress: transition.blend.incoming },
      layers: [{ source: { output: working } }, { source: { output: working } }],
    });
    expect(full).toMatchObject({
      output: dimensions.backing,
      composition: live.composition,
      layers: [
        { source: { output: dimensions.backing } },
        { source: { output: dimensions.backing } },
      ],
    });
    expect(ordinaryDraw?.output).toEqual(dimensions.backing);
    expect(liveDraw?.sourceRasterPixelLimit).toBe(160 * 90 * 2.25);
    expect(pausedDraw?.sourceRasterPixelLimit).toBeUndefined();
    expect(ordinaryDraw?.sourceRasterPixelLimit).toBe(160 * 90 * 2.25);
    expect(acquireOutput.mock.calls).toHaveLength(3);
    for (const [size] of acquireOutput.mock.calls) expect(size).toEqual(dimensions.backing);
  } finally {
    f.owner.dispose();
  }
});

it.each([
  { directTiming: false, recording: false },
  { directTiming: true, recording: false },
  { directTiming: true, recording: true },
])(
  'adapts GL composition without changing material density (direct timing $directTiming, recording $recording)',
  async ({ directTiming, recording }) => {
    const f = fixture(1, true);
    const base = await dissolveInput(f);
    const { color: _color, ...timing } = base.transition.blend.plan;
    const plan = {
      ...timing,
      type: 'gl' as const,
      selection: createGlTransitionSelection('BowTie')!,
      easing: 'LINEAR' as const,
    };
    let clock = 0;
    let resultTime = 1.6;
    const now = vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const present = vi.fn(async (draw: Parameters<GpuPreviewRenderer['render']>[0]) => {
      draw.onSubmitted?.();
      clock += 50;
    });
    const canvas = {} as HTMLCanvasElement;
    const surface = { canvas, present, dispose: vi.fn() };
    io.create.mockResolvedValue({
      render: io.render,
      dispose: io.dispose,
      allocatedBytes: 0,
      measuresGpuWork: directTiming,
      createSurface: () => surface,
    });
    const scope = new AbortController();
    type Annotations = NonNullable<Parameters<typeof f.owner.render>[0]['annotations']>;
    const prepareGpu = vi.fn<Annotations['prepareGpu']>(async () => ({
      independent: true,
      entries: [],
      release: vi.fn(),
      retain: () => ({ release: vi.fn() }),
    }));
    const annotations: Annotations = {
      ...borrowedAnnotations().annotations,
      prepareGpu,
      warmUpcomingGpu: vi.fn(),
      borrowReadyCutGpu: vi.fn(),
      cancelWarm: vi.fn(),
      dispose: vi.fn(),
    };
    const acquireOutput = () => ({ canvas, surface, release: vi.fn() });
    const working = { width: 160, height: 90 };
    const sampledGpuWork = vi.fn();
    const performanceObserver = recording
      ? Object.assign(() => undefined, {
          sampleGpuWork: () => sampledGpuWork,
        })
      : undefined;

    try {
      if (performanceObserver) {
        const ordinary = await f.owner.renderPresentation({
          ...f.input,
          playback: true,
          acquireOutput,
          performanceObserver,
        });
        expect(ordinary).not.toBe(false);
        if (ordinary) ordinary.release();
        expect(present.mock.lastCall?.[0]).toMatchObject({ diagnosticGpuWork: true });
        present.mockClear();
      }
      const costs = directTiming
        ? [4.5, 4.5, 4.5, 4.5, 25, 25, 25, undefined]
        : [undefined, undefined, undefined, undefined];
      for (const gpuMs of costs) {
        resultTime += 1 / 60;
        const playing = await f.owner.renderPresentation({
          ...base,
          scene: { ...scene },
          effectQualityScene: scene,
          annotations,
          geometry: reviewPresentedGeometry(scene, dimensions, resultTime),
          transition: {
            ...base.transition,
            blend: reviewCutTransitionAt(resultTime, [plan])!,
          },
          fps: 60,
          playback: true,
          preparationSignal: scope.signal,
          effectPixelLimit: working.width * working.height,
          readEffectPlaybackPressure: () => ({ resultTime, readyFrames: 0 }),
          acquireOutput,
          ...(performanceObserver ? { performanceObserver } : {}),
        });
        expect(playing).not.toBe(false);
        if (playing) playing.release();
        const drawn = present.mock.lastCall![0];
        if (directTiming && gpuMs !== undefined) {
          // The frame has already been returned to the publication owner.
          expect(drawn.layers[0]?.source).toMatchObject({ output: working });
          expect(drawn.onGpuWork).toBeDefined();
          expect(drawn.diagnosticGpuWork).toBeUndefined();
          drawn.onGpuWork?.(gpuMs);
        }
      }
      if (recording) expect(sampledGpuWork.mock.calls.flat()).toEqual(costs.slice(0, -1));
      const draws = present.mock.calls.map(([draw]) => draw);
      const mixed = draws.at(-1)!;
      expect(mixed.output).toEqual(dimensions.backing);
      expect(draws.at(-2)?.layers[0]?.source).toMatchObject({ output: working });
      expect(mixed.layers[0]?.source).toMatchObject({
        output: { width: 120, height: 67 },
        logical: dimensions.canonical,
        composition: {
          kind: 'gl-transition',
          selection: plan.selection,
          progress: reviewCutTransitionAt(resultTime, [plan])!.incoming,
        },
        layers: [
          { source: { output: { width: 120, height: 67 } } },
          { source: { output: { width: 120, height: 67 } } },
        ],
      });
      const densities = prepareGpu.mock.calls.map(([, density]) => density);
      expect(densities.length).toBeGreaterThanOrEqual(4);
      for (const density of densities) expect(density).toEqual(densities[0]);
      const fixed = await f.owner.renderPresentation({
        ...base,
        geometry: reviewPresentedGeometry(scene, dimensions, resultTime),
        transition: { ...base.transition, blend: reviewCutTransitionAt(resultTime, [plan])! },
        preparationSignal: scope.signal,
        playback: true,
        acquireOutput,
      });
      if (fixed) fixed.release();
      expect(present.mock.lastCall?.[0].onGpuWork).toBeUndefined();
      expect(present.mock.lastCall?.[0].layers[0]?.source).toMatchObject({
        output: dimensions.backing,
        layers: [
          { source: { output: dimensions.backing } },
          { source: { output: dimensions.backing } },
        ],
      });
    } finally {
      now.mockRestore();
      f.owner.dispose();
    }
  }
);

it('scales GL transition source raster budgets with adapted 30 FPS quality on cold entry and repeat', async () => {
  const f = fixture(1, true);
  const base = await dissolveInput(f);
  const lensRegion = {
    ...createQuickEditZoomRegion({ id: 'lens-3d', at: 0, duration: 4 }),
    perspective: { enabled: true, rotateX: 14, rotateY: 28, rotateZ: 4, strength: 0.7 },
    spotlight: { ...createQuickEditSpotlight(), effect: 'magnify' as const, magnification: 2 },
  };
  const lensScene = { ...scene, zoomRegions: [lensRegion] };
  const { color: _color, ...timing } = base.transition.blend.plan;
  const plan = {
    ...timing,
    type: 'gl' as const,
    selection: createGlTransitionSelection('BowTie')!,
    easing: 'LINEAR' as const,
  };
  let clock = 0;
  let duration = 70;
  let resultTime = 1.6;
  let readyFrames = 4;
  const now = vi.spyOn(performance, 'now').mockImplementation(() => clock);
  const present = vi.fn(async (draw: Parameters<GpuPreviewRenderer['render']>[0]) => {
    draw.onSubmitted?.();
    clock += duration;
  });
  const canvas = {} as HTMLCanvasElement;
  const surface = { canvas, present, dispose: vi.fn() };
  io.create.mockResolvedValue({
    render: io.render,
    dispose: io.dispose,
    allocatedBytes: 0,
    measuresGpuWork: true,
    createSurface: () => surface,
  });
  const acquireOutput = () => ({ canvas, surface, release: vi.fn() });
  const working = { width: 160, height: 90 };
  const workingPixels = working.width * working.height;
  const adaptedPixels = Math.floor(workingPixels * 0.75 ** 2);

  vi.stubGlobal(
    'Path2D',
    class {
      moveTo() {}
      lineTo() {}
      closePath() {}
    }
  );
  try {
    const firstRun = new AbortController();
    for (let i = 0; i < 3; i++) {
      resultTime += 1 / 30;
      readyFrames = 4 - i;
      const frame = await f.owner.renderPresentation({
        ...base,
        scene: { ...lensScene },
        effectQualityScene: lensScene,
        geometry: reviewPresentedGeometry(lensScene, dimensions, resultTime),
        transition: { ...base.transition, blend: reviewCutTransitionAt(resultTime, [plan])! },
        fps: 30,
        playback: true,
        preparationSignal: firstRun.signal,
        effectPixelLimit: workingPixels,
        readEffectPlaybackPressure: () => ({
          resultTime: resultTime - readyFrames / 30,
          readyFrames,
        }),
        acquireOutput,
      });
      expect(frame).not.toBe(false);
      if (frame) frame.release();
      const drawn = present.mock.lastCall![0];
      expect(drawn.layers[0]?.source).toMatchObject({ output: working });
      expect(drawn.sourceRasterPixelLimit).toBe(workingPixels * 4);
      expect(drawn.onGpuWork).toBeDefined();
      drawn.onGpuWork?.(70);
    }

    duration = 22;
    readyFrames = 1;
    for (let i = 0; i < 4; i++) {
      resultTime += 1 / 30;
      const frame = await f.owner.renderPresentation({
        ...base,
        scene: { ...lensScene },
        effectQualityScene: lensScene,
        geometry: reviewPresentedGeometry(lensScene, dimensions, resultTime),
        transition: { ...base.transition, blend: reviewCutTransitionAt(resultTime, [plan])! },
        fps: 30,
        playback: true,
        preparationSignal: firstRun.signal,
        effectPixelLimit: workingPixels,
        readEffectPlaybackPressure: () => ({
          resultTime: resultTime - readyFrames / 30,
          readyFrames,
        }),
        acquireOutput,
      });
      expect(frame).not.toBe(false);
      if (frame) frame.release();
      const drawn = present.mock.lastCall![0];
      expect(drawn.layers[0]?.source).toMatchObject({ output: { width: 120, height: 67 } });
      expect(drawn.sourceRasterPixelLimit).toBe(adaptedPixels * 4);
      drawn.onGpuWork?.(22);
    }

    // Repeat playback starts immediately at the confirmed adapted raster and source budget.
    const repeatRun = new AbortController();
    const repeatTime = 1.6 + 1 / 30;
    const repeated = await f.owner.renderPresentation({
      ...base,
      scene: { ...lensScene },
      effectQualityScene: lensScene,
      geometry: reviewPresentedGeometry(lensScene, dimensions, repeatTime),
      transition: { ...base.transition, blend: reviewCutTransitionAt(repeatTime, [plan])! },
      fps: 30,
      playback: true,
      preparationSignal: repeatRun.signal,
      effectPixelLimit: workingPixels,
      readEffectPlaybackPressure: () => ({ resultTime: repeatTime, readyFrames: 4 }),
      acquireOutput,
    });
    expect(repeated).not.toBe(false);
    if (repeated) repeated.release();
    expect(present.mock.lastCall?.[0].layers[0]?.source).toMatchObject({
      output: { width: 120, height: 67 },
    });
    expect(present.mock.lastCall?.[0].sourceRasterPixelLimit).toBe(adaptedPixels * 4);

    // Ordinary playback frames retain the unscaled source raster budget.
    const ordinary = await f.owner.renderPresentation({
      ...f.input,
      scene: { ...lensScene },
      effectQualityScene: lensScene,
      geometry: reviewPresentedGeometry(lensScene, dimensions, 0.5),
      fps: 30,
      playback: true,
      preparationSignal: repeatRun.signal,
      effectPixelLimit: workingPixels,
      readEffectPlaybackPressure: () => ({ resultTime: 0.5, readyFrames: 4 }),
      acquireOutput,
    });
    expect(ordinary).not.toBe(false);
    if (ordinary) ordinary.release();
    expect(present.mock.lastCall?.[0].sourceRasterPixelLimit).toBe(workingPixels * 4);
  } finally {
    vi.unstubAllGlobals();
    now.mockRestore();
    f.owner.dispose();
  }
});

it('starts 30 FPS 1257x707 GL transitions safely, reuses quality on shifts, invalidates, promotes fast', async () => {
  const currentDimensions = {
    canonical: { width: 1257, height: 707 },
    backing: { width: 1257, height: 707 },
  };
  const displayPixels = 1257 * 707;
  const level1Pixels = Math.floor(displayPixels * 0.75 ** 2);
  const level1Output = { width: 942, height: 530 };
  const makeLensRegion = (at: number) => ({
    ...createQuickEditZoomRegion({ id: 'lens-3d', at, duration: 4 }),
    perspective: { enabled: true, rotateX: 14, rotateY: 28, rotateZ: 4, strength: 0.7 },
    spotlight: { ...createQuickEditSpotlight(), effect: 'magnify' as const, magnification: 2 },
  });

  // 1) Mid-tier GPU: cold 30 FPS 1257x707 heavy GL entry starts at safe level 1,
  // confirms level 1, reuses it immediately on the first pass after shifting the transition
  // and overlapping 3D/lens effects, and resets to full resolution when those effects are removed.
  const mid = fixture(1, true);
  const midBase = await dissolveInput(mid);
  const { color: _midColor, ...midTiming } = midBase.transition.blend.plan;
  const originalPlan = {
    ...midTiming,
    type: 'gl' as const,
    selection: createGlTransitionSelection('BowTie')!,
    easing: 'LINEAR' as const,
  };
  const originalScene = { ...scene, zoomRegions: [makeLensRegion(0)] };
  let clock = 0;
  let duration = 24;
  const now = vi.spyOn(performance, 'now').mockImplementation(() => clock);
  const present = vi.fn(async (draw: Parameters<GpuPreviewRenderer['render']>[0]) => {
    draw.onSubmitted?.();
    clock += duration;
  });
  const canvas = {} as HTMLCanvasElement;
  const surface = { canvas, present, dispose: vi.fn() };
  io.create.mockResolvedValue({
    render: io.render,
    dispose: io.dispose,
    allocatedBytes: 0,
    measuresGpuWork: true,
    createSurface: () => surface,
  });
  const acquireOutput = () => ({ canvas, surface, release: vi.fn() });

  vi.stubGlobal(
    'Path2D',
    class {
      moveTo() {}
      lineTo() {}
      closePath() {}
    }
  );
  try {
    try {
      const coldRun = new AbortController();
      let resultTime = 1.6;
      for (let i = 0; i < 4; i++) {
        resultTime += 1 / 30;
        const frame = await mid.owner.renderPresentation({
          ...midBase,
          dimensions: currentDimensions,
          scene: { ...originalScene },
          effectQualityScene: originalScene,
          geometry: reviewPresentedGeometry(originalScene, currentDimensions, resultTime),
          transition: {
            ...midBase.transition,
            blend: reviewCutTransitionAt(resultTime, [originalPlan])!,
          },
          fps: 30,
          playback: true,
          preparationSignal: coldRun.signal,
          effectPixelLimit: displayPixels,
          readEffectPlaybackPressure: () => ({ resultTime: resultTime - 3 / 30, readyFrames: 3 }),
          acquireOutput,
        });
        expect(frame).not.toBe(false);
        if (frame) frame.release();
        const drawn = present.mock.lastCall![0];
        expect(drawn.output).toEqual(currentDimensions.backing);
        expect(drawn.layers[0]?.source).toMatchObject({ output: level1Output });
        expect(drawn.sourceRasterPixelLimit).toBe(level1Pixels * 4);
        drawn.onGpuWork?.(24);
      }

      // Shift both the cut transition and overlapping 3D/lens region to a new timeline range:
      // new scene object, new plan object, and new playback AbortSignal.
      const shiftedScene = { ...scene, zoomRegions: [makeLensRegion(3.5)] };
      const shiftedPlan = {
        ...originalPlan,
        id: 'cut-shifted',
        seam: 5,
        left: { start: 0, end: 5 },
        right: { start: 7, end: 9 },
      };
      const shiftedTime = 4.6 + 1 / 30;
      const shiftedRun = new AbortController();
      const shifted = await mid.owner.renderPresentation({
        ...midBase,
        dimensions: currentDimensions,
        scene: { ...shiftedScene },
        effectQualityScene: shiftedScene,
        geometry: reviewPresentedGeometry(shiftedScene, currentDimensions, shiftedTime),
        transition: {
          ...midBase.transition,
          blend: reviewCutTransitionAt(shiftedTime, [shiftedPlan])!,
        },
        fps: 30,
        playback: true,
        preparationSignal: shiftedRun.signal,
        effectPixelLimit: displayPixels,
        readEffectPlaybackPressure: () => ({ resultTime: shiftedTime - 3 / 30, readyFrames: 3 }),
        acquireOutput,
      });
      expect(shifted).not.toBe(false);
      if (shifted) shifted.release();
      expect(present.mock.lastCall?.[0].layers[0]?.source).toMatchObject({ output: level1Output });
      expect(present.mock.lastCall?.[0].sourceRasterPixelLimit).toBe(level1Pixels * 4);

      // Removing the overlapping 3D/lens effects invalidates the heavy workload and keeps full 1257x707.
      const plainScene = { ...scene, zoomRegions: [] };
      const plain = await mid.owner.renderPresentation({
        ...midBase,
        dimensions: currentDimensions,
        scene: { ...plainScene },
        effectQualityScene: plainScene,
        geometry: reviewPresentedGeometry(plainScene, currentDimensions, shiftedTime),
        transition: {
          ...midBase.transition,
          blend: reviewCutTransitionAt(shiftedTime, [shiftedPlan])!,
        },
        fps: 30,
        playback: true,
        preparationSignal: new AbortController().signal,
        effectPixelLimit: displayPixels,
        readEffectPlaybackPressure: () => ({ resultTime: shiftedTime - 3 / 30, readyFrames: 3 }),
        acquireOutput,
      });
      expect(plain).not.toBe(false);
      if (plain) plain.release();
      expect(present.mock.lastCall?.[0].layers[0]?.source).toMatchObject({
        output: currentDimensions.backing,
      });
    } finally {
      mid.owner.dispose();
    }

    // 2) Fast GPU: cold 30 FPS 1257x707 heavy GL entry promotes from level 1 back to full 1257x707
    // inside the first pass, confirms level 0, and stays at full 1257x707 after a timeline shift.
    const fast = fixture(1, true);
    const fastBase = await dissolveInput(fast);
    io.create.mockResolvedValue({
      render: io.render,
      dispose: io.dispose,
      allocatedBytes: 0,
      measuresGpuWork: true,
      createSurface: () => surface,
    });
    present.mockClear();
    duration = 10;
    try {
      const fastRun = new AbortController();
      let resultTime = 1.6;
      for (let i = 0; i < 2; i++) {
        resultTime += 1 / 30;
        const frame = await fast.owner.renderPresentation({
          ...fastBase,
          dimensions: currentDimensions,
          scene: { ...originalScene },
          effectQualityScene: originalScene,
          geometry: reviewPresentedGeometry(originalScene, currentDimensions, resultTime),
          transition: {
            ...fastBase.transition,
            blend: reviewCutTransitionAt(resultTime, [originalPlan])!,
          },
          fps: 30,
          playback: true,
          preparationSignal: fastRun.signal,
          effectPixelLimit: displayPixels,
          readEffectPlaybackPressure: () => ({ resultTime: resultTime - 4 / 30, readyFrames: 4 }),
          acquireOutput,
        });
        expect(frame).not.toBe(false);
        if (frame) frame.release();
        const drawn = present.mock.lastCall![0];
        expect(drawn.layers[0]?.source).toMatchObject({ output: level1Output });
        drawn.onGpuWork?.(10);
      }
      for (let i = 0; i < 2; i++) {
        resultTime += 1 / 30;
        const frame = await fast.owner.renderPresentation({
          ...fastBase,
          dimensions: currentDimensions,
          scene: { ...originalScene },
          effectQualityScene: originalScene,
          geometry: reviewPresentedGeometry(originalScene, currentDimensions, resultTime),
          transition: {
            ...fastBase.transition,
            blend: reviewCutTransitionAt(resultTime, [originalPlan])!,
          },
          fps: 30,
          playback: true,
          preparationSignal: fastRun.signal,
          effectPixelLimit: displayPixels,
          readEffectPlaybackPressure: () => ({ resultTime: resultTime - 4 / 30, readyFrames: 4 }),
          acquireOutput,
        });
        expect(frame).not.toBe(false);
        if (frame) frame.release();
        const drawn = present.mock.lastCall![0];
        expect(drawn.layers[0]?.source).toMatchObject({ output: currentDimensions.backing });
        expect(drawn.sourceRasterPixelLimit).toBe(displayPixels * 4);
        drawn.onGpuWork?.(16);
      }

      const shiftedScene = { ...scene, zoomRegions: [makeLensRegion(3.5)] };
      const shiftedPlan = {
        ...originalPlan,
        id: 'cut-shifted-fast',
        seam: 5,
        left: { start: 0, end: 5 },
        right: { start: 7, end: 9 },
      };
      const shiftedTime = 4.6 + 1 / 30;
      const shiftedFast = await fast.owner.renderPresentation({
        ...fastBase,
        dimensions: currentDimensions,
        scene: { ...shiftedScene },
        effectQualityScene: shiftedScene,
        geometry: reviewPresentedGeometry(shiftedScene, currentDimensions, shiftedTime),
        transition: {
          ...fastBase.transition,
          blend: reviewCutTransitionAt(shiftedTime, [shiftedPlan])!,
        },
        fps: 30,
        playback: true,
        preparationSignal: new AbortController().signal,
        effectPixelLimit: displayPixels,
        readEffectPlaybackPressure: () => ({ resultTime: shiftedTime - 4 / 30, readyFrames: 4 }),
        acquireOutput,
      });
      expect(shiftedFast).not.toBe(false);
      if (shiftedFast) shiftedFast.release();
      expect(present.mock.lastCall?.[0].layers[0]?.source).toMatchObject({
        output: currentDimensions.backing,
      });
      expect(present.mock.lastCall?.[0].sourceRasterPixelLimit).toBe(displayPixels * 4);
    } finally {
      fast.owner.dispose();
    }
  } finally {
    vi.unstubAllGlobals();
    now.mockRestore();
  }
});

it('steps down 30 FPS 1257x707 GL raster 0->1->2 under alternating timing and undefined backlog', async () => {
  const currentDimensions = {
    canonical: { width: 1257, height: 707 },
    backing: { width: 1257, height: 707 },
  };
  const displayPixels = 1257 * 707;
  const level1Output = { width: 942, height: 530 };
  const level2Output = { width: 707, height: 397 };
  const f = fixture(1, true);
  const base = await dissolveInput(f);
  const { color: _color, ...timing } = base.transition.blend.plan;
  const plan = {
    ...timing,
    type: 'gl' as const,
    selection: createGlTransitionSelection('BowTie')!,
    easing: 'LINEAR' as const,
  };
  let clock = 0;
  const now = vi.spyOn(performance, 'now').mockImplementation(() => clock);
  const present = vi.fn(async (draw: Parameters<GpuPreviewRenderer['render']>[0]) => {
    draw.onSubmitted?.();
    clock += 190;
  });
  const canvas = {} as HTMLCanvasElement;
  const surface = { canvas, present, dispose: vi.fn() };
  io.create.mockResolvedValue({
    render: io.render,
    dispose: io.dispose,
    allocatedBytes: 0,
    measuresGpuWork: true,
    createSurface: () => surface,
  });
  const acquireOutput = () => ({ canvas, surface, release: vi.fn() });

  try {
    const run = new AbortController();
    let resultTime = 1.6;
    const expectedOutputs = [
      currentDimensions.backing,
      currentDimensions.backing,
      currentDimensions.backing,
      level1Output,
      level1Output,
      level1Output,
      level2Output,
    ];
    for (let i = 0; i < expectedOutputs.length; i++) {
      resultTime += 1 / 30;
      const frame = await f.owner.renderPresentation({
        ...base,
        dimensions: currentDimensions,
        scene: { ...scene },
        effectQualityScene: scene,
        geometry: reviewPresentedGeometry(scene, currentDimensions, resultTime),
        transition: {
          ...base.transition,
          blend: reviewCutTransitionAt(resultTime, [plan])!,
        },
        fps: 30,
        playback: true,
        preparationSignal: run.signal,
        effectPixelLimit: displayPixels,
        readEffectPlaybackPressure: () => ({ resultTime, readyFrames: 0 }),
        acquireOutput,
      });
      expect(frame).not.toBe(false);
      if (frame) frame.release();
      const drawn = present.mock.lastCall![0];
      expect(drawn.output).toEqual(currentDimensions.backing);
      expect(drawn.layers[0]?.source).toMatchObject({ output: expectedOutputs[i] });
      drawn.onGpuWork?.(i % 2 === 0 ? 24 : undefined);
    }
  } finally {
    now.mockRestore();
    f.owner.dispose();
  }
});

it('removes the isolated single-exposure window only during ordinary spatial playback', async () => {
  const f = fixture(1, true);
  const region = {
    ...createQuickEditZoomRegion({ id: 'spatial', at: 0, duration: 4 }),
    perspective: { enabled: true, rotateX: 14, rotateY: 32, rotateZ: 5, strength: 0.7 },
  };
  const spatial = { ...scene, zoomRegions: [region] };
  const present = vi.fn(async (_draw: Parameters<GpuPreviewRenderer['render']>[0]) => {});
  const canvas = {} as HTMLCanvasElement;
  const surface = { canvas, present, dispose: vi.fn() };
  io.create.mockResolvedValue({
    render: io.render,
    dispose: io.dispose,
    allocatedBytes: 0,
    createSurface: () => surface,
  });
  const acquireOutput = () => ({ canvas, surface, release: vi.fn() });
  const input = {
    ...f.input,
    scene: spatial,
    geometry: reviewPresentedGeometry(spatial, dimensions, 1),
    acquireOutput,
  };
  try {
    const playing = await f.owner.renderPresentation({ ...input, playback: true });
    expect(playing).not.toBe(false);
    if (playing) playing.release();
    const direct = present.mock.lastCall![0];
    expect(direct.output).toEqual(dimensions.backing);
    expect(direct.layers[0]!.source).toMatchObject({
      output: dimensions.backing,
      layers: [expect.anything(), expect.objectContaining({ source: f.frame })],
    });
    const paused = await f.owner.renderPresentation({ ...input, playback: false });
    expect(paused).not.toBe(false);
    if (paused) paused.release();
    const reference = present.mock.lastCall![0];
    expect(reference.layers[0]!.source).toMatchObject({
      output: dimensions.backing,
      layers: [
        expect.anything(),
        {
          source: {
            output: dimensions.backing,
            logical: dimensions.canonical,
            layers: [expect.objectContaining({ source: f.frame })],
          },
        },
      ],
    });
    // Geometry of the projected body is identical with and without the isolated destination.
    const live = direct.layers[0]!.source as GpuPreviewGroup;
    const full = reference.layers[0]!.source as GpuPreviewGroup;
    expect(live.layers[1]).toEqual((full.layers[1]!.source as GpuPreviewGroup).layers[0]);
  } finally {
    f.owner.dispose();
  }
});

it('projects content text inside both GPU GL endpoints and paints screen text after the join', async () => {
  const f = fixture();
  const base = await dissolveInput(f);
  const viewport = createReviewAnnotationTextClip('screen', 'Screen', 1.7, 1.9, 0);
  const content = { ...viewport, id: 'content', attachment: 'content' as const, order: 1 };
  const titled: PreviewScene = {
    ...scene,
    annotationEffects: {
      lane: { enabled: true, instances: [], textClips: [viewport, content] },
      segments: [],
      snapshots: [],
    },
  };
  const { color: _color, ...timing } = base.transition.blend.plan;
  const plan = {
    ...timing,
    type: 'gl' as const,
    selection: createGlTransitionSelection('BowTie')!,
    easing: 'LINEAR' as const,
  };
  const paint = vi.spyOn(annotationText, 'drawReviewAnnotationText').mockImplementation(() => {});
  try {
    expect(
      await f.owner.render({
        ...base,
        scene: titled,
        geometry: reviewPresentedGeometry(titled, dimensions, 1.8, {
          scale: 2,
          centerX: 0.5,
          centerY: 0.5,
        }),
        transition: { ...base.transition, blend: { ...base.transition.blend, plan } },
      })
    ).toBe(true);
    expect(paint.mock.calls.map(([, clip, time]) => [clip.id, time])).toEqual([
      ['content', 1.8],
      ['content', 1.8],
      ['screen', 1.8],
    ]);
    const rasters = paint.mock.calls.map(([context]) => {
      const resource = f.allocate.mock.results.find(({ value }) => value.context === context);
      if (!resource) throw new Error('Expected the text raster lease.');
      return resource.value.canvas;
    });
    const request: Parameters<GpuPreviewRenderer['render']>[0] = io.render.mock.calls[0]![0];
    const join = request.layers[0]!.source;
    if (!('kind' in join) || join.kind !== 'group') throw new Error('Expected the GL join.');
    expect(join.composition?.kind).toBe('gl-transition');
    expect(join.layers).toHaveLength(2);
    for (const [index, layer] of join.layers.entries()) {
      const endpoint = layer.source;
      if (!('kind' in endpoint) || endpoint.kind !== 'group')
        throw new Error('Expected a composed GL endpoint.');
      const projected = endpoint.layers.find(
        ({ source }) =>
          'kind' in source &&
          source.kind === 'group' &&
          source.layers.some((item) => item.source === rasters[index] && item.operationClip)
      );
      expect(projected?.inverse).toBeDefined();
    }
    expect(request.layers.filter((layer) => layer.source === rasters[2])).toHaveLength(1);
  } finally {
    paint.mockRestore();
    f.owner.dispose();
  }
});

it('keeps raw annotation outputs through a controlled fence and disposes without a late publication', async () => {
  const f = fixture();
  const annotation = borrowedAnnotations();
  const fence = deferred<typeof f.bitmap>();
  const entered = deferred<void>();
  io.render.mockImplementationOnce(() => {
    entered.resolve();
    return fence.promise;
  });
  const pending = f.owner.render({ ...f.input, annotations: annotation.annotations });
  const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  await entered.promise;
  expect(annotation.bitmaps[0]!.close).not.toHaveBeenCalled();
  f.owner.dispose();
  expect(annotation.bitmaps[0]!.close).not.toHaveBeenCalled();
  expect(f.released).not.toHaveBeenCalled();
  fence.resolve(f.bitmap);
  await rejected;
  expect(annotation.bitmaps[0]!.close).toHaveBeenCalledOnce();
  expect(f.bitmap.close).toHaveBeenCalledOnce();
  expect(f.context.drawImage).not.toHaveBeenCalled();
});
it('holds annotated dissolve outputs through the final fence and admits endpoint batches sequentially', async () => {
  const f = fixture();
  const annotation = borrowedAnnotations();
  const gates = [deferred<ImageBitmap>(), deferred<ImageBitmap>(), deferred<ImageBitmap>()];
  const submitted = [deferred<void>(), deferred<void>(), deferred<void>()];
  const outputs = Array.from({ length: 3 }, () => ({ width: 320, height: 180, close: vi.fn() }));
  io.render.mockImplementation(() => {
    const index = io.render.mock.calls.length - 1;
    submitted[index]!.resolve();
    return gates[index]!.promise;
  });
  const input = await dissolveInput(f);
  const pending = f.owner.render({ ...input, annotations: annotation.annotations });
  await submitted[0]!.promise;
  expect(annotation.render).toHaveBeenCalledOnce();
  expect(annotation.bitmaps[0]!.close).not.toHaveBeenCalled();
  gates[0]!.resolve(outputs[0]!);
  await submitted[1]!.promise;
  expect(annotation.render.mock.calls.map(([time]) => time)).toEqual([1.8, 2]);
  expect(annotation.bitmaps[0]!.close).toHaveBeenCalledOnce();
  expect(annotation.bitmaps[1]!.close).not.toHaveBeenCalled();
  expect(outputs[0]!.close).not.toHaveBeenCalled();
  gates[1]!.resolve(outputs[1]!);
  await submitted[2]!.promise;
  expect(annotation.bitmaps[1]!.close).toHaveBeenCalledOnce();
  expect(outputs[0]!.close).not.toHaveBeenCalled();
  expect(outputs[1]!.close).not.toHaveBeenCalled();
  expect(
    vi
      .mocked(f.resources.bytes)
      .mock.results.every(
        (result) =>
          result.type === 'return' && vi.mocked(result.value.release).mock.calls.length === 0
      )
  ).toBe(true);
  const final = io.render.mock.calls[2]![0].layers[0].source.layers;
  expect(final[0].source).toBe(outputs[0]);
  expect(final[1].source).toBe(outputs[1]);
  expect(final[1].opacity).toBe(input.transition.blend.incoming);
  gates[2]!.resolve(outputs[2]!);
  expect(await pending).toBe(true);
  expect(outputs.every((bitmap) => bitmap.close.mock.calls.length === 1)).toBe(true);
  expect(
    vi
      .mocked(f.resources.bytes)
      .mock.calls.filter(([role]) => role === 'preview-gpu-annotation-endpoint')
  ).toEqual([
    ['preview-gpu-annotation-endpoint', 320 * 180 * 4],
    ['preview-gpu-annotation-endpoint', 320 * 180 * 4],
  ]);
  for (const result of vi.mocked(f.resources.bytes).mock.results)
    if (result.type === 'return') expect(result.value.release).toHaveBeenCalledOnce();
  expect(f.context.drawImage).toHaveBeenCalledWith(outputs[2], 0, 0);
  f.owner.dispose();
});
it.each([0, 1, 2])(
  'drains and releases annotated endpoint resources when submission %s fails',
  async (failed) => {
    const f = fixture();
    const annotation = borrowedAnnotations();
    const outputs: Array<{ close: ReturnType<typeof vi.fn> }> = [];
    const error = new Error('Annotation GPU contract failure');
    io.render.mockImplementation(async () => {
      if (io.render.mock.calls.length - 1 === failed) throw error;
      const output = { width: 320, height: 180, close: vi.fn() };
      outputs.push(output);
      return output;
    });
    const input = await dissolveInput(f);
    await expect(f.owner.render({ ...input, annotations: annotation.annotations })).rejects.toBe(
      error
    );
    expect(outputs.every((bitmap) => bitmap.close.mock.calls.length === 1)).toBe(true);
    expect(annotation.bitmaps.every((bitmap) => bitmap.close.mock.calls.length === 1)).toBe(true);
    expect(f.context.drawImage).not.toHaveBeenCalled();
    f.owner.dispose();
  }
);
it('does not admit a later annotation endpoint after an external abort during the first fence', async () => {
  const f = fixture();
  const annotation = borrowedAnnotations();
  const gate = deferred<ImageBitmap>();
  const submitted = deferred<void>();
  const bitmap = { width: 320, height: 180, close: vi.fn() };
  io.render.mockImplementationOnce(() => {
    submitted.resolve();
    return gate.promise;
  });
  const controller = new AbortController();
  const input = await dissolveInput(f);
  const pending = f.owner.render({
    ...input,
    annotations: annotation.annotations,
    signal: controller.signal,
  });
  const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  await submitted.promise;
  controller.abort();
  expect(annotation.bitmaps[0]!.close).not.toHaveBeenCalled();
  gate.resolve(bitmap);
  await rejected;
  expect(annotation.render).toHaveBeenCalledOnce();
  expect(annotation.bitmaps[0]!.close).toHaveBeenCalledOnce();
  expect(bitmap.close).toHaveBeenCalledOnce();
  expect(f.context.drawImage).not.toHaveBeenCalled();
  f.owner.dispose();
});
it('refuses endpoint bitmap allocation before GPU submission and releases the acquired annotation batch', async () => {
  const f = fixture();
  const annotation = borrowedAnnotations();
  vi.mocked(f.resources.bytes).mockImplementation((role) => {
    if (role === 'preview-gpu-annotation-endpoint') throw new Error('Endpoint admission refused');
    return { release() {} };
  });
  const input = await dissolveInput(f);
  await expect(f.owner.render({ ...input, annotations: annotation.annotations })).rejects.toThrow(
    'Endpoint admission refused'
  );
  expect(io.render).not.toHaveBeenCalled();
  expect(annotation.render).toHaveBeenCalledOnce();
  expect(annotation.bitmaps[0]!.close).toHaveBeenCalledOnce();
  f.owner.dispose();
});
it('releases annotation outputs after endpoint device failure before fallback', async () => {
  const f = fixture();
  const annotation = borrowedAnnotations();
  io.render.mockRejectedValueOnce(new GpuPreviewDeviceError('Device lost'));
  expect(
    await f.owner.render({ ...(await dissolveInput(f)), annotations: annotation.annotations })
  ).toBe(false);
  expect(annotation.bitmaps[0]!.close).toHaveBeenCalledOnce();
  expect(annotation.render).toHaveBeenCalledOnce();
  expect(f.context.drawImage).not.toHaveBeenCalled();
  f.owner.dispose();
});

it('aborts annotation warm ownership when the provider fails during a later frame', async () => {
  const f = fixture();
  const annotation = borrowedAnnotations();
  const warmUpcomingGpu = vi.fn<typeof annotation.annotations.warmUpcomingGpu>();
  const annotations = { ...annotation.annotations, warmUpcomingGpu };
  io.create.mockResolvedValue({
    render: io.render,
    dispose: io.dispose,
    allocatedBytes: 0,
    preparePipelines: vi.fn(async () => {}),
  });
  expect(await f.owner.render({ ...f.input, annotations })).toBe(true);
  const signal = warmUpcomingGpu.mock.lastCall![0].signal;
  expect(signal.aborted).toBe(false);
  io.render.mockRejectedValueOnce(new GpuPreviewDeviceError('Device lost'));
  expect(await f.owner.render({ ...f.input, annotations })).toBe(false);
  expect(signal.aborted).toBe(true);
  expect(warmUpcomingGpu).toHaveBeenCalledOnce();
  expect(annotation.bitmaps.every((bitmap) => bitmap.close.mock.calls.length === 1)).toBe(true);
  f.owner.dispose();
});

it('uses a scaled GL working raster only for cut annotation samples', async () => {
  const f = fixture();
  const annotation = borrowedAnnotations();
  const warmUpcomingGpu = vi.fn<typeof annotation.annotations.warmUpcomingGpu>();
  const annotations = { ...annotation.annotations, warmUpcomingGpu };
  const canvas = {} as HTMLCanvasElement;
  const surface = { canvas, present: vi.fn(async () => {}), dispose: vi.fn() };
  io.create.mockResolvedValue({
    render: io.render,
    dispose: io.dispose,
    allocatedBytes: 0,
    createSurface: () => surface,
    preparePipelines: vi.fn(async () => {}),
  });
  const result = await f.owner.renderPresentation({
    ...f.input,
    annotations,
    playback: true,
    effectPixelLimit: 160 * 90,
    acquireOutput: () => ({ canvas, surface, release: vi.fn() }),
    annotationCutInputs: {
      cut: {
        id: 'cut',
        type: 'gl',
        selection: createGlTransitionSelection('BowTie')!,
        easing: 'LINEAR',
        seam: 3,
        before: 0.3,
        after: 0.3,
        left: { start: 0, end: 3 },
        right: { start: 4, end: 6 },
      },
      mapRevision: 7,
      samples: [{ time: 3, firstUse: 2.7 }],
    },
  });
  if (result) result.release();
  const args = warmUpcomingGpu.mock.lastCall![0];
  expect(args.densityAt(2.5).viewport).toEqual({ width: 0.5, height: 0.5 });
  expect(args.inputs).toEqual([scene, dimensions]);
  expect(args.cutInputs?.rasters?.map((raster) => raster.densityAt(3).viewport)).toEqual([
    { width: 0.25, height: 0.25 },
  ]);
  f.owner.dispose();
});

it('releases the completed endpoint when acquisition of the next annotation batch fails', async () => {
  const f = fixture();
  const annotation = borrowedAnnotations();
  const initial = annotation.render.getMockImplementation()!;
  annotation.render
    .mockImplementationOnce(initial)
    .mockRejectedValueOnce(new Error('Annotation decode failed'));
  const input = await dissolveInput(f);
  await expect(f.owner.render({ ...input, annotations: annotation.annotations })).rejects.toThrow(
    'Annotation decode failed'
  );
  expect(io.render).toHaveBeenCalledOnce();
  expect(f.bitmap.close).toHaveBeenCalledOnce();
  expect(annotation.bitmaps[0]!.close).toHaveBeenCalledOnce();
  expect(f.context.drawImage).not.toHaveBeenCalled();
  f.owner.dispose();
});

it('repaints a reused slot when the borrowed image identity changes', async () => {
  const f = fixture();
  const image = { width: 320, height: 180 } as ImageBitmap;
  const replacement = { width: 320, height: 180 } as ImageBitmap;
  await f.owner.render({ ...f.input, image });
  await f.owner.render({ ...f.input, image: replacement });
  expect(f.input.painter.draw.mock.calls.map(([, paint]) => paint)).toEqual([
    expect.objectContaining({ image }),
    expect.objectContaining({ image: replacement }),
  ]);
  expect(f.painters).toHaveLength(1);
  f.owner.dispose();
});

function directFixture(maximumInFlight: 1 | 2 = 1, preparedScene = false) {
  const f = fixture(maximumInFlight, preparedScene);
  const canvas = { ...dimensions.backing } as HTMLCanvasElement;
  const present = vi
    .fn<(request: Parameters<GpuPreviewRenderer['render']>[0]) => Promise<void>>()
    .mockResolvedValue(undefined);
  const surface = { canvas, present, dispose: vi.fn() };
  let allocatedBytes = 128;
  const backend = {
    render: io.render,
    dispose: io.dispose,
    createSurface: vi.fn((_canvas: HTMLCanvasElement) => surface),
    get allocatedBytes() {
      return allocatedBytes;
    },
  };
  const releaseOutput = vi.fn();
  const acquireOutput = vi.fn(
    (_size: { width: number; height: number }, provider: GpuPreviewRenderer) => {
      const bound = provider.createSurface?.(canvas);
      if (!bound) throw new Error('Expected surface API');
      return { canvas, surface: bound, release: releaseOutput };
    }
  );
  io.create.mockResolvedValue(backend);
  const { context: _context, ...input } = f.input;
  return {
    ...f,
    input: { ...input, acquireOutput },
    bitmapInput: f.input,
    canvas,
    present,
    surface,
    backend,
    acquireOutput,
    releaseOutput,
    setAllocatedBytes(value: number) {
      allocatedBytes = value;
    },
  };
}

it('lends the same immutable window shadow to both Gallery presentation slots', async () => {
  const f = directFixture(2, true);
  const authored: PreviewScene = {
    ...scene,
    background: {
      enabled: true,
      type: 'solid',
      color: '#315f7dff',
      layout: { padding: 38, cornerRadius: 16, shadow: { color: '#181828cc', intensity: 55 } },
    },
  };
  const input = {
    ...f.input,
    scene: authored,
    geometry: reviewPresentedGeometry(authored, dimensions, 2),
    playback: true,
  };
  const entered = deferred<void>();
  const finish = deferred<void>();
  f.present.mockImplementationOnce(() => {
    entered.resolve();
    return finish.promise;
  });
  const first = f.owner.renderPresentation(input);
  try {
    await entered.promise;
    const second = await f.owner.renderPresentation(input);
    if (second) second.release();
    expect(
      f.allocate.mock.calls.filter(([role]) => role === 'preview-gpu-decoration')
    ).toHaveLength(1);
    const shadowLayers = (layers: readonly GpuPreviewLayer[]): GpuPreviewLayer[] =>
      layers.flatMap((layer) => [
        ...(layer.cache?.key === 'decoration' ? [layer] : []),
        ...('kind' in layer.source && layer.source.kind === 'group'
          ? shadowLayers(layer.source.layers)
          : []),
      ]);
    const [left, right] = f.present.mock.calls.map(([request]) => shadowLayers(request.layers)[0]!);
    expect(left).toBeDefined();
    expect(right?.source).toBe(left!.source);
    expect(right?.cache?.revision).toBe(left!.cache?.revision);
    expect(right?.cache?.deviceShared).toBe(true);
    expect(right?.rect).toEqual(left!.rect);
  } finally {
    finish.resolve();
    const frame = await first;
    if (frame) frame.release();
    f.owner.dispose();
  }
});

it('bounds only filtered motion exposures during live Gallery presentation', async () => {
  const f = directFixture(1, true);
  const region = createQuickEditZoomRegion({ id: 'moving-focus', at: 0, duration: 4 });
  region.transform.scale = 1.4;
  region.enter.duration = 2;
  region.motionBlur = { enter: { enabled: true, strength: 0.5 } };
  region.depthOfField = {
    enabled: true,
    mode: 'area',
    x: 0.5,
    y: 0.5,
    width: 0.2,
    softness: 0.25,
    strength: 0.6,
  };
  const moving = { ...scene, zoomRegions: [region] };
  const input = {
    ...f.input,
    scene: moving,
    geometry: reviewPresentedGeometry(moving, dimensions, 1),
  };
  const exposures = (
    layers: readonly GpuPreviewLayer[],
    matches: (layer: GpuPreviewLayer) => boolean
  ): GpuPreviewLayer[] =>
    layers.flatMap((layer) => {
      if (matches(layer)) return [layer];
      return 'kind' in layer.source && layer.source.kind === 'group'
        ? exposures(layer.source.layers, matches)
        : [];
    });
  const expectRaster = (
    layers: readonly GpuPreviewLayer[],
    size: typeof dimensions.backing,
    count: number
  ) => {
    const filtered = exposures(layers, (layer) => !!layer.depth);
    expect(filtered).toHaveLength(count);
    expect(filtered.map((layer) => layer.source)).toEqual(
      Array.from({ length: count }, () =>
        expect.objectContaining({ output: size, logical: dimensions.canonical })
      )
    );
    return filtered;
  };
  const present = async (next: Parameters<typeof f.owner.renderPresentation>[0]) => {
    const output = await f.owner.renderPresentation(next);
    if (!output) throw new Error('Expected WebGPU presentation');
    expect(output.bufferedPlayback).toBe(true);
    output.release();
    return f.present.mock.lastCall![0];
  };
  const paused = await present(input);
  const pausedPhases = expectRaster(paused.layers, dimensions.canonical, 5);
  expect(new Set(pausedPhases.map((layer) => layer.source)).size).toBe(5);
  const selectedDimensions = { ...dimensions, backing: { width: 576, height: 324 } };
  const spatial = {
    ...moving,
    zoomRegions: [
      {
        ...region,
        transform: { ...region.transform, scale: 1 },
        perspective: { enabled: true, rotateX: 14, rotateY: 32, rotateZ: 5, strength: 0.7 },
      },
    ],
  };
  const selectedInput = {
    ...input,
    scene: spatial,
    dimensions: selectedDimensions,
    geometry: reviewPresentedGeometry(spatial, selectedDimensions, 1),
  };
  const reference = expectRaster((await present(selectedInput)).layers, dimensions.canonical, 5);
  const selected = await present({ ...selectedInput, pausedAtPlaybackQuality: true });
  const selectedPhases = expectRaster(selected.layers, dimensions.canonical, 5);
  expect(new Set(selectedPhases.map((layer) => layer.source)).size).toBe(1);
  expect(selectedPhases.map(({ inverse, depth, opacity }) => [inverse, depth, opacity])).toEqual(
    reference.map(({ inverse, depth, opacity }) => [inverse, depth, opacity])
  );
  expect(selected.output).toEqual(selectedDimensions.backing);
  const live = await present({ ...input, playback: true });
  expect(live.output).toEqual(dimensions.backing);
  const projected = exposures(live.layers, (layer) => layer.blend === 'add');
  const placement = ({ rect, inverse, blend, opacity }: GpuPreviewLayer) => ({
    rect,
    inverse,
    blend,
    opacity,
  });
  expect(projected.map(placement)).toEqual(pausedPhases.map(placement));
  expect(new Set(projected.map((layer) => layer.source)).size).toBe(1);
  const filtered = expectRaster(live.layers, dimensions.backing, 5);
  expect(new Set(filtered).size).toBe(1);
  expect(filtered[0]!.depth).toEqual(pausedPhases[2]!.depth);
  const held = await present({
    ...input,
    geometry: reviewPresentedGeometry(moving, dimensions, 3),
    playback: true,
  });
  expectRaster(held.layers, dimensions.canonical, 1);
  await f.owner.render({ ...f.bitmapInput, scene: moving, geometry: input.geometry });
  expectRaster(io.render.mock.lastCall![0].layers, dimensions.canonical, 5);
  f.owner.dispose();
});

it.each(['dissolve', 'fade-black'] as const)(
  'buffers a complete GPU %s without admitting overlapping package annotations',
  async (type) => {
    const f = directFixture(2, true);
    const input = {
      ...(await dissolveInput({ ...f, input: f.bitmapInput }, type)),
      acquireOutput: f.acquireOutput,
      playback: true,
    };
    try {
      const clean = await f.owner.renderPresentation(input);
      if (!clean) throw new Error('Expected composed transition');
      expect(clean.bufferedPlayback).toBe(true);
      expect(clean.canStageAdditionalFrames).toBe(true);
      clean.release();
      const annotation = borrowedAnnotations();
      const annotated = await f.owner.renderPresentation({
        ...input,
        annotations: annotation.annotations,
      });
      if (!annotated) throw new Error('Expected composed annotated transition');
      expect(annotated.bufferedPlayback).toBeUndefined();
      annotated.release();
      const queued = await f.owner.renderPresentation({
        ...input,
        annotations: annotation.annotations,
        execution: 'capture-ahead',
      });
      if (!queued) throw new Error('Expected composed transition with queued inputs');
      expect(queued.bufferedPlayback).toBe(true);
      expect(queued.canStageAdditionalFrames).toBeUndefined();
      queued.release();
    } finally {
      f.owner.dispose();
    }
  }
);

it('presents the complete annotated dissolve graph directly while retaining intermediate bitmap renders', async () => {
  const f = directFixture();
  const annotation = borrowedAnnotations();
  const input = await dissolveInput({ ...f, input: f.bitmapInput });
  const fence = deferred<void>();
  const entered = deferred<void>();
  f.present.mockImplementation(() => {
    entered.resolve();
    return fence.promise;
  });
  const pending = f.owner.renderPresentation({
    ...input,
    acquireOutput: f.acquireOutput,
    annotations: annotation.annotations,
  });
  await entered.promise;
  expect(io.render).toHaveBeenCalledTimes(2);
  expect(f.acquireOutput).toHaveBeenCalledWith(dimensions.backing, f.backend);
  const request = f.present.mock.calls[0]![0];
  expect(request.output).toEqual(dimensions.backing);
  expect(request.logical).toEqual(dimensions.canonical);
  const main = request.layers[0]!.source;
  if (!('kind' in main) || main.kind !== 'group') throw new Error('Expected dissolve group');
  expect(main.layers).toHaveLength(2);
  expect(main.layers[1]!.opacity).toBe(input.transition.blend.incoming);
  expect(f.bitmap.close).not.toHaveBeenCalled();
  expect(f.releaseOutput).not.toHaveBeenCalled();
  expect(f.frame.close).not.toHaveBeenCalled();
  fence.resolve();
  const completed = await pending;
  expect(completed).toMatchObject({ canvas: f.canvas, outputKind: 'gpu-surface' });
  expect(f.bitmap.close).toHaveBeenCalledTimes(2);
  expect(f.context.drawImage).not.toHaveBeenCalled();
  if (!completed) throw new Error('Expected direct publication');
  completed.release();
  completed.release();
  expect(f.releaseOutput).toHaveBeenCalledOnce();
  f.owner.dispose();
});

it.each(['dissolve', 'Crumple'] as const)(
  'binds each %s side to its own prepared window and exact source across the join',
  async (kind) => {
    const f = directFixture(1, true);
    const base = await dissolveInput({ ...f, input: f.bitmapInput });
    const { color: _color, ...timing } = base.transition.blend.plan;
    const plan =
      kind === 'dissolve'
        ? base.transition.blend.plan
        : {
            ...timing,
            type: 'gl' as const,
            easing: 'LINEAR' as const,
            selection: createGlTransitionSelection(kind)!,
          };
    const outgoing = { timestamp: 1_900_000, close: vi.fn() } as unknown as VideoFrame;
    const frames = {
      ...base.transition.frames,
      left: { ...base.transition.frames.left, toVideoFrame: () => outgoing },
    };
    const seen: (number | undefined)[][] = [];
    const programs: GpuPreviewGroup[][] = [];
    f.present.mockImplementation(async ({ layers }) => {
      const composite = layers[0]!.source;
      if (!('kind' in composite) || composite.kind !== 'group')
        throw new Error('Expected the composed join');
      const endpoints = composite.layers.map(({ source }) => {
        if (!('kind' in source) || source.kind !== 'group')
          throw new Error('Expected the prepared window');
        return source;
      });
      programs.push(endpoints);
      seen.push(
        endpoints.map((endpoint) => {
          const source = endpoint.layers.find((layer) => 'timestamp' in layer.source)?.source;
          return source && 'timestamp' in source ? source.timestamp : undefined;
        })
      );
    });
    try {
      for (const [resultTime, sourceTime] of [
        [1.8, 1.8],
        [1.9, 1.9],
        [2, 4],
        [2.05, 4.05],
      ] as const) {
        Object.assign(f.frame, { timestamp: Math.round(sourceTime * 1_000_000) });
        const rendered = await f.owner.renderPresentation({
          ...base,
          sourceTime,
          geometry: reviewPresentedGeometry(scene, dimensions, resultTime),
          transition: { blend: reviewCutTransitionAt(resultTime, [plan])!, frames },
          acquireOutput: f.acquireOutput,
          playback: true,
        });
        expect(rendered && rendered.preparedWindow).toBe(true);
        if (rendered) rendered.release();
      }
      expect(seen).toEqual([
        [1_800_000, 4_000_000],
        [1_900_000, 4_000_000],
        [1_900_000, 4_000_000],
        [1_900_000, 4_050_000],
      ]);
      const [first, ...later] = programs;
      expect(first![0]).not.toBe(first![1]);
      for (const [left, right] of later) {
        expect(left).toBe(first![0]);
        expect(right).toBe(first![1]);
      }
      expect(outgoing.close).toHaveBeenCalledTimes(2);
      expect(f.frame.close).not.toHaveBeenCalled();
    } finally {
      f.owner.dispose();
    }
  }
);

it('retains a direct front provider after adapter disposal until its receipt releases', async () => {
  const f = directFixture();
  const completed = await f.owner.renderPresentation(f.input);
  if (!completed) throw new Error('Expected direct publication');
  expect(completed.retainedProviderBytes()).toBe(128);
  f.setAllocatedBytes(256);
  expect(completed.retainedProviderBytes()).toBe(256);
  expect(completed.isRetiredProvider()).toBe(false);
  f.owner.releaseScene();
  expect(completed.isRetiredProvider()).toBe(false);
  f.owner.dispose();
  expect(completed.isRetiredProvider()).toBe(true);
  await Promise.resolve();
  expect(io.dispose).not.toHaveBeenCalled();
  expect(f.released).toHaveBeenCalledTimes(1);
  expect(f.owner.allocatedBytes).toBe(256);
  expect(await f.owner.renderPresentation(f.input)).toBe(false);
  completed.release();
  completed.release();
  expect(f.releaseOutput).toHaveBeenCalledOnce();
  expect(io.dispose).toHaveBeenCalledOnce();
  expect(completed.retainedProviderBytes()).toBe(0);
  expect(f.owner.allocatedBytes).toBe(0);
});

it('drains direct work before releasing an aborted destination and borrowed inputs', async () => {
  const f = directFixture();
  const annotation = borrowedAnnotations();
  const fence = deferred<void>();
  const entered = deferred<void>();
  f.present.mockImplementation(() => {
    entered.resolve();
    return fence.promise;
  });
  const pending = f.owner.renderPresentation({ ...f.input, annotations: annotation.annotations });
  const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  await entered.promise;
  f.owner.dispose();
  expect(io.dispose).not.toHaveBeenCalled();
  expect(f.releaseOutput).not.toHaveBeenCalled();
  expect(annotation.bitmaps[0]!.close).not.toHaveBeenCalled();
  fence.resolve();
  await rejected;
  expect(annotation.bitmaps[0]!.close).toHaveBeenCalledOnce();
  expect(f.releaseOutput).toHaveBeenCalledOnce();
  expect(io.dispose).toHaveBeenCalledOnce();
  expect(f.frame.close).not.toHaveBeenCalled();
});

it.each(['missing-surface', 'unavailable'] as const)(
  'returns fallback before artwork acquisition for %s',
  async (reason) => {
    const f = directFixture();
    io.create.mockResolvedValue(
      reason === 'unavailable'
        ? null
        : { render: io.render, dispose: io.dispose, allocatedBytes: 0 }
    );
    expect(await f.owner.renderPresentation(f.input)).toBe(false);
    expect(f.acquireOutput).not.toHaveBeenCalled();
    expect(f.allocate).not.toHaveBeenCalled();
    expect(f.owner.fallbackReason).toBe('unavailable');
    f.owner.dispose();
  }
);

it.each(['contract', 'device'] as const)(
  'releases a failed direct destination and classifies %s errors',
  async (reason) => {
    const f = directFixture();
    const failure =
      reason === 'device'
        ? new GpuPreviewDeviceError('Device lost')
        : new Error('Invalid layer request');
    f.present.mockRejectedValue(failure);
    const pending = f.owner.renderPresentation(f.input);
    if (reason === 'device') await expect(pending).resolves.toBe(false);
    else await expect(pending).rejects.toBe(failure);
    expect(f.releaseOutput).toHaveBeenCalledOnce();
    expect(f.frame.close).not.toHaveBeenCalled();
    expect(io.render).not.toHaveBeenCalled();
    f.owner.dispose();
  }
);

it('marks a retained direct provider retired after actual device failure but not scene retirement', async () => {
  const f = directFixture();
  const completed = await f.owner.renderPresentation(f.input);
  if (!completed) throw new Error('Expected direct publication');
  f.owner.releaseScene();
  expect(completed.isRetiredProvider()).toBe(false);
  f.present.mockRejectedValueOnce(new GpuPreviewDeviceError('Device lost'));
  expect(await f.owner.renderPresentation(f.input)).toBe(false);
  expect(completed.isRetiredProvider()).toBe(true);
  expect(io.dispose).toHaveBeenCalledOnce();
  completed.release();
  f.owner.dispose();
  expect(io.dispose).toHaveBeenCalledOnce();
});

it('drains the transaction even if releasing a failed direct lease throws', async () => {
  const f = directFixture();
  const releaseFailure = new Error('Output release failed');
  f.present.mockRejectedValueOnce(new Error('Invalid surface request'));
  f.releaseOutput.mockImplementationOnce(() => {
    throw releaseFailure;
  });
  await expect(f.owner.renderPresentation(f.input)).rejects.toBe(releaseFailure);
  const completed = await f.owner.renderPresentation(f.input);
  if (!completed) throw new Error('Expected reusable transaction');
  completed.release();
  f.owner.dispose();
  expect(io.dispose).toHaveBeenCalledOnce();
});

it('forwards the final full-layer graph unchanged to direct presentation', async () => {
  const f = directFixture();
  const layers: GpuPreviewLayer[] = [
    {
      source: {
        kind: 'group',
        output: dimensions.backing,
        logical: dimensions.canonical,
        layers: [
          {
            source: f.frame,
            rect: { x: 0, y: 0, ...dimensions.canonical },
            inverse: [1, 0, 0, 0, 1, 0, 0, 0, 1],
          },
        ],
      },
      rect: { x: 0, y: 0, ...dimensions.canonical },
      inverse: [1, 0.1, 0, 0, 1, 0, 0.0001, 0, 1],
      clip: { rect: { x: 4, y: 8, width: 600, height: 320 }, radius: 20 },
      lens: {
        bounds: { x: 40, y: 50, width: 80, height: 80 },
        scale: 2,
        optics: 'optical',
        edgeWidth: 4,
        corner: 'circle',
      },
      opacity: 0.6,
    },
  ];
  const finish = vi.spyOn(gpuLayers, 'reviewGpuFinishLayers').mockReturnValueOnce(layers);
  try {
    const completed = await f.owner.renderPresentation(f.input);
    expect(f.present.mock.calls[0]![0].layers).toBe(layers);
    expect(finish).toHaveBeenCalledOnce();
    expect(io.render).not.toHaveBeenCalled();
    if (!completed) throw new Error('Expected direct publication');
    completed.release();
  } finally {
    finish.mockRestore();
    f.owner.dispose();
  }
});

it('allows independent fade-to-black presentation slots while the first draw settles', async () => {
  const f = directFixture(2);
  const { reviewCutTransitionAt } = await import('../../features/video/review/cuts');
  const plan = [
    {
      id: 'cut',
      type: 'fade-black' as const,
      seam: 2,
      before: 0.5,
      after: 0.5,
      left: { start: 0, end: 2 },
      right: { start: 4, end: 6 },
    },
  ];
  const retained = { timestamp: 1.99, draw: vi.fn(), close: vi.fn() };
  const frames = { left: retained, right: { ...retained, timestamp: 4 } };
  Object.assign(f.frame, { timestamp: 1_800_000 });
  const frame = (time: number) => ({
    ...f.input,
    geometry: reviewPresentedGeometry(scene, dimensions, time),
    transition: { blend: reviewCutTransitionAt(time, plan)!, frames },
  });
  const fence = Promise.withResolvers<void>();
  f.present.mockReturnValueOnce(fence.promise);
  const first = f.owner.renderPresentation(frame(1.8));
  await vi.waitFor(() => expect(f.present).toHaveBeenCalledOnce());
  const canvas = { ...dimensions.backing } as HTMLCanvasElement;
  f.acquireOutput.mockReturnValueOnce({
    canvas,
    surface: { ...f.surface, canvas },
    release: f.releaseOutput,
  });
  try {
    const second = await f.owner.renderPresentation(frame(1.9));
    expect(second && second.canvas).toBe(canvas);
    expect(f.present).toHaveBeenCalledTimes(2);
    if (second) second.release();
  } finally {
    fence.resolve();
    const front = await first;
    if (front) front.release();
    f.owner.dispose();
  }
});

it('waits for every direct publication hold before disposing the shared provider', async () => {
  const f = directFixture();
  const first = await f.owner.renderPresentation(f.input);
  const nextCanvas = { ...dimensions.backing } as HTMLCanvasElement;
  f.acquireOutput.mockImplementationOnce(() => ({
    canvas: nextCanvas,
    surface: { ...f.surface, canvas: nextCanvas },
    release: f.releaseOutput,
  }));
  const second = await f.owner.renderPresentation(f.input);
  if (!first || !second) throw new Error('Expected two completed direct outputs');
  expect(first.canvas).not.toBe(second.canvas);
  f.owner.dispose();
  first.release();
  expect(io.dispose).not.toHaveBeenCalled();
  second.release();
  expect(io.dispose).toHaveBeenCalledOnce();
  expect(f.releaseOutput).toHaveBeenCalledTimes(2);
});

function capturedBackground(index: number) {
  return findBackground(io.render.mock.calls[index]![0].layers);
}

function findBackground(layers: readonly GpuPreviewLayer[]) {
  const pending = [...layers];
  while (pending.length) {
    const layer = pending.pop()!;
    if (layer.cache?.key === 'background') return layer;
    if ('kind' in layer.source && layer.source.kind === 'group')
      pending.push(...layer.source.layers);
  }
  throw new Error('Expected Gallery background');
}

it('retains the prepared Gallery waves base across forward and reverse author time', async () => {
  const f = fixture(1, true);
  const authored: PreviewScene = {
    ...scene,
    background: updateQuickEditBackground(scene.background, {
      enabled: true,
      type: 'image',
      assetId: 'paint',
      motion: { mode: 'waves', speed: 50, intensity: 50 },
      layout: { padding: 40, cornerRadius: 12, blur: 7 },
    }),
  };
  const canvas = {} as HTMLCanvasElement;
  const samples: {
    source: GpuPreviewLayer['source'];
    revision: unknown;
    wave: GpuPreviewLayer['backgroundWave'];
  }[] = [];
  const surface = {
    canvas,
    present: vi.fn(async (request: Parameters<GpuPreviewRenderer['render']>[0]) => {
      const background = findBackground(request.layers);
      samples.push({
        source: background.source,
        revision: background.cache?.revision,
        wave: background.backgroundWave,
      });
    }),
    dispose: vi.fn(),
  };
  io.create.mockResolvedValue({
    render: io.render,
    dispose: io.dispose,
    allocatedBytes: 0,
    createSurface: () => surface,
  });
  try {
    for (const time of [1, 2, 1]) {
      const frame = await f.owner.renderPresentation({
        ...f.input,
        scene: authored,
        geometry: reviewPresentedGeometry(authored, dimensions, time),
        sourceTime: time,
        playback: true,
        acquireOutput: () => ({ canvas, surface, release: vi.fn() }),
      });
      expect(frame).not.toBe(false);
      if (frame) frame.release();
    }
    expect(f.painters[0]!.draw).toHaveBeenCalledOnce();
    expect(f.painters[0]!.draw.mock.calls[0]![1].background.motion).toBeUndefined();
    expect(samples[1]?.source).toBe(samples[0]?.source);
    expect(samples[1]?.revision).toBe(samples[0]?.revision);
    expect(samples[2]?.revision).toBe(samples[0]?.revision);
    expect(samples.map(({ wave }) => wave)).toEqual(
      [1, 2, 1].map((time) => ({ time, amount: 0.5, rasterHeight: dimensions.backing.height }))
    );
  } finally {
    f.owner.dispose();
  }
});

it('samples the retained waves background at both exact cut-side author times', async () => {
  const f = fixture(1, true);
  const base = await dissolveInput(f);
  const authored: PreviewScene = {
    ...scene,
    background: updateQuickEditBackground(scene.background, {
      enabled: true,
      type: 'image',
      assetId: 'paint',
      motion: { mode: 'waves', speed: 50, intensity: 50 },
      layout: { padding: 40, cornerRadius: 12, blur: 7 },
    }),
  };
  const canvas = {} as HTMLCanvasElement;
  const surface = {
    canvas,
    present: vi.fn(async (_request: Parameters<GpuPreviewRenderer['render']>[0]) => {}),
    dispose: vi.fn(),
  };
  io.create.mockResolvedValue({
    render: io.render,
    dispose: io.dispose,
    allocatedBytes: 0,
    createSurface: () => surface,
  });
  try {
    const frame = await f.owner.renderPresentation({
      ...base,
      scene: authored,
      geometry: reviewPresentedGeometry(authored, dimensions, 1.8),
      sceneAt: async () => authored,
      playback: false,
      acquireOutput: () => ({ canvas, surface, release: vi.fn() }),
    });
    expect(frame).not.toBe(false);
    if (frame) frame.release();
    const waves: GpuPreviewLayer[] = [];
    const visit = (layers: readonly GpuPreviewLayer[]) => {
      for (const layer of layers) {
        if (layer.backgroundWave) waves.push(layer);
        if ('kind' in layer.source && layer.source.kind === 'group') visit(layer.source.layers);
      }
    };
    for (const [request] of surface.present.mock.calls) visit(request.layers);
    expect(waves).toHaveLength(2);
    expect(waves[0]!.source).toBe(waves[1]!.source);
    expect(waves[0]!.cache).toEqual(waves[1]!.cache);
    expect(waves[0]!.backgroundWave?.time).toBeCloseTo(1.8);
    expect(waves[1]!.backgroundWave?.time).toBeCloseTo(2);
    expect(f.painters[0]!.draw).toHaveBeenCalledOnce();
  } finally {
    f.owner.dispose();
  }
});

it('retains Gallery drift paint while time and reverse seek update only GPU geometry', async () => {
  const f = fixture();
  const authored: PreviewScene = {
    ...scene,
    background: updateQuickEditBackground(scene.background, {
      enabled: true,
      type: 'image',
      assetId: 'paint',
      motion: { mode: 'drift', speed: 100, intensity: 100 },
    }),
  };
  try {
    for (const time of [1, 2, 1])
      await f.owner.render({
        ...f.input,
        scene: authored,
        geometry: reviewPresentedGeometry(authored, dimensions, time),
        sourceTime: time,
      });
    expect(f.painters[0]!.draw).toHaveBeenCalledOnce();
    const first = capturedBackground(0),
      second = capturedBackground(1),
      reverse = capturedBackground(2);
    expect(second.source).toBe(first.source);
    expect(second.cache).toEqual(first.cache);
    expect(second.rect).not.toEqual(first.rect);
    expect(reverse.rect).toEqual(first.rect);
    expect(reverse.cache).toEqual(first.cache);
  } finally {
    f.owner.dispose();
  }
});

it('keeps the existing bounded source density for retained Gallery drift at large output', async () => {
  const f = fixture();
  const authored: PreviewScene = {
    ...scene,
    background: updateQuickEditBackground(scene.background, {
      enabled: true,
      type: 'image',
      assetId: 'paint',
      motion: { mode: 'drift', speed: 100, intensity: 100 },
    }),
  };
  const large = { canonical: { width: 640, height: 360 }, backing: { width: 4096, height: 2304 } };
  try {
    await f.owner.render({
      ...f.input,
      scene: authored,
      dimensions: large,
      geometry: reviewPresentedGeometry(authored, large, 2),
    });
    expect(f.allocate).toHaveBeenCalledWith('preview-gpu-background', {
      width: 2048,
      height: 1152,
    });
    const paint = f.painters[0]!.draw.mock.calls[0]![1];
    expect(paint).toMatchObject({ width: 2048, height: 1152 });
    expect('motion' in paint.background).toBe(false);
    expect(io.render.mock.calls[0]![0].output).toEqual(large.backing);
  } finally {
    f.owner.dispose();
  }
});

it.each(['glow', 'waves', 'blur'] as const)(
  'keeps existing changing paint for Gallery setting %s',
  async (setting) => {
    const f = fixture();
    const authored: PreviewScene = {
      ...scene,
      background: updateQuickEditBackground(scene.background, {
        enabled: true,
        type: 'image',
        assetId: 'paint',
        motion: { mode: setting === 'blur' ? 'drift' : setting, speed: 100, intensity: 100 },
        ...(setting === 'blur' ? { layout: { padding: 0, cornerRadius: 0, blur: 1 } } : {}),
      }),
    };
    try {
      for (const time of [1, 2])
        await f.owner.render({
          ...f.input,
          scene: authored,
          geometry: reviewPresentedGeometry(authored, dimensions, time),
        });
      expect(f.painters[0]!.draw).toHaveBeenCalledTimes(2);
      expect(f.painters[0]!.draw.mock.calls[0]![1].background.motion?.mode).toBe(
        setting === 'blur' ? 'drift' : setting
      );
    } finally {
      f.owner.dispose();
    }
  }
);

it.each(['speed', 'intensity'] as const)(
  'keeps dormant Gallery drift exact with zero %s',
  async (zero) => {
    const f = fixture();
    const authored: PreviewScene = {
      ...scene,
      background: updateQuickEditBackground(scene.background, {
        enabled: true,
        type: 'image',
        assetId: 'paint',
        motion: {
          mode: 'drift',
          speed: zero === 'speed' ? 0 : 100,
          intensity: zero === 'intensity' ? 0 : 100,
        },
      }),
    };
    try {
      for (const time of [1, 2])
        await f.owner.render({
          ...f.input,
          scene: authored,
          geometry: reviewPresentedGeometry(authored, dimensions, time),
        });
      expect(f.painters[0]!.draw).toHaveBeenCalledOnce();
      expect(capturedBackground(0).rect).toEqual({ x: 0, y: 0, ...dimensions.canonical });
      expect(capturedBackground(1).rect).toEqual(capturedBackground(0).rect);
      expect(capturedBackground(1).cache).toEqual(capturedBackground(0).cache);
      expect(capturedBackground(1).clip).toBeUndefined();
    } finally {
      f.owner.dispose();
    }
  }
);

it.each(['paint', 'image', 'dimensions'] as const)(
  'invalidates Gallery drift base after %s changes',
  async (change) => {
    const f = fixture();
    const authored: PreviewScene = {
      ...scene,
      background: updateQuickEditBackground(scene.background, {
        enabled: true,
        type: 'image',
        assetId: 'paint',
        motion: { mode: 'drift', speed: 100, intensity: 100 },
      }),
    };
    try {
      await f.owner.render({
        ...f.input,
        scene: authored,
        geometry: reviewPresentedGeometry(authored, dimensions, 1),
      });
      const first = capturedBackground(0);
      const nextScene: PreviewScene =
        change === 'paint'
          ? {
              ...authored,
              background: updateQuickEditBackground(authored.background, { type: 'gradient' }),
            }
          : authored;
      const nextDimensions =
        change === 'dimensions'
          ? { ...dimensions, backing: { width: 640, height: 360 } }
          : dimensions;
      await f.owner.render({
        ...f.input,
        scene: nextScene,
        dimensions: nextDimensions,
        geometry: reviewPresentedGeometry(nextScene, nextDimensions, 2),
        ...(change === 'image'
          ? { image: { width: 640, height: 360, close: vi.fn() } as unknown as ImageBitmap }
          : {}),
      });
      expect(capturedBackground(1).cache).not.toEqual(first.cache);
    } finally {
      f.owner.dispose();
    }
  }
);

it('retains content annotation coverage pixels and revision between completed frames', async () => {
  const f = fixture();
  const annotation = borrowedAnnotations('content');
  const input = { ...f.input, annotations: annotation.annotations };
  const coverage = (
    layers: readonly GpuPreviewLayer[]
  ): NonNullable<GpuPreviewLayer['operationClip']> => {
    const pending = [...layers];
    while (pending.length) {
      const layer = pending.pop()!;
      if (layer.operationClip) return layer.operationClip;
      if ('kind' in layer.source && layer.source.kind === 'group')
        pending.push(...layer.source.layers);
    }
    throw new Error('Expected content annotation coverage.');
  };
  await f.owner.render(input);
  const first = coverage(io.render.mock.calls[0]![0].layers);
  await f.owner.render({
    ...input,
    sourceTime: 2.1,
    geometry: reviewPresentedGeometry(scene, dimensions, 2.1),
  });
  const second = coverage(io.render.mock.calls[1]![0].layers);
  expect(second.source).toBe(first.source);
  expect(second.cache?.revision).toBe(first.cache?.revision);
  expect(
    f.allocate.mock.calls.filter(([role]) => role === 'preview-gpu-annotation-mask')
  ).toHaveLength(1);
  expect(annotation.bitmaps).toHaveLength(2);
  expect(annotation.bitmaps.every((bitmap) => bitmap.close.mock.calls.length === 1)).toBe(true);
  f.owner.dispose();
});

it.each(['complete', 'abort', 'device'] as const)(
  'retains independent annotation packets for two pending GPU frames through %s',
  async (outcome) => {
    const f = fixture(2);
    const packets: { close: ReturnType<typeof vi.fn>; release: ReturnType<typeof vi.fn> }[] = [];
    const annotation = borrowedAnnotations();
    const annotations = {
      ...annotation.annotations,
      maximumInFlight: 2 as const,
      prepareGpu: vi.fn(async (...args: Parameters<typeof annotation.annotations.prepareGpu>) => {
        const owned = borrowedAnnotations();
        const batch = await owned.annotations.prepareGpu(...args);
        packets.push({ close: owned.bitmaps[0]!.close, release: vi.spyOn(batch, 'release') });
        return { ...batch, independent: true };
      }),
    };
    const gates = [deferred<typeof f.bitmap>(), deferred<typeof f.bitmap>()];
    const entered = [deferred<void>(), deferred<void>()];
    io.render.mockImplementation(() => {
      const index = io.render.mock.calls.length - 1;
      entered[index]!.resolve();
      return gates[index]!.promise;
    });
    const controller = new AbortController();
    const input = { ...f.input, annotations, signal: controller.signal };
    const a = f.owner.render(input);
    await entered[0]!.promise;
    const b = f.owner.render(input);
    // Attach immediately so a rejected admission remains a deterministic failure.
    const bObserved = b.then(
      (value) => value,
      (error: unknown) => error
    );
    await Promise.race([entered[1]!.promise, bObserved]);
    expect(io.render).toHaveBeenCalledTimes(2);
    expect(packets).toHaveLength(2);
    await expect(f.owner.render(input)).rejects.toThrow('overlap');
    for (const packet of packets) expect(packet.close).not.toHaveBeenCalled();
    if (outcome === 'abort') controller.abort();
    const aProof =
      outcome === 'abort'
        ? expect(a).rejects.toMatchObject({ name: 'AbortError' })
        : expect(a).resolves.toBe(outcome === 'complete');
    if (outcome === 'device') gates[0]!.reject(new GpuPreviewDeviceError('Device lost'));
    else gates[0]!.resolve(f.bitmap);
    await aProof;
    expect(packets[0]!.close).toHaveBeenCalledOnce();
    expect(packets[1]!.close).not.toHaveBeenCalled();
    gates[1]!.resolve(f.bitmap);
    const second = await bObserved;
    if (outcome === 'abort') expect(second).toMatchObject({ name: 'AbortError' });
    else expect(second).toBe(outcome === 'complete');
    expect(packets[1]!.close).toHaveBeenCalledOnce();
    for (const packet of packets) expect(packet.release).toHaveBeenCalledOnce();
    f.owner.dispose();
  }
);

it('prepares annotation descriptors after output and releases the marker before completion', async () => {
  const f = fixture(),
    order: string[] = [];
  const preparePipelines = vi.fn<NonNullable<GpuPreviewRenderer['preparePipelines']>>(
    async () => {}
  );
  const provider = { render: io.render, dispose: io.dispose, allocatedBytes: 0, preparePipelines };
  io.create.mockResolvedValue(provider);
  io.render.mockImplementation(async () => {
    order.push('foreground');
    return f.bitmap;
  });
  type WarmArgs = Parameters<
    NonNullable<Parameters<typeof f.owner.render>[0]['annotations']>['warmUpcomingGpu']
  >[0];
  const warmUpcomingGpu = vi.fn((_args: WarmArgs) => {
    order.push('warm');
  });
  const batch = () => ({ entries: [], release() {}, retain: () => ({ release() {} }) });
  const annotations: NonNullable<Parameters<typeof f.owner.render>[0]['annotations']> = {
    describe: () => [],
    createGpuFrameInputs: vi.fn(),
    createFrameScope: vi.fn(),
    borrowReadyCutGpu: vi.fn(),
    prepareGpu: async () => ({
      entries: [],
      release() {},
      retain: () => ({ release() {} }),
      independent: true,
    }),
    warmUpcomingGpu,
    setGeometryPreview: vi.fn(),
    maximumInFlight: 1,
    cancelWarm: vi.fn(),
    counters: () => ({ liveDecodedRasterBytes: 0, liveRasterResources: 0 }),
    dispose: vi.fn(),
    render: async () => batch(),
  };
  await f.owner.render({ ...f.input, annotations });
  expect(order).toEqual(['foreground', 'warm']);
  const args = warmUpcomingGpu.mock.calls[0]![0];
  expect(args.signal).not.toBe(f.input.signal);
  const markerClass = class {
    constructor(
      public width: number,
      public height: number
    ) {}
  };
  vi.stubGlobal('OffscreenCanvas', markerClass);
  try {
    const entry: Parameters<WarmArgs['prepare']>[0] = {
      instance: {
        id: 'future',
        snapshotId: 'snapshot',
        enabled: true,
        start: 2,
        end: 3,
        order: 0,
        controls: {},
        attachment: 'content',
        transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
      },
      box: { x: 0, y: 0, width: 640, height: 360, rotation: 0 },
      plan: {
        assets: [],
        controls: {},
        dimensions: { width: 640, height: 360 },
        renderDimensions: { width: 320, height: 180 },
        documentSha256: 'a'.repeat(64),
        documentSource: '',
        duration: 1,
        effectInstanceId: 'future',
        fps: 30,
        frameIndex: 1,
        kind: 'standalone',
        progress: 1 / 30,
        snapshotId: 'snapshot',
        target: { kind: 'scene', clipId: 'future' },
        time: 1 / 30,
      },
      bitmapBounds: { x: 0, y: 0, width: 1, height: 1 },
      source: {
        kind: 'group',
        output: { width: 4, height: 4 },
        logical: { width: 4, height: 4 },
        layers: [],
      },
    };
    await args.prepare(entry, 2.1);
    expect(preparePipelines).toHaveBeenCalledOnce();
    const request = preparePipelines.mock.calls[0]![0];
    expect(request.layers).toHaveLength(2);
    const marker = request.layers[0]!.source;
    expect('width' in marker && marker.width).toBe(0);
    expect('height' in marker && marker.height).toBe(0);
    const source = request.layers[1]!.source;
    if (!('kind' in source) || source.kind !== 'group')
      throw new Error('Expected annotation group');
    expect(source.layers[0]!.operationClip?.source).toBe(marker);
    expect(io.render).toHaveBeenCalledOnce();
    f.owner.releaseScene();
    expect(args.signal.aborted).toBe(true);
  } finally {
    vi.unstubAllGlobals();
    f.owner.dispose();
  }
});

it('rebinds video and camera in one prepared scene across two ordinary zooms', async () => {
  const f = directFixture(1, true);
  const authored: PreviewScene = {
    ...scene,
    zoomRegions: [
      createQuickEditZoomRegion({ id: 'left', at: 0, duration: 2 }),
      {
        ...createQuickEditZoomRegion({ id: 'right', at: 3, duration: 2 }),
        transform: { centerX: 0.7, centerY: 0.6, scale: 2 },
      },
    ],
  };
  const frames = [f.frame, { ...f.frame } as VideoFrame];
  const roots: GpuPreviewLayer['source'][] = [];
  const videoRects: GpuPreviewLayer['rect'][] = [];
  const reference = vi.spyOn(sceneBuilder, 'buildReviewGpuScene');
  f.present.mockImplementation(async ({ layers }) => {
    const visit = (nodes: readonly GpuPreviewLayer[]): GpuPreviewLayer[] =>
      nodes.flatMap((layer) =>
        'kind' in layer.source && layer.source.kind === 'group'
          ? visit(layer.source.layers)
          : [layer]
      );
    const video = visit(layers).find((layer) => layer.source === frames[roots.length]);
    expect(video).toBeDefined();
    videoRects.push({ ...video!.rect });
    roots.push(layers[0]!.source);
  });
  try {
    for (const [index, time] of [1, 4].entries()) {
      const completed = await f.owner.renderPresentation({
        ...f.input,
        scene: authored,
        frame: frames[index]!,
        geometry: reviewPresentedGeometry(authored, dimensions, time),
        sourceTime: time,
        playback: true,
      });
      if (!completed) throw new Error('Expected composed presentation');
      completed.release();
    }
    expect(reference).not.toHaveBeenCalled();
    expect(roots[1]).toBe(roots[0]);
    expect(videoRects[1]).not.toEqual(videoRects[0]);
    expect(f.frame.close).not.toHaveBeenCalled();
  } finally {
    reference.mockRestore();
    f.owner.dispose();
  }
});

it('rebinds paused graphics in order on one prepared video plane and invalidates changed ink', async () => {
  const f = directFixture(1, true);
  const pausedSampleIdentity = {};
  const filters = { version: 1 as const, filters: [createSourceImageFilter('monochrome', 'a')] };
  const first = createReviewRectangle(0, 4, 0);
  const fixed = createReviewAnnotationTextClip('fixed', 'Title', 0, 4, 1);
  const last = switchReviewShape(createReviewRectangle(0, 4, 2), 'arrow');
  const pose = (x: number, headSize: number): PreviewScene => ({
    ...scene,
    sourceFilters: filters,
    annotationEffects: {
      segments: [],
      snapshots: [],
      lane: {
        enabled: true,
        instances: [],
        shapeClips: [
          { ...last, x, headSize },
          { ...first, x },
        ],
        textClips: [fixed],
      },
    },
  });
  const graphicsBaseline = pose(0, 20);
  const nodes: GpuPreviewLayer[] = [];
  const positions: number[] = [];
  const revisions: unknown[] = [];
  f.present.mockImplementation(async ({ layers }) => {
    const [video] = collectFilteredLayers(layers);
    expect(video!.source).toBe(f.frame);
    expect(video!.imageFilters).toEqual({
      stack: filters,
      logical: dimensions.canonical,
      projectTime: 2,
      reuseToken: pausedSampleIdentity,
      reuseMode: 'static-program',
    });
    const stack = [layers, ...groups(layers).map((group) => group.layers)].find((items) =>
      items.includes(video!)
    )!;
    const graphics = stack.slice(stack.indexOf(video!) + 1);
    expect(graphics.map((layer) => layer.cache?.key)).toEqual([
      'preview-gpu-figure:' + first.id,
      'preview-gpu-annotation-text-material:' + fixed.id,
      'preview-gpu-figure:' + last.id,
    ]);
    positions.push(graphics[0]!.rect.x);
    revisions.push(graphics[2]!.cache!.revision);
    nodes.push(video!);
  });
  try {
    for (const current of [pose(0.1, 20), pose(0.3, 20), pose(0.3, 40)]) {
      const completed = await f.owner.renderPresentation({
        ...f.input,
        scene: current,
        graphicsBaseline,
        pausedSampleIdentity,
        geometry: reviewPresentedGeometry(current, dimensions, 2),
        playback: false,
      });
      if (!completed) throw new Error('Expected composed presentation');
      completed.release();
    }
    expect(nodes).toHaveLength(3);
    expect(nodes[1]).toBe(nodes[0]);
    expect(nodes[2]).toBe(nodes[0]);
    expect(positions[1]! - positions[0]!).toBeCloseTo(0.2 * dimensions.canonical.width);
    expect(revisions[1]).toBe(revisions[0]);
    expect(revisions[2]).not.toBe(revisions[0]);
    expect(
      f.allocate.mock.calls.filter(([role]) => role.startsWith('preview-gpu-figure:'))
    ).toHaveLength(3);
    expect(f.frame.close).not.toHaveBeenCalled();
  } finally {
    f.owner.dispose();
  }
});

it('keeps gesture materials and the borrowed sample live until a cancelled GPU read ends', async () => {
  const f = directFixture(1, true);
  const baseline: PreviewScene = {
    ...scene,
    annotationEffects: {
      segments: [],
      snapshots: [],
      lane: { enabled: true, instances: [], shapeClips: [createReviewRectangle(0, 4, 0)] },
    },
  };
  const entered = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  f.present.mockImplementationOnce(() => {
    entered.resolve();
    return gate.promise;
  });
  const pending = f.owner.renderPresentation({
    ...f.input,
    scene: baseline,
    graphicsBaseline: baseline,
    pausedSampleIdentity: {},
    geometry: reviewPresentedGeometry(baseline, dimensions, 2),
    playback: false,
  });
  await entered.promise;
  const released = f.released.mock.calls.length;
  f.owner.releaseScene();
  expect(f.released).toHaveBeenCalledTimes(released);
  expect(f.releaseOutput).not.toHaveBeenCalled();
  expect(f.frame.close).not.toHaveBeenCalled();
  gate.resolve();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(f.releaseOutput).toHaveBeenCalledOnce();
  expect(f.frame.close).not.toHaveBeenCalled();
  expect(f.released).toHaveBeenCalledTimes(f.allocate.mock.calls.length);
  f.owner.dispose();
});

it('retains the filtered video draw and updates its result time and header edge', async () => {
  const f = directFixture(1, true);
  const filters = { version: 1 as const, filters: [createSourceImageFilter('grain', 'grain')] };
  const authored: PreviewScene = {
    ...scene,
    source: { width: 360, height: 640 },
    sourceFilters: filters,
    windowHeader: { ...DEFAULT_WINDOW_HEADER, style: 'macos', title: 'Source' },
    background: {
      enabled: true,
      type: 'solid',
      color: '#315f7dff',
      layout: { padding: 38, cornerRadius: 16 },
    },
  };
  const header = { width: 320, height: 30 } as ImageBitmap;
  const freezeSampleIdentity = {};
  const frames = [f.frame, { ...f.frame } as VideoFrame];
  const nodes: GpuPreviewLayer[] = [];
  f.present.mockImplementation(async ({ layers }) => {
    const [video] = collectFilteredLayers(layers);
    const index = nodes.length;
    expect(video?.source).toBe(frames[index]);
    expect(video?.imageFilters).toEqual({
      stack: filters,
      logical: { width: 640, height: 360 },
      projectTime: 2 + index,
      reuseToken: freezeSampleIdentity,
      reuseMode: 'static-program',
    });
    expect(video?.clampSourceEdges).toEqual([index ? 'right' : 'left']);
    nodes.push(video!);
  });
  try {
    for (const [index, time] of [2, 3].entries()) {
      const completed = await f.owner.renderPresentation({
        ...f.input,
        scene: authored,
        header,
        frame: frames[index]!,
        freezeSampleIdentity,
        orientation: { rotation: index ? 270 : 90, flip: false },
        geometry: reviewPresentedGeometry(authored, dimensions, time),
        sourceTime: 2,
        playback: true,
      });
      try {
        expect(completed && completed.preparedWindow).toBe(true);
      } finally {
        if (completed) completed.release();
      }
    }
    expect(nodes).toHaveLength(2);
    expect(nodes[0]).toBe(nodes[1]);
  } finally {
    f.owner.dispose();
  }
});

it('advances a dashed border on the prepared window without repainting a composition-sized raster', async () => {
  const f = directFixture(1, true);
  const authored: PreviewScene = {
    ...scene,
    zoomRegions: [
      {
        ...createQuickEditZoomRegion({ id: 'travel', at: 0, duration: 4 }),
        border: { ...createQuickEditBorder(), style: 'dashed', loop: true },
      },
    ],
  };
  const reference = vi.spyOn(borderDrawing, 'drawSceneBorders').mockImplementation(() => {});
  const nodes: GpuPreviewLayer[] = [];
  const offsets: number[] = [];
  f.present.mockImplementation(async ({ layers }) => {
    const root = layers[0]!.source;
    if (!('kind' in root) || root.kind !== 'group') throw new Error('Expected composed scene');
    const stroke = root.layers.find((layer) => layer.border);
    if (stroke?.border) {
      nodes.push(stroke);
      offsets.push(stroke.border.dashOffset);
    }
  });
  try {
    for (const time of [1, 1.25, 4.5]) {
      const completed = await f.owner.renderPresentation({
        ...f.input,
        scene: authored,
        geometry: reviewPresentedGeometry(authored, dimensions, time),
        sourceTime: time,
        playback: true,
      });
      if (!completed) throw new Error('Expected composed presentation');
      completed.release();
    }
    expect(reference).not.toHaveBeenCalled();
    expect(nodes).toHaveLength(2);
    expect(nodes[1]).toBe(nodes[0]);
    expect(offsets[0]).not.toBe(offsets[1]);
    expect(f.allocate.mock.calls.map(([role]) => role)).not.toContain('preview-gpu-borders');
  } finally {
    reference.mockRestore();
    f.owner.dispose();
  }
});

it('preserves native dot coverage only on the active dotted interval and resumes the prepared window', async () => {
  const f = directFixture(1, true);
  const authored: PreviewScene = {
    ...scene,
    zoomRegions: [
      {
        ...createQuickEditZoomRegion({ id: 'dots', at: 1, duration: 1 }),
        border: { ...createQuickEditBorder(), style: 'dotted' },
      },
    ],
  };
  const raster = vi.spyOn(borderDrawing, 'drawSceneBorders').mockImplementation(() => {});
  const reference = vi.spyOn(sceneBuilder, 'buildReviewGpuScene');
  try {
    for (const time of [0.5, 1.5, 2.5]) {
      const completed = await f.owner.renderPresentation({
        ...f.input,
        scene: authored,
        geometry: reviewPresentedGeometry(authored, dimensions, time),
        sourceTime: time,
        playback: true,
      });
      if (!completed) throw new Error('Expected composed presentation');
      completed.release();
    }
    expect(raster).toHaveBeenCalledOnce();
    expect(reference).toHaveBeenCalledOnce();
  } finally {
    reference.mockRestore();
    raster.mockRestore();
    f.owner.dispose();
  }
});

it('draws a rotated content package inside the prepared window without a full-frame coverage pass', async () => {
  const f = directFixture(1, true);
  const annotation = borrowedAnnotations('content');
  let observed = false;
  f.present.mockImplementation(async ({ layers }) => {
    const root = layers[0]!.source;
    if (!('kind' in root) || root.kind !== 'group') throw new Error('Expected review scene');
    const sprite = root.layers.find((layer) => layer.source === annotation.bitmaps[0]);
    expect(sprite).toBeDefined();
    expect(sprite?.operationClip).toBeUndefined();
    expect(annotation.bitmaps[0]!.close).not.toHaveBeenCalled();
    observed = true;
  });
  try {
    const completed = await f.owner.renderPresentation({
      ...f.input,
      annotations: annotation.annotations,
      geometry: reviewPresentedGeometry(scene, dimensions, 1, {
        scale: 1.4,
        centerX: 0.5,
        centerY: 0.5,
      }),
    });
    if (!completed) throw new Error('Expected prepared package presentation');
    completed.release();
    expect(observed).toBe(true);
    expect(f.allocate.mock.calls.some(([role]) => role === 'preview-gpu-annotation-mask')).toBe(
      false
    );
    expect(annotation.bitmaps[0]!.close).toHaveBeenCalledOnce();
  } finally {
    f.owner.dispose();
  }
});

it('keeps the draw list around a pointer lens and samples the original window inside it', async () => {
  const f = directFixture(1, true);
  const authored: PreviewScene = {
    ...scene,
    clicks: [
      {
        settings: { ...REVIEW_CLICK_DEFAULT, effect: 'magnify', magnification: 2 },
        point: { x: 0.4, y: 0.5 },
        anchor: 2,
        start: 1.8,
        end: 2.5,
      },
    ],
  };
  const builder = vi.spyOn(sceneBuilder, 'buildReviewGpuScene');
  const receipts: boolean[] = [],
    lenses: boolean[] = [];
  const containsLens = (layers: readonly GpuPreviewLayer[]): boolean =>
    layers.some(
      (layer) =>
        !!layer.lens ||
        ('kind' in layer.source &&
          layer.source.kind === 'group' &&
          containsLens(layer.source.layers))
    );
  f.present.mockImplementation(async ({ layers }) => {
    lenses.push(containsLens(layers));
  });
  try {
    for (const time of [1.5, 2.05, 2.6]) {
      const completed = await f.owner.renderPresentation({
        ...f.input,
        scene: authored,
        playback: true,
        sourceTime: time,
        geometry: reviewPresentedGeometry(authored, dimensions, time),
      });
      if (!completed) throw new Error('Expected composed presentation');
      receipts.push(!!completed.preparedWindow);
      completed.release();
    }
    expect(receipts).toEqual([true, false, true]);
    expect(lenses).toEqual([false, true, false]);
    expect(builder).toHaveBeenCalledOnce();
  } finally {
    builder.mockRestore();
    f.owner.dispose();
  }
});

it('retains the text ink across a paused move and replaces it on an edit', async () => {
  const f = directFixture(1, true);
  const clip = createReviewAnnotationTextClip('label', 'Visible', 0, 3, 0);
  const moved = { ...clip, transform: { ...clip.transform, x: 0.3 } };
  const paint = vi.spyOn(annotationText, 'drawReviewAnnotationText').mockImplementation(() => {});
  const reference = vi.spyOn(sceneBuilder, 'buildReviewGpuScene');
  const placements: GpuPreviewLayer['inverse'][] = [];
  f.present.mockImplementation(async ({ layers }) => {
    const root = layers[0]!.source;
    if (!('kind' in root) || root.kind !== 'group') throw new Error('Expected review scene');
    const textLayer = root.layers.at(-1)!;
    placements.push([...textLayer.inverse]);
  });
  try {
    for (const text of [clip, moved, { ...moved, text: 'Changed' }]) {
      const authored = {
        ...scene,
        annotationEffects: {
          lane: { enabled: true, instances: [], textClips: [text] },
          snapshots: [],
          segments: [],
        },
      };
      const completed = await f.owner.renderPresentation({
        ...f.input,
        scene: authored,
        geometry: reviewPresentedGeometry(authored, dimensions, 1),
        sourceTime: 1,
        playback: false,
      });
      if (!completed) throw new Error('Expected text presentation');
      completed.release();
    }
    expect(reference).not.toHaveBeenCalled();
    expect(paint).toHaveBeenCalledTimes(2);
    expect(placements[0]).not.toEqual(placements[1]);
    const sizes = f.allocate.mock.calls.filter(([role]) =>
      role.startsWith('preview-gpu-annotation-text-material')
    );
    expect(sizes).toHaveLength(2);
    for (const [, size] of sizes) {
      expect(size.width).toBeLessThan(dimensions.backing.width);
      expect(size.height).toBeLessThan(dimensions.backing.height);
    }
  } finally {
    reference.mockRestore();
    paint.mockRestore();
    f.owner.dispose();
  }
});

it.each(['blur', 'words', 'letters', 'typewriter', 'cascade'] as const)(
  'keeps %s text inside a bounded raster',
  async (preset) => {
    const f = directFixture(1, true);
    const base = createReviewAnnotationTextClip('animated-label', 'Two words', 0, 3, 0);
    const paint = vi.spyOn(annotationText, 'drawReviewAnnotationText').mockImplementation(() => {});
    const render = async (preset: typeof base.entrance.preset) => {
      const text = { ...base, entrance: { ...base.entrance, preset, duration: 1, distance: 0.6 } };
      const authored = {
        ...scene,
        annotationEffects: {
          lane: { enabled: true, instances: [], textClips: [text] },
          snapshots: [],
          segments: [],
        },
      };
      const time = 0.2;
      const completed = await f.owner.renderPresentation({
        ...f.input,
        scene: authored,
        playback: true,
        sourceTime: time,
        geometry: reviewPresentedGeometry(authored, dimensions, time),
      });
      if (!completed) throw new Error('Expected composed text presentation.');
      completed.release();
      const root = f.present.mock.lastCall![0].layers[0]!.source;
      if (!('kind' in root) || root.kind !== 'group')
        throw new Error('Expected the composed scene.');
      return root.layers.at(-1)!.rect;
    };
    try {
      const animated = await render(preset);
      expect(animated.width).toBeLessThan(dimensions.canonical.width);
      expect(animated.height).toBeLessThan(dimensions.canonical.height);
      if (preset === 'blur' || preset === 'cascade') {
        const fade = await render('fade');
        expect(animated.x).toBeLessThan(fade.x);
        expect(animated.y).toBeLessThan(fade.y);
        expect(animated.x + animated.width).toBeGreaterThan(fade.x + fade.width);
        expect(animated.y + animated.height).toBeGreaterThan(fade.y + fade.height);
      }
    } finally {
      paint.mockRestore();
      f.owner.dispose();
    }
  }
);

it('bounds the live viewport text raster on both sides of a styled dissolve', async () => {
  const f = directFixture(1, true);
  const base = createReviewAnnotationTextClip('screen-text', 'Gallery preview', 0, 5, 0);
  const text = {
    ...base,
    attachment: 'viewport' as const,
    loop: { preset: 'pulse' as const, amount: 0.6, period: 0.9 },
  };
  const segments = buildReviewTimeMap(10, []);
  const style = createQuickEditSourceStyle({
    id: 'local-style',
    placement: { start: 0, end: 5, visualAnchor: anchorReviewVisualSource({ start: 0, end: 5 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'solid',
        color: '#315f7dff',
        layout: { padding: 38, cornerRadius: 16 },
      },
      sourceFilters: { version: 1, filters: [createSourceImageFilter('monochrome', 'local-mono')] },
    },
  });
  if (!style) throw new Error('Expected the authored local style.');
  const authored: PreviewScene = {
    ...scene,
    sourceStyles: projectQuickEditSourceStyles([style], segments),
    annotationEffects: {
      lane: { enabled: true, instances: [], textClips: [text] },
      snapshots: [],
      segments,
    },
  };
  const paint = vi.spyOn(annotationText, 'drawReviewAnnotationText').mockImplementation(() => {});
  const time = 1.8;
  const plan = {
    id: 'styled-join',
    type: 'dissolve' as const,
    seam: 2,
    before: 1,
    after: 1,
    left: { start: 0, end: 2 },
    right: { start: 4, end: 8 },
  };
  const left = { timestamp: time, draw: vi.fn(), close: vi.fn(), toVideoFrame: () => f.frame };
  const rightFrame = { timestamp: 4_000_000, close: vi.fn() } as unknown as VideoFrame;
  const right = { ...left, timestamp: 4, toVideoFrame: () => rightFrame };
  f.present.mockImplementationOnce(async ({ layers }) => {
    const main = layers[0]!.source;
    if (!('kind' in main) || main.kind !== 'group') throw new Error('Expected the dissolve group.');
    expect(main.layers).toHaveLength(2);
    const textLayers = main.layers.map(({ source: endpoint }) => {
      if (!('kind' in endpoint) || endpoint.kind !== 'group')
        throw new Error('Expected the endpoint group.');
      expect(endpoint.layers[0]!.source).toMatchObject({ width: 1, height: 1 });
      expect(endpoint.layers[0]!.clampSourceEdges).toEqual(['left', 'top', 'right', 'bottom']);
      return endpoint.layers.at(-1)!;
    });
    const [outgoing, incoming] = textLayers;
    expect(outgoing!.cache?.revision).toBeDefined();
    expect(incoming!.source).toBe(outgoing!.source);
    expect(incoming!.rect).toEqual(outgoing!.rect);
  });
  try {
    const completed = await f.owner.renderPresentation({
      ...f.input,
      scene: authored,
      geometry: reviewPresentedGeometry(authored, dimensions, time),
      sourceTime: time,
      playback: true,
      transition: { blend: reviewCutTransitionAt(time, [plan])!, frames: { left, right } },
    });
    if (!completed) throw new Error('Expected the composed styled dissolve.');
    completed.release();
    expect(f.allocate.mock.calls.filter(([role]) => role === 'preview-gpu-background')).toEqual([
      ['preview-gpu-background', { width: 1, height: 1 }],
    ]);
    const rasters = f.allocate.mock.calls.filter(([role]) =>
      role.startsWith('preview-gpu-annotation-text')
    );
    expect(
      rasters.every(
        ([, size]) =>
          size.width < dimensions.backing.width && size.height < dimensions.backing.height
      )
    ).toBe(true);
    expect(rasters).toHaveLength(1);
    expect(paint.mock.calls.map(([, , sampleTime]) => sampleTime)).toEqual([time]);
    expect(f.present).toHaveBeenCalledOnce();
  } finally {
    paint.mockRestore();
    f.owner.dispose();
  }
});

it.each(['single', 'tiled'] as const)(
  'retains %s watermark pixels across frames and replaces a changed image of the same size',
  async (layout) => {
    const f = directFixture(2, true);
    const authored = {
      ...scene,
      watermark: { ...createQuickEditWatermark('Preview'), mode: 'image' as const, layout },
    };
    const bounds = { x: 70.5, y: 30, width: 108, height: 56 };
    const original = { bounds, draw: vi.fn(), dispose: vi.fn() };
    const replacement = { ...original, draw: vi.fn() };
    const output = async (watermark: typeof original) => {
      const frame = await f.owner.renderPresentation({
        ...f.input,
        scene: authored,
        playback: true,
        watermark,
      });
      if (!frame) throw new Error('Expected prepared watermark presentation');
      frame.release();
    };
    const pending = Promise.withResolvers<void>();
    const firstEntered = Promise.withResolvers<void>();
    f.present.mockImplementationOnce(() => {
      firstEntered.resolve();
      return pending.promise;
    });
    try {
      const first = output(original);
      await firstEntered.promise;
      try {
        await output(original);
      } finally {
        pending.resolve();
      }
      await first;
      await output(original);
      await output(replacement);
      expect(original.draw).toHaveBeenCalledTimes(1);
      expect(replacement.draw).toHaveBeenCalledTimes(1);
      const layers = f.present.mock.calls.map(([request]) => request.layers.at(-1)!);
      const layer = layers[0]!;
      expect(layer.cache?.revision).toBeDefined();
      expect(
        layers
          .slice(1, 3)
          .every(
            (next) => next.source === layer.source && next.cache?.revision === layer.cache?.revision
          )
      ).toBe(true);
      expect(layers[3]!.cache?.revision).not.toBe(layer.cache?.revision);
      if (layout === 'single') {
        expect(layer.rect.width).toBeLessThan(bounds.width + 6);
        expect(layer.rect.height).toBeLessThan(bounds.height + 6);
        expect(layer.rect.x).toBeLessThanOrEqual(bounds.x);
        expect(layer.rect.y).toBeLessThanOrEqual(bounds.y);
      } else expect(layer.rect).toEqual({ x: 0, y: 0, ...dimensions.canonical });
    } finally {
      pending.resolve();
      f.owner.dispose();
    }
  }
);

it('retains a visible key and comment body while repainting only the moving pointer and pulse bounds', async () => {
  const f = directFixture(1, true);
  const authored: PreviewScene = {
    ...scene,
    comments: [
      { ...createCanvasComment({ id: 'bubble', start: 1, end: 3 }), resolvedText: 'Here' },
    ],
    keys: [{ label: 'K', settings: REVIEW_KEY_DEFAULT, start: 1, end: 3 }],
    clicks: [
      {
        settings: { ...REVIEW_CLICK_DEFAULT, effect: 'ripple' },
        point: { x: 0.4, y: 0.6 },
        anchor: 2,
        start: 1.8,
        end: 2.5,
      },
    ],
  };
  try {
    for (const time of [0.5, 2.05, 2.1]) {
      const completed = await f.owner.renderPresentation({
        ...f.input,
        scene: authored,
        playback: true,
        sourceTime: time,
        geometry: reviewPresentedGeometry(authored, dimensions, time),
      });
      if (!completed) throw new Error('Expected pointer and labels');
      completed.release();
    }
    const artwork = f.allocate.mock.calls.filter(([role]) =>
      role.startsWith('preview-gpu-feedback:')
    );
    expect(artwork.filter(([role]) => role.includes(':key:'))).toHaveLength(1);
    expect(artwork.filter(([role]) => role.includes(':comment:'))).toHaveLength(1);
    expect(artwork.filter(([role]) => role.endsWith(':pulse'))).toHaveLength(2);
    expect(artwork.filter(([role]) => role.endsWith(':click'))).toHaveLength(2);
    expect(
      artwork.every(
        ([, size]) =>
          size.width < dimensions.canonical.width && size.height < dimensions.canonical.height
      )
    ).toBe(true);
    expect(f.allocate.mock.calls.map(([role]) => role)).not.toContain('preview-gpu-keys-watermark');
  } finally {
    f.owner.dispose();
  }
});

it('does not allocate absent shadow or caption artwork for a bare scene', async () => {
  const f = fixture();
  try {
    await f.owner.render(f.input);
    expect(f.allocate.mock.calls.map(([role]) => role)).not.toContain('preview-gpu-decoration');
    expect(f.allocate.mock.calls.map(([role]) => role)).not.toContain('preview-gpu-captions');
  } finally {
    f.owner.dispose();
  }
});

it('allocates captions lazily and redraws a retained cue after leaving its interval', async () => {
  const f = fixture();
  const draw = vi.fn();
  const captions: NonNullable<Parameters<typeof f.owner.render>[0]['captions']> = {
    plan: {
      conflicts: [],
      cues: [
        {
          id: 'cue',
          fragmentId: 'fragment',
          start: 1,
          end: 3,
          x: 0,
          y: 0,
          width: 100,
          height: 30,
          lines: ['Caption'],
          pixels: 16,
          padding: 2,
          lineHeight: 18,
          style: { position: 'bottom', fontSize: 0.04, color: '#ffffff', background: '#000000' },
        },
      ],
    },
    draw,
    assertExportable() {},
  };
  const render = (time: number) =>
    f.owner.render({
      ...f.input,
      captions,
      geometry: reviewPresentedGeometry(scene, dimensions, time),
      sourceTime: time,
    });
  try {
    await render(0);
    expect(f.allocate.mock.calls.some(([role]) => role === 'preview-gpu-captions')).toBe(false);
    await render(2);
    expect(draw).toHaveBeenCalledTimes(1);
    await render(4);
    expect(draw).toHaveBeenCalledTimes(1);
    await render(2);
    expect(draw).toHaveBeenCalledTimes(2);
    expect(f.allocate.mock.calls.filter(([role]) => role === 'preview-gpu-captions')).toHaveLength(
      1
    );
  } finally {
    f.owner.dispose();
  }
});

it('retains a bounded caption raster between frames and positions a later cue at its original pixels', async () => {
  const f = directFixture(1, true);
  const allocate = f.allocate.getMockImplementation()!;
  f.allocate.mockImplementation((role, size) => {
    const lease = allocate(role, size);
    if (role === 'preview-gpu-caption-measure') {
      lease.context.measureText = (text) => ({
        width: text.length * 12,
        actualBoundingBoxLeft: 21,
        actualBoundingBoxRight: 22,
        actualBoundingBoxAscent: 8,
        actualBoundingBoxDescent: 9,
      });
    }
    return lease;
  });
  const draw = vi.fn();
  const cue = {
    id: 'bottom',
    fragmentId: 'bottom',
    start: 1,
    end: 3,
    x: 200,
    y: 270,
    width: 130,
    height: 50,
    lines: ['Caption'],
    pixels: 16,
    padding: 4,
    lineHeight: 22,
    style: { position: 'bottom' as const, fontSize: 0.04, color: '#ffffff', background: '#000000' },
  };
  const captions: NonNullable<Parameters<typeof f.owner.render>[0]['captions']> = {
    plan: {
      conflicts: [],
      cues: [
        cue,
        {
          ...cue,
          id: 'top',
          fragmentId: 'top',
          start: 4,
          end: 6,
          x: 52,
          y: 28,
          style: { ...cue.style, position: 'top' },
        },
      ],
    },
    draw,
    assertExportable() {},
  };
  const present = async (time: number) => {
    const frame = await f.owner.renderPresentation({
      ...f.input,
      playback: true,
      captions,
      sourceTime: time,
      geometry: reviewPresentedGeometry(scene, dimensions, time),
    });
    if (!frame) throw new Error('Expected the caption presentation.');
    frame.release();
    return f.present.mock.lastCall![0].layers.find((layer) => layer.cache?.key === 'captions');
  };
  try {
    expect(await present(0)).toBeUndefined();
    const first = await present(2);
    expect(first?.rect.width).toBeLessThan(dimensions.canonical.width / 2);
    expect(first?.rect.height).toBeLessThan(dimensions.canonical.height / 3);
    expect(first?.rect.x).toBeGreaterThan(180);
    expect(first?.rect.y).toBeGreaterThan(270);
    expect((await present(2.2))?.cache).toEqual(first?.cache);
    expect(draw).toHaveBeenCalledOnce();
    const next = await present(5);
    expect(next?.rect.x).toBeLessThan(60);
    expect(next?.rect.y).toBeLessThan(40);
    expect(next?.cache?.revision).not.toBe(first?.cache?.revision);
    expect(draw).toHaveBeenCalledTimes(2);
  } finally {
    f.owner.dispose();
  }
});

it.each([false, true])(
  'retains enhanced source tiles until GPU completion (cancel %s)',
  async (cancel) => {
    const f = fixture();
    const sourceSize = f.input.scene.source;
    const tile = { width: 1280, height: 720 } as HTMLCanvasElement;
    const plan = planReviewExportSource({
      scene: { ...f.input.scene, sourceSize },
      output: { width: 1280, height: 720 },
      identity: { sourceKey: tile, sourceSize, sourceTime: 2, passTime: 2 },
      resultTime: 2,
    });
    const dispose = vi.fn();
    const prepare = vi
      .spyOn(sourceSampling, 'prepareReviewExportSourceSampling')
      .mockResolvedValue({
        plan,
        dispose,
        original: { draw: vi.fn() },
        sampling: {
          ...plan.identity,
          drawPrepared: vi.fn(),
          visitPreparedTiles: (id, consume) => {
            expect(id).toBe('body:0');
            consume({
              image: tile,
              physicalSourceRect: { x: 0, y: 0, width: 1280, height: 720 },
              originalPixelROI: { x: 0, y: 0, ...sourceSize },
            });
            return true;
          },
        },
      });
    const finished = Promise.withResolvers<typeof f.bitmap>();
    io.render.mockImplementationOnce(() => finished.promise);
    const pending = f.owner.render({
      ...f.input,
      exportEnhancer: { withEnhancedRegion: vi.fn(), dispose: vi.fn() },
      sourceSample: { timestamp: 2, draw: vi.fn() },
    });
    try {
      await vi.waitFor(() => expect(io.render).toHaveBeenCalledOnce());
      const leaves = (layers: readonly GpuPreviewLayer[]): GpuPreviewLayer[] =>
        layers.flatMap((layer) =>
          'kind' in layer.source && layer.source.kind === 'group'
            ? leaves(layer.source.layers)
            : [layer]
        );
      expect(
        leaves(io.render.mock.calls[0]![0].layers).some((layer) => layer.source === tile)
      ).toBe(true);
      expect(
        leaves(io.render.mock.calls[0]![0].layers).some((layer) => layer.source === f.frame)
      ).toBe(false);
      if (cancel) f.owner.dispose();
      expect(dispose).not.toHaveBeenCalled();
      finished.resolve(f.bitmap);
      if (cancel) await expect(pending).rejects.toThrow();
      else await expect(pending).resolves.toBe(true);
      expect(dispose).toHaveBeenCalledOnce();
    } finally {
      prepare.mockRestore();
      f.owner.dispose();
    }
  }
);

it('selects separate prepared source demands for body, scene lens and pointer lens', async () => {
  vi.stubGlobal(
    'Path2D',
    class {
      moveTo() {}
      lineTo() {}
      closePath() {}
    }
  );
  const f = fixture();
  const current: PreviewScene = {
    ...scene,
    zoomRegions: [
      {
        ...createQuickEditZoomRegion({ id: 'lens', at: 0, duration: 4 }),
        transform: { scale: 1, centerX: 0.5, centerY: 0.5 },
        spotlight: {
          effect: 'magnify',
          area: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
          magnification: 3,
          strength: 0,
          blur: 0,
          roundness: 0,
          reveal: 'fade',
          exitReveal: 'fade',
        },
      },
    ],
    clicks: [
      {
        settings: { ...REVIEW_CLICK_DEFAULT, effect: 'magnify', magnification: 3 },
        point: { x: 0.5, y: 0.5 },
        anchor: 1.9,
        start: 1.9,
        end: 2.5,
      },
    ],
  };
  const tile = { width: 1280, height: 720 } as HTMLCanvasElement;
  const plan = planReviewExportSource({
    scene: { ...current, sourceSize: scene.source, clickCues: current.clicks },
    output: dimensions.backing,
    identity: { sourceKey: tile, sourceSize: scene.source, sourceTime: 2, passTime: 2 },
    resultTime: 2,
  });
  const requested: string[] = [];
  const prepare = vi.spyOn(sourceSampling, 'prepareReviewExportSourceSampling').mockResolvedValue({
    plan,
    dispose: vi.fn(),
    original: { draw: vi.fn() },
    sampling: {
      ...plan.identity,
      drawPrepared: vi.fn(),
      visitPreparedTiles: (id, consume) => {
        requested.push(id);
        const demand = plan.demands.find((item) => item.id === id)!;
        consume({
          image: tile,
          physicalSourceRect: { x: 0, y: 0, width: 1280, height: 720 },
          originalPixelROI: demand.originalPixelROI,
        });
        return true;
      },
    },
  });
  try {
    expect(
      await f.owner.render({
        ...f.input,
        scene: current,
        geometry: reviewPresentedGeometry(current, dimensions, 2),
        exportEnhancer: { withEnhancedRegion: vi.fn(), dispose: vi.fn() },
        sourceSample: { timestamp: 2, draw: vi.fn() },
      })
    ).toBe(true);
    expect(new Set(requested)).toEqual(new Set(['body:0', 'scene:0', 'click:0']));
  } finally {
    prepare.mockRestore();
    f.owner.dispose();
    vi.unstubAllGlobals();
  }
});

it('submits both decorated cut endpoints as one pinned GL operation without alpha-dissolve substitution', async () => {
  const f = fixture();
  const input = await dissolveInput(f);
  const selection = createGlTransitionSelection('BowTie')!;
  const { color: _color, ...timing } = input.transition.blend.plan;
  const plan = { ...timing, type: 'gl' as const, selection, easing: 'LINEAR' as const };
  const sceneAt = vi.fn(async () => scene);
  const output = await f.owner.render({
    ...input,
    sceneAt,
    transition: { ...input.transition, blend: { ...input.transition.blend, plan } },
  });
  expect(io.render).toHaveBeenCalledOnce();
  expect(sceneAt).toHaveBeenCalledTimes(2);
  const main = io.render.mock.calls[0]![0].layers[0]!.source;
  if (!('kind' in main) || main.kind !== 'group') throw new Error('Expected GL group');
  expect(main.composition).toEqual({
    kind: 'gl-transition',
    selection,
    progress: input.transition.blend.incoming,
  });
  expect(main.layers).toHaveLength(2);
  expect(main.layers.map((layer: GpuPreviewLayer) => layer.opacity)).toEqual([1, 1]);
  expect(output).toBe(true);
  f.owner.dispose();
});

it(
  'refuses a mismatched GL implementation before GPU submission ' +
    'instead of taking another transition route',
  async () => {
    const f = fixture();
    const input = await dissolveInput(f);
    const selection = { ...createGlTransitionSelection('BowTie')!, wgslSha256: '0'.repeat(64) };
    const { color: _color, ...timing } = input.transition.blend.plan;
    const plan = { ...timing, type: 'gl' as const, selection, easing: 'LINEAR' as const };
    await expect(
      f.owner.render({
        ...input,
        transition: { ...input.transition, blend: { ...input.transition.blend, plan } },
      })
    ).rejects.toThrow('GL transition settings are unavailable');
    expect(io.render).not.toHaveBeenCalled();
    expect(f.frame.close).not.toHaveBeenCalled();
    f.owner.dispose();
  }
);

it('keeps source image filters on the Gallery video plane and leaves independent artwork unfiltered', async () => {
  const f = fixture();
  const filters = { version: 1 as const, filters: [createSourceImageFilter('blur', 'blur')] };
  const captured: { request?: Parameters<GpuPreviewRenderer['render']>[0] } = {};
  io.render.mockImplementationOnce((request: Parameters<GpuPreviewRenderer['render']>[0]) => {
    captured.request = request;
    return Promise.resolve(f.bitmap);
  });
  await expect(
    f.owner.render({ ...f.input, scene: { ...f.input.scene, sourceFilters: filters } })
  ).resolves.toBe(true);
  const layers: GpuPreviewLayer[] = [],
    seen = new Set<object>();
  const visit = (items: readonly GpuPreviewLayer[]) => {
    for (const layer of items) {
      layers.push(layer);
      if ('kind' in layer.source && layer.source.kind === 'group' && !seen.has(layer.source)) {
        seen.add(layer.source);
        visit(layer.source.layers);
      }
    }
  };
  if (!captured.request) throw new Error('Expected production GPU request');
  visit(captured.request.layers);
  const filtered = layers.filter((layer) => layer.imageFilters);
  expect(filtered).toHaveLength(1);
  expect(filtered[0]!.source).toBe(f.frame);
  expect(filtered[0]!.imageFilters).toEqual({
    stack: filters,
    logical: f.input.scene.source,
    projectTime: f.input.geometry.resultTime,
  });
  expect(
    layers.filter((layer) => layer.source !== f.frame).every((layer) => !layer.imageFilters)
  ).toBe(true);
  f.owner.dispose();
});

it('uses the original source filter axes before a Gallery quarter-turn', async () => {
  const f = fixture();
  const filters = { version: 1 as const, filters: [createSourceImageFilter('bloom', 'bloom')] };
  const rotated = { ...f.input.scene, source: { width: 360, height: 640 }, sourceFilters: filters };
  const captured: { request?: Parameters<GpuPreviewRenderer['render']>[0] } = {};
  io.render.mockImplementationOnce((request: Parameters<GpuPreviewRenderer['render']>[0]) => {
    captured.request = request;
    return Promise.resolve(f.bitmap);
  });
  await f.owner.render({
    ...f.input,
    scene: rotated,
    geometry: reviewPresentedGeometry(rotated, dimensions, 2),
    orientation: { rotation: 90, flip: false },
  });
  const seen = new Set<object>();
  let found: GpuPreviewLayer | undefined;
  const visit = (layers: readonly GpuPreviewLayer[]) => {
    for (const layer of layers) {
      if (layer.source === f.frame) found = layer;
      else if ('kind' in layer.source && layer.source.kind === 'group' && !seen.has(layer.source)) {
        seen.add(layer.source);
        visit(layer.source.layers);
      }
    }
  };
  if (!captured.request) throw new Error('Expected request');
  visit(captured.request.layers);
  expect(found?.imageFilters?.logical).toEqual({ width: 640, height: 360 });
  f.owner.dispose();
});

it.each([
  ['dissolve', false],
  ['gl', false],
  ['dissolve', true],
] as const)(
  'isolates %s endpoint caches and preserves internal conflict refusal (%s)',
  async (type, invalidWithinEndpoint) => {
    const f = fixture();
    const input = await dissolveInput(f);
    const first = { width: 8, height: 8, close: vi.fn() } as unknown as ImageBitmap;
    const second = { width: 8, height: 8, close: vi.fn() } as unknown as ImageBitmap;
    let side = 0;
    const build = vi.spyOn(sceneBuilder, 'buildReviewGpuScene').mockImplementation(async () => {
      const endpointIndex = side++;
      const source = endpointIndex === 0 ? first : second;
      const layer: GpuPreviewLayer = {
        source,
        rect: { x: 0, y: 0, width: 8, height: 8 },
        inverse: [1, 0, 0, 0, 1, 0, 0, 0, 1],
        cache: { key: 'effect-content:annotation', revision: source },
        alphaMask: {
          source,
          rect: { x: 0, y: 0, width: 1, height: 1 },
          cache: { key: 'local-mask', revision: source },
        },
        operationClip: { source, cache: { key: 'local-coverage', revision: source } },
      };
      return {
        kind: 'group',
        output: dimensions.backing,
        logical: dimensions.canonical,
        layers:
          invalidWithinEndpoint && endpointIndex === 0
            ? [layer, { ...layer, source: second }]
            : [layer],
      };
    });
    io.render.mockImplementationOnce(async (request) => {
      expect(gpuPreviewTextureBytes(request.layers)).toBeGreaterThan(0);
      return f.bitmap;
    });
    try {
      const { color: _color, ...timing } = input.transition.blend.plan;
      const blend =
        type === 'gl'
          ? {
              ...input.transition.blend,
              plan: {
                ...timing,
                type,
                selection: createGlTransitionSelection('BowTie')!,
                easing: 'LINEAR' as const,
              },
            }
          : input.transition.blend;
      const pending = f.owner.render({ ...input, transition: { ...input.transition, blend } });
      if (invalidWithinEndpoint)
        await expect(pending).rejects.toThrow('cache key has conflicting sources');
      else await expect(pending).resolves.toBe(true);
      expect(build).toHaveBeenCalledTimes(2);
      expect(first.close).not.toHaveBeenCalled();
      expect(second.close).not.toHaveBeenCalled();
    } finally {
      build.mockRestore();
      f.owner.dispose();
    }
  }
);

it('returns a physical compilation receipt without retaining the graph or blocking a required draw', async () => {
  const f = fixture();
  const gate = Promise.withResolvers<void>();
  const preparePipelines = vi.fn<NonNullable<GpuPreviewRenderer['preparePipelines']>>(
    () => gate.promise
  );
  io.create.mockResolvedValue({
    render: io.render,
    dispose: io.dispose,
    allocatedBytes: 0,
    preparePipelines,
  });
  try {
    const receipt = await f.owner.prepareBoundaryPipelines(f.input);
    expect(preparePipelines).toHaveBeenCalledOnce();
    expect(io.render).not.toHaveBeenCalled();
    expect(f.context.drawImage).not.toHaveBeenCalled();
    expect(receipt).toHaveProperty('completion');
    const settled = vi.fn();
    void receipt?.completion.then(settled);
    await f.owner.render(f.input);
    expect(io.render).toHaveBeenCalledOnce();
    expect(settled).not.toHaveBeenCalled();
    gate.resolve();
    await receipt?.completion;
    expect(settled).toHaveBeenCalledOnce();
  } finally {
    gate.resolve();
    f.owner.dispose();
  }
});

it('prepares the upcoming dim and blur program without reading scene-sized mask tiles', async () => {
  const f = fixture(1, true);
  const preparePipelines = vi
    .fn<NonNullable<GpuPreviewRenderer['preparePipelines']>>()
    .mockResolvedValue(undefined);
  const read = vi.fn((_x: number, _y: number, width: number, height: number) => ({
    data: new Uint8ClampedArray(width * height * 4),
    width,
    height,
  }));
  f.allocate.mockImplementation((_role, size) => ({
    canvas: { ...size },
    context: {
      ...f.canvasContext(),
      getImageData: read,
      createImageData: (width: number, height: number) => ({
        data: new Uint8ClampedArray(width * height * 4),
        width,
        height,
      }),
      putImageData: vi.fn(),
    },
    release: f.released,
  }));
  io.create.mockResolvedValue({
    preparePipelines,
    render: io.render,
    dispose: io.dispose,
    allocatedBytes: 0,
  });
  vi.stubGlobal('Path2D', class {});
  const zoomRegions = (['dim', 'blur'] as const).map((effect) => ({
    ...createQuickEditZoomRegion({ id: effect, at: 0, duration: 4 }),
    spotlight: { ...createQuickEditSpotlight(), effect },
  }));
  const authored = { ...scene, zoomRegions };
  try {
    await f.owner.prepareBoundaryPipelines({
      ...f.input,
      scene: authored,
      geometry: reviewPresentedGeometry(authored, dimensions, 2),
    });
    expect(preparePipelines).toHaveBeenCalledOnce();
    expect(read).not.toHaveBeenCalled();
    expect(io.render).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    f.owner.dispose();
  }
});

async function glAnnotatedPresentationFixture(
  range: { start: number; end: number },
  preparedScene = false,
  frameCount = 2
) {
  const f = fixture(2, preparedScene);
  const base = await dissolveInput(f);
  const { color: _color, ...timing } = base.transition.blend.plan;
  const glPlan = {
    ...timing,
    type: 'gl' as const,
    selection: createGlTransitionSelection('BowTie')!,
    easing: 'LINEAR' as const,
  };
  const annotatedScene: PreviewScene = {
    ...scene,
    annotationEffects: {
      lane: {
        enabled: true,
        instances: [
          {
            id: 'note-1',
            snapshotId: 'snap-1',
            start: range.start,
            end: range.end,
            enabled: true,
            attachment: 'content',
            order: 0,
            transform: { x: 0.1, y: 0.1, width: 0.3, height: 0.2, rotation: 0 },
            controls: {},
          },
        ],
      },
      snapshots: [],
      segments: buildReviewTimeMap(10, []),
    },
  };
  const packets: { close: ReturnType<typeof vi.fn>; release: ReturnType<typeof vi.fn> }[] = [];
  const annotations: NonNullable<Parameters<typeof f.owner.render>[0]['annotations']> = {
    ...borrowedAnnotations().annotations,
    maximumInFlight: 2,
    describe: vi.fn((time: number) =>
      time >= range.start && time < range.end
        ? [
            {
              instance: annotatedScene.annotationEffects!.lane.instances[0]!,
              box: { x: 10, y: 10, width: 40, height: 40, rotation: 0 },
              bitmapBounds: { x: 0, y: 0, width: 1, height: 1 },
              plan: { renderDimensions: { width: 40, height: 40 } },
            },
          ]
        : []
    ) as unknown as NonNullable<Parameters<typeof f.owner.render>[0]['annotations']>['describe'],
    prepareGpu: vi.fn(async (time: number) => {
      if (!(time >= range.start && time < range.end)) {
        return {
          independent: true,
          entries: [],
          release: vi.fn(),
          retain: () => ({ release: vi.fn() }),
        };
      }
      const owned = borrowedAnnotations();
      const batch = await owned.annotations.prepareGpu(
        time,
        { content: { width: 1, height: 1 }, viewport: { width: 1, height: 1 } },
        30,
        new AbortController().signal
      );
      const release = vi.spyOn(batch, 'release');
      packets.push({ close: owned.bitmaps[0]!.close, release });
      return { ...batch, independent: true };
    }) as unknown as NonNullable<Parameters<typeof f.owner.render>[0]['annotations']>['prepareGpu'],
    warmUpcomingGpu: vi.fn(),
    borrowReadyCutGpu: vi.fn(),
    cancelWarm: vi.fn(),
    dispose: vi.fn(),
  };
  const gates = Array.from({ length: frameCount }, () => deferred<void>());
  const entered = Array.from({ length: frameCount }, () => deferred<void>());
  const present = vi.fn((_request: Parameters<GpuPreviewRenderer['render']>[0]) => {
    const index = present.mock.calls.length - 1;
    entered[index]!.resolve();
    return gates[index]!.promise;
  });
  const surfaceReleased = vi.fn();
  io.create.mockResolvedValue({
    render: io.render,
    dispose: io.dispose,
    allocatedBytes: 0,
    createSurface: () => ({ present, dispose: vi.fn() }),
  });
  const acquireOutput = vi.fn(() => {
    const canvas = {} as HTMLCanvasElement;
    return {
      canvas,
      surface: { canvas, present, dispose: vi.fn() },
      release: surfaceReleased,
    };
  });
  const transition = {
    ...base.transition,
    blend: { ...base.transition.blend, plan: glPlan },
  };
  const input = {
    ...base,
    scene: annotatedScene,
    geometry: reviewPresentedGeometry(annotatedScene, dimensions, 1.8),
    annotations,
    transition,
    acquireOutput,
    playback: true,
    ...([1.8, glPlan.seam].filter((time) => time >= range.start && time < range.end).length <= 1
      ? { annotationOverlap: 'one-required-batch' as const }
      : {}),
  };
  return { f, input, annotations, packets, gates, entered, present, surfaceReleased, base };
}

it('retains one completed dissolve endpoint while the moving annotation changes', async () => {
  const g = await glAnnotatedPresentationFixture({ start: 0, end: 6 }, true);
  g.gates.forEach((gate) => gate.resolve());
  async function present(time: number) {
    const transition = {
      ...g.base.transition,
      blend: reviewCutTransitionAt(time, [g.base.transition.blend.plan])!,
    };
    const frame = await g.f.owner.renderPresentation({
      ...g.input,
      geometry: reviewPresentedGeometry(g.input.scene, dimensions, time),
      transition,
    });
    if (frame) frame.release();
  }
  try {
    await present(1.8);
    await present(1.85);
    expect(vi.mocked(g.annotations.prepareGpu).mock.calls.map(([time]) => time)).toEqual([
      1.8, 2, 1.85,
    ]);
    expect(io.render).toHaveBeenCalledOnce();
    expect(g.packets[0]?.close).toHaveBeenCalledOnce();
    expect(g.packets[1]?.close).toHaveBeenCalledOnce();
    expect(g.packets[2]?.close).toHaveBeenCalledOnce();
    expect(g.f.bitmap.close).not.toHaveBeenCalled();
    g.f.owner.releaseScene();
    expect(g.f.bitmap.close).toHaveBeenCalledOnce();
  } finally {
    g.f.owner.dispose();
  }
});

it.each(['dissolve', 'Shatter', 'Accordion', 'LightningFlash', 'DisplacementMap'] as const)(
  'prepares both fixed %s sides without advancing annotations or presenting either side',
  async (kind) => {
    const g = await glAnnotatedPresentationFixture({ start: 1.5, end: 6 }, true, 2);
    const { plan } = g.input.transition.blend;
    const before =
      kind === 'dissolve'
        ? g.base.transition
        : {
            ...g.input.transition,
            blend: {
              ...g.input.transition.blend,
              plan: { ...plan, selection: createGlTransitionSelection(kind)! },
            },
          };
    const after = { ...before, blend: reviewCutTransitionAt(2, [before.blend.plan])! };
    const { transition: _transition, ...ordinary } = g.input;
    const leftBitmap = { close: vi.fn() };
    g.gates.forEach((gate) => gate.resolve());
    async function ordinaryFrame(time: number) {
      const frame = await g.f.owner.renderPresentation({
        ...ordinary,
        sourceTime: time,
        geometry: reviewPresentedGeometry(g.input.scene, dimensions, time),
      });
      if (!frame) throw new Error('Expected ordinary presentation');
      frame.release();
    }
    try {
      await ordinaryFrame(0.5);
      io.render.mockResolvedValueOnce(g.f.bitmap).mockResolvedValueOnce(leftBitmap);
      expect(await g.f.owner.prepareFixedCutSide({ ...g.input, transition: before })).toBe(true);
      expect(await g.f.owner.prepareFixedCutSide({ ...g.input, transition: after })).toBe(true);
      expect(g.present).toHaveBeenCalledOnce();
      await ordinaryFrame(1.2);

      const outgoing = g.f.owner.borrowFixedCutSide({
        ...g.input,
        transition: after,
        resultTime: 2,
      });
      const incoming = g.f.owner.borrowFixedCutSide({
        ...g.input,
        transition: before,
        resultTime: 1.8,
      });
      try {
        expect(outgoing?.bitmap).toBe(leftBitmap);
        expect(incoming?.bitmap).toBe(g.f.bitmap);
        const prepared = vi.mocked(g.annotations.prepareGpu).mock.calls.slice(1, 3);
        expect(prepared.map(([time]) => time)).toEqual([2, 1.9999999999999998]);
        expect(prepared.every((call) => call[5]?.advanceClock === false)).toBe(true);
        g.f.owner.releaseScene();
        expect(leftBitmap.close).not.toHaveBeenCalled();
        expect(g.f.bitmap.close).not.toHaveBeenCalled();
      } finally {
        outgoing?.release();
        incoming?.release();
      }
      expect(leftBitmap.close).toHaveBeenCalledOnce();
      expect(g.f.bitmap.close).toHaveBeenCalledOnce();
    } finally {
      g.f.owner.dispose();
    }
  }
);

it('declares the full raster borrowed by a prepared GL side alongside its scaled fallback', async () => {
  const g = await glAnnotatedPresentationFixture({ start: 1.5, end: 6 }, true, 1);
  io.create.mockResolvedValue({
    render: io.render,
    dispose: io.dispose,
    allocatedBytes: 0,
    createSurface: () => ({ present: g.present, dispose: vi.fn() }),
    preparePipelines: vi.fn(async () => {}),
  });
  const { transition, ...ordinary } = g.input;
  const cut = transition.blend.plan;
  g.gates.forEach((gate) => gate.resolve());
  try {
    const frame = await g.f.owner.renderPresentation({
      ...ordinary,
      sourceTime: 0.5,
      geometry: reviewPresentedGeometry(g.input.scene, dimensions, 0.5),
      effectPixelLimit: 160 * 90,
      annotationCutInputs: {
        cut,
        mapRevision: 7,
        samples: [{ time: cut.seam, firstUse: cut.seam - cut.before }],
      },
    });
    if (frame) frame.release();
    const warm = vi.mocked(g.annotations.warmUpcomingGpu).mock.lastCall![0];
    expect(warm.playback).toBe(true);
    const readyDensities = warm.cutInputs?.rasters?.map((raster) => raster.densityAt(cut.seam));
    expect(readyDensities?.map((density) => density.viewport)).toEqual([
      { width: 0.5, height: 0.5 },
      { width: 0.25, height: 0.25 },
    ]);
    expect(await g.f.owner.prepareFixedCutSide(g.input)).toBe(true);
    const [time, density, , , , options] = vi.mocked(g.annotations.prepareGpu).mock.lastCall!;
    expect(time).toBe(cut.seam);
    expect(density).toEqual(readyDensities?.[0]);
    expect(options).toEqual({ advanceClock: false });
  } finally {
    g.f.owner.dispose();
  }
});

it('retains a fixed GL material by resolved dependencies, not the moving history view', async () => {
  const g = await glAnnotatedPresentationFixture({ start: 0, end: 6 }, true, 6);
  g.gates.forEach((gate) => gate.resolve());
  const authoredStyle = createQuickEditSourceStyle({
    id: 'right-style',
    placement: { start: 2, end: 4, visualAnchor: anchorReviewVisualSource({ start: 2, end: 4 }) },
    inherit: { background: true },
    appearance: { windowHeader: { ...DEFAULT_WINDOW_HEADER, style: 'macos', title: 'Right' } },
  })!;
  const styled: PreviewScene = {
    ...g.input.scene,
    sourceStyles: projectQuickEditSourceStyles([authoredStyle], buildReviewTimeMap(6, [])),
    annotationEffects: {
      ...g.input.scene.annotationEffects!,
      lane: {
        ...g.input.scene.annotationEffects!.lane,
        textClips: [
          {
            ...createReviewAnnotationTextClip('screen', 'Current title', 1.5, 1.825, 0),
            attachment: 'viewport',
          },
        ],
      },
    },
  };
  const rightHeader = { width: 320, height: 24 } as ImageBitmap;
  const styleResources = {
    backgrounds: new Map<string, ImageBitmap>(),
    headers: new Map([
      [
        reviewPreviewHeaderKeyForAppearance(
          styled,
          resolveQuickEditSourceStyleAppearance(styled, authoredStyle),
          dimensions
        )!,
        rightHeader,
      ],
    ]),
  };
  let cursorAvailable = true;
  let cursorFacts = { cursorTrack: null, actionEvents: [], signals: [] };
  const replacement = { close: vi.fn() };
  const changedTextPolicy = { close: vi.fn() };
  const changedRaster = { close: vi.fn() };
  io.render
    .mockResolvedValueOnce(g.f.bitmap)
    .mockResolvedValueOnce(replacement)
    .mockResolvedValueOnce(changedTextPolicy)
    .mockResolvedValueOnce(changedRaster);
  const paintText = vi
    .spyOn(annotationText, 'drawReviewAnnotationText')
    .mockImplementation(() => {});
  const cloneFixed = vi.spyOn(g.input.transition.frames.right, 'toVideoFrame');
  async function present(time: number, effectPixelLimit?: number) {
    const current = {
      ...styled,
      recordedCursor: { cursorTrack: null, actionEvents: [], signals: [] },
    };
    const input = {
      ...g.input,
      scene: current,
      reusableFixedScene: styled,
      effectPixelLimit,
      styleResources,
      geometry: reviewPresentedGeometry(current, dimensions, time),
      transition: {
        ...g.input.transition,
        blend: reviewCutTransitionAt(time, [g.input.transition.blend.plan])!,
      },
      sceneAt: async (_resultTime: number, sourceTime: number) =>
        sourceTime === g.input.transition.frames.right.timestamp
          ? cursorAvailable
            ? { ...styled, recordedCursor: cursorFacts }
            : styled
          : current,
    };
    const output = await g.f.owner.renderPresentation(input);
    if (!output) throw new Error('Expected a live transition');
    output.release();
  }
  try {
    await present(1.8);
    await present(1.81);
    expect(io.render).toHaveBeenCalledOnce();
    expect(cloneFixed).toHaveBeenCalledTimes(2);
    const flatten = (layers: readonly GpuPreviewLayer[]): GpuPreviewLayer[] =>
      layers.flatMap((layer) => [
        layer,
        ...('kind' in layer.source && layer.source.kind === 'group'
          ? flatten(layer.source.layers)
          : []),
      ]);
    expect(
      flatten(io.render.mock.calls[0]![0].layers).some((layer) => layer.source === rightHeader)
    ).toBe(true);
    expect(vi.mocked(g.annotations.prepareGpu).mock.calls.map(([time]) => time)).toEqual([
      1.8, 2, 1.81,
    ]);
    expect(g.f.bitmap.close).not.toHaveBeenCalled();
    cursorFacts = { cursorTrack: null, actionEvents: [], signals: [] };
    await present(1.82);
    expect(io.render).toHaveBeenCalledTimes(2);
    expect(g.f.bitmap.close).toHaveBeenCalledOnce();
    await present(1.85);
    expect(io.render).toHaveBeenCalledTimes(3);
    expect(replacement.close).toHaveBeenCalledOnce();
    await present(1.86, 160 * 90);
    expect(io.render).toHaveBeenCalledTimes(4);
    expect(changedTextPolicy.close).toHaveBeenCalledOnce();
    expect(io.render.mock.lastCall![0].output).toEqual({ width: 160, height: 90 });
    cursorAvailable = false;
    await present(1.87, 160 * 90);
    expect(io.render).toHaveBeenCalledTimes(4);
    expect(
      flatten(g.present.mock.lastCall![0].layers).some((layer) =>
        Object.is(layer.source, changedRaster)
      )
    ).toBe(false);
    g.f.owner.releaseScene();
    expect(changedRaster.close).toHaveBeenCalledOnce();
  } finally {
    paintText.mockRestore();
    g.f.owner.dispose();
  }
});

it.each([false, true])(
  'prepares the exact sampled fixed material for its first-use text policy and raster (device material %s)',
  async (deviceMaterial) => {
    const g = await glAnnotatedPresentationFixture({ start: 0, end: 6 }, true, 2);
    g.gates.forEach((gate) => gate.resolve());
    const source = { kind: 'gpu-material' as const, width: 160, height: 90 };
    const release = vi.fn();
    const renderMaterial = vi.fn(async (_request: Parameters<GpuPreviewRenderer['render']>[0]) => ({
      source,
      release,
    }));
    if (deviceMaterial)
      io.create.mockResolvedValue({
        render: io.render,
        renderMaterial,
        dispose: io.dispose,
        allocatedBytes: 0,
        createSurface: () => ({ present: g.present, dispose: vi.fn() }),
      });
    const styled: PreviewScene = {
      ...g.input.scene,
      annotationEffects: {
        ...g.input.scene.annotationEffects!,
        lane: {
          ...g.input.scene.annotationEffects!.lane,
          textClips: [
            {
              ...createReviewAnnotationTextClip('viewport', 'Title', 1.5, 1.9, 1),
              attachment: 'viewport',
            },
          ],
        },
      },
    };
    const fixedScene = {
      ...styled,
      recordedCursor: { cursorTrack: null, actionEvents: [], signals: [] },
    };
    const { transition, ...ordinary } = g.input;
    const paintText = vi
      .spyOn(annotationText, 'drawReviewAnnotationText')
      .mockImplementation(() => {});
    try {
      const initialized = await g.f.owner.renderPresentation({
        ...ordinary,
        scene: styled,
        geometry: reviewPresentedGeometry(styled, dimensions, 0.5),
      });
      if (initialized) initialized.release();
      vi.mocked(g.annotations.prepareGpu).mockClear();
      const dependencyKey = {};
      const exact = {
        ...g.input,
        scene: fixedScene,
        reusableFixedScene: styled,
        fixedPreparationKey: dependencyKey,
        fixedPreparation: { resultTime: 1.8, effectPixelLimit: 160 * 90 },
      };
      expect(await g.f.owner.prepareFixedCutSide(exact)).toBe(true);
      expect(g.f.owner.hasFixedCutDependency(dependencyKey)).toBe(true);
      expect(g.f.owner.hasFixedCutDependency({})).toBe(false);
      expect((deviceMaterial ? renderMaterial : io.render).mock.lastCall![0].output).toEqual({
        width: 160,
        height: 90,
      });
      expect(paintText).not.toHaveBeenCalled();
      const current = {
        ...styled,
        recordedCursor: { cursorTrack: null, actionEvents: [], signals: [] },
      };
      const live = await g.f.owner.renderPresentation({
        ...g.input,
        scene: current,
        reusableFixedScene: styled,
        effectPixelLimit: 160 * 90,
        geometry: reviewPresentedGeometry(current, dimensions, 1.8),
        sceneAt: async (_time, sourceTime) =>
          sourceTime === transition.frames.right.timestamp ? fixedScene : current,
      });
      if (!live) throw new Error('Expected the live sampled material');
      live.release();
      expect(io.render).toHaveBeenCalledTimes(deviceMaterial ? 0 : 1);
      if (deviceMaterial) {
        expect(renderMaterial).toHaveBeenCalledOnce();
        const containsMaterial = (layers: readonly GpuPreviewLayer[]): boolean =>
          layers.some(
            (layer) =>
              layer.source === source ||
              ('kind' in layer.source &&
                layer.source.kind === 'group' &&
                containsMaterial(layer.source.layers))
          );
        expect(containsMaterial(g.present.mock.lastCall![0].layers)).toBe(true);
        expect(release).not.toHaveBeenCalled();
      }
      expect(vi.mocked(g.annotations.prepareGpu).mock.calls.map(([time]) => time)).toEqual([
        2, 1.8,
      ]);
      expect(paintText).toHaveBeenCalledOnce();
      g.f.owner.releaseScene();
      expect(g.f.owner.hasFixedCutDependency(dependencyKey)).toBe(false);
      if (deviceMaterial) expect(release).toHaveBeenCalledOnce();
    } finally {
      paintText.mockRestore();
      g.f.owner.dispose();
    }
  }
);

it('prepares a cursor-only fixed view alongside an ordinary draw of its authored scene', async () => {
  const g = await glAnnotatedPresentationFixture({ start: 0, end: 6 }, true, 1);
  const authored = scene;
  const { transition: _transition, ...ordinary } = g.input;
  const first = g.f.owner.renderPresentation({
    ...ordinary,
    scene: authored,
    annotations: null,
    geometry: reviewPresentedGeometry(authored, dimensions, 0.5),
  });
  let firstReleased = false;
  try {
    await g.entered[0]!.promise;
    expect(
      await g.f.owner.prepareFixedCutSide({
        ...g.input,
        annotations: null,
        scene: {
          ...authored,
          recordedCursor: { cursorTrack: null, actionEvents: [], signals: [] },
        },
        reusableFixedScene: authored,
        fixedPreparation: { resultTime: 1.8, effectPixelLimit: 160 * 90 },
      })
    ).toBe(true);
    expect(io.render).toHaveBeenCalledOnce();
    expect(g.present).toHaveBeenCalledOnce();
    g.gates[0]!.resolve();
    const presented = await first;
    if (presented) presented.release();
    firstReleased = true;
  } finally {
    g.gates[0]!.resolve();
    const presented = await first.catch(() => false as const);
    if (presented && !firstReleased) presented.release();
    g.f.owner.dispose();
  }
});

it('does not prerasterize one fixed side twice while the first producer is pending', async () => {
  const g = await glAnnotatedPresentationFixture({ start: 0, end: 6 }, true, 2);
  g.gates.forEach((gate) => gate.resolve());
  const firstRaster = deferred<ImageBitmap>();
  io.render.mockReturnValueOnce(firstRaster.promise);
  const input = { ...g.input, scene, annotations: null, reusableFixedScene: scene };
  const first = g.f.owner.renderPresentation(input);
  let firstReleased = false;
  let second: Awaited<ReturnType<typeof g.f.owner.renderPresentation>> | undefined;
  try {
    await vi.waitFor(() => expect(io.render).toHaveBeenCalledOnce());
    second = await g.f.owner.renderPresentation({
      ...input,
      geometry: reviewPresentedGeometry(input.scene, dimensions, 1.81),
      transition: {
        ...input.transition,
        blend: reviewCutTransitionAt(1.81, [input.transition.blend.plan])!,
      },
    });
    expect(second).toBeTruthy();
    expect(io.render).toHaveBeenCalledOnce();
    expect(g.present).toHaveBeenCalledOnce();
    firstRaster.resolve(g.f.bitmap as unknown as ImageBitmap);
    const output = await first;
    if (output) output.release();
    firstReleased = true;
    g.f.owner.releaseScene();
    expect(g.f.bitmap.close).toHaveBeenCalledOnce();
  } finally {
    firstRaster.resolve(g.f.bitmap as unknown as ImageBitmap);
    const output = await first.catch(() => false as const);
    if (output && !firstReleased) output.release();
    if (second) second.release();
    g.f.owner.dispose();
  }
});

it('releases the fixed material producer claim on a failed preraster', async () => {
  const g = await glAnnotatedPresentationFixture({ start: 0, end: 6 }, true, 1);
  g.gates.forEach((gate) => gate.resolve());
  const input = { ...g.input, scene, annotations: null, reusableFixedScene: scene };
  io.render.mockRejectedValueOnce(new Error('fixed raster failed'));
  try {
    await expect(g.f.owner.renderPresentation(input)).rejects.toThrow('fixed raster failed');
    const result = await g.f.owner.renderPresentation(input);
    if (!result) throw new Error('Expected a recovered fixed material');
    result.release();
    expect(io.render).toHaveBeenCalledTimes(2);
    expect(g.present).toHaveBeenCalledOnce();
    g.f.owner.releaseScene();
    expect(g.f.bitmap.close).toHaveBeenCalledOnce();
  } finally {
    g.f.owner.dispose();
  }
});

it('retains independently styled physical dissolve sides at their exact clocks', async () => {
  const g = await glAnnotatedPresentationFixture({ start: 0, end: 6 }, true, 2);
  g.gates.forEach((gate) => gate.resolve());
  const styles = ['Left', 'Right'].map((title, index) => {
    const start = index * 2;
    const end = start + 2;
    return createQuickEditSourceStyle({
      id: `style-${index}`,
      placement: { start, end, visualAnchor: anchorReviewVisualSource({ start, end }) },
      inherit: { background: true },
      appearance: { windowHeader: { ...DEFAULT_WINDOW_HEADER, style: 'macos', title } },
    })!;
  });
  const styled: PreviewScene = {
    ...scene,
    sourceStyles: projectQuickEditSourceStyles(styles, buildReviewTimeMap(6, [])),
    annotationEffects: {
      lane: {
        enabled: true,
        instances: [],
        textClips: [
          {
            ...createReviewAnnotationTextClip('screen', 'Animated title', 1, 4, 0),
            attachment: 'viewport',
            loop: { preset: 'pulse', amount: 0.6, period: 0.9 },
          },
        ],
      },
      segments: buildReviewTimeMap(6, []),
      snapshots: [],
    },
  };
  const leftHeader = { width: 320, height: 24 } as ImageBitmap;
  const rightHeader = { width: 320, height: 24 } as ImageBitmap;
  const styleResources = {
    backgrounds: new Map<string, ImageBitmap>(),
    headers: new Map(
      styles.map((style, index) => [
        reviewPreviewHeaderKeyForAppearance(
          styled,
          resolveQuickEditSourceStyleAppearance(styled, style),
          dimensions
        )!,
        index === 0 ? leftHeader : rightHeader,
      ])
    ),
  };
  const before = g.base.transition;
  const after = { ...before, blend: reviewCutTransitionAt(2, [before.blend.plan])! };
  const { transition: _transition, ...ordinary } = g.input;
  const input = {
    ...ordinary,
    scene: styled,
    annotations: null,
    styleResources,
    geometry: reviewPresentedGeometry(styled, dimensions, 0.5),
  };
  const leftBitmap = { close: vi.fn() };
  const paintText = vi
    .spyOn(annotationText, 'drawReviewAnnotationText')
    .mockImplementation(() => {});
  try {
    const frame = await g.f.owner.renderPresentation(input);
    if (frame) frame.release();
    io.render.mockClear().mockResolvedValueOnce(g.f.bitmap).mockResolvedValueOnce(leftBitmap);
    expect(await g.f.owner.prepareFixedCutSide({ ...input, transition: before })).toBe(true);
    expect(await g.f.owner.prepareFixedCutSide({ ...input, transition: after })).toBe(true);
    expect(paintText).not.toHaveBeenCalled();
    const flatten = (layers: readonly GpuPreviewLayer[]): GpuPreviewLayer[] =>
      layers.flatMap((layer) => [
        layer,
        ...('kind' in layer.source && layer.source.kind === 'group'
          ? flatten(layer.source.layers)
          : []),
      ]);
    expect(
      io.render.mock.calls.map(
        ([request]) =>
          flatten(request.layers).find((layer) => layer.cache?.key === 'header')?.source
      )
    ).toEqual([rightHeader, leftHeader]);
    const incoming = g.f.owner.borrowFixedCutSide({
      ...input,
      transition: before,
      resultTime: 1.8,
    });
    const outgoing = g.f.owner.borrowFixedCutSide({ ...input, transition: after, resultTime: 2 });
    try {
      expect(incoming?.bitmap).toBe(g.f.bitmap);
      expect(outgoing?.bitmap).toBe(leftBitmap);
      if (!incoming) throw new Error('Expected the fixed side');
      const live = await g.f.owner.renderPresentation({
        ...input,
        geometry: reviewPresentedGeometry(styled, dimensions, 1.8),
        transition: before,
        fixedCutSide: incoming,
      });
      if (!live) throw new Error('Expected the live dissolve');
      live.release();
      const layers = flatten(g.present.mock.lastCall![0].layers);
      const reconstructed = layers.find(
        ({ source }) =>
          'kind' in source &&
          source.kind === 'group' &&
          source.layers[0]?.source === incoming.bitmap
      )?.source;
      if (!reconstructed || !('kind' in reconstructed) || reconstructed.kind !== 'group')
        throw new Error('Expected the fixed side and current text in one group');
      expect(reconstructed.layers).toHaveLength(2);
      expect(reconstructed.layers[1]!.source).not.toBe(incoming.bitmap);
      expect(
        g.f.owner.borrowFixedCutSide({
          ...input,
          transition: before,
          resultTime: 1.8,
          styleResources: { ...styleResources, headers: new Map() },
        })
      ).toBeUndefined();
      expect(
        g.f.owner.borrowFixedCutSide({
          ...input,
          transition: after,
          resultTime: 2,
          scene: { ...styled },
        })
      ).toBeUndefined();
      g.f.owner.releaseScene();
      expect(g.f.bitmap.close).not.toHaveBeenCalled();
      expect(leftBitmap.close).not.toHaveBeenCalled();
    } finally {
      incoming?.release();
      outgoing?.release();
    }
    expect(g.f.bitmap.close).toHaveBeenCalledOnce();
    expect(leftBitmap.close).toHaveBeenCalledOnce();
  } finally {
    paintText.mockRestore();
    g.f.owner.dispose();
  }
});

it('keeps a completed dissolve endpoint alive for both overlapping readers through scene retirement', async () => {
  const g = await glAnnotatedPresentationFixture({ start: 0, end: 6 }, true, 3);
  const input = { ...g.input, transition: g.base.transition };
  const cloneFixedSample = vi.spyOn(g.base.transition.frames.right, 'toVideoFrame');
  g.gates[0]!.resolve();
  const releases: Array<() => void> = [];
  try {
    const warm = await g.f.owner.renderPresentation(input);
    if (warm) warm.release();
    const launch = () => {
      const fixedCutSide = g.f.owner.borrowFixedCutSide({ ...input, resultTime: 1.8 });
      if (!fixedCutSide) throw new Error('Expected the fixed endpoint lease');
      releases.push(fixedCutSide.release);
      return g.f.owner.renderPresentation({ ...input, fixedCutSide });
    };
    const first = launch();
    await g.entered[1]!.promise;
    const second = launch();
    const outcomes = Promise.allSettled([first, second]);
    await Promise.race([g.entered[2]!.promise, second.catch(() => undefined)]);
    const simultaneousDraws = g.present.mock.calls.length;
    g.f.owner.releaseScene();
    g.gates.slice(1).forEach((gate) => gate.resolve());
    expect((await outcomes).every((outcome) => outcome.status === 'rejected')).toBe(true);
    expect(simultaneousDraws).toBe(3);
    expect(cloneFixedSample).toHaveBeenCalledOnce();
    expect(g.f.owner.borrowFixedCutSide({ ...input, resultTime: 1.8 })).toBeUndefined();
    expect(g.f.bitmap.close).not.toHaveBeenCalled();
    releases.shift()!();
    expect(g.f.bitmap.close).not.toHaveBeenCalled();
    releases.shift()!();
    expect(g.f.bitmap.close).toHaveBeenCalledOnce();
  } finally {
    g.gates.forEach((gate) => gate.resolve());
    releases.forEach((release) => release());
    g.f.owner.dispose();
  }
});

it('draws the independently owned dissolve graph when its optional fixed snapshot cannot fit', async () => {
  const g = await glAnnotatedPresentationFixture({ start: 0, end: 6 }, true);
  g.input.scene.annotationEffects!.lane.textClips = [
    createReviewAnnotationTextClip('screen', 'Animated title', 1, 4, 0),
  ];
  const paintText = vi.spyOn(preparedText, 'preparedReviewTextLayer');
  const paintCanvasText = vi
    .spyOn(annotationText, 'drawReviewAnnotationText')
    .mockImplementation(() => {});
  const bytes = vi.mocked(g.f.resources.bytes);
  const reserve = bytes.getMockImplementation()!;
  bytes.mockImplementation((role, bytes) => {
    if (role === 'preview-gpu-annotation-endpoint') throw new PreviewRenderResourceError();
    return reserve(role, bytes);
  });
  g.gates[0]!.resolve();
  try {
    const frame = await g.f.owner.renderPresentation({ ...g.input, transition: g.base.transition });
    expect(frame && frame.outputKind).toBe('gpu-surface');
    if (frame) frame.release();
    expect(io.render).not.toHaveBeenCalled();
    expect(g.packets).toHaveLength(2);
    expect(g.packets.every(({ close }) => close.mock.calls.length === 1)).toBe(true);
    expect(paintText.mock.calls.map(([request]) => request.time)).toEqual([1.8, 1.8]);
  } finally {
    paintText.mockRestore();
    paintCanvasText.mockRestore();
    g.f.owner.dispose();
  }
});

it('overlaps two annotated video-only dissolves with one owned annotation batch per frame', async () => {
  const g = await glAnnotatedPresentationFixture({ start: 0, end: 6 }, true);
  const input = {
    ...g.input,
    transition: {
      ...g.base.transition,
      blend: {
        ...g.base.transition.blend,
        plan: { ...g.base.transition.blend.plan, scope: 'video' as const },
      },
    },
    videoDissolveRaster: g.input.scene.source,
  };
  try {
    const first = g.f.owner.renderPresentation(input);
    await g.entered[0]!.promise;
    const second = g.f.owner.renderPresentation(input);
    const secondReady = second.catch((error: unknown) => error);
    await Promise.race([g.entered[1]!.promise, secondReady]);
    const activeDraws = g.present.mock.calls.length;
    const borrowedBatches = g.packets.filter(({ close }) => close.mock.calls.length === 0).length;
    g.gates.forEach((gate) => gate.resolve());
    const outcomes = await Promise.allSettled([first, second]);
    const frames = outcomes.flatMap((outcome) =>
      outcome.status === 'fulfilled' && outcome.value ? [outcome.value] : []
    );
    frames.forEach((rendered) => rendered.release());
    expect(activeDraws).toBe(2);
    expect(borrowedBatches).toBe(2);
    expect(frames.map((rendered) => rendered.bufferedPlayback)).toEqual([true, true]);
    expect(g.packets).toHaveLength(2);
    expect(g.packets.every(({ close }) => close.mock.calls.length === 1)).toBe(true);
  } finally {
    g.gates.forEach((gate) => gate.resolve());
    g.f.owner.dispose();
  }
});

it('overlaps two single-batch GL presentation frames and a single-batch GL frame with a normal sibling', async () => {
  const g = await glAnnotatedPresentationFixture({ start: 0, end: 2 }, true);
  try {
    const first = g.f.owner.renderPresentation(g.input);
    await g.entered[0]!.promise;
    const second = g.f.owner.renderPresentation(g.input);
    const secondResult = second.then(
      (value) => value,
      (error: unknown) => error
    );
    await Promise.race([g.entered[1]!.promise, secondResult]);
    expect(g.present).toHaveBeenCalledTimes(2);
    expect(g.packets).toHaveLength(2);
    g.gates[0]!.resolve();
    g.gates[1]!.resolve();
    const out1 = await first;
    const out2 = await second;
    expect(out1 && out1.bufferedPlayback).toBe(true);
    expect(out2 && out2.bufferedPlayback).toBe(true);
    if (out1) out1.release();
    if (out2) out2.release();
    expect(g.packets.every((packet) => packet.close.mock.calls.length === 1)).toBe(true);
  } finally {
    g.f.owner.dispose();
  }

  const sibling = await glAnnotatedPresentationFixture({ start: 2, end: 4 });
  try {
    const first = sibling.f.owner.renderPresentation(sibling.input);
    await sibling.entered[0]!.promise;
    const { transition: _transition, ...normalInput } = sibling.input;
    const second = sibling.f.owner.renderPresentation(normalInput);
    const secondResult = second.then(
      (value) => value,
      (error: unknown) => error
    );
    await Promise.race([sibling.entered[1]!.promise, secondResult]);
    expect(sibling.present).toHaveBeenCalledTimes(2);
    sibling.gates[0]!.resolve();
    sibling.gates[1]!.resolve();
    const out1 = await first;
    const out2 = await second;
    if (out1) out1.release();
    if (out2) out2.release();
  } finally {
    sibling.f.owner.dispose();
  }
});

it('overlaps two draws when their second annotation input already has independent pixels', async () => {
  const g = await glAnnotatedPresentationFixture({ start: 0, end: 6 }, true);
  const resident = borrowedAnnotations('content');
  const fixed = await resident.annotations.prepareGpu(
    g.input.transition.blend.plan.seam,
    { content: { width: 1, height: 1 }, viewport: { width: 1, height: 1 } },
    30,
    g.input.signal
  );
  const borrowReadyCutGpu = vi.fn(() => ({
    ...fixed,
    independent: true,
    release: fixed.retain().release,
  }));
  const input = {
    ...g.input,
    annotationOverlap: 'borrow-ready-input' as const,
    annotations: { ...g.annotations, borrowReadyCutGpu },
  };
  try {
    const first = g.f.owner.renderPresentation(input);
    await g.entered[0]!.promise;
    const second = g.f.owner.renderPresentation(input);
    const settled = Promise.allSettled([first, second]);
    await Promise.race([g.entered[1]!.promise, second.catch(() => undefined)]);
    const draws = g.present.mock.calls.length;
    const unresolvedBatches = g.packets.length;
    fixed.release();
    const survivedRetirement = !resident.bitmaps[0]!.close.mock.calls.length;
    g.gates.forEach((gate) => gate.resolve());
    for (const result of await settled)
      if (result.status === 'fulfilled' && result.value) result.value.release();
    expect(draws).toBe(2);
    expect(unresolvedBatches).toBe(2);
    expect(borrowReadyCutGpu).toHaveBeenCalledTimes(2);
    expect(survivedRetirement).toBe(true);
    expect(resident.bitmaps[0]!.close).toHaveBeenCalledOnce();
  } finally {
    g.gates.forEach((gate) => gate.resolve());
    fixed.release();
    g.f.owner.dispose();
  }
});

it('rejects overlap for two-batch GL, dissolve, non-playing, bitmap, and distinct owners', async () => {
  const twoBatch = await glAnnotatedPresentationFixture({ start: 0, end: 6 });
  try {
    const input = { ...twoBatch.input, annotationOverlap: 'borrow-ready-input' as const };
    const first = twoBatch.f.owner.renderPresentation(input);
    await twoBatch.entered[0]!.promise;
    const second = twoBatch.f.owner.renderPresentation(input);
    twoBatch.gates[0]!.resolve();
    twoBatch.gates[1]!.resolve();
    await expect(second).rejects.toThrow('overlap');
    const out = await first;
    if (out) out.release();
  } finally {
    twoBatch.f.owner.dispose();
  }

  const single = await glAnnotatedPresentationFixture({ start: 0, end: 2 });
  try {
    const first = single.f.owner.renderPresentation(single.input);
    await single.entered[0]!.promise;
    await expect(
      single.f.owner.renderPresentation({
        ...single.input,
        transition: single.base.transition,
      })
    ).rejects.toThrow('overlap');
    await expect(
      single.f.owner.renderPresentation({ ...single.input, playback: false })
    ).rejects.toThrow('overlap');
    await expect(
      single.f.owner.render({
        ...single.input,
        context: single.f.context as unknown as CanvasRenderingContext2D,
      })
    ).rejects.toThrow('overlap');
    await expect(
      single.f.owner.renderPresentation({
        ...single.input,
        annotations: { ...single.annotations },
      })
    ).rejects.toThrow('overlap');
    single.gates[0]!.resolve();
    const out = await first;
    if (out) out.release();
  } finally {
    single.f.owner.dispose();
  }
});

it('shares one annotated GL batch per standalone frame across both endpoints and both live slots', async () => {
  const g = await glAnnotatedPresentationFixture({ start: 0, end: 6 });
  const input = {
    ...g.input,
    transition: {
      ...g.input.transition,
      blend: {
        ...g.input.transition.blend,
        plan: { ...g.input.transition.blend.plan, sourceSplit: 2 },
      },
    },
    annotationOverlap: 'one-required-batch' as const,
  };
  try {
    const first = g.f.owner.renderPresentation(input);
    await g.entered[0]!.promise;
    const second = g.f.owner.renderPresentation(input);
    await Promise.race([g.entered[1]!.promise, second.catch(() => undefined)]);
    expect(g.packets).toHaveLength(2);
    expect(g.packets.every((packet) => !packet.close.mock.calls.length)).toBe(true);
    g.gates.forEach((gate) => gate.resolve());
    ((await first) || undefined)?.release();
    ((await second) || undefined)?.release();
    expect(g.packets.every((packet) => packet.close.mock.calls.length === 1)).toBe(true);
  } finally {
    g.gates.forEach((gate) => gate.resolve());
    g.f.owner.dispose();
  }
});

it.each(['abort', 'device'] as const)(
  'settles both overlapping single-batch GL presentation frames and releases borrows on %s',
  async (outcome) => {
    const g = await glAnnotatedPresentationFixture({ start: 0, end: 2 });
    const controller = new AbortController();
    try {
      const first = g.f.owner.renderPresentation({ ...g.input, signal: controller.signal });
      await g.entered[0]!.promise;
      const second = g.f.owner.renderPresentation(g.input);
      const secondObserved = second.then(
        (value) => value,
        (error: unknown) => error
      );
      await Promise.race([g.entered[1]!.promise, secondObserved]);
      expect(g.present).toHaveBeenCalledTimes(2);
      if (outcome === 'abort') {
        controller.abort();
        g.gates[0]!.reject(new DOMException('Aborted', 'AbortError'));
        await expect(first).rejects.toMatchObject({ name: 'AbortError' });
        expect(g.packets[0]!.close).toHaveBeenCalledOnce();
        expect(g.packets[1]!.close).not.toHaveBeenCalled();
        g.gates[1]!.resolve();
        const out2 = await second;
        expect(out2).toBeTruthy();
        if (out2) out2.release();
        expect(g.packets[1]!.close).toHaveBeenCalledOnce();
      } else {
        g.gates[0]!.reject(new GpuPreviewDeviceError('Device lost'));
        await expect(first).resolves.toBe(false);
        expect(g.f.owner.fallbackReason).toBe('device-failed');
        g.gates[1]!.reject(new DOMException('Aborted', 'AbortError'));
        await expect(second).resolves.toBe(false);
        expect(g.packets[0]!.close).toHaveBeenCalledOnce();
        expect(g.packets[1]!.close).toHaveBeenCalledOnce();
      }
    } finally {
      g.f.owner.dispose();
    }
  }
);

it('keeps future boundary pipeline preparation from canceling active annotation warm speculation', async () => {
  const f = fixture();
  const preparePipelines = vi.fn<NonNullable<GpuPreviewRenderer['preparePipelines']>>(
    async () => {}
  );
  io.create.mockResolvedValue({
    render: io.render,
    dispose: io.dispose,
    allocatedBytes: 0,
    preparePipelines,
  });
  const prepareGpu = vi.fn(async () => ({
    independent: true,
    entries: [],
    release: vi.fn(),
    retain: () => ({ release: vi.fn() }),
  }));
  const annotations: NonNullable<Parameters<typeof f.owner.render>[0]['annotations']> = {
    ...borrowedAnnotations().annotations,
    maximumInFlight: 2,
    describe: vi.fn(() => []),
    prepareGpu: prepareGpu as unknown as NonNullable<
      Parameters<typeof f.owner.render>[0]['annotations']
    >['prepareGpu'],
    warmUpcomingGpu: vi.fn(),
    cancelWarm: vi.fn(),
    dispose: vi.fn(),
  };
  try {
    await f.owner.prepareBoundaryPipelines({
      ...f.input,
      geometry: reviewPresentedGeometry(scene, dimensions, 5),
      annotations,
    });
    expect(prepareGpu).toHaveBeenCalledOnce();
    expect((prepareGpu.mock.calls[0] as unknown[])[5]).toEqual({ advanceClock: false });
  } finally {
    f.owner.dispose();
  }
});

function collectFilteredLayers(layers: readonly GpuPreviewLayer[]): GpuPreviewLayer[] {
  const found: GpuPreviewLayer[] = [];
  const seen = new Set<object>();
  const visit = (items: readonly GpuPreviewLayer[]) => {
    for (const layer of items) {
      if (layer.imageFilters) found.push(layer);
      if ('kind' in layer.source && layer.source.kind === 'group' && !seen.has(layer.source)) {
        seen.add(layer.source);
        visit(layer.source.layers);
      }
    }
  };
  visit(layers);
  return found;
}

it('identifies the retained fixed side of a live GL transition', async () => {
  const f = fixture();
  const base = await dissolveInput(f);
  const selection = createGlTransitionSelection('BowTie')!;
  const { color: _color, ...timing } = base.transition.blend.plan;
  const glPlan = { ...timing, type: 'gl' as const, selection, easing: 'LINEAR' as const };
  const sharpenScene: PreviewScene = {
    ...scene,
    sourceFilters: { version: 1, filters: [createSourceImageFilter('sharpen', 's')] },
  };
  const requests: Parameters<GpuPreviewRenderer['render']>[0][] = [];
  const present = vi.fn(async (request: Parameters<GpuPreviewRenderer['render']>[0]) => {
    requests.push(request);
  });
  io.create.mockResolvedValue({
    render: io.render,
    dispose: io.dispose,
    allocatedBytes: 0,
    createSurface: () => ({ canvas: {} as HTMLCanvasElement, present, dispose: vi.fn() }),
  });
  const acquireOutput = () => {
    const canvas = {} as HTMLCanvasElement;
    return { canvas, surface: { canvas, present, dispose: vi.fn() }, release: vi.fn() };
  };
  try {
    const glInput = {
      ...base,
      scene: sharpenScene,
      geometry: reviewPresentedGeometry(sharpenScene, dimensions, 1.8),
      transition: { ...base.transition, blend: { ...base.transition.blend, plan: glPlan } },
      acquireOutput,
      playback: true,
    };
    const out1 = await f.owner.renderPresentation(glInput);
    const out2 = await f.owner.renderPresentation(glInput);
    if (out1) out1.release();
    if (out2) out2.release();
    expect(requests).toHaveLength(2);
    const sideLayers = (req: Parameters<GpuPreviewRenderer['render']>[0]) => {
      const main = req.layers[0]!.source;
      if (!('kind' in main) || main.kind !== 'group') throw new Error('Expected GL group.');
      return [
        collectFilteredLayers([main.layers[0]!]),
        collectFilteredLayers([main.layers[1]!]),
      ] as const;
    };
    const [moving1, fixed1] = sideLayers(requests[0]!);
    const [moving2, fixed2] = sideLayers(requests[1]!);
    expect(moving1[0]?.imageFilters?.reuseToken).toBeUndefined();
    expect(moving2[0]?.imageFilters?.reuseToken).toBeUndefined();
    const token1 = fixed1[0]?.imageFilters?.reuseToken;
    const token2 = fixed2[0]?.imageFilters?.reuseToken;
    expect(typeof token1).toBe('object');
    expect(token1).not.toBeNull();
    expect(token2).toBe(token1);

    // Replacing the retained fixed sample mints a distinct token.
    const replacementRight = { ...base.transition.frames.right };
    const out3 = await f.owner.renderPresentation({
      ...glInput,
      transition: {
        ...glInput.transition,
        frames: { ...base.transition.frames, right: replacementRight },
      },
    });
    if (out3) out3.release();
    const [, fixed3] = sideLayers(requests[2]!);
    expect(fixed3[0]?.imageFilters?.reuseToken).toBeDefined();
    expect(fixed3[0]?.imageFilters?.reuseToken).not.toBe(token1);

    // After crossing the seam, side 0 (left) becomes fixed and side 1 (right) becomes moving.
    Object.assign(f.frame, { timestamp: 4_200_000 });
    const afterSeam = await f.owner.renderPresentation({
      ...glInput,
      sourceTime: 4.2,
      geometry: reviewPresentedGeometry(sharpenScene, dimensions, 2.2),
      transition: {
        ...glInput.transition,
        blend: { ...glInput.transition.blend, beforeSeam: false, incoming: 0.7 },
      },
    });
    if (afterSeam) afterSeam.release();
    const [fixedLeft, movingRight] = sideLayers(requests[3]!);
    expect(fixedLeft[0]?.imageFilters?.reuseToken).toBeDefined();
    expect(fixedLeft[0]?.imageFilters?.reuseToken).not.toBe(token1);
    expect(movingRight[0]?.imageFilters?.reuseToken).toBeUndefined();
  } finally {
    f.owner.dispose();
  }
});

it('excludes other render routes from fixed GL source reuse', async () => {
  const f = fixture();
  const base = await dissolveInput(f);
  const selection = createGlTransitionSelection('BowTie')!;
  const { color: _color, ...timing } = base.transition.blend.plan;
  const glPlan = { ...timing, type: 'gl' as const, selection, easing: 'LINEAR' as const };
  const fadePlan = { ...timing, type: 'fade-black' as const, color: '#000000' };
  const sharpenScene: PreviewScene = {
    ...scene,
    sourceFilters: { version: 1, filters: [createSourceImageFilter('sharpen', 's')] },
  };
  const presented: Parameters<GpuPreviewRenderer['render']>[0][] = [];
  const prepared: Parameters<NonNullable<GpuPreviewRenderer['preparePipelines']>>[0][] = [];
  const present = vi.fn(async (request: Parameters<GpuPreviewRenderer['render']>[0]) => {
    presented.push(request);
  });
  const preparePipelines = vi.fn(
    async (request: Parameters<NonNullable<GpuPreviewRenderer['preparePipelines']>>[0]) => {
      prepared.push(request);
    }
  );
  io.create.mockResolvedValue({
    render: io.render,
    dispose: io.dispose,
    allocatedBytes: 0,
    preparePipelines,
    createSurface: () => ({ canvas: {} as HTMLCanvasElement, present, dispose: vi.fn() }),
  });
  const acquireOutput = () => {
    const canvas = {} as HTMLCanvasElement;
    return { canvas, surface: { canvas, present, dispose: vi.fn() }, release: vi.fn() };
  };
  const samplingSpy = vi
    .spyOn(sourceSampling, 'prepareReviewExportSourceSampling')
    .mockResolvedValue(null);
  io.render.mockImplementation(
    async ({ output }) =>
      ({
        width: output.width,
        height: output.height,
        close: vi.fn(),
      }) as unknown as ImageBitmap
  );
  try {
    const glTransition = { ...base.transition, blend: { ...base.transition.blend, plan: glPlan } };
    const glBase = {
      ...base,
      scene: sharpenScene,
      geometry: reviewPresentedGeometry(sharpenScene, dimensions, 1.8),
      transition: glTransition,
    };
    await f.owner.render(glBase);
    expect(
      collectFilteredLayers(io.render.mock.calls[0]![0].layers).every(
        (layer) => layer.imageFilters?.reuseToken === undefined
      )
    ).toBe(true);

    await f.owner.prepareBoundaryPipelines(glBase);
    expect(
      collectFilteredLayers(prepared[0]!.layers).every(
        (layer) => layer.imageFilters?.reuseToken === undefined
      )
    ).toBe(true);

    const frameSize = { displayWidth: scene.source.width, displayHeight: scene.source.height };
    Object.assign(f.frame, frameSize);
    Object.assign(base.transition.frames.right.toVideoFrame(), frameSize);
    const exportOut = await f.owner.renderPresentation({
      ...glBase,
      acquireOutput,
      exportEnhancer: { withEnhancedRegion: vi.fn(), dispose: vi.fn() },
      sourceSample: { timestamp: 1.8, draw: vi.fn() },
    });
    if (exportOut) exportOut.release();
    const dissolveOut = await f.owner.renderPresentation({
      ...glBase,
      transition: base.transition,
      acquireOutput,
    });
    if (dissolveOut) dissolveOut.release();
    const fadeOut = await f.owner.renderPresentation({
      ...glBase,
      transition: { ...base.transition, blend: { ...base.transition.blend, plan: fadePlan } },
      acquireOutput,
    });
    if (fadeOut) fadeOut.release();
    const rendersBeforeAnnotation = io.render.mock.calls.length;
    const annotatedOut = await f.owner.renderPresentation({
      ...glBase,
      annotations: borrowedAnnotations().annotations,
      acquireOutput,
    });
    expect(io.render.mock.calls.length).toBeGreaterThan(rendersBeforeAnnotation);
    if (annotatedOut) annotatedOut.release();

    expect(presented).toHaveLength(4);
    for (const req of presented) {
      expect(
        collectFilteredLayers(req.layers).every(
          (layer) => layer.imageFilters?.reuseToken === undefined
        )
      ).toBe(true);
    }
  } finally {
    samplingSpy.mockRestore();
    f.owner.dispose();
  }
});

it('forwards static-program reuse only for live playback presentation without transitions or export', async () => {
  const f = fixture();
  const base = await dissolveInput(f);
  const { color: _color, ...timing } = base.transition.blend.plan;
  const fadePlan = { ...timing, type: 'fade-black' as const, color: '#000000' };
  const filterScene: PreviewScene = {
    ...scene,
    sourceFilters: {
      version: 1,
      filters: [createSourceImageFilter('blur', 'b'), createSourceImageFilter('bloom', 'bl')],
    },
  };
  const presented: Parameters<GpuPreviewRenderer['render']>[0][] = [];
  const prepared: Parameters<NonNullable<GpuPreviewRenderer['preparePipelines']>>[0][] = [];
  const present = vi.fn(async (request: Parameters<GpuPreviewRenderer['render']>[0]) => {
    presented.push(request);
  });
  const preparePipelines = vi.fn(
    async (request: Parameters<NonNullable<GpuPreviewRenderer['preparePipelines']>>[0]) => {
      prepared.push(request);
    }
  );
  io.create.mockResolvedValue({
    render: io.render,
    dispose: io.dispose,
    allocatedBytes: 0,
    preparePipelines,
    createSurface: () => ({ canvas: {} as HTMLCanvasElement, present, dispose: vi.fn() }),
  });
  const acquireOutput = () => {
    const canvas = {} as HTMLCanvasElement;
    return { canvas, surface: { canvas, present, dispose: vi.fn() }, release: vi.fn() };
  };
  const samplingSpy = vi
    .spyOn(sourceSampling, 'prepareReviewExportSourceSampling')
    .mockResolvedValue(null);
  const token = Object.freeze({});
  try {
    const liveInput = {
      ...f.input,
      scene: filterScene,
      geometry: reviewPresentedGeometry(filterScene, dimensions, 1.8),
      freezeSampleIdentity: token,
      acquireOutput,
      playback: true,
    };
    const liveOut = await f.owner.renderPresentation(liveInput);
    if (liveOut) liveOut.release();
    const liveFiltered = collectFilteredLayers(presented[0]!.layers);
    expect(liveFiltered).toHaveLength(1);
    expect(liveFiltered[0]?.imageFilters?.reuseToken).toBe(token);
    expect(liveFiltered[0]?.imageFilters?.reuseMode).toBe('static-program');

    const pausedOut = await f.owner.renderPresentation({ ...liveInput, playback: false });
    if (pausedOut) pausedOut.release();
    const noTokenOut = await f.owner.renderPresentation({
      ...liveInput,
      freezeSampleIdentity: undefined,
    });
    if (noTokenOut) noTokenOut.release();
    Object.assign(f.frame, {
      displayWidth: scene.source.width,
      displayHeight: scene.source.height,
    });
    const exportOut = await f.owner.renderPresentation({
      ...liveInput,
      exportEnhancer: { withEnhancedRegion: vi.fn(), dispose: vi.fn() },
      sourceSample: { timestamp: 1.8, draw: vi.fn() },
    });
    if (exportOut) exportOut.release();
    const fadeOut = await f.owner.renderPresentation({
      ...liveInput,
      transition: { ...base.transition, blend: { ...base.transition.blend, plan: fadePlan } },
    });
    if (fadeOut) fadeOut.release();

    for (const req of presented.slice(1)) {
      const filtered = collectFilteredLayers(req.layers);
      expect(filtered.every((layer) => layer.imageFilters?.reuseToken === undefined)).toBe(true);
      expect(filtered.every((layer) => layer.imageFilters?.reuseMode === undefined)).toBe(true);
    }

    await f.owner.render({
      ...f.input,
      scene: filterScene,
      geometry: reviewPresentedGeometry(filterScene, dimensions, 1.8),
      freezeSampleIdentity: token,
    });
    expect(
      collectFilteredLayers(io.render.mock.calls[0]![0].layers).every(
        (layer) => layer.imageFilters?.reuseToken === undefined
      )
    ).toBe(true);

    await f.owner.prepareBoundaryPipelines({
      ...f.input,
      scene: filterScene,
      geometry: reviewPresentedGeometry(filterScene, dimensions, 1.8),
      freezeSampleIdentity: token,
    });
    expect(
      collectFilteredLayers(prepared[0]!.layers).every(
        (layer) => layer.imageFilters?.reuseToken === undefined
      )
    ).toBe(true);
  } finally {
    samplingSpy.mockRestore();
    f.owner.dispose();
  }
});

it.each(['sepia', 'bloom'] as const)(
  'prepares the %s program on a clean paused frame before a later source style',
  async (kind) => {
    const f = fixture(1, true);
    const canvas = {} as HTMLCanvasElement;
    const surface = { canvas, present: vi.fn(async () => {}), dispose: vi.fn() };
    const compilation = Promise.withResolvers<void>();
    const prepareSourceImageFilterPipeline = vi.fn(
      (_includeBloom?: boolean) => compilation.promise
    );
    io.create.mockResolvedValue({
      render: io.render,
      dispose: io.dispose,
      allocatedBytes: 0,
      createSurface: () => surface,
      prepareSourceImageFilterPipeline,
    });
    const present = async (scene: PreviewScene) => {
      const frame = await f.owner.renderPresentation({
        ...f.input,
        scene,
        sourceTime: 0,
        geometry: reviewPresentedGeometry(scene, dimensions, 0),
        playback: false,
        acquireOutput: () => ({ canvas, surface, release: vi.fn() }),
      });
      expect(frame).not.toBe(false);
      if (frame) frame.release();
    };
    try {
      await present({
        ...scene,
        sourceFilters: { version: 1, filters: [createSourceImageFilter('color', 'neutral')] },
      });
      expect(prepareSourceImageFilterPipeline).not.toHaveBeenCalled();
      const style = createQuickEditSourceStyle({
        id: 'later',
        inherit: { background: true, windowHeader: true },
        placement: {
          start: 2,
          end: 4,
          visualAnchor: anchorReviewVisualSource({ start: 2, end: 4 }),
        },
        appearance: {
          sourceFilters: { version: 1, filters: [createSourceImageFilter(kind, kind)] },
        },
      })!;
      const edited = {
        ...scene,
        sourceStyles: projectQuickEditSourceStyles([style], buildReviewTimeMap(10, [])),
      };
      await present(edited);
      await present(edited);
      expect(prepareSourceImageFilterPipeline).toHaveBeenCalledOnce();
      expect(prepareSourceImageFilterPipeline).toHaveBeenCalledWith(kind === 'bloom');
      expect(surface.present).toHaveBeenCalledTimes(3);
    } finally {
      compilation.resolve();
      f.owner.dispose();
    }
  }
);

it('leaves source-program compilation to the declared consumer on managed Gallery preview', async () => {
  const f = fixture(1, true, true);
  const canvas = {} as HTMLCanvasElement;
  const surface = { canvas, present: vi.fn(async () => {}), dispose: vi.fn() };
  const compilation = Promise.withResolvers<void>();
  const prepareSourceImageFilterPipeline = vi.fn(() => compilation.promise);
  io.create.mockResolvedValue({
    render: io.render,
    dispose: io.dispose,
    allocatedBytes: 0,
    createSurface: () => surface,
    prepareSourceImageFilterPipeline,
  });
  const styled = {
    ...scene,
    sourceFilters: { version: 1 as const, filters: [createSourceImageFilter('bloom', 'bloom')] },
  };
  const controller = new AbortController();
  try {
    const frame = await f.owner.renderPresentation({
      ...f.input,
      scene: styled,
      geometry: reviewPresentedGeometry(styled, dimensions, 0),
      acquireOutput: () => ({ canvas, surface, release: vi.fn() }),
    });
    expect(frame).not.toBe(false);
    if (frame) frame.release();
    expect(prepareSourceImageFilterPipeline).not.toHaveBeenCalled();
    const pending = f.owner.prepareSourceFilterPrograms(true, controller.signal);
    expect(prepareSourceImageFilterPipeline).toHaveBeenCalledExactlyOnceWith(
      true,
      expect.any(AbortSignal)
    );
    controller.abort();
    compilation.resolve();
    await expect(pending).resolves.toBe(false);
    expect(f.owner.prepareSourceFilterPrograms(true, controller.signal)).toBeUndefined();
  } finally {
    compilation.resolve();
    f.owner.dispose();
  }
});

it('warms a reachable future border after publishing the clean frame, without waiting for compilation', async () => {
  const f = fixture(1, true);
  const canvas = {} as HTMLCanvasElement;
  const surface = { canvas, present: vi.fn(async () => {}), dispose: vi.fn() };
  const warmBorderPipeline = vi.fn();
  io.create.mockResolvedValue({
    render: io.render,
    dispose: io.dispose,
    allocatedBytes: 0,
    createSurface: () => surface,
    warmBorderPipeline,
  });
  const present = async (scene: PreviewScene) => {
    const frame = await f.owner.renderPresentation({
      ...f.input,
      scene,
      sourceTime: 0,
      geometry: reviewPresentedGeometry(scene, dimensions, 0),
      playback: false,
      acquireOutput: () => ({ canvas, surface, release: vi.fn() }),
    });
    expect(frame).not.toBe(false);
    if (frame) frame.release();
  };
  const later = {
    ...createQuickEditZoomRegion({ id: 'later', at: 2, duration: 4 }),
    border: { ...createQuickEditBorder(), style: 'dashed' as const },
  };
  try {
    await present({ ...scene, zoomRegions: [{ ...later, dormant: true }] });
    await present({
      ...scene,
      zoomRegions: [{ ...later, border: { ...later.border, style: 'dotted' } }],
    });
    expect(warmBorderPipeline).not.toHaveBeenCalled();
    const edited = { ...scene, zoomRegions: [later] };
    await present(edited);
    await present(edited);
    expect(warmBorderPipeline).toHaveBeenCalledOnce();
    expect(surface.present).toHaveBeenCalledTimes(4);
    expect(surface.present.mock.invocationCallOrder[2]).toBeLessThan(
      warmBorderPipeline.mock.invocationCallOrder[0]!
    );
  } finally {
    f.owner.dispose();
  }
});

it('warms the direct camera pipeline after presenting a frame before the camera appears', async () => {
  const f = fixture(1, true);
  const canvas = {} as HTMLCanvasElement;
  const surface = { canvas, present: vi.fn(async () => {}), dispose: vi.fn() };
  const warmMaskedVideoPipeline = vi.fn();
  io.create.mockResolvedValue({
    render: io.render,
    dispose: io.dispose,
    allocatedBytes: 0,
    createSurface: () => surface,
    warmMaskedVideoPipeline,
  });
  const webcam = createQuickEditWebcam('camera', scene.source, dimensions.canonical);
  const present = async (scene: PreviewScene) => {
    const frame = await f.owner.renderPresentation({
      ...f.input,
      scene,
      sourceTime: 0,
      geometry: reviewPresentedGeometry(scene, dimensions, 0),
      playback: false,
      acquireOutput: () => ({ canvas, surface, release: vi.fn() }),
    });
    if (!frame) throw new Error('Expected a presented frame');
    frame.release();
  };
  try {
    await present({ ...scene, webcam: { ...webcam, enabled: false } });
    await present({ ...scene, webcam: { ...webcam, mirrored: true } });
    expect(warmMaskedVideoPipeline).not.toHaveBeenCalled();
    const hidden = {
      ...scene,
      webcam: { ...webcam, mirrored: false, hiddenRanges: [{ id: 'opening', start: 0, end: 2 }] },
    };
    await present(hidden);
    await present(hidden);
    expect(warmMaskedVideoPipeline).toHaveBeenCalledOnce();
    expect(surface.present.mock.invocationCallOrder[2]).toBeLessThan(
      warmMaskedVideoPipeline.mock.invocationCallOrder[0]!
    );
  } finally {
    f.owner.dispose();
  }
});

it.each(['magnify cue', 'future depth of field'] as const)(
  'warms raster effects once after first surface present for %s',
  async (feature) => {
    const magnifyScene: PreviewScene = {
      ...scene,
      clicks: [
        {
          settings: { ...REVIEW_CLICK_DEFAULT, effect: 'magnify', magnification: 1.6 },
          point: { x: 0.5, y: 0.5 },
          anchor: 1.70925,
          start: 1.25925,
          end: 2.0,
        },
      ],
    };
    const futureDepth = feature === 'future depth of field';
    const warmScene: PreviewScene = futureDepth
      ? {
          ...scene,
          zoomRegions: [
            {
              ...createQuickEditZoomRegion({ id: 'later-depth', at: 4, duration: 3 }),
              depthOfField: {
                enabled: true,
                mode: 'area',
                x: 0.5,
                y: 0.5,
                width: 0.3,
                softness: 0.2,
                strength: 0.5,
              },
            },
          ],
        }
      : magnifyScene;
    const presentGate = Promise.withResolvers<void>();
    const present = vi.fn(() => presentGate.promise);
    const warmRasterEffectsPipeline = vi.fn();
    const createSurface = vi.fn((canvas: HTMLCanvasElement) => ({
      canvas,
      present,
      dispose: vi.fn(),
    }));
    const f = fixture();
    io.create.mockResolvedValue({
      render: io.render,
      dispose: io.dispose,
      allocatedBytes: 0,
      createSurface,
      warmRasterEffectsPipeline,
    });
    const acquireOutput = vi.fn(
      (_size: { width: number; height: number }, provider: GpuPreviewRenderer) => {
        const canvas = {} as HTMLCanvasElement;
        return { canvas, surface: provider.createSurface!(canvas), release: vi.fn() };
      }
    );
    const optedIn = createReviewGpuPreview({
      resources: f.resources,
      reserve: f.resources.bytes.bind(null, 'gpu'),
      allowEarlyEffectsWarm: true,
      preparedScene: futureDepth,
    });
    try {
      const pending = optedIn.renderPresentation({
        ...f.input,
        scene: warmScene,
        geometry: reviewPresentedGeometry(warmScene, dimensions, 0),
        sourceTime: 0,
        acquireOutput,
        playback: true,
      });
      await vi.waitFor(() => expect(present).toHaveBeenCalledOnce());
      expect(warmRasterEffectsPipeline).not.toHaveBeenCalled();
      presentGate.resolve();
      const first = await pending;
      expect(first).not.toBe(false);
      if (first) first.release();
      expect(warmRasterEffectsPipeline).toHaveBeenCalledOnce();

      present.mockResolvedValue(undefined);
      const second = await optedIn.renderPresentation({
        ...f.input,
        scene: warmScene,
        geometry: reviewPresentedGeometry(warmScene, dimensions, 0.1),
        sourceTime: 0.1,
        acquireOutput,
        playback: true,
      });
      if (second) second.release();
      expect(warmRasterEffectsPipeline).toHaveBeenCalledOnce();
    } finally {
      optedIn.dispose();
      f.owner.dispose();
    }
  }
);

it('skips early raster-effects warm-up for generic, bitmap, export, and unreachable cues', async () => {
  const magnifyScene: PreviewScene = {
    ...scene,
    clicks: [
      {
        settings: { ...REVIEW_CLICK_DEFAULT, effect: 'magnify', magnification: 1.6 },
        point: { x: 0.5, y: 0.5 },
        anchor: 1.70925,
        start: 1.25925,
        end: 2.0,
      },
    ],
  };
  const present = vi.fn(async () => undefined);
  const warmRasterEffectsPipeline = vi.fn();
  const preparePipelines = vi.fn(async () => {});
  const createSurface = vi.fn((canvas: HTMLCanvasElement) => ({
    canvas,
    present,
    dispose: vi.fn(),
  }));
  const f = fixture();
  io.create.mockResolvedValue({
    render: io.render,
    dispose: io.dispose,
    allocatedBytes: 0,
    createSurface,
    preparePipelines,
    warmRasterEffectsPipeline,
  });
  const acquireOutput = vi.fn(
    (_size: { width: number; height: number }, provider: GpuPreviewRenderer) => {
      const canvas = {} as HTMLCanvasElement;
      return { canvas, surface: provider.createSurface!(canvas), release: vi.fn() };
    }
  );
  const generic = createReviewGpuPreview({
    resources: f.resources,
    reserve: f.resources.bytes.bind(null, 'gpu'),
  });
  const optedIn = createReviewGpuPreview({
    resources: f.resources,
    reserve: f.resources.bytes.bind(null, 'gpu'),
    allowEarlyEffectsWarm: true,
  });
  const samplingSpy = vi
    .spyOn(sourceSampling, 'prepareReviewExportSourceSampling')
    .mockResolvedValue(null);
  try {
    const genericOut = await generic.renderPresentation({
      ...f.input,
      scene: magnifyScene,
      geometry: reviewPresentedGeometry(magnifyScene, dimensions, 0),
      sourceTime: 0,
      acquireOutput,
    });
    if (genericOut) genericOut.release();

    await optedIn.render({
      ...f.input,
      scene: magnifyScene,
      geometry: reviewPresentedGeometry(magnifyScene, dimensions, 0),
      sourceTime: 0,
    });
    await optedIn.prepareBoundaryPipelines({
      ...f.input,
      scene: magnifyScene,
      geometry: reviewPresentedGeometry(magnifyScene, dimensions, 0),
      sourceTime: 0,
    });
    Object.assign(f.frame, {
      displayWidth: scene.source.width,
      displayHeight: scene.source.height,
    });
    const exportOut = await optedIn.renderPresentation({
      ...f.input,
      scene: magnifyScene,
      geometry: reviewPresentedGeometry(magnifyScene, dimensions, 0),
      sourceTime: 0,
      acquireOutput,
      exportEnhancer: { withEnhancedRegion: vi.fn(), dispose: vi.fn() },
      sourceSample: { timestamp: 0, draw: vi.fn() },
    });
    if (exportOut) exportOut.release();

    const excludedClicks: PreviewScene['clicks'] = [
      {
        settings: { ...REVIEW_CLICK_DEFAULT, effect: 'ripple', magnification: 1.6 },
        point: { x: 0.5, y: 0.5 },
        anchor: 1.5,
        start: 1.0,
        end: 2.0,
      },
      {
        settings: { ...REVIEW_CLICK_DEFAULT, effect: 'magnify', magnification: 1 },
        point: { x: 0.5, y: 0.5 },
        anchor: 1.5,
        start: 1.0,
        end: 2.0,
      },
      {
        settings: { ...REVIEW_CLICK_DEFAULT, effect: 'magnify', magnification: 1.6 },
        point: { x: 0.5, y: 0.5 },
        anchor: 1.5,
        start: 1.5,
        end: 1.5,
      },
      {
        settings: { ...REVIEW_CLICK_DEFAULT, effect: 'magnify', magnification: 1.6 },
        point: { x: 0.5, y: 0.5 },
        anchor: 1.5,
        start: 1.0,
        end: 2.0,
        gesture: { path: [{ time: 1.0, x: 0.5, y: 0.5 }] },
      },
    ];
    for (const click of excludedClicks) {
      const excluded: PreviewScene = { ...scene, clicks: [click] };
      const out = await optedIn.renderPresentation({
        ...f.input,
        scene: excluded,
        geometry: reviewPresentedGeometry(excluded, dimensions, 0),
        sourceTime: 0,
        acquireOutput,
      });
      if (out) out.release();
    }
    expect(warmRasterEffectsPipeline).not.toHaveBeenCalled();
  } finally {
    samplingSpy.mockRestore();
    generic.dispose();
    optedIn.dispose();
    f.owner.dispose();
  }
});

it('warms a newly authored area lens on the same GPU without preparing an annotation frame for it', async () => {
  const f = fixture();
  const warmRasterEffectsPipeline = vi.fn();
  const present = vi.fn(async () => {});
  const createSurface = vi.fn((canvas: HTMLCanvasElement) => ({
    canvas,
    present,
    dispose: vi.fn(),
  }));
  io.create.mockResolvedValue({
    render: io.render,
    dispose: io.dispose,
    allocatedBytes: 0,
    createSurface,
    warmRasterEffectsPipeline,
  });
  const acquireOutput = (_size: typeof dimensions.backing, provider: GpuPreviewRenderer) => {
    const canvas = {} as HTMLCanvasElement;
    return { canvas, surface: provider.createSurface!(canvas), release: vi.fn() };
  };
  const owner = createReviewGpuPreview({
    resources: f.resources,
    reserve: f.resources.bytes.bind(null, 'gpu'),
    preparedScene: true,
    allowEarlyEffectsWarm: true,
  });
  const annotated: PreviewScene = {
    ...scene,
    annotationEffects: {
      lane: { enabled: true, instances: [] },
      snapshots: [],
      segments: [],
    },
  };
  const spotlight = { ...createQuickEditSpotlight(), effect: 'magnify' as const };
  const lens = {
    ...createQuickEditZoomRegion({ id: 'later-lens', at: 4, duration: 3 }),
    spotlight,
  };
  const withLens = { ...annotated, zoomRegions: [lens] };
  const prepareGpu = vi.fn(async (_time: number) => ({
    independent: true,
    entries: [],
    release: vi.fn(),
    retain: () => ({ release: vi.fn() }),
  }));
  const annotations = {
    ...borrowedAnnotations().annotations,
    prepareGpu,
    maximumInFlight: 2 as const,
  };
  const renderBeforeLens = async (scene: PreviewScene) => {
    const output = await owner.renderPresentation({
      ...f.input,
      scene,
      geometry: reviewPresentedGeometry(scene, dimensions, 0),
      sourceTime: 0,
      acquireOutput,
      playback: true,
      annotations,
    });
    expect(output).not.toBe(false);
    if (output) output.release();
  };
  try {
    await renderBeforeLens(annotated);
    expect(warmRasterEffectsPipeline).not.toHaveBeenCalled();
    await renderBeforeLens(withLens);
    await renderBeforeLens(withLens);
    expect(warmRasterEffectsPipeline).toHaveBeenCalledExactlyOnceWith('alpha-mask');
    expect(io.create).toHaveBeenCalledOnce();
    expect(prepareGpu.mock.calls.map(([time]) => time)).toEqual([0, 0, 0]);
  } finally {
    owner.dispose();
    f.owner.dispose();
  }
});

it('uses typed GPU Spotlight only for Gallery playback and keeps paused and bitmap masks stock', async () => {
  const f = fixture();
  const present = vi.fn(async (_request: { layers: readonly GpuPreviewLayer[] }) => {});
  const createSurface = vi.fn(() => ({
    canvas: {} as HTMLCanvasElement,
    present,
    dispose: vi.fn(),
  }));
  io.create.mockResolvedValue({
    render: io.render,
    createSurface,
    dispose: io.dispose,
    allocatedBytes: 0,
  });
  const zoom = {
    ...createQuickEditZoomRegion({ id: 'spot', at: 0, duration: 4 }),
    transform: { scale: 1, centerX: 0.5, centerY: 0.5 },
    spotlight: {
      effect: 'dim' as const,
      area: { x: 0.2, y: 0.2, width: 0.4, height: 0.4 },
      strength: 0.6,
      blur: 0,
      roundness: 8,
      reveal: 'fade' as const,
      exitReveal: 'fade' as const,
    },
  };
  const spotlightScene: PreviewScene = { ...scene, zoomRegions: [zoom] };
  const spotlightGeometry = reviewPresentedGeometry(spotlightScene, dimensions, 2);
  vi.stubGlobal(
    'Path2D',
    class {
      moveTo() {}
      lineTo() {}
      closePath() {}
    }
  );
  f.allocate.mockImplementation((_role: string, size: { width: number; height: number }) => ({
    canvas: { ...size },
    context: {
      ...f.canvasContext(),
      resetTransform: vi.fn(),
      getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4),
        width: w,
        height: h,
      })),
      createImageData: vi.fn((w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4),
        width: w,
        height: h,
      })),
      putImageData: vi.fn(),
    },
    release: f.released,
  }));
  const acquireOutput = vi.fn(() => ({
    canvas: {} as HTMLCanvasElement,
    surface: { canvas: {} as HTMLCanvasElement, present, dispose: vi.fn() },
    release: vi.fn(),
  }));
  const findSpotlightLayers = (layers: readonly GpuPreviewLayer[]): GpuPreviewLayer[] => {
    const found: GpuPreviewLayer[] = [];
    for (const entry of layers) {
      if (entry.cache?.key.startsWith('spotlight:')) found.push(entry);
      if ('kind' in entry.source && entry.source.kind === 'group')
        found.push(...findSpotlightLayers(entry.source.layers));
    }
    return found;
  };
  try {
    const playing = await f.owner.renderPresentation({
      ...f.input,
      scene: spotlightScene,
      geometry: spotlightGeometry,
      acquireOutput,
      playback: true,
    });
    expect(playing).not.toBe(false);
    if (playing) playing.release();
    const playingReq = present.mock.calls[0]![0];
    const playingSpotlights = findSpotlightLayers(playingReq.layers);
    expect(playingSpotlights).toHaveLength(1);
    expect('kind' in playingSpotlights[0]!.source && playingSpotlights[0]!.source.kind).toBe(
      'spotlight-dim'
    );
    expect(playingSpotlights[0]!.cache?.key).toMatch(/:gpu-dim$/);

    const paused = await f.owner.renderPresentation({
      ...f.input,
      scene: spotlightScene,
      geometry: spotlightGeometry,
      acquireOutput,
      playback: false,
    });
    expect(paused).not.toBe(false);
    if (paused) paused.release();
    const pausedReq = present.mock.calls[1]![0];
    const pausedSpotlights = findSpotlightLayers(pausedReq.layers);
    expect(pausedSpotlights).toHaveLength(1);
    expect('kind' in pausedSpotlights[0]!.source).toBe(false);
    expect(pausedSpotlights[0]!.cache?.key).toMatch(/:dim$/);
    expect(pausedSpotlights[0]!.cache?.key).not.toBe(playingSpotlights[0]!.cache?.key);

    await f.owner.render({
      ...f.input,
      scene: spotlightScene,
      geometry: spotlightGeometry,
    });
    const bitmapReq = io.render.mock.calls[0]![0] as { layers: readonly GpuPreviewLayer[] };
    const bitmapSpotlights = findSpotlightLayers(bitmapReq.layers);
    expect(bitmapSpotlights).toHaveLength(1);
    expect('kind' in bitmapSpotlights[0]!.source).toBe(false);
    expect(bitmapSpotlights[0]!.cache?.key).toBe(pausedSpotlights[0]!.cache?.key);
  } finally {
    vi.unstubAllGlobals();
    f.owner.dispose();
  }
});

it('switches GPU style at exact boundaries and scopes frozen filter reuse tokens', async () => {
  const f = fixture();
  const baseFilter = {
    version: 1 as const,
    filters: [createSourceImageFilter('blur', 'base-blur')],
  };
  const styleFilter = {
    version: 1 as const,
    filters: [createSourceImageFilter('sepia', 'style-sepia')],
  };
  const segments = buildReviewTimeMap(10, []);
  const style = createQuickEditSourceStyle({
    id: 'gpu-style',
    placement: { start: 2, end: 4, visualAnchor: anchorReviewVisualSource({ start: 2, end: 4 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'image',
        assetId: 'asset:style',
        imageFit: 'cover',
        layout: { padding: 40, cornerRadius: 12 },
      },
      sourceFilters: styleFilter,
    },
  })!;
  const styledScene: PreviewScene = {
    ...scene,
    background: {
      enabled: true,
      type: 'image',
      assetId: 'asset:base',
      imageFit: 'cover',
      layout: { padding: 8, cornerRadius: 4 },
    },
    windowHeader: { ...DEFAULT_WINDOW_HEADER, style: 'macos', title: 'Base' },
    sourceFilters: baseFilter,
    sourceStyles: projectQuickEditSourceStyles([style], segments),
  };
  const baseImage = { width: 320, height: 180 } as ImageBitmap;
  const styleImage = { width: 160, height: 90 } as ImageBitmap;
  const baseHeader = { width: 320, height: 24 } as ImageBitmap;
  const presented: Parameters<GpuPreviewRenderer['render']>[0][] = [];
  const present = vi.fn(async (request: Parameters<GpuPreviewRenderer['render']>[0]) => {
    presented.push(request);
  });
  io.create.mockResolvedValue({
    render: io.render,
    dispose: io.dispose,
    allocatedBytes: 0,
    createSurface: () => ({ canvas: {} as HTMLCanvasElement, present, dispose: vi.fn() }),
  });
  const acquireOutput = () => {
    const canvas = {} as HTMLCanvasElement;
    return { canvas, surface: { canvas, present, dispose: vi.fn() }, release: vi.fn() };
  };
  const findFiltered = (layers: readonly GpuPreviewLayer[]): GpuPreviewLayer[] =>
    layers.flatMap((layer) => [
      ...(layer.imageFilters ? [layer] : []),
      ...('kind' in layer.source && layer.source.kind === 'group'
        ? findFiltered(layer.source.layers)
        : []),
    ]);
  const findHeader = (layers: readonly GpuPreviewLayer[]): GpuPreviewLayer[] =>
    layers.flatMap((layer) => [
      ...(layer.cache?.key === 'header' ? [layer] : []),
      ...('kind' in layer.source && layer.source.kind === 'group'
        ? findHeader(layer.source.layers)
        : []),
    ]);
  const freezeToken = Object.freeze({});
  const styleResources = {
    backgrounds: new Map<string, ImageBitmap>([
      ['asset:base', baseImage],
      ['asset:style', styleImage],
    ]),
    headers: new Map<string, ImageBitmap>(),
  };
  try {
    for (const time of [1.9, 2, 3, 4]) {
      const resolved =
        time >= 2 && time < 4
          ? {
              ...styledScene,
              background: resolveQuickEditSourceStyleAppearance(styledScene, style).background,
              windowHeader: undefined,
              sourceFilters: style.sourceFilters,
            }
          : styledScene;
      const out = await f.owner.renderPresentation({
        ...f.input,
        scene: styledScene,
        geometry: reviewPresentedGeometry(resolved, dimensions, time),
        image: baseImage,
        header: baseHeader,
        styleResources,
        freezeSampleIdentity: freezeToken,
        acquireOutput,
        playback: true,
      });
      expect(out).not.toBe(false);
      if (out) out.release();
    }
    const filtered = presented.map((req) => findFiltered(req.layers)[0]!);
    expect(style.sourceFilters).toBeDefined();
    expect(filtered[0]!.imageFilters?.stack).toBe(baseFilter);
    expect(filtered[1]!.imageFilters?.stack).toBe(style.sourceFilters);
    expect(filtered[2]!.imageFilters?.stack).toBe(style.sourceFilters);
    expect(filtered[2]!.imageFilters?.stack).toBe(filtered[1]!.imageFilters?.stack);
    expect(filtered[1]!.imageFilters?.stack).not.toBe(baseFilter);
    expect(filtered[3]!.imageFilters?.stack).toBe(baseFilter);

    // Same frozen PTS across a style boundary gets distinct reuse tokens, while repeated ticks
    // inside one style share the token.
    expect(filtered[0]!.imageFilters?.reuseMode).toBe('static-program');
    expect(filtered[1]!.imageFilters?.reuseMode).toBe('static-program');
    expect(filtered[1]!.imageFilters?.reuseToken).not.toBe(filtered[0]!.imageFilters?.reuseToken);
    expect(filtered[2]!.imageFilters?.reuseToken).toBe(filtered[1]!.imageFilters?.reuseToken);
    expect(filtered[3]!.imageFilters?.reuseToken).toBe(filtered[0]!.imageFilters?.reuseToken);

    // Header appears on base frames (1.9, 4.0) and is absent inside the style slice (2.0, 3.0).
    expect(findHeader(presented[0]!.layers)).toHaveLength(1);
    expect(findHeader(presented[1]!.layers)).toHaveLength(0);
    expect(findHeader(presented[2]!.layers)).toHaveLength(0);
    expect(findHeader(presented[3]!.layers)).toHaveLength(1);

    // Painter received baseImage at 1.9, styleImage at 2.0 (reused at 3.0), and baseImage again at 4.0.
    // fixture() shares f.input.painter.draw across created painters via vi.fn(painter.draw),
    // so read the shared spy once.
    const drawnImages = f.input.painter.draw.mock.calls.map(([, paint]) => paint.image);
    expect(drawnImages).toEqual([baseImage, styleImage, baseImage]);
    expect(drawnImages[0]).toBe(baseImage);
    expect(drawnImages[1]).toBe(styleImage);
    expect(drawnImages[2]).toBe(baseImage);
  } finally {
    f.owner.dispose();
  }
});

it('renders distinct styled endpoints on both sides of a GPU GL scene transition', async () => {
  const f = fixture();
  const segments = buildReviewTimeMap(10, []);
  const styleFilter = {
    version: 1 as const,
    filters: [createSourceImageFilter('monochrome', 'right-mono')],
  };
  const style = createQuickEditSourceStyle({
    id: 'gpu-right-style',
    placement: { start: 2, end: 6, visualAnchor: anchorReviewVisualSource({ start: 2, end: 6 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'solid',
        color: '#224466ff',
        layout: { padding: 60, cornerRadius: 16 },
      },
      sourceFilters: styleFilter,
    },
  })!;
  const styledScene: PreviewScene = {
    ...scene,
    background: {
      enabled: true,
      type: 'solid',
      color: '#111111ff',
      layout: { padding: 8, cornerRadius: 4 },
    },
    windowHeader: { ...DEFAULT_WINDOW_HEADER, style: 'macos', title: 'Base' },
    sourceStyles: projectQuickEditSourceStyles([style], segments),
  };
  const blend = reviewCutTransitionAt(1.8, [
    {
      id: 'gl-join',
      type: 'gl',
      selection: createGlTransitionSelection('BowTie')!,
      easing: 'LINEAR',
      seam: 2,
      before: 1,
      after: 1,
      left: { start: 0, end: 2 },
      right: { start: 4, end: 8 },
    },
  ])!;
  const rightFrame = {
    timestamp: 4_000_000,
    close: vi.fn(),
  } as unknown as VideoFrame;
  const leftSample = { timestamp: 1.8, draw: vi.fn(), close: vi.fn(), toVideoFrame: () => f.frame };
  const rightSample = {
    timestamp: 4,
    draw: vi.fn(),
    close: vi.fn(),
    toVideoFrame: () => rightFrame,
  };
  const baseHeader = { width: 320, height: 24 } as ImageBitmap;
  try {
    const rendered = await f.owner.render({
      ...f.input,
      scene: styledScene,
      geometry: reviewPresentedGeometry(styledScene, dimensions, 1.8),
      sourceTime: 1.8,
      header: baseHeader,
      transition: {
        blend,
        frames: { left: leftSample, right: rightSample },
      },
    });
    expect(rendered).toBe(true);
    const request = io.render.mock.calls[0]![0] as { layers: readonly GpuPreviewLayer[] };
    const glGroup = request.layers[0]!.source;
    if (!('kind' in glGroup && glGroup.kind === 'group')) throw new Error('Expected GL group');
    expect(glGroup.composition?.kind).toBe('gl-transition');
    expect(glGroup.layers).toHaveLength(2);
    const leftEndpoint = glGroup.layers[0]!.source;
    const rightEndpoint = glGroup.layers[1]!.source;
    if (
      !('kind' in leftEndpoint && leftEndpoint.kind === 'group') ||
      !('kind' in rightEndpoint && rightEndpoint.kind === 'group')
    )
      throw new Error('Expected endpoint groups');
    const findLayers = (layers: readonly GpuPreviewLayer[]): GpuPreviewLayer[] =>
      layers.flatMap((layer) => [
        layer,
        ...('kind' in layer.source && layer.source.kind === 'group'
          ? findLayers(layer.source.layers)
          : []),
      ]);
    const leftAll = findLayers(leftEndpoint.layers);
    const rightAll = findLayers(rightEndpoint.layers);
    // Left endpoint (1.8) has base header and no filter; right endpoint (2.0) has no header and styleFilter.
    expect(leftAll.some((layer) => layer.cache?.key === 'header')).toBe(true);
    expect(rightAll.some((layer) => layer.cache?.key === 'header')).toBe(false);
    expect(leftAll.some((layer) => layer.imageFilters !== undefined)).toBe(false);
    expect(style.sourceFilters).toBeDefined();
    const rightFiltered = rightAll.find((layer) => layer.imageFilters);
    expect(rightFiltered?.imageFilters?.stack).toBe(style.sourceFilters);
    // Right endpoint evaluates its source filters at the right endpoint's resultTime (2.0), not left's (1.8).
    expect(rightFiltered?.imageFilters?.projectTime).toBe(2);
    // Right endpoint has heavier padding, so its video layer rect is narrower than left endpoint's.
    const leftVideo = leftAll.find((layer) => layer.source === f.frame)!;
    const rightVideo = rightAll.find((layer) => layer.source === rightFrame)!;
    expect(rightVideo.rect.width).toBeLessThan(leftVideo.rect.width);
  } finally {
    f.owner.dispose();
  }
});

it('renders distinct Magnify-backed local headers on GPU scene transition endpoints', async () => {
  const f = fixture();
  const segments = buildReviewTimeMap(10, []);
  const style = createQuickEditSourceStyle({
    id: 'gpu-header-style',
    placement: { start: 1, end: 6, visualAnchor: anchorReviewVisualSource({ start: 1, end: 6 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'solid',
        color: '#224466ff',
        layout: { padding: 24, cornerRadius: 8 },
      },
      windowHeader: { ...DEFAULT_WINDOW_HEADER, style: 'macos', title: 'Local' },
    },
  })!;
  const styledScene: PreviewScene = {
    ...scene,
    sourceStyles: projectQuickEditSourceStyles([style], segments),
  };
  const magnifyScene: PreviewScene = {
    ...styledScene,
    clicks: [
      {
        settings: { ...REVIEW_CLICK_DEFAULT, effect: 'magnify', magnification: 1.6 },
        point: { x: 0.5, y: 0.5 },
        anchor: 2.0,
        start: 1.8,
        end: 2.4,
      },
    ],
  };
  const styleAppearance = resolveQuickEditSourceStyleAppearance(styledScene, style);
  const leftHeaderKey = reviewPreviewHeaderKeyForAppearance(
    styledScene,
    styleAppearance,
    dimensions
  )!;
  const rightHeaderKey = reviewPreviewHeaderKeyForAppearance(
    magnifyScene,
    styleAppearance,
    dimensions
  )!;
  expect(rightHeaderKey).not.toBe(leftHeaderKey);

  const leftHeaderBitmap = { width: 320, height: 24 } as ImageBitmap;
  const rightHeaderBitmap = { width: 512, height: 38 } as ImageBitmap;
  const styleResources = {
    backgrounds: new Map<string, ImageBitmap>(),
    headers: new Map<string, ImageBitmap>([
      [leftHeaderKey, leftHeaderBitmap],
      [rightHeaderKey, rightHeaderBitmap],
    ]),
  };
  const blend = reviewCutTransitionAt(1.8, [
    {
      id: 'gl-magnify-join',
      type: 'gl',
      selection: createGlTransitionSelection('BowTie')!,
      easing: 'LINEAR',
      seam: 2,
      before: 1,
      after: 1,
      left: { start: 0, end: 2 },
      right: { start: 4, end: 8 },
    },
  ])!;
  Object.assign(f.frame, { timestamp: 1_800_000 });
  const rightFrame = { timestamp: 4_000_000, close: vi.fn() } as unknown as VideoFrame;
  const leftSample = { timestamp: 1.8, draw: vi.fn(), close: vi.fn(), toVideoFrame: () => f.frame };
  const rightSample = {
    timestamp: 4,
    draw: vi.fn(),
    close: vi.fn(),
    toVideoFrame: () => rightFrame,
  };
  const sceneAt = vi.fn(async (_resultTime: number, sourceTime: number) =>
    sourceTime >= 4 ? magnifyScene : styledScene
  );
  try {
    const rendered = await f.owner.render({
      ...f.input,
      scene: styledScene,
      geometry: reviewPresentedGeometry(styledScene, dimensions, 1.8),
      sourceTime: 1.8,
      styleResources,
      sceneAt,
      transition: { blend, frames: { left: leftSample, right: rightSample } },
    });
    expect(rendered).toBe(true);
    const request = io.render.mock.calls[0]![0] as { layers: readonly GpuPreviewLayer[] };
    const glGroup = request.layers[0]!.source;
    if (!('kind' in glGroup && glGroup.kind === 'group')) throw new Error('Expected GL group');
    const [leftLayer, rightLayer] = glGroup.layers;
    if (
      !('kind' in leftLayer!.source && leftLayer!.source.kind === 'group') ||
      !('kind' in rightLayer!.source && rightLayer!.source.kind === 'group')
    )
      throw new Error('Expected endpoint groups');
    const findLayers = (layers: readonly GpuPreviewLayer[]): GpuPreviewLayer[] =>
      layers.flatMap((layer) => [
        layer,
        ...('kind' in layer.source && layer.source.kind === 'group'
          ? findLayers(layer.source.layers)
          : []),
      ]);
    const leftHeader = findLayers(leftLayer!.source.layers).find(
      (layer) => layer.source === leftHeaderBitmap
    );
    const rightHeader = findLayers(rightLayer!.source.layers).find(
      (layer) => layer.source === rightHeaderBitmap
    );
    expect(leftHeader).toBeDefined();
    expect(rightHeader).toBeDefined();
    expect(leftHeader!.cache?.key).not.toBe(rightHeader!.cache?.key);
  } finally {
    f.owner.dispose();
  }
});

it('uses decoded source timestamps for GPU transition sides and history', async () => {
  const f = fixture();
  const segments = buildReviewTimeMap(10, []);
  const style = createQuickEditSourceStyle({
    id: 'gpu-sample-clock-style',
    placement: { start: 0, end: 6, visualAnchor: anchorReviewVisualSource({ start: 0, end: 6 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'solid',
        color: '#224466ff',
        layout: { padding: 24, cornerRadius: 8 },
      },
      windowHeader: { ...DEFAULT_WINDOW_HEADER, style: 'macos', title: 'Local' },
    },
  })!;
  const styledScene: PreviewScene = {
    ...scene,
    windowHeader: { ...DEFAULT_WINDOW_HEADER, style: 'macos', title: 'Base' },
    sourceStyles: projectQuickEditSourceStyles([style], segments),
  };
  const magnifyScene: PreviewScene = {
    ...styledScene,
    clicks: [
      {
        settings: { ...REVIEW_CLICK_DEFAULT, effect: 'magnify', magnification: 1.6 },
        point: { x: 0.5, y: 0.5 },
        anchor: 1.2,
        start: 1.0,
        end: 1.6,
      },
    ],
  };
  const styleAppearance = resolveQuickEditSourceStyleAppearance(styledScene, style);
  const plainStyleHeaderKey = reviewPreviewHeaderKeyForAppearance(
    styledScene,
    styleAppearance,
    dimensions
  )!;
  const magnifyStyleHeaderKey = reviewPreviewHeaderKeyForAppearance(
    magnifyScene,
    styleAppearance,
    dimensions
  )!;
  expect(magnifyStyleHeaderKey).not.toBe(plainStyleHeaderKey);

  const baseHeader = { width: 320, height: 24 } as ImageBitmap;
  const plainStyleHeader = { width: 320, height: 26 } as ImageBitmap;
  const magnifyStyleHeader = { width: 512, height: 38 } as ImageBitmap;
  const styleResources = {
    backgrounds: new Map<string, ImageBitmap>(),
    headers: new Map<string, ImageBitmap>([
      [plainStyleHeaderKey, plainStyleHeader],
      [magnifyStyleHeaderKey, magnifyStyleHeader],
    ]),
  };
  const findLayers = (layers: readonly GpuPreviewLayer[]): GpuPreviewLayer[] =>
    layers.flatMap((layer) => [
      layer,
      ...('kind' in layer.source && layer.source.kind === 'group'
        ? findLayers(layer.source.layers)
        : []),
    ]);
  const readEndpoints = (callIndex: number) => {
    const request = io.render.mock.calls[callIndex]![0] as { layers: readonly GpuPreviewLayer[] };
    const glGroup = request.layers[0]!.source;
    if (!('kind' in glGroup && glGroup.kind === 'group')) throw new Error('Expected GL group');
    const [leftLayer, rightLayer] = glGroup.layers;
    if (
      !('kind' in leftLayer!.source && leftLayer!.source.kind === 'group') ||
      !('kind' in rightLayer!.source && rightLayer!.source.kind === 'group')
    )
      throw new Error('Expected endpoint groups');
    return [findLayers(leftLayer!.source.layers), findLayers(rightLayer!.source.layers)] as const;
  };

  // Real WebM PTS 1.001 truncates to 1_000_999 us (1.000999 s) on native VideoFrame.
  const truncatedUs = Math.trunc(1.001 * 1e6);
  expect(truncatedUs / 1e6).toBe(1.000999);
  Object.assign(f.frame, { timestamp: truncatedUs });

  try {
    // 1) After seam, right range starts at exact half-open 1.001: authoritative sourceSample (1.001)
    // is admitted instead of falling back to rightSample (1.05) or reading history at 1.000999.
    const afterSeamBlend = reviewCutTransitionAt(1.2, [
      {
        id: 'gl-after-seam-clock',
        type: 'gl',
        selection: createGlTransitionSelection('BowTie')!,
        easing: 'LINEAR',
        seam: 1,
        before: 0.5,
        after: 0.5,
        left: { start: 0, end: 1 },
        right: { start: 1.001, end: 5 },
      },
    ])!;
    const leftRetainedAfter = { timestamp: 950_000, close: vi.fn() } as unknown as VideoFrame;
    const rightRetainedAfter = { timestamp: 1_050_000, close: vi.fn() } as unknown as VideoFrame;
    const leftSampleAfter = {
      timestamp: 0.95,
      draw: vi.fn(),
      close: vi.fn(),
      toVideoFrame: () => leftRetainedAfter,
    };
    const rightSampleAfter = {
      timestamp: 1.05,
      draw: vi.fn(),
      close: vi.fn(),
      toVideoFrame: () => rightRetainedAfter,
    };
    const afterSceneAt = vi.fn(async (_resultTime: number, sourceTime: number) =>
      sourceTime >= 1.001 && sourceTime < 1.05 ? magnifyScene : styledScene
    );
    expect(
      await f.owner.render({
        ...f.input,
        scene: styledScene,
        geometry: reviewPresentedGeometry(styledScene, dimensions, 1.2),
        sourceTime: 1.001,
        sourceSample: { timestamp: 1.001, draw: vi.fn() },
        header: baseHeader,
        styleResources,
        sceneAt: afterSceneAt,
        transition: {
          blend: afterSeamBlend,
          frames: { left: leftSampleAfter, right: rightSampleAfter },
        },
      })
    ).toBe(true);
    expect(afterSceneAt.mock.calls.map(([, sourceTime]) => sourceTime)).toEqual([0.95, 1.001]);
    const [afterLeft, afterRight] = readEndpoints(0);
    expect(afterLeft.some((layer) => layer.source === leftRetainedAfter)).toBe(true);
    expect(afterRight.some((layer) => layer.source === f.frame)).toBe(true);
    expect(afterRight.some((layer) => layer.source === rightRetainedAfter)).toBe(false);
    expect(afterLeft.some((layer) => layer.source === plainStyleHeader)).toBe(true);
    expect(afterRight.some((layer) => layer.source === magnifyStyleHeader)).toBe(true);
    expect(afterRight.some((layer) => layer.source === baseHeader)).toBe(false);

    // 2) Before seam, left range ends at exact half-open 1.001: authoritative sourceSample (1.001)
    // is excluded so GPU uses leftSample (0.99) and never reads a third history at 1.000999.
    const beforeSeamBlend = reviewCutTransitionAt(0.8, [
      {
        id: 'gl-before-seam-clock',
        type: 'gl',
        selection: createGlTransitionSelection('BowTie')!,
        easing: 'LINEAR',
        seam: 1,
        before: 0.5,
        after: 0.5,
        left: { start: 0, end: 1.001 },
        right: { start: 4, end: 8 },
      },
    ])!;
    const leftRetainedBefore = { timestamp: 990_000, close: vi.fn() } as unknown as VideoFrame;
    const rightRetainedBefore = { timestamp: 4_000_000, close: vi.fn() } as unknown as VideoFrame;
    const leftSampleBefore = {
      timestamp: 0.99,
      draw: vi.fn(),
      close: vi.fn(),
      toVideoFrame: () => leftRetainedBefore,
    };
    const rightSampleBefore = {
      timestamp: 4,
      draw: vi.fn(),
      close: vi.fn(),
      toVideoFrame: () => rightRetainedBefore,
    };
    const beforeSceneAt = vi.fn(async (_resultTime: number, sourceTime: number) =>
      sourceTime === 0.99 ? magnifyScene : styledScene
    );
    expect(
      await f.owner.render({
        ...f.input,
        scene: styledScene,
        geometry: reviewPresentedGeometry(styledScene, dimensions, 0.8),
        sourceTime: 1.001,
        sourceSample: { timestamp: 1.001, draw: vi.fn() },
        header: baseHeader,
        styleResources,
        sceneAt: beforeSceneAt,
        transition: {
          blend: beforeSeamBlend,
          frames: { left: leftSampleBefore, right: rightSampleBefore },
        },
      })
    ).toBe(true);
    expect(beforeSceneAt.mock.calls.map(([, sourceTime]) => sourceTime)).toEqual([0.99, 4]);
    const [beforeLeft, beforeRight] = readEndpoints(1);
    expect(beforeLeft.some((layer) => layer.source === leftRetainedBefore)).toBe(true);
    expect(beforeLeft.some((layer) => layer.source === f.frame)).toBe(false);
    expect(beforeRight.some((layer) => layer.source === rightRetainedBefore)).toBe(true);
    expect(beforeLeft.some((layer) => layer.source === magnifyStyleHeader)).toBe(true);
    expect(beforeLeft.some((layer) => layer.source === baseHeader)).toBe(false);
    expect(beforeRight.some((layer) => layer.source === plainStyleHeader)).toBe(true);

    // 3) Direct callers without sourceSample retain native frame.timestamp / 1e6 fallback.
    const fallbackRejectedSceneAt = vi.fn(async (_resultTime: number, sourceTime: number) =>
      sourceTime >= 1.001 && sourceTime < 1.05 ? magnifyScene : styledScene
    );
    expect(
      await f.owner.render({
        ...f.input,
        scene: styledScene,
        geometry: reviewPresentedGeometry(styledScene, dimensions, 1.2),
        sourceTime: 1.000999,
        header: baseHeader,
        styleResources,
        sceneAt: fallbackRejectedSceneAt,
        transition: {
          blend: afterSeamBlend,
          frames: { left: leftSampleAfter, right: rightSampleAfter },
        },
      })
    ).toBe(true);
    expect(fallbackRejectedSceneAt.mock.calls.map(([, sourceTime]) => sourceTime)).toEqual([
      0.95, 1.05,
    ]);
    const [, fallbackRejectedRight] = readEndpoints(2);
    expect(fallbackRejectedRight.some((layer) => layer.source === rightRetainedAfter)).toBe(true);
    expect(fallbackRejectedRight.some((layer) => layer.source === plainStyleHeader)).toBe(true);

    Object.assign(f.frame, { timestamp: 1_001_000 });
    const fallbackAdmittedSceneAt = vi.fn(async (_resultTime: number, sourceTime: number) =>
      sourceTime >= 1.001 && sourceTime < 1.05 ? magnifyScene : styledScene
    );
    expect(
      await f.owner.render({
        ...f.input,
        scene: styledScene,
        geometry: reviewPresentedGeometry(styledScene, dimensions, 1.2),
        sourceTime: 1.001,
        header: baseHeader,
        styleResources,
        sceneAt: fallbackAdmittedSceneAt,
        transition: {
          blend: afterSeamBlend,
          frames: { left: leftSampleAfter, right: rightSampleAfter },
        },
      })
    ).toBe(true);
    expect(fallbackAdmittedSceneAt.mock.calls.map(([, sourceTime]) => sourceTime)).toEqual([
      0.95, 1.001,
    ]);
    const [, fallbackAdmittedRight] = readEndpoints(3);
    expect(fallbackAdmittedRight.some((layer) => layer.source === f.frame)).toBe(true);
    expect(fallbackAdmittedRight.some((layer) => layer.source === magnifyStyleHeader)).toBe(true);
    expect(fallbackAdmittedRight.some((layer) => layer.source === baseHeader)).toBe(false);
  } finally {
    f.owner.dispose();
  }
});

it('renders WebGPU style dissolve, fade-black, and GL transitions reusing one presented VideoFrame', async () => {
  const f = fixture(2, true);
  const present = vi.fn(async (_draw: Parameters<GpuPreviewRenderer['render']>[0]) => {});
  const canvas = {} as HTMLCanvasElement;
  const surface = { canvas, present, dispose: vi.fn() };
  io.create.mockResolvedValue({
    render: io.render,
    dispose: io.dispose,
    allocatedBytes: 0,
    createSurface: () => surface,
  });
  const paintText = vi
    .spyOn(annotationText, 'drawReviewAnnotationText')
    .mockImplementation(() => {});
  const segments = buildReviewTimeMap(10, []);
  const glSelection = createGlTransitionSelection('BowTie')!;
  const styleFilter = {
    version: 1 as const,
    filters: [createSourceImageFilter('blur', 'gpu-style-blur')],
  };
  const baseBg = {
    enabled: true as const,
    type: 'solid' as const,
    color: '#112233ff',
    layout: { padding: 12, cornerRadius: 8 },
  };
  const makeStyledScene = (
    enter: NonNullable<Parameters<typeof createQuickEditSourceStyle>[0]['enter']>
  ): PreviewScene => {
    const style = createQuickEditSourceStyle({
      id: 'gpu-edge-style',
      placement: { start: 2, end: 6, visualAnchor: anchorReviewVisualSource({ start: 2, end: 6 }) },
      appearance: {
        background: {
          enabled: true,
          type: 'solid',
          color: '#224466ff',
          layout: { padding: 64, cornerRadius: 16 },
        },
        sourceFilters: styleFilter,
      },
      enter,
    })!;
    return {
      ...scene,
      background: baseBg,
      sourceStyles: projectQuickEditSourceStyles([style], segments),
    };
  };
  const findLayers = (layers: readonly GpuPreviewLayer[]): GpuPreviewLayer[] =>
    layers.flatMap((layer) => [
      layer,
      ...('kind' in layer.source && layer.source.kind === 'group'
        ? findLayers(layer.source.layers)
        : []),
    ]);

  try {
    // 1. Dissolve: 2 endpoint groups, same VideoFrame, incoming opacity = progress.
    const dissolveScene = makeStyledScene({ type: 'dissolve', duration: 1 });
    expect(
      await f.owner.render({
        ...f.input,
        scene: dissolveScene,
        geometry: reviewPresentedGeometry(dissolveScene, dimensions, 2.25),
        sourceTime: 2.25,
      })
    ).toBe(true);
    const dissolveReq = io.render.mock.calls[0]![0] as { layers: readonly GpuPreviewLayer[] };
    const dissolveGroup = dissolveReq.layers[0]!.source;
    if (!('kind' in dissolveGroup && dissolveGroup.kind === 'group'))
      throw new Error('Expected dissolve group');
    expect(dissolveGroup.composition).toBeUndefined();
    expect(dissolveGroup.layers).toHaveLength(2);
    expect(dissolveGroup.layers[0]!.opacity).toBe(1);
    expect(dissolveGroup.layers[1]!.opacity).toBeCloseTo(0.25, 6);
    const [fromGroup, toGroup] = dissolveGroup.layers.map((l) => l.source);
    if (
      !('kind' in fromGroup! && fromGroup.kind === 'group') ||
      !('kind' in toGroup! && toGroup.kind === 'group')
    )
      throw new Error('Expected endpoint groups');
    const fromAll = findLayers(fromGroup.layers);
    const toAll = findLayers(toGroup.layers);
    expect(fromAll.find((l) => l.source === f.frame)?.imageFilters).toBeUndefined();
    expect(toAll.find((l) => l.source === f.frame)?.imageFilters?.stack).toEqual(styleFilter);

    // 2. GL: gl-transition composition with domain EASE_IN_OUT progress and deferred viewport text.
    const glScene: PreviewScene = {
      ...makeStyledScene({
        type: 'gl',
        duration: 1,
        selection: glSelection,
        easing: 'EASE_IN_OUT',
      }),
      annotationEffects: {
        lane: {
          enabled: true,
          instances: [],
          textClips: [createReviewAnnotationTextClip('title-1', 'Overlay', 0, 10, 0)],
        },
        snapshots: [],
        segments,
      },
    };
    expect(
      await f.owner.render({
        ...f.input,
        scene: glScene,
        geometry: reviewPresentedGeometry(glScene, dimensions, 2.25),
        sourceTime: 2.25,
      })
    ).toBe(true);
    const glReq = io.render.mock.calls[1]![0] as { layers: readonly GpuPreviewLayer[] };
    const glGroup = glReq.layers[0]!.source;
    if (!('kind' in glGroup && glGroup.kind === 'group')) throw new Error('Expected GL group');
    expect(glGroup.composition?.kind).toBe('gl-transition');
    if (glGroup.composition?.kind === 'gl-transition') {
      expect(glGroup.composition.selection).toEqual(glSelection);
      expect(glGroup.composition.progress).toBeCloseTo(0.0625, 5);
    }
    // Viewport annotation text is deferred above the GL group.
    expect(glReq.layers.length).toBeGreaterThan(1);
    expect(paintText).toHaveBeenCalledTimes(1);

    const working = { width: 160, height: 90 };
    const presentation = await f.owner.renderPresentation({
      ...f.input,
      scene: glScene,
      geometry: reviewPresentedGeometry(glScene, dimensions, 2.25),
      sourceTime: 2.25,
      playback: true,
      effectPixelLimit: working.width * working.height,
      acquireOutput: () => ({ canvas, surface, release: vi.fn() }),
    });
    if (!presentation) throw new Error('Expected complete style presentation');
    expect(presentation.bufferedPlayback).toBe(true);
    presentation.release();
    const liveGl = present.mock.calls[0]?.[0];
    expect(liveGl?.output).toEqual(dimensions.backing);
    expect(liveGl?.layers[0]?.source).toMatchObject({
      output: working,
      composition: glGroup.composition,
      layers: [{ source: { output: working } }, { source: { output: working } }],
    });
    expect(liveGl?.layers).toHaveLength(glReq.layers.length);

    // 3. Fade-black: switches appearance at midpoint and overlays style-fade fill inside main before finish layers.
    const fadeScene = makeStyledScene({ type: 'fade-black', duration: 1, color: '#223344' });
    expect(
      await f.owner.render({
        ...f.input,
        scene: fadeScene,
        geometry: reviewPresentedGeometry(fadeScene, dimensions, 2.25),
        sourceTime: 2.25,
      })
    ).toBe(true);
    const fadeBeforeReq = io.render.mock.calls[2]![0] as { layers: readonly GpuPreviewLayer[] };
    const fadeBeforeGroup = fadeBeforeReq.layers[0]!.source;
    if (!('kind' in fadeBeforeGroup && fadeBeforeGroup.kind === 'group'))
      throw new Error('Expected fade group');
    expect(fadeBeforeGroup.layers).toHaveLength(2);
    expect(
      findLayers(fadeBeforeGroup.layers).find((l) => l.source === f.frame)?.imageFilters
    ).toBeUndefined();

    expect(
      await f.owner.render({
        ...f.input,
        scene: fadeScene,
        geometry: reviewPresentedGeometry(fadeScene, dimensions, 2.75),
        sourceTime: 2.75,
      })
    ).toBe(true);
    const fadeAfterReq = io.render.mock.calls[3]![0] as { layers: readonly GpuPreviewLayer[] };
    const fadeAfterGroup = fadeAfterReq.layers[0]!.source;
    if (!('kind' in fadeAfterGroup && fadeAfterGroup.kind === 'group'))
      throw new Error('Expected fade group');
    expect(fadeAfterGroup.layers).toHaveLength(2);
    expect(
      findLayers(fadeAfterGroup.layers).find((l) => l.source === f.frame)?.imageFilters?.stack
    ).toEqual(styleFilter);
  } finally {
    paintText.mockRestore();
    f.owner.dispose();
  }
});

it('validates GPU annotation density across Style transition endpoints and respects Cut precedence', async () => {
  const f = fixture();
  const segments = buildReviewTimeMap(10, []);
  const baseBg = {
    enabled: true as const,
    type: 'solid' as const,
    color: '#112233ff',
    layout: { padding: 12, cornerRadius: 8 },
  };
  const diffPaddingStyle = createQuickEditSourceStyle({
    id: 'gpu-diff-pad',
    placement: { start: 2, end: 6, visualAnchor: anchorReviewVisualSource({ start: 2, end: 6 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'solid',
        color: '#224466ff',
        layout: { padding: 100, cornerRadius: 20 },
      },
    },
    enter: { type: 'dissolve', duration: 1 },
  })!;
  const samePaddingStyle = createQuickEditSourceStyle({
    id: 'gpu-same-pad',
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

  const makeAnnotations = () => {
    const densities: Array<{ width: number; height: number }> = [];
    const prepareGpu = vi.fn(
      async (_time: number, density: { content: { width: number; height: number } }) => {
        densities.push({ ...density.content });
        return {
          independent: true,
          entries: [],
          retain: () => ({ release: vi.fn() }),
          release: vi.fn(),
        };
      }
    );
    const annotations = {
      maximumInFlight: 2 as const,
      describe: vi.fn(() => []),
      prepareGpu,
      warmUpcomingGpu: vi.fn(),
      cancelWarm: vi.fn(),
      dispose: vi.fn(),
    } as unknown as NonNullable<Parameters<typeof f.owner.render>[0]['annotations']>;
    return { annotations, prepareGpu, densities };
  };

  try {
    // Different padding -> different density -> prepareGpu called TWICE with distinct densities.
    const diff = makeAnnotations();
    const diffScene: PreviewScene = {
      ...scene,
      background: baseBg,
      sourceStyles: projectQuickEditSourceStyles([diffPaddingStyle], segments),
    };
    expect(
      await f.owner.render({
        ...f.input,
        scene: diffScene,
        geometry: reviewPresentedGeometry(diffScene, dimensions, 2.25),
        sourceTime: 2.25,
        annotations: diff.annotations,
      })
    ).toBe(true);
    expect(diff.prepareGpu).toHaveBeenCalledTimes(2);
    expect(diff.densities[0]!.width).not.toBe(diff.densities[1]!.width);

    // Same padding -> identical density -> prepareGpu called ONCE (shared batch).
    const same = makeAnnotations();
    const sameScene: PreviewScene = {
      ...scene,
      background: baseBg,
      sourceStyles: projectQuickEditSourceStyles([samePaddingStyle], segments),
    };
    expect(
      await f.owner.render({
        ...f.input,
        scene: sameScene,
        geometry: reviewPresentedGeometry(sameScene, dimensions, 2.25),
        sourceTime: 2.25,
        annotations: same.annotations,
      })
    ).toBe(true);
    expect(same.prepareGpu).toHaveBeenCalledTimes(1);

    // Cut transition takes precedence over overlapping Style transition.
    const cutBlend = reviewCutTransitionAt(2.25, [
      {
        id: 'gpu-cut-precedence',
        type: 'dissolve',
        seam: 2.5,
        before: 0.5,
        after: 0.5,
        left: { start: 0, end: 2.5 },
        right: { start: 4, end: 8 },
      },
    ])!;
    Object.assign(f.frame, { timestamp: 2_250_000 });
    const rightFrame = { timestamp: 4_000_000, close: vi.fn() } as unknown as VideoFrame;
    const leftSample = {
      timestamp: 2.25,
      draw: vi.fn(),
      close: vi.fn(),
      toVideoFrame: () => f.frame,
    };
    const rightSample = {
      timestamp: 4,
      draw: vi.fn(),
      close: vi.fn(),
      toVideoFrame: () => rightFrame,
    };
    expect(
      await f.owner.render({
        ...f.input,
        scene: diffScene,
        geometry: reviewPresentedGeometry(diffScene, dimensions, 2.25),
        sourceTime: 2.25,
        transition: { blend: cutBlend, frames: { left: leftSample, right: rightSample } },
      })
    ).toBe(true);
    const cutReq = io.render.mock.calls.at(-1)![0] as { layers: readonly GpuPreviewLayer[] };
    const cutGroup = cutReq.layers[0]!.source;
    if (!('kind' in cutGroup && cutGroup.kind === 'group')) throw new Error('Expected Cut group');
    expect(cutGroup.layers).toHaveLength(2);
    expect(cutGroup.layers[1]!.opacity).toBeCloseTo(cutBlend.incoming, 6);
  } finally {
    f.owner.dispose();
  }
});

it('keeps ordered viewport packages and text fixed outside WebGPU Style fade, dissolve, and GL graphs', async () => {
  const f = fixture();
  const paintedText: string[] = [];
  const paintText = vi
    .spyOn(annotationText, 'drawReviewAnnotationText')
    .mockImplementation((_context, clip) => {
      paintedText.push(clip.text);
    });
  const segments = buildReviewTimeMap(10, []);
  const glSelection = createGlTransitionSelection('BowTie')!;
  const baseBg = {
    enabled: true as const,
    type: 'solid' as const,
    color: '#112233ff',
    layout: { padding: 12, cornerRadius: 8 },
  };
  const contentInstance = {
    id: 'gpu-content-pkg',
    snapshotId: 'snap-1',
    start: 0,
    end: 10,
    enabled: true,
    attachment: 'content' as const,
    order: 0,
    transform: { x: 0.1, y: 0.1, width: 0.3, height: 0.2, rotation: 0 },
    controls: {},
  };
  const viewportInstance = {
    id: 'gpu-viewport-pkg',
    snapshotId: 'snap-1',
    start: 0,
    end: 10,
    enabled: true,
    attachment: 'viewport' as const,
    order: 1,
    transform: { x: 0.2, y: 0.3, width: 0.35, height: 0.2, rotation: 0 },
    controls: {},
  };
  const textBefore = createReviewAnnotationTextClip('gpu-vp-before', 'Before', 0, 10, 0);
  const textAfter = createReviewAnnotationTextClip('gpu-vp-after', 'After', 0, 10, 2);
  const captions: NonNullable<Parameters<typeof f.owner.render>[0]['captions']> = {
    plan: {
      conflicts: [],
      cues: [
        {
          id: 'style-caption',
          fragmentId: 'fragment',
          start: 0,
          end: 10,
          x: 0,
          y: 0,
          width: 100,
          height: 30,
          lines: ['Caption'],
          pixels: 16,
          padding: 2,
          lineHeight: 18,
          style: { position: 'bottom', fontSize: 0.04, color: '#ffffff', background: '#000000' },
        },
      ],
    },
    draw: vi.fn(),
    assertExportable() {},
  };

  const makeStyledScene = (
    enter: NonNullable<Parameters<typeof createQuickEditSourceStyle>[0]['enter']>,
    padding = 100
  ): PreviewScene => {
    const style = createQuickEditSourceStyle({
      id: 'gpu-viewport-style',
      placement: { start: 2, end: 6, visualAnchor: anchorReviewVisualSource({ start: 2, end: 6 }) },
      appearance: {
        background: {
          enabled: true,
          type: 'solid',
          color: '#224466ff',
          layout: { padding, cornerRadius: 20 },
        },
      },
      enter,
    })!;
    return {
      ...scene,
      background: baseBg,
      annotationEffects: {
        lane: {
          enabled: true,
          instances: [contentInstance, viewportInstance],
          textClips: [textAfter, textBefore],
        },
        snapshots: [],
        segments,
      },
      sourceStyles: projectQuickEditSourceStyles([style], segments),
    };
  };

  const makeAnnotations = (independent = true) => {
    let active = false;
    const contentBitmap = { width: 80, height: 60, close: vi.fn() };
    const viewportBitmap = { width: 120, height: 90, close: vi.fn() };
    const requestedInstances: string[][] = [];
    const prepareGpu = vi.fn(
      async (
        _time: number,
        _density: unknown,
        _fps: number,
        _signal: AbortSignal,
        instances?: readonly { id: string; attachment: 'content' | 'viewport' }[]
      ) => {
        if (!independent && active) throw new Error('Annotation bitmap batch is already admitted.');
        if (!independent) active = true;
        const selected = instances ?? [contentInstance, viewportInstance];
        requestedInstances.push(selected.map((instance) => instance.id));
        let releaseRequested = false;
        let borrowers = 0;
        const finish = () => {
          if (!independent && releaseRequested && borrowers === 0) active = false;
        };
        return {
          independent,
          entries: selected.map((instance) => ({
            instance,
            source: instance.attachment === 'viewport' ? viewportBitmap : contentBitmap,
            bitmap: instance.attachment === 'viewport' ? viewportBitmap : contentBitmap,
            bitmapBounds: { x: 0, y: 0, width: 1, height: 1 },
          })),
          retain() {
            borrowers += 1;
            let done = false;
            return {
              release() {
                if (done) return;
                done = true;
                borrowers -= 1;
                finish();
              },
            };
          },
          release() {
            releaseRequested = true;
            finish();
          },
        };
      }
    );
    const annotations = {
      maximumInFlight: (independent ? 2 : 1) as 1 | 2,
      describe: vi.fn(
        (
          _time: number,
          _density: unknown,
          _fps: number,
          instances?: readonly { id: string; attachment: 'content' | 'viewport' }[]
        ) =>
          (instances ?? [contentInstance, viewportInstance]).map((instance) => ({
            instance,
            plan: { renderDimensions: { width: 100, height: 80 } },
          }))
      ),
      prepareGpu,
      warmUpcomingGpu: vi.fn(),
      cancelWarm: vi.fn(),
      dispose: vi.fn(),
    } as unknown as NonNullable<Parameters<typeof f.owner.render>[0]['annotations']>;
    return { annotations, prepareGpu, contentBitmap, viewportBitmap, requestedInstances };
  };

  const findLayers = (layers: readonly GpuPreviewLayer[]): GpuPreviewLayer[] =>
    layers.flatMap((layer) => [
      layer,
      ...('kind' in layer.source && layer.source.kind === 'group'
        ? findLayers(layer.source.layers)
        : []),
    ]);

  try {
    // 1. Opaque Style fade-black midpoint (t=2.5, fadeOpacity=1) with independent=false legacy batch:
    //    ordered viewport text + package appear AFTER the fade group and BEFORE captions, with ONE prepareGpu call.
    {
      paintedText.length = 0;
      const ann = makeAnnotations(false);
      const fadeScene = makeStyledScene({ type: 'fade-black', duration: 1, color: '#223344' });
      expect(
        await f.owner.render({
          ...f.input,
          scene: fadeScene,
          captions,
          geometry: reviewPresentedGeometry(fadeScene, dimensions, 2.5),
          sourceTime: 2.5,
          annotations: ann.annotations,
        })
      ).toBe(true);
      const req = io.render.mock.calls.at(-1)![0] as { layers: readonly GpuPreviewLayer[] };
      const fadeGroup = req.layers[0]!.source;
      if (!('kind' in fadeGroup && fadeGroup.kind === 'group'))
        throw new Error('Expected fade group');
      const insideFade = findLayers(fadeGroup.layers);
      expect(insideFade.some((layer) => layer.source === ann.contentBitmap)).toBe(true);
      expect(insideFade.some((layer) => layer.source === ann.viewportBitmap)).toBe(false);
      // Top-level order: [fadeGroup, text(Before), viewportPkg, text(After), captions]
      expect(req.layers).toHaveLength(5);
      expect(req.layers[2]!.source).toBe(ann.viewportBitmap);
      expect(req.layers[4]!.cache?.key).toBe('captions');
      expect(paintedText).toEqual(['Before', 'After']);
      expect(ann.prepareGpu).toHaveBeenCalledTimes(1);
    }

    // 2. Spatial Style GL with different endpoint padding:
    //    neither GL endpoint contains viewport package/text; viewport package is prepared ONCE and placed after GL.
    {
      paintedText.length = 0;
      const ann = makeAnnotations(true);
      const glScene = makeStyledScene({
        type: 'gl',
        duration: 1,
        selection: glSelection,
        easing: 'EASE_IN_OUT',
      });
      expect(
        await f.owner.render({
          ...f.input,
          scene: glScene,
          captions,
          geometry: reviewPresentedGeometry(glScene, dimensions, 2.25),
          sourceTime: 2.25,
          annotations: ann.annotations,
        })
      ).toBe(true);
      const req = io.render.mock.calls.at(-1)![0] as { layers: readonly GpuPreviewLayer[] };
      const glGroup = req.layers[0]!.source;
      if (!('kind' in glGroup && glGroup.kind === 'group')) throw new Error('Expected GL group');
      expect(glGroup.composition?.kind).toBe('gl-transition');
      expect(glGroup.layers).toHaveLength(2);
      const insideGl = findLayers(glGroup.layers);
      expect(insideGl.some((layer) => layer.source === ann.contentBitmap)).toBe(true);
      expect(insideGl.some((layer) => layer.source === ann.viewportBitmap)).toBe(false);
      // Top-level order: [glGroup, text(Before), viewportPkg, text(After), captions]
      expect(req.layers).toHaveLength(5);
      expect(req.layers[2]!.source).toBe(ann.viewportBitmap);
      expect(req.layers[4]!.cache?.key).toBe('captions');
      expect(paintedText).toEqual(['Before', 'After']);
      const viewportCalls = ann.requestedInstances.filter((ids) =>
        ids.includes('gpu-viewport-pkg')
      );
      const contentCalls = ann.requestedInstances.filter((ids) => ids.includes('gpu-content-pkg'));
      expect(viewportCalls).toHaveLength(1);
      expect(contentCalls).toHaveLength(2);
    }

    // 3. Style dissolve with same padding:
    //    One shared prepareGpu call, with viewport layers added after the dissolve.
    {
      paintedText.length = 0;
      const ann = makeAnnotations(true);
      const dissolveScene = makeStyledScene({ type: 'dissolve', duration: 1 }, 12);
      expect(
        await f.owner.render({
          ...f.input,
          scene: dissolveScene,
          captions,
          geometry: reviewPresentedGeometry(dissolveScene, dimensions, 2.25),
          sourceTime: 2.25,
          annotations: ann.annotations,
        })
      ).toBe(true);
      const req = io.render.mock.calls.at(-1)![0] as { layers: readonly GpuPreviewLayer[] };
      const dissolveGroup = req.layers[0]!.source;
      if (!('kind' in dissolveGroup && dissolveGroup.kind === 'group'))
        throw new Error('Expected dissolve group');
      expect(dissolveGroup.composition).toBeUndefined();
      expect(dissolveGroup.layers).toHaveLength(2);
      const insideDissolve = findLayers(dissolveGroup.layers);
      expect(insideDissolve.some((layer) => layer.source === ann.contentBitmap)).toBe(true);
      expect(insideDissolve.some((layer) => layer.source === ann.viewportBitmap)).toBe(false);
      expect(req.layers).toHaveLength(5);
      expect(req.layers[2]!.source).toBe(ann.viewportBitmap);
      expect(req.layers[4]!.cache?.key).toBe('captions');
      expect(paintedText).toEqual(['Before', 'After']);
      expect(ann.prepareGpu).toHaveBeenCalledTimes(1);
    }
  } finally {
    paintText.mockRestore();
    f.owner.dispose();
  }
});

it('renders anchored annotation textClips on GPU preview at their projected visible frames across a Cut', async () => {
  const f = fixture();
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
  const cutScene: PreviewScene = {
    ...scene,
    annotationEffects: {
      lane: { enabled: true, instances: [], textClips: [textA, textB, textC] },
      snapshots: [],
      segments,
    },
  };
  const painted: { id: string; time: number; hasSegments: boolean }[] = [];
  const spy = vi
    .spyOn(annotationText, 'drawReviewAnnotationText')
    .mockImplementation((_ctx, clip, time, _plane, _output, segs) => {
      painted.push({ id: clip.id, time, hasSegments: segs === segments });
    });
  try {
    for (const [resultTime, sourceTime, expectedIds] of [
      [1.5, 1.5, ['text-a']],
      [2.5, 4.5, ['text-b']],
      [4.5, 6.5, ['text-c']],
      [6.5, 8.5, []],
    ] as const) {
      painted.length = 0;
      expect(
        await f.owner.render({
          ...f.input,
          scene: cutScene,
          geometry: reviewPresentedGeometry(cutScene, dimensions, resultTime),
          sourceTime,
        })
      ).toBe(true);
      expect(painted.map((entry) => entry.id)).toEqual([...expectedIds]);
      expect(painted.every((entry) => entry.hasSegments)).toBe(true);
    }
  } finally {
    spy.mockRestore();
    f.owner.dispose();
  }
});

it('composes a frame with its accepted annotation receipt instead of invoking the base renderer again', async () => {
  const f = directFixture();
  const annotation = borrowedAnnotations();
  const basePrepare = vi.fn(annotation.annotations.prepareGpu);
  const scopePrepare = vi.fn(annotation.annotations.prepareGpu);
  try {
    const output = await f.owner.renderPresentation({
      ...f.input,
      annotations: { ...annotation.annotations, prepareGpu: basePrepare },
      annotationInputs: {
        ready: Promise.resolve(),
        prepareGpu: scopePrepare,
        release: vi.fn(async () => {}),
      },
    });
    expect(output).not.toBe(false);
    expect(basePrepare).not.toHaveBeenCalled();
    expect(scopePrepare).toHaveBeenCalledOnce();
    if (output) output.release();
  } finally {
    f.owner.dispose();
  }
});

it('does not dispatch detached GPU program warm-up for the managed scene owner', async () => {
  const f = fixture(1, true, true);
  const warmBorderPipeline = vi.fn();
  const warmMaskedVideoPipeline = vi.fn();
  const warmRasterEffectsPipeline = vi.fn();
  const canvas = {} as HTMLCanvasElement;
  const surface = { canvas, present: vi.fn(async () => {}), dispose: vi.fn() };
  io.create.mockResolvedValue({
    render: io.render,
    dispose: io.dispose,
    allocatedBytes: 0,
    createSurface: () => surface,
    warmBorderPipeline,
    warmMaskedVideoPipeline,
    warmRasterEffectsPipeline,
  });
  const region = {
    ...createQuickEditZoomRegion({ id: 'later-border', at: 2, duration: 2 }),
    border: createQuickEditBorder(),
  };
  const authored = {
    ...scene,
    zoomRegions: [region],
    webcam: createQuickEditWebcam('camera', scene.source, dimensions.canonical),
  };
  const owner = createReviewGpuPreview({
    resources: f.resources,
    reserve: f.resources.bytes.bind(null, 'gpu'),
    preparedScene: true,
    managedScenePrograms: true,
    allowEarlyEffectsWarm: true,
  });
  try {
    const output = await owner.renderPresentation({
      ...f.input,
      scene: authored,
      geometry: reviewPresentedGeometry(authored, dimensions, 0),
      sourceTime: 0,
      playback: true,
      acquireOutput: () => ({ canvas, surface, release: vi.fn() }),
    });
    if (output) output.release();
    expect(output).not.toBe(false);
    expect(warmBorderPipeline).not.toHaveBeenCalled();
    expect(warmMaskedVideoPipeline).not.toHaveBeenCalled();
    expect(warmRasterEffectsPipeline).not.toHaveBeenCalled();
  } finally {
    owner.dispose();
    f.owner.dispose();
  }
});

it('evaluates per-frame annotation concurrency at exact half-open interval boundaries', () => {
  const segments = buildReviewTimeMap(15, []);
  const annotatedScene: PreviewScene = {
    ...scene,
    annotationEffects: {
      lane: {
        enabled: true,
        instances: [
          {
            id: 'future-effect',
            snapshotId: 'effect:future',
            enabled: true,
            start: 10,
            end: 12,
            visualAnchor: anchorReviewVisualSource({ start: 10, end: 12 }),
            attachment: 'viewport',
            transform: { x: 0.2, y: 0.3, width: 0.3, height: 0.2, rotation: 0 },
            controls: {},
            order: 0,
          },
        ],
      },
      snapshots: [],
      segments,
    },
  };
  expect(reviewGpuPreviewConcurrency(annotatedScene, 1)).toBe(1);
  expect(reviewGpuPreviewConcurrency(annotatedScene, 1, false, Number.NaN)).toBe(1);
  expect(reviewGpuPreviewConcurrency(annotatedScene, 1, false, Number.POSITIVE_INFINITY)).toBe(1);
  expect(reviewGpuPreviewConcurrency(annotatedScene, 1, false, 3)).toBe(2);
  expect(reviewGpuPreviewConcurrency(annotatedScene, 1, false, 10)).toBe(1);
  expect(reviewGpuPreviewConcurrency(annotatedScene, 1, false, 11.5)).toBe(1);
  expect(reviewGpuPreviewConcurrency(annotatedScene, 1, false, 12)).toBe(2);
});

it('overlaps inactive-annotation frames without serial work and refuses active or transition overlap', async () => {
  const f = directFixture(2, true);
  Object.assign(f.backend, { preparePipelines: vi.fn(async () => {}) });
  const segments = buildReviewTimeMap(15, []);
  const style = createQuickEditSourceStyle({
    id: 'style-blend',
    placement: { start: 5, end: 8, visualAnchor: anchorReviewVisualSource({ start: 5, end: 8 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'solid',
        color: '#223344ff',
        layout: { padding: 12, cornerRadius: 8 },
      },
    },
    enter: { type: 'dissolve', duration: 1 },
  })!;
  const annotatedScene: PreviewScene = {
    ...scene,
    sourceStyles: projectQuickEditSourceStyles([style], segments),
    annotationEffects: {
      lane: {
        enabled: true,
        instances: [
          {
            id: 'future-effect',
            snapshotId: 'effect:future',
            enabled: true,
            start: 10,
            end: 12,
            visualAnchor: anchorReviewVisualSource({ start: 10, end: 12 }),
            attachment: 'viewport',
            transform: { x: 0.2, y: 0.3, width: 0.3, height: 0.2, rotation: 0 },
            controls: {},
            order: 0,
          },
        ],
      },
      snapshots: [],
      segments,
    },
  };
  const borrowed = borrowedAnnotations('viewport');
  const describe = vi.fn(borrowed.annotations.describe);
  const prepareGpu = vi.fn(borrowed.annotations.prepareGpu);
  const warmUpcomingGpu = vi.fn();
  const serialAnnotations = {
    ...borrowed.annotations,
    maximumInFlight: 1 as const,
    describe,
    prepareGpu,
    warmUpcomingGpu,
    borrowReadyCutGpu: vi.fn(),
    cancelWarm: vi.fn(),
    dispose: vi.fn(),
  };

  let inFlight = 0;
  let peak = 0;
  const gate0 = deferred<void>();
  const gate1 = deferred<void>();
  const entered0 = deferred<void>();
  const entered1 = deferred<void>();
  let callIndex = 0;
  f.present.mockImplementation(async () => {
    const index = callIndex++;
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    try {
      if (index === 0) {
        entered0.resolve();
        await gate0.promise;
      } else if (index === 1) {
        entered1.resolve();
        await gate1.promise;
      }
    } finally {
      inFlight -= 1;
    }
  });

  const renderAt = (
    resultTime: number,
    options: {
      transition?: Parameters<typeof f.owner.renderPresentation>[0]['transition'];
      parallel?: boolean;
    } = {}
  ) =>
    f.owner.renderPresentation({
      ...f.input,
      scene: annotatedScene,
      geometry: reviewPresentedGeometry(annotatedScene, dimensions, resultTime),
      sourceTime: resultTime,
      annotations: serialAnnotations,
      ...(options.parallel === false ? {} : { execution: 'parallel' as const }),
      ...(options.transition ? { transition: options.transition } : {}),
    });

  try {
    const first = renderAt(3.0);
    await entered0.promise;
    const second = renderAt(3.033);
    await entered1.promise;
    expect(peak).toBe(2);
    expect(describe).not.toHaveBeenCalled();
    expect(prepareGpu).not.toHaveBeenCalled();

    gate0.resolve();
    gate1.resolve();
    const [out0, out1] = await Promise.all([first, second]);
    if (!out0 || !out1) throw new Error('Expected both ordinary frames to present');
    expect(warmUpcomingGpu).toHaveBeenCalled();
    out0.release();
    out1.release();
    expect(f.releaseOutput).toHaveBeenCalledTimes(2);

    // While an ordinary frame is in flight, overlapping an active-annotation frame, a cut
    // transition, or a style-blend frame must be refused.
    const holdGate = deferred<void>();
    const holdEntered = deferred<void>();
    f.present.mockImplementationOnce(async () => {
      holdEntered.resolve();
      await holdGate.promise;
    });
    const held = renderAt(3.0);
    await holdEntered.promise;
    const cutInput = await dissolveInput({ ...f, input: f.bitmapInput }, 'dissolve');
    try {
      await expect(renderAt(10.0)).rejects.toBeInstanceOf(ReviewGpuPreviewOverlapError);
      await expect(renderAt(5.5)).rejects.toBeInstanceOf(ReviewGpuPreviewOverlapError);
      await expect(renderAt(1.8, { transition: cutInput.transition })).rejects.toBeInstanceOf(
        ReviewGpuPreviewOverlapError
      );
    } finally {
      holdGate.resolve();
    }
    const heldOut = await held;
    if (!heldOut) throw new Error('Expected held ordinary frame to complete');
    heldOut.release();

    // Exclusive active-annotation frame renders the annotation batch normally.
    f.present.mockResolvedValueOnce(undefined);
    const activeOut = await renderAt(10.0, { parallel: false });
    if (!activeOut) throw new Error('Expected exclusive active-annotation frame to present');
    expect(prepareGpu).toHaveBeenCalledOnce();
    activeOut.release();
    expect(borrowed.bitmaps).toHaveLength(1);
    expect(borrowed.bitmaps[0]!.close).toHaveBeenCalledOnce();
  } finally {
    gate0.resolve();
    gate1.resolve();
    f.owner.dispose();
  }
});

it.each(['ready', 'aborted', 'device-failed'] as const)(
  'observes GPU setup and the completion fence as separate live phases (%s)',
  async (outcome) => {
    const f = directFixture();
    const fence = deferred<void>();
    const submitted = deferred<void>();
    const controller = new AbortController();
    const phases: string[] = [];
    f.present.mockImplementation((draw) => {
      draw.onSubmitted?.();
      submitted.resolve();
      return fence.promise;
    });
    try {
      const pending = f.owner.renderPresentation({
        ...f.input,
        playback: true,
        signal: controller.signal,
        performanceObserver: (phase) => {
          phases.push(`start:${phase}`);
          return (resolution) => phases.push(`end:${phase}:${resolution}`);
        },
      });
      await submitted.promise;
      expect(phases).toEqual(['start:gpuSetup', 'end:gpuSetup:completed', 'start:gpuCompletion']);
      if (outcome === 'aborted') controller.abort();
      if (outcome === 'device-failed') fence.reject(new GpuPreviewDeviceError('Device lost'));
      else fence.resolve();
      if (outcome === 'ready') {
        const output = await pending;
        if (!output) throw new Error('Expected completed presentation');
        expect(phases).toContain('end:gpuCompletion:completed');
        output.release();
      } else if (outcome === 'device-failed') {
        expect(await pending).toBe(false);
        expect(phases).toContain('end:gpuCompletion:failed');
      } else {
        await expect(pending).rejects.toHaveProperty('name', 'AbortError');
        expect(phases).toContain('end:gpuCompletion:aborted');
      }
      expect(f.releaseOutput).toHaveBeenCalledOnce();
    } finally {
      f.owner.dispose();
    }
  }
);

it('reports an initiating GPU initialization failure before falling back', async () => {
  const f = directFixture();
  io.create.mockRejectedValueOnce(new GpuPreviewDeviceError('Device lost'));
  const end = vi.fn();
  try {
    expect(
      await f.owner.renderPresentation({
        ...f.input,
        playback: true,
        performanceObserver: () => end,
      })
    ).toBe(false);
    expect(end).toHaveBeenCalledExactlyOnceWith('failed');
  } finally {
    f.owner.dispose();
  }
});

it('binds position and radius on a retained window across forward and reverse seeks', async () => {
  const { editBackgroundKeys } = await import('../../features/video/project/scene/background-keys');
  const { resolveReviewPreviewSceneAtTime } = await import('./preview-source-style');
  const f = directFixture(1, true);
  const layout = { padding: 20, cornerRadius: 4 };
  const motion = editBackgroundKeys({ layout }, [
    { property: 'offsetX', at: 1, value: 0 },
    { property: 'offsetX', at: 3, value: 10 },
    { property: 'cornerRadius', at: 1, value: 8 },
    { property: 'cornerRadius', at: 3, value: 36 },
  ]);
  const authored: PreviewScene = {
    ...scene,
    background: { enabled: true, type: 'solid', color: '#101020ff', layout, motion },
  };
  const nodes: GpuPreviewLayer[] = [];
  const samples: number[][] = [];
  f.present.mockImplementation(async ({ layers }) => {
    const root = layers[0]!.source;
    if (!('kind' in root) || root.kind !== 'group') throw new Error('Expected composed scene');
    const video = root.layers.find((l) => l.clip?.radius);
    if (!video) throw new Error('No rounded video');
    nodes.push(video);
    samples.push([video.rect.x, video.clip!.radius]);
  });
  try {
    for (const time of [1, 3, 2]) {
      const completed = await f.owner.renderPresentation({
        ...f.input,
        scene: authored,
        geometry: reviewPresentedGeometry(
          resolveReviewPreviewSceneAtTime(authored, time),
          dimensions,
          time
        ),
        sourceTime: time,
        playback: true,
      });
      if (!completed) throw new Error('No frame');
      completed.release();
    }
    expect(new Set(nodes).size).toBe(1);
    expect(samples.map((s) => s[1])).toEqual([8, 36, 22]);
    expect(samples[1]![0]! - samples[0]![0]!).toBeCloseTo(64);
    expect(samples[2]![0]! - samples[0]![0]!).toBeCloseTo(32);
  } finally {
    f.owner.dispose();
  }
});

it('uses current window corners for clicks and dim masks on a retained program', async () => {
  const { editBackgroundKeys } = await import('../../features/video/project/scene/background-keys');
  const { resolveReviewPreviewSceneAtTime } = await import('./preview-source-style');
  const f = directFixture(1, true);
  const layout = { padding: 20, cornerRadius: 4 };
  const motion = editBackgroundKeys({ layout }, [
    { property: 'cornerRadius', at: 1, value: 100 },
    { property: 'cornerRadius', at: 3, value: 0 },
  ]);
  const authored: PreviewScene = {
    ...scene,
    background: { enabled: true, type: 'solid', color: '#101020ff', layout, motion },
    clicks: [
      { settings: REVIEW_CLICK_DEFAULT, point: { x: 0.01, y: 0.01 }, start: 0, end: 4, anchor: 2 },
    ],
    zoomRegions: [
      {
        ...createQuickEditZoomRegion({ id: 'dim', at: 0, duration: 4 }),
        spotlight: { ...createQuickEditSpotlight(), effect: 'dim' },
      },
    ],
  };
  const dim = vi.spyOn(gpuLayers, 'reviewGpuDimSpotlightLayers').mockReturnValue([]);
  const clicks = vi.spyOn(gpuLayers, 'reviewGpuContentLayers');
  try {
    for (const time of [1, 3, 2]) {
      const completed = await f.owner.renderPresentation({
        ...f.input,
        scene: authored,
        geometry: reviewPresentedGeometry(
          resolveReviewPreviewSceneAtTime(authored, time),
          dimensions,
          time
        ),
        sourceTime: time,
        playback: true,
      });
      if (!completed) throw new Error('No frame');
      completed.release();
    }
    for (const calls of [dim.mock.calls, clicks.mock.calls]) {
      expect(
        calls.map(([{ scene }]) => scene.background.enabled && scene.background.layout.cornerRadius)
      ).toEqual([100, 0, 50]);
    }
  } finally {
    dim.mockRestore();
    clicks.mockRestore();
    f.owner.dispose();
  }
});

it('bounds shadow storage to the canvas for a moving 400% window', async () => {
  const { editBackgroundKeys } = await import('../../features/video/project/scene/background-keys');
  const { resolveReviewPreviewSceneAtTime } = await import('./preview-source-style');
  const layout = { padding: 0, cornerRadius: 4 };
  const motion = editBackgroundKeys({ layout }, [
    { property: 'windowScale', at: 1, value: 400 },
    { property: 'shadowIntensity', at: 1, value: 85 },
    { property: 'offsetX', at: 1, value: 100 },
  ]);
  const authored: PreviewScene = {
    ...scene,
    background: { enabled: true, type: 'solid', color: '#101020ff', layout, motion },
  };
  for (const prepared of [true, false]) {
    const f = directFixture(1, prepared);
    try {
      const completed = await f.owner.renderPresentation({
        ...f.input,
        scene: authored,
        geometry: reviewPresentedGeometry(
          resolveReviewPreviewSceneAtTime(authored, 1),
          dimensions,
          1
        ),
        sourceTime: 1,
        playback: true,
      });
      if (!completed) throw new Error('No frame');
      completed.release();
      const shadow = f.allocate.mock.calls.find(([role]) => role === 'preview-gpu-decoration')!;
      expect(shadow[1].width).toBeLessThanOrEqual(dimensions.canonical.width);
      expect(shadow[1].height).toBeLessThanOrEqual(dimensions.canonical.height);
    } finally {
      f.owner.dispose();
    }
  }
});

it('reports GL fixed-side reuse, working raster, and diagnostic GPU work when adaptation skips timing', async () => {
  const f = fixture(2, true);
  const base = await dissolveInput(f);
  const { color: _color, ...timing } = base.transition.blend.plan;
  const plan = {
    ...timing,
    type: 'gl' as const,
    selection: createGlTransitionSelection('BowTie')!,
    easing: 'LINEAR' as const,
  };
  let clock = 0;
  const now = vi.spyOn(performance, 'now').mockImplementation(() => clock);
  const present = vi.fn(async (draw: Parameters<GpuPreviewRenderer['render']>[0]) => {
    draw.onSubmitted?.();
    clock += 4;
  });
  const renderMaterial = vi.fn(async (draw: Parameters<GpuPreviewRenderer['render']>[0]) => ({
    source: { kind: 'gpu-material' as const, width: draw.output.width, height: draw.output.height },
    release: vi.fn(),
  }));
  const canvas = {} as HTMLCanvasElement;
  const surface = { canvas, present, dispose: vi.fn() };
  io.create.mockResolvedValue({
    render: io.render,
    renderMaterial,
    dispose: io.dispose,
    allocatedBytes: 0,
    measuresGpuWork: true,
    createSurface: () => surface,
  });
  const scope = new AbortController();
  const acquireOutput = () => ({ canvas, surface, release: vi.fn() });
  const working = { width: 160, height: 90 };
  const recordedFrames: Array<[string, number, number]> = [];
  const sampledGpuWork = vi.fn();
  const performanceObserver = Object.assign(() => undefined, {
    sampleGpuWork: () => sampledGpuWork,
    recordGlTransitionFrame: (fixedSide: string, width: number, height: number) => {
      recordedFrames.push([fixedSide, width, height]);
    },
  });
  try {
    // 1) First on-demand GL frame has no reuse; second reuses the on-demand fixed side.
    for (const resultTime of [1.62, 1.64]) {
      const completed = await f.owner.renderPresentation({
        ...base,
        scene: { ...scene },
        reusableFixedScene: scene,
        effectQualityScene: scene,
        geometry: reviewPresentedGeometry(scene, dimensions, resultTime),
        transition: {
          ...base.transition,
          blend: reviewCutTransitionAt(resultTime, [plan])!,
        },
        fps: 60,
        playback: true,
        preparationSignal: scope.signal,
        effectPixelLimit: working.width * working.height,
        readEffectPlaybackPressure: () => ({ resultTime, readyFrames: 4 }),
        acquireOutput,
        performanceObserver,
      });
      expect(completed).not.toBe(false);
      if (completed) completed.release();
      const drawn = present.mock.lastCall![0];
      expect(drawn.onGpuWork).toBeDefined();
      // Frame 1 has lastReserve === 0 (quality wants timing); Frame 2 has lastReserve === 4
      // and confirmed level 0 (adaptation skips timing, diagnostic-only sampling runs instead).
      if (resultTime === 1.62) {
        expect(drawn.diagnosticGpuWork).toBeUndefined();
        drawn.onGpuWork?.(3.5);
      } else {
        expect(drawn.diagnosticGpuWork).toBe(true);
        // Even a slow diagnostic-only reading must not alter quality adaptation.
        drawn.onGpuWork?.(42);
      }
    }
    // 2) Prepared fixed-side hit via fixedCutSide is reported distinctly, and working raster stays at level 0.
    const fixedBitmap = {
      width: dimensions.backing.width,
      height: dimensions.backing.height,
      close: vi.fn(),
    } as unknown as ImageBitmap;
    const preparedFrame = await f.owner.renderPresentation({
      ...base,
      scene: { ...scene },
      reusableFixedScene: scene,
      effectQualityScene: scene,
      fixedCutSide: { bitmap: fixedBitmap, release: vi.fn() },
      geometry: reviewPresentedGeometry(scene, dimensions, 1.66),
      transition: {
        ...base.transition,
        blend: reviewCutTransitionAt(1.66, [plan])!,
      },
      fps: 60,
      playback: true,
      preparationSignal: scope.signal,
      effectPixelLimit: working.width * working.height,
      readEffectPlaybackPressure: () => ({ resultTime: 1.66, readyFrames: 4 }),
      acquireOutput,
      performanceObserver,
    });
    expect(preparedFrame).not.toBe(false);
    if (preparedFrame) preparedFrame.release();
    expect(recordedFrames).toEqual([
      ['no-reuse', working.width, working.height],
      ['on-demand-reuse', working.width, working.height],
      ['prepared-hit', working.width, working.height],
    ]);
    expect(sampledGpuWork.mock.calls.flat()).toEqual([3.5, 42]);
  } finally {
    now.mockRestore();
    f.owner.dispose();
  }
});

it('ignores stale, disposed, or failed late GPU timing and falls back when timestamps are missing', async () => {
  const f = fixture(1, true);
  const base = await dissolveInput(f);
  const { color: _color, ...timing } = base.transition.blend.plan;
  const plan = {
    ...timing,
    type: 'gl' as const,
    selection: createGlTransitionSelection('BowTie')!,
    easing: 'LINEAR' as const,
  };
  let clock = 0;
  const now = vi.spyOn(performance, 'now').mockImplementation(() => clock);
  const present = vi.fn(async (draw: Parameters<GpuPreviewRenderer['render']>[0]) => {
    draw.onSubmitted?.();
    clock += 50;
  });
  const canvas = {} as HTMLCanvasElement;
  const surface = { canvas, present, dispose: vi.fn() };
  io.create.mockResolvedValue({
    render: io.render,
    dispose: io.dispose,
    allocatedBytes: 0,
    measuresGpuWork: true,
    createSurface: () => surface,
  });
  const scope = new AbortController();
  const acquireOutput = () => ({ canvas, surface, release: vi.fn() });
  const working = { width: 160, height: 90 };
  const sampledGpuWork = vi.fn();
  const performanceObserver = Object.assign(() => undefined, {
    sampleGpuWork: () => sampledGpuWork,
  });
  const renderGlAt = async (resultTime: number) => {
    const frame = await f.owner.renderPresentation({
      ...base,
      scene: { ...scene },
      effectQualityScene: scene,
      geometry: reviewPresentedGeometry(scene, dimensions, resultTime),
      transition: { ...base.transition, blend: reviewCutTransitionAt(resultTime, [plan])! },
      fps: 60,
      playback: true,
      preparationSignal: scope.signal,
      effectPixelLimit: working.width * working.height,
      readEffectPlaybackPressure: () => ({ resultTime, readyFrames: 0 }),
      acquireOutput,
      performanceObserver,
    });
    if (frame) frame.release();
    return { frame, drawn: present.mock.lastCall![0] };
  };

  try {
    // 1) Out-of-order late timing from an earlier frame is rejected as stale.
    const first = await renderGlAt(1.6 + 1 / 60);
    expect(first.frame).not.toBe(false);
    const second = await renderGlAt(1.6 + 2 / 60);
    expect(second.frame).not.toBe(false);
    second.drawn.onGpuWork?.(4.5);
    first.drawn.onGpuWork?.(90);

    // 2) Missing timestamps (undefined) fall back to wall-clock duration and adapt after 3 samples.
    for (let step = 3; step <= 5; step++) {
      const next = await renderGlAt(1.6 + step / 60);
      expect(next.frame).not.toBe(false);
      expect(next.drawn.layers[0]?.source).toMatchObject({ output: working });
      next.drawn.onGpuWork?.(undefined);
    }

    const adapted = await renderGlAt(1.6 + 6 / 60);
    expect(adapted.frame).not.toBe(false);
    expect(adapted.drawn.layers[0]?.source).toMatchObject({ output: { width: 120, height: 67 } });

    // 3) Late timing after backend failure is ignored.
    const beforeFailure = sampledGpuWork.mock.calls.length;
    present.mockRejectedValueOnce(new GpuPreviewDeviceError('Device lost'));
    const failed = await renderGlAt(1.6 + 7 / 60);
    expect(failed.frame).toBe(false);
    adapted.drawn.onGpuWork?.(12);
    expect(sampledGpuWork.mock.calls.length).toBe(beforeFailure);

    // 4) Late timing after owner disposal is ignored.
    const f2 = fixture(1, true);
    const base2 = await dissolveInput(f2);
    const present2 = vi.fn(async (draw: Parameters<GpuPreviewRenderer['render']>[0]) => {
      draw.onSubmitted?.();
      clock += 50;
    });
    const canvas2 = {} as HTMLCanvasElement;
    const surface2 = { canvas: canvas2, present: present2, dispose: vi.fn() };
    io.create.mockResolvedValue({
      render: io.render,
      dispose: io.dispose,
      allocatedBytes: 0,
      measuresGpuWork: true,
      createSurface: () => surface2,
    });
    const acquireOutput2 = () => ({ canvas: canvas2, surface: surface2, release: vi.fn() });
    const sampledAfterDispose = vi.fn();
    try {
      const pending = await f2.owner.renderPresentation({
        ...base2,
        scene: { ...scene },
        effectQualityScene: scene,
        geometry: reviewPresentedGeometry(scene, dimensions, 1.62),
        transition: { ...base2.transition, blend: reviewCutTransitionAt(1.62, [plan])! },
        fps: 60,
        playback: true,
        preparationSignal: new AbortController().signal,
        effectPixelLimit: working.width * working.height,
        readEffectPlaybackPressure: () => ({ resultTime: 1.62, readyFrames: 0 }),
        acquireOutput: acquireOutput2,
        performanceObserver: Object.assign(() => undefined, {
          sampleGpuWork: () => sampledAfterDispose,
        }),
      });
      expect(pending).not.toBe(false);
      if (pending) pending.release();
      const pendingDraw = present2.mock.lastCall![0];
      f2.owner.dispose();
      pendingDraw.onGpuWork?.(12);
      expect(sampledAfterDispose).not.toHaveBeenCalled();
    } finally {
      f2.owner.dispose();
    }
  } finally {
    now.mockRestore();
    f.owner.dispose();
  }
});

it('falls back to wall-clock adaptation when a pending readback keeps timing busy on later frames', async () => {
  const f = fixture(1, true);
  const base = await dissolveInput(f);
  const { color: _color, ...timing } = base.transition.blend.plan;
  const plan = {
    ...timing,
    type: 'gl' as const,
    selection: createGlTransitionSelection('BowTie')!,
    easing: 'LINEAR' as const,
  };
  let clock = 0;
  let callIndex = 0;
  const now = vi.spyOn(performance, 'now').mockImplementation(() => clock);
  let pendingFirstDraw: Parameters<GpuPreviewRenderer['render']>[0] | undefined;
  const present = vi.fn(async (draw: Parameters<GpuPreviewRenderer['render']>[0]) => {
    const index = callIndex++;
    if (index === 0) {
      pendingFirstDraw = draw;
    } else {
      // Simulate gpu-preview-timing notifying quality callers synchronously during begin()
      // while frame 0's readback remains blocked/pending.
      draw.onGpuWork?.(undefined);
    }
    draw.onSubmitted?.();
    clock += 190;
  });
  const canvas = {} as HTMLCanvasElement;
  const surface = { canvas, present, dispose: vi.fn() };
  io.create.mockResolvedValue({
    render: io.render,
    dispose: io.dispose,
    allocatedBytes: 0,
    measuresGpuWork: true,
    createSurface: () => surface,
  });
  const scope = new AbortController();
  const acquireOutput = () => ({ canvas, surface, release: vi.fn() });
  const working = { width: 160, height: 90 };
  const sampledGpuWork = vi.fn();
  const performanceObserver = Object.assign(() => undefined, {
    sampleGpuWork: () => sampledGpuWork,
  });
  const renderGlAt = async (resultTime: number) => {
    const frame = await f.owner.renderPresentation({
      ...base,
      scene: { ...scene },
      effectQualityScene: scene,
      geometry: reviewPresentedGeometry(scene, dimensions, resultTime),
      transition: { ...base.transition, blend: reviewCutTransitionAt(resultTime, [plan])! },
      fps: 30,
      playback: true,
      preparationSignal: scope.signal,
      effectPixelLimit: working.width * working.height,
      readEffectPlaybackPressure: () => ({ resultTime, readyFrames: 0 }),
      acquireOutput,
      performanceObserver,
    });
    if (frame) frame.release();
    return { frame, drawn: present.mock.lastCall![0] };
  };

  try {
    // Frame 0 leaves its readback blocked/pending; publication still succeeds.
    const first = await renderGlAt(1.6 + 1 / 30);
    expect(first.frame).not.toBe(false);
    expect(first.drawn.layers[0]?.source).toMatchObject({ output: working });
    expect(sampledGpuWork).not.toHaveBeenCalled();

    // Frames 1..3 receive busy unavailability during present() and fall back to wall-clock duration.
    for (let step = 2; step <= 4; step++) {
      const next = await renderGlAt(1.6 + step / 30);
      expect(next.frame).not.toBe(false);
      expect(next.drawn.layers[0]?.source).toMatchObject({ output: working });
    }
    expect(sampledGpuWork.mock.calls.flat()).toEqual([undefined, undefined, undefined]);

    // Frame 4 adapts down to level 1 even while frame 0's readback is still blocked.
    const adapted = await renderGlAt(1.6 + 5 / 30);
    expect(adapted.frame).not.toBe(false);
    expect(adapted.drawn.layers[0]?.source).toMatchObject({ output: { width: 120, height: 67 } });

    // When frame 0's late readback eventually settles, it is ignored as stale by quality adaptation.
    pendingFirstDraw?.onGpuWork?.(4.5);
    const afterLate = await renderGlAt(1.6 + 6 / 30);
    expect(afterLate.frame).not.toBe(false);
    expect(afterLate.drawn.layers[0]?.source).toMatchObject({ output: { width: 120, height: 67 } });
  } finally {
    now.mockRestore();
    f.owner.dispose();
  }
});

it('bridges metadata, per-request transfers, GPU timing, and outcomes to beginGpuFrame cleanly', async () => {
  const f = fixture(2, true);
  const base = await dissolveInput(f);
  const { color: _color, ...timing } = base.transition.blend.plan;
  const plan = {
    ...timing,
    type: 'gl' as const,
    selection: createGlTransitionSelection('BowTie')!,
    easing: 'LINEAR' as const,
  };
  const present = vi.fn(async (draw: Parameters<GpuPreviewRenderer['render']>[0]) => {
    const transferObserver = draw.observePhase as
      | (typeof draw.observePhase & {
          recordGpuTransfer?: (kind: 'upload' | 'texture', bytes: number) => void;
        })
      | undefined;
    transferObserver?.recordGpuTransfer?.('texture', 4096);
    transferObserver?.recordGpuTransfer?.('upload', 2048);
    draw.onSubmitted?.();
    draw.observeFenceState?.({
      pendingQualityReadbacks: 0,
      pendingPreparations: 0,
      pendingMaterials: 0,
      pendingPresentations: 1,
    });
    draw.observeBarriers?.('fence', 'completed');
    draw.observeBarriers?.('validation', 'completed');
  });
  const canvas = {} as HTMLCanvasElement;
  const surface = { canvas, present, dispose: vi.fn() };
  const provider = {
    render: io.render,
    dispose: io.dispose,
    allocatedBytes: 12_288,
    measuresGpuWork: true,
    createSurface: () => surface,
  };
  io.create.mockResolvedValue(provider);

  const scope = new AbortController();
  const acquireOutput = () => ({ canvas, surface, release: vi.fn() });
  const working = { width: 160, height: 90 };
  const sampledGpuWork = vi.fn();
  const aggregateTransfers: Array<[string, number]> = [];
  const startedFrames: Array<Record<string, unknown>> = [];
  const handles: Array<{
    fenceState: ReturnType<typeof vi.fn>;
    barrier: ReturnType<typeof vi.fn>;
    deviceWork: ReturnType<typeof vi.fn>;
    finish: ReturnType<typeof vi.fn>;
  }> = [];
  const performanceObserver = Object.assign(() => undefined, {
    sampleGpuWork: () => sampledGpuWork,
    recordGpuTransfer: (kind: 'upload' | 'texture', bytes: number) => {
      aggregateTransfers.push([kind, bytes]);
    },
    beginGpuFrame: (options: Record<string, unknown>) => {
      startedFrames.push(options);
      const handle = {
        fenceState: vi.fn(),
        barrier: vi.fn(),
        deviceWork: vi.fn(),
        finish: vi.fn(),
      };
      handles.push(handle);
      return handle;
    },
  });

  try {
    // 1) Completed GL frame bridges resultTime, opaque deviceKey, working raster, transfers, and timing span.
    const completed = await f.owner.renderPresentation({
      ...base,
      scene: { ...scene },
      effectQualityScene: scene,
      geometry: reviewPresentedGeometry(scene, dimensions, 1.62),
      transition: { ...base.transition, blend: reviewCutTransitionAt(1.62, [plan])! },
      fps: 60,
      playback: true,
      preparationSignal: scope.signal,
      effectPixelLimit: working.width * working.height,
      readEffectPlaybackPressure: () => ({ resultTime: 1.62, readyFrames: 4 }),
      acquireOutput,
      performanceObserver,
    });
    expect(completed).not.toBe(false);
    if (completed) completed.release();

    const firstDraw = present.mock.calls[0]![0];
    expect(firstDraw.recordGpuTiming).toBe(true);
    expect(startedFrames[0]).toEqual({
      priorOutstanding: 0,
      deviceWorkSampled: true,
      resultTime: 1.62,
      deviceKey: provider,
      transfers: { uploads: 1, uploadBytes: 2048, textures: 1, textureBytes: 4096 },
      workingWidth: working.width,
      workingHeight: working.height,
    });
    expect(aggregateTransfers).toEqual([
      ['texture', 4096],
      ['upload', 2048],
    ]);
    expect(handles[0]!.finish).toHaveBeenCalledExactlyOnceWith('completed');

    // Late async GPU timing delivers (gpuMs, timing) to the frame handle and scalar gpuMs to sampleGpuWork.
    firstDraw.onGpuWork?.(4.5, { startMs: 0, endMs: 4.5 });
    expect(handles[0]!.deviceWork).toHaveBeenCalledExactlyOnceWith(4.5, {
      startMs: 0,
      endMs: 4.5,
    });
    expect(sampledGpuWork).toHaveBeenCalledExactlyOnceWith(4.5);

    // 2) Aborted frame after submit reports zero own transfers, finish('aborted'), and ignores late timing.
    const abortController = new AbortController();
    present.mockImplementationOnce(async (draw: Parameters<GpuPreviewRenderer['render']>[0]) => {
      draw.onSubmitted?.();
      abortController.abort();
      throw new DOMException('Aborted', 'AbortError');
    });
    await expect(
      f.owner.renderPresentation({
        ...base,
        scene: { ...scene },
        effectQualityScene: scene,
        geometry: reviewPresentedGeometry(scene, dimensions, 1.64),
        transition: { ...base.transition, blend: reviewCutTransitionAt(1.64, [plan])! },
        fps: 60,
        playback: true,
        signal: abortController.signal,
        preparationSignal: scope.signal,
        effectPixelLimit: working.width * working.height,
        readEffectPlaybackPressure: () => ({ resultTime: 1.64, readyFrames: 4 }),
        acquireOutput,
        performanceObserver,
      })
    ).rejects.toMatchObject({ name: 'AbortError' });

    const abortedDraw = present.mock.calls[1]![0];
    expect(startedFrames[1]).toEqual({
      priorOutstanding: 0,
      deviceWorkSampled: true,
      resultTime: 1.64,
      deviceKey: provider,
      transfers: { uploads: 0, uploadBytes: 0, textures: 0, textureBytes: 0 },
      workingWidth: working.width,
      workingHeight: working.height,
    });
    expect(handles[1]!.finish).toHaveBeenCalledExactlyOnceWith('aborted');
    abortedDraw.onGpuWork?.(8, { startMs: 10, endMs: 18 });
    expect(handles[1]!.deviceWork).not.toHaveBeenCalled();
    expect(sampledGpuWork).toHaveBeenCalledTimes(1);

    // 3) Without beginGpuFrame (frame trace opt-in disabled), recordGpuTiming is omitted.
    const noFrameTraceObserver = Object.assign(() => undefined, {
      sampleGpuWork: () => sampledGpuWork,
    });
    const plain = await f.owner.renderPresentation({
      ...base,
      scene: { ...scene },
      effectQualityScene: scene,
      geometry: reviewPresentedGeometry(scene, dimensions, 1.66),
      transition: { ...base.transition, blend: reviewCutTransitionAt(1.66, [plan])! },
      fps: 60,
      playback: true,
      preparationSignal: scope.signal,
      effectPixelLimit: working.width * working.height,
      readEffectPlaybackPressure: () => ({ resultTime: 1.66, readyFrames: 4 }),
      acquireOutput,
      performanceObserver: noFrameTraceObserver,
    });
    expect(plain).not.toBe(false);
    if (plain) plain.release();
    expect(present.mock.calls[2]![0].recordGpuTiming).toBeUndefined();
  } finally {
    f.owner.dispose();
  }
});

it('bridges presentation mode, acquireTexture/handoff timings, and beginPublish only when active', async () => {
  const f = fixture(2, true);
  const base = await dissolveInput(f);
  const { color: _color, ...timing } = base.transition.blend.plan;
  const plan = {
    ...timing,
    type: 'gl' as const,
    selection: createGlTransitionSelection('BowTie')!,
    easing: 'LINEAR' as const,
  };
  let clockMs = 100;
  const present = vi.fn(async (draw: Parameters<GpuPreviewRenderer['render']>[0]) => {
    draw.observePresentation?.mode('offscreen-bitmap');
    const finishAcquire = draw.observePresentation?.begin('acquireTexture');
    clockMs = 104;
    finishAcquire?.('completed');
    draw.onSubmitted?.();
    draw.observeBarriers?.('fence', 'completed');
    draw.observeBarriers?.('validation', 'completed');
    clockMs = 120;
    const finishHandoff = draw.observePresentation?.begin('handoff');
    clockMs = 125;
    finishHandoff?.('completed');
  });
  const canvas = {} as HTMLCanvasElement;
  const surface = { canvas, present, dispose: vi.fn() };
  const provider = {
    render: io.render,
    dispose: io.dispose,
    allocatedBytes: 8192,
    measuresGpuWork: true,
    createSurface: () => surface,
  };
  io.create.mockResolvedValue(provider);

  const scope = new AbortController();
  const acquireOutput = () => ({ canvas, surface, release: vi.fn() });
  const working = { width: 160, height: 90 };
  const startedFrames: Array<Record<string, unknown>> = [];
  const finishHandoffSpy = vi.fn();
  const finishPublishSpy = vi.fn();
  const beginHandoffSpy = vi.fn(() => finishHandoffSpy);
  const beginPublishSpy = vi.fn(() => finishPublishSpy);
  const performanceObserver = Object.assign(() => undefined, {
    readTimeMs: () => clockMs,
    beginGpuFrame: (options: Record<string, unknown>) => {
      startedFrames.push(options);
      return {
        barrier: vi.fn(),
        deviceWork: vi.fn(),
        beginHandoff: beginHandoffSpy,
        beginPublish: beginPublishSpy,
        finish: vi.fn(),
      };
    },
  });

  try {
    const completed = await f.owner.renderPresentation({
      ...base,
      scene: { ...scene },
      effectQualityScene: scene,
      geometry: reviewPresentedGeometry(scene, dimensions, 1.62),
      transition: { ...base.transition, blend: reviewCutTransitionAt(1.62, [plan])! },
      fps: 60,
      playback: true,
      preparationSignal: scope.signal,
      effectPixelLimit: working.width * working.height,
      readEffectPlaybackPressure: () => ({ resultTime: 1.62, readyFrames: 4 }),
      acquireOutput,
      performanceObserver,
    });
    expect(completed).not.toBe(false);
    expect(startedFrames[0]).toMatchObject({
      presentationMode: 'offscreen-bitmap',
      acquireTextureAtMs: 104,
      acquireTextureMs: 4,
    });
    expect(beginHandoffSpy).toHaveBeenCalledOnce();
    expect(finishHandoffSpy).toHaveBeenCalledExactlyOnceWith('completed');

    if (completed) {
      const finishPublish = completed.beginPublish?.();
      expect(beginPublishSpy).toHaveBeenCalledOnce();
      finishPublish?.('completed');
      expect(finishPublishSpy).toHaveBeenCalledExactlyOnceWith('completed');
      completed.release();
    }

    // Without beginGpuFrame, observePresentation and beginPublish are omitted.
    const plainObserver = Object.assign(() => undefined, {});
    const plain = await f.owner.renderPresentation({
      ...base,
      scene: { ...scene },
      effectQualityScene: scene,
      geometry: reviewPresentedGeometry(scene, dimensions, 1.64),
      transition: { ...base.transition, blend: reviewCutTransitionAt(1.64, [plan])! },
      fps: 60,
      playback: true,
      preparationSignal: scope.signal,
      effectPixelLimit: working.width * working.height,
      readEffectPlaybackPressure: () => ({ resultTime: 1.64, readyFrames: 4 }),
      acquireOutput,
      performanceObserver: plainObserver,
    });
    expect(present.mock.calls[1]![0].observePresentation).toBeUndefined();
    expect(plain).not.toBe(false);
    if (plain) {
      expect(plain.beginPublish).toBeUndefined();
      plain.release();
    }
  } finally {
    f.owner.dispose();
  }
});

it('emits 2x2 premultiplied rgba-data without 2D canvas allocation for outer and style solid fades', async () => {
  const f = fixture();
  try {
    const style = createQuickEditSourceStyle({
      id: 'style-fade',
      placement: {
        start: 1,
        end: 3,
        visualAnchor: anchorReviewVisualSource({ start: 1, end: 3 }),
      },
      appearance: { background: { enabled: false } },
      enter: { type: 'fade-black', duration: 0.8, color: '#204080' },
    });
    if (!style) throw new Error('Expected valid source style.');
    const segments = buildReviewTimeMap(4, []);
    const sourceStyles = projectQuickEditSourceStyles([style], segments, {
      background: scene.background,
    });
    const settings = createNeutralPresentationSettings();
    settings.fadeOut = { enabled: true, duration: 1, color: '#000000ff' };
    const planned = planReviewPresentationSequence({
      settings,
      mainDuration: 4,
      fragmentOffset: 0,
      includeBookends: true,
      rate: { numerator: 30, denominator: 1 },
    });
    if (!planned.ok) throw new Error('Expected valid outer fade plan.');
    const styledScene: PreviewScene = {
      ...scene,
      sourceStyles,
      outerFadePlan: planned.plan,
    };

    // 1. Style fade-black at t=1.2 (25% through 0.8s enter => fadeOpacity=0.5).
    await f.owner.render({
      ...f.input,
      scene: styledScene,
      geometry: reviewPresentedGeometry(styledScene, dimensions, 1.2),
      sourceTime: 1.2,
    });
    const styleFadeRoles = f.allocate.mock.calls.map(([role]) => role);
    expect(styleFadeRoles).not.toContain('preview-gpu-style-fade');
    expect(styleFadeRoles).not.toContain('preview-gpu-final-fades');
    const styleLayers = io.render.mock.calls[0]![0].layers as readonly GpuPreviewLayer[];
    const styleMain = styleLayers[0]!.source;
    if (!('kind' in styleMain) || styleMain.kind !== 'group')
      throw new Error('Expected style fade group.');
    const styleFadeLayer = styleMain.layers.at(-1)!;
    expect(styleFadeLayer.cache).toEqual({
      key: 'preview-gpu-style-fade',
      revision: '16,32,64,128',
    });
    expect(styleFadeLayer.source).toEqual({
      kind: 'rgba-data',
      width: 2,
      height: 2,
      data: new Uint8Array([16, 32, 64, 128, 16, 32, 64, 128, 16, 32, 64, 128, 16, 32, 64, 128]),
    });

    // 2. Outer fade-out at t=3.5 (30fps span=3.966667s, final 1s fadeOut => opacity=0.533333 => alpha 136).
    f.allocate.mockClear();
    io.render.mockClear();
    await f.owner.render({
      ...f.input,
      scene: styledScene,
      geometry: reviewPresentedGeometry(styledScene, dimensions, 3.5),
      sourceTime: 3.5,
    });
    expect(f.allocate.mock.calls.map(([role]) => role)).not.toContain('preview-gpu-final-fades');
    const outerLayers = io.render.mock.calls[0]![0].layers as readonly GpuPreviewLayer[];
    const outerFadeLayer = outerLayers.at(-1)!;
    expect(outerFadeLayer.cache).toEqual({
      key: 'preview-gpu-final-fades',
      revision: '0,0,0,136',
    });
    expect(outerFadeLayer.source).toEqual({
      kind: 'rgba-data',
      width: 2,
      height: 2,
      data: new Uint8Array([0, 0, 0, 136, 0, 0, 0, 136, 0, 0, 0, 136, 0, 0, 0, 136]),
    });
  } finally {
    f.owner.dispose();
  }
});

it('uploads solid fade rgba-data via writeTexture with reuse, retirement, and per-frame validation', async () => {
  const actual = await vi.importActual<
    typeof import('../../features/video/composition/canvas/gpu-preview')
  >('../../features/video/composition/canvas/gpu-preview');
  const createdTextures: Array<{
    id: number;
    width: number;
    height: number;
    format: GPUTextureFormat | undefined;
    destroy: ReturnType<typeof vi.fn>;
    createView: ReturnType<typeof vi.fn>;
  }> = [];
  let nextTextureId = 1;
  const makeTexture = (width: number, height: number, format?: GPUTextureFormat) => {
    const id = nextTextureId++;
    const tex = {
      id,
      width,
      height,
      format,
      createView: vi.fn(() => ({ textureId: id })),
      destroy: vi.fn(),
    };
    return tex;
  };
  const pass = {
    setScissorRect: vi.fn(),
    setPipeline: vi.fn(),
    setBindGroup: vi.fn(),
    draw: vi.fn(),
    end: vi.fn(),
  };
  const queue = {
    copyExternalImageToTexture: vi.fn(),
    writeTexture: vi.fn(),
    writeBuffer: vi.fn(),
    submit: vi.fn(),
    onSubmittedWorkDone: vi.fn(() => Promise.resolve()),
  };
  const device = {
    lost: new Promise<never>(() => {}),
    limits: { maxTextureDimension2D: 8192 },
    queue,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    createShaderModule: vi.fn(() => ({})),
    createRenderPipelineAsync: vi.fn(async () => ({ getBindGroupLayout: vi.fn(() => ({})) })),
    createComputePipelineAsync: vi.fn(async () => ({ getBindGroupLayout: vi.fn(() => ({})) })),
    createSampler: vi.fn(() => ({})),
    createBuffer: vi.fn(() => ({ destroy: vi.fn() })),
    createTexture: vi.fn(({ size, format }: { size: number[]; format?: GPUTextureFormat }) => {
      const tex = makeTexture(size[0] ?? 0, size[1] ?? 0, format);
      createdTextures.push(tex);
      return tex;
    }),
    importExternalTexture: vi.fn(() => ({})),
    createBindGroup: vi.fn(() => ({})),
    createCommandEncoder: vi.fn(() => ({
      beginRenderPass: vi.fn(() => pass),
      finish: vi.fn(() => ({})),
    })),
    pushErrorScope: vi.fn(),
    popErrorScope: vi.fn<() => Promise<{ message: string } | null>>(() => Promise.resolve(null)),
    destroy: vi.fn(),
  };
  const adapter = { requestDevice: vi.fn(async () => device) };
  const context = {
    configure: vi.fn(),
    unconfigure: vi.fn(),
    getCurrentTexture: vi.fn(() => makeTexture(64, 36, 'bgra8unorm')),
  };
  const bitmap = { close: vi.fn(), width: 64, height: 36 };
  vi.stubGlobal('navigator', {
    gpu: {
      requestAdapter: vi.fn(async () => adapter),
      getPreferredCanvasFormat: vi.fn(() => 'bgra8unorm'),
    },
  });
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      constructor(
        public width: number,
        public height: number
      ) {}
      getContext() {
        return context;
      }
      transferToImageBitmap() {
        return bitmap;
      }
    }
  );
  vi.stubGlobal(
    'VideoFrame',
    class {
      close = vi.fn();
    }
  );

  const reservations: Array<{ bytes: number; release: ReturnType<typeof vi.fn> }> = [];
  const reserve = vi.fn((bytes: number) => {
    const entry = { bytes, release: vi.fn() };
    reservations.push(entry);
    return { release: entry.release };
  });
  let renderer: GpuPreviewRenderer | null = null;
  try {
    renderer = await actual.createGpuPreviewRenderer({ reserve });
    if (!renderer) throw new Error('Expected GPU preview renderer.');
    const resources = {
      canvas: vi.fn(() => {
        throw new Error('Unexpected 2D canvas allocation for solid fade.');
      }),
      bytes: vi.fn(() => ({ release: vi.fn() })),
    } as unknown as RenderResources;
    const primitives = gpuLayers.createReviewGpuPrimitives(resources);
    const main: GpuPreviewGroup = {
      kind: 'group',
      output: { width: 64, height: 36 },
      logical: { width: 64, height: 36 },
      layers: [],
    };
    const buildFadeLayers = (opacity: number, color = '#000000') =>
      gpuLayers.reviewGpuFinishLayers({
        scene,
        dimensions: { canonical: { width: 64, height: 36 }, backing: { width: 64, height: 36 } },
        main,
        sourceTime: 0,
        resultTime: 0,
        primitives,
        watermark: null,
        blackout: { opacity, color },
      });
    const transfers: Array<{ kind: 'upload' | 'texture'; bytes: number }> = [];
    const observePhase = Object.assign(() => undefined, {
      recordGpuTransfer: (kind: 'upload' | 'texture', bytes: number) => {
        transfers.push({ kind, bytes });
      },
    });
    const signal = new AbortController().signal;

    // Frame 1: fade onset (opacity=0.25) allocates one 2x2 rgba8unorm texture and writes 16 bytes.
    await renderer.render({
      output: { width: 64, height: 36 },
      logical: { width: 64, height: 36 },
      layers: buildFadeLayers(0.25),
      signal,
      observePhase,
    });
    expect(queue.copyExternalImageToTexture).not.toHaveBeenCalled();
    expect(createdTextures).toHaveLength(1);
    const fadeTexture = createdTextures[0]!;
    expect(fadeTexture).toMatchObject({ width: 2, height: 2, format: 'rgba8unorm' });
    expect(queue.writeTexture).toHaveBeenCalledTimes(1);
    const [dest1, data1, layout1, extent1] = queue.writeTexture.mock.calls[0]!;
    expect(dest1).toEqual({ texture: fadeTexture });
    expect(
      new Uint8Array(data1 as ArrayBuffer, (layout1 as { offset?: number }).offset ?? 0, 16)
    ).toEqual(new Uint8Array([0, 0, 0, 64, 0, 0, 0, 64, 0, 0, 0, 64, 0, 0, 0, 64]));
    expect(layout1).toMatchObject({ bytesPerRow: 8, rowsPerImage: 2 });
    expect(extent1).toEqual([2, 2]);
    expect(transfers).toEqual([
      { kind: 'texture', bytes: 16 },
      { kind: 'upload', bytes: 16 },
    ]);
    expect(device.pushErrorScope).toHaveBeenCalledWith('validation');
    expect(device.popErrorScope).toHaveBeenCalledTimes(1);

    // Frame 2: fade progresses (opacity=0.5) => reuses same 2x2 texture in-place via writeTexture.
    transfers.length = 0;
    await renderer.render({
      output: { width: 64, height: 36 },
      logical: { width: 64, height: 36 },
      layers: buildFadeLayers(0.5),
      signal,
      observePhase,
    });
    expect(queue.copyExternalImageToTexture).not.toHaveBeenCalled();
    expect(createdTextures).toHaveLength(1);
    expect(fadeTexture.destroy).not.toHaveBeenCalled();
    expect(queue.writeTexture).toHaveBeenCalledTimes(2);
    const [dest2, data2, layout2] = queue.writeTexture.mock.calls[1]!;
    expect(dest2).toEqual({ texture: fadeTexture });
    expect(
      new Uint8Array(data2 as ArrayBuffer, (layout2 as { offset?: number }).offset ?? 0, 16)
    ).toEqual(new Uint8Array([0, 0, 0, 128, 0, 0, 0, 128, 0, 0, 0, 128, 0, 0, 0, 128]));
    expect(transfers).toEqual([{ kind: 'upload', bytes: 16 }]);

    // Frame 3: unchanged opacity=0.5 => zero uploads, zero new textures.
    transfers.length = 0;
    await renderer.render({
      output: { width: 64, height: 36 },
      logical: { width: 64, height: 36 },
      layers: buildFadeLayers(0.5),
      signal,
      observePhase,
    });
    expect(queue.copyExternalImageToTexture).not.toHaveBeenCalled();
    expect(createdTextures).toHaveLength(1);
    expect(queue.writeTexture).toHaveBeenCalledTimes(2);
    expect(transfers).toEqual([]);

    // Frame 4: fade ends (opacity=0) => 2x2 texture is retired and its 16-byte reservation released.
    const fadeReservation = reservations.find((entry) => entry.bytes === 16);
    expect(fadeReservation).toBeDefined();
    await renderer.render({
      output: { width: 64, height: 36 },
      logical: { width: 64, height: 36 },
      layers: buildFadeLayers(0),
      signal,
      observePhase,
    });
    expect(fadeTexture.destroy).toHaveBeenCalledOnce();
    expect(fadeReservation!.release).toHaveBeenCalledOnce();

    // Per-frame validation error surfacing remains intact on solid fade frames.
    device.popErrorScope.mockResolvedValueOnce({ message: 'solid fade validation failed' });
    await expect(
      renderer.render({
        output: { width: 64, height: 36 },
        logical: { width: 64, height: 36 },
        layers: buildFadeLayers(0.75),
        signal,
      })
    ).rejects.toThrow('solid fade validation failed');
    primitives.dispose();
  } finally {
    renderer?.dispose();
    vi.unstubAllGlobals();
  }
});

it('holds GL working raster across held frames and delayed GPU timing, then resumes after release', async () => {
  const f = fixture(1, true);
  const base = await dissolveInput(f);
  const { color: _color, ...timing } = base.transition.blend.plan;
  const plan = {
    ...timing,
    type: 'gl' as const,
    selection: createGlTransitionSelection('BowTie')!,
    easing: 'LINEAR' as const,
  };
  let clock = 0;
  let holdAdaptation = false;
  let deferNextGpuWork = false;
  let deferredGpuWorkDraw: Parameters<GpuPreviewRenderer['render']>[0] | undefined;
  const now = vi.spyOn(performance, 'now').mockImplementation(() => clock);
  const present = vi.fn(async (draw: Parameters<GpuPreviewRenderer['render']>[0]) => {
    draw.onSubmitted?.();
    clock += 190;
    if (deferNextGpuWork) {
      deferNextGpuWork = false;
      deferredGpuWorkDraw = draw;
      return;
    }
    draw.onGpuWork?.(70);
  });
  const canvas = {} as HTMLCanvasElement;
  const surface = { canvas, present, dispose: vi.fn() };
  io.create.mockResolvedValue({
    render: io.render,
    dispose: io.dispose,
    allocatedBytes: 0,
    measuresGpuWork: true,
    createSurface: () => surface,
  });
  const scope = new AbortController();
  const acquireOutput = () => ({ canvas, surface, release: vi.fn() });
  const working = { width: 160, height: 90 };
  const level1 = { width: 120, height: 67 };
  const level2 = { width: 89, height: 50 };
  const renderGlAt = async (resultTime: number) => {
    const frame = await f.owner.renderPresentation({
      ...base,
      scene: { ...scene },
      effectQualityScene: scene,
      geometry: reviewPresentedGeometry(scene, dimensions, resultTime),
      transition: { ...base.transition, blend: reviewCutTransitionAt(resultTime, [plan])! },
      fps: 30,
      playback: true,
      preparationSignal: scope.signal,
      effectPixelLimit: working.width * working.height,
      readEffectPlaybackPressure: () => ({
        resultTime,
        readyFrames: 0,
        ...(holdAdaptation ? { holdAdaptation: true } : {}),
      }),
      acquireOutput,
    });
    if (frame) frame.release();
    return { frame, drawn: present.mock.lastCall![0] };
  };

  try {
    // Two pressured frames leave quality one sample away from stepping down from level 0 to level 1.
    for (let step = 1; step <= 2; step++) {
      const result = await renderGlAt(1.6 + step / 30);
      expect(result.frame).not.toBe(false);
      expect(result.drawn.layers[0]?.source).toMatchObject({ output: working });
    }

    // Frame 3 completes present() before hold begins, while its GPU timing callback is still in flight.
    deferNextGpuWork = true;
    const inFlightBeforeHold = await renderGlAt(1.6 + 3 / 30);
    expect(inFlightBeforeHold.frame).not.toBe(false);
    expect(inFlightBeforeHold.drawn.layers[0]?.source).toMatchObject({ output: working });

    // Hold begins before the earlier in-flight GPU timing arrives: neither the delayed callback nor
    // subsequent pressured frames during the hold may step down the working raster.
    holdAdaptation = true;
    deferredGpuWorkDraw?.onGpuWork?.(70);
    for (let step = 4; step <= 6; step++) {
      const held = await renderGlAt(1.6 + step / 30);
      expect(held.frame).not.toBe(false);
      expect(held.drawn.layers[0]?.source).toMatchObject({ output: working });
    }

    // Releasing hold resumes adaptation from the preserved pressure state and steps down to level 1.
    holdAdaptation = false;
    const resumed = await renderGlAt(1.6 + 7 / 30);
    expect(resumed.frame).not.toBe(false);
    expect(resumed.drawn.layers[0]?.source).toMatchObject({ output: working });

    // Now at level 1: hold keeps level 1 without resetting to level 0 or stepping down to level 2.
    const adaptedLevel1 = await renderGlAt(1.6 + 8 / 30);
    expect(adaptedLevel1.frame).not.toBe(false);
    expect(adaptedLevel1.drawn.layers[0]?.source).toMatchObject({ output: level1 });

    holdAdaptation = true;
    for (let step = 9; step <= 11; step++) {
      const heldLevel1 = await renderGlAt(1.6 + step / 30);
      expect(heldLevel1.frame).not.toBe(false);
      expect(heldLevel1.drawn.layers[0]?.source).toMatchObject({ output: level1 });
    }

    // Releasing hold again lets level 1 resume adapting down to level 2 under sustained pressure.
    holdAdaptation = false;
    for (let step = 12; step <= 13; step++) {
      const postRelease = await renderGlAt(1.6 + step / 30);
      expect(postRelease.frame).not.toBe(false);
      expect(postRelease.drawn.layers[0]?.source).toMatchObject({ output: level1 });
    }
    const adaptedLevel2 = await renderGlAt(1.6 + 14 / 30);
    expect(adaptedLevel2.frame).not.toBe(false);
    expect(adaptedLevel2.drawn.layers[0]?.source).toMatchObject({ output: level2 });
  } finally {
    now.mockRestore();
    f.owner.dispose();
  }
});

it.each(['shrink', 'shift', 'overlay'] as const)(
  'keeps configured background stationary across Gallery WebGPU preview and export for %s split',
  async (mode) => {
    const snapshotLayers = (layers: readonly GpuPreviewLayer[]): GpuPreviewLayer[] =>
      layers.map((layer) => ({
        ...layer,
        source:
          'kind' in layer.source && layer.source.kind === 'group'
            ? { ...layer.source, layers: snapshotLayers(layer.source.layers) }
            : layer.source,
      }));
    const visitLayers = (
      layers: readonly GpuPreviewLayer[],
      result: GpuPreviewLayer[] = []
    ): GpuPreviewLayer[] => {
      for (const layer of layers) {
        result.push(layer);
        if ('kind' in layer.source && layer.source.kind === 'group')
          visitLayers(layer.source.layers, result);
      }
      return result;
    };
    const webcam = createQuickEditWebcam('camera', scene.source, scene.source);
    webcam.split = 'right';
    webcam.screenBehavior = mode;
    if (mode === 'shift') webcam.splitFraming = { ratio: '1/2', screenPan: { x: 0.3, y: 0 } };
    const background = updateQuickEditBackground(scene.background, { enabled: true });
    const splitScene: PreviewScene = {
      ...scene,
      background,
      windowHeader: DEFAULT_WINDOW_HEADER,
      webcam,
    };
    const camFrame = { close: vi.fn() } as unknown as VideoFrame;
    const camera = {
      source: scene.source,
      placement: webcam.placement,
      drawable: { videoFrame: () => camFrame },
    };
    const screen = quickEditWebcamScreenPlacementAt(webcam, 2, 2)!;

    for (const preparedScene of [false, true] as const) {
      const f = fixture(1, preparedScene);
      let capturedPresent: Parameters<GpuPreviewRenderer['render']>[0] | undefined;
      const present = vi.fn(async (request: Parameters<GpuPreviewRenderer['render']>[0]) => {
        capturedPresent = { ...request, layers: snapshotLayers(request.layers) };
      });
      const canvas = {} as HTMLCanvasElement;
      const surface = { canvas, present, dispose: vi.fn() };
      io.create.mockResolvedValue({
        render: io.render,
        dispose: io.dispose,
        allocatedBytes: 0,
        createSurface: () => surface,
      });
      try {
        const geometry = reviewPresentedGeometry(splitScene, dimensions, 2);
        let drawn: Parameters<GpuPreviewRenderer['render']>[0];
        if (preparedScene) {
          const presented = await f.owner.renderPresentation({
            ...f.input,
            scene: splitScene,
            geometry,
            camera,
            playback: true,
            acquireOutput: () => ({ canvas, surface, release: vi.fn() }),
          });
          expect(presented).not.toBe(false);
          if (presented) {
            expect(presented.preparedWindow).toBe(true);
            presented.release();
          }
          drawn = capturedPresent!;
        } else {
          expect(await f.owner.render({ ...f.input, scene: splitScene, geometry, camera })).toBe(
            true
          );
          drawn = io.render.mock.lastCall![0] as Parameters<GpuPreviewRenderer['render']>[0];
        }
        expect(f.allocate.mock.calls.some(([role]) => role === 'preview-gpu-split-fill')).toBe(
          false
        );
        const bgIndex = f.allocate.mock.calls.findIndex(
          ([role]) => role === 'preview-gpu-background'
        );
        const bgCanvas = f.allocate.mock.results[bgIndex]!.value.canvas;
        if (mode === 'overlay') {
          const root = drawn.layers[0]!.source;
          if (!('kind' in root) || root.kind !== 'group') throw new Error('Expected scene group.');
          expect(drawn.layers[0]!.inverse).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
          expect(visitLayers(root.layers).some((layer) => layer.source === bgCanvas)).toBe(true);
          expect(visitLayers(root.layers).some((layer) => layer.source === f.frame)).toBe(true);
          expect(drawn.layers.some((layer) => layer.source === camFrame)).toBe(true);
        } else {
          expect(drawn.layers[0]!.source).toBe(bgCanvas);
          expect(drawn.layers[0]!.rect).toEqual({ x: 0, y: 0, ...dimensions.canonical });
          expect(drawn.layers[0]!.inverse).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
          const paneLayer = drawn.layers[1]!;
          const fgNode =
            mode === 'shift' && 'kind' in paneLayer.source && paneLayer.source.kind === 'group'
              ? paneLayer.source.layers[0]!
              : paneLayer;
          expect(fgNode.inverse).toEqual(cameraSplitScreenInverse(screen, dimensions.canonical));
          const fgLayers = visitLayers([fgNode]);
          expect(fgLayers.some((layer) => layer.source === f.frame)).toBe(true);
          expect(fgLayers.some((layer) => layer.source === bgCanvas)).toBe(false);
          expect(drawn.layers.some((layer) => layer.source === camFrame)).toBe(true);
        }
      } finally {
        f.owner.dispose();
      }
    }
  }
);

it('keeps cut and style transitions on stationary background during camera split', async () => {
  const visitLayers = (
    layers: readonly GpuPreviewLayer[],
    result: GpuPreviewLayer[] = []
  ): GpuPreviewLayer[] => {
    for (const layer of layers) {
      result.push(layer);
      if ('kind' in layer.source && layer.source.kind === 'group')
        visitLayers(layer.source.layers, result);
    }
    return result;
  };
  const webcam = createQuickEditWebcam('camera', scene.source, scene.source);
  webcam.split = 'right';
  webcam.screenBehavior = 'shrink';
  const baseBackground = updateQuickEditBackground(scene.background, {
    enabled: true,
    type: 'solid',
    color: '#112233',
  });
  const altBackground = updateQuickEditBackground(scene.background, {
    enabled: true,
    type: 'solid',
    color: '#445566',
  });
  const camFrame = { close: vi.fn() } as unknown as VideoFrame;
  const camera = {
    source: scene.source,
    placement: webcam.placement,
    drawable: { videoFrame: () => camFrame },
  };
  const screen = quickEditWebcamScreenPlacementAt(webcam, 2, 2)!;

  // 1. Cut dissolve with unchanged background: single stationary background + warped foreground dissolve.
  {
    const f = fixture(1, false);
    try {
      const base = await dissolveInput(f);
      const cutScene: PreviewScene = { ...scene, background: baseBackground, webcam };
      const geometry = reviewPresentedGeometry(cutScene, dimensions, 2);
      expect(
        await f.owner.render({
          ...base,
          scene: cutScene,
          geometry,
          camera,
          sourceTime: 2,
        })
      ).toBe(true);
      const drawn = io.render.mock.lastCall![0] as Parameters<GpuPreviewRenderer['render']>[0];
      expect(f.allocate.mock.calls.some(([role]) => role === 'preview-gpu-split-fill')).toBe(false);
      const bgIndex = f.allocate.mock.calls.findIndex(
        ([role]) => role === 'preview-gpu-background'
      );
      const bgCanvas = f.allocate.mock.results[bgIndex]!.value.canvas;
      expect(drawn.layers[0]!.source).toBe(bgCanvas);
      expect(drawn.layers[1]!.inverse).toEqual(
        cameraSplitScreenInverse(screen, dimensions.canonical)
      );
      expect(visitLayers([drawn.layers[1]!]).some((layer) => layer.source === bgCanvas)).toBe(
        false
      );
    } finally {
      f.owner.dispose();
    }
  }

  // 2. Style dissolve changing background: full-canvas background transition + warped foreground dissolve.
  {
    const f = fixture(1, false);
    try {
      const segments = buildReviewTimeMap(6, []);
      const style = createQuickEditSourceStyle({
        id: 'style-dissolve',
        placement: {
          start: 1.5,
          end: 5,
          visualAnchor: [{ start: 1.5, end: 5, offset: 0, rate: 1 }],
        },
        appearance: { background: altBackground },
        enter: { type: 'dissolve', duration: 1 },
      })!;
      const styleScene: PreviewScene = {
        ...scene,
        background: baseBackground,
        webcam,
        sourceStyles: projectQuickEditSourceStyles([style], segments, {
          background: baseBackground,
        }),
      };
      const geometry = reviewPresentedGeometry(styleScene, dimensions, 1.75);
      expect(
        await f.owner.render({ ...f.input, scene: styleScene, geometry, sourceTime: 1.75, camera })
      ).toBe(true);
      const drawn = io.render.mock.lastCall![0] as Parameters<GpuPreviewRenderer['render']>[0];
      expect(f.allocate.mock.calls.some(([role]) => role === 'preview-gpu-split-fill')).toBe(false);
      const bgTransition = drawn.layers[0]!.source;
      if (!('kind' in bgTransition) || bgTransition.kind !== 'group')
        throw new Error('Expected full-canvas background transition group.');
      expect(drawn.layers[0]!.inverse).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
      expect(bgTransition.layers).toHaveLength(2);
      expect(drawn.layers[1]!.inverse).toEqual(
        cameraSplitScreenInverse(screen, dimensions.canonical)
      );
      const bgIndex = f.allocate.mock.calls.findIndex(
        ([role]) => role === 'preview-gpu-background'
      );
      const bgCanvas = f.allocate.mock.results[bgIndex]!.value.canvas;
      expect(visitLayers([drawn.layers[1]!]).some((layer) => layer.source === bgCanvas)).toBe(
        false
      );
    } finally {
      f.owner.dispose();
    }
  }

  // 3. Style fade-black during split: fade covers stationary background and warped foreground before webcam.
  {
    const f = fixture(1, false);
    try {
      const segments = buildReviewTimeMap(6, []);
      const style = createQuickEditSourceStyle({
        id: 'style-fade',
        placement: {
          start: 1.5,
          end: 5,
          visualAnchor: [{ start: 1.5, end: 5, offset: 0, rate: 1 }],
        },
        appearance: { background: altBackground },
        enter: { type: 'fade-black', duration: 1, color: '#000000' },
      })!;
      const styleScene: PreviewScene = {
        ...scene,
        background: baseBackground,
        webcam,
        sourceStyles: projectQuickEditSourceStyles([style], segments, {
          background: baseBackground,
        }),
      };
      const geometry = reviewPresentedGeometry(styleScene, dimensions, 1.75);
      expect(
        await f.owner.render({ ...f.input, scene: styleScene, geometry, sourceTime: 1.75, camera })
      ).toBe(true);
      const drawn = io.render.mock.lastCall![0] as Parameters<GpuPreviewRenderer['render']>[0];
      expect(f.allocate.mock.calls.some(([role]) => role === 'preview-gpu-split-fill')).toBe(false);
      expect(drawn.layers[1]!.inverse).toEqual(
        cameraSplitScreenInverse(screen, dimensions.canonical)
      );
      expect(drawn.layers[2]!.cache?.key).toBe('preview-gpu-style-fade');
      expect(drawn.layers.findIndex((layer) => layer.source === camFrame)).toBeGreaterThan(2);
    } finally {
      f.owner.dispose();
    }
  }
});

it.each(['shrink', 'shift', 'interpolated'] as const)(
  'keeps shapes and attached text inside the warped split foreground while background stays stationary (%s)',
  async (mode) => {
    const snapshotLayers = (layers: readonly GpuPreviewLayer[]): GpuPreviewLayer[] =>
      layers.map((layer) => ({
        ...layer,
        source:
          'kind' in layer.source && layer.source.kind === 'group'
            ? { ...layer.source, layers: snapshotLayers(layer.source.layers) }
            : layer.source,
      }));
    const visitLayers = (
      layers: readonly GpuPreviewLayer[],
      result: GpuPreviewLayer[] = []
    ): GpuPreviewLayer[] => {
      for (const layer of layers) {
        result.push(layer);
        if ('kind' in layer.source && layer.source.kind === 'group')
          visitLayers(layer.source.layers, result);
      }
      return result;
    };
    const webcam = createQuickEditWebcam('camera', scene.source, scene.source);
    webcam.split = 'right';
    webcam.screenBehavior = mode === 'shift' ? 'shift' : 'shrink';
    if (mode === 'shift') webcam.splitFraming = { ratio: '1/2', screenPan: { x: 0.3, y: 0 } };
    if (mode === 'interpolated') {
      webcam.positions = [
        {
          id: 'to-shift',
          time: 1.7,
          placement: webcam.placement,
          split: 'right',
          screenBehavior: 'shift',
          splitFraming: { ratio: '1/2', screenPan: { x: 0.3, y: 0 } },
          transition: { type: 'ease-in-out', duration: 0.6 },
        },
      ];
    }
    const rectShape = { ...createReviewRectangle(0, 6, 0), id: 'gpu-rect' };
    const ellipseShape = {
      ...switchReviewShape(createReviewRectangle(0, 6, 1), 'ellipse'),
      id: 'gpu-ellipse',
    };
    const lineShape = {
      ...switchReviewShape(createReviewRectangle(0, 6, 2), 'line'),
      id: 'gpu-line',
    };
    const arrowShape = {
      ...switchReviewShape(createReviewRectangle(0, 6, 3), 'arrow'),
      id: 'gpu-arrow',
    };
    const parentedTitle = {
      ...createReviewAnnotationTextClip('gpu-parented', 'Label', 0, 6, 4),
      parent: shapeParent(rectShape.id, rectShape),
    };
    const background = updateQuickEditBackground(scene.background, { enabled: true });
    const splitScene: PreviewScene = {
      ...scene,
      background,
      windowHeader: DEFAULT_WINDOW_HEADER,
      webcam,
      annotationEffects: {
        lane: {
          enabled: true,
          instances: [],
          shapeClips: [rectShape, ellipseShape, lineShape, arrowShape],
          textClips: [parentedTitle],
        },
        segments: [],
        snapshots: [],
      },
    };
    const camFrame = { close: vi.fn() } as unknown as VideoFrame;
    const camera = {
      source: scene.source,
      placement: webcam.placement,
      drawable: { videoFrame: () => camFrame },
    };
    const time = 2;
    const screen = quickEditWebcamScreenPlacementAt(webcam, time, time)!;
    if (mode === 'interpolated') {
      expect(screen.width).toBeGreaterThan(0.49);
      expect(screen.width).toBeLessThan(1);
      expect(screen.clip).toBeDefined();
    }

    for (const preparedScene of [false, true] as const) {
      const f = fixture(1, preparedScene);
      let capturedPresent: Parameters<GpuPreviewRenderer['render']>[0] | undefined;
      const present = vi.fn(async (request: Parameters<GpuPreviewRenderer['render']>[0]) => {
        capturedPresent = { ...request, layers: snapshotLayers(request.layers) };
      });
      const canvas = {} as HTMLCanvasElement;
      const surface = { canvas, present, dispose: vi.fn() };
      io.create.mockResolvedValue({
        render: io.render,
        dispose: io.dispose,
        allocatedBytes: 0,
        createSurface: () => surface,
      });
      try {
        const geometry = reviewPresentedGeometry(splitScene, dimensions, time);
        let drawn: Parameters<GpuPreviewRenderer['render']>[0];
        if (preparedScene) {
          const presented = await f.owner.renderPresentation({
            ...f.input,
            scene: splitScene,
            geometry,
            sourceTime: time,
            camera,
            playback: true,
            acquireOutput: () => ({ canvas, surface, release: vi.fn() }),
          });
          expect(presented).not.toBe(false);
          if (presented) presented.release();
          drawn = capturedPresent!;
        } else {
          expect(
            await f.owner.render({
              ...f.input,
              scene: splitScene,
              geometry,
              sourceTime: time,
              camera,
            })
          ).toBe(true);
          drawn = io.render.mock.lastCall![0] as Parameters<GpuPreviewRenderer['render']>[0];
        }
        const bgIndex = f.allocate.mock.calls.findIndex(
          ([role]) => role === 'preview-gpu-background'
        );
        const bgCanvas = f.allocate.mock.results[bgIndex]!.value.canvas;
        const graphicCanvases = f.allocate.mock.calls
          .map(([role], index) =>
            role === 'preview-gpu-annotation-text'
              ? f.allocate.mock.results[index]!.value.canvas
              : null
          )
          .filter((item): item is HTMLCanvasElement => item !== null);
        expect(graphicCanvases.length).toBeGreaterThan(0);

        expect(drawn.layers[0]!.source).toBe(bgCanvas);
        expect(drawn.layers[0]!.inverse).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
        const paneLayer = drawn.layers[1]!;
        const fgNode =
          screen.clip && 'kind' in paneLayer.source && paneLayer.source.kind === 'group'
            ? paneLayer.source.layers[0]!
            : paneLayer;
        expect(fgNode.inverse).toEqual(cameraSplitScreenInverse(screen, dimensions.canonical));
        const fgLayers = visitLayers([fgNode]);
        expect(fgLayers.some((layer) => layer.source === f.frame)).toBe(true);
        expect(fgLayers.some((layer) => layer.source === bgCanvas)).toBe(false);
        for (const graphicCanvas of graphicCanvases) {
          expect(fgLayers.some((layer) => layer.source === graphicCanvas)).toBe(true);
          expect(
            visitLayers(drawn.layers.slice(2)).some((layer) => layer.source === graphicCanvas)
          ).toBe(false);
        }
        expect(drawn.layers.some((layer) => layer.source === camFrame)).toBe(true);
      } finally {
        f.owner.dispose();
      }
    }
  }
);

it('uses premultiplied weighted alpha interpolation for split dissolve in GPU preview and export', async () => {
  type Pixel = [number, number, number, number];
  const evalGroup = (group: GpuPreviewGroup, sides: readonly [Pixel, Pixel]): Pixel => {
    let dst: Pixel = [0, 0, 0, 0];
    for (const [index, layer] of group.layers.entries()) {
      const src = sides[index]!;
      const opacity = layer.opacity ?? 1;
      const sr = src[0] * opacity;
      const sg = src[1] * opacity;
      const sb = src[2] * opacity;
      const sa = src[3] * opacity;
      if (layer.blend === 'add') {
        dst = [
          Math.min(1, dst[0] + sr),
          Math.min(1, dst[1] + sg),
          Math.min(1, dst[2] + sb),
          Math.min(1, dst[3] + sa),
        ];
      } else {
        const inv = 1 - sa;
        dst = [sr + dst[0] * inv, sg + dst[1] * inv, sb + dst[2] * inv, sa + dst[3] * inv];
      }
    }
    return dst;
  };
  const overBg = (fg: Pixel, bg: Pixel): Pixel => {
    const inv = 1 - fg[3];
    return [fg[0] + bg[0] * inv, fg[1] + bg[1] * inv, fg[2] + bg[2] * inv, fg[3] + bg[3] * inv];
  };
  const expectPixel = (actual: Pixel, expected: Pixel) => {
    for (let c = 0; c < 4; c++) expect(actual[c]).toBeCloseTo(expected[c]!, 5);
  };
  const snapshotLayers = (layers: readonly GpuPreviewLayer[]): GpuPreviewLayer[] =>
    layers.map((layer) => ({
      ...layer,
      source:
        'kind' in layer.source && layer.source.kind === 'group'
          ? { ...layer.source, layers: snapshotLayers(layer.source.layers) }
          : layer.source,
    }));

  const webcam = createQuickEditWebcam('camera', scene.source, scene.source);
  webcam.split = 'right';
  webcam.screenBehavior = 'shrink';
  const baseBackground = updateQuickEditBackground(scene.background, {
    enabled: true,
    type: 'solid',
    color: '#142850',
  });
  const altBackground = updateQuickEditBackground(scene.background, {
    enabled: true,
    type: 'solid',
    color: '#142850',
    layout: { padding: 64, cornerRadius: 12 },
  });
  const camFrame = { close: vi.fn() } as unknown as VideoFrame;
  const camera = {
    source: scene.source,
    placement: webcam.placement,
    drawable: { videoFrame: () => camFrame },
  };
  const bg: Pixel = [20 / 255, 40 / 255, 80 / 255, 1];
  const red: Pixel = [1, 0, 0, 1];
  const blue: Pixel = [0, 0, 1, 1];
  const green: Pixel = [0, 1, 0, 1];
  const clear: Pixel = [0, 0, 0, 0];

  for (const preparedScene of [false, true] as const) {
    const f = fixture(1, preparedScene);
    let capturedPresent: Parameters<GpuPreviewRenderer['render']>[0] | undefined;
    const present = vi.fn(async (request: Parameters<GpuPreviewRenderer['render']>[0]) => {
      capturedPresent = { ...request, layers: snapshotLayers(request.layers) };
    });
    const canvas = {} as HTMLCanvasElement;
    const surface = { canvas, present, dispose: vi.fn() };
    io.create.mockResolvedValue({
      render: io.render,
      dispose: io.dispose,
      allocatedBytes: 0,
      createSurface: () => surface,
    });
    const runFrame = async (
      input: Omit<Parameters<typeof f.owner.render>[0], 'context'>
    ): Promise<Parameters<GpuPreviewRenderer['render']>[0]> => {
      if (preparedScene) {
        const out = await f.owner.renderPresentation({
          ...input,
          playback: true,
          acquireOutput: () => ({ canvas, surface, release: vi.fn() }),
        });
        expect(out).not.toBe(false);
        if (out) out.release();
        return capturedPresent!;
      }
      expect(await f.owner.render({ ...input, context: f.input.context })).toBe(true);
      return io.render.mock.lastCall![0] as Parameters<GpuPreviewRenderer['render']>[0];
    };

    try {
      const base = await dissolveInput(f);
      const cutScene: PreviewScene = { ...scene, background: baseBackground, webcam };
      const geometry = reviewPresentedGeometry(cutScene, dimensions, 2);

      // 1. Cut dissolve at p=0, p=0.5, p=1 on transparent split foreground endpoints.
      for (const progress of [0, 0.5, 1] as const) {
        const drawn = await runFrame({
          ...base,
          scene: cutScene,
          geometry,
          camera,
          sourceTime: 2,
          transition: {
            ...base.transition,
            blend: { ...base.transition.blend, incoming: progress },
          },
        });
        const fgGroup = drawn.layers[1]!.source;
        if (!('kind' in fgGroup) || fgGroup.kind !== 'group')
          throw new Error('Expected foreground dissolve group.');
        expect(fgGroup.layers).toHaveLength(2);
        expect(fgGroup.layers[0]!.opacity).toBeCloseTo(1 - progress, 5);
        expect(fgGroup.layers[0]!.blend).toBeUndefined();
        expect(fgGroup.layers[1]!.opacity).toBeCloseTo(progress, 5);
        expect(fgGroup.layers[1]!.blend).toBe('add');
        const outW = 1 - progress;
        const inW = progress;
        expectPixel(overBg(evalGroup(fgGroup, [red, clear]), bg), [
          outW + bg[0] * inW,
          bg[1] * inW,
          bg[2] * inW,
          1,
        ]);
        expectPixel(evalGroup(fgGroup, [red, blue]), [outW, 0, inW, 1]);
        expectPixel(overBg(evalGroup(fgGroup, [clear, green]), bg), [
          bg[0] * outW,
          inW + bg[1] * outW,
          bg[2] * outW,
          1,
        ]);
      }

      // 2. Style dissolve at midpoint (p=0.5) on transparent split foreground endpoints.
      const segments = buildReviewTimeMap(6, []);
      const style = createQuickEditSourceStyle({
        id: 'style-split-dissolve',
        placement: {
          start: 1.5,
          end: 5,
          visualAnchor: anchorReviewVisualSource({ start: 1.5, end: 5 }),
        },
        appearance: { background: altBackground },
        enter: { type: 'dissolve', duration: 1 },
      })!;
      const styleScene: PreviewScene = {
        ...scene,
        background: baseBackground,
        webcam,
        sourceStyles: projectQuickEditSourceStyles([style], segments, {
          background: baseBackground,
        }),
      };
      const styleDrawn = await runFrame({
        ...f.input,
        scene: styleScene,
        geometry: reviewPresentedGeometry(styleScene, dimensions, 2),
        sourceTime: 2,
        camera,
      });
      const styleFg = styleDrawn.layers[1]!.source;
      if (!('kind' in styleFg) || styleFg.kind !== 'group')
        throw new Error('Expected style foreground dissolve group.');
      expect(styleFg.layers[0]!.opacity).toBeCloseTo(0.5, 5);
      expect(styleFg.layers[0]!.blend).toBeUndefined();
      expect(styleFg.layers[1]!.opacity).toBeCloseTo(0.5, 5);
      expect(styleFg.layers[1]!.blend).toBe('add');
      expectPixel(overBg(evalGroup(styleFg, [red, clear]), bg), [
        0.5 + bg[0] * 0.5,
        bg[1] * 0.5,
        bg[2] * 0.5,
        1,
      ]);

      // 3. Ordinary non-split dissolve preserves opaque source-over fast path.
      const ordinaryScene: PreviewScene = { ...scene, background: baseBackground };
      const ordinaryDrawn = await runFrame({
        ...base,
        scene: ordinaryScene,
        geometry: reviewPresentedGeometry(ordinaryScene, dimensions, 2),
        sourceTime: 2,
        transition: {
          ...base.transition,
          blend: { ...base.transition.blend, incoming: 0.5 },
        },
      });
      const ordinaryGroup = ordinaryDrawn.layers[0]!.source;
      if (!('kind' in ordinaryGroup) || ordinaryGroup.kind !== 'group')
        throw new Error('Expected ordinary dissolve group.');
      expect(ordinaryGroup.layers[0]!.opacity).toBe(1);
      expect(ordinaryGroup.layers[0]!.blend).toBeUndefined();
      expect(ordinaryGroup.layers[1]!.opacity).toBe(0.5);
      expect(ordinaryGroup.layers[1]!.blend).toBeUndefined();
    } finally {
      f.owner.dispose();
    }
  }
});

it('applies authored GL transition to distinct solid split backgrounds at midpoint for cut and style', async () => {
  const webcam = createQuickEditWebcam('camera', scene.source, scene.source);
  webcam.split = 'right';
  webcam.screenBehavior = 'shrink';
  const leftBg = updateQuickEditBackground(scene.background, {
    enabled: true,
    type: 'solid',
    color: '#112233',
  });
  const rightBg = updateQuickEditBackground(scene.background, {
    enabled: true,
    type: 'solid',
    color: '#445566',
  });
  const selection = createGlTransitionSelection('BowTie')!;
  const camFrame = { close: vi.fn() } as unknown as VideoFrame;
  const camera = {
    source: scene.source,
    placement: webcam.placement,
    drawable: { videoFrame: () => camFrame },
  };
  const screen = quickEditWebcamScreenPlacementAt(webcam, 2, 2)!;

  // 1. Style GL transition at midpoint (p=0.5): stationary background uses authored GL transition.
  {
    const f = fixture(1, false);
    try {
      const segments = buildReviewTimeMap(6, []);
      const style = createQuickEditSourceStyle({
        id: 'style-gl-split',
        placement: {
          start: 1.5,
          end: 5,
          visualAnchor: anchorReviewVisualSource({ start: 1.5, end: 5 }),
        },
        appearance: { background: rightBg },
        enter: { type: 'gl', selection, easing: 'LINEAR', duration: 1 },
      })!;
      const styleScene: PreviewScene = {
        ...scene,
        background: leftBg,
        webcam,
        sourceStyles: projectQuickEditSourceStyles([style], segments, { background: leftBg }),
      };
      expect(
        await f.owner.render({
          ...f.input,
          scene: styleScene,
          geometry: reviewPresentedGeometry(styleScene, dimensions, 2),
          sourceTime: 2,
          camera,
        })
      ).toBe(true);
      const drawn = io.render.mock.lastCall![0] as Parameters<GpuPreviewRenderer['render']>[0];
      const bgGroup = drawn.layers[0]!.source;
      if (!('kind' in bgGroup) || bgGroup.kind !== 'group')
        throw new Error('Expected GL background transition group.');
      expect(drawn.layers[0]!.inverse).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
      expect(bgGroup.composition).toEqual({ kind: 'gl-transition', selection, progress: 0.5 });
      expect(bgGroup.layers).toHaveLength(2);
      expect(bgGroup.layers.map((layer) => layer.opacity)).toEqual([1, 1]);
      expect(bgGroup.layers[0]!.source).not.toBe(bgGroup.layers[1]!.source);
      const fgGroup = drawn.layers[1]!.source;
      if (!('kind' in fgGroup) || fgGroup.kind !== 'group')
        throw new Error('Expected GL foreground group.');
      expect(drawn.layers[1]!.inverse).toEqual(
        cameraSplitScreenInverse(screen, dimensions.canonical)
      );
      expect(fgGroup.composition).toEqual({ kind: 'gl-transition', selection, progress: 0.5 });
    } finally {
      f.owner.dispose();
    }
  }

  // 2. Cut GL transition at midpoint (p=0.5) and endpoints (p=0, p=1) with distinct backgrounds.
  {
    const f = fixture(1, false);
    try {
      const base = await dissolveInput(f);
      const { color: _color, ...timing } = base.transition.blend.plan;
      const glPlan = { ...timing, type: 'gl' as const, selection, easing: 'LINEAR' as const };
      const segments = buildReviewTimeMap(6, []);
      const rightStyle = createQuickEditSourceStyle({
        id: 'cut-gl-right',
        placement: {
          start: 2,
          end: 6,
          visualAnchor: anchorReviewVisualSource({ start: 2, end: 6 }),
        },
        appearance: { background: rightBg },
      })!;
      const cutScene: PreviewScene = {
        ...scene,
        background: leftBg,
        webcam,
        sourceStyles: projectQuickEditSourceStyles([rightStyle], segments, { background: leftBg }),
      };
      const renderCut = async (progress: number) => {
        expect(
          await f.owner.render({
            ...base,
            scene: cutScene,
            geometry: reviewPresentedGeometry(cutScene, dimensions, 1.75),
            sourceTime: 1.75,
            camera,
            transition: {
              ...base.transition,
              blend: { ...base.transition.blend, plan: glPlan, incoming: progress },
            },
          })
        ).toBe(true);
        return io.render.mock.lastCall![0] as Parameters<GpuPreviewRenderer['render']>[0];
      };
      const midDrawn = await renderCut(0.5);
      const midBg = midDrawn.layers[0]!.source;
      if (!('kind' in midBg) || midBg.kind !== 'group')
        throw new Error('Expected cut GL background transition group.');
      expect(midBg.composition).toEqual({ kind: 'gl-transition', selection, progress: 0.5 });
      expect(midBg.layers.map((layer) => layer.opacity)).toEqual([1, 1]);
      expect(midBg.layers[0]!.source).not.toBe(midBg.layers[1]!.source);

      // Exact endpoints short-circuit to outgoing / incoming background without redundant GL group.
      const p0Drawn = await renderCut(0);
      const p1Drawn = await renderCut(1);
      expect('kind' in p0Drawn.layers[0]!.source).toBe(false);
      expect('kind' in p1Drawn.layers[0]!.source).toBe(false);
      expect(p0Drawn.layers[0]!.source).not.toBe(p1Drawn.layers[0]!.source);
    } finally {
      f.owner.dispose();
    }
  }
});

function groups(layers: readonly GpuPreviewLayer[]): GpuPreviewGroup[] {
  return layers.flatMap(({ source }) =>
    'layers' in source ? [source, ...groups(source.layers)] : []
  );
}
