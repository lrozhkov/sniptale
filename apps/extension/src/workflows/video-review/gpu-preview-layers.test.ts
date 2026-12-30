import { validateGpuPreviewFrame } from '../../features/video/composition/canvas/gpu-preview-plan';
import { createReviewRectangle } from '../../features/video/review/annotation-effects/shape';
import { reviewGpuAnnotationLayer } from './gpu-preview-annotations';
import { expect, it, vi } from 'vitest';
import {
  createReviewGpuPrimitives,
  reviewGpuViewportAnnotationLayers,
  applyReviewGpuSpotlightFrames,
  reviewGpuContentLayers,
  reviewGpuFinishLayers,
} from './gpu-preview-layers';
import { reviewPresentedGeometry, reviewGpuSourcePlane } from './gpu-preview-geometry';
import { cameraSplitScreenInverse } from '../../features/video/composition/camera-split';
import {
  createQuickEditWebcam,
  quickEditWebcamScreenPlacementAt,
} from '../../features/video/review/advanced/webcam';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { createQuickEditSpotlight } from '../../features/video/project/scene/focus-appearance';
import type { RenderResources } from '../../features/video/composition/canvas/render-resources';
import type {
  GpuPreviewGroup,
  GpuPreviewLayer,
} from '../../features/video/composition/canvas/gpu-preview';
import type { PreviewScene } from './preview-scene';
import { REVIEW_CLICK_DEFAULT } from '../../features/video/review/advanced/click-animation';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1] as const;
const size = { width: 640, height: 360 };
const dimensions = { canonical: size, backing: { width: 320, height: 180 } };
const scene: PreviewScene = {
  source: size,
  background: { enabled: false },
  zoomRegions: [],
  comments: [],
  keys: [],
  clicks: [],
};
function fixture() {
  const release = vi.fn();
  const drawImage = vi.fn();
  const context = () => ({
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    closePath: vi.fn(),
    roundRect: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    scale: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    fill: vi.fn(),
    fillRect: vi.fn(),
    fillText: vi.fn(),
    strokeText: vi.fn(),
    measureText: vi.fn((text: string) => ({
      width: 7 * text.length,
      actualBoundingBoxLeft: 1,
      actualBoundingBoxRight: 7 * text.length,
      actualBoundingBoxAscent: 8,
      actualBoundingBoxDescent: 3,
    })),
    arc: vi.fn(),
    stroke: vi.fn(),
    drawImage,
    globalAlpha: 1,
    fillStyle: '#000000',
  });
  const resources = {
    canvas: vi.fn((_role: string, target: typeof size) => ({
      canvas: { ...target },
      context: context(),
      release,
    })),
    bytes: vi.fn(() => ({ release })),
  } as unknown as RenderResources;
  const primitives = createReviewGpuPrimitives(resources);
  const main: GpuPreviewGroup = {
    kind: 'group',
    output: dimensions.backing,
    logical: size,
    layers: [],
  };
  const caption: GpuPreviewLayer = {
    source: { width: 320, height: 180 } as HTMLCanvasElement,
    rect: { x: 0, y: 0, ...size },
    inverse: identity,
  };
  return { primitives, main, caption, resources, release, drawImage };
}
function visit(layers: readonly GpuPreviewLayer[], result: GpuPreviewLayer[] = []) {
  for (const layer of layers) {
    result.push(layer);
    if ('kind' in layer.source && layer.source.kind === 'group') visit(layer.source.layers, result);
  }
  return result;
}

it('composes split screen and borrowed camera pixels with a silhouette mask on the GPU', () => {
  const f = fixture();
  const webcam = createQuickEditWebcam('camera', size, size);
  webcam.split = 'left';
  webcam.mirrored = true;
  const frame = { close: vi.fn() } as unknown as VideoFrame;
  const layers = reviewGpuFinishLayers({
    scene: { ...scene, webcam },
    dimensions,
    main: f.main,
    camera: {
      source: size,
      placement: webcam.placement,
      drawable: {
        videoFrame: () => frame,
        orientation: { rotation: 90, flip: true },
      },
    },
    sourceTime: 2,
    resultTime: 2,
    primitives: f.primitives,
    caption: f.caption,
    watermark: null,
  });
  const flattened = visit(layers);
  const video = flattened.find((layer) => layer.source === frame)!;
  expect(video).toBeDefined();
  expect(video.inverse[0]).toBe(-1);
  expect(video.orientation).toEqual({ rotation: 90, flip: true });
  expect(flattened.some((layer) => layer.blend === 'mask')).toBe(true);
  expect(f.drawImage).not.toHaveBeenCalled();
  expect(frame.close).not.toHaveBeenCalled();
  f.primitives.dispose();
  expect(f.release).toHaveBeenCalled();
});

it('fuses the unmirrored camera mask into its draw and omits an inactive shadow', () => {
  const f = fixture();
  const webcam = createQuickEditWebcam('camera', size, size);
  const frame = {} as VideoFrame;
  const layers = reviewGpuFinishLayers({
    scene: { ...scene, webcam },
    dimensions,
    main: f.main,
    camera: {
      source: size,
      placement: webcam.placement,
      drawable: { videoFrame: () => frame },
    },
    sourceTime: 2,
    resultTime: 2,
    primitives: f.primitives,
    watermark: null,
  });
  expect(layers).toHaveLength(2);
  expect(layers[1]).toMatchObject({
    source: frame,
    alphaMask: { source: size, rect: { x: 0, y: 0, ...size } },
  });
  expect(f.resources.canvas).not.toHaveBeenCalledWith(
    'preview-gpu-camera-shadow',
    expect.anything()
  );
  f.primitives.dispose();
});

it('keeps watermark before captions and both final fades after captions', () => {
  const f = fixture();
  const draw = vi.fn();
  const layers = reviewGpuFinishLayers({
    scene,
    dimensions,
    main: f.main,
    sourceTime: 2,
    resultTime: 2,
    primitives: f.primitives,
    caption: f.caption,
    watermark: { draw, dispose: vi.fn(), bounds: { x: 0, y: 0, width: 1, height: 1 } },
    blackout: { opacity: 0.5, color: '#000000' },
  });
  expect(draw).toHaveBeenCalledOnce();
  expect(layers.indexOf(f.caption)).toBe(layers.length - 2);
  f.primitives.dispose();
});

it('admits annotation payloads before rasterization and releases completed bitmap batches', async () => {
  const f = fixture();
  const order: string[] = [];
  const batchRelease = vi.fn();
  const annotations = {
    describe: vi.fn(() => [{ plan: { renderDimensions: { width: 100, height: 80 } } }]),
    prepareGpu: vi.fn(async () => {
      order.push('render');
      return { entries: [], release: batchRelease, retain: () => ({ release() {} }) };
    }),
  } as unknown as Parameters<typeof reviewGpuContentLayers>[0]['annotations'];
  const geometry = reviewPresentedGeometry(scene, dimensions, 2);
  await reviewGpuContentLayers({
    scene,
    dimensions,
    base: geometry.layout,
    geometry,
    sourceTime: 2,
    fps: 30,
    original: f.main,
    primitives: f.primitives,
    annotations,
    admit: (sizes) => {
      order.push('admit');
      expect(sizes).toEqual([{ width: 100, height: 80 }]);
    },
    signal: new AbortController().signal,
  });
  expect(order).toEqual(['admit', 'render']);
  expect(batchRelease).toHaveBeenCalledOnce();
  f.primitives.dispose();
});

it.each([
  { preparedWindow: true, preset: 'fade', bounded: true },
  { preparedWindow: true, preset: 'tracking', bounded: false },
  { preparedWindow: false, preset: 'fade', bounded: false },
] as const)(
  'preserves animated text order and placement with $preset and preparation $preparedWindow',
  async ({ preparedWindow, preset, bounded }) => {
    const f = fixture();
    const clips = ['First', 'Second'].map((text, order) => {
      const clip = createReviewAnnotationTextClip(text, text, 1, 4, order);
      return {
        ...clip,
        attachment: 'viewport' as const,
        transform: { ...clip.transform, x: 0.1 + order * 0.05, rotation: order * 0.24 },
        entrance: { ...clip.entrance, preset },
      };
    });
    const current = {
      ...scene,
      annotationEffects: {
        lane: { enabled: true, instances: [], textClips: clips },
        segments: [],
        snapshots: [],
      },
    };
    const geometry = reviewPresentedGeometry(current, dimensions, 1.15);
    const result = await reviewGpuContentLayers({
      scene: current,
      dimensions,
      base: geometry.layout,
      geometry,
      sourceTime: 1.15,
      fps: 30,
      original: f.main,
      primitives: f.primitives,
      annotations: null,
      admit() {},
      signal: new AbortController().signal,
      preparedWindow,
    });
    expect(result.viewportLayers).toHaveLength(1);
    const layer = result.viewportLayers[0]!;
    const canvas = vi.mocked(f.resources.canvas).mock;
    const index = canvas.calls.findIndex(([role]) => role === 'preview-gpu-annotation-text');
    const { width, height } = canvas.calls[index]![1];
    const { context } = canvas.results[index]!.value;
    expect(context.fillText).toHaveBeenNthCalledWith(1, 'First', expect.any(Number), 0);
    expect(context.fillText).toHaveBeenNthCalledWith(2, 'Second', expect.any(Number), 0);
    expect(layer.rect.width).toBe(width * 2);
    expect(layer.rect.height).toBe(height * 2);
    if (bounded) {
      expect(width * height).toBeLessThan(
        (dimensions.backing.width * dimensions.backing.height) / 3
      );
      expect(layer.rect.x).toBeGreaterThan(0);
      expect(layer.rect.y).toBeGreaterThan(0);
      expect(context.translate).toHaveBeenNthCalledWith(1, -layer.rect.x / 2, -layer.rect.y / 2);
    } else {
      expect({ width, height }).toEqual(dimensions.backing);
      expect(layer.rect).toEqual({ x: 0, y: 0, ...size });
    }
    f.primitives.dispose();
  }
);

it.each([false, true])(
  'clips source-cropped content while a viewport mask is dormant (%s)',
  async (masked) => {
    const f = fixture();
    const geometry = reviewPresentedGeometry(scene, dimensions, 2);
    const visible = { x: 100, y: 50, width: 400, height: 240 };
    const base = {
      ...geometry.layout,
      sourceCrop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 },
      visibleVideoRect: visible,
    };
    const entry = {
      instance: {
        id: 'annotation',
        attachment: 'content',
        ...(masked
          ? { layerStyle: { mask: { sourceId: 'canvas', inverted: false, feather: 4 } } }
          : {}),
        transform: { x: 0.2, y: 0.2, width: 0.3, height: 0.3, rotation: 0 },
      },
      source: { width: 100, height: 80 },
      bitmapBounds: { x: 0, y: 0, width: 1, height: 1 },
    };
    const annotations = {
      describe: () => [],
      prepareGpu: async () => ({
        retain: () => ({ release() {} }),
        entries: [entry],
        release() {},
      }),
    } as unknown as Parameters<typeof reviewGpuContentLayers>[0]['annotations'];
    const result = await reviewGpuContentLayers({
      scene,
      dimensions,
      base,
      geometry,
      sourceTime: 2,
      fps: 30,
      original: f.main,
      primitives: f.primitives,
      annotations,
      admit() {},
      signal: new AbortController().signal,
    });
    expect(result.contentLayers).toHaveLength(1);
    expect(
      visit(result.contentLayers).some((l) => l.cache?.key.startsWith('preview-gpu-matte:'))
    ).toBe(false);
    const allocation = vi
      .mocked(f.resources.canvas)
      .mock.results.find((value) => value.type === 'return');
    const context = allocation!.value.context;
    expect(context.rect).toHaveBeenCalledWith(visible.x, visible.y, visible.width, visible.height);
    expect(f.drawImage).not.toHaveBeenCalled();
    f.primitives.dispose();
  }
);

it('keeps a source-attached annotation inside the fixed window after inner zoom', async () => {
  const f = fixture();
  const camera = {
    scale: 2,
    centerX: 0.6,
    centerY: 0.4,
    spatial: {
      rotation: [0, 0, 0, 1] as const,
      perspective: 0.5,
      windowMotion: 0,
      lockBackground: true,
      focus: [],
    },
  };
  const geometry = reviewPresentedGeometry(scene, dimensions, 2, camera);
  const plane = reviewGpuSourcePlane(geometry.layout, scene.background);
  const sourceClip = { rect: plane.sourceClip, radius: 0 };
  const annotations = {
    describe: () => [],
    prepareGpu: async () => ({
      retain: () => ({ release() {} }),
      entries: [
        {
          instance: {
            id: 'annotation',
            attachment: 'content',
            transform: { x: 0.2, y: 0.2, width: 0.3, height: 0.3, rotation: 0 },
          },
          source: { width: 100, height: 80 },
          bitmapBounds: { x: 0, y: 0, width: 1, height: 1 },
        },
      ],
      release() {},
    }),
  } as unknown as Parameters<typeof reviewGpuContentLayers>[0]['annotations'];
  const result = await reviewGpuContentLayers({
    scene,
    dimensions,
    base: geometry.layout,
    geometry,
    sourceTime: 2,
    fps: 30,
    original: f.main,
    primitives: f.primitives,
    annotations,
    admit() {},
    signal: new AbortController().signal,
    sourceClip,
  });
  expect(result.contentLayers).toHaveLength(1);
  expect(result.contentLayers[0]!.clip).toEqual(sourceClip);
  expect(result.contentLayers[0]!.inverse).toEqual(geometry.inverse);
  expect(sourceClip.rect.width).toBe(size.width / 2);
  f.primitives.dispose();
});

it.each(['circle', 'rounded'] as const)(
  'keeps %s click lenses between adjacent click batches and viewport annotations',
  async (shape) => {
    const f = fixture();
    const cue = (effect: 'press' | 'magnify') => ({
      point: { x: 0.5, y: 0.5 },
      anchor: 1.8,
      start: 1.8,
      end: 2.4,
      settings: {
        ...REVIEW_CLICK_DEFAULT,
        effect,
        magnification: 2,
        lensShape: shape,
        lensOptics: 'optical' as const,
        lensEdgeWidth: 12,
        lensShadow: 20,
      },
    });
    const current = { ...scene, clicks: [cue('press'), cue('magnify'), cue('press')] };
    const geometry = reviewPresentedGeometry(current, dimensions, 2);
    const release = vi.fn();
    const annotations = {
      describe: () => [],
      prepareGpu: async () => ({
        retain: () => ({ release() {} }),
        entries: [
          {
            instance: {
              id: 'viewport',
              attachment: 'viewport',
              transform: { x: 0.2, y: 0.2, width: 0.3, height: 0.3, rotation: 0 },
            },
            source: { width: 100, height: 80 },
            bitmapBounds: { x: 0, y: 0, width: 1, height: 1 },
          },
        ],
        release,
      }),
    } as unknown as Parameters<typeof reviewGpuContentLayers>[0]['annotations'];
    const sourceClip = { rect: { x: 50, y: 40, width: 500, height: 280 }, radius: 8 };
    const result = await reviewGpuContentLayers({
      scene: current,
      dimensions,
      base: geometry.layout,
      geometry,
      sourceTime: 2,
      fps: 30,
      original: f.main,
      primitives: f.primitives,
      annotations,
      admit() {},
      signal: new AbortController().signal,
      sourceClip,
    });
    expect(result.contentLayers).toHaveLength(3);
    expect(result.contentLayers[0]!.clip).toBe(sourceClip);
    expect(result.contentLayers[1]!.clip).toBeUndefined();
    expect(result.contentLayers[2]!.clip).toBe(sourceClip);
    expect(result.viewportLayers).toHaveLength(1);
    expect(result.viewportLayers[0]!.clip).toBeUndefined();
    const lens = visit(result.contentLayers).find((layer) => layer.lens)!;
    expect(lens.source).toBe(f.main);
    expect(lens.lens).toMatchObject({ optics: 'optical', edgeWidth: 12 });
    expect(lens.lens!.scale).toBeGreaterThan(1);
    expect(lens.clip?.shape).toBe(shape === 'circle' ? 'ellipse' : undefined);
    expect(vi.mocked(f.resources.canvas).mock.calls.map(([role]) => role)).toEqual([
      'preview-gpu-click',
      'preview-gpu-click-shadow',
      'preview-gpu-click-ring',
      'preview-gpu-click',
    ]);
    for (const role of ['preview-gpu-click-shadow', 'preview-gpu-click-ring']) {
      const allocation = vi.mocked(f.resources.canvas).mock.calls.find(([name]) => name === role)!;
      expect(allocation[1].width * allocation[1].height).toBeLessThan(
        (size.width * size.height) / 4
      );
      const index = vi.mocked(f.resources.canvas).mock.calls.indexOf(allocation);
      const source = vi.mocked(f.resources.canvas).mock.results[index]!.value.canvas;
      const layer = visit(result.contentLayers).find((item) => item.source === source)!;
      expect(layer.rect.width).toBe(source.width);
      expect(layer.rect.height).toBe(source.height);
      expect(layer.rect.x).toBeGreaterThan(0);
      expect(layer.rect.y).toBeGreaterThan(0);
    }
    expect(release).toHaveBeenCalledOnce();
    f.primitives.dispose();
    expect(f.release).toHaveBeenCalledTimes(4);
  }
);

it('composes the optical area lens directly with a bounded mask in the projected plane', () => {
  const f = fixture();
  const lensSource = { ...f.main, output: size };
  vi.stubGlobal(
    'Path2D',
    class {
      moveTo() {}
      lineTo() {}
      closePath() {}
    }
  );
  try {
    const result = applyReviewGpuSpotlightFrames({
      dimensions,
      frames: [
        {
          opening: { x: 0, y: 30, width: 83.5, height: 65 },
          radius: 16,
          lens: { scale: 2, optics: 'optical', edgeWidth: 12 },
          clip: { rect: { x: 2, y: 5, width: 500, height: 300 }, radius: 12 },
          projection: [1, 0, -3.25, 0, 1, 3.5, 0, 0, 1],
          dim: 0,
          blur: 0,
        },
      ],
      source: f.main,
      sourceForLens: () => lensSource,
      primitives: f.primitives,
    });
    expect(result.layers[0]?.source).toBe(f.main);
    const layer = result.layers[1]!;
    expect(layer.source).toBe(lensSource);
    expect(layer.inverse).toEqual(identity);
    expect(layer.lens).toMatchObject({
      bounds: { x: -3.25, y: 33.5, width: 83.5, height: 65 },
      scale: 2,
      optics: 'optical',
      edgeWidth: 12,
    });
    expect(layer.alphaMask?.rect).toEqual({ x: 0, y: 31, width: 83, height: 70 });
    const allocation = vi.mocked(f.resources.canvas).mock;
    expect(allocation.calls[0]).toEqual(['preview-gpu-lens-mask', { width: 83, height: 70 }]);
    const { context } = allocation.results[0]!.value;
    expect(context.translate).toHaveBeenCalledWith(expect.closeTo(0), -31);
    expect(context.clip).toHaveBeenCalledOnce();
    expect(context.fill).toHaveBeenCalledOnce();
  } finally {
    f.primitives.dispose();
    vi.unstubAllGlobals();
  }
});

it('releases annotation payloads when its GPU borrower cannot be retained', async () => {
  const f = fixture();
  const release = vi.fn();
  const annotations = {
    describe: () => [],
    prepareGpu: async () => ({
      retain: () => ({ release() {} }),
      entries: [
        {
          instance: {
            id: 'viewport',
            attachment: 'viewport',
            transform: { x: 0.2, y: 0.2, width: 0.3, height: 0.3, rotation: 0 },
          },
          source: { width: 100, height: 80 },
          bitmapBounds: { x: 0, y: 0, width: 1, height: 1 },
        },
      ],
      release,
    }),
  } as unknown as Parameters<typeof reviewGpuContentLayers>[0]['annotations'];
  const geometry = reviewPresentedGeometry(scene, dimensions, 2);
  await expect(
    reviewGpuContentLayers({
      scene,
      dimensions,
      base: geometry.layout,
      geometry,
      sourceTime: 2,
      fps: 30,
      original: f.main,
      primitives: f.primitives,
      annotations,
      retainAnnotationBatch() {
        throw new Error('Retain failed');
      },
      admit() {},
      signal: new AbortController().signal,
    })
  ).rejects.toThrow('Retain failed');
  expect(release).toHaveBeenCalledOnce();
  f.primitives.dispose();
  expect(f.release).not.toHaveBeenCalled();
});
it('borrows raw processed annotation bitmaps directly without a Canvas image copy', async () => {
  const f = fixture();
  const close = vi.fn();
  const release = vi.fn();
  const borrowed = vi.fn();
  const bitmap = { width: 100, height: 80, close };
  const annotations = {
    describe: () => [],
    prepareGpu: async () => ({
      entries: [
        {
          instance: {
            attachment: 'content',
            transform: { x: 0.2, y: 0.3, width: 0.4, height: 0.2, rotation: 0.3 },
          },
          source: bitmap,
          bitmapBounds: { x: -0.2, y: 0, width: 1.4, height: 1 },
        },
      ],
      release,
      retain: () => ({ release: borrowed }),
    }),
  } as unknown as Parameters<typeof reviewGpuContentLayers>[0]['annotations'];
  const geometry = reviewPresentedGeometry(scene, dimensions, 2);
  const result = await reviewGpuContentLayers({
    scene,
    dimensions,
    base: geometry.layout,
    geometry,
    sourceTime: 2,
    fps: 30,
    original: f.main,
    primitives: f.primitives,
    annotations,
    admit() {},
    signal: new AbortController().signal,
  });
  expect(visit(result.contentLayers).some((layer) => layer.source === bitmap)).toBe(true);
  expect(f.drawImage).not.toHaveBeenCalled();
  expect(borrowed).not.toHaveBeenCalled();
  expect(release).toHaveBeenCalledOnce();
  f.primitives.dispose();
  expect(borrowed).toHaveBeenCalledOnce();
  expect(close).not.toHaveBeenCalled();
});
it('preserves annotation and comment order with shared per-draw coverage and fresh frame revisions', async () => {
  const { createCanvasComment } = await import('../../features/video/review/comments');
  const f = fixture();
  const bitmaps = Array.from({ length: 3 }, () => ({ width: 100, height: 80 }));
  const annotations = {
    describe: () => [],
    prepareGpu: async () => ({
      retain: () => ({ release() {} }),
      release() {},
      entries: bitmaps.map((bitmap, index) => ({
        instance: {
          attachment: index === 2 ? 'viewport' : 'content',
          transform: { x: 0.2, y: 0.3, width: 0.3, height: 0.2, rotation: 0.3 },
        },
        bitmap,
        bitmapBounds: { x: 0, y: 0, width: 1, height: 1 },
      })),
    }),
  } as unknown as Parameters<typeof reviewGpuContentLayers>[0]['annotations'];
  const current: PreviewScene = {
    ...scene,
    comments: [
      { ...createCanvasComment({ id: 'content' }), resolvedText: '' },
      { ...createCanvasComment({ id: 'viewport' }), attachment: 'viewport', resolvedText: '' },
    ],
  };
  const geometry = reviewPresentedGeometry(current, dimensions, 2);
  const args = {
    scene: current,
    dimensions,
    base: geometry.layout,
    geometry,
    sourceTime: 2,
    fps: 30,
    original: f.main,
    primitives: f.primitives,
    annotations,
    admit() {},
    signal: new AbortController().signal,
  };
  const first = await reviewGpuContentLayers(args);
  const content = first.contentLayers[0]!.source;
  if (!('kind' in content) || content.kind !== 'group') throw new Error('Missing annotation group');
  expect(content.output).toEqual(dimensions.canonical);
  expect(content.layers.map((layer) => layer.source)).toEqual(bitmaps.slice(0, 2));
  expect(content.layers[0]!.operationClip).toBe(content.layers[1]!.operationClip);
  const contentCanvas = vi
    .mocked(f.resources.canvas)
    .mock.calls.findIndex(([role]) => role === 'preview-gpu-content');
  const viewportCanvas = vi
    .mocked(f.resources.canvas)
    .mock.calls.findIndex(([role]) => role === 'preview-gpu-viewport');
  expect(first.contentLayers[1]!.source).toBe(
    vi.mocked(f.resources.canvas).mock.results[contentCanvas]!.value.canvas
  );
  expect(first.viewportLayers[0]!.source).toBe(
    vi.mocked(f.resources.canvas).mock.results[viewportCanvas]!.value.canvas
  );
  expect(first.viewportLayers[1]!.source).toBe(bitmaps[2]);
  expect(f.drawImage).not.toHaveBeenCalled();
  const second = await reviewGpuContentLayers(args);
  const later = second.contentLayers[0]!.source;
  if (!('kind' in later) || later.kind !== 'group') throw new Error('Missing annotation group');
  expect(later.layers[0]!.operationClip!.cache!.revision).not.toBe(
    content.layers[0]!.operationClip!.cache!.revision
  );
  f.primitives.dispose();
});

import { projectQuickEditPoint } from '../../features/video/composition/motion/spatial-geometry';

function expectUniformFillSupport(layer: GpuPreviewLayer) {
  if (
    !('width' in layer.source) ||
    !('height' in layer.source) ||
    typeof layer.source.width !== 'number' ||
    typeof layer.source.height !== 'number'
  )
    throw new Error('Expected raster fill.');
  for (let y = 0; y < 12; y++)
    for (let x = 0; x < 20; x++) {
      const point = projectQuickEditPoint(layer.inverse, {
        x: ((x + 0.5) * size.width) / 20,
        y: ((y + 0.5) * size.height) / 12,
      });
      if (!point) throw new Error('Viewport fill sampling is unavailable.');
      const sourceX = ((point.x - layer.rect.x) / layer.rect.width) * layer.source.width;
      const sourceY = ((point.y - layer.rect.y) / layer.rect.height) * layer.source.height;
      // A uniform field must sample inside texel centres, where transparent-edge AA is exactly one.
      expect(sourceX).toBeGreaterThanOrEqual(0.5);
      expect(sourceX).toBeLessThanOrEqual(layer.source.width - 0.5);
      expect(sourceY).toBeGreaterThanOrEqual(0.5);
      expect(sourceY).toBeLessThanOrEqual(layer.source.height - 0.5);
    }
}

it.each([1, 0.5])(
  'keeps every viewport sample fully supported for a uniform fade opacity%s',
  (opacity) => {
    const f = fixture();
    const layers = reviewGpuFinishLayers({
      scene,
      dimensions,
      main: f.main,
      sourceTime: 0,
      resultTime: 0,
      primitives: f.primitives,
      caption: f.caption,
      watermark: null,
      blackout: { opacity, color: '#000000' },
    });
    expect(layers.at(-2)).toBe(f.caption);
    expectUniformFillSupport(layers.at(-1)!);
    expect(layers.at(-1)!.source).toMatchObject({ width: 2, height: 2 });
    f.primitives.dispose();
  }
);

it('places stationary background under warped split foreground without dark fill and keeps zero fade a no-op', () => {
  const f = fixture();
  const webcam = createQuickEditWebcam('camera', size, size);
  webcam.split = 'left';
  const camera = {
    source: size,
    placement: webcam.placement,
    drawable: { videoFrame: () => ({}) as VideoFrame },
  };
  const background: GpuPreviewLayer = {
    source: { width: 320, height: 180 } as HTMLCanvasElement,
    rect: { x: 0, y: 0, ...size },
    inverse: identity,
    cache: { key: 'background', revision: 1 },
  };
  const layers = reviewGpuFinishLayers({
    scene: { ...scene, webcam },
    dimensions,
    main: f.main,
    background,
    camera,
    sourceTime: 0,
    resultTime: 0,
    primitives: f.primitives,
    caption: f.caption,
    watermark: null,
    blackout: { opacity: 0, color: '#000000' },
  });
  expect(
    vi.mocked(f.resources.canvas).mock.calls.some(([role]) => role === 'preview-gpu-split-fill')
  ).toBe(false);
  expect(layers[0]).toBe(background);
  const screen = quickEditWebcamScreenPlacementAt(webcam, 0, 0)!;
  expect(layers[1]).toEqual({
    source: f.main,
    rect: { x: 0, y: 0, ...size },
    inverse: cameraSplitScreenInverse(screen, size),
  });
  expect(layers.at(-1)).toBe(f.caption);
  f.primitives.dispose();
});

it.each(['shrink', 'shift', 'overlay', 'interpolated'] as const)(
  'handles stationary background and foreground split composition for %s mode',
  (mode) => {
    const f = fixture();
    const webcam = createQuickEditWebcam('camera', size, size);
    if (mode === 'interpolated') {
      webcam.split = undefined;
      webcam.positions = [
        {
          id: 'split-in',
          time: 1,
          placement: webcam.placement,
          split: 'right',
          screenBehavior: 'shrink',
          transition: { type: 'ease-in-out', duration: 1 },
        },
      ];
    } else {
      webcam.split = 'right';
      webcam.screenBehavior = mode;
      if (mode === 'shift') webcam.splitFraming = { ratio: '1/2', screenPan: { x: 0.4, y: 0 } };
    }
    const time = mode === 'interpolated' ? 1.5 : 0;
    const camera = {
      source: size,
      placement: webcam.placement,
      drawable: { videoFrame: () => ({}) as VideoFrame },
    };
    const background: GpuPreviewLayer = {
      source: { width: 320, height: 180 } as HTMLCanvasElement,
      rect: { x: 0, y: 0, ...size },
      inverse: [0.9, 0, 12, 0, 0.9, 8, 0, 0, 1],
      cache: { key: 'background', revision: 7 },
    };
    const layers = reviewGpuFinishLayers({
      scene: { ...scene, webcam },
      dimensions,
      main: f.main,
      background,
      camera,
      sourceTime: time,
      resultTime: time,
      primitives: f.primitives,
      watermark: null,
    });
    expect(
      vi.mocked(f.resources.canvas).mock.calls.some(([role]) => role === 'preview-gpu-split-fill')
    ).toBe(false);
    const screen = quickEditWebcamScreenPlacementAt(webcam, time, time)!;
    if (mode === 'overlay') {
      expect(layers[0]).toEqual({
        source: f.main,
        rect: { x: 0, y: 0, ...size },
        inverse: identity,
      });
      expect(layers).toHaveLength(2);
    } else if (mode === 'shift') {
      expect(layers[0]).toBe(background);
      const masked = layers[1]!.source;
      if (!('kind' in masked) || masked.kind !== 'group')
        throw new Error('Expected clip-masked shift group.');
      expect(masked.layers[0]).toEqual({
        source: f.main,
        rect: { x: 0, y: 0, ...size },
        inverse: cameraSplitScreenInverse(screen, size),
      });
      expect(masked.layers[1]!.blend).toBe('mask');
    } else {
      expect(layers[0]).toBe(background);
      expect(layers[1]).toEqual({
        source: f.main,
        rect: { x: 0, y: 0, ...size },
        inverse: cameraSplitScreenInverse(screen, size),
      });
    }
    f.primitives.dispose();
  }
);

it('projects deferred spotlights over stationary background and split foreground before webcam', () => {
  const f = fixture();
  const dimSource = { width: size.width, height: size.height } as HTMLCanvasElement;
  const dispose = vi.fn();
  const acquire = vi.fn(() => ({
    dim: dimSource,
    blur: dimSource,
    radius: 0,
    dispose,
  }));
  const primitives = createReviewGpuPrimitives(f.resources, undefined, acquire);
  const webcam = createQuickEditWebcam('camera', size, size);
  webcam.split = 'right';
  webcam.screenBehavior = 'shrink';
  const zoom = createQuickEditZoomRegion({ id: 'spot', at: 0, duration: 4 });
  zoom.spotlight = { ...createQuickEditSpotlight(), effect: 'dim', strength: 0.6 };
  const current: PreviewScene = { ...scene, webcam, zoomRegions: [zoom] };
  const geometry = reviewPresentedGeometry(current, dimensions, 2);
  const background: GpuPreviewLayer = {
    source: { width: 320, height: 180 } as HTMLCanvasElement,
    rect: { x: 0, y: 0, ...size },
    inverse: identity,
  };
  const styleFade: GpuPreviewLayer = {
    source: { width: 2, height: 2 } as HTMLCanvasElement,
    rect: { x: 0, y: 0, ...size },
    inverse: identity,
  };
  const styleViewport: GpuPreviewLayer = {
    source: { width: 100, height: 40 } as HTMLCanvasElement,
    rect: { x: 10, y: 10, width: 100, height: 40 },
    inverse: identity,
  };
  const camFrame = {} as VideoFrame;
  const layers = reviewGpuFinishLayers({
    scene: current,
    dimensions,
    main: f.main,
    background,
    spotlight: { scene: current, dimensions, geometry, projection: identity },
    styleFade,
    styleViewportLayers: [styleViewport],
    preparedWindow: true,
    camera: {
      source: size,
      placement: webcam.placement,
      drawable: { videoFrame: () => camFrame },
    },
    sourceTime: 2,
    resultTime: 2,
    primitives,
    watermark: null,
  });
  const screen = quickEditWebcamScreenPlacementAt(webcam, 2, 2)!;
  expect(layers).toHaveLength(6);
  expect(layers[0]).toBe(background);
  expect(layers[1]!.source).toBe(f.main);
  expect(layers[2]!.source).toBe(dimSource);
  expect(layers[3]).toBe(styleFade);
  expect(layers[4]!.rect).toEqual({ x: 0, y: 0, ...size });
  expect(layers[4]!.inverse).toEqual(cameraSplitScreenInverse(screen, size));
  const projectedStyleViewport = layers[4]!.source;
  if (!('kind' in projectedStyleViewport) || projectedStyleViewport.kind !== 'group')
    throw new Error('Expected split-projected style viewport group.');
  expect(projectedStyleViewport.layers).toHaveLength(1);
  expect(projectedStyleViewport.layers[0]).toBe(styleViewport);
  expect(layers[5]!.source).toBe(camFrame);
  const [, frames] = acquire.mock.calls[0]! as unknown as [
    unknown,
    readonly {
      opening: { x: number; y: number; width: number; height: number };
      dim: number;
      clip?: { rect: { x: number; y: number; width: number; height: number }; radius: number };
    }[],
  ];
  expect(frames[0]!.dim).toBeCloseTo(0.6, 5);
  expect(frames[0]!.opening.x).toBeCloseTo(
    (screen.x + zoom.spotlight.area.x * screen.width) * size.width,
    1
  );
  expect(frames[0]!.opening.y).toBeCloseTo(
    (screen.y + zoom.spotlight.area.y * screen.height) * size.height,
    1
  );
  expect(frames[0]!.opening.width).toBeCloseTo(
    size.width * zoom.spotlight.area.width * screen.width,
    1
  );
  expect(frames[0]!.opening.height).toBeCloseTo(
    size.height * zoom.spotlight.area.height * screen.height,
    1
  );
  expect(frames[0]!.clip?.rect.x).toBeCloseTo(screen.x * size.width, 1);
  expect(frames[0]!.clip?.rect.y).toBeCloseTo(screen.y * size.height, 1);
  expect(frames[0]!.clip?.rect.width).toBeCloseTo(size.width * screen.width, 1);
  expect(frames[0]!.clip?.rect.height).toBeCloseTo(size.height * screen.height, 1);
  primitives.dispose();
  expect(dispose).toHaveBeenCalledOnce();
});

it('retains a magnifier outside the canonical source plane for later camera projection', async () => {
  const f = fixture();
  const current: PreviewScene = {
    ...scene,
    clicks: [
      {
        point: { x: 0.01, y: 0.5 },
        anchor: 1.8,
        start: 1.8,
        end: 2.4,
        settings: { ...REVIEW_CLICK_DEFAULT, effect: 'magnify', magnification: 2 },
      },
    ],
  };
  const geometry = reviewPresentedGeometry(current, dimensions, 2);
  const result = await reviewGpuContentLayers({
    scene: current,
    dimensions,
    base: geometry.layout,
    geometry,
    sourceTime: 2,
    fps: 30,
    original: f.main,
    primitives: f.primitives,
    annotations: null,
    admit() {},
    signal: new AbortController().signal,
    sourceClip: { rect: { x: 0, y: 0, ...size }, radius: 8 },
  });
  const outer = result.contentLayers[0]!;
  expect(outer.rect.x).toBeLessThan(0);
  expect(outer.clip).toBeUndefined();
  expect('kind' in outer.source && outer.source.kind).toBe('group');
  const lens = visit(result.contentLayers).find((layer) => layer.lens)!;
  expect(outer.rect.x).toBeLessThan(lens.lens!.bounds.x);
  expect(outer.rect.x + outer.rect.width).toBeGreaterThan(
    lens.lens!.bounds.x + lens.lens!.bounds.width
  );
  for (const item of vi.mocked(f.resources.canvas).mock.results)
    for (const call of item.value.context.clip.mock.calls) expect(call).toEqual(['evenodd']);
  f.primitives.dispose();
});

it('keeps immutable annotation contents while moving the Gallery placement', () => {
  const f = fixture();
  const rasterCache = { key: 'owned-contents', revision: {} };
  const entry = {
    instance: { transform: { x: 0.2, y: 0.3, width: 0.2, height: 0.2, rotation: 0 } },
    bitmapBounds: { x: 0, y: 0, width: 1, height: 1 },
    rasterCache,
  };
  const first = reviewGpuAnnotationLayer(entry, { x: 0, y: 0, ...size }, f.caption.source);
  const next = reviewGpuAnnotationLayer(
    { ...entry, instance: { transform: { ...entry.instance.transform, x: 0.5 } } },
    { x: 0, y: 0, ...size },
    f.caption.source
  );
  expect(next.source).toBe(first.source);
  expect(first.cache).toBe(rasterCache);
  expect(next.cache).toBe(rasterCache);
  expect(next.inverse).not.toEqual(first.inverse);
  f.primitives.dispose();
});

it.each([
  ['blur', 0, 12],
  ['dim', 0.5, 0],
  ['both', 0.5, 12],
] as const)(
  'publishes only active Gallery spotlight channels with immutable cache metadata: %s',
  (_name, dim, blur) => {
    const f = fixture();
    const dimSource = f.resources.canvas('dim', size).canvas;
    const blurSource = f.resources.canvas('blur', size).canvas;
    const cache = {
      dim: { key: 'mask-dim', revision: {} },
      blur: { key: 'mask-blur', revision: {} },
    };
    const dispose = vi.fn();
    const acquire = vi.fn(() => ({
      dim: dimSource,
      blur: blurSource,
      radius: blur,
      cache,
      dispose,
    }));
    const primitives = createReviewGpuPrimitives(f.resources, undefined, acquire);
    const result = applyReviewGpuSpotlightFrames({
      dimensions,
      frames: [{ opening: { x: 20, y: 10, width: 100, height: 60 }, radius: 4, dim, blur }],
      source: f.main,
      primitives,
    });
    const nodes = visit(result.layers);
    expect(nodes.some((node) => node.source === dimSource)).toBe(dim > 0);
    expect(nodes.some((node) => node.source === blurSource)).toBe(blur > 0);
    if (dim > 0) expect(nodes.find((node) => node.source === dimSource)!.cache).toBe(cache.dim);
    if (blur > 0) expect(nodes.find((node) => node.source === blurSource)!.cache).toBe(cache.blur);
    primitives.dispose();
    expect(dispose).toHaveBeenCalledOnce();
  }
);

it('bounds the prepared shape raster and keeps a rotated rectangle inside the lease', async () => {
  const f = fixture();
  const shape = { ...createReviewRectangle(1, 3, 0), rotation: 90 };
  const current = {
    ...scene,
    annotationEffects: {
      lane: { enabled: true, instances: [], shapeClips: [shape] },
      segments: [],
      snapshots: [],
    },
  };
  const geometry = reviewPresentedGeometry(current, dimensions, 1.5);
  try {
    const result = await reviewGpuContentLayers({
      scene: current,
      dimensions,
      base: geometry.layout,
      geometry,
      sourceTime: 1.5,
      fps: 30,
      original: f.main,
      primitives: f.primitives,
      annotations: null,
      admit() {},
      signal: new AbortController().signal,
      preparedWindow: true,
    });
    expect(result.viewportLayers).toHaveLength(1);
    const rect = result.viewportLayers[0]!.rect;
    expect(rect.width).toBeLessThan(size.width);
    expect(rect.width).toBeGreaterThanOrEqual(size.height * shape.height);
    expect(rect.height).toBeGreaterThanOrEqual(Math.min(size.height, size.width * shape.width));
    const canvas = vi.mocked(f.resources.canvas).mock;
    const index = canvas.calls.findIndex(([role]) => role === 'preview-gpu-annotation-text');
    const { context } = canvas.results[index]!.value;
    expect(context.fill).toHaveBeenCalledTimes(1);
    expect(context.fillText).not.toHaveBeenCalled();
  } finally {
    f.primitives.dispose();
  }
});

it('keeps the complete scaled arrowhead when the gesture crosses the viewport edge', () => {
  const f = fixture();
  const frame = {
    ...createReviewRectangle(0, 3, 0),
    x: -0.02,
    width: 0.04,
    height: 0.01,
    rotation: 90,
  };
  const [arrow] = reviewGpuViewportAnnotationLayers({
    time: 1,
    primitives: f.primitives,
    dimensions,
    preparedDensity: { width: 0.5, height: 0.5 },
    movingGraphics: true,
    clips: [
      {
        kind: 'arrow',
        strokeWidth: 1,
        headSize: 44,
        attachment: 'viewport',
        id: frame.id,
        order: 0,
        frame,
      },
    ],
  });
  expect(arrow!.rect.x).toBeLessThan(0);
  expect(arrow!.rect.x + arrow!.rect.width / 2).toBeCloseTo(0);
  expect(arrow!.rect.width).toBeGreaterThanOrEqual(44);
  expect(arrow!.rect.height).toBeGreaterThanOrEqual(88 + frame.width * size.width);
  expect(arrow!.rect.height).toBeLessThan(size.height);
  expect(arrow!.cache?.key).toBe('preview-gpu-figure:' + frame.id);
  f.primitives.dispose();
  expect(f.release).toHaveBeenCalledOnce();
});

it('packs a dense paused stack in one ordered raster', () => {
  const f = fixture();
  const clips = Array.from({ length: 19 }, (_, order) => ({
    kind: 'rectangle' as const,
    attachment: 'viewport' as const,
    id: 'item-' + order,
    order,
    frame: { ...createReviewRectangle(0, 3, order), x: order / 100 },
  }));
  const layers = reviewGpuViewportAnnotationLayers({
    time: 1,
    primitives: f.primitives,
    dimensions,
    preparedDensity: { width: 0.5, height: 0.5 },
    movingGraphics: true,
    clips: [createReviewAnnotationTextClip('last', 'Title', 0, 3, 19), ...clips.reverse()],
  });
  expect(layers).toHaveLength(1);
  const canvas = vi.mocked(f.resources.canvas);
  expect(canvas.mock.calls.map(([role]) => role)).toEqual([
    'preview-gpu-annotation-measure',
    'preview-gpu-annotation-text',
  ]);
  const context: CanvasRenderingContext2D = canvas.mock.results[1]!.value.context;
  expect(context.fill).toHaveBeenCalledTimes(19);
  expect(context.fillText).toHaveBeenCalledOnce();
  // The painter moves to the raster origin, then to the centre of each shape.
  const moves = vi.mocked(context.translate).mock.calls;
  expect(moves[1]![0]).toBeLessThan(moves[2 * clips.length - 1]![0]);
  f.primitives.dispose();
});

it('rotates a prepared title loop in pixel space about the group pivot', () => {
  const f = fixture();
  const title = createReviewAnnotationTextClip('fixed', 'Title', 0, 4, 0);
  const place = (motionRotation: number) =>
    reviewGpuViewportAnnotationLayers({
      time: 1,
      primitives: f.primitives,
      dimensions,
      preparedDensity: { width: 0.5, height: 0.5 },
      clips: [
        {
          ...title,
          motionRotation,
          loop: { preset: 'float', period: 2, amount: 1 },
        },
      ],
    })[0]!.inverse;
  const original = place(0);
  const rotated = place(Math.PI / 2);
  const centerX = (title.transform.x + title.transform.width / 2) * size.width;
  const centerY = (title.transform.y + title.transform.height / 2) * size.height;
  expect(-original[2]).toBeCloseTo(centerX);
  expect(-original[5]).toBeLessThan(centerY);
  expect(-rotated[2] - centerX).toBeCloseTo(centerY + original[5]);
  expect(-rotated[5]).toBeCloseTo(centerY);
  f.primitives.dispose();
});

it('reuses shadow material across independent screen and sample moves and releases each lease', () => {
  const f = fixture(),
    release = vi.fn(),
    revision = {};
  const material = vi.fn(() => ({ value: {} as HTMLCanvasElement, revision, release }));
  const primitives = createReviewGpuPrimitives(f.resources, material);
  const frame = createReviewRectangle(0, 3, 0, true);
  const source = {} as VideoFrame;
  for (const x of [0.1, 0.2]) {
    const layers = reviewGpuViewportAnnotationLayers({
      time: 1,
      primitives,
      dimensions,
      clips: [
        {
          kind: 'rectangle',
          attachment: 'viewport',
          id: frame.id,
          order: 0,
          frame: { ...frame, x, sourceX: x },
          ...(x === 0.2 ? { layerStyle: { blend: 'screen' as const } } : {}),
        },
      ],
      live: { ...size, picture: { source } },
    });
    expect(layers[0]?.cache?.revision).toBe(revision);
    expect(layers[1]?.source).toBe(source);
    expect(layers.map((layer) => layer.blend)).toEqual(
      x === 0.2 ? ['screen', 'screen'] : [undefined, undefined]
    );
  }
  const [a, b] = material.mock.calls as unknown as unknown[][];
  expect(a?.slice(0, 3)).toEqual(b?.slice(0, 3));
  primitives.dispose();
  expect(release).toHaveBeenCalledTimes(2);
});

it('emits 2x2 premultiplied rgba-data without a 2D canvas for blackout and outer solid fades', () => {
  const f = fixture();
  const single = reviewGpuFinishLayers({
    scene,
    dimensions,
    main: f.main,
    sourceTime: 0,
    resultTime: 0,
    primitives: f.primitives,
    caption: f.caption,
    watermark: null,
    blackout: { opacity: 0.5, color: '#336699' },
  });
  expect(
    vi.mocked(f.resources.canvas).mock.calls.some(([role]) => role === 'preview-gpu-final-fades')
  ).toBe(false);
  expect(single.at(-2)).toBe(f.caption);
  const singleFade = single.at(-1)!;
  expectUniformFillSupport(singleFade);
  expect(singleFade.cache).toEqual({ key: 'preview-gpu-final-fades', revision: '26,51,77,128' });
  expect(singleFade.source).toEqual({
    kind: 'rgba-data',
    width: 2,
    height: 2,
    data: new Uint8Array([26, 51, 77, 128, 26, 51, 77, 128, 26, 51, 77, 128, 26, 51, 77, 128]),
  });

  const combined = reviewGpuFinishLayers({
    scene: {
      ...scene,
      outerFadePlan: {
        includeBookends: false,
        rate: { numerator: 30, denominator: 1 },
        totalDurationUs: 4_000_000,
        candidateCount: 120,
        segments: [
          {
            name: 'main',
            content: { kind: 'main', fragmentOffset: 0 },
            contentDuration: 4,
            startUs: 0,
            endUs: 4_000_000,
            startTick: 0,
            endTick: 120,
            audioStart: 0,
            audioEnd: 192_000,
          },
        ],
        color: '#0000ff',
        visualEnvelope: { span: 4, fadeIn: 1, fadeOut: 1 },
        audioEnvelope: { span: 4, fadeIn: 0, fadeOut: 0 },
        visualFeedback: null,
      },
    },
    dimensions,
    main: f.main,
    sourceTime: 0.5,
    resultTime: 0.5,
    primitives: f.primitives,
    caption: f.caption,
    watermark: null,
    blackout: { opacity: 0.5, color: '#ff0000' },
  });
  expect(
    vi.mocked(f.resources.canvas).mock.calls.some(([role]) => role === 'preview-gpu-final-fades')
  ).toBe(false);
  const combinedFade = combined.at(-1)!;
  expectUniformFillSupport(combinedFade);
  // Premultiplied source-over: red@0.5 (0.5,0,0,0.5) under blue@0.5 (0,0,0.5,0.5) => (0.25,0,0.5,0.75).
  expect(combinedFade.cache).toEqual({ key: 'preview-gpu-final-fades', revision: '64,0,128,191' });
  expect(combinedFade.source).toEqual({
    kind: 'rgba-data',
    width: 2,
    height: 2,
    data: new Uint8Array([64, 0, 128, 191, 64, 0, 128, 191, 64, 0, 128, 191, 64, 0, 128, 191]),
  });

  // Unknown named CSS color falls back cleanly to the 2D raster path.
  const fallback = reviewGpuFinishLayers({
    scene,
    dimensions,
    main: f.main,
    sourceTime: 0,
    resultTime: 0,
    primitives: f.primitives,
    caption: f.caption,
    watermark: null,
    blackout: { opacity: 0.5, color: 'rebeccapurple' },
  });
  expect(
    vi.mocked(f.resources.canvas).mock.calls.some(([role]) => role === 'preview-gpu-final-fades')
  ).toBe(true);
  expectUniformFillSupport(fallback.at(-1)!);
  f.primitives.dispose();
});

it('warps split finalAnnotationText and styleViewportLayers while keeping background stationary', () => {
  const f = fixture();
  const background = {
    source: {} as HTMLCanvasElement,
    rect: { x: 0, y: 0, ...size },
    inverse: [1, 0, 0, 0, 1, 0, 0, 0, 1] as const,
  };
  const styleViewport = {
    source: {} as HTMLCanvasElement,
    rect: { x: 0, y: 0, ...size },
    inverse: [1, 0, 0, 0, 1, 0, 0, 0, 1] as const,
  };
  const styleFade = {
    source: {} as HTMLCanvasElement,
    rect: { x: 0, y: 0, ...size },
    inverse: [1, 0, 0, 0, 1, 0, 0, 0, 1] as const,
  };
  const shape = createReviewRectangle(0, 4, 0);
  const finalGraphic = {
    kind: shape.kind,
    attachment: 'viewport' as const,
    id: shape.id,
    order: 0,
    frame: shape,
  };
  const webcam = createQuickEditWebcam('camera', { width: 640, height: 360 }, size);
  webcam.split = 'right';
  webcam.screenBehavior = 'shrink';
  const camera = {
    source: { width: 640, height: 360 },
    placement: webcam.placement,
    drawable: { videoFrame: () => ({}) as VideoFrame },
  };
  const shrinkScreen = quickEditWebcamScreenPlacementAt(webcam, 1, 1)!;
  const shrinkInverse = cameraSplitScreenInverse(shrinkScreen, size);
  const splitScene: PreviewScene = { ...scene, webcam };

  // 1. GL + shrink split: finalAnnotationText is wrapped inside the warped split pane, not top-level.
  const glLayers = reviewGpuFinishLayers({
    scene: splitScene,
    dimensions,
    main: f.main,
    background,
    finalAnnotationText: [finalGraphic],
    camera,
    sourceTime: 1,
    resultTime: 1,
    primitives: f.primitives,
    watermark: null,
  });
  expect(glLayers[0]).toBe(background);
  expect(glLayers[1]!.inverse).toEqual(shrinkInverse);
  const glMain = glLayers[1]!.source;
  if (!('kind' in glMain) || glMain.kind !== 'group')
    throw new Error('Expected warped split group.');
  expect(glMain.layers[0]!.source).toBe(f.main);
  expect(glMain.layers).toHaveLength(2);
  // No untransformed top-level annotation-text layer after the split pane.
  expect(glLayers.slice(2).every((layer) => layer.source !== glMain.layers[1]!.source)).toBe(true);

  // 2. Style dissolve + shrink split: styleViewportLayers sit inside the warped split pane.
  const dissolveLayers = reviewGpuFinishLayers({
    scene: splitScene,
    dimensions,
    main: f.main,
    background,
    styleViewportLayers: [styleViewport],
    camera,
    sourceTime: 1,
    resultTime: 1,
    primitives: f.primitives,
    watermark: null,
  });
  expect(dissolveLayers[0]).toBe(background);
  expect(dissolveLayers[1]!.inverse).toEqual(shrinkInverse);
  const dissolveMain = dissolveLayers[1]!.source;
  if (!('kind' in dissolveMain) || dissolveMain.kind !== 'group')
    throw new Error('Expected warped split group.');
  expect(dissolveMain.layers.map((layer) => layer.source)).toEqual([f.main, styleViewport.source]);
  expect(dissolveLayers.slice(2).some((layer) => layer.source === styleViewport.source)).toBe(
    false
  );

  // 3. Style fade-black + shift split: styleFade covers full canvas, then styleViewportLayers are warped & clipped.
  const shiftWebcam = createQuickEditWebcam('camera', { width: 640, height: 360 }, size);
  shiftWebcam.split = 'right';
  shiftWebcam.screenBehavior = 'shift';
  const shiftScreen = quickEditWebcamScreenPlacementAt(shiftWebcam, 1, 1)!;
  const shiftInverse = cameraSplitScreenInverse(shiftScreen, size);
  const fadeLayers = reviewGpuFinishLayers({
    scene: { ...scene, webcam: shiftWebcam },
    dimensions,
    main: f.main,
    background,
    styleFade,
    styleViewportLayers: [styleViewport],
    camera,
    sourceTime: 1,
    resultTime: 1,
    primitives: f.primitives,
    watermark: null,
  });
  expect(fadeLayers[0]).toBe(background);
  expect(fadeLayers[2]).toBe(styleFade);
  const postFadeViewport = fadeLayers[3]!.source;
  if (!('kind' in postFadeViewport) || postFadeViewport.kind !== 'group')
    throw new Error('Expected clipped split viewport group after fade.');
  expect(postFadeViewport.layers[0]!.inverse).toEqual(shiftInverse);
  expect(postFadeViewport.layers[1]!.blend).toBe('mask');
  f.primitives.dispose();
});

it('preserves blend order and crops an animated subtraction to the target bounds', () => {
  const f = fixture();
  const shape = createReviewRectangle(0, 4, 0);
  const frame = { ...shape, x: 0.1, y: 0.1, width: 0.25, height: 0.5 };
  const base = {
    kind: 'rectangle' as const,
    attachment: 'viewport' as const,
    id: 'target',
    order: 0,
    frame,
  };
  const clips = [
    {
      ...base,
      layerStyle: {
        blend: 'difference' as const,
        combine: { operation: 'subtract' as const, sourceId: 'hole' },
      },
    },
    { ...base, id: 'hole', order: 1 },
  ];
  const layers = reviewGpuViewportAnnotationLayers({
    time: 1,
    clips,
    primitives: f.primitives,
    dimensions,
  });
  expect(layers).toHaveLength(1);
  expect(layers[0]?.blend).toBe('difference');
  expect(layers[0]?.rect.width).toBeLessThan(size.width / 2);
  f.primitives.dispose();
  expect(f.release).toHaveBeenCalledOnce();
});

it('validates simultaneous titles sharing a matte with different feather radii', () => {
  const f = fixture();
  const frame = createReviewRectangle(0, 4, 0);
  const clips = [0, 12, 12].map((feather, i) => ({
    ...createReviewAnnotationTextClip('title' + i, 'Title', 0, 4, i + 1),
    attachment: 'viewport' as const,
    layerStyle: { mask: { sourceId: frame.id, inverted: false, feather } },
  }));
  const layers = reviewGpuViewportAnnotationLayers({
    time: 1,
    clips: [...clips, { kind: 'rectangle', attachment: 'viewport', frame, id: frame.id, order: 0 }],
    primitives: f.primitives,
    dimensions,
  });
  expect(layers).toHaveLength(3);
  expect(
    vi
      .mocked(f.resources.canvas)
      .mock.calls.filter(([role]) => role.startsWith('preview-gpu-matte:'))
  ).toHaveLength(2);
  vi.stubGlobal('VideoFrame', class {});
  try {
    validateGpuPreviewFrame(
      { layers, logical: size, output: dimensions.backing, signal: new AbortController().signal },
      8192
    );
  } finally {
    vi.unstubAllGlobals();
  }
  f.primitives.dispose();
});

it('keeps content titles independent of canvas masks while preserving blend', async () => {
  const f = fixture();
  const geometry = reviewPresentedGeometry(scene, dimensions, 2);
  const title = {
    ...createReviewAnnotationTextClip('label', 'Title', 0, 4, 0),
    attachment: 'content' as const,
    layerStyle: {
      blend: 'screen' as const,
      mask: { sourceId: 'canvas', inverted: false, feather: 4 },
    },
  };
  const result = await reviewGpuContentLayers({
    scene: {
      ...scene,
      annotationEffects: {
        segments: [],
        snapshots: [],
        lane: { enabled: true, instances: [], textClips: [title] },
      },
    },
    dimensions,
    base: geometry.layout,
    geometry,
    sourceTime: 2,
    fps: 30,
    original: f.main,
    primitives: f.primitives,
    annotations: null,
    admit() {},
    signal: new AbortController().signal,
  });
  expect(
    visit(result.contentLayers).some((l) => l.cache?.key.startsWith('preview-gpu-matte:'))
  ).toBe(false);
  expect(result.contentLayers.some((l) => l.blend === 'screen')).toBe(true);
  f.primitives.dispose();
});
