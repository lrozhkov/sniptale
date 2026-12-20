import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { createSourceImageFilter } from '../../features/image-filters/contract';
import type { RenderResources } from '../../features/video/composition/canvas/render-resources';
import { DEFAULT_CAMERA_APPEARANCE } from '../../features/video/project/camera/appearance';
import { createGlTransitionSelection } from '../../features/video/project/transition/gl-catalog';
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { editSequence } from '../../features/video/review/montage/commands';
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

function setup() {
  const surfaces = new WeakMap<HTMLCanvasElement, string>();
  const events: { role: string; op: string; args: unknown[] }[] = [];
  const releases: ReturnType<typeof vi.fn>[] = [];
  function allocation() {
    const release = vi.fn();
    releases.push(release);
    return { release };
  }
  const resources: RenderResources = {
    bytes: allocation,
    canvas(role, dimensions) {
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
          'setTransform',
          'beginPath',
          'lineTo',
          'moveTo',
          'closePath',
        ].map((op) => [op, log(op)])
      );
      const context = {
        canvas,
        ...methods,
        globalAlpha: 1,
        globalCompositeOperation: 'source-over',
        fillStyle: '',
        fillRect(...args: number[]) {
          log('paint')(this.fillStyle, this.globalCompositeOperation, this.globalAlpha, ...args);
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
  return { drawing, readAsset, events, bindings, releases, close };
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

it('paints only the local background in a cleared window without decoding its video', async () => {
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
  (await drawing.draw(view.frameAt(2), size, bindings, signal)).release();
  const video = events.findIndex((event) => event.op === 'a1');
  const fill = events.findIndex((event) => event.op === 'paint' && event.args[0] === paint.color);
  expect(video).toBeGreaterThanOrEqual(0);
  expect(fill).toBeGreaterThan(video);
  expect(events[fill]?.args.slice(-4)).toEqual([0, 0, 160, 90]);
  expect(events.some((event) => event.op === 'translate' && event.args[0] === 160)).toBe(true);
  events.length = 0;
  const frame = await drawing.draw(view.frameAt(4), size, bindings, signal);
  expect(frame.source).toBe(bindings.get('a1')!.source);
  frame.release();
  close();
});

it('applies the local filter to B alone and leaves its background and A unfiltered', async () => {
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
  expect(events.find((e) => e.op === 'paint' && e.args[0] === paint.color)?.args.slice(-4)).toEqual(
    [0, 0, 160, 90]
  );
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

it.each([false, true])(
  'uses the moving appearance once for video-only dissolve=%s',
  async (video) => {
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
      expect(paints.map((p) => p.args[0])).toEqual(
        video ? [time < 4 ? paint.color : '#aa88aa'] : [paint.color, '#aa88aa']
      );
      expect(
        events.find((e) => e.op === 'paint' && e.args[1] === 'destination-in')!.args[2]
      ).toBeCloseTo(1 - frame.layers[0]!.join!.blend.incoming);
      events.length = 0;
    }
    close();
  }
);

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
  const edit = projection({
    ...track,
    appearance: {
      windowHeader: DEFAULT_WINDOW_HEADER,
      background: {
        enabled: true,
        type: 'image',
        assetId: 'fill',
        imageFit: 'cover',
        layout: paint.layout,
      },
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
