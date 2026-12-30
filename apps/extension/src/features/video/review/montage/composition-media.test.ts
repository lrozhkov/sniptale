import { SpeedRamp } from '../speed-ramp';
import { changeSpeed, divideClip } from './clips';
import { previousInstant } from './clock';
import { expect, it } from 'vitest';
import { sequenceFixture } from './test-support';
import { captureTrackRange } from './composition-media';
import { createSequenceProjection } from './projection';
import { planSequenceEdit, applySequenceChange } from './history';
import { readSpeedRamps } from '../speed-ramp-storage';
import { parseReviewSequence, parseSequenceChange, isSequenceComposition } from './parser';
import { setJoin } from './appearance';
import { defaultCarousel, carouselSequence } from './carousel';
import type { SequenceTrack, CompositionFragment } from './model';

const original = sequenceFixture();
const base = original.tracks[0]!;
const clip = base.clips[0]!;
const track = setJoin(
  {
    ...base,
    clips: [
      { ...clip, sourceEnd: 4 },
      { ...clip, id: 'b', start: 4, sourceStart: 6, sourceEnd: 10, rate: 2 },
      { ...clip, id: 'c', start: 6, sourceStart: 1, sourceEnd: 4 },
    ],
  },
  clip.id,
  'b',
  { type: 'dissolve', before: 0.25, after: 0.25, scope: 'video' }
);
const sequence = { ...original, tracks: [track] };
function project(fragment: CompositionFragment) {
  return createSequenceProjection({
    ...sequence,
    composition: { initial: { items: [{ id: track.id, fragment }] }, points: [] },
  });
}
it('plays the original seam phase, speed and hard cut across arbitrary seeks and a loop', () => {
  const fragment = captureTrackRange(track, { start: 3.875, end: 7 })!;
  const view = project({ ...fragment, mode: 'repeat' });
  const reference = createSequenceProjection(sequence);
  for (const time of [0, 0.124, 0.125, 0.25, 0.5, 2.125, 3.125, 0.125]) {
    const expected = reference.frameAt(3.875 + (time % 3.125)).layers[0]!;
    const actual = view.frameAt(time).layers[0]!;
    expect(actual.address.sourceTime).toBeCloseTo(expected.address.sourceTime);
    expect(actual.join?.blend).toEqual(expected.join?.blend);
    expect(actual.join?.join.settings).toEqual(expected.join?.join.settings);
    expect(actual.join?.left.address.sourceTime).toEqual(expected.join?.left.address.sourceTime);
    expect(actual.join?.right.address.sourceTime).toEqual(expected.join?.right.address.sourceTime);
  }
  expect(view.audioAt(1)).toEqual(reference.audioAt(1));
});
it('keeps an outside transition endpoint and preserves empty spans and holds', () => {
  const outgoing = captureTrackRange(track, { start: 4.125, end: 5 })!;
  expect(project(outgoing).frameAt(0).layers[0]!.join?.blend.beforeSeam).toBe(false);
  const gap: SequenceTrack = {
    ...track,
    clips: [
      ...track.clips.slice(0, 2),
      {
        ...track.clips[2]!,
        start: 7,
        holds: [
          {
            id: 'f',
            at: 1,
            duration: 1,
            frameDuration: 0.04,
            frameTime: 1,
            shiftAudio: false,
            shiftCamera: false,
          },
        ],
      },
    ],
  };
  const view = project(captureTrackRange(gap, { start: 5, end: 9 })!);
  expect(view.frameAt(1.5).layers).toEqual([]);
  expect(view.frameAt(2.5).layers[0]?.address.sourceTime).toBe(1);
  expect(view.frameAt(3.5).layers[0]?.address.sourceTime).toBeCloseTo(1.5);
});
it('round trips a snapshot, rejects missing media and restores the original on undo', () => {
  const fragment = captureTrackRange(track, { start: 3, end: 7 })!;
  const command = {
    kind: 'composition' as const,
    value: { initial: { items: [{ id: track.id, fragment }] }, points: [] },
  };
  const edit = planSequenceEdit(sequence, command, () => 'unused')!;
  const saved = parseReviewSequence(JSON.parse(JSON.stringify(edit.after)))!;
  expect(saved).toEqual(edit.after);
  expect(
    applySequenceChange(
      saved,
      parseSequenceChange(JSON.parse(JSON.stringify(edit.change)))!,
      'undo'
    )
  ).toEqual(sequence);
  const bad = structuredClone(edit.after);
  const part = bad.composition!.initial.items[0]!.fragment!.montage!.clips[1]!;
  part.sourceId = 'missing';
  expect(parseReviewSequence(bad)).toBeNull();
});
it('continues independent copies through automatic rotations with a bounded visible set', () => {
  const ids = Array.from({ length: 9 }, (_, i) => 'card' + i);
  const fragment = captureTrackRange(track, { start: 3, end: 7 })!;
  const initial = {
    carousel: defaultCarousel(ids, ids[0]!),
    items: ids.map((id) => ({ id, fragment })),
  };
  const points = carouselSequence({ initial, points: [] }, -1, 9, 1, 1, 0.8).map((p, i) => ({
    ...p,
    id: 'k' + i,
  }));
  const view = createSequenceProjection({
    ...sequence,
    composition: { slots: ids, initial, points },
  });
  const layers = view.frameAt(1).layers;
  expect(layers).toHaveLength(5);
  expect(layers.at(-1)?.trackId).toBe(ids[1]);
  expect(new Set(layers.flatMap((l) => [l.join!.left.clip.id, l.join!.right.clip.id])).size).toBe(
    10
  );
});

it.each(['fan', 'orbit'] as const)(
  'moves the %s lead into place before settling or expanding to solo',
  (mode) => {
    const ids = ['a', 'b', 'c', 'd', 'e'];
    const fragment = captureTrackRange(track, { start: 0, end: 4 })!;
    const carousel = { ...defaultCarousel(ids, 'a'), mode };
    const initial = { carousel, items: ids.map((id) => ({ id, fragment })) };
    const key = {
      id: 'turn',
      time: 2,
      items: [],
      transition: { type: 'ease-in-out' as const, duration: 1 },
    };
    const view = (solo: boolean) =>
      createSequenceProjection({
        ...sequence,
        composition: {
          slots: ids,
          initial,
          points: [
            solo ? { ...key, soloId: 'b' } : { ...key, carousel: { ...carousel, centerId: 'b' } },
          ],
        },
      });
    const rotation = view(false);
    const lead = (time: number) =>
      rotation.frameAt(time).layers.find((layer) => layer.trackId === 'b')!;
    const center = (time: number) => lead(time).placement.x + lead(time).placement.width / 2;
    expect(center(1.25)).toBeGreaterThan(0.5);
    expect(center(1.8)).toBeGreaterThan(center(1.9));
    expect(center(1.9)).toBeGreaterThan(center(2));
    expect(center(2)).toBeCloseTo(0.5, 6);
    expect(lead(1.8).placement.width).toBeLessThan(lead(2).placement.width);
    expect(Math.abs(lead(1.8).card!.y)).toBeGreaterThan(0);
    for (const time of [1.01, 1.49, 1.51, 1.85, 1.3, 2]) {
      expect(lead(time).opacity).toBe(1);
      expect(lead(time).address.sourceTime).toBeCloseTo(time);
    }
    const solo = view(true);
    const front = solo.frameAt(1.6).layers;
    expect(front.every((layer) => layer.opacity === 1)).toBe(true);
    expect(front.at(-1)?.trackId).toBe('b');
    expect(front.at(-1)?.placement.width).toBeCloseTo(carousel.size / 100);
    expect(solo.frameAt(1.8).layers.at(-1)!.placement.width).toBeGreaterThan(carousel.size / 100);
    const reverse = createSequenceProjection({
      ...sequence,
      composition: {
        slots: ids,
        initial: { items: initial.items, soloId: 'b' },
        points: [{ ...key, carousel }],
      },
    });
    for (const t of [0.2, 0.4, 0.65, 0.9]) {
      const locate = (projection: typeof reverse, time: number) =>
        projection.frameAt(time).layers.find((layer) => layer.trackId === 'b')!.placement;
      const forward = locate(solo, 1 + t);
      const backward = locate(reverse, 2 - t);
      expect(backward.x).toBeCloseTo(forward.x, 8);
      expect(backward.width).toBeCloseTo(forward.width, 8);
    }
    expect(solo.frameAt(2).layers.map((layer) => layer.trackId)).toEqual(['b']);
  }
);

it.each([false, true])('slides the strip lead out without fading, vertical=%s', (vertical) => {
  const ids = ['a', 'b', 'c'];
  const fragment = captureTrackRange(track, { start: 0, end: 4 })!;
  const carousel = { ...defaultCarousel(ids, 'a'), mode: 'strip' as const, vertical };
  const initial = { carousel, items: ids.map((id) => ({ id, fragment })) };
  const key = {
    id: 'turn',
    time: 2,
    items: [],
    transition: { type: 'ease-in-out' as const, duration: 1 },
  };
  for (const next of [
    { ...key, soloId: 'b' },
    { ...key, carousel: { ...carousel, centerId: 'b', ids: ['b', 'c'] } },
  ]) {
    const view = createSequenceProjection({
      ...sequence,
      composition: { slots: ids, initial, points: [next] },
    });
    const at = (time: number) => view.frameAt(time).layers.find((layer) => layer.trackId === 'a')!;
    const axis = vertical ? 'y' : 'x';
    expect(at(1.3).placement[axis]).toBeLessThan(at(1).placement[axis]);
    expect(at(1.3).opacity).toBe(1);
    expect(view.frameAt(1.6).layers.at(-1)?.trackId).toBe('b');
    expect(at(1.8).opacity).toBe(1);
    expect(at(1.8).placement[axis]).toBeLessThan(at(1.6).placement[axis]);
    expect(view.frameAt(2).layers.some((layer) => layer.trackId === 'a')).toBe(false);
  }
});

it('retains the ramp only in the captured montage and computes its physical upper edge', () => {
  const ramp = {
    version: 1,
    mode: 'speed',
    sourceStart: 2,
    sourceEnd: 10,
    seconds: 2.45,
    inSeconds: 0.4,
    outSeconds: 0.8,
    curve: 'smooth',
    windowStart: 0,
    windowEnd: 2.45,
  } as const;
  const curved = { ...clip, sourceStart: 2, sourceEnd: 10, rate: 4, ramp };
  const fragment = captureTrackRange({ ...base, clips: [curved] }, { start: 0, end: 0.2 })!;
  expect(fragment.montage?.clips[0]?.ramp).toEqual(ramp);
  const value = { initial: { items: [{ id: base.id, fragment }] }, points: [] };
  const edit = planSequenceEdit(original, { kind: 'composition', value }, () => 'unused')!;
  expect(isSequenceComposition(value)).toBe(false);
  expect(parseReviewSequence(edit.after)).toBeNull();
  expect(parseSequenceChange(edit.change)).toBeNull();
  const restored = parseReviewSequence(JSON.parse(JSON.stringify(edit.after)), readSpeedRamps)!;
  expect(restored).toEqual(edit.after);
  const change = parseSequenceChange(edit.change, readSpeedRamps)!;
  expect(applySequenceChange(restored, change, 'undo')).toEqual(original);
  const layer = createSequenceProjection(restored).frameAt(0.1).layers[0]!;
  expect(layer.address.sourceTime).toBeCloseTo(2.11640625, 12);
  expect(layer.fragmentWindow?.end).toBeCloseTo(2.3125, 12);
});

it('plays an independent ramp snapshot across a dissolve in each fragment mode', () => {
  let index = 0;
  const ids = () => 'segment-' + ++index;
  const ramp = SpeedRamp.create(
    { sourceStart: 2, sourceEnd: 10, curve: 'smooth', inSeconds: 0.4, outSeconds: 0.8 },
    { mode: 'speed', rate: 4 }
  ).store();
  const curved = changeSpeed(base, { start: 2, end: 10 }, 4, ids, undefined, false, 'ripple', ramp);
  const divided = divideClip(curved, curved.clips[1]!.id, 2.5, ids);
  const joined = setJoin(divided, divided.clips[1]!.id, divided.clips[2]!.id, {
    type: 'dissolve',
    before: 0.15,
    after: 0.15,
    scope: 'video',
  });
  const fragment = captureTrackRange(joined, { start: 2.125, end: 3.125 })!;
  const flat = changeSpeed(joined, { start: 2, end: 4.45 }, 1, ids);
  expect(flat.clips.some((part) => !!part.ramp)).toBe(false);
  const reference = createSequenceProjection({ ...original, tracks: [joined] });
  const sample = (time: number) => reference.frameAt(time).layers[0]!;
  const view = (mode: CompositionFragment['mode']) => {
    const value = {
      initial: { items: [{ id: base.id, fragment: { ...fragment, mode } }] },
      points: [],
    };
    const stored = parseReviewSequence(
      structuredClone({ ...original, tracks: [flat], composition: value }),
      readSpeedRamps
    )!;
    expect(stored.composition!.initial.items[0]!.fragment!.montage).toEqual(fragment.montage);
    return createSequenceProjection(stored);
  };
  const still = view('still').frameAt(2).layers[0]!;
  expect(still.address.sourceTime).toBeCloseTo(sample(2.125).address.sourceTime, 12);
  const repeat = view('repeat');
  for (const time of [0, 0.375, 0.5, 1, 1.375, 2]) {
    const expected = sample(2.125 + (time % 1));
    const actual = repeat.frameAt(time).layers[0]!;
    expect(actual.address.sourceTime).toBeCloseTo(expected.address.sourceTime, 12);
    expect(actual.join?.blend).toEqual(expected.join?.blend);
  }
  expect(view('fit').frameAt(6).layers[0]?.address.sourceTime).toBeCloseTo(
    sample(2.625).address.sourceTime,
    12
  );
  const tail = view('hold').frameAt(1).layers[0]!;
  expect(tail.address.sourceTime).toBeCloseTo(
    sample(previousInstant(3.125)).address.sourceTime,
    12
  );
  expect(tail.fragmentWindow?.retained).toBe(true);
  expect(tail.fragmentWindow?.end).toBeCloseTo(sample(3.125).address.sourceTime, 12);
  expect(view('hide').frameAt(1).layers).toEqual([]);
});
