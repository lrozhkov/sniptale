import { readFileSync } from 'node:fs';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import {
  validateAnimationTemplate,
  parseAnimationTemplateSource,
  resolveAnimationObjectRenderBounds,
} from '@sniptale/runtime-contracts/animation-template';
import { createLottieFrameRenderer } from './lottie';

type Player = {
  data: Record<string, unknown>;
  frame: number;
  assetResolver: (path: string) => Uint8Array | null;
  destroyed: boolean;
  setFrame: ReturnType<typeof vi.fn>;
  resize: ReturnType<typeof vi.fn>;
  setTransform: ReturnType<typeof vi.fn>;
  setViewport: ReturnType<typeof vi.fn>;
  emit(type: string): void;
};
const state = vi.hoisted(() => ({
  players: [] as Player[],
  pendingLoad: false,
  fontRegistration: vi.fn(async (_name: string, _bytes: Uint8Array) => true),
  constructed: null as (() => void) | null,
}));
vi.mock('@lottiefiles/dotlottie-web/dotlottie-player.wasm?url&inline', () => ({
  default: 'data:application/wasm;base64,AGFzbQEAAAA=',
}));
vi.mock('@lottiefiles/dotlottie-web', () => ({
  DotLottie: class {
    static setWasmUrl = vi.fn();
    static preload = vi.fn(async () => undefined);
    static registerFont = state.fontRegistration;
    readonly data: Record<string, unknown>;
    isLoaded: boolean;
    destroyed = false;
    frame = -1;
    private readonly listeners = new Map<string, Set<() => void>>();
    resize = vi.fn();
    setViewport = vi.fn(() => true);
    setTransform = vi.fn(() => true);
    setFrame = vi.fn((frame: number) => {
      this.frame = frame;
    });
    readonly assetResolver: (path: string) => Uint8Array | null;
    constructor(options: {
      data: Record<string, unknown>;
      assetResolver: (path: string) => Uint8Array | null;
    }) {
      this.assetResolver = options.assetResolver;
      this.data = structuredClone(options.data);
      this.isLoaded = !state.pendingLoad;
      state.players.push(this);
      state.constructed?.();
    }
    emit(type: string) {
      if (type === 'load') this.isLoaded = true;
      for (const listener of this.listeners.get(type) ?? []) listener();
    }
    addEventListener(type: string, listener: () => void) {
      const listeners = this.listeners.get(type) ?? new Set();
      listeners.add(listener);
      this.listeners.set(type, listeners);
    }
    removeEventListener(type: string, listener: () => void) {
      this.listeners.get(type)?.delete(listener);
    }
    destroy() {
      this.destroyed = true;
    }
  },
}));

const transfer = vi.fn();
const capture = vi.fn(async (canvas: { width: number; height: number }) => ({
  width: canvas.width,
  height: canvas.height,
  close: vi.fn(),
}));
beforeEach(() => {
  state.players = [];
  state.pendingLoad = false;
  state.constructed = null;
  state.fontRegistration.mockClear();
  transfer.mockClear();
  capture.mockClear();
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      constructor(
        public width: number,
        public height: number
      ) {}
      transferToImageBitmap = transfer;
    }
  );
  vi.stubGlobal('createImageBitmap', capture);
});
afterEach(() => vi.unstubAllGlobals());
const property = (k: unknown, sid?: string) => ({ a: 0, k, ...(sid ? { sid } : {}) });
function template() {
  const result = validateAnimationTemplate({
    format: 'sniptale-animation',
    version: 1,
    id: 'runtime-proof',
    label: { en: 'Runtime proof' },
    resources: [],
    controls: [
      { id: 'x', kind: 'number', defaultValue: 160, min: -1000, max: 1000 },
      { id: 'y', kind: 'number', defaultValue: 90, min: -1000, max: 1000 },
      { id: 'opacity', kind: 'number', defaultValue: 100, min: 0, max: 100 },
      { id: 'color', kind: 'color', defaultValue: '#ff6600' },
    ],
    bindings: [
      { kind: 'vector', slot: 'position', xControl: 'x', yControl: 'y' },
      { kind: 'scalar', slot: 'opacity', control: 'opacity' },
      { kind: 'color', slot: 'accent', control: 'color' },
    ],
    objectLayout: {
      handles: [{ id: 'tip', label: { en: 'Tip' }, xControl: 'x', yControl: 'y', padding: 16 }],
    },
    animation: {
      v: '5.12.2',
      fr: 30,
      ip: 30,
      op: 90,
      w: 320,
      h: 180,
      ddd: 0,
      assets: [],
      slots: {
        position: { p: property([160, 90]) },
        opacity: { p: property(100) },
        accent: { p: property([1, 0.4, 0, 1]) },
      },
      layers: [
        {
          ty: 4,
          ind: 1,
          ddd: 0,
          sr: 1,
          ip: 30,
          op: 90,
          st: 0,
          bm: 0,
          ao: 0,
          ks: {
            p: property([160, 90], 'position'),
            a: property([0, 0]),
            s: property([100, 100]),
            r: property(0),
            o: property(100, 'opacity'),
          },
          shapes: [
            { ty: 'rc', d: 1, p: property([0, 0]), s: property([100, 50]), r: property(0) },
            { ty: 'fl', c: property([1, 0.4, 0, 1], 'accent'), o: property(100), r: 1, bm: 0 },
          ],
        },
      ],
    },
  });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.template;
}
const values = { x: 160, y: 90, opacity: 100, color: '#ff6600' };
const request = (overrides = {}) => ({
  time: 0,
  width: 320,
  height: 180,
  values,
  signal: new AbortController().signal,
  ...overrides,
});

it('waits for the configured player without choosing a frame or capturing a bitmap', async () => {
  const renderer = await createLottieFrameRenderer(template());
  const constructed = Promise.withResolvers<void>();
  state.pendingLoad = true;
  state.constructed = constructed.resolve;
  let ready = false;
  const model = renderer.prepare(request()).then(() => {
    ready = true;
  });
  try {
    await constructed.promise;
    expect(ready).toBe(false);
    const player = state.players[0]!;
    expect(player.setFrame).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
    player.emit('load');
    await model;
    expect(player.setFrame).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
    const frame = await renderer.render(request({ time: 0.5, width: 160, height: 90 }));
    frame.close();
    expect(state.players).toEqual([player]);
    expect(player.setFrame).toHaveBeenCalledExactlyOnceWith(15);
    expect(frame).toMatchObject({ width: 160, height: 90 });
    expect(capture).toHaveBeenCalledOnce();
  } finally {
    renderer.dispose();
  }
});

it('materializes standard named layer slots once per parameter change without mutating accepted sources', async () => {
  const source = template(),
    before = JSON.stringify(source),
    renderer = await createLottieFrameRenderer(source);
  const first = await renderer.render(request({ values: { ...values, x: -50 } }));
  first.close();
  expect(state.players).toHaveLength(1);
  expect(state.players[0]!.data).toMatchObject({
    w: 422,
    h: 180,
    layers: [
      expect.objectContaining({ ks: expect.objectContaining({ p: { a: 0, k: [-50, 90] } }) }),
      expect.objectContaining({
        ty: 3,
        ks: expect.objectContaining({ p: { a: 0, k: [102, expect.closeTo(0, 9), 0] } }),
      }),
    ],
  });
  (await renderer.render(request({ time: 0.5, values: { ...values, x: -50 } }))).close();
  expect(state.players).toHaveLength(1);
  (await renderer.render(request())).close();
  expect(state.players).toHaveLength(2);
  expect(state.players[0]!.destroyed).toBe(true);
  expect(JSON.stringify(source)).toBe(before);
  renderer.dispose();
});

it('uses relative ip, clamps EOF, and retains held images across physical preview sizes', async () => {
  const renderer = await createLottieFrameRenderer(template());
  (await renderer.render(request())).close();
  expect(state.players[0]!.frame).toBe(0);
  (await renderer.render(request({ time: 999 }))).close();
  expect(state.players[0]!.frame).toBe(59);
  (await renderer.render(request({ width: 160, height: 90 }))).close();
  (await renderer.render(request())).close();
  expect(state.players).toHaveLength(1);
  expect(state.players[0]!.resize).toHaveBeenCalledTimes(2);
  expect(capture).toHaveBeenCalledTimes(4);
  expect(transfer).not.toHaveBeenCalled();
  renderer.dispose();
});

it('converts color alpha to paint opacity while retaining independent layer opacity', async () => {
  const renderer = await createLottieFrameRenderer(template());
  (
    await renderer.render(request({ values: { ...values, opacity: 50, color: '#ff660080' } }))
  ).close();
  expect(state.players[0]!.data).toMatchObject({
    layers: [
      expect.objectContaining({
        ks: expect.objectContaining({ o: { a: 0, k: 50 } }),
        shapes: [expect.anything(), expect.objectContaining({ o: { a: 0, k: (100 * 128) / 255 } })],
      }),
    ],
  });
  renderer.dispose();
});

it('closes a captured bitmap if its request becomes obsolete before publication', async () => {
  const renderer = await createLottieFrameRenderer(template());
  const controller = new AbortController();
  const close = vi.fn();
  capture.mockImplementationOnce(async (canvas) => {
    controller.abort();
    return { width: canvas.width, height: canvas.height, close };
  });
  await expect(renderer.render(request({ signal: controller.signal }))).rejects.toThrow();
  expect(close).toHaveBeenCalledOnce();
  renderer.dispose();
});

it('destroys an in-flight model on disposal and refuses its late completion', async () => {
  const renderer = await createLottieFrameRenderer(template());
  state.pendingLoad = true;
  const constructed = new Promise<void>((resolve) => {
    state.constructed = resolve;
  });
  const pending = renderer.render(request());
  await constructed;
  renderer.dispose();
  await expect(pending).rejects.toThrow('disposed');
  state.players[0]!.emit('load');
  expect(state.players[0]!.destroyed).toBe(true);
  expect(capture).not.toHaveBeenCalled();
});

it('does not retain a failed load and permits a fresh render attempt', async () => {
  const renderer = await createLottieFrameRenderer(template());
  state.pendingLoad = true;
  const constructed = new Promise<void>((resolve) => {
    state.constructed = resolve;
  });
  const pending = renderer.render(request());
  await constructed;
  state.players[0]!.emit('loadError');
  await expect(pending).rejects.toThrow('load failed');
  expect(state.players[0]!.destroyed).toBe(true);
  state.pendingLoad = false;
  (await renderer.render(request())).close();
  expect(state.players).toHaveLength(2);
  renderer.dispose();
});

it('cancels a pending load without waiting for its deadline or first frame', async () => {
  const renderer = await createLottieFrameRenderer(template());
  const controller = new AbortController();
  state.pendingLoad = true;
  const constructed = new Promise<void>((resolve) => {
    state.constructed = resolve;
  });
  const pending = renderer.render(request({ signal: controller.signal }));
  await constructed;
  controller.abort();
  await expect(pending).rejects.toThrow();
  expect(state.players[0]!.destroyed).toBe(true);
  expect(capture).not.toHaveBeenCalled();
  renderer.dispose();
});

it('registers local font bytes for each new core while retaining bounded browser font metrics', async () => {
  const fontAdds = vi.fn();
  vi.stubGlobal('self', { fonts: { add: fontAdds } });
  const fontLoads = vi.fn();
  vi.stubGlobal(
    'FontFace',
    class {
      load() {
        fontLoads();
        return Promise.resolve(this);
      }
    }
  );
  const source = template();
  const bytes = Uint8Array.of(0, 1, 0, 0, 1, 2, 3, 4);
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
  source.resources = [
    {
      path: 'fonts/test.ttf',
      fontFamily: 'Test',
      mimeType: 'font/ttf',
      byteLength: bytes.length,
      base64: 'AAEAAAECAwQ=',
      sha256: digest,
    },
  ];
  const renderer = await createLottieFrameRenderer(source);
  (await renderer.render(request())).close();
  (await renderer.render(request({ time: 0.5 }))).close();
  expect(state.fontRegistration).toHaveBeenCalledTimes(1);
  (await renderer.render(request({ values: { ...values, opacity: 50 } }))).close();
  expect(state.fontRegistration).toHaveBeenCalledTimes(2);
  renderer.dispose();
  const next = await createLottieFrameRenderer(source);
  (await next.render(request())).close();
  expect(state.fontRegistration).toHaveBeenCalledTimes(3);
  expect(state.fontRegistration).toHaveBeenLastCalledWith(`Sniptale_${digest}`, bytes);
  expect(fontLoads).toHaveBeenCalledOnce();
  expect(fontAdds).toHaveBeenCalledOnce();
  next.dispose();
});

it('resolves only declared image bytes for package and core-root paths', async () => {
  const source = template();
  const base64 =
    'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAO0lEQVR4AezXwQkAMAgDwOIS3a2Ddj0d' +
    'wacgF8g/3C9x/8vJxhmOAQQIECBAgAABAgQIECBAYL9Ad74LAAD//+4IQ00AAAAGSURBVAMAhCtFARpI' +
    'aNUAAAAASUVORK5CYII=';
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  source.resources = [
    {
      path: 'images/mark.png',
      mimeType: 'image/png',
      byteLength: bytes.length,
      base64,
      sha256: 'd5c4e9617e107979987133b9ec095a4c02b140f208d21069caae4d6a4da8a2b2',
    },
  ];
  const renderer = await createLottieFrameRenderer(source);
  (await renderer.render(request())).close();
  const resolver = state.players.at(-1)!.assetResolver;
  expect(resolver('images/mark.png')).toEqual(bytes);
  expect(resolver('/images/mark.png')).toEqual(bytes);
  for (const path of [
    'https://example.com/images/mark.png',
    '//images/mark.png',
    '/images/../images/mark.png',
    '/images/missing.png',
    '/images%2fmark.png',
  ])
    expect(resolver(path)).toBeNull();
  renderer.dispose();
  expect(resolver('/images/mark.png')).toBeNull();
});

it.each(['callout', 'arrow'])(
  'materializes the shipped %s geometry and local text font in the Worker',
  async (name) => {
    const accepted = parseAnimationTemplateSource(
      readFileSync(
        name === 'callout'
          ? 'apps/extension/src/features/video/project/effect-bundle/fixtures/retained/callout.sniptale-animation.json'
          : `apps/extension/public/video-effects/animations/${name}.sniptale-animation.json`,
        'utf8'
      )
    );
    if (!accepted.ok) throw new Error('Invalid shipped animation');
    const source = accepted.template;
    const measureText = vi.fn((text: string) => ({ width: Array.from(text).length * 8 }));
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        constructor(
          public width: number,
          public height: number
        ) {}
        getContext() {
          return { font: '', measureText };
        }
      }
    );
    const add = vi.fn();
    vi.stubGlobal('self', { fonts: { add } });
    vi.stubGlobal(
      'FontFace',
      class {
        async load() {
          return this;
        }
      }
    );
    const renderer = await createLottieFrameRenderer(source);
    const controls = Object.fromEntries(
      source.controls.map((control) => [control.id, control.defaultValue])
    );
    if (name === 'callout') controls['title'] = 'Local text';
    const bitmap = await renderer.render(request({ width: 640, height: 360, values: controls }));
    expect(bitmap).toMatchObject({ width: 640, height: 360 });
    const player = state.players.at(-1)!;
    expect(player.frame).toBe(0);
    if (name === 'callout') {
      expect(measureText).toHaveBeenCalled();
      expect(JSON.stringify(player.data)).toContain('Local text');
      expect(JSON.stringify(player.data)).toContain('Sniptale_');
      expect(state.fontRegistration).toHaveBeenCalled();
    } else {
      const before = state.players.length;
      controls['endX'] = 200;
      (await renderer.render(request({ values: controls }))).close();
      expect(state.players.length).toBe(before + 1);
      expect(player.destroyed).toBe(true);
    }
    bitmap.close();
    renderer.dispose();
    expect(state.players.at(-1)!.destroyed).toBe(true);
  }
);

it('does not redraw the previous frame by resetting an unchanged viewport transform', async () => {
  const renderer = await createLottieFrameRenderer(template());
  (await renderer.render(request())).close();
  const player = state.players.at(-1)!;
  (await renderer.render(request({ time: 0.5 }))).close();
  expect(player.setTransform).toHaveBeenCalledTimes(1);
  expect(player.setViewport).toHaveBeenCalledTimes(1);
  expect(player.setFrame).toHaveBeenCalledTimes(2);
  (await renderer.render(request({ time: 0.6, width: 640, height: 360 }))).close();
  expect(player.setTransform).toHaveBeenCalledTimes(2);
  expect(player.setViewport).toHaveBeenCalledTimes(2);
  (await renderer.render(request({ time: 0.7, values: { ...values, opacity: 50 } }))).close();
  const rebuilt = state.players.at(-1)!;
  expect(rebuilt).not.toBe(player);
  expect(rebuilt.setTransform).toHaveBeenCalledOnce();
  renderer.dispose();
});

it('materializes leader-labels connector sides, routes, bends, collapse, and invalid values', async () => {
  const accepted = parseAnimationTemplateSource(
    readFileSync(
      'apps/extension/public/video-effects/animations/leader-labels.sniptale-animation.json',
      'utf8'
    )
  );
  if (!accepted.ok) throw new Error(JSON.stringify(accepted.diagnostics));
  const source = accepted.template;
  vi.stubGlobal('self', { fonts: { add: vi.fn() } });
  vi.stubGlobal(
    'FontFace',
    class {
      async load() {
        return this;
      }
    }
  );
  const renderer = await createLottieFrameRenderer(source);
  const defaults = Object.fromEntries(
    source.controls.map((control) => [control.id, control.defaultValue])
  );
  const readLayer = (ind: number) =>
    (state.players.at(-1)!.data['layers'] as Array<Record<string, unknown>>).find(
      (layer) => layer['ind'] === ind
    )!;
  const readScaleProp = (ind: number) =>
    (readLayer(ind)['ks'] as Record<string, unknown>)['s'] as {
      a: number;
      k: [number, number] | Array<{ t: number; s: [number, number] }>;
    };
  const readScaleAt = (ind: number, frame: number): [number, number] => {
    const prop = readScaleProp(ind);
    if (prop.a === 0) return prop.k as [number, number];
    const frames = prop.k as Array<{ t: number; s: [number, number] }>;
    const match = frames.find((entry) => entry.t === frame);
    if (match) return match.s;
    let last = frames[0]!;
    for (const entry of frames) {
      if (entry.t <= frame) last = entry;
    }
    return last.s;
  };
  for (const side of ['left', 'right', 'top', 'bottom'] as const) {
    (
      await renderer.render(
        request({ width: 800, height: 320, values: { ...defaults, side, bend: 50 } })
      )
    ).close();
    expect(readLayer(2)['ks']).toBeDefined();
    expect(readLayer(12)['ks']).toBeDefined();
    expect(readLayer(15)['ks']).toBeDefined();
    expect(readLayer(18)['ks']).toBeDefined();
  }
  // Opposite-side defect in default 'draw' mode: single progression across all 4 segments + joins
  (
    await renderer.render(
      request({
        width: 800,
        height: 320,
        values: {
          ...defaults,
          labelX: 400,
          labelY: 160,
          side: 'left',
          tipX: 720,
          tipY: 168,
          bend: 50,
          motionStyle: 'draw',
        },
      })
    )
  ).close();
  for (const ind of [3, 10, 13, 16, 17, 19, 20]) {
    expect(readScaleProp(ind).a).toBe(1);
    expect(readScaleAt(ind, 0)).toEqual([0, 0]);
    expect(readScaleAt(ind, 150)).toEqual([0, 0]);
  }
  expect(readScaleAt(3, 60)[1]).toBeGreaterThanOrEqual(1200);
  expect(readScaleAt(13, 60)[1]).toBeGreaterThan(0);
  expect(readScaleAt(16, 60)[1]).toBeGreaterThan(0);
  expect(readScaleAt(19, 60)[1]).toBeGreaterThan(0);
  expect(readScaleAt(10, 60)).toEqual([200, 200]);
  expect(readScaleAt(17, 60)).toEqual([200, 200]);
  expect(readScaleAt(20, 60)).toEqual([200, 200]);
  // Fade mode materializes static full geometry
  (
    await renderer.render(
      request({
        width: 800,
        height: 320,
        values: {
          ...defaults,
          labelX: 400,
          labelY: 160,
          side: 'left',
          tipX: 720,
          tipY: 168,
          bend: 50,
          motionStyle: 'fade',
        },
      })
    )
  ).close();
  for (const ind of [3, 10, 13, 16, 17, 19, 20]) expect(readScaleProp(ind).a).toBe(0);
  expect(readScaleAt(3, 0)[1]).toBeGreaterThanOrEqual(1200);
  expect(readScaleAt(10, 0)).toEqual([200, 200]);
  // Ordinary front-side bend=0 keeps segment 1 and extra segments collapsed
  const beforeBend = state.players.length;
  (
    await renderer.render(
      request({ width: 800, height: 320, values: { ...defaults, side: 'left', bend: 0 } })
    )
  ).close();
  expect(state.players.length).toBe(beforeBend + 1);
  expect(readScaleAt(3, 60)).toEqual([0, 0]);
  expect(readScaleAt(16, 60)).toEqual([0, 0]);
  expect(readScaleAt(19, 60)).toEqual([0, 0]);
  // Inside-panel tip collapses all segments and joins
  (
    await renderer.render(
      request({
        width: 800,
        height: 320,
        values: { ...defaults, tipX: defaults['labelX'], tipY: defaults['labelY'] },
      })
    )
  ).close();
  for (const ind of [3, 10, 13, 16, 17, 19, 20]) expect(readScaleAt(ind, 60)).toEqual([0, 0]);
  await expect(
    renderer.render(request({ width: 800, height: 320, values: { ...defaults, side: 'diagonal' } }))
  ).rejects.toThrow();
  await expect(
    renderer.render(request({ width: 800, height: 320, values: { ...defaults, bend: 120 } }))
  ).rejects.toThrow();
  renderer.dispose();
});

it('renders full-alpha panel backing at true 100% opacity during hold across all five templates', async () => {
  vi.stubGlobal('self', { fonts: { add: vi.fn() } });
  vi.stubGlobal(
    'FontFace',
    class {
      async load() {
        return this;
      }
    }
  );
  const templates = [
    { name: 'arrow', panelInd: 6 },
    { name: 'chapters', panelInd: 6 },
    { name: 'leader-labels', panelInd: 5 },
    { name: 'lower-third', panelInd: 5 },
    { name: 'title', panelInd: 5 },
  ] as const;
  for (const { name, panelInd } of templates) {
    const accepted = parseAnimationTemplateSource(
      readFileSync(
        `apps/extension/public/video-effects/animations/${name}.sniptale-animation.json`,
        'utf8'
      )
    );
    if (!accepted.ok) throw new Error(`${name}: ${JSON.stringify(accepted.diagnostics)}`);
    const renderer = await createLottieFrameRenderer(accepted.template);
    const defaults = Object.fromEntries(
      accepted.template.controls.map((control) => [control.id, control.defaultValue])
    );
    (
      await renderer.render(
        request({
          width: accepted.template.animation.w,
          height: accepted.template.animation.h,
          values: { ...defaults, panel: '#10141bff', opacity: 100 },
        })
      )
    ).close();
    const layers = state.players.at(-1)!.data['layers'] as Array<Record<string, unknown>>;
    const panelLayer = layers.find((layer) => layer['ind'] === panelInd)!;
    const ksO = (panelLayer['ks'] as Record<string, unknown>)['o'] as {
      a: number;
      k: Array<{ t: number; s: [number]; e?: [number] }>;
    };
    const prevAt48 = [...ksO.k].reverse().find((entry) => entry.t <= 48);
    const nextAfter48 = ksO.k.find((entry) => entry.t > 48);
    expect(prevAt48).toBeDefined();
    expect(nextAfter48).toBeDefined();
    expect(prevAt48!.s[0]).toBe(100);
    if (prevAt48!.e) expect(prevAt48!.e[0]).toBe(100);
    expect(nextAfter48!.s[0]).toBe(100);
    expect(ksO.k[0]!.s[0]).toBe(0);
    expect(ksO.k.at(-1)!.s[0]).toBe(0);
    // Find fill paint opacity in panel layer and confirm it is 100 (unmultiplied)
    const fills: Array<Record<string, unknown>> = [];
    const stack: unknown[] = [panelLayer['shapes']];
    while (stack.length) {
      const node = stack.pop();
      if (Array.isArray(node)) stack.push(...node);
      else if (node && typeof node === 'object') {
        const rec = node as Record<string, unknown>;
        if (rec['ty'] === 'fl') fills.push(rec);
        stack.push(...Object.values(rec));
      }
    }
    expect(fills.length).toBeGreaterThan(0);
    for (const fill of fills) expect(fill['o']).toEqual({ a: 0, k: 100 });
    renderer.dispose();
  }
});

it('integrates lower-third vertical accent into rounded panel with matching panelRadius matte', async () => {
  const accepted = parseAnimationTemplateSource(
    readFileSync(
      'apps/extension/public/video-effects/animations/lower-third.sniptale-animation.json',
      'utf8'
    )
  );
  if (!accepted.ok) throw new Error(JSON.stringify(accepted.diagnostics));
  const source = accepted.template;
  vi.stubGlobal('self', { fonts: { add: vi.fn() } });
  vi.stubGlobal(
    'FontFace',
    class {
      async load() {
        return this;
      }
    }
  );
  const renderer = await createLottieFrameRenderer(source);
  const defaults = Object.fromEntries(
    source.controls.map((control) => [control.id, control.defaultValue])
  );
  (
    await renderer.render(
      request({ width: 1000, height: 250, values: { ...defaults, radius: 28 } })
    )
  ).close();
  const layers = state.players.at(-1)!.data['layers'] as Array<Record<string, unknown>>;
  const matteIndex = layers.findIndex((layer) => layer['ind'] === 6);
  const accentIndex = layers.findIndex((layer) => layer['ind'] === 4);
  const panel = layers.find((layer) => layer['ind'] === 5)!;
  const matte = layers[matteIndex]!;
  const accent = layers[accentIndex]!;
  expect(matteIndex).toBeGreaterThanOrEqual(0);
  expect(accentIndex).toBe(matteIndex + 1);
  expect(matte['td']).toBe(1);
  expect(accent['tt']).toBe(1);
  expect(accent['tp']).toBe(6);
  const readRect = (layer: Record<string, unknown>) =>
    (layer['shapes'] as Array<{ it: Array<Record<string, unknown>> }>)[0]!.it[0]!;
  expect(readRect(matte)['s']).toEqual({ a: 0, k: [932, 166] });
  expect(readRect(matte)['r']).toEqual({ a: 0, k: 28 });
  expect(readRect(panel)['s']).toEqual({ a: 0, k: [932, 166] });
  expect(readRect(panel)['r']).toEqual({ a: 0, k: 28 });
  renderer.dispose();
});

it('compensates leader-labels stroke and marker for 1x, 2x, and nonuniform sceneScale', async () => {
  const accepted = parseAnimationTemplateSource(
    readFileSync(
      'apps/extension/public/video-effects/animations/leader-labels.sniptale-animation.json',
      'utf8'
    )
  );
  if (!accepted.ok) throw new Error(JSON.stringify(accepted.diagnostics));
  const source = accepted.template;
  vi.stubGlobal('self', { fonts: { add: vi.fn() } });
  vi.stubGlobal(
    'FontFace',
    class {
      async load() {
        return this;
      }
    }
  );
  const renderer = await createLottieFrameRenderer(source);
  const defaults = Object.fromEntries(
    source.controls.map((control) => [control.id, control.defaultValue])
  );
  const readLayer = (ind: number) =>
    (state.players.at(-1)!.data['layers'] as Array<Record<string, unknown>>).find(
      (layer) => layer['ind'] === ind
    )!;
  const readStaticScale = (ind: number) =>
    ((readLayer(ind)['ks'] as Record<string, unknown>)['s'] as { a: number; k: [number, number] })
      .k;
  const readMarkerScale = () => {
    const layer9 = readLayer(9);
    const outerGroup = (layer9['shapes'] as Array<{ it: Array<Record<string, unknown>> }>)[0]!;
    const outerTr = outerGroup.it.find((item) => item['ty'] === 'tr')!;
    return (outerTr['s'] as { a: number; k: [number, number] }).k;
  };

  // 1x: opposite-side fade mode so scales are static
  const baseValues = {
    ...defaults,
    labelX: 400,
    labelY: 160,
    side: 'left',
    tipX: 720,
    tipY: 168,
    bend: 50,
    lineWidth: 2,
    markerSize: 10,
    motionStyle: 'fade',
  };
  (
    await renderer.render(
      request({ width: 800, height: 320, values: baseValues, sceneScale: { x: 1, y: 1 } })
    )
  ).close();
  expect(readStaticScale(3)[0]).toBeCloseTo(200, 9);
  expect(readStaticScale(13)[0]).toBeCloseTo(200, 9);
  expect(readStaticScale(10)).toEqual([200, 200]);
  expect(readMarkerScale()).toEqual([1000, 1000]);

  // Verify hollow accent ring on layer 9: no fills, accent stroke, inverted backplate matte (tt: 2)
  const layer9 = readLayer(9);
  expect(layer9['tt']).toBe(2);
  expect(layer9['tp']).toBe(30);
  const shapesJson = JSON.stringify(layer9['shapes']);
  expect(shapesJson).not.toContain('"ty":"fl"');
  expect(shapesJson).toContain('"ty":"st"');

  // Preview density change (different raster width/height) does NOT rebuild player or change compensated widths
  const playersAt1x = state.players.length;
  (
    await renderer.render(
      request({ width: 1600, height: 640, values: baseValues, sceneScale: { x: 1, y: 1 } })
    )
  ).close();
  expect(state.players.length).toBe(playersAt1x);

  // 2x uniform sceneScale rebuilds player and halves local stroke & marker scale for same logical size
  (
    await renderer.render(
      request({ width: 800, height: 320, values: baseValues, sceneScale: { x: 2, y: 2 } })
    )
  ).close();
  expect(state.players.length).toBe(playersAt1x + 1);
  expect(readStaticScale(3)[0]).toBeCloseTo(100, 9);
  expect(readStaticScale(13)[0]).toBeCloseTo(100, 9);
  expect(readStaticScale(10)).toEqual([100, 100]);
  expect(readMarkerScale()).toEqual([500, 500]);

  // Nonuniform { x: 2, y: 1 }: horiz seg1 stays 200, vert seg2 halves to 100, joins & marker split per-axis
  (
    await renderer.render(
      request({ width: 800, height: 320, values: baseValues, sceneScale: { x: 2, y: 1 } })
    )
  ).close();
  expect(readStaticScale(3)[0]).toBeCloseTo(200, 9);
  expect(readStaticScale(13)[0]).toBeCloseTo(100, 9);
  expect(readStaticScale(10)).toEqual([200, 100]);
  expect(readStaticScale(17)).toEqual([100, 200]);
  expect(readMarkerScale()).toEqual([500, 1000]);

  // markerSize is independent of lineWidth, trims final segment to leave hollow center open, and hides cleanly at 0
  (
    await renderer.render(
      request({
        width: 800,
        height: 320,
        values: { ...baseValues, lineWidth: 6, markerSize: 10 },
        sceneScale: { x: 1, y: 1 },
      })
    )
  ).close();
  expect(readMarkerScale()).toEqual([1000, 1000]);
  const seg4LenWithMarker = readStaticScale(19)[1];
  (
    await renderer.render(
      request({
        width: 800,
        height: 320,
        values: { ...baseValues, lineWidth: 6, markerSize: 0 },
        sceneScale: { x: 1, y: 1 },
      })
    )
  ).close();
  expect(readMarkerScale()).toEqual([0, 0]);
  const seg4LenWithoutMarker = readStaticScale(19)[1];
  expect(seg4LenWithoutMarker - seg4LenWithMarker).toBeCloseTo(400, 6);

  // Small gallery relative scale (0.0024) and exact transport bounds [1/8192, 8192] apply without clamping
  (
    await renderer.render(
      request({
        width: 800,
        height: 320,
        values: baseValues,
        sceneScale: { x: 0.0024, y: 0.0024 },
      })
    )
  ).close();
  expect(readStaticScale(3)).toEqual([0, 0]);
  expect(readMarkerScale()[0]).toBeCloseTo((10 / 0.0024) * 100, 6);
  expect(readMarkerScale()[1]).toBeCloseTo((10 / 0.0024) * 100, 6);
  (
    await renderer.render(
      request({
        width: 800,
        height: 320,
        values: { ...baseValues, markerSize: 0 },
        sceneScale: { x: 0.0024, y: 0.0024 },
      })
    )
  ).close();
  expect(readStaticScale(3)[0]).toBeCloseTo((2 / 0.0024) * 100, 6);
  expect(readMarkerScale()).toEqual([0, 0]);
  (
    await renderer.render(
      request({
        width: 800,
        height: 320,
        values: baseValues,
        sceneScale: { x: 1 / 8192, y: 8192 },
      })
    )
  ).close();
  expect(readStaticScale(3)[0]).toBeCloseTo((2 / 8192) * 100, 9);
  expect(readStaticScale(13)[0]).toBeCloseTo(2 * 8192 * 100, 3);

  // Invalid or out-of-range sceneScale is rejected
  for (const invalidScale of [
    { x: 0, y: 1 },
    { x: 1 / 16384, y: 1 },
    { x: 1, y: 16384 },
  ]) {
    await expect(
      renderer.render(
        request({ width: 800, height: 320, values: baseValues, sceneScale: invalidScale })
      )
    ).rejects.toThrow('scene scale');
  }
  renderer.dispose();

  // Stock arrow removes obsolete shaft mask, keeps inverted panel matte and attached head at frames 8 & 16
  const acceptedArrow = parseAnimationTemplateSource(
    readFileSync(
      'apps/extension/public/video-effects/animations/arrow.sniptale-animation.json',
      'utf8'
    )
  );
  if (!acceptedArrow.ok) throw new Error(JSON.stringify(acceptedArrow.diagnostics));
  const arrowRenderer = await createLottieFrameRenderer(acceptedArrow.template);
  const arrowDefaults = Object.fromEntries(
    acceptedArrow.template.controls.map((control) => [control.id, control.defaultValue])
  );
  (
    await arrowRenderer.render(
      request({ width: 800, height: 400, values: { ...arrowDefaults, motionStyle: 'draw' } })
    )
  ).close();
  const arrowLayers = state.players.at(-1)!.data['layers'] as Array<Record<string, unknown>>;
  const arrowShaft = arrowLayers.find((layer) => layer['ind'] === 3)!;
  const arrowHead = arrowLayers.find((layer) => layer['ind'] === 4)!;
  expect(arrowShaft['masksProperties']).toBeUndefined();
  expect(arrowShaft['tt']).toBe(2);
  expect(arrowShaft['tp']).toBe(23);
  const shaftKf = (
    (arrowShaft['ks'] as Record<string, unknown>)['s'] as {
      a: number;
      k: Array<{ t: number; s: [number, number] }>;
    }
  ).k;
  const headPosKf = (
    (arrowHead['ks'] as Record<string, unknown>)['p'] as {
      a: number;
      k: Array<{ t: number; s: [number, number] }>;
    }
  ).k;
  for (const frame of [8, 16, 22]) {
    const sAt = shaftKf.find((entry) => entry.t === frame)!.s;
    const pAt = headPosKf.find((entry) => entry.t === frame)!.s;
    expect(pAt[1]).toBeCloseTo(sAt[1] / 100, 6);
  }
  arrowRenderer.dispose();

  // Legacy template without widthSpace ignores sceneScale changes without rebuilding player
  const legacy = await createLottieFrameRenderer(template());
  (await legacy.render(request({ sceneScale: { x: 1, y: 1 } }))).close();
  const legacyCount = state.players.length;
  (await legacy.render(request({ sceneScale: { x: 2, y: 1 } }))).close();
  expect(state.players.length).toBe(legacyCount);
  legacy.dispose();

  // Runtime defense-in-depth rejects tampered motion exceeding frame budget
  const tampered = structuredClone(source);
  tampered.animation.op = 1000;
  tampered.objectLayout!.arrow!.motion = {
    styleControl: 'motionStyle',
    enterStart: 0,
    enterEnd: 200,
    exitStart: 300,
    exitEnd: 400,
  };
  const tamperedRenderer = await createLottieFrameRenderer(tampered);
  await expect(
    tamperedRenderer.render(
      request({ width: 800, height: 320, values: { ...defaults, motionStyle: 'draw' } })
    )
  ).rejects.toThrow('frame budget');
  tamperedRenderer.dispose();

  // Defense-in-depth rejects unsafe absolute frame clock and post-synthesis keyframe budget before cloning
  const unsafeClock = structuredClone(source);
  unsafeClock.animation.ip = 1e16;
  unsafeClock.animation.op = 1e16 + 60;
  unsafeClock.objectLayout!.arrow!.motion = {
    styleControl: 'motionStyle',
    enterStart: 1e16 + 6,
    enterEnd: 1e16 + 20,
    exitStart: 1e16 + 40,
    exitEnd: 1e16 + 55,
  };
  const unsafeClockRenderer = await createLottieFrameRenderer(unsafeClock);
  await expect(
    unsafeClockRenderer.render(
      request({ width: 800, height: 320, values: { ...defaults, motionStyle: 'draw' } })
    )
  ).rejects.toThrow('frame budget');
  unsafeClockRenderer.dispose();

  const keyframeAmp = structuredClone(source);
  keyframeAmp.animation.op = 600;
  keyframeAmp.objectLayout!.arrow!.motion = {
    styleControl: 'motionStyle',
    enterStart: 0,
    enterEnd: 120,
    exitStart: 300,
    exitEnd: 420,
  };
  keyframeAmp.animation.layers.push({
    ty: 4,
    ind: 99,
    ddd: 0,
    sr: 1,
    ip: 0,
    op: 600,
    st: 0,
    bm: 0,
    ao: 0,
    ks: {
      p: property([0, 0]),
      a: property([0, 0]),
      s: property([100, 100]),
      r: property(0),
      o: property(100),
    },
    shapes: Array.from({ length: 412 }, () => ({
      ty: 'rc',
      d: 1,
      p: property([0, 0], 'shaftScale'),
      s: property([10, 10]),
      r: property(0),
    })),
  });
  const playersBeforeAmp = state.players.length;
  const ampRenderer = await createLottieFrameRenderer(keyframeAmp);
  await expect(
    ampRenderer.render(
      request({ width: 800, height: 320, values: { ...defaults, motionStyle: 'draw' } })
    )
  ).rejects.toThrow('keyframe budget');
  expect(state.players.length).toBe(playersBeforeAmp);
  ampRenderer.dispose();
});

it('expands Lottie viewport and parent offset for scaled scene-px marker ink at small and unequal scales', async () => {
  const accepted = parseAnimationTemplateSource(
    readFileSync(
      'apps/extension/public/video-effects/animations/leader-labels.sniptale-animation.json',
      'utf8'
    )
  );
  if (!accepted.ok) throw new Error(JSON.stringify(accepted.diagnostics));
  const source = accepted.template;
  vi.stubGlobal('self', { fonts: { add: vi.fn() } });
  vi.stubGlobal(
    'FontFace',
    class {
      async load() {
        return this;
      }
    }
  );
  const renderer = await createLottieFrameRenderer(source);
  const defaults = Object.fromEntries(
    source.controls.map((control) => [control.id, control.defaultValue])
  );
  const values = {
    ...defaults,
    tipX: -100,
    tipY: 160,
    labelX: 400,
    labelY: 160,
    side: 'left',
    bend: 50,
    lineWidth: 2,
    markerSize: 24,
    motionStyle: 'fade',
  };
  for (const sceneScale of [
    { x: 0.25, y: 0.25 },
    { x: 0.15, y: 0.5 },
  ]) {
    const expected = resolveAnimationObjectRenderBounds(source, values, sceneScale);
    const rasterWidth = Math.max(1, Math.round(expected.width * sceneScale.x));
    const rasterHeight = Math.max(1, Math.round(expected.height * sceneScale.y));
    (
      await renderer.render(
        request({ width: rasterWidth, height: rasterHeight, values, sceneScale })
      )
    ).close();
    const player = state.players.at(-1)!;
    expect(player.data['w']).toBe(Math.ceil(expected.width));
    expect(player.data['h']).toBe(Math.ceil(expected.height));
    const layers = player.data['layers'] as Array<Record<string, unknown>>;
    const shiftParent = layers.at(-1)!;
    expect(shiftParent['ty']).toBe(3);
    expect((shiftParent['ks'] as Record<string, unknown>)['p']).toEqual({
      a: 0,
      k: [-expected.x, -expected.y, 0],
    });
    expect(player.setTransform).toHaveBeenLastCalledWith([
      rasterWidth / expected.width,
      0,
      0,
      0,
      rasterHeight / expected.height,
      0,
      0,
      0,
      1,
    ]);
  }
  renderer.dispose();
});
