import {
  createReviewPrivacy,
  createReviewRectangle,
  switchReviewShape,
} from '../../features/video/review/annotation-effects/shape';
import {
  createPreviewRenderResources,
  PreviewRenderResourceError,
} from './preview-render-resources';
import * as gpu from '../../features/video/composition/canvas/gpu-preview';
import * as spotlight from '../../features/video/composition/draw/spotlight';
import { createQuickEditSpotlight } from '../../features/video/project/scene/focus-appearance';
import * as spatial from '../../features/video/composition/canvas/spatial-renderer';
import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { createSourceImageFilter } from '../../features/image-filters/contract';
import type { RenderResources } from '../../features/video/composition/canvas/render-resources';
import { DEFAULT_CAMERA_APPEARANCE } from '../../features/video/project/camera/appearance';
import { createGlTransitionSelection } from '../../features/video/project/transition/gl-catalog';
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import { spatialFocus, createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { editSequence } from '../../features/video/review/montage/commands';
import { excludeLayerVisuals } from '../../features/video/review/montage/layer-content';
import { createSequenceProjection } from '../../features/video/review/montage/projection';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import type { SequenceTrack } from '../../features/video/review/montage/model';
import type { ReviewTransitionSettings } from '../../features/video/review/types';
import type { PreviewSourceBinding } from '../video/preview-source';
import { createSequenceDrawing } from './sequence-draw';
import { prepareSequenceExecution } from './sequence-frames';

const effects = vi.hoisted(() => ({
  gl: vi.fn(async (_args: unknown) => {}),
  dispose: vi.fn(),
  header: vi.fn(),
}));
vi.mock('../../features/video/composition/canvas/gl-transition', async (original) => ({
  ...(await original<typeof import('../../features/video/composition/canvas/gl-transition')>()),
  createGlTransitionCanvas: () => ({ render: effects.gl, dispose: effects.dispose }),
}));
vi.mock('./window-header', async (original) => ({
  ...(await original<typeof import('./window-header')>()),
  loadReviewWindowHeader: effects.header,
}));

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const size = { width: 320, height: 180 };
const sequence = sequenceFixture(12);
const a = { ...sequence.sources[0]!, ...size };
const b = { ...a, id: 'B', mediaId: 'other', assetId: 'other' };
const track = sequence.tracks[0]!;
const clip = track.clips[0]!;
const second = { ...clip, id: 'b1', sourceId: 'B', occurrenceId: 'insert' };
const upper: SequenceTrack = {
  ...track,
  clips: [second],
  id: 'extra',
  position: { layout: { kind: 'window' }, placement: { x: 0.5, y: 0, width: 0.5, height: 0.5 } },
};
const paint = {
  enabled: true as const,
  type: 'solid' as const,
  color: '#124321',
  layout: { padding: 10, cornerRadius: 3 },
};
const signal = new AbortController().signal;

function projection(...tracks: SequenceTrack[]) {
  return createSequenceProjection({ ...sequence, sources: [a, b], tracks });
}

function setup(refuseForeground = false) {
  const surfaces = new WeakMap<HTMLCanvasElement, string>();
  const events: { role: string; op: string; args: unknown[] }[] = [];
  const releases: ReturnType<typeof vi.fn>[] = [];
  const alpha: number[] = [];
  function allocation() {
    const release = vi.fn();
    releases.push(release);
    return { release };
  }
  const resources: RenderResources = {
    bytes: allocation,
    canvas(role, dimensions) {
      if (refuseForeground && role === 'sequence-foreground')
        throw new PreviewRenderResourceError();
      const canvas = { ...dimensions } as HTMLCanvasElement;
      surfaces.set(canvas, role);
      const log =
        (op: string) =>
        (...args: unknown[]) =>
          events.push({ role, op, args });
      const methods = Object.fromEntries(
        [
          'save',
          'restore',
          'clearRect',
          'rect',
          'roundRect',
          'drawImage',
          'clip',
          'fill',
          'translate',
          'scale',
          'rotate',
          'setTransform',
          'resetTransform',
          'beginPath',
          'lineTo',
          'moveTo',
          'closePath',
          'stroke',
        ].map((op) => [op, log(op)])
      );
      const stack: number[] = [];
      const context = {
        canvas,
        ...methods,
        createLinearGradient: () => ({ addColorStop() {} }),
        globalAlpha: 1,
        save() {
          stack.push(this.globalAlpha);
          log('save')();
        },
        restore() {
          this.globalAlpha = stack.pop()!;
          log('restore')();
        },
        globalCompositeOperation: 'source-over',
        fillStyle: '',
        fillRect(...args: number[]) {
          log('paint')(this.fillStyle, this.globalCompositeOperation, this.globalAlpha, ...args);
        },
        createImageData(width: number, height: number) {
          return { data: new Uint8ClampedArray(width * height * 4), width, height };
        },
        getImageData() {
          const data = new Uint8ClampedArray(dimensions.width * dimensions.height * 4);
          data.set([255, 0, 0, 255]);
          return { data };
        },
        putImageData(image: ImageData) {
          log('filtered')(...image.data.subarray(0, 4));
        },
      };
      Object.assign(canvas, { getContext: () => context });
      return { canvas, context: context as unknown as CanvasRenderingContext2D, ...allocation() };
    },
  };
  const bindings = new Map<string, PreviewSourceBinding>();
  for (const id of ['a1', 'b1'])
    bindings.set(id, {
      url: 'local',
      timestamp: 0,
      nextTimestamp: 1,
      target: 0,
      source: {
        sourceWidth: size.width,
        sourceHeight: size.height,
        draw(ctx, ...args) {
          const role = surfaces.get(ctx.canvas)!;
          alpha.push(ctx.globalAlpha);
          events.push({ role, op: id, args });
        },
      },
    });
  const readAsset = vi.fn(async (_id: string): Promise<Blob | null> => null);
  const drawing = createSequenceDrawing({ resources, readAsset });
  function close() {
    drawing.dispose();
    drawing.dispose();
    for (const release of releases) expect(release).toHaveBeenCalledOnce();
  }
  return { drawing, readAsset, events, bindings, releases, close, alpha, resources, surfaces };
}

it('borrows a single unmodified source, clips transparent panes and releases a gap', async () => {
  const { drawing, events, bindings, releases, close } = setup();
  const direct = await drawing.draw(projection(track).frameAt(0), size, bindings, signal);
  expect(direct.source).toBe(bindings.get('a1')!.source);
  direct.release();
  expect(releases).toHaveLength(0);
  const frame = await drawing.draw(projection(track, upper).frameAt(0), size, bindings, signal);
  expect(events.filter((event) => ['a1', 'b1'].includes(event.op))).toEqual([
    { role: 'sequence-composite', op: 'a1', args: [0, 0, 320, 180] },
    { role: 'sequence-composite', op: 'b1', args: [0, 0, 160, 90] },
  ]);
  expect(events.some((e) => e.op === 'paint')).toBe(false);
  expect(releases[0]).not.toHaveBeenCalled();
  frame.release();
  events.length = 0;
  const gap = await drawing.draw(projection(track).frameAt(12), size, bindings, signal);
  expect(events.map((e) => e.op)).toEqual(['clearRect']);
  gap.release();
  close();
});

function privacyBinding(itemId: string) {
  return {
    id: 'link-' + itemId,
    kind: 'shape',
    itemId,
    time: 'material',
    position: 'layer',
  } as const;
}

it('protects only the bound video before scaling and bypasses a cached raw frame', async () => {
  const { drawing, events, bindings, close, surfaces } = setup();
  const region = { ...createReviewPrivacy(1, 4, 0, 'cover'), graphicTrack: upper.id };
  const top = { ...upper, clips: [{ ...second, bindings: [privacyBinding(region.id)] }] };
  const lane = { enabled: true, instances: [], shapeClips: [region] };
  const input = prepareSequenceExecution(
    { ...sequence, sources: [a, b], tracks: [track, top] },
    size,
    { read: vi.fn() },
    { ...createQuickEditAdvancedContent(), annotationEffects: lane }
  );
  const outer = excludeLayerVisuals(
    { zoomRegions: [], annotationEffects: { lane } },
    input.sequence
  );
  expect(outer.annotationEffects.lane.shapeClips).toEqual([]);

  // The decoder can retain the same frame identity across the region's start and end.
  bindings.set(second.id, { ...bindings.get(second.id)!, sampleIdentity: {} });
  async function draw(time: number, playback: boolean) {
    events.length = 0;
    const frame = await drawing.draw(
      input.projection.frameAt(time),
      size,
      bindings,
      signal,
      input.layerContext,
      60,
      playback ? size : undefined
    );
    frame.release();
  }
  const images = () =>
    events
      .filter(({ op }) => op === 'drawImage')
      .map(({ args }) => surfaces.get(args[0] as HTMLCanvasElement));
  await draw(0, true);
  expect(events).toContainEqual({ role: 'sequence-scale', op: second.id, args: [0, 0, 160, 90] });
  expect(images()).toContain('sequence-scale');
  for (const [time, playback] of [
    [1, true],
    [3.99, true],
    [2, false],
  ] as const) {
    await draw(time, playback);
    expect(events.filter(({ op }) => op === clip.id || op === second.id)).toEqual([
      { role: 'sequence-composite', op: clip.id, args: [0, 0, 320, 180] },
      { role: 'privacy.source', op: second.id, args: [0, 0, 320, 180] },
    ]);
    expect(events.filter(({ op }) => op === 'fill').map(({ role }) => role)).toEqual([
      'privacy.source',
    ]);
    expect(images()).toContain('privacy.source');
    expect(images()).not.toContain('sequence-scale');
  }
  await draw(4, true);
  expect(events.some(({ role }) => role === 'privacy.source')).toBe(false);
  bindings.delete(second.id);
  await expect(draw(1, true)).rejects.toThrow('Missing privacy sample');
  expect(events).toEqual([]);
  close();
});

it('covers each retained side of a video dissolve before mixing either recording', async () => {
  const { drawing, events, bindings, close } = setup();
  const left = { ...createReviewPrivacy(0, 4, 0, 'cover'), x: 0.125, width: 0.25 };
  const right = { ...createReviewPrivacy(0, 4, 1, 'cover'), x: 0.625, width: 0.25 };
  const joined: SequenceTrack = {
    ...track,
    clips: [
      { ...clip, sourceEnd: 4, bindings: [privacyBinding(left.id)] },
      { ...second, start: 4, bindings: [privacyBinding(right.id)] },
    ],
    joins: [
      {
        leftId: clip.id,
        rightId: second.id,
        settings: { type: 'dissolve', before: 1, after: 1, scope: 'video' },
      },
    ],
  };
  const input = prepareSequenceExecution(
    { ...sequence, sources: [a, b], tracks: [joined] },
    size,
    { read: vi.fn() },
    {
      ...createQuickEditAdvancedContent(),
      annotationEffects: { enabled: true, instances: [], shapeClips: [left, right] },
    }
  );
  for (const { source } of bindings.values()) source.toVideoFrame = vi.fn();
  for (const time of [3.5, 4, 4.5]) {
    events.length = 0;
    const frame = await drawing.draw(
      input.projection.frameAt(time),
      size,
      bindings,
      signal,
      input.layerContext,
      60,
      time === 4 ? undefined : size
    );
    expect(frame.playback).toBe(time === 4 ? undefined : 'raster');
    expect(events.filter(({ op }) => op === clip.id || op === second.id)).toEqual([
      { role: 'privacy.source', op: clip.id, args: [0, 0, 320, 180] },
      { role: 'privacy.source', op: second.id, args: [0, 0, 320, 180] },
    ]);
    const applied = events
      .filter(({ role, op }) => role === 'privacy.source' && op === 'translate')
      .map(({ args }) => args);
    expect(applied).toEqual([
      [80, 90],
      [240, 90],
    ]);
    frame.release();
  }
  close();
});

it('skips only windows inside the opaque core of a rounded display during playback', async () => {
  const { drawing, events, bindings, close } = setup();
  const frame = projection(track, upper).frameAt(0);
  const [base, top] = frame.layers;
  const display = {
    ...top!,
    source: { ...top!.source, recording: { role: 'display' as const, id: 'B', groupId: 'g' } },
    placement: { x: 0, y: 0, width: 1, height: 1 },
    element: { id: upper.id, fit: 'cover' as const },
    decoration: { mirrored: false, appearance: { ...DEFAULT_CAMERA_APPEARANCE, roundness: 40 } },
  };
  async function draw(x: number, opacity: number) {
    events.length = 0;
    const layers = [
      {
        ...base!,
        placement: { x, y: 0, width: 0.5, height: 0.5 },
        element: { id: track.id, fit: 'cover' as const },
      },
      { ...display, opacity },
    ];
    (
      await drawing.draw({ ...frame, layers }, size, bindings, signal, undefined, 60, size)
    ).release();
    return events.filter((e) => ['a1', 'b1'].includes(e.op)).map((e) => e.op);
  }
  expect(await draw(0.25, 1)).toEqual(['b1']);
  expect(await draw(0, 1)).toEqual(['a1', 'b1']);
  expect(await draw(0.25, 0.5)).toEqual(['a1', 'b1']);
  close();
});

it('leaves cleared windows transparent without requesting local backgrounds or video', async () => {
  const { drawing, events, bindings, close } = setup();
  const project = editSequence(
    {
      ...sequence,
      sources: [a, b],
      tracks: [
        track,
        {
          ...upper,
          styles: [{ id: 'bg', start: 1, end: 4, appearance: { background: paint } }],
        },
      ],
    },
    {
      kind: 'cut',
      trackId: upper.id,
      mode: 'background',
      range: { start: 2, end: 6 },
      discard: true,
    },
    () => crypto.randomUUID()
  );
  const view = createSequenceProjection(project);
  bindings.delete('b1');
  expect(view.frameAt(2).layers.map((layer) => layer.trackId)).toEqual([track.id]);
  const clear = await drawing.draw(view.frameAt(2), size, bindings, signal);
  expect(clear.source).toBe(bindings.get('a1')!.source);
  clear.release();
  expect(events.some((e) => e.op === 'paint' || e.op === 'b1')).toBe(false);
  events.length = 0;
  const frame = await drawing.draw(view.frameAt(4), size, bindings, signal);
  expect(frame.source).toBe(bindings.get('a1')!.source);
  frame.release();
  close();
});

it('only prepares the advisory prepass for visible filtered tracks', async () => {
  const prepareSourcePrepass = vi.fn(async () => {});
  const create = vi.spyOn(gpu, 'createGpuPreviewRenderer').mockResolvedValue({
    allocatedBytes: 0,
    prepareSourcePrepass,
    render: vi.fn(),
    dispose: vi.fn(),
  });
  const drawing = createSequenceDrawing({ useGpu: () => true });
  try {
    const sourceFilters = {
      version: 1 as const,
      filters: [createSourceImageFilter('monochrome', 'gray')],
    };
    const filtered = { ...track, appearance: { ...track.appearance, sourceFilters } };
    const visible = { ...sequence, tracks: [filtered] };
    const hidden: typeof sequence = { ...sequence, tracks: [{ ...filtered, styleHidden: true }] };
    await drawing.prepareFilters(sequence, true);
    await drawing.prepareFilters(hidden, true);
    expect(create).not.toHaveBeenCalled();
    await drawing.prepareFilters(visible);
    expect(prepareSourcePrepass).not.toHaveBeenCalled();
    await drawing.prepareFilters(visible, true);
    expect(prepareSourcePrepass).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledOnce();
  } finally {
    drawing.dispose();
    create.mockRestore();
  }
});

it('applies the filter to B alone and ignores its legacy local background', async () => {
  const { drawing, events, bindings, close } = setup();
  const sourceFilters = {
    version: 1 as const,
    filters: [createSourceImageFilter('monochrome', 'gray')],
  };
  const edit = projection(track, {
    ...upper,
    styles: [
      {
        id: 'style',
        start: 1,
        end: 4,
        appearance: { background: paint, sourceFilters },
      },
    ],
  });
  (await drawing.draw(edit.frameAt(2), size, bindings, signal)).release();
  expect(events.find((e) => e.op === 'a1')?.role).toBe('sequence-composite');
  expect(events.find((e) => e.op === 'b1')?.role).toBe('source-image-filter');
  const rgb = events.find((e) => e.op === 'filtered')!.args.slice(0, 3);
  expect(new Set(rgb).size).toBe(1);
  expect(rgb[0]).toBeGreaterThan(0);
  expect(events.some((e) => e.op === 'paint' && e.args[0] === paint.color)).toBe(false);
  events.length = 0;
  (await drawing.draw(edit.frameAt(4), size, bindings, signal)).release();
  expect(events.some((e) => e.op === 'filtered' || e.op === 'paint')).toBe(false);
  close();
});

it('clips a shifted screen and restores mirrored camera framing after the point', async () => {
  const { drawing, events, bindings, close } = setup();
  const edit = projection(track, {
    ...upper,
    position: {
      ...upper.position,
      layout: { kind: 'pair', partnerId: 'screen' },
      screenBehavior: 'shift',
    },
    decoration: { appearance: { ...DEFAULT_CAMERA_APPEARANCE, shape: 'circle' }, mirrored: true },
    positions: [
      { ...upper.position, id: 'free', time: 3, transition: { type: 'none', duration: 0 } },
    ],
  });
  const split = edit.frameAt(1);
  const pane = split.layers[0]!.placement.clip!;
  (await drawing.draw(split, size, bindings, signal)).release();
  expect(events.find((e) => e.op === 'rect')!.args).toEqual([
    pane.x * size.width,
    pane.y * size.height,
    pane.width * size.width,
    pane.height * size.height,
  ]);
  expect(events.some((e) => e.op === 'lineTo')).toBe(false);
  expect(events.find((e) => e.op === 'scale')!.args).toEqual([-1, 1]);
  events.length = 0;
  (await drawing.draw(edit.frameAt(4), size, bindings, signal)).release();
  expect(events.some((e) => e.op === 'lineTo')).toBe(true);
  close();
});

const zoom = {
  ...createQuickEditZoomRegion({ id: 'zoom', at: 1, duration: 5 }),
  transform: { centerX: 0.5, centerY: 0.5, scale: 2 },
};
const zoomContent = {
  ...createQuickEditAdvancedContent(),
  zoom: { enabled: true, regions: [zoom] },
};
const zoomBinding = {
  kind: 'focus',
  time: 'material',
  position: 'layer',
  id: 'focus-A',
  itemId: zoom.id,
} as const;

it('magnifies only the selected source and keeps the independent upper camera in place', async () => {
  const { drawing, events, bindings, close } = setup();
  const input = prepareSequenceExecution(
    {
      ...sequence,
      sources: [a, b],
      tracks: [{ ...track, clips: [{ ...clip, bindings: [zoomBinding] }] }, upper],
    },
    size,
    { read: vi.fn() },
    zoomContent
  );
  const draw = async (time: number) =>
    (
      await drawing.draw(input.projection.frameAt(time), size, bindings, signal, input.layerContext)
    ).release();
  await draw(2);
  expect(events.filter((event) => ['a1', 'b1'].includes(event.op))).toEqual([
    { role: 'sequence-layer', op: 'a1', args: [-160, -90, 640, 360] },
    { role: 'sequence-composite', op: 'b1', args: [0, 0, 160, 90] },
  ]);
  events.length = 0;
  const frame = input.projection.frameAt(2);
  const play = async (opacity: number) => {
    const layers = frame.layers.map((item, index) => (index ? item : { ...item, opacity }));
    (
      await drawing.draw({ ...frame, layers }, size, bindings, signal, input.layerContext, 60, size)
    ).release();
    const role = events.find((event) => event.op === 'a1')?.role;
    events.length = 0;
    return role;
  };
  expect(await play(1)).toBe('sequence-composite');
  expect(await play(0.5)).toBe('sequence-layer');
  await draw(7);
  expect(events.filter((event) => event.op === 'a1')).toEqual([
    { role: 'sequence-composite', op: 'a1', args: [0, 0, 320, 180] },
  ]);
  close();
});

it.each([true, false])(
  'keeps outgoing focus out of incoming footage during video-only dissolve=%s',
  async (video) => {
    const { drawing, events, bindings, close } = setup();
    const input = prepareSequenceExecution(
      {
        ...sequence,
        sources: [a, b],
        tracks: [
          {
            ...track,
            clips: [
              { ...clip, bindings: [zoomBinding], sourceEnd: 4 },
              { ...second, start: 4 },
            ],
            joins: [
              {
                leftId: clip.id,
                rightId: second.id,
                settings: {
                  type: 'dissolve',
                  before: 1,
                  after: 1,
                  ...(video ? { scope: 'video' as const } : {}),
                },
              },
            ],
          },
        ],
      },
      size,
      { read: vi.fn() },
      zoomContent
    );
    for (const time of [3.5, 4, 4.5]) {
      events.length = 0;
      (
        await drawing.draw(
          input.projection.frameAt(time),
          size,
          bindings,
          signal,
          input.layerContext
        )
      ).release();
      expect(events.filter((event) => ['a1', 'b1'].includes(event.op))).toEqual([
        { role: 'sequence-layer', op: 'a1', args: [-160, -90, 640, 360] },
        { role: 'sequence-incoming', op: 'b1', args: [0, 0, 320, 180] },
      ]);
      if (!video) {
        events.length = 0;
        (
          await drawing.draw(
            input.projection.frameAt(time),
            size,
            bindings,
            signal,
            input.layerContext,
            60,
            size
          )
        ).release();
        expect(events.filter((e) => e.op === 'a1')).toEqual([
          { role: 'sequence-transition', op: 'a1', args: [-160, -90, 640, 360] },
        ]);
        expect(events.some((e) => e.role === 'sequence-layer')).toBe(false);
      }
    }
    close();
  }
);

function seam(settings: ReviewTransitionSettings) {
  return projection({
    ...track,
    appearance: { background: paint },
    clips: [
      { ...clip, sourceEnd: 4 },
      { ...second, start: 4, appearance: { background: { ...paint, color: '#aa88aa' } } },
    ],
    joins: [{ leftId: 'a1', rightId: 'b1', settings }],
  });
}

it.each([false, true])('ignores legacy clip fills during video-only dissolve=%s', async (video) => {
  const { drawing, events, bindings, close } = setup();
  const edit = seam({
    type: 'dissolve',
    before: 1,
    after: 1,
    ...(video ? { scope: 'video' } : {}),
  });
  for (const time of [3.5, 4, 4.5]) {
    const frame = edit.frameAt(time);
    (await drawing.draw(frame, size, bindings, signal)).release();
    const paints = events.filter(
      (e) => e.op === 'paint' && [paint.color, '#aa88aa'].includes(String(e.args[0]))
    );
    expect(paints).toEqual([]);
    expect(
      events.find((e) => e.op === 'paint' && e.args[1] === 'destination-in')!.args[2]
    ).toBeCloseTo(1 - frame.layers[0]!.join!.blend.incoming);
    events.length = 0;
  }
  close();
});

it('keeps style fade on the upper panel and never fills the stage', async () => {
  const { drawing, events, bindings, close } = setup();
  const edit = projection(track, {
    ...upper,
    styles: [
      {
        id: 'one',
        start: 1,
        end: 5,
        appearance: { background: paint },
        enter: { type: 'fade-black', duration: 1, color: '#ff00ff' },
      },
    ],
  });
  const frame = edit.frameAt(1.25);
  (await drawing.draw(frame, size, bindings, signal)).release();
  expect(events.find((e) => e.op === 'paint' && e.args[0] === '#ff00ff')).toMatchObject({
    role: 'sequence-transition',
    args: ['#ff00ff', 'source-atop', frame.layers[1]!.transition!.fadeOpacity, 0, 0, 160, 90],
  });
  close();
});

it('calls the GL backend with the agreed phase, retires failed frames and reuses a settled backend', async () => {
  const { drawing, bindings, releases, close } = setup();
  const selection = createGlTransitionSelection('BowTie')!;
  const edit = seam({ type: 'gl', selection, easing: 'EASE_IN_OUT', before: 1, after: 1 });
  const controller = new AbortController();
  effects.gl.mockImplementationOnce(async () => controller.abort());
  await expect(
    drawing.draw(edit.frameAt(3.25), size, bindings, controller.signal)
  ).rejects.toMatchObject({ name: 'AbortError' });
  for (const release of releases) expect(release).toHaveBeenCalledOnce();
  const frame = edit.frameAt(4.5);
  (await drawing.draw(frame, size, bindings, signal)).release();
  expect(effects.gl).toHaveBeenLastCalledWith(
    expect.objectContaining({
      selection,
      ...size,
      ratio: 16 / 9,
      progress: frame.layers[0]!.join!.blend.incoming,
    })
  );
  close();
  expect(effects.dispose).toHaveBeenCalledOnce();
});

it('retries missing artwork, reuses both bitmaps and releases them at session end', async () => {
  const { drawing, readAsset, bindings, releases, close } = setup();
  const edit = createSequenceProjection({
    ...sequence,
    sources: [a],
    tracks: [
      {
        ...track,
        appearance: {
          windowHeader: DEFAULT_WINDOW_HEADER,
          background: { enabled: false },
        },
      },
    ],
    composition: {
      initial: {
        items: [],
        background: {
          enabled: true,
          type: 'image',
          assetId: 'fill',
          imageFit: 'cover',
          layout: paint.layout,
        },
      },
      points: [],
    },
  });
  const header = { width: 240, height: 20, close: vi.fn() };
  const image = { width: 1, height: 1, close: vi.fn() };
  effects.header.mockResolvedValue(header);
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => image)
  );
  await expect(drawing.draw(edit.frameAt(1), size, bindings, signal)).rejects.toThrow();
  expect(releases[0]).toHaveBeenCalledOnce();
  const png = Uint8Array.from(
    atob(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2P4//8/AwAI/AL+KDvKigAAAABJRU5ErkJggg=='
    ),
    (ch) => ch.charCodeAt(0)
  );
  readAsset.mockResolvedValue(new Blob([png], { type: 'image/png' }));
  (await drawing.draw(edit.frameAt(1), size, bindings, signal)).release();
  (await drawing.draw(edit.frameAt(2), size, bindings, signal)).release();
  expect(readAsset).toHaveBeenCalledTimes(2);
  expect(effects.header).toHaveBeenCalledOnce();
  close();
  expect(header.close).toHaveBeenCalledOnce();
  expect(image.close).toHaveBeenCalledOnce();
});

it('fades only the joining pane and samples the uncropped source directly through the moving clip', async () => {
  const { drawing, events, bindings, alpha, close } = setup();
  const view = createSequenceProjection({
    ...sequence,
    sources: [a, b],
    tracks: [track, upper],
    composition: {
      initial: { soloId: track.id, items: [] },
      points: [
        {
          id: 'pair',
          time: 4,
          soloId: null,
          transition: { type: 'ease-in-out', duration: 1 },
          items: [
            {
              id: upper.id,
              position: {
                ...upper.position,
                layout: { kind: 'pair', partnerId: track.id },
                split: 'right',
              },
            },
          ],
        },
      ],
    },
  });
  const result = await drawing.draw(view.frameAt(3.5), size, bindings, signal);
  try {
    expect(alpha).toEqual([0.5, 1]);
    expect(events.filter((e) => e.op === 'a1' || e.op === 'b1').map((e) => [e.role, e.op])).toEqual(
      [
        ['sequence-composite', 'b1'],
        ['sequence-composite', 'a1'],
      ]
    );
    expect(events.some((e) => e.op === 'paint')).toBe(false);
  } finally {
    result.release();
    close();
  }
});

it('fades a keyed backdrop back to transparent gaps without painting local fills', async () => {
  const { drawing, events, bindings, close } = setup();
  const view = createSequenceProjection({
    ...sequence,
    sources: [a, b],
    tracks: [{ ...track, appearance: { background: paint } }, upper],
    composition: {
      initial: { items: [] },
      points: [
        {
          id: 'paint',
          time: 2,
          items: [],
          background: paint,
          transition: { type: 'ease-in-out', duration: 1 },
        },
        { id: 'clear', time: 4, items: [], transition: { type: 'ease-in-out', duration: 1 } },
      ],
    },
  });
  const render = async (time: number) => {
    events.length = 0;
    const frame = view.frameAt(time);
    const result = await drawing.draw(frame, size, bindings, signal);
    result.release();
    return frame;
  };
  expect((await render(1.85)).backdropTransition?.opacity).toBeCloseTo(0.5);
  expect(events.some((e) => e.role === 'sequence-backdrop')).toBe(false);
  expect(events.find((e) => e.op === 'paint' && e.args[0] === paint.color)?.args[2]).toBeCloseTo(
    0.5
  );
  await render(3.85);
  expect(
    events.find((e) => e.op === 'paint' && e.args[1] === 'destination-out')?.args[2]
  ).toBeCloseTo(0.5);
  await render(4);
  expect(events.some((e) => e.op === 'paint')).toBe(false);
  close();
});

it('reuses each side of a blurred backdrop transition on consecutive frames', async () => {
  const { drawing, bindings, close, events } = setup();
  const background = {
    enabled: true,
    type: 'gradient',
    layout: { padding: 0, cornerRadius: 0, blur: 6 },
    gradient: {
      type: 'linear',
      angle: 90,
      interpolation: 'srgb',
      repeat: { enabled: false, span: 1 },
      stops: [
        { id: 'a', midpoint: 0.5, color: '#000000ff', position: 0 },
        { id: 'b', midpoint: 0.5, color: '#ffffffff', position: 1 },
      ],
    },
  } as const;
  const view = createSequenceProjection({
    ...sequence,
    sources: [a, b],
    tracks: [track, upper],
    composition: {
      initial: {
        items: [],
        background: {
          ...background,
          gradient: { ...background.gradient, stops: [...background.gradient.stops] },
        },
      },
      points: [
        {
          id: 'fade',
          time: 2,
          items: [],
          background: {
            ...background,
            gradient: { ...background.gradient, angle: 45, stops: [...background.gradient.stops] },
          },
          transition: { type: 'none', duration: 0 },
        },
      ],
    },
  });
  try {
    for (const time of [1.8, 1.9, 2]) {
      const result = await drawing.draw(view.frameAt(time), size, bindings, signal);
      result.release();
    }
    expect(events.some((e) => e.role === 'sequence-backdrop')).toBe(false);
    expect(
      events.filter(
        (e) => e.role === 'background-source' && e.op === 'paint' && e.args[0] === '#000000'
      )
    ).toHaveLength(2);
  } finally {
    close();
  }
});

it.each([
  [true, false],
  [false, false],
  [false, true],
] as const)(
  'projects a composition window with stroke=%s and foreground refusal=%s',
  async (stroke, refused) => {
    const project = vi.fn();
    const { drawing, bindings, events, resources, close } = setup(refused);
    const surfaces: ReturnType<typeof resources.canvas>[] = [];
    const renderer = vi.spyOn(spatial, 'createReviewSpatialRenderer').mockImplementation(() => ({
      allocations: [],
      resourceCounters: {
        managedBytes: 0,
        peakManagedBytes: 0,
        canvasCount: 0,
        peakCanvasCount: 0,
      },
      draw: project,
      dispose: vi.fn(),
      validateSizes: vi.fn(),
      surface: (_role, width, height) => {
        const surface = resources.canvas('test', { width, height }, { alpha: true });
        surfaces.push(surface);
        return surface;
      },
    }));
    const tilt = spatialFocus(createQuickEditZoomRegion({ id: 'turn', at: 1, duration: 4 }));
    tilt.perspective = { ...tilt.perspective!, rotateZ: 6, rotateX: 13 };
    const content = {
      ...createQuickEditAdvancedContent(),
      zoom: { enabled: true, regions: [tilt] },
    };
    const output = { width: 482, height: 796 };
    const execution = prepareSequenceExecution(
      {
        ...sequence,
        tracks: [
          {
            ...track,
            bindings: [
              { kind: 'focus', id: 'focus', itemId: tilt.id, time: 'project', position: 'layer' },
            ],
          },
        ],
        composition: {
          initial: {
            items: [
              {
                id: track.id,
                fit: 'cover',
                ...(stroke ? { border: { width: 2, color: '#ffffff' } } : {}),
              },
            ],
          },
          points: [],
        },
      },
      output,
      { read: vi.fn() },
      content
    );
    try {
      (
        await drawing.draw(
          execution.projection.frameAt(3),
          output,
          bindings,
          signal,
          execution.layerContext
        )
      ).release();
      const points = events
        .filter((e) => e.role === 'sequence-composite' && (e.op === 'moveTo' || e.op === 'lineTo'))
        .map((e) => e.args);
      expect(points).toHaveLength(stroke ? 8 : 4);
      expect(project).toHaveBeenCalledOnce();
      expect(events.some((e) => e.role === 'sequence-layer')).toBe(true);
      events.length = 0;
      const frame = execution.projection.frameAt(3);
      const above = projection(upper).frameAt(3).layers[0]!;
      const live = await drawing.draw(
        stroke ? frame : { ...frame, layers: [...frame.layers, above] },
        output,
        bindings,
        signal,
        execution.layerContext,
        60,
        output
      );
      try {
        if (refused) {
          expect(project).toHaveBeenCalledTimes(2);
          expect(live.playback).toBe('raster');
          expect(events.some((e) => e.role === 'sequence-composite' && e.op === 'b1')).toBe(true);
          return;
        }
        if (!stroke) {
          expect(events.some((e) => e.role === 'sequence-foreground' && e.op === 'b1')).toBe(true);
          expect(project).toHaveBeenCalledOnce();
          expect(live.playback).toMatchObject({
            planes: [
              { opacity: 1 },
              { inverse: expect.any(Array), clip: { radius: 0 } },
              { opacity: 1 },
            ],
          });
          const target = resources.canvas('test', output, { alpha: true });
          surfaces.push(target);
          for (let i = 0; i < 2; i++)
            live.source.draw(target.context, 0, 0, output.width, output.height);
          expect(project).toHaveBeenCalledTimes(2);
          return;
        }
      } finally {
        live.release();
      }
      expect(events.some((e) => e.role === 'sequence-layer')).toBe(false);
      expect(
        events
          .filter(
            (e) => e.role === 'sequence-composite' && (e.op === 'moveTo' || e.op === 'lineTo')
          )
          .map((e) => e.args)
      ).toEqual(points);
      expect(points.slice(0, 4)).toEqual(points.slice(4));
      for (const [x, y] of points) {
        expect(x).toBeGreaterThanOrEqual(-1e-6);
        expect(y).toBeGreaterThanOrEqual(-1e-6);
        expect(x).toBeLessThanOrEqual(output.width + 1e-6);
        expect(y).toBeLessThanOrEqual(output.height + 1e-6);
      }
    } finally {
      renderer.mockRestore();
      for (const surface of surfaces) surface.release();
      close();
    }
  }
);

it('borrows only a matching paused mask on first hover and still projects each new sample', async () => {
  vi.stubGlobal(
    'Path2D',
    class {
      moveTo = vi.fn();
      lineTo = vi.fn();
      closePath = vi.fn();
    }
  );
  const player = setup();
  const hover = setup();
  const paused = createSequenceDrawing({ resources: player.resources, preview: 'player' });
  const advisory = createSequenceDrawing({ resources: hover.resources, preview: 'advisory' });
  const retry = createSequenceDrawing({ resources: hover.resources, preview: 'advisory' });
  const reserve = vi.spyOn(hover.resources, 'bytes');
  const project = vi.fn();
  let painting = player;
  const surfaces: ReturnType<typeof player.resources.canvas>[] = [];
  const renderer = vi.spyOn(spatial, 'createReviewSpatialRenderer').mockImplementation(() => ({
    allocations: [],
    resourceCounters: { managedBytes: 0, peakManagedBytes: 0, canvasCount: 0, peakCanvasCount: 0 },
    draw: project,
    dispose: vi.fn(),
    validateSizes: vi.fn(),
    surface: (_role, width, height) => {
      const surface = painting.resources.canvas('test', { width, height });
      surfaces.push(surface);
      return surface;
    },
  }));
  const tilt = spatialFocus({ ...zoom, id: 'tilt' });
  tilt.perspective = { ...tilt.perspective!, rotateY: 15 };
  const regions = [tilt, { ...zoom, spotlight: { ...createQuickEditSpotlight(), blur: 0 } }];
  const bindings = regions.map(({ id }) => ({ ...zoomBinding, id: 'bind-' + id, itemId: id }));
  const execution = prepareSequenceExecution(
    { ...sequence, sources: [a, b], tracks: [{ ...track, clips: [{ ...clip, bindings }] }] },
    size,
    { read: vi.fn() },
    { ...zoomContent, zoom: { enabled: true, regions } }
  );
  const context = execution.layerContext!;
  const draw = async (owner: typeof paused, time: number, layer = context) => {
    const frame = execution.projection.frameAt(time);
    painting = owner === paused ? player : hover;
    (await owner.draw(frame, size, painting.bindings, signal, layer)).release();
  };
  try {
    advisory.prepareSpatial(context);
    expect(renderer).not.toHaveBeenCalled();
    await draw(paused, 2);
    expect(player.events.some((e) => e.role === 'spotlight.dim' && e.op === 'filtered')).toBe(true);
    expect(renderer).toHaveBeenCalledOnce();
    advisory.prepareSpatial({ ...context });
    expect(renderer).toHaveBeenCalledOnce();
    advisory.prepareSpatial(context);
    expect(renderer).toHaveBeenCalledTimes(2);
    project.mockClear();
    await draw(advisory, 3);
    expect(renderer).toHaveBeenCalledTimes(2);
    expect(reserve).not.toHaveBeenCalledWith('spotlight.coverage', expect.anything());
    expect(hover.events.some((e) => e.role === 'sequence-layer' && e.op === 'drawImage')).toBe(
      true
    );
    await draw(advisory, 4);
    expect(project.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(hover.events.filter((e) => e.op === 'a1')).toHaveLength(2);
    expect(reserve).not.toHaveBeenCalledWith('spotlight.coverage', expect.anything());
    renderer.mockImplementationOnce(() => {
      throw new Error('WebGL unavailable during idle preparation');
    });
    retry.prepareSpatial(context);
    expect(renderer).toHaveBeenCalledTimes(3);
    await draw(retry, 3);
    expect(renderer).toHaveBeenCalledTimes(4);
    expect(reserve).not.toHaveBeenCalledWith('spotlight.coverage', expect.anything());
    paused.dispose();
    await draw(advisory, 3);
    expect(reserve).toHaveBeenCalledWith('spotlight.coverage', expect.anything());
    reserve.mockClear();
    await draw(advisory, 4);
    expect(reserve).not.toHaveBeenCalledWith('spotlight.coverage', expect.anything());
    await draw(advisory, 1.1);
    expect(reserve).toHaveBeenCalledWith('spotlight.coverage', expect.anything());
    reserve.mockClear();
    await draw(advisory, 1.1, { ...context });
    expect(reserve).toHaveBeenCalledWith('spotlight.coverage', expect.anything());
  } finally {
    paused.dispose();
    advisory.dispose();
    retry.dispose();
    renderer.mockRestore();
    reserve.mockRestore();
    for (const surface of surfaces) surface.release();
    player.close();
    hover.close();
  }
});

it('reclaims the previous mask pair when overlapping playback spotlights move on a blended layer', async () => {
  // Scale UHD and the ledger by the same area ratio. Eight surfaces fit until
  // the new pair needs its temporary coverage bytes.
  const maximumManagedBytes = Math.floor((256 * 1024 * 1024) / 12 ** 2);
  const fixture = setup();
  const image = (width: number, height: number) => ({
    data: new Uint8ClampedArray(width * height * 4),
    width,
    height,
  });
  vi.stubGlobal('Path2D', class {});
  const pool = createPreviewRenderResources({
    maximumManagedBytes,
    maximumCanvases: 28,
    createCanvas() {
      const { canvas, context } = fixture.resources.canvas('surface', size);
      Object.assign(context, {
        createImageData: image,
        getImageData: (_x: number, _y: number, width: number, height: number) =>
          image(width, height),
      });
      return canvas;
    },
  });
  const reserve = vi.spyOn(pool, 'bytes');
  const drawing = createSequenceDrawing({ resources: pool });
  const focus = { ...createQuickEditSpotlight(), blur: 0 };
  const draw = async (x: number) => {
    const regions = [
      { ...zoom, spotlight: focus },
      { ...zoom, id: 'moving', spotlight: { ...focus, area: { ...focus.area, x } } },
    ];
    const input = prepareSequenceExecution(
      {
        ...sequence,
        sources: [a],
        tracks: [
          {
            ...track,
            layerStyle: { blend: 'screen' },
            clips: [
              {
                ...clip,
                bindings: regions.map(({ id }) => ({
                  ...zoomBinding,
                  id: 'bind-' + id,
                  itemId: id,
                })),
              },
            ],
          },
        ],
      },
      size,
      { read: vi.fn() },
      { ...zoomContent, zoom: { enabled: true, regions } }
    );
    (
      await drawing.draw(
        input.projection.frameAt(2),
        size,
        fixture.bindings,
        signal,
        input.layerContext,
        30,
        size
      )
    ).release();
  };
  try {
    await draw(0.1);
    await draw(0.2);
    const attempts = reserve.mock.calls.filter(([role]) => role === 'spotlight.coverage');
    expect(attempts.length).toBeGreaterThanOrEqual(2);
    expect(
      reserve.mock.results.some(
        (result) => result.type === 'throw' && result.value instanceof PreviewRenderResourceError
      )
    ).toBe(true);
    expect(pool.counters.peakManagedBytes).toBeLessThanOrEqual(maximumManagedBytes);
    reserve.mockClear();
    await draw(0.2);
    expect(reserve).not.toHaveBeenCalledWith('spotlight.coverage', expect.anything());
  } finally {
    drawing.dispose();
    fixture.drawing.dispose();
    pool.dispose();
    reserve.mockRestore();
  }
});

it('reclaims idle UHD filter textures when the next paused layer needs both spotlight masks', async () => {
  const uhd = { width: 3840, height: 2160 };
  const pixels = uhd.width * uhd.height;
  const fixture = setup();
  const pool = createPreviewRenderResources({
    maximumManagedBytes: 256 * 1024 * 1024,
    maximumCanvases: 28,
    createCanvas: () => fixture.resources.canvas('surface', uhd).canvas,
  });
  const drawing = createSequenceDrawing({ resources: pool, useGpu: () => true });
  const source = fixture.bindings.get(clip.id)!.source;
  Object.assign(source, { sourceWidth: uhd.width, sourceHeight: uhd.height });
  source.toVideoFrame = () => ({ close: vi.fn() }) as unknown as VideoFrame;
  const close = vi.fn();
  const dispose = vi.fn();
  const open = vi.spyOn(gpu, 'createGpuPreviewRenderer').mockImplementation(async (options) => {
    // Output, decoded source and a single rgba16float color pass.
    const bytes = pixels * (8 + 4 + 8);
    const retained = options!.reserve!(bytes);
    return {
      allocatedBytes: bytes,
      render: async () => ({ close }) as unknown as ImageBitmap,
      dispose() {
        retained.release();
        dispose();
      },
    };
  });
  const masks = vi
    .spyOn(spotlight, 'drawSceneSpotlights')
    .mockImplementation((_ctx, canvas, _scratch, frames, resources) => {
      if (!frames.length) return;
      // Model the projected mask pair without allocating pixel arrays in the test.
      const dim = resources!.canvas('spotlight.dim', canvas);
      try {
        resources!.canvas('spotlight.blur', canvas).release();
      } finally {
        dim.release();
      }
    });
  const color = createSourceImageFilter('color', 'track-color');
  if (color.kind !== 'color') throw new Error('Expected color controls');
  color.parameters.brightness = 1.15;
  const input = prepareSequenceExecution(
    {
      ...sequence,
      sources: [{ ...a, ...uhd }],
      tracks: [
        {
          ...track,
          appearance: { ...track.appearance, sourceFilters: { version: 1, filters: [color] } },
          clips: [{ ...clip, bindings: [zoomBinding] }],
          styles: [{ id: 'off', start: 1, end: 4, appearance: { sourceFilters: null } }],
        },
      ],
    },
    uhd,
    { read: vi.fn() },
    {
      ...zoomContent,
      zoom: { enabled: true, regions: [{ ...zoom, spotlight: createQuickEditSpotlight() }] },
    }
  );
  const draw = async (time: number) =>
    (
      await drawing.draw(
        input.projection.frameAt(time),
        uhd,
        fixture.bindings,
        signal,
        input.layerContext
      )
    ).release();
  try {
    await draw(0);
    await draw(0.5);
    expect(close).toHaveBeenCalledTimes(2);
    expect(open).toHaveBeenCalledOnce();
    expect(dispose).not.toHaveBeenCalled();
    await draw(2);
    expect(close).toHaveBeenCalledTimes(2);
    expect(masks.mock.calls.some((call) => call[3].length)).toBe(true);
    expect(dispose).toHaveBeenCalledOnce();
    expect(pool.counters.managedBytes).toBe(4 * 4 * pixels);
    await draw(0);
    expect(open).toHaveBeenCalledTimes(2);
    expect(close).toHaveBeenCalledTimes(3);
  } finally {
    drawing.dispose();
    fixture.drawing.dispose();
    pool.dispose();
    open.mockRestore();
    masks.mockRestore();
  }
});

it('keeps five 1080p programs together and processes six in order within one scratch budget', async () => {
  const hd = { width: 1920, height: 1080 };
  const output = { width: 1280, height: 720 };
  const fixture = setup();
  const drawing = createSequenceDrawing({ resources: fixture.resources, useGpu: () => true });
  const binding = fixture.bindings.get(clip.id)!;
  const template = projection(track).frameAt(2);
  const base = template.layers[0]!;
  const layers = Array.from({ length: 6 }, (_value, index) => {
    const id = 'track-' + index;
    const color = createSourceImageFilter('color', id);
    if (color.kind !== 'color') throw new Error('Expected color controls');
    color.parameters.brightness = 1.15;
    const sourceFilters = {
      version: 1 as const,
      filters: [color, createSourceImageFilter('blur', 'soft')],
    };
    fixture.bindings.set(id, {
      ...binding,
      source: {
        ...binding.source,
        sourceWidth: hd.width,
        sourceHeight: hd.height,
        toVideoFrame: () => ({ close: vi.fn() }) as unknown as VideoFrame,
      },
    });
    return {
      ...base,
      trackId: id,
      opacity: 0.5,
      clip: { ...base.clip, id },
      source: { ...base.source, ...hd },
      appearance: { ...base.appearance, sourceFilters },
    };
  });
  const events: string[] = [];
  const open = vi.spyOn(gpu, 'createGpuPreviewRenderer').mockResolvedValue({
    allocatedBytes: 0,
    dispose: vi.fn(),
    async render(request) {
      const { stack } = request.layers[0]!.imageFilters!;
      expect(stack.filters.map((item) => item.kind)).toEqual(['color', 'blur']);
      expect(request.output).toEqual(hd);
      events.push(stack.filters[0]!.id);
      return { close: () => events.push('release') } as unknown as ImageBitmap;
    },
  });
  const draw = (count: number, compositeFiltered = false) =>
    drawing.draw(
      { ...template, layers: layers.slice(0, count) },
      output,
      fixture.bindings,
      signal,
      undefined,
      30,
      hd,
      undefined,
      compositeFiltered
    );
  try {
    const native = await draw(5);
    expect(native.playback).toMatchObject({ planes: expect.any(Array) });
    native.release();
    expect(open).not.toHaveBeenCalled();
    const sequential = await draw(6);
    expect(sequential.playback).toBe('raster');
    sequential.release();
    expect(events).toEqual(layers.flatMap((layer) => [layer.clip.id, 'release']));
    events.length = 0;
    const grouped = await draw(5, true);
    expect(grouped.playback).toBe('raster');
    const drawImage = vi.fn();
    grouped.source.draw(
      { drawImage } as unknown as CanvasRenderingContext2D,
      0,
      0,
      output.width,
      output.height
    );
    expect(drawImage).toHaveBeenCalledOnce();
    grouped.release();
    expect(events).toEqual(layers.slice(0, 5).flatMap((layer) => [layer.clip.id, 'release']));
    expect(open).toHaveBeenCalledOnce();
  } finally {
    drawing.dispose();
    fixture.close();
    open.mockRestore();
  }
});

it('reuses the paused source filter before redrawing each composition, never the final surface', async () => {
  const { drawing, bindings, events, close } = setup();
  const binding = bindings.get(clip.id)!;
  const sourceFilters = {
    version: 1 as const,
    filters: [createSourceImageFilter('monochrome', 'track')],
  };
  const view = projection({ ...track, appearance: { ...track.appearance, sourceFilters } });
  const sample = {};
  for (const sampleIdentity of [sample, sample, {}]) {
    bindings.set(clip.id, { ...binding, sampleIdentity });
    (await drawing.draw(view.frameAt(2), size, bindings, signal)).release();
  }
  expect(events.filter((event) => event.op === 'filtered')).toHaveLength(2);
  expect(
    events.filter((event) => event.role === 'sequence-composite' && event.op === 'drawImage')
  ).toHaveLength(3);
  close();
});

it('keeps track brightness on the native video plane before GPU composition', async () => {
  const { drawing, bindings, events, close } = setup();
  const source = bindings.get(clip.id)!.source;
  source.toVideoFrame = vi.fn();
  const color = createSourceImageFilter('color', 'track-color');
  if (color.kind !== 'color') throw new Error('Expected color controls');
  color.parameters.brightness = 1.15;
  const sourceFilters = { version: 1 as const, filters: [color] };
  const frame = projection({
    ...track,
    appearance: { ...track.appearance, sourceFilters },
  }).frameAt(2);
  const output = { width: 160, height: 90 };
  const filter = vi.fn();
  const live = await drawing.draw(frame, output, bindings, signal, undefined, 60, size, {
    filter,
    measure: (_phase, read) => read(),
  });
  try {
    expect(live.playback).toMatchObject({
      planes: [{ source, imageFilters: { stack: sourceFilters, logical: size, projectTime: 2 } }],
    });
    expect(events).toHaveLength(0);
    const ctx = { drawImage: vi.fn() } as unknown as CanvasRenderingContext2D;
    live.source.draw(ctx, 0, 0, 160, 90);
    live.source.draw(ctx, 0, 0, 160, 90);
    expect(events.filter((event) => event.op === 'filtered')).toHaveLength(1);
    expect(filter.mock.calls).toEqual([
      ['plane', output],
      ['planeFallback', output],
    ]);
  } finally {
    live.release();
    close();
  }
});

it('resolves clip overrides, local Off and project-clock grain without replacing the authored stack', async () => {
  const { drawing, bindings, events, close } = setup();
  const binding = bindings.get(clip.id)!;
  const token = {};
  bindings.set(clip.id, { ...binding, sampleIdentity: token });
  binding.source.toVideoFrame = vi.fn();
  const inherited = {
    version: 1 as const,
    filters: [createSourceImageFilter('monochrome', 'track')],
  };
  const stack = {
    version: 1 as const,
    filters: [
      createSourceImageFilter('vignette', 'edge'),
      { ...createSourceImageFilter('blur', 'soft'), intensity: 0.25 },
      createSourceImageFilter('grain', 'grain'),
      { ...createSourceImageFilter('sepia', 'old'), enabled: false },
    ],
  };
  const view = projection({
    ...track,
    appearance: { ...track.appearance, sourceFilters: inherited },
    clips: [{ ...clip, appearance: { sourceFilters: stack } }],
    styles: [{ id: 'off', start: 2, end: 3, appearance: { sourceFilters: null } }],
  });
  for (const time of [1, 2, 3]) {
    const live = await drawing.draw(
      view.frameAt(time),
      size,
      bindings,
      signal,
      undefined,
      60,
      size
    );
    if (time === 2) {
      expect(live.source).toBe(binding.source);
      expect(live.playback).toBeUndefined();
    } else
      expect(live.playback).toMatchObject({
        planes: [
          {
            imageFilters: {
              stack,
              logical: size,
              projectTime: time,
              reuseToken: token,
              reuseMode: 'static-program',
            },
          },
        ],
      });
    live.release();
  }
  expect(events).toHaveLength(0);
  close();
});

it.each([
  'monochrome',
  'sepia',
  'sharpen',
  'pixelate',
  'blur',
  'bloom',
  'vignette',
  'grain',
] as const)(
  'routes %s to the same plane and preserves explicit Off on a video-only dissolve',
  async (kind) => {
    const { drawing, bindings, events, close } = setup();
    for (const { source } of bindings.values()) source.toVideoFrame = vi.fn();
    const sourceFilters = { version: 1 as const, filters: [createSourceImageFilter(kind, kind)] };
    const view = projection({
      ...track,
      appearance: { ...track.appearance, sourceFilters },
      clips: [
        { ...clip, sourceEnd: 4 },
        { ...second, start: 4, appearance: { sourceFilters: null } },
      ],
      joins: [
        {
          leftId: clip.id,
          rightId: second.id,
          settings: { type: 'dissolve', before: 1, after: 1, scope: 'video' },
        },
      ],
    });
    const live = await drawing.draw(view.frameAt(4), size, bindings, signal, undefined, 60, size);
    const planes = live.playback;
    if (!planes || planes === 'raster') throw Error('Expected native dissolve');
    expect(planes.planes[0]).toMatchObject({
      blend: 'over',
      opacity: 0.5,
      imageFilters: { stack: sourceFilters, projectTime: 4, logical: size },
    });
    expect(planes.planes[1]).toMatchObject({ blend: 'add', opacity: 0.5 });
    expect(planes.planes[1]?.imageFilters).toBeUndefined();
    expect(events).toHaveLength(0);
    live.release();
    close();
  }
);

it.each([true, false])(
  'shares a filtered sample across a style edge only for equal stacks (%s)',
  async (same) => {
    const { drawing, bindings, events, close } = setup();
    const stack = { version: 1 as const, filters: [createSourceImageFilter('monochrome', 'one')] };
    const next = same
      ? structuredClone(stack)
      : { ...stack, filters: [createSourceImageFilter('sepia', 'two')] };
    const view = projection({
      ...track,
      appearance: { ...track.appearance, sourceFilters: stack },
      styles: [
        {
          id: 'edge',
          start: 1,
          end: 5,
          appearance: { background: paint, sourceFilters: next },
          enter: { type: 'dissolve', duration: 1 },
        },
      ],
    });
    const frame = view.frameAt(1.5);
    expect(frame.layers[0]?.transition).toBeTruthy();
    (await drawing.draw(frame, size, bindings, signal)).release();
    expect(events.filter((e) => e.op === 'filtered')).toHaveLength(same ? 1 : 2);
    close();
  }
);

it('hands both plain dissolve frames to GPU playback and keeps a lazy software path', async () => {
  const { drawing, bindings, events, close } = setup();
  for (const { source } of bindings.values()) source.toVideoFrame = vi.fn();
  const frame = seam({ type: 'dissolve', before: 1, after: 1 }).frameAt(4);
  const live = await drawing.draw(frame, size, bindings, signal, undefined, 60, size);
  expect(live.playback).toMatchObject({
    planes: [
      { blend: 'over', opacity: 0.5 },
      { blend: 'add', opacity: 0.5 },
    ],
  });
  expect(events).toHaveLength(0);
  const ctx = { drawImage: vi.fn() } as unknown as CanvasRenderingContext2D;
  live.source.draw(ctx, 0, 0, 320, 180);
  live.source.draw(ctx, 0, 0, 320, 180);
  expect(events.filter((event) => ['a1', 'b1'].includes(event.op)).map((e) => e.op)).toEqual([
    'a1',
    'b1',
  ]);
  live.release();
  const paused = await drawing.draw(frame, size, bindings, signal);
  expect(paused.playback).toBeUndefined();
  paused.release();
  close();
});

it('separates a masked upper video over the composed scene and paints software fallback once', async () => {
  const { drawing, bindings, events, close } = setup();
  const frame = projection(track, upper).frameAt(0);
  const top = {
    ...frame.layers[1]!,
    element: { id: upper.id, fit: 'cover' as const },
    decoration: { mirrored: false, appearance: { ...DEFAULT_CAMERA_APPEARANCE, roundness: 20 } },
  };
  const native = bindings.get('b1')!.source;
  native.toVideoFrame = vi.fn();
  const live = await drawing.draw(
    { ...frame, layers: [frame.layers[0]!, top] },
    size,
    bindings,
    signal,
    undefined,
    60,
    size
  );
  const stack = live.playback;
  if (!stack || stack === 'raster') throw Error('expected two planes');
  expect(stack.planes[1]?.source).toBe(native);
  expect(events.some((e) => e.op === 'b1')).toBe(false);
  const mask = {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    clip: vi.fn(),
    fillRect: vi.fn(),
  };
  stack.mask!.paint(mask as unknown as CanvasRenderingContext2D);
  expect(mask.roundRect).toHaveBeenCalledWith(160, 0, 160, 90, 9);
  const ctx = { drawImage: vi.fn() } as unknown as CanvasRenderingContext2D;
  for (let i = 0; i < 2; i++) live.source.draw(ctx, 0, 0, 320, 180);
  expect(events.filter((e) => e.op === 'b1')).toHaveLength(1);
  live.release();
  close();
});

it('renders a blended upper track in isolation in playback and export', async () => {
  const { drawing, bindings, close, events } = setup();
  const input = prepareSequenceExecution(
    {
      ...sequence,
      sources: [a, b],
      tracks: [track, { ...upper, layerStyle: { blend: 'screen' } }],
    },
    size,
    { read: vi.fn() }
  );
  for (const preview of [size, undefined]) {
    const result = await drawing.draw(
      input.projection.frameAt(0),
      size,
      bindings,
      signal,
      input.layerContext,
      30,
      preview
    );
    expect(events.filter((e) => e.op === 'b1').map((e) => e.role)).toEqual([
      'sequence-layer-style',
    ]);
    expect(events.some((e) => e.op === 'a1')).toBe(true);
    events.length = 0;
    result.release();
  }
  close();
});

it('stops clipping a track when its matte becomes a connector in preview and export', async () => {
  const { drawing, bindings, close, events } = setup();
  const shape = { ...createReviewRectangle(0, 4, 0), graphicTrack: null, radius: 24 };
  const mask = { sourceId: shape.id, inverted: false, feather: 0 };
  for (const item of [shape, switchReviewShape(shape, 'arrow')]) {
    const input = prepareSequenceExecution(
      { ...sequence, sources: [a, b], tracks: [track, { ...upper, layerStyle: { mask } }] },
      size,
      { read: vi.fn() },
      {
        ...createQuickEditAdvancedContent(),
        annotationEffects: { enabled: true, instances: [], shapeClips: [item] },
      }
    );
    for (const preview of [{ width: 640, height: 360 }, undefined]) {
      const result = await drawing.draw(
        input.projection.frameAt(0),
        size,
        bindings,
        signal,
        input.layerContext,
        30,
        preview
      );
      expect(events.some((e) => e.role === 'sequence-layer-style' && e.op === 'rotate')).toBe(
        item.kind === 'rectangle'
      );
      if (item.kind === 'rectangle') {
        const scales = events.filter((e) => e.role === 'sequence-layer-style' && e.op === 'scale');
        expect(scales.at(-1)?.args).toEqual(preview ? [0.5, 0.5] : [1, 1]);
        expect(
          events
            .filter((e) => e.role === 'sequence-layer-style' && e.op === 'roundRect')
            .at(-1)
            ?.args.at(-1)
        ).toBe(24);
      }
      events.length = 0;
      result.release();
    }
  }
  close();
});

it('keeps the lower layer and the source scale under a trimmed header during playback and export', async () => {
  const { drawing, events, bindings, close } = setup();
  const frame = projection(track, {
    ...upper,
    position: track.position,
    clips: [{ ...second, framing: { crop: { x: 0, y: 0, width: 1, height: 0.2 } } }],
  }).frameAt(0);
  for (const playback of [size, undefined]) {
    events.length = 0;
    const rendered = await drawing.draw(frame, size, bindings, signal, undefined, 60, playback);
    expect(
      events.filter((e) => ['a1', 'b1'].includes(e.op)).map(({ op, args }) => [op, args])
    ).toEqual([
      ['a1', [0, 0, 320, 180]],
      ['b1', [0, 0, 320, 180]],
    ]);
    expect(events).toContainEqual(expect.objectContaining({ op: 'rect', args: [0, 0, 320, 36] }));
    rendered.release();
  }
  close();
});

it('uses both source masks across a video-only join without borrowing either original', async () => {
  const { drawing, events, bindings, close } = setup();
  const view = projection({
    ...track,
    clips: [
      { ...clip, sourceEnd: 4, framing: { crop: { x: 0, y: 0, width: 1, height: 0.2 } } },
      { ...second, start: 4, framing: { crop: { x: 0.5, y: 0, width: 0.5, height: 1 } } },
    ],
    joins: [
      {
        leftId: 'a1',
        rightId: 'b1',
        settings: { type: 'dissolve', before: 1, after: 1, scope: 'video' },
      },
    ],
  });
  for (const at of [3.5, 4, 4.5]) {
    events.length = 0;
    (await drawing.draw(view.frameAt(at), size, bindings, signal)).release();
    const masks = events.filter((item) => item.op === 'rect').map((item) => item.args);
    expect(masks).toContainEqual([0, 0, 320, 36]);
    expect(masks).toContainEqual([160, 0, 160, 180]);
  }
  close();
});

it('reflows browser controls at the visible width and scales the whole decorated clip', async () => {
  const { drawing, bindings, close, resources } = setup();
  const output = { width: 1920, height: 1184 };
  const assets: { width: number; height: number; svg: string }[] = [];
  effects.header.mockImplementation(
    async (url: string, _signal: AbortSignal, { backing }: { backing: typeof output }) => {
      assets.push({ ...backing, svg: decodeURIComponent(url) });
      return { ...backing, close: vi.fn() };
    }
  );
  async function paint(width: number, scale: number, owner = drawing) {
    const crop = { x: 0, y: 0, width, height: 1 };
    const layer = {
      ...track,
      appearance: { ...track.appearance, windowHeader: DEFAULT_WINDOW_HEADER },
      clips: [{ ...clip, framing: { crop, scale } }],
    };
    const edit = createSequenceProjection({ ...sequence, tracks: [layer] }, undefined, output);
    (await owner.draw(edit.frameAt(1), output, bindings, signal)).release();
    return assets.at(-1)!;
  }
  try {
    const cropped = await paint(0.5, 1);
    const smaller = await paint(0.5, 0.75);
    await paint(0.5, 0.75);
    expect(assets).toHaveLength(2);
    expect.soft(cropped).toMatchObject({ width: 960, height: 104 });
    expect.soft(smaller.height).toBe(78);
    expect(smaller.width).toBe(720);
    for (const preview of ['player', 'advisory'] as const) {
      const owner = createSequenceDrawing({ resources, preview });
      try {
        expect(await paint(0.5, 0.75, owner)).toEqual(smaller);
      } finally {
        owner.dispose();
      }
    }
    expect(assets).toHaveLength(4);
    for (const { width, height, svg } of assets) {
      const match = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg)!;
      expect.soft(width / Number(match[1])).toBeCloseTo(height / Number(match[2]), 6);
      expect(svg).toContain('width="28" height="28"');
    }
  } finally {
    close();
    effects.header.mockReset();
  }
});
