import { expect, it } from 'vitest';
import {
  carouselCard,
  carouselSequence,
  carouselTravel,
  cardSpatial,
  defaultCarousel,
  mixCard,
} from './carousel';

const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const canvas = { width: 1920, height: 1080 };
it('selects shortest and directed paths around the seam, respecting non-looping order', () => {
  const base = defaultCarousel(ids, 'a');
  const last = { ...base, centerId: 'h' };
  expect(carouselTravel(base, last)).toBe(-1);
  expect(carouselTravel(last, base)).toBe(1);
  expect(carouselTravel(base, { ...last, direction: 'forward' })).toBe(7);
  expect(carouselTravel(last, { ...base, direction: 'backward' })).toBe(-7);
  expect(carouselTravel({ ...base, loop: false }, { ...last, loop: false })).toBe(7);
  expect(carouselTravel(base, { ...last, loop: false })).toBeUndefined();
  expect(carouselTravel(base, { ...last, ids: [...ids].reverse() })).toBeUndefined();
  expect(carouselTravel(base, defaultCarousel(['a'], 'a'))).toBeUndefined();
  expect(carouselTravel(base, base)).toBe(0);
});

it.each(['strip', 'fan', 'orbit'] as const)(
  'keeps %s neighbours separate during a two-card exchange and fades distant cards',
  (mode) => {
    for (const vertical of [false, true]) {
      const pair = { ...defaultCarousel(['a', 'b'], 'a'), vertical, mode };
      const a = carouselCard(pair, 'a', canvas, 0.5)!;
      const b = carouselCard(pair, 'b', canvas, 0.5)!;
      expect(a.box.width).toBeCloseTo(b.box.width);
      expect(a.box[vertical ? 'x' : 'y']).not.toBeCloseTo(b.box[vertical ? 'x' : 'y']);
      expect(a.effect.opacity).toBe(1);
      const group = { ...pair, ids, visible: 5 as const };
      expect(carouselCard(group, 'e', canvas)?.effect.opacity).toBe(0);
      expect(carouselCard({ ...group, loop: false }, 'h', canvas)?.effect.opacity).toBe(0);
      const card = carouselCard(group, 'b', canvas)!;
      const halfway = mixCard(undefined, card.effect, 0.5);
      expect(halfway.dim).toBeCloseTo(card.effect.dim / 2);
      if (mode === 'strip') expect(cardSpatial(halfway)).toBeUndefined();
      else expect(Math.hypot(...cardSpatial(halfway)!.rotation)).toBeCloseTo(1);
      expect(mixCard(card.effect, undefined, 1).opacity).toBe(1);
    }
  }
);

it('limits reversed key generation to the ordered set and the next authored point', () => {
  const carousel = { ...defaultCarousel(ids, 'c'), loop: false };
  const initial = { carousel, items: [] };
  const value = { initial, points: [] };
  const keys = carouselSequence(value, -1, 20, 1, 1, 0, true);
  expect(keys.map((key) => key.carousel?.centerId)).toEqual(['b', 'a']);
  expect(keys[0]?.transition.type).toBe('none');
  expect(
    carouselSequence(
      {
        ...value,
        points: [{ ...initial, time: 2, id: 'key', transition: { type: 'none', duration: 0 } }],
      },
      -1,
      20,
      1,
      1,
      2
    )
  ).toHaveLength(1);
  expect(carouselSequence(value, -1, 20, 0, 1, 1)).toEqual([]);
  const solo = defaultCarousel(['a'], 'a');
  expect(carouselCard(solo, 'a', canvas)?.box.width).toBe(1);
  expect(carouselCard(solo, 'b', canvas)).toBeUndefined();
  expect(cardSpatial()).toBeUndefined();
});

it.each(['fan', 'orbit'] as const)(
  'keeps %s velocity continuous through the centre and side slots',
  (mode) => {
    for (const count of [2, 3, 5, 7]) {
      const group = { ...defaultCarousel(ids.slice(0, count), 'a'), mode };
      const pose = (offset: number) => {
        const { box, effect } = carouselCard(group, 'a', canvas, -offset)!;
        return [box.x + box.width / 2, box.y + box.height / 2, box.width, effect.y / 90];
      };
      const h = 0.00001;
      for (const offset of [-1, 0, 1]) {
        const before = pose(offset - h),
          at = pose(offset),
          after = pose(offset + h);
        // One-sided differences differ by O(h) even for a smooth arc.
        for (const [i, value] of at.entries()) {
          const incoming = (value - before[i]!) / h;
          const outgoing = (after[i]! - value) / h;
          expect(Math.abs(incoming - outgoing)).toBeLessThan(0.001);
        }
      }
      const [x, y] = pose(h);
      expect(Math.hypot(x! - 0.5, y! - 0.5) / h).toBeGreaterThan(0.1);
    }
  }
);
