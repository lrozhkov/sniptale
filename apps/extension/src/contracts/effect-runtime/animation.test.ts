import { effectRuntimeFrameIndex } from './animation';
import { expect, it } from 'vitest';
import { resolveAnimationObjectRenderBounds } from '@sniptale/runtime-contracts/animation-template';
import {
  animationRuntimeDuration,
  animationRuntimeFrameIndex,
  parseRuntimeAnimationDocument,
  parseRuntimeAnimationFrame,
  resolveRuntimeAnimationSceneScale,
  verifyRuntimeAnimationSource,
  readVerifiedRuntimeAnimationSource,
  readVerifiedRuntimeAnimationSourceProof,
} from './animation';

function template() {
  const document = parseRuntimeAnimationDocument({
    format: 'sniptale-animation',
    version: 1,
    id: 'runtime-proof',
    label: { en: 'Proof' },
    controls: [],
    bindings: [],
    resources: [],
    animation: { v: '5.12.2', w: 320, h: 180, fr: 30, ip: 30, op: 90, layers: [], assets: [] },
  });
  if (!document) throw new Error('Invalid fixture.');
  return document;
}
function frame() {
  return {
    width: 320,
    height: 180,
    inputFrames: {},
    controls: {},
    duration: 2,
    time: 0.5,
    progress: 0.25,
    fps: 60,
    frameIndex: 30,
  };
}
async function digest(source: string) {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source))),
    (value) => value.toString(16).padStart(2, '0')
  ).join('');
}
it('derives local duration from nonzero in-point and preserves the checked source', () => {
  const document = template();
  expect(animationRuntimeDuration(document)).toBe(2);
  expect(parseRuntimeAnimationFrame(frame(), document)).toMatchObject({
    timing: { time: 0.5, duration: 2, progress: 0.25 },
  });
  expect(document.animation.ip).toBe(30);
});
it.each([
  { duration: 3 },
  { time: -1 },
  { time: 2.1 },
  { progress: 0.2 },
  { fps: 241 },
  { frameIndex: 0.5 },
  { controls: { foreign: 1 } },
  { width: 319 },
  { inputFrames: { source: {} } },
  { sceneScale: undefined },
  { sceneScale: null },
  { sceneScale: 1 },
  { sceneScale: '1' },
  { sceneScale: [] },
  { sceneScale: {} },
  { sceneScale: { x: 1 } },
  { sceneScale: { y: 1 } },
  { sceneScale: { x: 1, y: 1, z: 1 } },
  { sceneScale: { x: 0, y: 1 } },
  { sceneScale: { x: -1, y: 1 } },
  { sceneScale: { x: NaN, y: 1 } },
  { sceneScale: { x: Infinity, y: 1 } },
  { sceneScale: { x: 1, y: -Infinity } },
  { sceneScale: { x: '1', y: 1 } },
  { sceneScale: { x: 1 / 8193, y: 1 } },
  { sceneScale: { x: 8193, y: 1 } },
])('rejects inconsistent frame fields %j', (patch) => {
  expect(parseRuntimeAnimationFrame({ ...frame(), ...patch }, template())).toBeNull();
});
it('accepts omitted sceneScale and valid bounded sceneScale axis pairs', () => {
  const document = template();
  const withoutScale = parseRuntimeAnimationFrame(frame(), document);
  expect(withoutScale).not.toBeNull();
  expect('sceneScale' in withoutScale!).toBe(false);
  for (const sceneScale of [
    { x: 1, y: 1 },
    { x: 2, y: 2 },
    { x: 2, y: 0.5 },
    { x: 1 / 8192, y: 8192 },
  ]) {
    expect(parseRuntimeAnimationFrame({ ...frame(), sceneScale }, document)).toMatchObject({
      sceneScale,
    });
  }
});
it('checks the exact source digest and refuses the retired document format', async () => {
  const source = JSON.stringify(template());
  expect(await verifyRuntimeAnimationSource(source, await digest(source))).toEqual(template());
  expect(await verifyRuntimeAnimationSource(source, '0'.repeat(64))).toBeNull();
  const retired = JSON.stringify({ version: 1, kind: 'annotation', duration: 2, graph: {} });
  expect(await verifyRuntimeAnimationSource(retired, await digest(retired))).toBeNull();
});
it('rejects resource digest poisoning even when the complete package digest matches', async () => {
  const document = template();
  document.resources.push({
    path: 'fonts/proof.ttf',
    mimeType: 'font/ttf',
    fontFamily: 'Proof',
    base64: 'AAEAAAECAwQ=',
    byteLength: 8,
    sha256: '0'.repeat(64),
  });
  const source = JSON.stringify(document);
  expect(await verifyRuntimeAnimationSource(source, await digest(source))).toBeNull();
});

it.each([
  { fr: 30, ip: 30, op: 90, time: 0, expected: 0 },
  { fr: 30, ip: 30, op: 90, time: 1 / 30 - Number.EPSILON, expected: 0 },
  { fr: 30, ip: 30, op: 90, time: 1 / 30, expected: 1 },
  { fr: 30, ip: 30, op: 90, time: 2, expected: 59 },
  { fr: 29.97, ip: 120, op: 240, time: 120 / 29.97, expected: 119 },
  { fr: 30, ip: 0.5, op: 60, time: 59.5 / 30, expected: 59 },
])(
  'uses the same relative integer frame at source clock boundaries %j',
  ({ time, expected, ...animation }) => {
    expect(animationRuntimeFrameIndex(animation, time)).toBe(expected);
  }
);

it('stabilizes equivalent composed clocks at integer boundaries without swallowing subframes', () => {
  const frame = 100;
  const time = frame / 30;
  expect(effectRuntimeFrameIndex(time, 30)).toBe(frame);
  expect(effectRuntimeFrameIndex(time - Number.EPSILON * time, 30)).toBe(frame);
  expect(effectRuntimeFrameIndex(time + Number.EPSILON * time, 30)).toBe(frame);
  expect(effectRuntimeFrameIndex(time - 1e-12, 30)).toBe(frame - 1);
  expect(effectRuntimeFrameIndex(time - 0.25 / 30, 30)).toBe(frame - 1);
  expect(effectRuntimeFrameIndex(-1, 30)).toBe(0);
});

it('reuses only exact immutable verified bytes and honors cancellation on cache hits', async () => {
  const source = JSON.stringify(template()),
    sha = await digest(source);
  const first = await verifyRuntimeAnimationSource(source, sha);
  expect(first).not.toBeNull();
  expect(await verifyRuntimeAnimationSource(source, sha)).toBe(first);
  expect(readVerifiedRuntimeAnimationSource(source, sha)).toBe(first);
  expect(Object.isFrozen(first)).toBe(true);
  expect(Object.isFrozen(first!.animation.layers)).toBe(true);
  expect(() => first!.animation.layers.push({})).toThrow();
  const changed = source + ' ';
  expect(readVerifiedRuntimeAnimationSource(changed, sha)).toBeNull();
  expect(await verifyRuntimeAnimationSource(changed, sha)).toBeNull();
  const controller = new AbortController();
  controller.abort();
  await expect(verifyRuntimeAnimationSource(source, sha, controller.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
});

it('caches frozen proof byteLength only for exact verified UTF-16 source and digest', async () => {
  const multibyte = JSON.stringify({
    ...template(),
    id: 'runtime-proof-utf8',
    label: { en: 'Proof Привет 漢字 😀' },
  });
  const multibyteSha = await digest(multibyte);
  expect(readVerifiedRuntimeAnimationSourceProof(multibyte, multibyteSha)).toBeNull();
  const multibyteDoc = await verifyRuntimeAnimationSource(multibyte, multibyteSha);
  const multibyteProof = readVerifiedRuntimeAnimationSourceProof(multibyte, multibyteSha);
  expect(multibyteProof).not.toBeNull();
  expect(Object.isFrozen(multibyteProof)).toBe(true);
  expect(multibyteProof!.document).toBe(multibyteDoc);
  expect(multibyteProof!.byteLength).toBe(new TextEncoder().encode(multibyte).byteLength);
  expect(multibyteProof!.byteLength).toBeGreaterThan(multibyte.length);
  expect(readVerifiedRuntimeAnimationSourceProof(multibyte, multibyteSha)).toBe(multibyteProof);
  expect(readVerifiedRuntimeAnimationSource(multibyte, multibyteSha)).toBe(multibyteDoc);
  expect(readVerifiedRuntimeAnimationSourceProof(multibyte, '0'.repeat(64))).toBeNull();
  expect(
    readVerifiedRuntimeAnimationSourceProof(multibyte.replace('Proof', 'Pr00f'), multibyteSha)
  ).toBeNull();

  const surrogate = JSON.stringify({
    ...template(),
    id: 'runtime-proof-surrogate',
    label: { en: 'Proof-TAG' },
  }).replace('Proof-TAG', 'Proof-\uD800');
  const surrogateSha = await digest(surrogate);
  expect(readVerifiedRuntimeAnimationSourceProof(surrogate, surrogateSha)).toBeNull();
  const surrogateDoc = await verifyRuntimeAnimationSource(surrogate, surrogateSha);
  const surrogateProof = readVerifiedRuntimeAnimationSourceProof(surrogate, surrogateSha);
  expect(surrogateProof).not.toBeNull();
  expect(surrogateProof!.document).toBe(surrogateDoc);
  expect(surrogateProof!.byteLength).toBe(new TextEncoder().encode(surrogate).byteLength);
  expect(surrogateProof!.byteLength).toBeGreaterThan(surrogate.length);
  const sameSizeSurrogate = surrogate.replace('Proof-\uD800', 'Proof-\uD801');
  expect(sameSizeSurrogate.length).toBe(surrogate.length);
  expect(new TextEncoder().encode(sameSizeSurrogate).byteLength).toBe(surrogateProof!.byteLength);
  expect(await digest(sameSizeSurrogate)).toBe(surrogateSha);
  expect(readVerifiedRuntimeAnimationSourceProof(sameSizeSurrogate, surrogateSha)).toBeNull();

  const poisoned = template();
  poisoned.id = 'runtime-proof-poisoned';
  poisoned.resources.push({
    path: 'fonts/proof.ttf',
    mimeType: 'font/ttf',
    fontFamily: 'Proof',
    base64: 'AAEAAAECAwQ=',
    byteLength: 8,
    sha256: '0'.repeat(64),
  });
  const poisonedSource = JSON.stringify(poisoned);
  const poisonedSha = await digest(poisonedSource);
  expect(await verifyRuntimeAnimationSource(poisonedSource, poisonedSha)).toBeNull();
  expect(readVerifiedRuntimeAnimationSourceProof(poisonedSource, poisonedSha)).toBeNull();
});

it('saturates trusted host sceneScale to [1/8192, 8192] while validating scaled scene-px bounds on the wire', () => {
  const document = parseRuntimeAnimationDocument({
    format: 'sniptale-animation',
    version: 1,
    id: 'scene-px-proof',
    label: { en: 'Scene px proof' },
    controls: [
      ...['tipX', 'tipY', 'labelX', 'labelY'].map((id) => ({
        id,
        kind: 'number' as const,
        defaultValue: 0,
        min: -1000,
        max: 1000,
      })),
      { id: 'lineWidth', kind: 'number' as const, defaultValue: 2, min: 1, max: 8 },
      { id: 'markerSize', kind: 'number' as const, defaultValue: 24, min: 0, max: 128 },
      {
        id: 'side',
        kind: 'text' as const,
        defaultValue: 'left',
        options: [
          { value: 'left', label: { en: 'Left' } },
          { value: 'right', label: { en: 'Right' } },
          { value: 'top', label: { en: 'Top' } },
          { value: 'bottom', label: { en: 'Bottom' } },
        ],
      },
      { id: 'bend', kind: 'number' as const, defaultValue: 50, min: 0, max: 100 },
    ],
    bindings: [],
    resources: [],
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
        widthSpace: 'scene-px',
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
    animation: {
      v: '5.12.2',
      w: 800,
      h: 320,
      fr: 30,
      ip: 30,
      op: 90,
      layers: [],
      assets: [],
      slots: {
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
  });
  if (!document) throw new Error('Invalid scene-px fixture.');

  expect(
    resolveRuntimeAnimationSceneScale(template(), { width: 320, height: 180 })
  ).toBeUndefined();
  expect(resolveRuntimeAnimationSceneScale(document, { width: 200, height: 80 })).toEqual({
    x: 0.25,
    y: 0.25,
  });
  expect(
    resolveRuntimeAnimationSceneScale(document, { width: 2560 * 1e-6, height: 1440 * 1e-6 })
  ).toEqual({
    x: 1 / 8192,
    y: 1 / 8192,
  });
  expect(
    resolveRuntimeAnimationSceneScale(document, { width: 800 * 10_000, height: 320 * 10_000 })
  ).toEqual({
    x: 8192,
    y: 8192,
  });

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
  const unscaled = resolveAnimationObjectRenderBounds(document, controls);
  expect(
    parseRuntimeAnimationFrame(
      { ...frame(), controls, width: unscaled.width, height: unscaled.height },
      document
    )
  ).not.toBeNull();

  for (const sceneScale of [
    { x: 0.25, y: 0.25 },
    { x: 0.15, y: 0.5 },
  ]) {
    const scaled = resolveAnimationObjectRenderBounds(document, controls, sceneScale);
    expect(scaled.width).toBeGreaterThan(unscaled.width);
    expect(
      parseRuntimeAnimationFrame(
        { ...frame(), controls, sceneScale, width: scaled.width, height: scaled.height },
        document
      )
    ).toMatchObject({ sceneScale, dimensions: { width: scaled.width, height: scaled.height } });
    // Unscaled dimensions must be rejected when sceneScale expands source bounds
    expect(
      parseRuntimeAnimationFrame(
        { ...frame(), controls, sceneScale, width: unscaled.width, height: unscaled.height },
        document
      )
    ).toBeNull();
  }
  // Wire validation remains strict: sub-lower-bound sceneScale is still refused
  expect(
    parseRuntimeAnimationFrame(
      {
        ...frame(),
        controls,
        sceneScale: { x: 2.6e-6, y: 1 },
        width: unscaled.width,
        height: unscaled.height,
      },
      document
    )
  ).toBeNull();
});
