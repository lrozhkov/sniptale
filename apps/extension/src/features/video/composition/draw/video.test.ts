// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { createVideoProjectFromRecording } from '../../project/factories/creation';
import { createVideoProjectMotionRegion } from '../../project/motion';
import { createQuickEditSpotlight } from '../../project/scene/focus-appearance';
import { resolveVideoCompositionFrame } from '../timeline/frame';
import { drawSceneSpotlights } from './spotlight';
import {
  drawVideoLayer,
  resolveVideoSourceActionPaintBounds,
  resolveVideoSourceLensPaintBounds,
} from './video';
import { createSourceImageFilter, SourceImageFilterError } from '../../../image-filters/contract';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { windowHeaderImageKey } from './window-header';
import { drawFittedMediaLayer } from './fitted-media';
import type { PreparedSourceSampling, VideoCompositionFrameSource } from './media-source';
import type { VideoCompositionActionState } from '../types';

vi.mock('./spotlight', () => ({ drawSceneSpotlights: vi.fn() }));
vi.mock('./fitted-media', async (original) => {
  const actual = await original<typeof import('./fitted-media')>();
  return {
    ...actual,
    drawFittedMediaLayer: vi.fn((args: Parameters<typeof actual.drawFittedMediaLayer>[0]) => {
      args.render(args.frame.x, args.frame.y, args.frame.width, args.frame.height, args.context);
    }),
  };
});
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

function fixture(failure?: 'allocate' | 'source' | 'mask' | 'publish') {
  vi.stubGlobal('HTMLVideoElement', class {});
  vi.stubGlobal('HTMLMediaElement', class {});
  const surfaces: { width: number; height: number }[] = [];
  const allocations: { width: number; height: number }[] = [];
  const transform = { a: 2, b: 0, c: 0, d: 2, e: 40, f: 20 };
  const sourceContext = {
    globalAlpha: 1,
    filter: 'none',
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    rect: vi.fn(),
    roundRect: vi.fn(),
    clip: vi.fn(),
    setTransform: vi.fn(),
  };
  const document = {
    createElement: vi.fn(() => {
      const canvas = {
        width: 0,
        height: 0,
        getContext: () => {
          allocations.push({ width: canvas.width, height: canvas.height });
          return failure === 'allocate' ? null : sourceContext;
        },
      };
      surfaces.push(canvas);
      return canvas;
    }),
  };
  const destination = {
    canvas: { width: 640, height: 360, ownerDocument: document },
    globalAlpha: 0.37,
    filter: 'blur(2px)',
    getTransform: () => transform,
    setTransform: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    transform: vi.fn(),
    drawImage: vi.fn((..._args: unknown[]) => {
      if (failure === 'publish') throw new Error('publish failed');
    }),
  };
  let source: VideoCompositionFrameSource = {
    sourceWidth: 320,
    sourceHeight: 180,
    draw: vi.fn(() => {
      if (failure === 'source') throw new Error('source failed');
    }),
  };
  if (failure === 'mask')
    vi.mocked(drawSceneSpotlights).mockImplementationOnce(() => {
      throw new Error('mask failed');
    });
  const project = createVideoProjectFromRecording({
    recordingId: 'source',
    filename: 'source.webm',
    width: 320,
    height: 180,
    duration: 4,
    size: 10,
    mimeType: 'video/webm',
  });
  const clip = project.clips.find((item) => item.type === 'VIDEO')!;
  clip.fitMode = 'STRETCH';
  clip.windowCornerRadius = 0;
  const region = {
    ...createVideoProjectMotionRegion(project, 0),
    duration: 4,
    spotlight: createQuickEditSpotlight(),
    spotlightTarget: 'window' as const,
    sourceBinding: {
      clipId: clip.id,
      sourceStart: 0,
      sourceEnd: 4,
      animation: { start: 0, end: 4, duration: 4 },
    },
  };
  project.motionRegions = [region];
  const layer = resolveVideoCompositionFrame(project, 2).visualLayers.find(
    (value) => value.kind === 'video'
  )!;
  if (layer.kind !== 'video') throw new Error('Missing video');
  const images: Record<string, HTMLImageElement> = {};
  const paint = (frame = { x: 10, y: 20, width: 320, height: 180 }) =>
    drawVideoLayer(
      destination as unknown as CanvasRenderingContext2D,
      layer,
      frame,
      1,
      new Map([[clip.id, source]]),
      images
    );
  return {
    paint,
    surfaces,
    allocations,
    source,
    sourceContext,
    destination,
    transform,
    layer,
    images,
    prepare(sampling: PreparedSourceSampling) {
      source = { ...source, preparedSampling: sampling };
    },
  };
}

it.each([false, true])(
  'keeps prepared crop in inner camera coordinates and restores fixed-window state after tile failure: %s',
  (failTile) => {
    const f = fixture();
    f.layer.spotlights = [];
    f.layer.clip.windowHeader = DEFAULT_WINDOW_HEADER;
    f.layer.clip.sourceCrop = { x: 0.1, y: 0.2, width: 0.6, height: 0.5 };
    f.layer.clip.windowCornerRadius = 12;
    f.layer.sourceContentTransform = [1.25, 0, -8, 0, 1.25, -4, 0, 0, 1];
    const image = document.createElement('img');
    Object.defineProperties(image, {
      naturalWidth: { value: 320 },
      naturalHeight: { value: 18 },
      complete: { value: true },
    });
    f.images[windowHeaderImageKey(f.layer.clipId, DEFAULT_WINDOW_HEADER)] = image;
    const tile = document.createElement('canvas');
    const visitPreparedTiles = vi.fn<PreparedSourceSampling['visitPreparedTiles']>(
      (_demand, consume) => {
        if (failTile) throw new Error('prepared tile failed');
        consume({
          image: tile,
          originalPixelROI: { x: 32, y: 18, width: 80, height: 45 },
          physicalSourceRect: { x: 2, y: 3, width: 24, height: 12 },
        });
        return true;
      }
    );
    f.prepare({
      sourceKey: {},
      sourceTime: 2,
      passTime: 2,
      sourceSize: { width: 320, height: 180 },
      drawPrepared: vi.fn(() => false),
      visitPreparedTiles,
    });
    if (failTile) expect(f.paint).toThrow('prepared tile failed');
    else f.paint();
    expect(drawFittedMediaLayer).toHaveBeenCalledWith(
      expect.objectContaining({ windowHeaderImage: image })
    );
    expect(f.destination.roundRect).toHaveBeenCalledExactlyOnceWith(10, 20, 320, 180, 12);
    expect(f.destination.transform).toHaveBeenCalledExactlyOnceWith(1.25, 0, 0, 1.25, -8, -4);
    expect(f.destination.rect).toHaveBeenNthCalledWith(1, 10, 38, 320, 162);
    const firstClip = f.destination.clip.mock.invocationCallOrder[0]!;
    const inner = f.destination.transform.mock.invocationCallOrder[0]!;
    const bodyClip = f.destination.clip.mock.invocationCallOrder[1]!;
    expect(firstClip).toBeLessThan(inner);
    expect(inner).toBeLessThan(bodyClip);
    expect(bodyClip).toBeLessThan(visitPreparedTiles.mock.invocationCallOrder[0]!);
    expect(visitPreparedTiles).toHaveBeenCalledWith('body', expect.any(Function));
    expect(f.source.draw).not.toHaveBeenCalled();
    expect(f.destination.save.mock.calls.length).toBeGreaterThan(0);
    expect(f.destination.restore).toHaveBeenCalledTimes(f.destination.save.mock.calls.length);
    expect(f.destination.restore.mock.invocationCallOrder.at(-1)).toBeGreaterThan(
      visitPreparedTiles.mock.invocationCallOrder[0]!
    );
    expect(f.surfaces).toHaveLength(0);
    if (failTile) expect(f.destination.drawImage).not.toHaveBeenCalled();
    else {
      const args = f.destination.drawImage.mock.calls[0];
      expect(args?.slice(0, 5)).toEqual([tile, 2, 3, 24, 12]);
      expect(args?.[5]).toBeCloseTo(10, 12);
      expect(args?.[6]).toBeCloseTo(5.6, 12);
      expect(args?.[7]).toBeCloseTo(400 / 3, 12);
      expect(args?.[8]).toBeCloseTo(81, 12);
    }
  }
);

it('isolates source pixels at full alpha and publishes once under accepted alpha and filter', () => {
  const f = fixture();
  f.paint();
  expect(f.source.draw).toHaveBeenCalledWith(f.sourceContext, 10, 20, 320, 180);
  expect(f.sourceContext.globalAlpha).toBe(1);
  expect(f.sourceContext.filter).toBe('none');
  expect(f.sourceContext.setTransform).toHaveBeenNthCalledWith(1, f.transform);
  expect(drawSceneSpotlights).toHaveBeenCalledWith(
    f.sourceContext,
    f.surfaces[0],
    null,
    [
      expect.objectContaining({
        dim: 0.65,
        projection: [2, 0, 40, 0, 2, 20, 0, 0, 1],
      }),
    ],
    undefined
  );
  expect(f.destination.drawImage).toHaveBeenCalledExactlyOnceWith(f.surfaces[0], 0, 0);
  expect(f.destination.globalAlpha).toBe(0.37);
  expect(f.destination.filter).toBe('blur(2px)');
  expect(f.destination.save).toHaveBeenCalledTimes(f.destination.restore.mock.calls.length);
  expect(f.surfaces).toEqual([{ width: 0, height: 0, getContext: expect.any(Function) }]);
});

it.each(['allocate', 'source', 'mask', 'publish'] as const)(
  'releases the isolated window after %s failure',
  (failure) => {
    const f = fixture(failure);
    expect(f.paint).toThrow(
      failure === 'allocate' ? 'Spotlight compositor is unavailable.' : `${failure} failed`
    );
    expect(f.surfaces.every((canvas) => canvas.width === 0 && canvas.height === 0)).toBe(true);
    if (failure !== 'publish') expect(f.destination.drawImage).not.toHaveBeenCalled();
  }
);

it('bounds source isolation by the destination even for a large offscreen window', () => {
  const f = fixture();
  f.paint({ x: -100000, y: -100000, width: 200000, height: 200000 });
  expect(f.allocations).toEqual([{ width: 640, height: 360 }]);
});

function sourceFeedbackAction(clipId: string): VideoCompositionActionState {
  const event = {
    id: 'lens',
    kind: 'CLICK' as const,
    label: '',
    anchor: { kind: 'project' as const, time: 0 },
    data: {},
    point: { x: 0.5, y: 0.125 },
  };
  return {
    clipId,
    duration: 1,
    event,
    occurrence: {
      event,
      eventId: event.id,
      clipId,
      time: 0,
      sourceInstanceId: null,
      playbackRun: null,
    },
    point: event.point,
    preset: 'CLICK_RIPPLE',
    progress: 0.5,
    renderKind: 'accent',
    start: 0,
    gestureFeedback: {
      effect: 'magnify',
      point: event.point,
      radius: 100,
      stroke: 2,
      opacity: 1,
      color: '#f00',
      lens: { scale: 4, shape: 'circle', shadow: 0 },
    },
  };
}

function feedbackFixture() {
  const { layer, source } = fixture();
  const video = { ...layer, x: 0, y: 0, width: 320, height: 180 };
  const action = sourceFeedbackAction(video.clipId);
  const click = (
    x: number,
    y: number,
    effect: 'press' | 'magnify'
  ): VideoCompositionActionState => {
    const point = { x, y };
    return {
      ...action,
      point,
      gestureFeedback: { ...action.gestureFeedback!, point, effect, radius: 10 },
    };
  };
  return { video, source, click };
}

it('unions the visible press artwork after framing and discards a press beyond the clip', () => {
  const { video, source, click } = feedbackFixture();
  const bounds = () => resolveVideoSourceActionPaintBounds(video, source, 1, {});
  const first = click(0.25, 0.5, 'press');
  const second = click(0.75, 0.25, 'press');
  video.actions = [first, second];
  // Ten pixels of radius, half the two-pixel stroke and two pixels of antialiasing.
  expect(bounds()).toEqual({ x: 67, y: 32, width: 186, height: 71 });
  video.sourceContentTransform = [1, 0, -98, 0, 1, 0, 0, 0, 1];
  expect(bounds()).toEqual({ x: 129, y: 32, width: 26, height: 26 });
  video.actions = [first];
  expect(bounds()).toBeNull();
  video.actions = [second, click(0.5, 0.5, 'magnify')];
  expect(bounds()).toBeUndefined();
});

it('includes the outlines of both magnifiers without expanding them to ordinary presses', () => {
  const { video, source, click } = feedbackFixture();
  const bounds = () => resolveVideoSourceLensPaintBounds(video, source, 1, {});
  const press = click(0, 0, 'press');
  video.actions = [press];
  expect(bounds()).toBeNull();
  video.actions = [
    click(0.25, 0.5, 'magnify'),
    press,
    { ...press, point: null },
    click(0.75, 0.25, 'magnify'),
  ];
  expect(bounds()).toEqual({ x: 62, y: 27, width: 196, height: 81 });
});

it('mirrors a lens before scaled translation and rejects corners behind the camera', () => {
  const { video, source, click } = feedbackFixture();
  video.trackRole = 'CAMERA';
  video.clip = { ...video.clip, cameraMirrored: true };
  video.actions = [click(0.25, 0.5, 'magnify')];
  video.sourceContentTransform = [1, 0, 3, 0, 1, -2, 0, 0, 1];
  const bounds = () => resolveVideoSourceLensPaintBounds(video, source, 2, {});
  expect(bounds()).toEqual({ x: 453, y: 143, width: 66, height: 66 });
  video.sourceContentTransform = [1, 0, 0, 0, 1, 0, -1 / 480, 0, 1];
  expect(bounds).toThrow('Perspective source bounds are unavailable.');
});

function paintFeedback(
  layer: Parameters<typeof drawVideoLayer>[1],
  preparedSampling?: PreparedSourceSampling
) {
  const canvas = document.createElement('canvas');
  canvas.width = 200;
  canvas.height = 120;
  const context = canvas.getContext('2d')!;
  const source: VideoCompositionFrameSource = {
    ...(preparedSampling ? { preparedSampling } : {}),
    sourceWidth: 320,
    sourceHeight: 180,
    draw(target, x, y, width, height) {
      target.fillStyle = '#0000ff';
      target.fillRect(x, y, width, height);
    },
  };
  drawVideoLayer(
    context,
    layer,
    { x: 50, y: 40, width: 80, height: 40 },
    1,
    new Map([[layer.clipId, source]]),
    {}
  );
  return context;
}

it('uses the prepared click tile only inside the transformed lens and clips the shifted body', () => {
  const f = fixture();
  f.layer.spotlights = [];
  f.layer.sourceContentTransform = [1, 0, 4, 0, 1, 2, 0, 0, 1];
  f.layer.actions = [sourceFeedbackAction(f.layer.clipId)];
  const image = document.createElement('canvas');
  image.width = image.height = 8;
  const tile = image.getContext('2d')!;
  tile.fillStyle = '#00ff00';
  tile.fillRect(0, 0, 8, 8);
  const visit = vi.fn<PreparedSourceSampling['visitPreparedTiles']>((id, consume) => {
    if (id !== 'clickLens:lens:::0') return false;
    consume({
      image,
      originalPixelROI: { x: 0, y: 0, width: 320, height: 180 },
      physicalSourceRect: { x: 0, y: 0, width: 8, height: 8 },
    });
    return true;
  });
  const context = paintFeedback(f.layer, {
    sourceKey: {},
    sourceTime: 2,
    passTime: 2,
    sourceSize: { width: 320, height: 180 },
    drawPrepared: () => false,
    visitPreparedTiles: visit,
  });
  expect(visit.mock.calls.map(([id]) => id)).toEqual(['body', 'clickLens:lens:::0']);
  const pixel = (x: number, y: number) => [...context.getImageData(x, y, 1, 1).data];
  expect(pixel(94, 30)).toEqual([0, 255, 0, 255]);
  expect(pixel(70, 70)).toEqual([0, 0, 255, 255]);
  expect(pixel(131, 70)).toEqual([0, 0, 0, 0]);
});

it('releases the isolated source without publishing when a sharp spotlight sample fails', () => {
  const f = fixture();
  f.layer.spotlights = [
    {
      id: 'zoom',
      phase: 'hold',
      progress: 1,
      coordinateSpace: 'source-window',
      spotlight: createQuickEditSpotlight('lens'),
    },
  ];
  const sharp = document.createElement('canvas').getContext('2d')!;
  const before = sharp.getTransform();
  vi.mocked(drawSceneSpotlights).mockImplementationOnce((_ctx, _source, _scratch, layers) => {
    layers[0]!.sharpPaint!(sharp);
  });
  const visit = vi.fn<PreparedSourceSampling['visitPreparedTiles']>((id) => {
    if (id === 'sceneLens:zoom') throw new Error('Missing sharp sample');
    return false;
  });
  f.prepare({
    sourceKey: {},
    sourceTime: 2,
    passTime: 2,
    sourceSize: { width: 320, height: 180 },
    drawPrepared: () => false,
    visitPreparedTiles: visit,
  });
  expect(f.paint).toThrow('Missing sharp sample');
  expect(visit.mock.calls.map(([id]) => id)).toEqual(['body', 'sceneLens:zoom']);
  expect(sharp.getTransform()).toEqual(before);
  expect(f.destination.drawImage).not.toHaveBeenCalled();
  expect(f.surfaces).toMatchObject([{ width: 0, height: 0 }]);
});

it.each([true, false])('filters a prepared source at tile density, available=%s', (available) => {
  const f = fixture();
  f.layer.spotlights = [];
  const color = createSourceImageFilter('color', 'bright');
  if (color.kind !== 'color') throw new Error('Expected color filter');
  color.parameters.brightness = 2;
  f.layer.clip.sourceFilters = { version: 1, filters: [color] };
  const target = document.createElement('canvas').getContext('2d')!;
  const frame = { x: 0, y: 0, width: 4, height: 2 };
  const raster = { ...frame, width: 8, height: 4 };
  const drawPrepared = vi.fn<PreparedSourceSampling['drawPrepared']>((_, context) => {
    context.fillStyle = 'rgb(32,64,96)';
    context.fillRect(0, 0, 8, 4);
    return available;
  });
  const source: VideoCompositionFrameSource = {
    sourceWidth: 4,
    sourceHeight: 2,
    draw: vi.fn(),
    preparedSampling: {
      sourceKey: {},
      sourceTime: 2,
      passTime: 2,
      sourceSize: { width: 4, height: 2 },
      visitPreparedTiles(_id, consume) {
        consume({ image: target.canvas, originalPixelROI: frame, physicalSourceRect: raster });
        return true;
      },
      drawPrepared,
    },
  };
  const paint = () =>
    drawVideoLayer(target, f.layer, frame, 1, new Map([[f.layer.clipId, source]]), {});
  if (available) paint();
  else expect(paint).toThrow(SourceImageFilterError);
  expect(drawPrepared).toHaveBeenCalledExactlyOnceWith('body', expect.anything(), frame, raster);
  expect(source.draw).not.toHaveBeenCalled();
  expect([...target.getImageData(1, 1, 1, 1).data]).toEqual(
    available ? [64, 128, 192, 255] : [0, 0, 0, 0]
  );
  expect(drawPrepared.mock.calls[0]![1].canvas).toMatchObject({ width: 0, height: 0 });
});

it('paints a source magnifier over background while retaining the media edge underneath', () => {
  const f = fixture();
  f.layer.spotlights = [];
  f.layer.actions = [sourceFeedbackAction(f.layer.clipId)];
  const context = paintFeedback(f.layer);
  expect(Array.from(context.getImageData(90, 30, 1, 1).data)).toEqual([0, 0, 255, 255]);
  expect(context.getImageData(50, 30, 1, 1).data[3]).toBe(0);
});

it.each([false, true])(
  'retains clipped press feedback and source action order, lens last=%s',
  (lensLast) => {
    const f = fixture();
    f.layer.spotlights = [];
    const lens = sourceFeedbackAction(f.layer.clipId);
    const press: VideoCompositionActionState = {
      ...lens,
      gestureFeedback: { ...lens.gestureFeedback!, effect: 'press', color: '#00ff00' },
    };
    f.layer.actions = lensLast ? [press, lens] : [lens, press];
    const context = paintFeedback(f.layer);
    expect(Array.from(context.getImageData(90, 45, 1, 1).data)).toEqual(
      lensLast ? [0, 0, 255, 255] : [0, 255, 0, 255]
    );
    expect(Array.from(context.getImageData(90, 30, 1, 1).data)).toEqual([0, 0, 255, 255]);
    f.layer.actions = [press];
    expect(paintFeedback(f.layer).getImageData(90, 30, 1, 1).data[3]).toBe(0);
  }
);
