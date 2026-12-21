import { defaultVirtualCamera } from './virtual-camera';
import { createQuickEditBorder, createQuickEditSpotlight } from '../scene/focus-appearance';
import { DEFAULT_CAMERA_DEPTH } from './spatial';
import { expect, it } from 'vitest';
import {
  parseQuickEditFocusKeys,
  motionFocusFamily,
  sampleBorderFocusKeys,
  sampleSpotlightFocusKeys,
  sampleZoomFocusKeys,
  sampleQuickEditFocusKeySpan,
  sampleSpatialFocusKeys,
  sampleZoomFollow,
  type QuickEditSpatialFocusKey,
} from './focus-keyframes';

function key(at: number, rotateY: number): QuickEditSpatialFocusKey {
  return {
    id: String(at),
    at,
    family: '3d',
    perspective: { enabled: true, rotateX: 0, rotateY, rotateZ: 0, strength: 0.6 },
  };
}

it('keeps the window through a neutral angle and stops exactly at a held key', () => {
  const keys: QuickEditSpatialFocusKey[] = [
    { ...key(0, -20), transition: 'linear' },
    { ...key(0.5, 20), transition: 'hold' },
    key(1, 10),
  ];
  expect(parseQuickEditFocusKeys(keys, '3d')).toEqual(keys);
  expect(sampleSpatialFocusKeys(keys, 0.25, 4)).toMatchObject({
    perspective: { rotateY: 0 },
    keepPerspectiveWindow: true,
  });
  expect(sampleSpatialFocusKeys(keys, 0.999, 4)?.perspective.rotateY).toBe(20);
  expect(sampleSpatialFocusKeys(keys, 1, 4)?.perspective.rotateY).toBe(10);
  expect(sampleSpatialFocusKeys([], 0.5, 4)).toBeNull();
});

it('refuses invalid family, ordering, identity, terminal curves and invalid spatial controls', () => {
  const a = key(0, -15),
    b = key(1, 15);
  expect(parseQuickEditFocusKeys([a, b], 'zoom')).toBeNull();
  for (const candidate of [
    [b, a],
    [a, { ...b, id: a.id }],
    [a, { ...b, transition: 'linear' }],
    [a, { ...b, perspective: { ...b.perspective, rotateX: Infinity } }],
  ]) {
    expect(parseQuickEditFocusKeys(candidate, '3d')).toBeNull();
  }
});

it('rescales the admitted follow pan and keeps a unit nominal scale finite', () => {
  const pan = { x: 140, y: 30 };
  expect(sampleZoomFollow(3, 1.5, 2, pan)).toEqual({ scale: 1.25, pan: { x: 35, y: 7.5 } });
  expect(sampleZoomFollow(1, 1, 1, pan)).toEqual({ scale: 1, pan });
});

it('holds the first spatial key through its exact start and outside the authored interval', () => {
  const first = key(0.25, -10);
  const last = key(0.75, 15);
  for (const phase of [-1, 0, 0.25, Number.NaN]) {
    expect(sampleQuickEditFocusKeySpan([first, last], phase)).toEqual({
      from: first,
      to: first,
      raw: 0,
      t: 0,
    });
  }
  expect(sampleQuickEditFocusKeySpan([first], 1)?.from).toBe(first);
  expect(sampleQuickEditFocusKeySpan([first, last], 0.5)?.t).toBe(0.5);
  expect(sampleQuickEditFocusKeySpan([first, last], 1)?.to).toBe(last);
});

it('interpolates zoom translation without exposing the edge and preserves motion blur', () => {
  const zoom = (at: number, scale: number) => ({
    id: String(at),
    family: 'zoom',
    at,
    transform: { scale, centerX: 0.5, centerY: 0.5 },
  });
  const a = { ...zoom(0, 1), motionBlur: { enabled: true, strength: 0.25 } };
  const b = zoom(1, 3);
  expect(motionFocusFamily({})).toBe('zoom');
  const pair = parseQuickEditFocusKeys([a, b], 'zoom')!;
  expect(pair).toEqual([a, b]);
  expect(sampleZoomFocusKeys(pair, 0, 4)).toEqual(a.transform);
  expect(sampleZoomFocusKeys(pair, 0.5, 4)).toEqual(zoom(0.5, 2).transform);
  const smooth = parseQuickEditFocusKeys([a, zoom(0.5, 2), b], 'zoom')!;
  for (const phase of [0.25, 0.75]) {
    const sample = sampleZoomFocusKeys(smooth, phase, 4)!;
    expect(sample.centerX).toBeCloseTo(0.5);
    expect(sample.scale).toBeGreaterThan(1);
    expect(sample.scale).toBeLessThan(3);
  }
  expect(sampleZoomFocusKeys([], 0, 1)).toBeNull();
  for (const invalid of [
    zoom(0, 0),
    { ...a, motionBlur: { enabled: true, strength: 2 } },
    { ...a, motionBlur: { unknown: true } },
    { ...a, transform: null },
  ]) {
    expect(parseQuickEditFocusKeys([invalid, b], 'zoom')).toBeNull();
  }
  expect(parseQuickEditFocusKeys([a], 'zoom')).toBeNull();
});

it('samples all RGBA channels and retains the base border animation', () => {
  const border = createQuickEditBorder();
  const { area, style, roundness } = border;
  const a = {
    id: 'a',
    at: 0,
    family: 'border',
    border: { area, style, roundness, width: 2, color: '#0000ffff' },
  };
  const b = {
    id: 'b',
    at: 1,
    family: 'border',
    border: { ...a.border, width: 6, color: '#ff000000' },
  };
  const keys = parseQuickEditFocusKeys([a, b], 'border')!;
  expect(keys).toEqual([a, b]);
  expect(motionFocusFamily({ border })).toBe('border');
  expect(sampleBorderFocusKeys({ border }, 0, 3)).toBe(border);
  expect(sampleBorderFocusKeys({ border, keys }, 0.5, 3)).toEqual({
    ...border,
    color: '#80008080',
    width: 4,
  });
  expect(sampleBorderFocusKeys({ border, keys }, 1, 3)).toMatchObject(b.border);
  for (const value of [null, { ...a.border, width: 0 }, { ...a.border, area: { ...area, z: 1 } }])
    expect(parseQuickEditFocusKeys([{ ...a, border: value }], 'border')).toBeNull();
});

it('blends different spotlight treatments but interpolates matching dim strengths', () => {
  const spotlight = createQuickEditSpotlight();
  const { area, roundness, blur } = spotlight;
  const a = {
    id: 'a',
    at: 0,
    family: 'spotlight',
    spotlight: { area, roundness, blur, effect: 'dim', strength: 0.2 },
  };
  const b = { id: 'b', at: 1, family: 'spotlight', spotlight: { ...a.spotlight, strength: 0.8 } };
  const keys = parseQuickEditFocusKeys([a, b], 'spotlight')!;
  expect(sampleSpotlightFocusKeys({}, 0, 2)).toBeNull();
  expect(sampleSpotlightFocusKeys({ spotlight }, 0, 2)).toEqual({ kind: 'single', spotlight });
  expect(sampleSpotlightFocusKeys({ spotlight, keys }, 0.5, 2)).toMatchObject({
    kind: 'single',
    spotlight: { strength: 0.5 },
  });
  const target = { ...b, spotlight: { ...b.spotlight, effect: 'blur' } };
  const blend = parseQuickEditFocusKeys([a, target], 'spotlight')!;
  expect(sampleSpotlightFocusKeys({ spotlight, keys: blend }, 0.5, 2)).toMatchObject({
    kind: 'blend',
    t: 0.5,
    from: { effect: 'dim' },
    to: { effect: 'blur' },
  });
  for (const value of [
    null,
    { ...a.spotlight, strength: 2 },
    { ...a.spotlight, effect: 'magnify' },
  ])
    expect(parseQuickEditFocusKeys([{ ...a, spotlight: value }], 'spotlight')).toBeNull();
});

it('keeps lens optics and shape through a magnification change', () => {
  const spotlight = createQuickEditSpotlight('lens');
  const { area, roundness } = spotlight;
  const lens = {
    area,
    roundness,
    magnification: 2,
    lensOptics: 'optical',
    lensShape: 'rounded',
    lensEdgeWidth: 4,
  };
  const a = { id: 'a', at: 0, family: 'lens', spotlight: lens };
  const b = {
    id: 'b',
    at: 1,
    family: 'lens',
    spotlight: { ...lens, magnification: 3, lensEdgeWidth: 8 },
  };
  const keys = parseQuickEditFocusKeys([a, b], 'lens')!;
  expect(keys).toEqual([a, b]);
  expect(sampleSpotlightFocusKeys({ spotlight, keys }, 0, 4)).toMatchObject({ spotlight: lens });
  expect(sampleSpotlightFocusKeys({ spotlight, keys }, 0.5, 4)).toMatchObject({
    kind: 'single',
    spotlight: { ...lens, magnification: 2.5, lensEdgeWidth: 6 },
  });
  const basic = { area, roundness };
  expect(parseQuickEditFocusKeys([{ ...a, spotlight: basic }], 'lens')).toEqual([
    { ...a, spotlight: basic },
  ]);
  for (const value of [null, { ...lens, magnification: 9 }, { ...lens, lensOptics: 'invalid' }])
    expect(parseQuickEditFocusKeys([{ ...a, spotlight: value }], 'lens')).toBeNull();
});

it('preserves the depth trajectory across three spatial keys and fades a single endpoint', () => {
  const spatial = (at: number) => ({
    ...key(at, at * 20),
    depthOfField: { ...DEFAULT_CAMERA_DEPTH, enabled: true, x: 0.25 + at * 0.5, strength: 0.6 },
  });
  const a = spatial(0),
    b = spatial(1);
  const keys = [a, spatial(0.5), b];
  expect(motionFocusFamily({ effect: '3d' })).toBe('3d');
  expect(parseQuickEditFocusKeys(keys, '3d')).toEqual(keys);
  for (const phase of [0.25, 0.75]) {
    const sample = sampleSpatialFocusKeys(keys, phase, 4)!;
    expect(sample.depthOfField?.x).toBeGreaterThan(phase < 0.5 ? 0.25 : 0.5);
    expect(sample.depthOfField?.x).toBeLessThan(phase < 0.5 ? 0.5 : 0.75);
  }
  for (const pair of [
    [a, key(1, 20)],
    [key(0, 0), b],
  ])
    expect(sampleSpatialFocusKeys(pair, 0.5, 4)?.depthOfField?.strength).toBeCloseTo(0.3);
});

it('keeps a continuous camera trajectory across the middle key with independently editable tilt and optics', () => {
  const keys = [0, 0.5, 1].map((at) => ({
    ...key(at, 0),
    perspective: {
      ...key(at, at * 30).perspective,
      camera: { ...defaultVirtualCamera(), targetX: at },
    },
  }));
  expect(parseQuickEditFocusKeys(keys, '3d')).toEqual(keys);
  expect(parseQuickEditFocusKeys([keys[0], key(1, 1)], '3d')).toHaveLength(2);
  expect(sampleSpatialFocusKeys(keys, 0.5, 4)?.perspective.rotateY).toBe(15);
  const read = (time: number) => sampleSpatialFocusKeys(keys, time, 4)!.perspective.camera!.targetX;
  expect(read(0.5)).toBe(0.5);
  const before = (read(0.5) - read(0.499)) / 0.001;
  expect(before).toBeGreaterThan(0.2);
  expect((read(0.501) - read(0.5)) / 0.001).toBeCloseTo(before, 4);
  expect(read(0.25)).toBeLessThan(0.5);
});

it('retimes a camera span without changing the path or its endpoints', () => {
  const speed = { start: 2, end: 0 };
  const first = { ...key(0, 0), speed };
  const last = key(1, 20);
  expect(parseQuickEditFocusKeys([first, last], '3d')).toEqual([first, last]);
  expect(sampleSpatialFocusKeys([first, last], 0.5, 4)?.perspective.rotateY).toBeCloseTo(15, 7);
  const path = [key(0, 0), key(0.5, 10), last];
  const retimed = [first, ...path.slice(1)];
  for (const u of [0, 0.25, 0.5, 0.75, 1]) {
    const expected = sampleSpatialFocusKeys(path, (2 * u - u * u) * 0.5, 4);
    expect(sampleSpatialFocusKeys(retimed, u * 0.5, 4)?.perspective.rotateY).toBeCloseTo(
      expected!.perspective.rotateY,
      7
    );
  }
  for (const invalid of [
    null,
    {},
    { start: -1, end: 1 },
    { start: 1, end: 1.1 },
    { start: 0, end: NaN },
    { ...speed, extra: 1 },
  ]) {
    expect(parseQuickEditFocusKeys([{ ...first, speed: invalid }, last], '3d')).toBeNull();
  }
  expect(parseQuickEditFocusKeys([{ ...first, transition: 'hold' }, last], '3d')).toBeNull();
  expect(parseQuickEditFocusKeys([first, { ...last, speed }], '3d')).toBeNull();
});
