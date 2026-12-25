import { PreviewRenderResourceError } from './preview-render-resources';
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
          'setTransform',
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
  return { drawing, readAsset, events, bindings, releases, close, alpha, resources };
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
