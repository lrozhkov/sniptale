import { expect, it, vi } from 'vitest';
import {
  parseAnimationTemplateJson,
  validateAnimationTemplate,
  isAnimationResourcePath,
  verifyAnimationResource,
  ANIMATION_TEMPLATE_LIMITS,
  listAnimationTemplateSlots,
} from './index.js';

function fixture() {
  return {
    format: 'sniptale-animation',
    version: 1,
    id: 'caption',
    label: { en: 'Caption', ru: 'Подпись' },
    controls: [{ id: 'title', kind: 'text', defaultValue: 'Текст', group: 'content' }],
    resources: [],
    bindings: [{ kind: 'text', slot: 'title', control: 'title' }],
    animation: {
      v: '5.12.2',
      fr: 30,
      ip: 0,
      op: 60,
      w: 320,
      h: 180,
      ddd: 0,
      assets: [],
      layers: [],
      slots: { title: { p: { a: 0, k: [{ t: 0, s: { t: 'Текст', f: 'Golos', s: 28 } }] } } },
    },
  };
}
it('admits an independent snapshot with a typed text slot and exact source frame interval', async () => {
  const input = fixture();
  const result = validateAnimationTemplate(input);
  expect(result.diagnostics).toEqual([]);
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.template).toEqual(input);
  expect(result.template.animation).not.toBe(input.animation);
  input.animation.op = 120;
  expect(result.template.animation['op']).toBe(60);
  expect((await parseAnimationTemplateJson(JSON.stringify(fixture()))).ok).toBe(true);
});
it('rejects incompatible metadata, slot types, duplicates, expressions and external resources', () => {
  const source = fixture();
  for (const value of [
    { ...source, version: 2 },
    { ...source, program: [] },
    { ...source, bindings: [{ kind: 'scalar', slot: 'title', control: 'title' }] },
    { ...source, bindings: [...source.bindings, ...source.bindings] },
    { ...source, animation: { ...source.animation, w: 0 } },
    { ...source, animation: { ...source.animation, fr: 0 } },
    { ...source, animation: { ...source.animation, ip: 60, op: 60 } },
    { ...source, animation: { ...source.animation, layers: [{ ty: 6 }] } },
    { ...source, animation: { ...source.animation, arbitrary: { a: 1, x: 'fetch()' } } },
    {
      ...source,
      animation: { ...source.animation, assets: [{ id: 'image', p: 'https://example.com/a.png' }] },
    },
    { ...source, animation: { ...source.animation, stateMachines: [] } },
    {
      ...source,
      animation: {
        ...source.animation,
        fonts: { list: [{ fPath: 'https://example.com/font.ttf' }] },
      },
    },
  ])
    expect(validateAnimationTemplate(value).ok, JSON.stringify(value)).toBe(false);
});
it('bounds trees before schema evaluation and never invokes accessor input', async () => {
  let invoked = false;
  const input = fixture();
  Object.defineProperty(input.animation, 'evil', {
    get() {
      invoked = true;
      throw new Error('accessor');
    },
    enumerable: true,
  });
  expect(validateAnimationTemplate(input).ok).toBe(false);
  expect(invoked).toBe(false);
  const cyclic: Record<string, unknown> = {};
  cyclic['self'] = cyclic;
  expect(validateAnimationTemplate(cyclic).ok).toBe(false);
  expect(
    validateAnimationTemplate({
      ...fixture(),
      animation: {
        ...fixture().animation,
        giant: 'a'.repeat(ANIMATION_TEMPLATE_LIMITS.stringCharacters + 1),
      },
    }).ok
  ).toBe(false);
  expect((await parseAnimationTemplateJson('{')).ok).toBe(false);
  expect(
    (await parseAnimationTemplateJson(' '.repeat(ANIMATION_TEMPLATE_LIMITS.jsonBytes + 1))).ok
  ).toBe(false);
});
it('requires canonical package paths and verifies decoded sizes, file signatures and digests', async () => {
  for (const path of [
    '../font.ttf',
    '/font.ttf',
    'a//b',
    'a/./b',
    'a\\b',
    'https://example.com',
    'a%2fb',
    'a?b',
  ])
    expect(isAnimationResourcePath(path)).toBe(false);
  expect(isAnimationResourcePath('fonts/Golos.ttf')).toBe(true);
  const bytes = Uint8Array.from([0, 1, 0, 0, 1, 2, 3, 4]);
  const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
  const resource = {
    path: 'fonts/Golos.ttf',
    mimeType: 'font/ttf' as const,
    byteLength: 8,
    sha256,
    base64: btoa(String.fromCharCode(...bytes)),
  };
  expect(await verifyAnimationResource(resource)).toBe(true);
  expect(await verifyAnimationResource({ ...resource, byteLength: 9 })).toBe(false);
  expect(await verifyAnimationResource({ ...resource, sha256: '0'.repeat(64) })).toBe(false);
  expect(await verifyAnimationResource({ ...resource, mimeType: 'image/png' })).toBe(false);
});

it('reflows Cyrillic, long words and padding while keeping source text and pointer controls intact', async () => {
  const { layoutAnimationText } = await import('./index.js');
  const input = {
    text: 'Длинная кириллическая подпись\nСверхдлинноесловобезпробелов',
    width: 240,
    fontSize: 32,
    minFontSize: 8,
    padding: 12,
    lineHeight: 1.2,
    maxLines: 4,
    measure: (text: string, size: number) => Array.from(text).length * size * 0.6,
  };
  const output = layoutAnimationText(input);
  expect(output.lines.length).toBeLessThanOrEqual(4);
  expect(output.fontSize).toBeLessThan(32);
  expect(output.height).toBe(output.lines.length * output.fontSize * 1.2 + 24);
  expect(output.lines.every((line) => input.measure(line, output.fontSize) <= 216)).toBe(true);
  expect(input.text).toContain('\nСверхдлинноесловобезпробелов');
  expect(() => layoutAnimationText({ ...input, width: 20 })).toThrow('Invalid');
  expect(() => layoutAnimationText({ ...input, width: 25, maxLines: 1 })).toThrow('minimum');
});

it('refuses unresolved sources and cyclic layer or precomposition references before runtime loading', () => {
  const base = fixture();
  for (const animation of [
    { ...base.animation, layers: [{ ty: 0, ind: 1, refId: 'missing' }] },
    { ...base.animation, layers: [{ ty: 2, ind: 1, refId: 'missing' }] },
    {
      ...base.animation,
      layers: [
        { ty: 3, ind: 1, parent: 2 },
        { ty: 3, ind: 2, parent: 1 },
      ],
    },
    {
      ...base.animation,
      layers: [
        { ty: 3, ind: 1 },
        { ty: 3, ind: 1 },
      ],
    },
    {
      ...base.animation,
      assets: [
        { id: 'a', layers: [{ ty: 0, ind: 1, refId: 'b' }] },
        { id: 'b', layers: [{ ty: 0, ind: 1, refId: 'a' }] },
      ],
    },
  ])
    expect(validateAnimationTemplate({ ...base, animation }).ok).toBe(false);
});

it(
  'uses the same authored plane for body placement, inverse pointer ' +
    'mapping and negative external raster bounds',
  async () => {
    const {
      resolveAnimationObjectRenderBounds,
      resolveAnimationObjectBitmapBounds,
      mapAnimationScenePoint,
      mapAnimationObjectPoint,
    } = await import('./index.js');
    const result = validateAnimationTemplate(fixture());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const template = {
      ...result.template,
      objectLayout: {
        handles: [{ id: 'tip', label: { en: 'Tip' }, xControl: 'x', yControl: 'y', padding: 16 }],
      },
    };
    expect(resolveAnimationObjectRenderBounds(template, { x: -50, y: 200 })).toEqual({
      x: -66,
      y: 0,
      width: 386,
      height: 216,
    });
    expect(
      resolveAnimationObjectBitmapBounds(
        template,
        resolveAnimationObjectRenderBounds(template, { x: -50, y: 200 })
      )
    ).toEqual({ x: -0.20625, y: 0, width: 1.20625, height: 1.2 });
    const placement = { x: 100, y: 80, width: 640, height: 360, rotation: 0.7 };
    const point = { x: -50, y: 200 };
    const scene = mapAnimationObjectPoint(template, placement, point);
    const local = mapAnimationScenePoint(template, placement, scene);
    expect(local.x).toBeCloseTo(point.x, 9);
    expect(local.y).toBeCloseTo(point.y, 9);
  }
);

it('keeps the pointer tip fixed as the box grows and hides an internal pointer', async () => {
  const { layoutAnimationPointer } = await import('./index.js');
  const tip = { x: 400, y: -50 };
  for (const box of [
    { width: 100, height: 60 },
    { width: 240, height: 120 },
  ]) {
    const result = layoutAnimationPointer(box, tip, 20);
    const angle = ((result.rotation + 90) * Math.PI) / 180;
    expect(result.position.x + (Math.cos(angle) * result.scale.y) / 100).toBeCloseTo(tip.x, 9);
    expect(result.position.y + (Math.sin(angle) * result.scale.y) / 100).toBeCloseTo(tip.y, 9);
    expect(result.position.x).toBeGreaterThanOrEqual(0);
    expect(result.position.x).toBeLessThanOrEqual(box.width);
    expect(result.position.y).toBeGreaterThanOrEqual(0);
    expect(result.position.y).toBeLessThanOrEqual(box.height);
  }
  expect(layoutAnimationPointer({ width: 100, height: 60 }, { x: 50, y: 30 }, 20).scale).toEqual({
    x: 0,
    y: 0,
  });
});

it('rejects unresolved or conflicting reflow outputs and requires a bounded pointer handle', () => {
  const base = fixture();
  const template = {
    ...base,
    controls: [
      ...base.controls,
      { id: 'fontSize', kind: 'number', defaultValue: 28, min: 8, max: 72 },
      { id: 'width', kind: 'number', defaultValue: 200, min: 40, max: 320 },
      { id: 'x', kind: 'number', defaultValue: 360, min: -1000, max: 1000 },
      { id: 'y', kind: 'number', defaultValue: 90, min: -1000, max: 1000 },
    ],
    resources: [
      {
        path: 'font.ttf',
        fontFamily: 'Golos',
        mimeType: 'font/ttf',
        byteLength: 8,
        base64: 'AAEAAAECAwQ=',
        sha256: '0'.repeat(64),
      },
    ],
    animation: {
      ...base.animation,
      slots: {
        ...base.animation.slots,
        size: { p: { a: 0, k: [100, 50] } },
        box: { p: { a: 0, k: [50, 25] } },
        text: { p: { a: 0, k: [12, 40] } },
        point: { p: { a: 0, k: [100, 50] } },
        scale: { p: { a: 0, k: [100, 100] } },
        rotation: { p: { a: 0, k: 0 } },
      },
    },
    objectLayout: {
      handles: [{ id: 'tip', label: { en: 'Tip' }, xControl: 'x', yControl: 'y', padding: 16 }],
      reflow: {
        kind: 'callout',
        textControl: 'title',
        fontResource: 'font.ttf',
        fontSizeControl: 'fontSize',
        widthControl: 'width',
        padding: 12,
        minFontSize: 8,
        lineHeight: 1.2,
        maxLines: 4,
        textSlot: 'title',
        boxSizeSlot: 'size',
        boxPositionSlot: 'box',
        textPositionSlot: 'text',
        tip: { xControl: 'x', yControl: 'y' },
        pointer: { positionSlot: 'point', scaleSlot: 'scale', rotationSlot: 'rotation', width: 16 },
      },
    },
  };
  expect(validateAnimationTemplate(template).ok).toBe(true);
  const reflow = template.objectLayout.reflow;
  for (const replacement of [
    { ...reflow, boxPositionSlot: 'missing' },
    { ...reflow, boxPositionSlot: 'size' },
    { ...reflow, tip: undefined },
    { ...reflow, pointer: { ...reflow.pointer, rotationSlot: 'point' } },
  ])
    expect(
      validateAnimationTemplate({
        ...template,
        objectLayout: { ...template.objectLayout, reflow: replacement },
      }).ok
    ).toBe(false);
  expect(
    validateAnimationTemplate({
      ...template,
      objectLayout: { ...template.objectLayout, handles: [] },
    }).ok
  ).toBe(false);
});

it('keeps arrow endpoints exact for horizontal, vertical, reversed and coincident handles', async () => {
  const { layoutAnimationArrow } = await import('./index.js');
  const start = { x: -50, y: 90 };
  for (const end of [{ x: 400, y: 90 }, { x: -50, y: -200 }, { x: -400, y: 200 }, start]) {
    const geometry = layoutAnimationArrow(start, end, 12);
    const distance = geometry.headPosition.y + geometry.headScale.y / 100;
    const angle = ((geometry.rotation + 90) * Math.PI) / 180;
    expect(geometry.position.x + Math.cos(angle) * distance).toBeCloseTo(end.x, 9);
    expect(geometry.position.y + Math.sin(angle) * distance).toBeCloseTo(end.y, 9);
    expect(geometry.shaftScale.y).toBeGreaterThanOrEqual(0);
  }
  expect(layoutAnimationArrow(start, start, 12).headScale).toEqual({ x: 0, y: 0 });
  expect(() => layoutAnimationArrow(start, { x: NaN, y: 0 }, 12)).toThrow('invalid');
});

it('admits only complete arrow slot ownership with bounded endpoints and enough head padding', () => {
  const base = fixture();
  const input = {
    ...base,
    controls: [
      ...base.controls,
      ...['sx', 'sy', 'ex', 'ey'].map((id) => ({
        id,
        kind: 'number',
        defaultValue: 0,
        min: -1000,
        max: 1000,
      })),
      { id: 'width', kind: 'number', defaultValue: 10, min: 1, max: 64 },
    ],
    animation: {
      ...base.animation,
      slots: {
        ...base.animation.slots,
        position: { p: { a: 0, k: [0, 0] } },
        rotation: { p: { a: 0, k: 0 } },
        shaft: { p: { a: 0, k: [1000, 10000] } },
        headPosition: { p: { a: 0, k: [0, 100] } },
        headScale: { p: { a: 0, k: [3000, 4000] } },
      },
    },
    objectLayout: {
      handles: [
        { id: 'start', label: { en: 'Start' }, xControl: 'sx', yControl: 'sy', padding: 96 },
        { id: 'end', label: { en: 'End' }, xControl: 'ex', yControl: 'ey', padding: 96 },
      ],
      arrow: {
        start: { xControl: 'sx', yControl: 'sy' },
        end: { xControl: 'ex', yControl: 'ey' },
        widthControl: 'width',
        positionSlot: 'position',
        rotationSlot: 'rotation',
        shaftScaleSlot: 'shaft',
        headPositionSlot: 'headPosition',
        headScaleSlot: 'headScale',
      },
    },
  };
  const admitted = validateAnimationTemplate(input);
  expect(admitted.ok).toBe(true);
  if (!admitted.ok) throw new Error('Arrow fixture refused');
  expect(
    listAnimationTemplateSlots(admitted.template).map((slot) => [slot.id, slot.unavailable])
  ).toEqual([
    ['title', 'bound'],
    ['position', 'layout'],
    ['rotation', 'layout'],
    ['shaft', 'layout'],
    ['headPosition', 'layout'],
    ['headScale', 'layout'],
  ]);
  expect(
    validateAnimationTemplate({
      ...input,
      objectLayout: { ...input.objectLayout, handles: input.objectLayout.handles.slice(0, 1) },
    }).ok
  ).toBe(false);
  expect(
    validateAnimationTemplate({
      ...input,
      objectLayout: {
        ...input.objectLayout,
        handles: input.objectLayout.handles.map((handle) => ({ ...handle, padding: 16 })),
      },
    }).ok
  ).toBe(false);
  expect(
    validateAnimationTemplate({
      ...input,
      objectLayout: {
        ...input.objectLayout,
        arrow: { ...input.objectLayout.arrow, rotationSlot: 'position' },
      },
    }).ok
  ).toBe(false);
  expect(
    validateAnimationTemplate({
      ...input,
      objectLayout: {
        ...input.objectLayout,
        arrow: { ...input.objectLayout.arrow, headScaleSlot: 'headPosition' },
      },
    }).ok
  ).toBe(false);
  expect(
    validateAnimationTemplate({
      ...input,
      bindings: [
        ...input.bindings,
        { kind: 'vector', slot: 'position', xControl: 'sx', yControl: 'sy' },
      ],
    }).ok
  ).toBe(false);
});

it('verifies package resource digests when WebCrypto is unavailable in an opaque-origin Worker', async () => {
  const bytes = Uint8Array.from([0, 1, 0, 0, 1, 2, 3, 4]);
  const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
  const resource = {
    path: 'fonts/proof.ttf',
    mimeType: 'font/ttf' as const,
    byteLength: 8,
    sha256,
    base64: 'AAEAAAECAwQ=',
  };
  vi.stubGlobal('crypto', {});
  try {
    expect(await verifyAnimationResource(resource)).toBe(true);
    expect(await verifyAnimationResource({ ...resource, sha256: '0'.repeat(64) })).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('describes only checked static slots as editable and leaves animated or unsupported values explicit', () => {
  const input = fixture();
  const result = validateAnimationTemplate({
    ...input,
    animation: {
      ...input.animation,
      slots: {
        ...input.animation.slots,
        scalar: { p: { a: 0, k: 0.5 } },
        color: { p: { a: 0, k: [1, 0, 0] } },
        vector: { p: { a: 0, k: [20, 30] } },
        animated: { p: { a: 1, k: [{ t: 0, s: [0] }] } },
        unsupported: { p: { a: 0, k: 'arbitrary' } },
      },
    },
  });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  const before = structuredClone(result.template);
  expect(listAnimationTemplateSlots(result.template)).toEqual([
    { id: 'title', kind: 'text', value: 'Текст', unavailable: 'bound' },
    { id: 'scalar', kind: 'scalar', value: 0.5, unavailable: null },
    { id: 'color', kind: 'color', value: [1, 0, 0], unavailable: null },
    { id: 'vector', kind: 'vector', value: [20, 30], unavailable: null },
    { id: 'animated', kind: null, value: null, unavailable: 'animated' },
    { id: 'unsupported', kind: null, value: null, unavailable: 'unsupported' },
  ]);
  expect(result.template).toEqual(before);
  expect(
    listAnimationTemplateSlots({
      ...result.template,
      animation: { ...result.template.animation, slots: undefined },
    })
  ).toEqual([]);
});

it('computes continuous exterior connector geometry for front, adjacent, opposite and inside-panel tips', async () => {
  const { layoutAnimationConnector } = await import('./index.js');
  const boxCenter = { x: 400, y: 160 };
  const box = { width: 272, height: 72 };
  const hw = box.width / 2;
  const hh = box.height / 2;
  const sides = ['left', 'right', 'top', 'bottom'] as const;
  const outwardNormal = {
    left: { x: -1, y: 0 },
    right: { x: 1, y: 0 },
    top: { x: 0, y: -1 },
    bottom: { x: 0, y: 1 },
  } as const;
  const segmentEntersPlateInterior = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    const left = boxCenter.x - hw + 1e-6;
    const right = boxCenter.x + hw - 1e-6;
    const top = boxCenter.y - hh + 1e-6;
    const bottom = boxCenter.y + hh - 1e-6;
    let t0 = 0;
    let t1 = 1;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    for (const [p, q] of [
      [-dx, a.x - left],
      [dx, right - a.x],
      [-dy, a.y - top],
      [dy, bottom - a.y],
    ] as const) {
      if (Math.abs(p) < 1e-12) {
        if (q < 0) return false;
      } else {
        const t = q / p;
        if (p < 0) t0 = Math.max(t0, t);
        else t1 = Math.min(t1, t);
      }
    }
    return t0 < t1;
  };
  const tips = [
    { x: 160, y: 240 },
    { x: 720, y: 168 },
    { x: 720, y: 160 },
    { x: 540, y: 160 },
    { x: 400, y: 210 },
    { x: 400, y: 310 },
    { x: 400, y: 40 },
    { x: 120, y: 160 },
  ];
  for (const side of sides) {
    const n = outwardNormal[side];
    for (const tip of tips) {
      for (const bend of [0, 50, 100]) {
        const g = layoutAnimationConnector({ tip, boxCenter, box, width: 2, side, bend });
        const segs = [
          { pos: g.position, rot: g.rotation, scale: g.shaftScale },
          { pos: g.segment2Position, rot: g.segment2Rotation, scale: g.segment2Scale },
          ...g.extraSegments.map((s) => ({ pos: s.position, rot: s.rotation, scale: s.scale })),
        ].filter((s) => s.scale.y > 0);
        expect(segs.length).toBeGreaterThanOrEqual(1);
        expect(segs.length).toBeLessThanOrEqual(4);
        let prevEnd = g.position;
        for (const seg of segs) {
          expect(seg.pos.x).toBeCloseTo(prevEnd.x, 9);
          expect(seg.pos.y).toBeCloseTo(prevEnd.y, 9);
          const rad = ((seg.rot + 90) * Math.PI) / 180;
          const len = seg.scale.y / 100;
          const nextEnd = {
            x: seg.pos.x + Math.cos(rad) * len,
            y: seg.pos.y + Math.sin(rad) * len,
          };
          expect(segmentEntersPlateInterior(seg.pos, nextEnd)).toBe(false);
          prevEnd = nextEnd;
        }
        expect(prevEnd.x).toBeCloseTo(tip.x, 9);
        expect(prevEnd.y).toBeCloseTo(tip.y, 9);
        if (g.shaftScale.y > 0) {
          const rad1 = ((g.rotation + 90) * Math.PI) / 180;
          expect(Math.cos(rad1) * n.x + Math.sin(rad1) * n.y).toBeCloseTo(1, 9);
        }
      }
    }
  }
  // Exact defect scenario: opposite-side tip routes strictly outward and around nearer corner at all bends
  const defect0 = layoutAnimationConnector({
    tip: { x: 720, y: 168 },
    boxCenter,
    box,
    width: 2,
    side: 'left',
    bend: 0,
  });
  const defect50 = layoutAnimationConnector({
    tip: { x: 720, y: 168 },
    boxCenter,
    box,
    width: 2,
    side: 'left',
    bend: 50,
  });
  const defect100 = layoutAnimationConnector({
    tip: { x: 720, y: 168 },
    boxCenter,
    box,
    width: 2,
    side: 'left',
    bend: 100,
  });
  expect(defect0.shaftScale.y / 100).toBeGreaterThanOrEqual(12);
  expect(defect50.shaftScale.y).toBeGreaterThan(defect0.shaftScale.y);
  expect(defect100.shaftScale.y).toBeGreaterThan(defect50.shaftScale.y);
  expect(defect50.headScale).toEqual({ x: 200, y: 200 });
  expect(defect50.extraSegments[0]!.scale.y).toBeGreaterThan(0);
  expect(defect50.extraSegments[0]!.joinScale).toEqual({ x: 200, y: 200 });
  expect(defect50.extraSegments[1]!.scale.y).toBeGreaterThan(0);
  expect(defect50.extraSegments[1]!.joinScale).toEqual({ x: 200, y: 200 });
  // Ordinary front-side bend=0 preserves single straight segment
  const front0 = layoutAnimationConnector({
    tip: { x: 160, y: 240 },
    boxCenter,
    box,
    width: 2,
    side: 'left',
    bend: 0,
  });
  expect(front0.shaftScale).toEqual({ x: 0, y: 0 });
  expect(front0.extraSegments.every((s) => s.scale.y === 0)).toBe(true);
  // Inside-panel tip collapses completely
  const inside = layoutAnimationConnector({
    tip: { x: 400, y: 160 },
    boxCenter,
    box,
    width: 2,
    side: 'left',
    bend: 50,
  });
  expect(inside.shaftScale).toEqual({ x: 0, y: 0 });
  expect(inside.segment2Scale).toEqual({ x: 0, y: 0 });
  expect(inside.headScale).toEqual({ x: 0, y: 0 });
  expect(inside.extraSegments.every((s) => s.scale.y === 0 && s.joinScale.y === 0)).toBe(true);
  expect(() =>
    layoutAnimationConnector({
      tip: { x: 60, y: 220 },
      boxCenter,
      box,
      width: 2,
      side: 'left',
      bend: 105,
    })
  ).toThrow('invalid');
  expect(() =>
    layoutAnimationConnector({
      tip: { x: NaN, y: 0 },
      boxCenter,
      box,
      width: 2,
      side: 'left',
      bend: 50,
    })
  ).toThrow('invalid');
});

it('validates arrow.connector slots, extraSegments, side/bend, and render bounds', async () => {
  const { resolveAnimationObjectRenderBounds } = await import('./index.js');
  const base = fixture();
  const input = {
    ...base,
    controls: [
      ...base.controls,
      ...['sx', 'sy', 'ex', 'ey'].map((id) => ({
        id,
        kind: 'number',
        defaultValue: 0,
        min: -1000,
        max: 1000,
      })),
      { id: 'width', kind: 'number', defaultValue: 2, min: 1, max: 8 },
      {
        id: 'side',
        kind: 'text',
        defaultValue: 'left',
        options: [
          { value: 'left', label: { en: 'Left' } },
          { value: 'right', label: { en: 'Right' } },
          { value: 'top', label: { en: 'Top' } },
          { value: 'bottom', label: { en: 'Bottom' } },
        ],
      },
      { id: 'bend', kind: 'number', defaultValue: 50, min: 0, max: 100 },
    ],
    animation: {
      ...base.animation,
      slots: {
        ...base.animation.slots,
        position: { p: { a: 0, k: [0, 0] } },
        rotation: { p: { a: 0, k: 0 } },
        shaft: { p: { a: 0, k: [200, 1000] } },
        headPosition: { p: { a: 0, k: [0, 10] } },
        headScale: { p: { a: 0, k: [200, 200] } },
        segment2Position: { p: { a: 0, k: [10, 0] } },
        segment2Rotation: { p: { a: 0, k: 0 } },
        segment2Scale: { p: { a: 0, k: [200, 1000] } },
        segment3Position: { p: { a: 0, k: [10, 0] } },
        segment3Rotation: { p: { a: 0, k: 0 } },
        segment3Scale: { p: { a: 0, k: [0, 0] } },
        segment3JoinPosition: { p: { a: 0, k: [10, 0] } },
        segment3JoinScale: { p: { a: 0, k: [0, 0] } },
        segment4Position: { p: { a: 0, k: [10, 0] } },
        segment4Rotation: { p: { a: 0, k: 0 } },
        segment4Scale: { p: { a: 0, k: [0, 0] } },
        segment4JoinPosition: { p: { a: 0, k: [10, 0] } },
        segment4JoinScale: { p: { a: 0, k: [0, 0] } },
      },
    },
    objectLayout: {
      handles: [
        { id: 'start', label: { en: 'Start' }, xControl: 'sx', yControl: 'sy', padding: 16 },
        { id: 'end', label: { en: 'End' }, xControl: 'ex', yControl: 'ey', padding: 144 },
      ],
      arrow: {
        start: { xControl: 'sx', yControl: 'sy' },
        end: { xControl: 'ex', yControl: 'ey' },
        widthControl: 'width',
        positionSlot: 'position',
        rotationSlot: 'rotation',
        shaftScaleSlot: 'shaft',
        headPositionSlot: 'headPosition',
        headScaleSlot: 'headScale',
        connector: {
          sideControl: 'side',
          bendControl: 'bend',
          boxWidth: 272,
          boxHeight: 72,
          segment2PositionSlot: 'segment2Position',
          segment2RotationSlot: 'segment2Rotation',
          segment2ScaleSlot: 'segment2Scale',
        },
      },
    },
  };
  // Requires two complete extraSegments entries (absent or single extra is refused)
  expect(validateAnimationTemplate(input).ok).toBe(false);
  const seg3 = {
    positionSlot: 'segment3Position',
    rotationSlot: 'segment3Rotation',
    scaleSlot: 'segment3Scale',
    joinPositionSlot: 'segment3JoinPosition',
    joinScaleSlot: 'segment3JoinScale',
  };
  const seg4 = {
    positionSlot: 'segment4Position',
    rotationSlot: 'segment4Rotation',
    scaleSlot: 'segment4Scale',
    joinPositionSlot: 'segment4JoinPosition',
    joinScaleSlot: 'segment4JoinScale',
  };
  const withExtra = {
    ...input,
    objectLayout: {
      ...input.objectLayout,
      arrow: {
        ...input.objectLayout.arrow,
        connector: { ...input.objectLayout.arrow.connector, extraSegments: [seg3, seg4] },
      },
    },
  };
  const admittedExtra = validateAnimationTemplate(withExtra);
  expect(admittedExtra.ok).toBe(true);
  if (!admittedExtra.ok) throw new Error(JSON.stringify(admittedExtra.diagnostics));
  expect(
    listAnimationTemplateSlots(admittedExtra.template).filter(
      (slot) => slot.unavailable === 'layout'
    )
  ).toHaveLength(18);
  const bounds = resolveAnimationObjectRenderBounds(admittedExtra.template, {
    sx: 720,
    sy: 168,
    ex: 100,
    ey: 40,
    width: 2,
    side: 'left',
    bend: 100,
  });
  expect(Object.values(bounds).every(Number.isFinite)).toBe(true);
  expect(bounds.x).toBeLessThanOrEqual(100 - 136 - 48);
  // Refusals: 1 extra, 3 extras (must be exactly two), missing joins, duplicate slot, bend > 100, invalid side option
  const seg5 = {
    positionSlot: 'segment5Position',
    rotationSlot: 'segment5Rotation',
    scaleSlot: 'segment5Scale',
    joinPositionSlot: 'segment5JoinPosition',
    joinScaleSlot: 'segment5JoinScale',
  };
  expect(
    validateAnimationTemplate({
      ...withExtra,
      animation: {
        ...withExtra.animation,
        slots: {
          ...withExtra.animation.slots,
          segment5Position: { p: { a: 0, k: [10, 0] } },
          segment5Rotation: { p: { a: 0, k: 0 } },
          segment5Scale: { p: { a: 0, k: [0, 0] } },
          segment5JoinPosition: { p: { a: 0, k: [10, 0] } },
          segment5JoinScale: { p: { a: 0, k: [0, 0] } },
        },
      },
      objectLayout: {
        ...withExtra.objectLayout,
        arrow: {
          ...withExtra.objectLayout.arrow,
          connector: {
            ...withExtra.objectLayout.arrow.connector,
            extraSegments: [seg3, seg4, seg5],
          },
        },
      },
    }).ok
  ).toBe(false);
  for (const extraSegments of [
    [seg3],
    [{ ...seg3, positionSlot: 'position' }, seg4],
    [
      {
        positionSlot: 'segment3Position',
        rotationSlot: 'segment3Rotation',
        scaleSlot: 'segment3Scale',
        joinPositionSlot: 'segment3JoinPosition',
      },
      seg4,
    ],
    [
      {
        positionSlot: 'segment3Position',
        rotationSlot: 'segment3Rotation',
        scaleSlot: 'segment3Scale',
      },
      seg4,
    ],
  ])
    expect(
      validateAnimationTemplate({
        ...withExtra,
        objectLayout: {
          ...withExtra.objectLayout,
          arrow: {
            ...withExtra.objectLayout.arrow,
            connector: { ...withExtra.objectLayout.arrow.connector, extraSegments },
          },
        },
      }).ok
    ).toBe(false);
  expect(
    validateAnimationTemplate({
      ...withExtra,
      objectLayout: {
        ...withExtra.objectLayout,
        arrow: {
          ...withExtra.objectLayout.arrow,
          connector: {
            ...withExtra.objectLayout.arrow.connector,
            segment2PositionSlot: 'position',
          },
        },
      },
    }).ok
  ).toBe(false);
  expect(
    validateAnimationTemplate({
      ...withExtra,
      controls: withExtra.controls.map((control) =>
        control.id === 'bend' ? { ...control, max: 120 } : control
      ),
    }).ok
  ).toBe(false);
  expect(
    validateAnimationTemplate({
      ...withExtra,
      controls: withExtra.controls.map((control) =>
        control.id === 'side'
          ? { ...control, options: [{ value: 'diagonal', label: { en: 'Diagonal' } }] }
          : control
      ),
    }).ok
  ).toBe(false);
});

it('coordinates connector drawing across nonzero segments and validates arrow.motion', async () => {
  const { resolveAnimationPathProgress, resolveAnimationConnectorProgress } =
    await import('./index.js');
  const timing = { enterStart: 6, enterEnd: 22, exitStart: 130, exitEnd: 142 };
  expect(resolveAnimationPathProgress(0, timing)).toBe(0);
  expect(resolveAnimationPathProgress(6, timing)).toBe(0);
  expect(resolveAnimationPathProgress(22, timing)).toBe(1);
  expect(resolveAnimationPathProgress(75, timing)).toBe(1);
  expect(resolveAnimationPathProgress(130, timing)).toBe(1);
  expect(resolveAnimationPathProgress(142, timing)).toBe(0);
  expect(resolveAnimationPathProgress(150, timing)).toBe(0);
  let prev = 0;
  for (let frame = 7; frame <= 22; frame++) {
    const cur = resolveAnimationPathProgress(frame, timing);
    expect(cur).toBeGreaterThan(prev);
    prev = cur;
  }
  for (let frame = 131; frame <= 142; frame++) {
    const cur = resolveAnimationPathProgress(frame, timing);
    expect(cur).toBeLessThan(prev);
    prev = cur;
  }
  // 4-segment opposite-side progression: arc-length proportional intervals, continuous monotonic traversal
  const fourSeg = resolveAnimationConnectorProgress([40, 100, 200, 60]);
  expect(fourSeg.totalLength).toBe(400);
  expect(fourSeg.segments).toEqual([
    { active: true, start: 0, end: 0.1 },
    { active: true, start: 0.1, end: 0.35 },
    { active: true, start: 0.35, end: 0.85 },
    { active: true, start: 0.85, end: 1 },
  ]);
  expect(fourSeg.sample(0)).toEqual({ segments: [0, 0, 0, 0], joins: [false, false, false] });
  expect(fourSeg.sample(0.05)).toEqual({ segments: [0.5, 0, 0, 0], joins: [false, false, false] });
  expect(fourSeg.sample(0.1)).toEqual({ segments: [1, 0, 0, 0], joins: [true, false, false] });
  expect(fourSeg.sample(0.35)).toEqual({ segments: [1, 1, 0, 0], joins: [true, true, false] });
  expect(fourSeg.sample(0.85)).toEqual({ segments: [1, 1, 1, 0], joins: [true, true, true] });
  expect(fourSeg.sample(1)).toEqual({ segments: [1, 1, 1, 1], joins: [true, true, true] });
  // 1-segment straight route (seg 1 collapsed, seg 2 active)
  const straight = resolveAnimationConnectorProgress([0, 180, 0, 0]);
  expect(straight.sample(0.5)).toEqual({ segments: [0, 0.5, 0, 0], joins: [false, false, false] });
  // Validate arrow.motion acceptance and refusals
  const base = fixture();
  const arrowWithMotion = {
    ...base,
    controls: [
      ...base.controls,
      ...['sx', 'sy', 'ex', 'ey'].map((id) => ({
        id,
        kind: 'number',
        defaultValue: 0,
        min: -1000,
        max: 1000,
      })),
      { id: 'width', kind: 'number', defaultValue: 6, min: 1, max: 64 },
      {
        id: 'motionStyle',
        kind: 'text',
        defaultValue: 'draw',
        options: [
          { value: 'draw', label: { en: 'Draw' } },
          { value: 'fade', label: { en: 'Fade' } },
        ],
      },
    ],
    animation: {
      ...base.animation,
      slots: {
        ...base.animation.slots,
        position: { p: { a: 0, k: [0, 0] } },
        rotation: { p: { a: 0, k: 0 } },
        shaft: { p: { a: 0, k: [600, 10000] } },
        headPosition: { p: { a: 0, k: [0, 100] } },
        headScale: { p: { a: 0, k: [1800, 2400] } },
      },
    },
    objectLayout: {
      handles: [
        { id: 'start', label: { en: 'Start' }, xControl: 'sx', yControl: 'sy', padding: 96 },
        { id: 'end', label: { en: 'End' }, xControl: 'ex', yControl: 'ey', padding: 96 },
      ],
      arrow: {
        start: { xControl: 'sx', yControl: 'sy' },
        end: { xControl: 'ex', yControl: 'ey' },
        widthControl: 'width',
        positionSlot: 'position',
        rotationSlot: 'rotation',
        shaftScaleSlot: 'shaft',
        headPositionSlot: 'headPosition',
        headScaleSlot: 'headScale',
        motion: {
          styleControl: 'motionStyle',
          enterStart: 6,
          enterEnd: 20,
          exitStart: 40,
          exitEnd: 55,
        },
      },
    },
  };
  expect(validateAnimationTemplate(arrowWithMotion).ok).toBe(true);
  expect(
    validateAnimationTemplate({
      ...arrowWithMotion,
      objectLayout: {
        ...arrowWithMotion.objectLayout,
        arrow: {
          ...arrowWithMotion.objectLayout.arrow,
          motion: { enterStart: 6, enterEnd: 20, exitStart: 40, exitEnd: 55 },
        },
      },
    }).ok
  ).toBe(true);
  // Invalid frame ordering, out-of-range exitEnd, invalid styleControl option
  for (const invalidMotion of [
    { styleControl: 'motionStyle', enterStart: 20, enterEnd: 20, exitStart: 40, exitEnd: 55 },
    { styleControl: 'motionStyle', enterStart: 6, enterEnd: 20, exitStart: 15, exitEnd: 55 },
    { styleControl: 'motionStyle', enterStart: 6, enterEnd: 20, exitStart: 40, exitEnd: 65 },
  ]) {
    expect(
      validateAnimationTemplate({
        ...arrowWithMotion,
        objectLayout: {
          ...arrowWithMotion.objectLayout,
          arrow: { ...arrowWithMotion.objectLayout.arrow, motion: invalidMotion },
        },
      }).ok
    ).toBe(false);
  }
  expect(
    validateAnimationTemplate({
      ...arrowWithMotion,
      controls: arrowWithMotion.controls.map((control) =>
        control.id === 'motionStyle'
          ? { ...control, options: [{ value: 'bounce', label: { en: 'Bounce' } }] }
          : control
      ),
    }).ok
  ).toBe(false);
  // Bounded motion phase synthesis cap: reject excessive active phase frames even when frame order & clip op are valid
  const longClipMotion = {
    ...arrowWithMotion,
    animation: { ...arrowWithMotion.animation, ip: 0, op: 600 },
    objectLayout: {
      ...arrowWithMotion.objectLayout,
      arrow: {
        ...arrowWithMotion.objectLayout.arrow,
        motion: {
          styleControl: 'motionStyle',
          enterStart: 0,
          enterEnd: 180,
          exitStart: 300,
          exitEnd: 420,
        },
      },
    },
  };
  expect(validateAnimationTemplate(longClipMotion).ok).toBe(false);
  // Exact boundary (120 + 120 = 240 active phase frames) is accepted
  const maxPhaseMotion = {
    ...longClipMotion,
    objectLayout: {
      ...longClipMotion.objectLayout,
      arrow: {
        ...longClipMotion.objectLayout.arrow,
        motion: {
          styleControl: 'motionStyle',
          enterStart: 0,
          enterEnd: 120,
          exitStart: 300,
          exitEnd: 420,
        },
      },
    },
  };
  expect(validateAnimationTemplate(maxPhaseMotion).ok).toBe(true);
  // Safe absolute frame-clock bounds for opt-in motion (no-motion templates remain unchanged)
  const safeBase = Number.MAX_SAFE_INTEGER - 60;
  expect(
    validateAnimationTemplate({
      ...arrowWithMotion,
      animation: { ...arrowWithMotion.animation, ip: safeBase, op: Number.MAX_SAFE_INTEGER },
      objectLayout: {
        ...arrowWithMotion.objectLayout,
        arrow: {
          ...arrowWithMotion.objectLayout.arrow,
          motion: {
            styleControl: 'motionStyle',
            enterStart: safeBase + 6,
            enterEnd: safeBase + 20,
            exitStart: safeBase + 40,
            exitEnd: safeBase + 55,
          },
        },
      },
    }).ok
  ).toBe(true);
  expect(
    validateAnimationTemplate({
      ...arrowWithMotion,
      animation: { ...arrowWithMotion.animation, ip: 1e16, op: 1e16 + 60 },
      objectLayout: {
        ...arrowWithMotion.objectLayout,
        arrow: {
          ...arrowWithMotion.objectLayout.arrow,
          motion: {
            styleControl: 'motionStyle',
            enterStart: 1e16 + 6,
            enterEnd: 1e16 + 20,
            exitStart: 1e16 + 40,
            exitEnd: 1e16 + 55,
          },
        },
      },
    }).ok
  ).toBe(false);
  expect(
    validateAnimationTemplate({
      ...base,
      animation: { ...base.animation, ip: 1e16, op: 1e16 + 60 },
    }).ok
  ).toBe(true);
  // Post-synthesis keyframe budget across repeated motion slot references (409 * 244 <= 100k < 410 * 244)
  const withShaftRefs = (count: number, keepMotion = true) => ({
    ...maxPhaseMotion,
    animation: {
      ...maxPhaseMotion.animation,
      layers: [
        {
          ty: 4,
          ind: 1,
          ddd: 0,
          sr: 1,
          ip: 0,
          op: 600,
          st: 0,
          bm: 0,
          ao: 0,
          ks: {
            p: { a: 0, k: [0, 0] },
            a: { a: 0, k: [0, 0] },
            s: { a: 0, k: [100, 100] },
            r: { a: 0, k: 0 },
            o: { a: 0, k: 100 },
          },
          shapes: Array.from({ length: count }, () => ({
            ty: 'rc',
            d: 1,
            p: { a: 0, k: [0, 0], sid: 'shaft' },
            s: { a: 0, k: [10, 10] },
            r: { a: 0, k: 0 },
          })),
        },
      ],
    },
    objectLayout: keepMotion
      ? maxPhaseMotion.objectLayout
      : {
          ...maxPhaseMotion.objectLayout,
          arrow: Object.fromEntries(
            Object.entries(maxPhaseMotion.objectLayout.arrow).filter(([key]) => key !== 'motion')
          ),
        },
  });
  expect(validateAnimationTemplate(withShaftRefs(409)).ok).toBe(true);
  expect(validateAnimationTemplate(withShaftRefs(410)).ok).toBe(false);
  expect(validateAnimationTemplate(withShaftRefs(410, false)).ok).toBe(true);
});

it('applies directional scene-px width compensation and validates widthSpace/marker', async () => {
  const { layoutAnimationConnector } = await import('./index.js');
  const boxCenter = { x: 400, y: 160 };
  const box = { width: 272, height: 72 };
  const width = 2;

  // 1x matches omitted sceneScale identically
  const base = layoutAnimationConnector({
    tip: { x: 160, y: 240 },
    boxCenter,
    box,
    width,
    side: 'left',
    bend: 50,
  });
  const at1x = layoutAnimationConnector({
    tip: { x: 160, y: 240 },
    boxCenter,
    box,
    width,
    side: 'left',
    bend: 50,
    sceneScale: { x: 1, y: 1 },
  });
  expect(at1x).toEqual(base);

  // 2x uniform: local widths halve so logical rendered stroke stays 2px
  const at2x = layoutAnimationConnector({
    tip: { x: 160, y: 240 },
    boxCenter,
    box,
    width,
    side: 'left',
    bend: 50,
    sceneScale: { x: 2, y: 2 },
  });
  expect(at2x.shaftScale.x).toBeCloseTo(100, 9);
  expect(at2x.segment2Scale.x).toBeCloseTo(100, 9);
  expect(at2x.headScale.x).toBeCloseTo(100, 9);
  expect(at2x.headScale.y).toBeCloseTo(100, 9);

  // Nonuniform sceneScale { x: 2, y: 1 } on opposite-side 4-segment route (H + V + H + V)
  const nonUniform = layoutAnimationConnector({
    tip: { x: 720, y: 168 },
    boxCenter,
    box,
    width,
    side: 'left',
    bend: 50,
    sceneScale: { x: 2, y: 1 },
  });
  // Seg 1 is horizontal (normal along Y, stretch = sy = 1) -> local width = 2 -> scale.x = 200
  expect(nonUniform.shaftScale.x).toBeCloseTo(200, 9);
  // Seg 2 is vertical (normal along X, stretch = sx = 2) -> local width = 1 -> scale.x = 100
  expect(nonUniform.segment2Scale.x).toBeCloseTo(100, 9);
  // Seg 3 is horizontal (normal along Y, stretch = 1) -> scale.x = 200
  expect(nonUniform.extraSegments[0]!.scale.x).toBeCloseTo(200, 9);
  // Seg 4 is diagonal/vertical: verify exact formula width * hypot(sx*ux, sy*uy) / (sx*sy)
  const p3 = nonUniform.points[3]!;
  const p4 = nonUniform.points[4]!;
  const len4 = Math.hypot(p4.x - p3.x, p4.y - p3.y);
  const ux4 = (p4.x - p3.x) / len4;
  const uy4 = (p4.y - p3.y) / len4;
  const expectedWidth4 = (width * Math.hypot(2 * ux4, 1 * uy4)) / (2 * 1);
  expect(nonUniform.extraSegments[1]!.scale.x).toBeCloseTo(expectedWidth4 * 100, 9);
  // Circular joins: headScale uses rotated seg1 (x->Y, y->X); extra joinScale is unrotated (x->X, y->Y)
  expect(nonUniform.headScale).toEqual({ x: 200, y: 100 });
  expect(nonUniform.extraSegments[0]!.joinScale).toEqual({ x: 100, y: 200 });
  expect(nonUniform.extraSegments[1]!.joinScale).toEqual({ x: 100, y: 200 });

  // Diagonal front-side segment under nonuniform { x: 2, y: 1 }
  const diag = layoutAnimationConnector({
    tip: { x: 160, y: 240 },
    boxCenter,
    box,
    width,
    side: 'left',
    bend: 50,
    sceneScale: { x: 2, y: 1 },
  });
  const e = diag.points[1]!;
  const t = diag.points[2]!;
  const dlen = Math.hypot(t.x - e.x, t.y - e.y);
  const dux = (t.x - e.x) / dlen;
  const duy = (t.y - e.y) / dlen;
  const expectedDiagWidth = (width * Math.hypot(2 * dux, 1 * duy)) / 2;
  expect(diag.segment2Scale.x).toBeCloseTo(expectedDiagWidth * 100, 9);

  // Invalid or out-of-range sceneScale throws; full transport range [1/8192, 8192] applies without clamping
  for (const badScale of [
    { x: 0, y: 1 },
    { x: Number.NaN, y: 1 },
    { x: 1 / 16384, y: 1 },
    { x: 1, y: 16384 },
  ]) {
    expect(() =>
      layoutAnimationConnector({
        tip: { x: 160, y: 240 },
        boxCenter,
        box,
        width,
        side: 'left',
        bend: 50,
        sceneScale: badScale,
      })
    ).toThrow('invalid');
  }
  const smallGallery = layoutAnimationConnector({
    tip: { x: 160, y: 240 },
    boxCenter,
    box,
    width,
    side: 'left',
    bend: 50,
    sceneScale: { x: 0.0024, y: 0.0024 },
  });
  expect(smallGallery.shaftScale.x).toBeCloseTo((width / 0.0024) * 100, 6);
  expect(smallGallery.headScale.x).toBeCloseTo((width / 0.0024) * 100, 6);
  const boundary = layoutAnimationConnector({
    tip: { x: 160, y: 240 },
    boxCenter,
    box,
    width,
    side: 'left',
    bend: 50,
    sceneScale: { x: 1 / 8192, y: 8192 },
  });
  expect(boundary.shaftScale.x).toBeCloseTo((width / 8192) * 100, 9);
  expect(boundary.headScale.x).toBeCloseTo((width / 8192) * 100, 9);
  expect(boundary.headScale.y).toBeCloseTo(width * 8192 * 100, 3);

  // markerRadius trims only the final segment ending at tip in scene pixels (leaving hollow marker center open)
  const trimmedFront = layoutAnimationConnector({
    tip: { x: 160, y: 240 },
    boxCenter,
    box,
    width,
    side: 'left',
    bend: 50,
    markerRadius: 4,
  });
  expect(trimmedFront.shaftScale.y).toBeCloseTo(base.shaftScale.y, 9);
  expect(base.segment2Scale.y - trimmedFront.segment2Scale.y).toBeCloseTo(400, 9);
  const trimmedOpposite = layoutAnimationConnector({
    tip: { x: 720, y: 168 },
    boxCenter,
    box,
    width,
    side: 'left',
    bend: 50,
    sceneScale: { x: 2, y: 1 },
    markerRadius: 4,
  });
  expect(trimmedOpposite.shaftScale.y).toBeCloseTo(nonUniform.shaftScale.y, 9);
  const expectedTrim4 = (4 / Math.hypot(2 * ux4, 1 * uy4)) * 100;
  expect(
    nonUniform.extraSegments[1]!.scale.y - trimmedOpposite.extraSegments[1]!.scale.y
  ).toBeCloseTo(expectedTrim4, 9);

  // Validate widthSpace and marker metadata acceptance and refusals
  const baseDoc = fixture();
  const validMarkerDoc = {
    ...baseDoc,
    controls: [
      ...baseDoc.controls,
      ...['sx', 'sy', 'ex', 'ey'].map((id) => ({
        id,
        kind: 'number',
        defaultValue: 0,
        min: -1000,
        max: 1000,
      })),
      { id: 'width', kind: 'number', defaultValue: 2, min: 1, max: 8 },
      { id: 'markerSize', kind: 'number', defaultValue: 10, min: 0, max: 24 },
    ],
    animation: {
      ...baseDoc.animation,
      slots: {
        ...baseDoc.animation.slots,
        position: { p: { a: 0, k: [0, 0] } },
        rotation: { p: { a: 0, k: 0 } },
        shaft: { p: { a: 0, k: [200, 1000] } },
        headPosition: { p: { a: 0, k: [0, 10] } },
        headScale: { p: { a: 0, k: [200, 200] } },
        markerScale: { p: { a: 0, k: [1000, 1000] } },
      },
    },
    objectLayout: {
      handles: [
        { id: 'start', label: { en: 'Start' }, xControl: 'sx', yControl: 'sy', padding: 16 },
        { id: 'end', label: { en: 'End' }, xControl: 'ex', yControl: 'ey', padding: 16 },
      ],
      arrow: {
        start: { xControl: 'sx', yControl: 'sy' },
        end: { xControl: 'ex', yControl: 'ey' },
        widthControl: 'width',
        positionSlot: 'position',
        rotationSlot: 'rotation',
        shaftScaleSlot: 'shaft',
        headPositionSlot: 'headPosition',
        headScaleSlot: 'headScale',
        widthSpace: 'scene-px',
        marker: { sizeControl: 'markerSize', scaleSlot: 'markerScale' },
      },
    },
  };
  expect(validateAnimationTemplate(validMarkerDoc).ok).toBe(true);
  expect(
    validateAnimationTemplate({
      ...validMarkerDoc,
      objectLayout: {
        ...validMarkerDoc.objectLayout,
        arrow: { ...validMarkerDoc.objectLayout.arrow, widthSpace: 'viewport' },
      },
    }).ok
  ).toBe(false);
  expect(
    validateAnimationTemplate({
      ...validMarkerDoc,
      controls: validMarkerDoc.controls.map((c) => (c.id === 'markerSize' ? { ...c, min: -2 } : c)),
    }).ok
  ).toBe(false);
});

it('expands scene-px render bounds for scaled ink and caps dimensions at 1_000_000', async () => {
  const { resolveAnimationObjectRenderBounds } = await import('./index.js');
  const baseDoc = fixture();
  const makeConnectorDoc = (widthSpace?: 'local' | 'scene-px') => {
    const result = validateAnimationTemplate({
      ...baseDoc,
      controls: [
        ...baseDoc.controls,
        ...['tipX', 'tipY', 'labelX', 'labelY'].map((id) => ({
          id,
          kind: 'number',
          defaultValue: 0,
          min: -1000,
          max: 1000,
        })),
        { id: 'lineWidth', kind: 'number', defaultValue: 2, min: 1, max: 8 },
        { id: 'markerSize', kind: 'number', defaultValue: 24, min: 0, max: 128 },
        {
          id: 'side',
          kind: 'text',
          defaultValue: 'left',
          options: [
            { value: 'left', label: { en: 'Left' } },
            { value: 'right', label: { en: 'Right' } },
            { value: 'top', label: { en: 'Top' } },
            { value: 'bottom', label: { en: 'Bottom' } },
          ],
        },
        { id: 'bend', kind: 'number', defaultValue: 50, min: 0, max: 100 },
      ],
      animation: {
        ...baseDoc.animation,
        w: 800,
        h: 320,
        slots: {
          ...baseDoc.animation.slots,
          position: { p: { a: 0, k: [0, 0] } },
          rotation: { p: { a: 0, k: 0 } },
          shaft: { p: { a: 0, k: [200, 1000] } },
          headPosition: { p: { a: 0, k: [0, 10] } },
          headScale: { p: { a: 0, k: [200, 200] } },
          segment2Position: { p: { a: 0, k: [10, 0] } },
          segment2Rotation: { p: { a: 0, k: 0 } },
          segment2Scale: { p: { a: 0, k: [200, 1000] } },
          ...Object.fromEntries(
            [3, 4].flatMap((n) => [
              [`segment${n}Position`, { p: { a: 0, k: [10, 0] } }],
              [`segment${n}Rotation`, { p: { a: 0, k: 0 } }],
              [`segment${n}Scale`, { p: { a: 0, k: [0, 0] } }],
              [`segment${n}JoinPosition`, { p: { a: 0, k: [10, 0] } }],
              [`segment${n}JoinScale`, { p: { a: 0, k: [0, 0] } }],
            ])
          ),
          markerScale: { p: { a: 0, k: [2400, 2400] } },
        },
      },
      objectLayout: {
        handles: [
          { id: 'tip', label: { en: 'Tip' }, xControl: 'tipX', yControl: 'tipY', padding: 16 },
          {
            id: 'label',
            label: { en: 'Label' },
            xControl: 'labelX',
            yControl: 'labelY',
            padding: 144,
          },
        ],
        arrow: {
          start: { xControl: 'tipX', yControl: 'tipY' },
          end: { xControl: 'labelX', yControl: 'labelY' },
          widthControl: 'lineWidth',
          positionSlot: 'position',
          rotationSlot: 'rotation',
          shaftScaleSlot: 'shaft',
          headPositionSlot: 'headPosition',
          headScaleSlot: 'headScale',
          ...(widthSpace ? { widthSpace } : {}),
          marker: { sizeControl: 'markerSize', scaleSlot: 'markerScale' },
          connector: {
            sideControl: 'side',
            bendControl: 'bend',
            boxWidth: 272,
            boxHeight: 72,
            segment2PositionSlot: 'segment2Position',
            segment2RotationSlot: 'segment2Rotation',
            segment2ScaleSlot: 'segment2Scale',
            extraSegments: [3, 4].map((n) => ({
              positionSlot: `segment${n}Position`,
              rotationSlot: `segment${n}Rotation`,
              scaleSlot: `segment${n}Scale`,
              joinPositionSlot: `segment${n}JoinPosition`,
              joinScaleSlot: `segment${n}JoinScale`,
            })),
          },
        },
      },
    });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    return result.template;
  };

  const scenePxDoc = makeConnectorDoc('scene-px');
  const localDoc = makeConnectorDoc('local');
  const legacyDoc = makeConnectorDoc();
  const controls = {
    tipX: -100,
    tipY: 160,
    labelX: 400,
    labelY: 160,
    lineWidth: 2,
    markerSize: 24,
    side: 'left',
    bend: 50,
  };

  // Without sceneScale or for non-scene-px templates, existing bounds are preserved exactly
  const unscaled = resolveAnimationObjectRenderBounds(scenePxDoc, controls);
  expect(unscaled).toEqual({ x: -116, y: 0, width: 916, height: 320 });
  expect(resolveAnimationObjectRenderBounds(localDoc, controls, { x: 0.25, y: 0.25 })).toEqual(
    unscaled
  );
  expect(resolveAnimationObjectRenderBounds(legacyDoc, controls, { x: 0.15, y: 0.5 })).toEqual(
    unscaled
  );

  // Concrete browser failure cases: 1x, 0.25x0.25, and 0.15x0.5 cover full 12px ring radius + 2px AA
  const at1x = resolveAnimationObjectRenderBounds(scenePxDoc, controls, { x: 1, y: 1 });
  expect(at1x).toEqual(unscaled);
  expect((-100 - at1x.x) * 1).toBeGreaterThanOrEqual(14);

  const atQuarter = resolveAnimationObjectRenderBounds(scenePxDoc, controls, { x: 0.25, y: 0.25 });
  expect(atQuarter.x).toBe(-156);
  expect(atQuarter.width).toBe(956);
  expect((-100 - atQuarter.x) * 0.25).toBeGreaterThanOrEqual(14);

  const atUnequal = resolveAnimationObjectRenderBounds(scenePxDoc, controls, { x: 0.15, y: 0.5 });
  expect(atUnequal.x).toBe(-194);
  expect(atUnequal.width).toBe(994);
  expect((-100 - atUnequal.x) * 0.15).toBeGreaterThanOrEqual(14);

  // Diagonal connector segment under extreme aspect ratio includes directional stroke extent
  const diagControls = { ...controls, tipX: -100, tipY: 0, lineWidth: 8, markerSize: 0, bend: 0 };
  const diagBounds = resolveAnimationObjectRenderBounds(scenePxDoc, diagControls, { x: 1, y: 0.1 });
  expect(diagBounds.x).toBeLessThan(-116);

  // Plain scene-px arrow expands head/shaft bounds at small scale without altering local plain arrows
  const makePlainArrowDoc = (widthSpace?: 'local' | 'scene-px') => {
    const result = validateAnimationTemplate({
      ...baseDoc,
      controls: [
        ...baseDoc.controls,
        ...['sx', 'sy', 'ex', 'ey'].map((id) => ({
          id,
          kind: 'number',
          defaultValue: 0,
          min: -1000,
          max: 1000,
        })),
        { id: 'width', kind: 'number', defaultValue: 10, min: 1, max: 64 },
      ],
      animation: {
        ...baseDoc.animation,
        slots: {
          ...baseDoc.animation.slots,
          position: { p: { a: 0, k: [0, 0] } },
          rotation: { p: { a: 0, k: 0 } },
          shaft: { p: { a: 0, k: [1000, 10000] } },
          headPosition: { p: { a: 0, k: [0, 100] } },
          headScale: { p: { a: 0, k: [3000, 4000] } },
        },
      },
      objectLayout: {
        handles: [
          { id: 'start', label: { en: 'Start' }, xControl: 'sx', yControl: 'sy', padding: 96 },
          { id: 'end', label: { en: 'End' }, xControl: 'ex', yControl: 'ey', padding: 96 },
        ],
        arrow: {
          start: { xControl: 'sx', yControl: 'sy' },
          end: { xControl: 'ex', yControl: 'ey' },
          widthControl: 'width',
          positionSlot: 'position',
          rotationSlot: 'rotation',
          shaftScaleSlot: 'shaft',
          headPositionSlot: 'headPosition',
          headScaleSlot: 'headScale',
          ...(widthSpace ? { widthSpace } : {}),
        },
      },
    });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    return result.template;
  };
  const plainScenePx = makePlainArrowDoc('scene-px');
  const plainLocal = makePlainArrowDoc('local');
  const arrowControls = { sx: 0, sy: 90, ex: 320, ey: 90, width: 10 };
  const plainUnscaled = resolveAnimationObjectRenderBounds(plainScenePx, arrowControls);
  const plainSmall = resolveAnimationObjectRenderBounds(plainScenePx, arrowControls, {
    x: 0.1,
    y: 0.1,
  });
  expect(plainSmall.height).toBeGreaterThan(plainUnscaled.height);
  expect(resolveAnimationObjectRenderBounds(plainLocal, arrowControls, { x: 0.1, y: 0.1 })).toEqual(
    plainUnscaled
  );

  // Bounded logical cap: extreme 1/8192 scale with max markerSize=128 stays <= 1_000_000
  const extreme = resolveAnimationObjectRenderBounds(
    scenePxDoc,
    { ...controls, markerSize: 128, lineWidth: 8 },
    { x: 1 / 8192, y: 1 / 8192 }
  );
  expect(extreme.width).toBeLessThanOrEqual(1_000_000);
  expect(extreme.height).toBeLessThanOrEqual(1_000_000);

  // Invalid sceneScale throws
  for (const badScale of [
    { x: 0, y: 1 },
    { x: 1 / 16384, y: 1 },
    { x: 1, y: 16384 },
    { x: Number.NaN, y: 1 },
  ]) {
    expect(() => resolveAnimationObjectRenderBounds(scenePxDoc, controls, badScale)).toThrow(
      'invalid'
    );
  }
});

it('validates enter/hold/exit phases within [ip, op] and refuses invalid phases', () => {
  const base = fixture();

  // Full enter/hold/exit declaration is admitted and cloned independently of caller mutations.
  const fullInput = { ...base, phases: { enterEnd: 15, exitStart: 45 } };
  const fullResult = validateAnimationTemplate(fullInput);
  expect(fullResult.diagnostics).toEqual([]);
  expect(fullResult.ok).toBe(true);
  if (!fullResult.ok) return;
  expect((fullResult.template as { phases?: unknown }).phases).toEqual({
    enterEnd: 15,
    exitStart: 45,
  });
  fullInput.phases.enterEnd = 20;
  expect((fullResult.template as { phases?: { enterEnd: number } }).phases?.enterEnd).toBe(15);

  // Non-zero ip and valid two-phase combinations (enter+hold, hold+exit, enter+exit) are admitted.
  for (const validCase of [
    {
      ...base,
      animation: { ...base.animation, ip: 10, op: 70 },
      phases: { enterEnd: 25, exitStart: 55 },
    },
    { ...base, phases: { enterEnd: 15, exitStart: 60 } },
    { ...base, phases: { enterEnd: 0, exitStart: 45 } },
    { ...base, phases: { enterEnd: 30, exitStart: 30 } },
  ]) {
    const admitted = validateAnimationTemplate(validCase);
    expect(admitted.ok, JSON.stringify(validCase.phases)).toBe(true);
  }

  // Omitted phases remain valid for custom or legacy templates.
  expect(validateAnimationTemplate(base).ok).toBe(true);

  // Out-of-range, reversed, degenerate single-segment, non-finite, or extra-key phases are refused.
  for (const invalidPhases of [
    { enterEnd: -1, exitStart: 45 },
    { enterEnd: 15, exitStart: 61 },
    { enterEnd: 46, exitStart: 45 },
    { enterEnd: 0, exitStart: 60 },
    { enterEnd: 0, exitStart: 0 },
    { enterEnd: 60, exitStart: 60 },
    { enterEnd: Number.NaN, exitStart: 45 },
    { enterEnd: 15, exitStart: Number.POSITIVE_INFINITY },
    { enterEnd: '15', exitStart: 45 },
    { enterEnd: 15, exitStart: 45, extra: 1 },
    { enterEnd: 15 },
    null,
    [],
  ]) {
    expect(
      validateAnimationTemplate({ ...base, phases: invalidPhases }).ok,
      JSON.stringify(invalidPhases)
    ).toBe(false);
  }

  // Non-zero ip also enforces ip <= enterEnd <= exitStart <= op and rejects single-segment collapse.
  for (const invalidOffsetPhases of [
    { enterEnd: 9, exitStart: 55 },
    { enterEnd: 10, exitStart: 70 },
    { enterEnd: 25, exitStart: 71 },
  ]) {
    expect(
      validateAnimationTemplate({
        ...base,
        animation: { ...base.animation, ip: 10, op: 70 },
        phases: invalidOffsetPhases,
      }).ok,
      JSON.stringify(invalidOffsetPhases)
    ).toBe(false);
  }
});
