import {
  projectQuickEditPoint,
  quickEditPlaneProjection,
} from '../../features/video/composition/motion/spatial-geometry';
import {
  computeCompositionLayout,
  computeQuickEditSpatialWindow,
  evaluateQuickEditCameraAtTime,
} from '../../features/video/review/advanced/scene';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { afterEach, expect, it, vi } from 'vitest';
import * as graphics from '../../features/video/composition/draw/annotation-graphics';
import * as spatial from '../../features/video/composition/canvas/spatial-renderer';
import * as spotlight from '../../features/video/composition/draw/spotlight';
import * as border from '../../features/video/composition/draw/border';
import {
  createQuickEditBorder,
  createQuickEditSpotlight,
} from '../../features/video/project/scene/focus-appearance';
import {
  createQuickEditAdvancedContent,
  createQuickEditAdvancedState,
} from '../../features/video/review/advanced/defaults';
import type { QuickEditZoomRegion } from '../../features/video/review/advanced/types';
import { createQuickEditZoomRegion, spatialFocus } from '../../features/video/review/advanced/zoom';
import { createReviewRectangle } from '../../features/video/review/annotation-effects/shape';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import type { ReviewAnnotationEffects } from '../../features/video/review/annotation-effects/types';
import type { SequenceBinding } from '../../features/video/review/montage/model';
import { createSequenceProjection } from '../../features/video/review/montage/projection';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import * as overlays from './render-scene-overlays';
import { createSequenceLayers } from './sequence-layer';
import * as history from './sequence-events';

afterEach(() => vi.restoreAllMocks());

const original = sequenceFixture();
const track = original.tracks[0]!;
const clip = track.clips[0]!;
const zoom = createQuickEditZoomRegion({ id: 'zoom', at: 1, duration: 4 });
const orbit = spatialFocus({ ...zoom, id: 'orbit' });
orbit.perspective = { ...orbit.perspective!, rotateY: 18 };
const frame = { ...zoom, id: 'frame', border: createQuickEditBorder() };
const signal = new AbortController().signal;
const camera = { width: 320, height: 180 };
const source = { draw: vi.fn() };

function surface(size: { width: number; height: number }) {
  const canvas = { ...size } as HTMLCanvasElement;
  const methods = Object.fromEntries(
    [
      'save',
      'restore',
      'translate',
      'drawImage',
      'rect',
      'clip',
      'scale',
      'setTransform',
      'clearRect',
      'beginPath',
      'moveTo',
      'lineTo',
      'fill',
      'roundRect',
      'closePath',
    ].map((name) => [name, vi.fn()])
  );
  const context = { ...methods, canvas } as unknown as CanvasRenderingContext2D;
  return { canvas, context, release: vi.fn() };
}

function setup(
  regions: QuickEditZoomRegion[],
  annotationEffects?: ReviewAnnotationEffects,
  withUi = false
) {
  const content = {
    ...createQuickEditAdvancedContent(),
    zoom: { enabled: true, regions },
    ...(annotationEffects ? { annotationEffects } : {}),
  };
  const bindings: SequenceBinding[] = [];
  function bind(kind: SequenceBinding['kind'], items?: readonly { id: string }[]) {
    for (const { id } of items ?? [])
      bindings.push({ kind, id: 'link-' + id, itemId: id, time: 'material', position: 'layer' });
  }
  bind('focus', regions);
  bind('shape', annotationEffects?.shapeClips);
  bind('label', annotationEffects?.textClips);
  const sequence = {
    ...original,
    sources: [{ ...original.sources[0]!, ...camera }],
    tracks: [{ ...track, clips: [{ ...clip, bindings }] }],
  };
  const context = {
    media: { read: vi.fn() },
    sequence,
    content,
    ...(withUi ? { ui: { ...createQuickEditAdvancedState().ui, mode: 'advanced' as const } } : {}),
  };
  const projection = createSequenceProjection(sequence, content);
  const paint = vi.fn();
  const resources = {
    canvas: vi.fn((_role: string, size: typeof camera) => surface(size)),
    bytes: () => ({ release: vi.fn() }),
  };
  const owner = createSequenceLayers(resources, vi.fn());
  async function draw(
    time: number,
    playback = false,
    request = signal,
    filter: Parameters<typeof owner.draw>[4] = (apply) => apply(source),
    decoration?: Parameters<typeof owner.draw>[7]
  ) {
    const sample = projection.frameAt(time).layers[0]!;
    return owner.draw(
      sample,
      time,
      owner.plan(sample, time, context),
      request,
      filter,
      paint,
      30,
      decoration,
      playback
    );
  }
  return { draw, paint, resources, releaseMasks: owner.releaseMasks, dispose: owner.dispose };
}

it('opens WebGL only on demand and projects the border sharply over the 3D plane', async () => {
  const draw = vi.fn();
  const dispose = vi.fn();
  const open = vi.spyOn(spatial, 'createReviewSpatialRenderer').mockImplementation(() => ({
    allocations: [],
    resourceCounters: { managedBytes: 0, peakManagedBytes: 0, canvasCount: 0, peakCanvasCount: 0 },
    draw,
    dispose,
    validateSizes: vi.fn(),
    surface: (_kind, width, height) => surface({ width, height }),
  }));
  const edges = vi.spyOn(border, 'drawSceneBorders').mockImplementation(() => {});
  const owner = setup([zoom, orbit, frame]);
  await owner.draw(0);
  expect(open).not.toHaveBeenCalled();
  await owner.draw(2);
  await owner.draw(3);
  expect(open).toHaveBeenCalledOnce();
  expect(draw).toHaveBeenCalledTimes(4);
  expect(draw.mock.calls.map((args) => Boolean(args[1].sharp))).toEqual([false, true, false, true]);
  expect(edges.mock.calls[0]![2]).toHaveLength(1);
  owner.dispose();
  expect(dispose).toHaveBeenCalledOnce();
});

it('refuses unavailable spatial rendering, releases the layer and can paint the next flat sample', async () => {
  vi.spyOn(spatial, 'createReviewSpatialRenderer').mockImplementation(() => {
    throw Error('WebGL unavailable');
  });
  const owner = setup([orbit]);
  await expect(owner.draw(2)).rejects.toThrow('WebGL unavailable');
  expect(owner.paint).not.toHaveBeenCalled();
  expect(owner.resources.canvas.mock.results[0]!.value.release).toHaveBeenCalledOnce();
  await owner.draw(7);
  expect(owner.paint).toHaveBeenCalledWith(source);
  owner.dispose();
});

it.each(['spotlight', 'lens'] as const)(
  'projects %s in the source raster and never on the parent stage',
  async (kind) => {
    const draw = vi.spyOn(spotlight, 'drawSceneSpotlights').mockImplementation(() => {});
    const owner = setup([{ ...zoom, spotlight: createQuickEditSpotlight(kind) }]);
    await owner.draw(2);
    const [ctx, canvas, , frames] = draw.mock.calls[0]!;
    expect(ctx.canvas).toBe(canvas);
    expect(canvas).toEqual(camera);
    expect(frames).toHaveLength(1);
    expect(frames[0]!.opening).toMatchObject({ width: kind === 'lens' ? 90 : 160, height: 90 });
    owner.dispose();
  }
);

it('keeps both attachments and samples raw video under shapes, titles and spotlight', async () => {
  const live = createReviewRectangle(0, 6, 2, true);
  const shape = createReviewRectangle(1, 5, 3);
  const title = createReviewAnnotationTextClip('title', 'Author', 1, 3, 0);
  const overlay = vi.spyOn(overlays, 'drawReviewSceneOverlays').mockImplementation(() => {});
  const owner = setup([{ ...zoom, spotlight: createQuickEditSpotlight() }], {
    enabled: true,
    instances: [],
    shapeClips: [live, shape],
    textClips: [
      { ...title, attachment: 'content' },
      { ...title, id: 'caption', order: 1, attachment: 'viewport' },
    ],
  });
  await owner.draw(2);
  const first = overlay.mock.calls[0]![0].annotationText!;
  expect(first.clips.map((item) => item.attachment)).toEqual([
    'content',
    'viewport',
    'viewport',
    'viewport',
  ]);
  expect(first.live?.sample).toBe(source);
  await owner.draw(4);
  expect(overlay.mock.calls[1]![0].annotationText!.live?.sample).toBe(source);
  owner.dispose();
});

it('shares projected spotlight masks during playback and retires them before detailed drawing', async () => {
  vi.spyOn(spatial, 'createReviewSpatialRenderer').mockImplementation(() => ({
    allocations: [],
    resourceCounters: { managedBytes: 0, peakManagedBytes: 0, canvasCount: 0, peakCanvasCount: 0 },
    draw: vi.fn(),
    dispose: vi.fn(),
    validateSizes: vi.fn(),
    surface: (_kind, width, height) => surface({ width, height }),
  }));
  const draw = vi.spyOn(spotlight, 'drawSceneSpotlights').mockImplementation(() => {});
  const owner = setup([orbit, { ...zoom, spotlight: createQuickEditSpotlight() }]);
  try {
    await owner.draw(2, true);
    await owner.draw(3, true);
    const acquire = draw.mock.calls[0]![5]!;
    expect(draw.mock.calls[0]![3][0]!.projection).toBeDefined();
    expect(acquire).toBeTypeOf('function');
    expect(draw.mock.calls[1]![5]).toBe(acquire);
    owner.releaseMasks();
    await owner.draw(3);
    expect(draw.mock.calls[2]![5]).toBeUndefined();
    expect(() => acquire(camera, [])).toThrow('disposed');
  } finally {
    owner.dispose();
  }
});

it('releases the layer when a pending source filter outlives its playback frame', async () => {
  const controller = new AbortController();
  const entered = Promise.withResolvers<void>();
  const ready = Promise.withResolvers<void>();
  const open = vi.spyOn(spatial, 'createReviewSpatialRenderer');
  const owner = setup([orbit]);
  try {
    const stale = owner.draw(2, true, controller.signal, async (apply) => {
      entered.resolve();
      await ready.promise;
      apply(source);
    });
    await entered.promise;
    const layer = owner.resources.canvas.mock.results[0]!.value;
    expect(layer.release).not.toHaveBeenCalled();
    controller.abort();
    ready.resolve();
    await expect(stale).rejects.toMatchObject({ name: 'AbortError' });
    expect(open).not.toHaveBeenCalled();
    expect(owner.paint).not.toHaveBeenCalled();
    expect(layer.release).toHaveBeenCalledOnce();
  } finally {
    owner.dispose();
  }
});

it.each(['cover', 'contain'] as const)(
  'keeps all four rotated corners and the header within a tall %s panel',
  (fit) => {
    const output = { width: 482, height: 796 };
    const geometry = {
      source: camera,
      canvas: output,
      output,
      background: { enabled: false as const },
      windowHeader: DEFAULT_WINDOW_HEADER,
    };
    const framing = { fit, zoom: 1, panX: 0, panY: 0 };
    const pose = evaluateQuickEditCameraAtTime(
      [{ ...orbit, perspective: { ...orbit.perspective!, rotateZ: 6, rotateX: 13 } }],
      3,
      geometry
    );
    const layout = computeCompositionLayout({ ...geometry, camera: pose }, framing);
    const base = layout.windowRect;
    const flat = computeCompositionLayout(
      { ...geometry, camera: { scale: 1, centerX: 0.5, centerY: 0.5 } },
      framing
    );
    expect(base).toEqual(flat.windowRect);
    expect(layout.visibleVideoRect!.y).toBeGreaterThan(base.y);
    const matrix = quickEditPlaneProjection(
      base,
      computeQuickEditSpatialWindow(layout, geometry.background),
      layout.spatial!
    );
    for (const x of [base.x, base.x + base.width])
      for (const y of [base.y, base.y + base.height]) {
        const point = projectQuickEditPoint(matrix, { x, y })!;
        expect(point.x).toBeGreaterThanOrEqual(base.x - 1e-6);
        expect(point.y).toBeGreaterThanOrEqual(base.y - 1e-6);
        expect(point.x).toBeLessThanOrEqual(base.x + base.width + 1e-6);
        expect(point.y).toBeLessThanOrEqual(base.y + base.height + 1e-6);
      }
    expect(Math.abs(matrix[1])).toBeGreaterThan(0.001);
  }
);

it('paints layer graphics into the projected overlay before drawing the camera plane', async () => {
  const draw = vi.fn();
  const overlay = surface(camera);
  vi.spyOn(spatial, 'createReviewSpatialRenderer').mockImplementation(() => ({
    allocations: [],
    resourceCounters: { managedBytes: 0, peakManagedBytes: 0, canvasCount: 0, peakCanvasCount: 0 },
    draw,
    dispose: vi.fn(),
    validateSizes: vi.fn(),
    surface: (kind, width, height) => (kind === 'overlay' ? overlay : surface({ width, height })),
  }));
  const graphic = vi.spyOn(graphics, 'drawReviewGraphic').mockImplementation(() => {});
  const owner = setup([orbit], {
    enabled: true,
    instances: [],
    shapeClips: [createReviewRectangle(0, 6, 0)],
  });
  try {
    await owner.draw(2);
    expect(graphic).toHaveBeenCalledOnce();
    expect(graphic.mock.calls[0]?.[0]).toBe(overlay.context);
    expect(draw.mock.calls.at(-1)?.[1]).toMatchObject({ source: overlay.canvas, sharp: true });
  } finally {
    owner.dispose();
  }
});

it('limits a live fragment to the visible header before sampling the physical source', async () => {
  const shape = createReviewRectangle(0, 6, 2, true);
  const overlay = vi.spyOn(overlays, 'drawReviewSceneOverlays').mockImplementation(() => {});
  const owner = setup([], { enabled: true, instances: [], shapeClips: [shape] });
  const crop = { x: 0, y: 0, width: 1, height: 0.2 };
  await owner.draw(2, false, signal, undefined, {
    output: camera,
    background: { enabled: false },
    image: null,
    crop: (input) => input,
    framing: { fit: 'contain', zoom: 1, panX: 0, panY: 0, clip: { crop } },
  });
  const live = overlay.mock.calls[0]![0].annotationText!.live!;
  expect(live.crop).toEqual(crop);
  expect(live.sample).toBe(source);
  owner.dispose();
});

it('opens recording events only for a demand and keeps a failed reader owned until release', async () => {
  const dispose = vi.fn();
  const read = vi.fn(async () => {
    throw Error('history unavailable');
  });
  const create = vi
    .spyOn(history, 'createSequenceEvents')
    .mockImplementationOnce(() => {
      throw Error('events unavailable');
    })
    .mockReturnValue({ dispose, read, incomplete: false });
  const plain = setup([]);
  await plain.draw(0);
  plain.dispose();
  expect(create).not.toHaveBeenCalled();
  const owner = setup([{ ...zoom, followCursor: true }], undefined, true);
  await expect(owner.draw(2)).rejects.toThrow('events unavailable');
  await expect(owner.draw(2)).rejects.toThrow('history unavailable');
  await expect(owner.draw(3)).rejects.toThrow('history unavailable');
  expect(create).toHaveBeenCalledTimes(2);
  expect(read).toHaveBeenCalledTimes(2);
  expect(owner.paint).not.toHaveBeenCalled();
  owner.dispose();
  expect(dispose).toHaveBeenCalledOnce();
  await expect(owner.draw(2)).rejects.toMatchObject({ name: 'AbortError' });
  expect(create).toHaveBeenCalledTimes(2);
});
