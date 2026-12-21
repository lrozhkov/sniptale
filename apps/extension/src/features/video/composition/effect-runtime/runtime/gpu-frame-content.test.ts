import { readFileSync } from 'node:fs';
import type { AnimationTemplate } from '@sniptale/runtime-contracts/animation-template';
import { expect, it } from 'vitest';
import { parseRuntimeAnimationDocument } from '../../../../../contracts/effect-runtime/animation';
import { createEffectRuntimeGpuContentKey, shapeFrameCoverage } from './gpu-frame-content';

function fixture(name = 'callout'): AnimationTemplate {
  const document = parseRuntimeAnimationDocument(
    JSON.parse(
      readFileSync(
        name === 'callout'
          ? 'apps/extension/src/features/video/project/effect-bundle/fixtures/retained/callout.sniptale-animation.json'
          : `apps/extension/public/video-effects/animations/${name}.sniptale-animation.json`,
        'utf8'
      )
    )
  );
  if (!document) throw new Error('Fixture must be an admitted animation');
  return document;
}
const opacity = (times = [0, 8, 80, 89], values = [0, 100, 100, 0]) => ({
  a: 1,
  k: times.map((t, index) => ({ t, s: [values[index]] })),
});
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
function parent(document: AnimationTemplate): Record<string, unknown> {
  const value = document.animation.layers[0];
  if (!isRecord(value)) throw new Error('Expected layer');
  return value;
}
function transform(document: AnimationTemplate): Record<string, unknown> {
  const value = parent(document)['ks'];
  if (!isRecord(value)) throw new Error('Expected transform');
  return value;
}

it('retains actual entrance and exit frames in the retained opacity-only callout', () => {
  const key = createEffectRuntimeGpuContentKey(fixture());
  expect([0, 1, 7, 8, 9, 30, 75, 79, 80, 81, 89].map(key)).toEqual([
    0, 1, 7, 8, 8, 8, 8, 8, 80, 81, 89,
  ]);
});

it.each(['arrow', 'lower-third'])(
  'keeps distinct canonical frames for the authored motion in %s',
  (name) => {
    const key = createEffectRuntimeGpuContentKey(fixture(name));
    const frames = [0, 1, 7, 8, 9, 30, 75, 79, 80, 81, 89];
    expect(frames.map(key)).toEqual(frames);
  }
);

it.each(['title', 'chapters'])(
  'reuses the settled %s pixels and keeps samples where the animation moves',
  (name) => {
    const key = createEffectRuntimeGpuContentKey(fixture(name));
    expect([40, 55, 80, 110, 131].map(key)).toEqual([39, 39, 39, 39, 39]);
    const moving = [11, 12, 21, 22, 132, 133, 134, 135];
    expect(moving.map(key)).toEqual(moving);
  }
);

it('keeps new vector motion inside a title hold visible', () => {
  const document = fixture('title');
  const layer = document.animation.layers[1];
  if (!isRecord(layer) || !isRecord(layer['ks']) || !isRecord(layer['ks']['p']))
    throw new Error('Expected title translation');
  const position = layer['ks']['p'];
  if (!Array.isArray(position['k'])) throw new Error('Expected position keyframes');
  position['k'].splice(
    -1,
    1,
    { t: 75, s: [320, 118], e: [322, 120] },
    { t: 95, s: [322, 120], e: [322, 120] },
    { t: 150, s: [322, 120] }
  );
  const key = createEffectRuntimeGpuContentKey(document);
  expect([46, 60, 80, 81, 96, 100].map(key)).toEqual([39, 39, 80, 81, 95, 95]);
});

it.each(['randomized text', 'subtractive mask', 'spatial tangents'] as const)(
  'keeps per-frame title identity for unsupported %s',
  (mode) => {
    const document = fixture('title');
    const layer = document.animation.layers[1];
    if (!isRecord(layer)) throw new Error('Expected title layer');
    if (mode === 'randomized text') {
      const text = layer['t'];
      if (!isRecord(text) || !Array.isArray(text['a'])) throw new Error('Expected title selectors');
      const animator: unknown = text['a'][0];
      if (!isRecord(animator) || !isRecord(animator['s']))
        throw new Error('Expected text selector');
      animator['s']['rn'] = 1;
    } else if (mode === 'subtractive mask') {
      const masks = layer['masksProperties'];
      if (!Array.isArray(masks) || !isRecord(masks[0])) throw new Error('Expected title mask');
      masks[0]['mode'] = 's';
    } else {
      const transform = layer['ks'];
      if (!isRecord(transform) || !isRecord(transform['p']) || !Array.isArray(transform['p']['k']))
        throw new Error('Expected position keyframes');
      const position: unknown = transform['p']['k'][0];
      if (!isRecord(position)) throw new Error('Expected position key');
      position['to'] = [10, 0];
    }
    const key = createEffectRuntimeGpuContentKey(document);
    const frames = [40, 55, 80, 110, 131];
    expect(frames.map(key)).toEqual(frames);
  }
);

it('keeps canonical frames when the renderer generates an arrow draw animation', () => {
  const document = fixture('arrow');
  const indices = new Set([1, 2, 3, 4, 90]);
  document.animation.layers = document.animation.layers.filter(
    (layer): layer is Record<string, unknown> =>
      isRecord(layer) && typeof layer['ind'] === 'number' && indices.has(layer['ind'])
  );
  for (const layer of document.animation.layers) {
    if (!isRecord(layer) || !isRecord(layer['ks'])) throw new Error('Expected arrow transform');
    delete layer['td'];
    delete layer['tt'];
    delete layer['tp'];
    if (layer['ty'] === 4) layer['ks']['o'] = { a: 0, k: 100 };
  }
  document.bindings = document.bindings.filter(({ slot }) =>
    ['wholeOpacity', 'accent'].includes(slot)
  );
  const slots = document.animation['slots'];
  if (!isRecord(slots)) throw new Error('Expected arrow slots');
  delete slots['title'];
  transform(document)['p'] = {
    a: 1,
    k: [
      { t: 0, s: [0, 0] },
      { t: 150, s: [0, 0] },
    ],
  };
  const admitted = parseRuntimeAnimationDocument(document);
  if (!admitted?.objectLayout?.arrow?.motion) throw new Error('Expected accepted arrow motion');
  const frames = [0, 6, 10, 20, 130, 134];
  expect(frames.map(createEffectRuntimeGpuContentKey(admitted))).toEqual(frames);
});

it('bounds eager mask analysis for a valid title with many additive masks', () => {
  const document = fixture('title');
  const layer = document.animation.layers[1];
  if (!isRecord(layer) || !Array.isArray(layer['masksProperties']))
    throw new Error('Expected title masks');
  const mask: unknown = layer['masksProperties'][0];
  if (!isRecord(mask) || !isRecord(mask['pt']) || !Array.isArray(mask['pt']['k']))
    throw new Error('Expected animated mask path');
  const terminal: unknown = mask['pt']['k'].at(-1);
  if (!isRecord(terminal)) throw new Error('Expected terminal mask path');
  mask['pt']['k'] = [
    { t: 0, s: structuredClone(terminal['s']) },
    { t: 150, s: structuredClone(terminal['s']) },
  ];
  layer['masksProperties'] = Array.from({ length: 33 }, () => structuredClone(mask));
  const admitted = parseRuntimeAnimationDocument(document);
  if (!admitted) throw new Error('Expected an accepted title');
  const frames = [39, 45, 95, 131];
  expect(frames.map(createEffectRuntimeGpuContentKey(admitted))).toEqual(frames);
});

it('intersects opacity holds across parent and child without extending their bounds', () => {
  const document = fixture();
  transform(document)['o'] = opacity([0, 20, 70, 89]);
  const key = createEffectRuntimeGpuContentKey(document);
  expect([8, 19, 20, 21, 69, 70, 79].map(key)).toEqual([8, 19, 20, 20, 20, 70, 79]);
});

it('keeps distinct adjacent holds separate and supports explicit hold keyframes', () => {
  const document = fixture();
  document.animation.layers = [parent(document)];
  transform(document)['o'] = {
    a: 1,
    k: [
      { t: 0, s: [20], h: 1 },
      { t: 8, s: [40], h: 1 },
      { t: 80, s: [100] },
      { t: 89, s: [0] },
    ],
  };
  const key = createEffectRuntimeGpuContentKey(document);
  expect([0, 7, 8, 9, 79, 80, 81].map(key)).toEqual([0, 0, 8, 8, 8, 80, 81]);
});

it.each([
  [
    'root feature',
    (d: AnimationTemplate) => {
      d.animation['timeRemapping'] = {};
    },
  ],
  [
    'precomposition',
    (d: AnimationTemplate) => {
      d.animation['assets'] = [{ id: 'nested', layers: [] }];
    },
  ],
  [
    'glyph animation',
    (d: AnimationTemplate) => {
      d.animation['chars'] = [];
    },
  ],
  [
    '3D',
    (d: AnimationTemplate) => {
      parent(d)['ddd'] = 1;
    },
  ],
  [
    'time remap',
    (d: AnimationTemplate) => {
      parent(d)['tm'] = { a: 0, k: 0 };
    },
  ],
  [
    'stretch',
    (d: AnimationTemplate) => {
      parent(d)['sr'] = 2;
    },
  ],
  [
    'offset',
    (d: AnimationTemplate) => {
      parent(d)['st'] = 4;
    },
  ],
  [
    'visibility',
    (d: AnimationTemplate) => {
      parent(d)['op'] = 20;
    },
  ],
  [
    'auto orientation',
    (d: AnimationTemplate) => {
      parent(d)['ao'] = 1;
    },
  ],
  [
    'effects',
    (d: AnimationTemplate) => {
      parent(d)['ef'] = [];
    },
  ],
  [
    'animated position',
    (d: AnimationTemplate) => {
      transform(d)['p'] = opacity();
    },
  ],
  [
    'unknown animated marker',
    (d: AnimationTemplate) => {
      transform(d)['o'] = { k: opacity().k };
    },
  ],
  [
    'unordered keys',
    (d: AnimationTemplate) => {
      transform(d)['o'] = opacity([0, 8, 8, 89]);
    },
  ],
  [
    'fractional keys',
    (d: AnimationTemplate) => {
      transform(d)['o'] = opacity([0, 8.5, 80, 89]);
    },
  ],
  [
    'different endpoints',
    (d: AnimationTemplate) => {
      transform(d)['o'] = {
        a: 1,
        k: [
          { t: 0, s: [0] },
          { t: 8, s: [100], e: [80] },
          { t: 80, s: [100] },
          { t: 89, s: [0] },
        ],
      };
    },
  ],
  [
    'procedural shape',
    (d: AnimationTemplate) => {
      parent(d)['shapes'] = [{ ty: 'rp' }];
    },
  ],
  [
    'parent cycle',
    (d: AnimationTemplate) => {
      parent(d)['parent'] = 2;
    },
  ],
  [
    'missing parent',
    (d: AnimationTemplate) => {
      parent(d)['parent'] = 999;
    },
  ],
  [
    'duplicate identity',
    (d: AnimationTemplate) => {
      d.animation.layers.push(parent(d));
    },
  ],
  [
    'layer budget',
    (d: AnimationTemplate) => {
      d.animation.layers = Array(129).fill(parent(d));
    },
  ],
  [
    'node budget',
    (d: AnimationTemplate) => {
      d.animation['fonts'] = Array(4097).fill(0);
    },
  ],
  [
    'keyframe budget',
    (d: AnimationTemplate) => {
      transform(d)['o'] = opacity(
        Array.from({ length: 257 }, (_, i) => i),
        Array(257).fill(100)
      );
    },
  ],
  [
    'animated resource',
    (d: AnimationTemplate) => {
      const r = d.resources[0];
      if (r) r.mimeType = 'image/webp';
    },
  ],
])('uses canonical frames for %s without rejecting the document', (_name, change) => {
  const document = fixture();
  change(document);
  const key = createEffectRuntimeGpuContentKey(document);
  expect([7, 8, 9, 30, 79, 80].map(key)).toEqual([7, 8, 9, 30, 79, 80]);
});

it('does not reuse static-looking text with multiple documents or text animators', () => {
  for (const change of ['documents', 'animators']) {
    const document = fixture();
    parent(document)['t'] =
      change === 'animators'
        ? { a: [{}] }
        : {
            d: {
              k: [
                { t: 0, s: { t: 'A' } },
                { t: 30, s: { t: 'B' } },
              ],
            },
          };
    expect(createEffectRuntimeGpuContentKey(document)(30)).toBe(30);
  }
});

it('uses the union of simple shape lifetimes and falls back on uncertain timing', () => {
  const shape = { ty: 4, ip: 6, op: 10, st: 0, sr: 1 };
  const animation = {
    w: 100,
    h: 100,
    fr: 30,
    ip: 0,
    op: 12,
    layers: [shape, { ...shape, ip: 2, op: 7 }],
  };
  const document = { ...fixture(), animation, controls: [], bindings: [], resources: [] };
  delete document.objectLayout;
  const covered = shapeFrameCoverage(document);
  expect([1, 2, 6, 9, 10].map((frame) => covered?.(frame))).toEqual([
    false,
    true,
    true,
    true,
    false,
  ]);
  for (const edit of [{ ty: 0 }, { st: 1 }, { sr: 2 }, { ip: 1.5 }, { op: 14 }, { tm: {} }]) {
    expect(
      shapeFrameCoverage({
        ...document,
        animation: { ...animation, layers: [shape, { ...shape, ...edit }] },
      })
    ).toBeUndefined();
  }
});
