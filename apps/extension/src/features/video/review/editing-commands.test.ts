import { positionForPose } from '../project/motion/virtual-camera';
import { inspectReviewObjects } from './agent-objects';
import { expect, it } from 'vitest';
import { createQuickEditAdvancedState } from './advanced/defaults';
import { reviewAdvancedContentBaseline } from './document';
import { planReviewInsertion, planReviewBatch } from './editing-commands';
import type { ReviewDocument } from './types';

const document: ReviewDocument = {
  annotations: [],
  canvasComments: [],
  advancedContent: reviewAdvancedContentBaseline(createQuickEditAdvancedState()),
  edits: [
    { id: 'c', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
    {
      id: 's',
      kind: 'speed',
      start: 4,
      end: 8,
      requestedStart: 4,
      requestedEnd: 8,
      rate: 2,
      audio: 'speed',
    },
  ],
};
const text = {
  type: 'text.create' as const,
  timeDomain: 'source' as const,
  start: 4,
  end: 8,
  text: 'Test',
};
const focus = {
  type: 'focus.create' as const,
  timeDomain: 'result' as const,
  start: 2,
  end: 4,
  scale: 2,
  centerX: 0.6,
  centerY: 0.45,
};

it('places a source cue and result camera at the same edited time without changing the original', () => {
  const cue = planReviewInsertion(document, 12, text, 'cue');
  const next = planReviewInsertion({ ...document, advancedContent: cue.after }, 12, focus, 'focus');
  expect(next.after.text?.fragments[0]).toMatchObject({
    start: 2,
    end: 4,
    timeDomain: 'result',
    text: 'Test',
  });
  expect(next.after.zoom.regions[0]).toMatchObject({
    start: 2,
    end: 4,
    timeDomain: 'result',
    transform: { scale: 2, centerX: 0.6, centerY: 0.45 },
  });
  expect(document.advancedContent.zoom.regions).toHaveLength(0);
});

it('maps privacy intervals through source edits and refuses incompatible rectangle options', () => {
  const shape = {
    type: 'shape.create',
    start: 4,
    end: 8,
    timeDomain: 'source',
    privacy: { mode: 'cover' },
  } as const;
  const { after } = planReviewBatch(document, 12, [shape]);
  expect(after.annotationEffects?.shapeClips).toMatchObject([
    {
      kind: 'rectangle',
      start: 2,
      end: 4,
      x: 0.25,
      y: 0.45,
      width: 0.5,
      height: 0.1,
      privacy: { mode: 'cover', blurRadius: 12 },
      fill: '#17191fff',
      opacity: 1,
      radius: 0,
    },
  ]);
  for (const patch of [
    { graphicTrack: 'missing' },
    { kind: 'ellipse' as const },
    { source: { x: 0, y: 0, width: 0.3, height: 0.4 } },
    { fullFrame: true },
    { values: { fill: '#123456fe' } },
    { values: { opacity: 0.5 } },
    { values: { radius: 1 } },
    { keys: [{ at: 0, property: 'fill' as const, value: '#123456ff' }] },
    { keys: [{ at: 0, property: 'opacity' as const, value: 1 }] },
  ]) {
    expect(() => planReviewBatch(document, 12, [{ ...shape, ...patch }])).toThrow();
  }
  expect(document.advancedContent.annotationEffects).toBeUndefined();
});

it('refuses removed or out-of-range cues and colliding zooms', () => {
  expect(() => planReviewInsertion(document, 12, { ...text, start: 2, end: 4 }, 'a')).toThrow(
    'removed-range'
  );
  expect(() => planReviewInsertion(document, 12, { ...text, end: 13 }, 'b')).toThrow(
    'invalid-range'
  );
  const first = planReviewInsertion(document, 12, focus, 'one');
  expect(() =>
    planReviewInsertion({ ...document, advancedContent: first.after }, 12, focus, 'two')
  ).toThrow('focus-overlap');
});

it('updates narration timing and camera keys, preserving independent text cards', () => {
  const cue = planReviewInsertion(document, 12, text, 't');
  const camera = planReviewInsertion({ ...document, advancedContent: cue.after }, 12, focus, 'f');
  const source = { ...document, advancedContent: camera.after };
  const key = { at: 0, scale: 1.75, centerX: 0.4, centerY: 0.6 };
  const change = { type: 'focus.update' as const, id: 'f', scale: 2, centerX: 0.5, centerY: 0.5 };
  const plan = planReviewBatch(source, 12, [
    {
      type: 'text.update',
      id: 't',
      text: 'Edited',
      range: { timeDomain: 'result', start: 1, end: 3 },
    },
    { ...change, keyframes: [key] },
    {
      type: 'captions.style',
      enabled: true,
      style: { position: 'bottom', fontSize: 0.04, color: '#ffffffff', background: '#000000ff' },
    },
    { ...text, type: 'title.create', fontSize: 0.09 },
  ]);
  expect(plan.after.zoom.regions[0]?.keys).toMatchObject([{ at: 0, transform: { scale: 1.75 } }]);
  expect(plan.after.text?.fragments[0]).toMatchObject({
    text: 'Edited',
    start: 1,
    end: 3,
    revision: 1,
    timingRevision: 1,
  });
  const deleted = planReviewBatch({ ...document, advancedContent: plan.after }, 12, [
    { type: 'text.delete', id: 't' },
    { ...change, keyframes: null },
  ]);
  expect(deleted.after.text?.fragments).toEqual([]);
  expect(deleted.after.zoom.regions[0]?.keys).toBeUndefined();
  expect(deleted.after.annotationEffects?.textClips).toHaveLength(1);
  expect(() => planReviewBatch(source, 12, [{ ...change, keyframes: [key, key] }])).toThrow(
    'invalid-keys'
  );
  expect(() => planReviewBatch(source, 12, [{ type: 'text.delete', id: 'missing' }])).toThrow(
    'missing-text'
  );
  expect(() => planReviewBatch(source, 12, [{ type: 'text.update', id: 't' }])).toThrow(
    'empty-patch'
  );
  expect(() => planReviewBatch(source, 12, [{ ...change, id: 'missing' }])).toThrow(
    'zoom-required'
  );
  expect(() => planReviewBatch(source, 12, [{ type: 'titles.style', color: '#abcdef' }])).toThrow(
    'empty-patch'
  );
});

it('styles canvas, watermark and title bounds together without changing source state', () => {
  const box = { x: 0.05, y: 0.7, width: 0.8, height: 0.2 };
  const { after } = planReviewBatch(document, 10, [
    {
      type: 'background.style',
      mode: 'gradient',
      color: '#101020ff',
      endColor: '#304080ff',
      padding: 60,
    },
    {
      type: 'watermark.style',
      mode: 'text',
      anchor: 'top-right',
      color: '#ffffff88',
      text: 'Тест',
    },
    {
      type: 'title.create',
      timeDomain: 'result',
      start: 0,
      end: 1,
      text: 'Титр',
      template: 'block',
      box,
    },
  ]);
  expect(after.background).toMatchObject({
    enabled: true,
    type: 'gradient',
    layout: { padding: 60 },
  });
  expect(after.watermark).toMatchObject({
    placement: { anchor: 'top-right' },
    text: { value: 'Тест' },
  });
  expect(after.annotationEffects?.textClips?.[0]?.transform).toMatchObject(box);
  expect(document.advancedContent.background.enabled).toBe(false);
  expect(() => planReviewBatch(document, 10, [{ type: 'watermark.style', mode: 'image' }])).toThrow(
    'image-required'
  );
  expect(() =>
    planReviewBatch(document, 10, [{ type: 'background.style', mode: 'gradient' }])
  ).toThrow('gradient-colors-required');
});

it('resolves local references in order and rejects missing, duplicate and deleted aliases', () => {
  const shape = {
    type: 'shape.create' as const,
    ref: 'plate',
    start: 1,
    end: 3,
    timeDomain: 'result' as const,
  };
  const copy = {
    type: 'object.edit' as const,
    id: '$plate',
    action: 'duplicate' as const,
    ref: 'copy',
  };
  const { after, results } = planReviewBatch(document, 12, [
    shape,
    copy,
    {
      type: 'object.edit',
      action: 'update',
      id: '$copy',
      changes: [{ action: 'set', path: ['x'], value: 0 }],
    },
  ]);
  expect(results).toMatchObject([{ ref: 'plate' }, { ref: 'copy' }, {}]);
  expect(after.annotationEffects?.shapeClips).toMatchObject([
    { x: 0.25, order: 0 },
    { x: 0, order: 1 },
  ]);
  expect(() => planReviewBatch(document, 12, [copy])).toThrow('missing-ref');
  expect(() => planReviewBatch(document, 12, [shape, shape])).toThrow('invalid-ref');
  expect(() => planReviewBatch(document, 12, [shape, { ...copy, action: 'delete' }])).toThrow(
    'invalid-ref'
  );
  expect(() =>
    planReviewBatch(document, 12, [{ type: 'object.edit', id: 'edits/@c', action: 'delete' }])
  ).toThrow('use-timeline-edit');
  const key = { property: 'opacity' as const, value: 0, at: 0 };
  for (const keys of [[key, key], [{ ...key, value: 2 }], [{ ...key, at: 3 }]])
    expect(() => planReviewBatch(document, 12, [{ ...shape, keys }])).toThrow('invalid-shape');
});

it('accepts a final decimal key at a nonzero offset without extending the clip', () => {
  const shape = {
    type: 'shape.create' as const,
    start: 3,
    end: 4.6,
    timeDomain: 'result' as const,
  };
  const key = { property: 'opacity' as const, value: 0, at: 1.6 };
  expect(
    planReviewBatch(document, 12, [{ ...shape, keys: [key] }]).after.annotationEffects!
      .shapeClips![0]!.keys!.opacity![0]!.at
  ).toBe(4.6 - 3);
  expect(() =>
    planReviewBatch(document, 12, [{ ...shape, keys: [{ ...key, at: 1.60001 }] }])
  ).toThrow('invalid-shape');
});

it('edits paint keys without replacing gradient stops or other channels', () => {
  const { after } = planReviewBatch(document, 10, [
    {
      type: 'background.style',
      mode: 'gradient',
      padding: 50,
      color: '#000000',
      endColor: '#ffffff',
      keys: [{ at: 0, property: 'angle', value: 20 }],
    },
    {
      type: 'background.style',
      mode: 'current',
      keys: [
        { at: 2, property: 'angle', value: 160 },
        { at: 1, property: 'firstColor', value: '#112233' },
      ],
    },
    {
      type: 'background.style',
      mode: 'current',
      cornerRadius: 18,
      keys: [{ at: 0, property: 'angle', value: null }],
    },
  ]);
  expect(after.background).toMatchObject({
    layout: { padding: 50, cornerRadius: 18 },
    motion: {
      keys: { angle: [{ at: 2, value: 160 }], firstColor: [{ at: 1, value: '#112233ff' }] },
    },
  });
  expect(() =>
    planReviewBatch(document, 10, [
      { type: 'background.style', mode: 'current', keys: [{ at: 0, property: 'angle', value: 1 }] },
    ])
  ).toThrow();
});

it('resorts background keys by time and deletes the final curve by identity', () => {
  const source = planReviewBatch(document, 10, [
    {
      type: 'background.style',
      mode: 'solid',
      color: '#ffffff',
      keys: [{ at: 4, property: 'solidColor', value: '#225599' }],
    },
  ]).after;
  const key = source.background.motion!.keys!.solidColor![0]!;
  const id = 'background/motion/keys/solidColor/@' + key.id;
  const copy = planReviewBatch({ ...document, advancedContent: source }, 10, [
    {
      type: 'object.edit',
      action: 'duplicate',
      id,
      changes: [{ action: 'set', path: ['at'], value: 1 }],
    },
  ]).after;
  const curve = copy.background.motion!.keys!.solidColor!;
  expect(curve.map((k) => k.at)).toEqual([1, 4]);
  expect(curve[0]!.id).not.toBe(key.id);
  const deleted = planReviewBatch({ ...document, advancedContent: source }, 10, [
    { type: 'object.edit', action: 'delete', id },
  ]).after;
  expect(deleted.background.motion).not.toHaveProperty('keys');
});

it('describes window geometry and edits a key by ID without replacing its siblings', () => {
  const { after } = planReviewBatch(document, 10, [
    {
      type: 'background.style',
      mode: 'solid',
      color: '#101020',
      keys: [
        { at: 1, property: 'offsetX', value: -8 },
        { at: 5, property: 'offsetX', value: 8 },
        { at: 2, property: 'windowScale', value: 75 },
      ],
    },
  ]);
  const doc = { ...document, advancedContent: after };
  const id = 'background/motion/keys/offsetX/@' + after.background.motion!.keys!.offsetX![0]!.id;
  expect(inspectReviewObjects(doc, id)).toMatchObject({
    properties: expect.arrayContaining([
      expect.objectContaining({ path: ['value'], min: -100, max: 100, step: 0.1, unit: '%' }),
      expect.objectContaining({ path: ['transition'], values: ['linear', 'ease-in-out', 'hold'] }),
    ]),
  });
  expect(inspectReviewObjects(doc, 'background', 3, 10)).toMatchObject({
    properties: expect.arrayContaining([
      expect.objectContaining({
        path: ['motion', 'keys', 'offsetX'],
        computed: 0,
        clock: 'result',
      }),
      expect.objectContaining({ path: ['motion', 'keys', 'windowScale'], computed: 75, base: 100 }),
      expect.objectContaining({
        path: ['motion', 'keys', 'shadowColor'],
        format: '#RRGGBBAA',
        current: [],
      }),
    ]),
  });
  const changed = planReviewBatch(doc, 10, [
    {
      type: 'object.edit',
      action: 'update',
      id,
      changes: [{ action: 'set', path: ['value'], value: -10 }],
    },
  ]);
  expect(changed.after.background.motion!.keys).toMatchObject({
    offsetX: [{ value: -10 }, { value: 8 }],
    windowScale: [{ value: 75 }],
  });
});

it('describes animated paint and exposes seconds instead of camera phase on each key', () => {
  const source = planReviewBatch(document, 10, [
    {
      type: 'background.style',
      mode: 'gradient',
      color: '#101020',
      endColor: '#304080',
      keys: [
        { at: 0, property: 'angle', value: 15 },
        { at: 2, property: 'angle', value: 75 },
      ],
    },
    { type: 'background.style', mode: 'current', padding: 72, blur: 4, zoomBehavior: 'content' },
  ]);
  const doc = { ...document, advancedContent: source.after };
  const props = inspectReviewObjects(doc, 'background', 1, 10);
  expect(props).toMatchObject({
    properties: expect.arrayContaining([
      expect.objectContaining({ computed: 45, clock: 'result', unit: 'degrees' }),
    ]),
  });
  const angle = doc.advancedContent.background.motion!.keys!.angle!;
  const entry = inspectReviewObjects(doc, 'background/motion/keys/angle/@' + angle[0]!.id);
  expect(entry).toMatchObject({
    properties: expect.arrayContaining([
      expect.objectContaining({ path: ['at'], unit: 'seconds' }),
      expect.objectContaining({ path: ['value'], max: 360 }),
      expect.objectContaining({ path: ['transition'], values: expect.arrayContaining(['hold']) }),
    ]),
  });
  const off = planReviewBatch(doc, 10, [{ type: 'background.style', mode: 'none' }]).after;
  expect(off.background).toMatchObject({
    enabled: false,
    rememberedLayout: { padding: 72, blur: 4 },
    motion: { keys: { angle } },
  });
});
it('reports per-operation background failures without applying damaged changes to the draft', () => {
  const issues: NonNullable<Parameters<typeof planReviewBatch>[3]> = [];
  const { after } = planReviewBatch(
    document,
    10,
    [
      { type: 'background.style', mode: 'solid', color: '#101020' },
      {
        type: 'track.patch',
        changes: [{ action: 'set', path: ['background', 'layout', 'blur'], value: 4 }],
      },
      {
        type: 'track.patch',
        changes: [
          {
            action: 'set',
            path: ['background', 'layout'],
            value: { padding: 20, cornerRadius: 5, blur: 90 },
          },
        ],
      },
      {
        type: 'track.patch',
        changes: [{ action: 'remove', path: ['background', 'layout', 'bad', 'key'] }],
      },
      {
        type: 'track.patch',
        changes: [{ action: 'set', path: ['background', 'type'], value: 'missing' }],
      },
      { type: 'background.style', mode: 'none', keys: [{ at: 0, property: 'angle', value: 25 }] },
      { type: 'background.style', mode: 'solid', color: '#ff0000', angle: 23 },
      { type: 'title.create', timeDomain: 'result', start: 16, end: 17, text: 'Beyond' },
      { type: 'title.create', timeDomain: 'source', start: 1, end: 20, text: 'Beyond' },
    ],
    issues
  );
  expect(after.background).toMatchObject({ color: '#101020ff', layout: { blur: 4 } });
  expect(issues).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ index: 2, expected: '0..25' }),
      expect.objectContaining({ index: 5, code: 'expected-active-background' }),
      expect.objectContaining({ index: 6, code: 'invalid-fill' }),
    ])
  );
});
it('combines a keyed gradient with stable highlights, a split and title styling', () => {
  const area = { x: 0.1, y: 0.3, width: 0.2, height: 0.4 };
  const interval = { start: 1, end: 3, timeDomain: 'result' as const };
  const { after } = planReviewBatch(document, 10, [
    {
      type: 'background.style',
      mode: 'gradient',
      angle: 50,
      color: '#333333',
      endColor: '#abcdef',
      keys: [{ at: 2, property: 'lastColor', value: '#111122' }],
    },
    { type: 'highlight.create', kind: 'border', area, ...interval },
    { type: 'highlight.create', kind: 'dim', area, ...interval },
    { type: 'title.create', ...interval, text: 'Card' },
    { type: 'titles.style', color: '#abcdef' },
    { type: 'shape.create', ...interval, ref: 'plate' },
    { type: 'object.split', id: '$plate', at: 2 },
  ]);
  expect(after.annotationEffects!.shapeClips).toHaveLength(2);
  expect(after.zoom.regions).toHaveLength(2);
});

it('retains authored IDs and easing at unchanged phases when replacing camera transforms', () => {
  const first = planReviewInsertion(document, 12, focus, 'a');
  const region = first.after.zoom.regions[0]!;
  region.keys = [
    {
      id: 'p',
      family: 'zoom',
      at: 0,
      transform: region.transform,
      speed: { start: 1.5, end: 0.5 },
      transition: 'linear',
    },
    {
      id: 'q',
      family: 'zoom',
      at: 0.5,
      transform: region.transform,
      speed: { start: 1.5, end: 0.5 },
      transition: 'ease-in-out',
    },
    { id: 'r', family: 'zoom', at: 1, transform: region.transform },
  ];
  const changed = planReviewBatch({ ...document, advancedContent: first.after }, 12, [
    {
      type: 'focus.update',
      id: 'a',
      ...region.transform,
      keyframes: [0, 0.25, 0.5].map((at) => ({ ...region.transform, scale: 1.75, at })),
    },
  ]);
  const keys = changed.after.zoom.regions[0]!.keys!;
  expect(keys[0]).toMatchObject({ id: 'p', transition: 'linear', transform: { scale: 1.75 } });
  expect(keys[2]).toMatchObject({ id: 'q' });
  expect(keys[2]).not.toHaveProperty('transition');
  expect(keys[0]!.speed).toEqual({ start: 1.5, end: 0.5 });
  expect(keys[2]).not.toHaveProperty('speed');
  expect(['p', 'q', 'r']).not.toContain(keys[1]!.id);
  expect(region.keys[2]!.id).toBe('r');
});

it('duplicates focus keys independently and removes only selected links with explicit unlink', () => {
  const first = planReviewInsertion(document, 12, focus, 'a');
  const doc = { ...document, advancedContent: first.after };
  const a = first.after.zoom.regions[0]!;
  a.linkTo = 'b';
  a.linkEasing = 'linear';
  a.keys = [{ family: 'zoom', id: 'inner', at: 0.5, transform: a.transform }];
  const { linkTo: _link, linkEasing: _easing, keys: _keys, ...rest } = a;
  first.after.zoom.regions.push({ ...rest, id: 'b', start: 5, end: 6 });
  const src = 'zoom/regions/@a';
  const target = 'zoom/regions/@b';
  const cloned = planReviewBatch(doc, 12, [{ type: 'object.edit', action: 'duplicate', id: src }]);
  const copy = cloned.after.zoom.regions.find((r) => !['a', 'b'].includes(r.id))!;
  expect(copy.keys![0]!.id).not.toBe('inner');
  expect(copy).not.toHaveProperty('linkTo');
  expect(copy).not.toHaveProperty('linkEasing');
  expect(copy.overlapPolicy).toBe('suppress');
  expect(inspectReviewObjects(doc, target)).toMatchObject({
    dependents: [{ id: src, relation: 'linkTo' }],
  });
  const remove = { type: 'object.edit' as const, action: 'delete' as const, id: target };
  expect(() => planReviewBatch(doc, 12, [remove])).toThrow('focus-has-links');
  const removed = planReviewBatch(doc, 12, [{ ...remove, onDependents: 'unlink' }]);
  expect(removed.after.zoom.regions).toHaveLength(1);
  expect(removed.after.zoom.regions[0]).not.toHaveProperty('linkTo');
  expect(removed.after.zoom.regions[0]).not.toHaveProperty('linkEasing');
  expect(a.linkTo).toBe('b');
});

it('resolves batch names and emits inspectable addresses for new timeline objects', () => {
  const plan = planReviewBatch(document, 12, [
    { ...focus, ref: 'shot' },
    { ...text, ref: 'line' },
    { ...text, type: 'title.create', ref: 'caption' },
    { ...text, type: 'chapter.create', ref: 'intro' },
    {
      type: 'highlight.create',
      kind: 'dim',
      area: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
      timeDomain: 'result',
      start: 1,
      end: 3,
      ref: 'area',
    },
    {
      type: 'object.edit',
      id: '$shot',
      action: 'update',
      changes: [{ action: 'set', path: ['transform', 'scale'], value: 1.75 }],
    },
    { type: 'object.edit', id: '$area', action: 'duplicate', ref: 'copy' },
    { type: 'object.edit', id: '$copy', action: 'delete' },
  ]);
  const doc = { ...document, advancedContent: plan.after };
  for (const entry of plan.results.slice(0, 5)) {
    if (!('objectId' in entry) || typeof entry.objectId !== 'string' || !('id' in entry))
      throw new Error('address');
    expect(inspectReviewObjects(doc, entry.objectId)).toMatchObject({ value: { id: entry.id } });
  }
  expect(plan.after.zoom.regions.find((r) => !r.spotlight)?.transform.scale).toBe(1.75);
  const issues: Parameters<typeof planReviewBatch>[3] = [];
  const preview = planReviewBatch(
    document,
    12,
    [
      { ...focus, ref: 'camera' },
      { ...text, ref: 'camera' },
      { type: 'object.edit', id: '$camera', action: 'duplicate', onDependents: 'unlink' },
    ],
    issues
  );
  expect(issues.map((issue) => issue.code)).toEqual(['invalid-ref', 'invalid-request']);
  expect(preview.after.zoom.regions).toHaveLength(1);
  expect(document.advancedContent.zoom.regions).toHaveLength(0);
});

it('rejects removal of a linked camera target by track patches but retains pre-existing missing links', () => {
  const first = planReviewInsertion(document, 12, focus, 'a');
  const a = first.after.zoom.regions[0]!;
  const unlinked = { ...a };
  const b = { ...a, id: 'b', start: 5, end: 6 };
  first.after.zoom.regions.push(b);
  a.linkTo = 'b';
  a.linkEasing = 'linear';
  const doc = { ...document, advancedContent: first.after };
  const changes = [
    { action: 'remove' as const, path: ['zoom', 'regions', '@b'] },
    { action: 'remove' as const, path: ['zoom', 'regions', 1] },
    { action: 'set' as const, path: ['zoom', 'regions'], value: [a] },
    { action: 'set' as const, path: ['zoom', 'regions'], value: [{ ...a, id: 'replacement' }] },
    { action: 'set' as const, path: ['zoom'], value: { enabled: true, regions: [unlinked] } },
  ];
  for (const change of changes) {
    const op = { type: 'track.patch' as const, changes: [JSON.parse(JSON.stringify(change))] };
    expect(() => planReviewBatch(doc, 12, [op])).toThrow('focus-has-links');
    const issues: Parameters<typeof planReviewBatch>[3] = [];
    const preview = planReviewBatch(doc, 12, [op], issues);
    expect(issues).toMatchObject([{ index: 0, code: 'focus-has-links' }]);
    expect(preview.after).toBe(first.after);
  }
  a.linkTo = 'absent';
  const other = planReviewBatch(doc, 12, [
    { type: 'track.patch', changes: [{ action: 'set', path: ['zoom', 'enabled'], value: false }] },
  ]);
  expect(other.after.zoom.regions[0]?.linkTo).toBe('absent');
});

it('inserts a live crop and screen motion as one editable shape', () => {
  const shot = {
    type: 'shape.create',
    start: 1,
    end: 3,
    timeDomain: 'result',
    source: { x: 0.1, y: 0.3, width: 0.7, height: 0.12 },
    values: { y: 0.2 },
    keys: [{ at: 0, property: 'sourceY', value: 0.32 }],
  } as const;
  const { after } = planReviewBatch(document, 10, [{ ...shot, keys: [...shot.keys] }]);
  expect(after.annotationEffects?.shapeClips?.[0]).toMatchObject({
    sourceY: 0.3,
    y: 0.2,
    width: 0.7,
    shadow: 0.3,
    keys: { sourceY: [{ at: 0, value: 0.32 }] },
  });
  expect(() =>
    planReviewBatch(document, 10, [
      { ...shot, keys: [...shot.keys], source: { ...shot.source, x: 0.4 } },
    ])
  ).toThrow('invalid-shape');
});

it('links three zooms by ref or address without mutating the document', () => {
  const first = planReviewBatch(document, 12, [
    { ...focus, ref: 'one' },
    { ...focus, start: 5, end: 6, ref: 'two', connect: { from: '$one' } },
  ]);
  const [one, two] = first.after.zoom.regions;
  expect(one).toMatchObject({ linkTo: two!.id, linkEasing: 'ease-in-out' });
  const second = planReviewBatch({ ...document, advancedContent: first.after }, 12, [
    { ...focus, start: 7, end: 8, connect: { from: 'zoom/regions/@' + two!.id, easing: 'linear' } },
  ]);
  expect(second.after.zoom.regions[1]).toMatchObject({
    linkTo: second.after.zoom.regions[2]!.id,
    linkEasing: 'linear',
  });
  expect(two).not.toHaveProperty('linkTo');
  expect(document.advancedContent.zoom.regions).toHaveLength(0);
});
it('does not admit adjacency without a gap, reverse time, missing names or a jump over another focus', () => {
  const first = { ...focus, ref: 'one' };
  const next = { ...focus, start: 6, end: 7, connect: { from: '$one' } };
  for (const target of [
    { ...next, start: 4 },
    { ...next, start: 0, end: 1 },
  ]) {
    expect(() => planReviewBatch(document, 12, [first, target])).toThrow('invalid-focus-gap');
  }
  expect(() => planReviewBatch(document, 12, [next])).toThrow('missing-ref');
  expect(() =>
    planReviewBatch(document, 12, [first, { ...focus, start: 4.5, end: 5.5 }, next])
  ).toThrow('invalid-focus-gap');
  expect(() =>
    planReviewBatch(document, 12, [first, next, { ...next, start: 7.5, end: 8 }])
  ).toThrow('focus-already-linked');
  const issues: Parameters<typeof planReviewBatch>[3] = [];
  const preview = planReviewBatch(document, 12, [first, { ...next, start: 4 }], issues);
  expect(issues).toMatchObject([
    { index: 1, path: ['connect', 'from'], code: 'invalid-focus-gap' },
  ]);
  expect(preview.after.zoom.regions).toHaveLength(1);
});

it('places a manual 3D focus over a zoom and reserves the connecting gap', () => {
  const first = {
    type: 'spatial.create' as const,
    timeDomain: 'source' as const,
    start: 4,
    end: 8,
    ref: 'left',
    perspective: { rotateY: -10 },
    depthOfField: { mode: 'area' as const, x: 0.4 },
  };
  const second = {
    ...first,
    start: 9,
    end: 11,
    ref: 'right',
    connect: { from: '$left' },
    perspective: { rotateY: 15 },
  };
  const batch = planReviewBatch(document, 12, [focus, first, second]);
  const pair = batch.after.zoom.regions.filter((r) => r.effect === '3d');
  expect(pair[0]).toMatchObject({
    start: 2,
    end: 4,
    linkTo: pair[1]!.id,
    depthOfField: { mode: 'area', enabled: true, x: 0.4 },
    perspective: { rotateY: -10, enabled: true },
  });
  expect(pair[1]).toMatchObject({ start: 5, end: 7 });
  expect(batch.after.zoom.regions).toHaveLength(3);
  const doc = { ...document, advancedContent: batch.after };
  expect(() => planReviewBatch(doc, 12, [{ ...first, start: 8, end: 9 }])).toThrow(
    'spatial-overlap'
  );
  expect(() => planReviewBatch(doc, 12, [{ ...first, start: 1, end: 6 }])).toThrow(
    'spatial-overlap'
  );
  expect(() => planReviewBatch(document, 12, [{ ...focus, ref: 'left' }, second])).toThrow(
    'invalid-focus-gap'
  );
});

it.each([2, 5])(
  'protects authored 3D targets and their link at half speed from insertion at %s',
  (start) => {
    const operation = {
      type: 'spatial.create' as const,
      timeDomain: 'result' as const,
      start,
      end: start + 1,
    };
    const doc = {
      ...document,
      edits: [
        {
          id: 'slow',
          kind: 'speed' as const,
          start: 0,
          end: 12,
          requestedStart: 0,
          requestedEnd: 12,
          rate: 0.5 as const,
          audio: 'speed' as const,
        },
      ],
    };
    const content = planReviewBatch(doc, 12, [
      { ...operation, start: 4, end: 6 },
      { ...operation, start: 8, end: 10, ref: 'a' },
      { ...operation, start: 12, end: 14, connect: { from: '$a' } },
    ]).after;
    for (const region of content.zoom.regions) {
      delete region.timeDomain;
      region.sourceAnchor = { start: region.start / 2, end: region.end / 2 };
    }
    if (start === 5) content.zoom.regions.shift();
    expect(() => planReviewBatch({ ...doc, advancedContent: content }, 12, [operation])).toThrow(
      'spatial-overlap'
    );
  }
);

it('links virtual camera targets and rejects conflicting optics', () => {
  const left = {
    type: 'spatial.create' as const,
    timeDomain: 'source' as const,
    start: 4,
    end: 8,
    ref: 'left',
    camera: { x: 0.25, blur: 0.4 },
  };
  const right = {
    ...left,
    start: 9,
    end: 11,
    ref: 'right',
    connect: { from: '$left' },
    camera: { targetX: 0.75 },
  };
  const [a, b] = planReviewBatch(document, 12, [left, right]).after.zoom.regions;
  expect(a).toMatchObject({ linkTo: b!.id, perspective: { camera: { blur: 0.4 } } });
  expect(positionForPose(a!.perspective!).x).toBeCloseTo(0.25, 12);
  expect(positionForPose(a!.perspective!).z).toBeCloseTo(1, 12);
  expect(b).toMatchObject({ perspective: { camera: { targetX: 0.75 } } });
  expect(() => planReviewBatch(document, 12, [{ ...left, perspective: { rotateX: 1 } }])).toThrow(
    'conflicting-camera-position'
  );
  expect(() => planReviewBatch(document, 12, [{ ...left, camera: { z: 0 } }])).toThrow(
    'invalid-spatial'
  );
});

it('accepts orbit with optics and still validates its range before committing a track patch', () => {
  const shot = planReviewBatch(document, 12, [
    { type: 'spatial.create', timeDomain: 'result', start: 1, end: 3, camera: {} },
  ]);
  const doc = { ...document, advancedContent: shot.after };
  const patch = {
    type: 'track.patch' as const,
    changes: [
      {
        action: 'set' as const,
        path: ['zoom', 'regions', 0, 'cursorComposition'],
        value: { mode: 'orbit', amount: 0, smoothness: 0.6 },
      },
    ],
  };
  expect(planReviewBatch(doc, 12, [patch]).after.zoom.regions[0]?.cursorComposition?.mode).toBe(
    'orbit'
  );
  patch.changes[0]!.value.amount = 2;
  expect(() => planReviewBatch(doc, 12, [patch])).toThrow('invalid-track');
  expect(doc.advancedContent.zoom.regions[0]?.cursorComposition?.mode).toBe('off');
});

it('applies a camera preset as ordinary focus keys without storing the preset', () => {
  const move = {
    type: 'spatial.create' as const,
    timeDomain: 'result' as const,
    start: 1,
    end: 4,
    preset: 'detail' as const,
  };
  const region = planReviewBatch(document, 12, [move]).after.zoom.regions[0]!;
  expect(region.keys).toMatchObject([
    { family: '3d', at: 0.2, transition: 'ease-in-out' },
    { family: '3d', at: 0.8, perspective: { camera: { fov: 39 } } },
  ]);
  expect(region).not.toHaveProperty('preset');
  const angled = planReviewBatch(document, 12, [{ ...move, perspective: { rotateX: 2 } }]);
  expect(angled.after.zoom.regions[0]?.keys).toMatchObject([
    { perspective: { rotateX: 2 } },
    { perspective: { rotateX: 2 } },
  ]);
  const id = 'zoom/regions/@' + angled.after.zoom.regions[0]!.id;
  const sampled = inspectReviewObjects({ ...document, advancedContent: angled.after }, id, 3.8, 12);
  expect(sampled).toMatchObject({
    properties: expect.arrayContaining([
      expect.objectContaining({
        path: ['perspective', 'camera', 'fov'],
        computed: 39,
        animation: 'focus-key',
      }),
      expect.objectContaining({ path: ['perspective', 'rotateX'], computed: 2, unit: 'degrees' }),
    ]),
  });
  expect(
    planReviewBatch(document, 12, [{ ...move, depthOfField: {} }]).after.zoom.regions[0]
      ?.depthOfField?.enabled
  ).toBe(true);
});

it('edits one spatial pose through XYZ or angles and refuses conflicting changes before commit', () => {
  const shot = planReviewBatch(document, 12, [
    {
      type: 'spatial.create',
      timeDomain: 'result',
      start: 1,
      end: 3,
      perspective: { rotateY: 12, rotateZ: 18 },
      camera: { targetX: 0.3, fov: 48, focusDistance: 1.2 },
    },
  ]);
  const doc = { ...document, advancedContent: shot.after };
  const id = 'zoom/regions/@' + shot.after.zoom.regions[0]!.id;
  const position = {
    type: 'object.edit' as const,
    action: 'update' as const,
    id,
    changes: [{ path: ['perspective', 'position', 'x'], action: 'set' as const, value: 0.2 }],
  };
  const issues: import('@sniptale/runtime-contracts/video/editing').EditingBatchIssue[] = [];
  const invalid = {
    ...position,
    changes: [
      ...position.changes,
      { path: ['perspective', 'rotateY'], action: 'set' as const, value: 5 },
    ],
  };
  planReviewBatch(doc, 12, [invalid], issues);
  expect(issues).toMatchObject([{ code: 'conflicting-camera-position', path: ['changes'] }]);
  expect(() => planReviewBatch(doc, 12, [invalid])).toThrow('conflicting-camera-position');
  const moved = planReviewBatch(doc, 12, [position]);
  const pose = moved.after.zoom.regions[0]!.perspective!;
  expect(positionForPose(pose).x).toBeCloseTo(0.2, 10);
  expect(pose).toMatchObject({
    rotateZ: 18,
    camera: { targetX: 0.3, fov: 48, focusDistance: 1.2 },
  });
  expect(doc.advancedContent.zoom.regions[0]?.perspective?.rotateY).toBe(12);
  expect(inspectReviewObjects({ ...doc, advancedContent: moved.after }, id, 2, 12)).toMatchObject({
    properties: expect.arrayContaining([
      expect.objectContaining({
        path: ['perspective', 'position', 'x'],
        unit: 'diagonal',
        computed: expect.closeTo(0.2, 8),
      }),
    ]),
  });
});

it('binds by batch reference, preserves screen pose on reparent and unlinks on deletion', () => {
  const range = { start: 0, end: 4, timeDomain: 'result' as const };
  const shape = {
    type: 'shape.create' as const,
    ...range,
    ref: 'row',
    keys: [
      { property: 'x' as const, at: 0, value: 0 },
      { property: 'x' as const, at: 4, value: 0.4 },
    ],
  };
  const text = {
    type: 'title.create' as const,
    ...range,
    ref: 'label',
    text: 'Row',
    box: { x: 0.1, y: 0.2, width: 0.25, height: 0.1 },
    parent: { id: '$row', at: 0 },
  };
  const bind = { type: 'titles.style' as const, ids: ['$label'], parent: { id: '$other', at: 2 } };
  const size = () => ({ width: 1920, height: 1080 });
  const operations = [shape, text, { ...shape, ref: 'other' }, bind];
  const { after } = planReviewBatch(document, 12, operations, undefined, undefined, size);
  const title = after.annotationEffects!.textClips![0]!;
  expect(title.parent?.id).toBe(after.annotationEffects!.shapeClips![1]!.id);
  expect(title.transform.x).toBeCloseTo(0.3, 8);
  const detached = planReviewBatch(
    document,
    12,
    [...operations, { ...bind, parent: { id: null, at: 3 } }],
    undefined,
    undefined,
    size
  );
  expect(detached.after.annotationEffects?.textClips?.[0]?.transform.x).toBeCloseTo(0.4, 8);
  expect(detached.after.annotationEffects?.textClips?.[0]?.parent).toBeUndefined();
  expect(detached.after.annotationEffects?.textClips?.[0]?.clipToBox).toBe(true);
  const deletion = { type: 'object.edit' as const, action: 'delete' as const, id: '$row' };
  expect(() => planReviewBatch(document, 12, [shape, text, deletion])).toThrow('shape-has-titles');
  const bound = planReviewBatch(document, 12, [shape, text]).after;
  const doc = { ...document, advancedContent: bound };
  const lane = bound.annotationEffects!;
  const row = lane.shapeClips![0]!;
  const { parent: _parent, ...free } = lane.textClips![0]!;
  for (const change of [
    { action: 'remove', path: ['annotationEffects', 'shapeClips', '@' + row.id] },
    { action: 'set', path: ['annotationEffects', 'shapeClips'], value: [] },
    {
      action: 'set',
      path: ['annotationEffects'],
      value: { ...lane, shapeClips: [], textClips: [free] },
    },
  ]) {
    const issues: Parameters<typeof planReviewBatch>[3] = [];
    const preview = planReviewBatch(
      doc,
      12,
      [{ type: 'track.patch', changes: [JSON.parse(JSON.stringify(change))] }],
      issues
    );
    expect(issues).toMatchObject([
      { index: 0, code: 'shape-has-titles', expected: expect.stringContaining('unlink') },
    ]);
    expect(preview.after).toBe(bound);
  }
  expect(lane.textClips![0]!.parent?.id).toBe(row.id);
  const removed = planReviewBatch(document, 12, [
    shape,
    text,
    { ...deletion, onDependents: 'unlink' },
  ]);
  expect(removed.after.annotationEffects?.textClips?.[0]?.parent).toBeUndefined();
  expect(() =>
    planReviewBatch(document, 12, [shape, text, { ...bind, parent: { id: '$label', at: 1 } }])
  ).toThrow('missing-active-shape');
  expect(() =>
    planReviewBatch(document, 12, [shape, { ...text, parent: { id: '$row', at: 6 } }])
  ).toThrow('inactive-title');
});

it('reuses a shape and its attached titles as one independent group across speed boundaries', () => {
  const shape = {
    type: 'shape.create' as const,
    ref: 'plate',
    start: 0,
    end: 3,
    timeDomain: 'result' as const,
    keys: [
      { property: 'x' as const, at: 0, value: 0 },
      { property: 'x' as const, at: 3, value: 0.4 },
    ],
  };
  const label = {
    type: 'title.create' as const,
    ref: 'label',
    text: 'Row',
    start: 0.5,
    end: 2.5,
    timeDomain: 'result' as const,
    parent: { id: '$plate', at: 1 },
  };
  const source = [
    shape,
    label,
    { ...label, ref: 'sub', text: 'Sub' },
    { ...label, ref: 'free', parent: undefined },
  ];
  const copy = {
    type: 'object.edit' as const,
    id: '$plate',
    action: 'duplicate' as const,
    ref: 'copy',
    group: { at: 4, titles: [{ id: '$label', text: 'Next' }] },
  };
  const { after } = planReviewBatch(document, 12, [...source, copy]);
  const lane = after.annotationEffects!;
  const [first, second] = lane.shapeClips!;
  expect(second).toMatchObject({ start: 4, end: 7 });
  expect(second!.keys!.x![0]!.id).not.toBe(first!.keys!.x![0]!.id);
  expect(lane.textClips!.map((c) => c.text)).toEqual(['Row', 'Sub', 'Row', 'Next', 'Sub']);
  expect(
    lane
      .textClips!.slice(3)
      .every((c) => c.parent?.id === second!.id && c.start === 4.5 && c.end === 6.5)
  ).toBe(true);
  expect(new Set(lane.textClips!.map((c) => c.id)).size).toBe(5);
  for (const group of [
    { at: 6 },
    { at: 3, titles: [{ id: '$free', text: 'X' }] },
    { at: 3, titles: [...copy.group.titles, ...copy.group.titles] },
  ]) {
    expect(() => planReviewBatch(document, 12, [...source, { ...copy, group }])).toThrow();
  }

  const live = { ...shape, source: { x: 0.1, y: 0.3, width: 0.7, height: 0.12 } };
  expect(() => planReviewBatch(document, 12, [live, label, { ...copy, group: { at: 2 } }])).toThrow(
    'group-live-overlap'
  );
  expect(() =>
    planReviewBatch(document, 12, [live, label, { ...copy, group: { at: 3 } }])
  ).not.toThrow();
});

it('preserves area focus on both preset keys', () => {
  const shot = planReviewBatch(document, 12, [
    {
      type: 'spatial.create',
      timeDomain: 'result',
      start: 1,
      end: 3,
      preset: 'shift',
      depthOfField: { mode: 'area', strength: 0.8 },
    },
  ]).after.zoom.regions[0]!;
  expect(shot.keys).toMatchObject([0, 1].map(() => ({ depthOfField: shot.depthOfField })));
});

it('refuses competing blur controls in one object edit before writing', () => {
  const shot = planReviewBatch(document, 12, [
    {
      type: 'spatial.create',
      timeDomain: 'result',
      start: 1,
      end: 3,
      depthOfField: { mode: 'area' },
    },
  ]);
  const doc = { ...document, advancedContent: shot.after };
  const id = 'zoom/regions/@' + shot.after.zoom.regions[0]!.id;
  const issues: import('@sniptale/runtime-contracts/video/editing').EditingBatchIssue[] = [];
  planReviewBatch(
    doc,
    12,
    [
      {
        type: 'object.edit',
        action: 'update',
        id,
        changes: [
          { action: 'set', path: ['perspective', 'camera', 'blur'], value: 0.5 },
          { action: 'set', path: ['depthOfField', 'strength'], value: 0.6 },
        ],
      },
    ],
    issues
  );
  expect(issues).toMatchObject([{ code: 'conflicting-camera-focus', path: ['changes'] }]);
  expect(doc.advancedContent.zoom.regions[0]?.perspective?.camera?.blur).toBe(0);
});

it('rejects competing focus edits through a key, its parents and the raw track', () => {
  const shot = planReviewBatch(document, 12, [
    {
      type: 'spatial.create',
      timeDomain: 'result',
      start: 1,
      end: 3,
      preset: 'shift',
      depthOfField: { mode: 'area', strength: 0.8 },
    },
  ]).after;
  const region = shot.zoom.regions[0]!;
  const key = region.keys![0]!;
  if (key.family !== '3d') throw Error('missing-key');
  const doc = { ...document, advancedContent: shot };
  const id = 'zoom/regions/@' + region.id;
  const changes = (path: (string | number)[]) => [
    { action: 'set' as const, path: [...path, 'perspective', 'camera', 'blur'], value: 0.5 },
    { action: 'set' as const, path: [...path, 'depthOfField', 'strength'], value: 0.6 },
  ];
  const edit = { type: 'object.edit' as const, action: 'update' as const };
  for (const op of [
    { ...edit, id, changes: changes(['keys', 0]) },
    { ...edit, id: id + '/keys/@' + key.id, changes: changes([]) },
    { ...edit, id: 'zoom', changes: changes(['regions', '@' + region.id, 'keys', '@' + key.id]) },
    { type: 'track.patch' as const, changes: changes(['zoom', 'regions', 0, 'keys', 0]) },
  ]) {
    const issues: import('@sniptale/runtime-contracts/video/editing').EditingBatchIssue[] = [];
    planReviewBatch(doc, 12, [op], issues);
    expect(issues).toMatchObject([{ code: 'conflicting-camera-focus', path: ['changes'] }]);
  }
  expect(key.perspective.camera?.blur).toBe(0);
  key.perspective.camera!.blur = 0.4;
  const duplicate = { type: 'object.edit' as const, action: 'duplicate' as const, id };
  const copy = planReviewBatch(doc, 12, [duplicate]).after.zoom.regions[1]!;
  expect(copy.id).not.toBe(region.id);
  expect(copy.keys![0]?.id).not.toBe(key.id);
  expect(copy.keys![0]).toMatchObject({
    perspective: { camera: { blur: 0.4 } },
    depthOfField: { enabled: true },
  });
  expect(() => planReviewBatch(doc, 12, [{ ...duplicate, changes: changes(['keys', 0]) }])).toThrow(
    'conflicting-camera-focus'
  );
  const cloneKey = {
    ...duplicate,
    id: id + '/keys/@' + region.keys![1]!.id,
    changes: [{ action: 'set' as const, path: ['at'], value: 0.95 }],
  };
  const last = region.keys![1]!;
  if (last.family !== '3d') throw Error('missing-key');
  last.perspective.camera!.blur = 0.3;
  const appended = planReviewBatch(doc, 12, [cloneKey]).after.zoom.regions[0]!.keys!;
  expect(appended[2]).toMatchObject({ at: 0.95, perspective: { camera: { blur: 0.3 } } });

  const changed = planReviewBatch(doc, 12, [
    {
      ...edit,
      id,
      changes: [{ action: 'set', path: ['keys', 0, 'perspective', 'rotateZ'], value: 10 }],
    },
  ]);
  expect(changed.after.zoom.regions[0]?.keys?.[0]).toMatchObject({
    perspective: { rotateZ: 10, camera: { blur: 0.4 } },
  });
});

it('keeps bounded rows independently editable and refuses ambiguous clip geometry', () => {
  const title = {
    type: 'title.create' as const,
    ref: 'label',
    text: 'Row',
    start: 0,
    end: 1,
    timeDomain: 'result' as const,
    clipToBox: true as const,
  };
  const box = { x: 0.1, y: 0.2, width: 0.4, height: 0.1 };
  const { after } = planReviewBatch(document, 10, [{ ...title, box }]);
  expect(after.annotationEffects?.textClips?.[0]).toMatchObject({
    clipToBox: true,
    transform: box,
  });
  expect(() => planReviewBatch(document, 10, [title])).toThrow('invalid-box');
  expect(() =>
    planReviewBatch(document, 10, [{ ...title, box, parent: { id: null, at: 0.1 } }])
  ).toThrow('invalid-box');
});
