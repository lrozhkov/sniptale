import { SpeedRamp } from '../speed-ramp';
import { setJoin } from './appearance';
import { editSequence } from './commands';
import { speedLayout } from './speed-layout';
import { closingSteps, syncImpact } from './sequence-sync';
import { expect, it } from 'vitest';
import { sequenceFixture } from './test-support';
import { clipEnd, trackClock } from './clock';
import {
  changeSpeed,
  previewRangeSpeed,
  rangeSpeedMotion,
  planStretch,
  cutMaterial,
  divideClip,
  insertMaterial,
  restoreMaterial,
  trimClip,
} from './clips';
import type { SequenceTrack } from './model';

function identities() {
  let index = 0;
  return () => 'new-' + ++index;
}

const ids = identities();
const sequence = sequenceFixture();
const source = sequence.sources[0]!;
const track = sequence.tracks[0]!;
const first = track.clips[0]!;
const appearance = { background: { enabled: false as const } };
const styled = { ...track, styles: [{ id: 'across', start: 2, end: 10, appearance }] };
const montage = insertMaterial(
  styled,
  { ...source, id: 'B', duration: 4 },
  { trackId: track.id, time: 6, ripple: true },
  ids
);

it('splits the original occurrence and inserts fresh material without a speed or appearance override', () => {
  expect(montage.clips.map((item) => item.sourceId)).toEqual(['A', 'B', 'A']);
  expect(montage.clips.map((item) => item.start)).toEqual([0, 6, 10]);
  expect(montage.clips[0]?.occurrenceId).toBe(montage.clips[2]?.occurrenceId);
  expect(new Set(montage.clips.map((item) => item.id)).size).toBe(3);
  expect(montage.styles).toEqual([{ id: 'across', start: 2, end: 14, appearance }]);
  expect(montage.clips[1]).toMatchObject({ rate: 1, sourceStart: 0, sourceEnd: 4 });
  expect(() => divideClip(track, first.id, 0, ids)).toThrow('split-outside-clip');
  expect(() =>
    insertMaterial(track, source, { trackId: track.id, time: 5, ripple: false }, ids)
  ).toThrow('occupied');
});

it('assigns speed across both joins only once and keeps one continuous style', () => {
  const edited = changeSpeed(montage, { start: 4, end: 12 }, 2, ids);
  expect(edited.clips.map((item) => item.start)).toEqual([0, 4, 5, 7, 8]);
  expect(edited.clips.map((item) => item.rate)).toEqual([1, 2, 2, 2, 1]);
  expect(clipEnd(edited.clips[4]!)).toBe(12);
  expect(edited.styles).toEqual([{ id: 'across', start: 2, end: 10, appearance }]);
  expect(changeSpeed(edited, { start: 4, end: 8 }, 2, ids)).toBe(edited);
  expect(changeSpeed(edited, { start: 4.5, end: 6.5 }, 2, ids)).toBe(edited);
  const normal = changeSpeed(edited, { start: 5, end: 7 }, 1, ids);
  expect(clipEnd(normal.clips[4]!)).toBe(14);
  expect(normal.clips.map((item) => item.rate)).toEqual([1, 2, 1, 2, 1]);
  const next = insertMaterial(edited, source, { trackId: track.id, time: 5.5, ripple: true }, ids);
  expect(next.clips[3]?.rate).toBe(1);
});

it('splits a hold without losing physical frames and preserves its duration across a speed change', () => {
  const hold = {
    id: 'f',
    at: 4,
    frameTime: 4,
    frameDuration: 0.1,
    duration: 3,
    shiftAudio: true,
    shiftCamera: false,
  };
  const held = { ...track, clips: [{ ...first, holds: [hold] }] };
  const split = divideClip(held, first.id, 5, ids);
  expect(split.clips.map((clip) => clip.holds[0]?.duration)).toEqual([1, 2]);
  expect(trackClock(split.clips)(6)?.address.sourceTime).toBe(4);
  const sped = changeSpeed(held, { start: 0, end: 15 }, 2, ids);
  expect(clipEnd(sped.clips[0]!)).toBe(9);
  expect(trackClock(sped.clips)(4.5)?.address.hold?.offset).toBe(2.5);
});

it('keeps the opposite edge fixed during trim and can address both expanded halves independently', () => {
  const a = trimClip(montage.clips[0]!, 'end', 7);
  const b = trimClip(montage.clips[2]!, 'start', 5);
  expect(clipEnd(b)).toBe(16);
  expect(a.occurrenceId).toBe(b.occurrenceId);
  expect(trackClock([a])(5.5)?.address.sourceTime).toBe(5.5);
  expect(trackClock([b])(9.5)?.address.sourceTime).toBe(5.5);
});

it('retains recoverable edits under a ripple cut and leaves other clocks alone for a background gap', () => {
  const original: SequenceTrack = {
    ...sequenceFixture(24).tracks[0]!,
    styles: [{ id: 'inside', start: 11, end: 12, appearance }],
    positions: [
      { id: 'point', time: 11, transition: { type: 'none', duration: 0 }, ...track.position },
    ],
    gains: [{ id: 'crossing', start: 8, end: 12, volume: 0.5, fadeIn: 0, fadeOut: 0 }],
    hidden: [{ start: 12, end: 14 }],
  };
  const range = { start: 10, end: 13 };
  const ripple = cutMaterial(original, range, 'ripple', ids);
  expect(clipEnd(ripple.clips[2]!)).toBe(21);
  expect(trackClock(ripple.clips)(10)?.address.sourceTime).toBe(13);
  expect(ripple.styles).toHaveLength(0);
  expect(ripple.positions).toHaveLength(0);
  const background = cutMaterial(original, range, 'background', ids);
  expect(trackClock(background.clips)(10)).toBeUndefined();
  expect(clipEnd(background.clips[2]!)).toBe(24);
  expect(background.styles).toBe(original.styles);
  for (const change of [ripple, background]) {
    const restored = restoreMaterial(change, change.clips[1]!.cut!.id);
    expect(trackClock(restored.clips)(11)?.address.sourceTime).toBe(11);
    expect({ ...restored, clips: [] }).toEqual({ ...original, clips: [] });
  }
});

it('continues a style but excludes the inserted material from the old mute and hidden frames', () => {
  const muted = {
    ...styled,
    hidden: [{ start: 5, end: 7 }],
    gains: [{ id: 'silence', start: 4, end: 9, volume: 0, fadeIn: 3, fadeOut: 1 }],
  };
  const inserted = insertMaterial(
    muted,
    { ...source, duration: 4 },
    { trackId: track.id, time: 6, ripple: true },
    ids
  );
  expect(inserted.styles).toEqual([{ ...styled.styles[0], end: 14 }]);
  expect(inserted.hidden).toEqual([
    { start: 5, end: 6 },
    { start: 10, end: 11 },
  ]);
  expect(inserted.gains).toMatchObject([
    { id: 'silence', start: 4, end: 6, phaseOut: 3 },
    { start: 10, end: 13, phaseIn: 2 },
  ]);
  expect(inserted.gains[1]?.id).not.toBe('silence');
});

it('restoring material preserves newer work on a partially exposed gain or style', () => {
  const muted = {
    ...styled,
    gains: [{ id: 'edit', start: 3, end: 5, volume: 0, fadeIn: 0, fadeOut: 0 }],
  };
  const cut = cutMaterial(muted, { start: 4, end: 6 }, 'ripple', ids);
  const updated = { ...cut, styles: [], gains: [{ ...cut.gains[0]!, volume: 0.4, start: 1 }] };
  const restored = restoreMaterial(updated, cut.clips[1]!.cut!.id);
  expect(restored.styles).toEqual([]);
  expect(restored.gains).toEqual([{ ...muted.gains[0], volume: 0.4, start: 1 }]);
});

it('restores adjacent ripple cuts in either order without exchanging their physical samples', () => {
  const range = { start: 4, end: 6 };
  const one = cutMaterial(track, range, 'ripple', ids);
  const both = cutMaterial(one, range, 'ripple', ids);
  const cuts = both.clips.flatMap((clip) => (clip.cut ? [clip.cut.id] : []));
  for (const order of [cuts, cuts.slice().reverse()]) {
    const restored = order.reduce(restoreMaterial, both);
    expect(restored.clips.map((c) => c.start)).toEqual([0, 4, 6, 8]);
    expect(trackClock(restored.clips)(5)?.address.sourceTime).toBe(5);
    expect(trackClock(restored.clips)(7)?.address.sourceTime).toBe(7);
  }
});

it('uses free time before moving or overwriting adjacent material on a speed change', () => {
  const part = { ...first, sourceEnd: 4 };
  const next = { ...first, id: 'next', start: 5, sourceStart: 4, sourceEnd: 9 };
  const row = { ...track, clips: [part, next] };
  const affected = new Set([part.id]);
  expect(() => speedLayout(row, affected, 0.5, false, 'free')).toThrow('occupied-clip');
  const shifted = speedLayout(row, affected, 0.5, false, 'shift');
  expect(shifted.clips[1]?.start).toBe(8);
  expect(shifted.shift).toBe(3);
  expect(shifted.removed).toEqual([]);
  const replaced = speedLayout(row, affected, 0.5, false, 'overwrite');
  expect(replaced.removed).toEqual([{ clip: next, start: 5, end: 8 }]);
  expect(replaced.shift).toBe(0);
  expect(next.start).toBe(5);
});
it('refuses closing occupied time on a synchronized row and skips the primary row', () => {
  const steps = closingSteps([{ start: 3, end: 6 }]);
  const keys = ['video:' + track.id];
  const impact = syncImpact(sequence, undefined, keys, new Set(), steps);
  expect(impact.blocked).toBe(track.id);
  expect(impact.shiftAt(6)).toBe(-3);
  expect(impact.shiftAt(2)).toBe(0);
  const skipped = syncImpact(sequence, undefined, keys, new Set([track.id]), steps);
  expect(skipped.tracks).toEqual([]);
  expect(skipped.blocked).toBeUndefined();
});

it('keeps the click and dissolve together only when a shorter edit closes the seam', () => {
  const split = divideClip(track, first.id, 10, ids);
  const joined = setJoin(split, first.id, split.clips[1]!.id, {
    type: 'dissolve',
    before: 0.4,
    after: 0.4,
  });
  const before = { ...sequence, tracks: [joined] };
  const speed = {
    kind: 'speed' as const,
    trackIds: [track.id],
    range: { start: 2, end: 10 },
    rate: 4,
  };
  const continuous = editSequence(before, speed, ids).tracks[0]!;
  expect(continuous.joins).toHaveLength(1);
  expect(trackClock(continuous.clips)(4.2)?.address.sourceTime).toBeCloseTo(10.2);
  for (const spacing of ['shift', 'free', 'overwrite'] as const) {
    const placed = editSequence(before, { ...speed, spacing }, ids).tracks[0]!;
    expect(placed.joins).toEqual([]);
    const at = trackClock(placed.clips);
    expect(at(4.2)).toBeUndefined();
    expect(at(10.2)?.address.sourceTime).toBeCloseTo(10.2);
  }
});

it('distinguishes displacement from erasure when extending an accelerated typing interval', () => {
  const fast = changeSpeed(track, { start: 2, end: 10 }, 4, ids);
  const range = { start: 2, end: 4 };
  const rate = 8 / 2.45;
  expect(() => changeSpeed(fast, range, rate, ids, undefined, false, 'free')).toThrow(
    'occupied-clip'
  );
  const moved = changeSpeed(fast, range, rate, ids, undefined, false, 'shift');
  expect(trackClock(moved.clips)(4.65)?.address.sourceTime).toBeCloseTo(10.2);
  const overwritten = changeSpeed(fast, range, rate, ids, undefined, false, 'overwrite');
  expect(overwritten.clips.at(-1)?.sourceStart).toBeCloseTo(10.45);
  expect(fast.clips.at(-1)?.sourceStart).toBe(10);
});

const shape = {
  sourceStart: 2,
  sourceEnd: 10,
  inSeconds: 0.4,
  outSeconds: 0.8,
  curve: 'smooth',
} as const;

it('plans one continuous ramp across cuts in the same take and preserves both lock modes', () => {
  const range = { start: 2, end: 10 };
  const divided = divideClip(track, first.id, 2.3125, identities());
  const clock = rangeSpeedMotion(divided, range)!;
  expect(clock).toMatchObject({ sourceStart: 2, sourceEnd: 10, holdSeconds: 0, duration: 8 });
  expect(rangeSpeedMotion(montage, range)).toBeUndefined();
  const gap = {
    ...divided,
    clips: divided.clips.map((clip, i) => ({ ...clip, start: clip.start + i })),
  };
  expect(rangeSpeedMotion(gap, range)).toBeUndefined();
  const smooth = SpeedRamp.create(shape, { mode: 'speed', rate: 4 });
  expect(() => previewRangeSpeed(gap, range, 4, 'ripple', smooth.store())).toThrow(
    'discontinuous-motion'
  );
  const fixed = SpeedRamp.create(shape, { mode: 'duration', duration: 2 });
  expect(fixed.profile.rate).toBeCloseTo(37 / 7, 12);
  for (const ramp of [smooth, fixed]) {
    const { rate, seconds } = ramp.profile;
    const planned = previewRangeSpeed(divided, range, rate, 'ripple', ramp.store());
    const row = changeSpeed(divided, range, rate, ids, undefined, false, 'ripple', ramp.store());
    expect(row.clips.map(({ id: _id, ...rest }) => rest)).toEqual(
      planned.layout.clips.map(({ id: _id, ...rest }) => rest)
    );
    expect(row.clips[1]?.ramp?.windowEnd).toBe(row.clips[2]?.ramp?.windowStart);
    const at = trackClock(row.clips);
    expect(at(2.2 + seconds)?.address.sourceTime).toBeCloseTo(10.2, 12);
    if (ramp === smooth) {
      expect(seconds).toBeCloseTo(2.45, 12);
      expect(at(2.2)?.address.sourceTime).toBeCloseTo(2.3125, 12);
      const linear = ramp.withCurve('linear');
      expect(linear.requested).toEqual(ramp.requested);
      expect(linear.profile.seconds).toBe(ramp.profile.seconds);
      const selection = { start: 2, end: 2 + seconds };
      const revised = changeSpeed(
        row,
        selection,
        rate,
        ids,
        undefined,
        false,
        'ripple',
        linear.store()
      );
      expect(trackClock(revised.clips)(2.2)?.address.sourceTime).toBeCloseTo(2.35, 12);
      const flat = changeSpeed(row, selection, rate, ids);
      expect(flat.clips.some((clip) => !!clip.ramp)).toBe(false);
      expect(trackClock(flat.clips)(4.2)?.address.sourceTime).toBeCloseTo(10.2, 12);
    }
  }
});

it('reports real overwrite losses and preserves the gap when a slower ramp shortens', () => {
  const initial = { start: 2, end: 10 };
  const fast = changeSpeed(track, initial, 4, ids);
  const range = { start: 2, end: 4 };
  const ramp = SpeedRamp.create(shape, { mode: 'speed', rate: 4 }).store();
  expect(() => previewRangeSpeed(fast, range, 4, 'free', ramp)).toThrow('occupied-clip');
  const preview = previewRangeSpeed(fast, range, 4, 'overwrite', ramp);
  expect(preview.layout.removed).toMatchObject([{ start: 4, end: 4.45 }]);
  const erased = changeSpeed(fast, range, 4, ids, undefined, false, 'overwrite', ramp);
  expect(erased.clips.at(-1)?.sourceStart).toBeCloseTo(10.45, 12);
  const moved = changeSpeed(fast, range, 4, ids, undefined, false, 'shift', ramp);
  expect(trackClock(moved.clips)(4.65)?.address.sourceTime).toBeCloseTo(10.2, 12);
  const stretched = planStretch(moved, moved.clips[1]!, 'end', -0.45, 'ripple')!;
  expect(stretched.clip.rate).toBeCloseTo(37 / 7, 12);
  expect(stretched.clip.ramp).toMatchObject({ mode: 'speed', inSeconds: 0.4, outSeconds: 0.8 });
  expect(stretched.layout.clips[2]!.start).toBeCloseTo(4, 12);
  const slow = changeSpeed(track, initial, 0.5, ids);
  const slowdown = SpeedRamp.create(shape, { mode: 'speed', rate: 0.5 }).store();
  for (const spacing of ['ripple', 'shift'] as const) {
    const result = changeSpeed(
      slow,
      { start: 2, end: 18 },
      0.5,
      ids,
      undefined,
      false,
      spacing,
      slowdown
    );
    const at = trackClock(result.clips);
    expect(at(spacing === 'ripple' ? 17.6 : 18.2)?.address.sourceTime).toBeCloseTo(10.2, 12);
    if (spacing === 'shift') expect(at(17.6)).toBeUndefined();
  }
});
