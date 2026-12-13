import { expect, it } from 'vitest';
import {
  parseQuickEditFocusKeys,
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
