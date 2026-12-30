import { expect, it } from 'vitest';
import { SpeedRamp, speedRamp } from '../speed-ramp';
import {
  clipEnd,
  clipFadeWindows,
  previousInstant,
  resultAtAddress,
  sequenceDuration,
  spanSegments,
  trackClock,
} from './clock';
import { sequenceFixture } from './test-support';

const sequence = sequenceFixture();
const track = sequence.tracks[0]!;
const clip = track.clips[0]!;

it('addresses opposite sides of a direct join, gaps, and repeated frames by clip', () => {
  const left = { ...clip, sourceEnd: 7 };
  const right = { ...clip, id: 'a2', sourceStart: 5, start: 7, rate: 2 as const };
  const tail = { ...clip, id: 'a3', start: 12 };
  const at = trackClock([left, right, tail]);
  expect(at(7 - 1e-10)?.clip).toBe(left);
  expect(at(7)?.clip).toBe(right);
  expect(at(7.25)?.address).toEqual({ clipId: 'a2', sourceTime: 5.5 });
  expect(resultAtAddress(left, at(7.25)!.address)).toBeUndefined();
  expect(resultAtAddress(right, at(7.25)!.address)).toBe(7.25);
  expect(at(5.5)?.address).toEqual({ clipId: 'a1', sourceTime: 5.5 });
  expect(at(10.5)).toBeUndefined();
  expect(at(12)?.clip).toBe(tail);
  expect(at(24)).toBeUndefined();
  expect(at(NaN)).toBeUndefined();
});

it('retains the exact offset inside adjacent holds, including at a retimed boundary', () => {
  const hold = {
    id: 'f',
    at: 4,
    frameTime: 3.98,
    frameDuration: 0.04,
    duration: 1,
    shiftAudio: true,
    shiftCamera: false,
  };
  const held = {
    ...clip,
    rate: 2 as const,
    start: 3,
    holds: [hold, { ...hold, id: 'g', duration: 2 }],
  };
  const at = trackClock([held]);
  expect(clipEnd(held)).toBe(12);
  expect(at(5)?.address.hold).toEqual({ id: 'f', offset: 0 });
  expect(at(6.375)?.address).toEqual({
    clipId: clip.id,
    sourceTime: 3.98,
    hold: { id: 'g', offset: 0.375 },
  });
  expect(resultAtAddress(held, at(6.375)!.address)).toBe(6.375);
  expect(
    resultAtAddress(held, { clipId: clip.id, sourceTime: 3.98, hold: { id: 'f', offset: 1 } })
  ).toBeUndefined();
  expect(at(8)?.address).toEqual({ clipId: clip.id, sourceTime: 4 });
  expect(spanSegments(held).map((part) => part.rate)).toEqual([2, 0, 0, 2]);
});

it('separates layer visibility and mute from the content clock, and excludes collapsed tails', () => {
  const hidden = { ...clip, cut: { id: 'c', mode: 'background' as const } };
  const collapsed = { ...hidden, cut: { id: 'c', mode: 'ripple' as const } };
  const duration = (item: typeof clip) =>
    sequenceDuration({
      ...sequence,
      tracks: [{ ...track, visible: false, audio: { muted: true, volume: 0 }, clips: [item] }],
    });
  expect(trackClock([hidden])(1)).toBeUndefined();
  expect(duration(hidden)).toBe(12);
  expect(duration(collapsed)).toBe(0);
  expect(
    sequenceDuration({ ...sequence, tracks: [], backgrounds: [{ id: 'tail', start: 5, end: 14 }] })
  ).toBe(14);
  expect(
    sequenceDuration({
      ...sequence,
      sounds: [
        {
          ...clip,
          id: 'music',
          start: 12,
          offset: 0,
          lane: 'music',
          gains: [],
          audio: track.audio,
        },
      ],
    })
  ).toBe(24);
});

it.each([0.1, 1.3, 100])(
  'chooses the exact side of a join after fractional arithmetic on file position %s',
  (sourceStart) => {
    const left = { ...clip, sourceStart, sourceEnd: sourceStart + 0.2 };
    const right = { ...clip, id: 'b', start: 0.2 };
    const at = trackClock([left, right]);
    const before = at(0.19999999999999998);
    expect(before?.clip).toBe(left);
    expect(before?.address.sourceTime).toBeLessThan(left.sourceEnd);
    expect(at(0.2)?.clip).toBe(right);
    expect(trackClock([left, { ...right, start: 0.2000001 }])(0.20000005)).toBeUndefined();
  }
);

it('keeps the final representable file sample inside a translated clip', () => {
  const end = { ...clip, start: 16 };
  expect(resultAtAddress(end, { clipId: clip.id, sourceTime: previousInstant(12) })).toBe(
    previousInstant(28)
  );
  expect(resultAtAddress(end, { clipId: clip.id, sourceTime: 12 })).toBeUndefined();
});

const shape = {
  sourceStart: 2,
  sourceEnd: 10,
  inSeconds: 0.4,
  outSeconds: 0.8,
  curve: 'smooth',
} as const;

it('projects the four reference clocks through joins, a click and the final clip boundary', () => {
  for (const [goal, end, click, duration] of [
    [{ mode: 'duration', duration: 2 }, 4, 4.2, 6],
    [{ mode: 'speed', rate: 4 }, 4.45, 4.65, 6.45],
    [{ mode: 'duration', duration: 16 }, 18, 18.2, 20],
    [{ mode: 'speed', rate: 0.5 }, 17.4, 17.6, 19.4],
  ] as const) {
    const ramp = SpeedRamp.create(shape, goal);
    const middle = {
      ...clip,
      start: 2,
      sourceStart: 2,
      sourceEnd: 10,
      [speedRamp]: ramp,
    };
    const after = { ...clip, id: 'click', start: end, sourceStart: 10 };
    const clips = [{ ...clip, id: 'before', sourceEnd: 2 }, middle, after];
    const sample = trackClock(clips);
    expect(clipEnd(middle)).toBeCloseTo(end, 12);
    expect(sample(2)?.address).toEqual({ clipId: middle.id, sourceTime: 2 });
    expect(sample(previousInstant(end))?.address.sourceTime).toBeLessThan(10);
    expect(sample(end)?.clip).toBe(after);
    expect(sample(click)?.address.sourceTime).toBeCloseTo(10.2, 12);
    expect(resultAtAddress(after, { clipId: after.id, sourceTime: 10.2 })).toBeCloseTo(click, 12);
    const project = { ...sequence, tracks: [{ ...track, clips }] };
    expect(sequenceDuration(project)).toBeCloseTo(duration, 12);
    expect(sample(duration)).toBeUndefined();
    for (const sourceTime of [2.2, 3, 6, 8, 9.95]) {
      const result = resultAtAddress(middle, { clipId: middle.id, sourceTime })!;
      expect(sample(result)?.address.sourceTime).toBeCloseTo(sourceTime, 12);
      if (sourceTime === 6 && end === 4) expect(result).toBeCloseTo(2 + 34 / 37, 12);
    }
    expect(resultAtAddress(middle, { clipId: middle.id, sourceTime: 10 })).toBeUndefined();
  }
});

it('addresses a physical hold and a repeated slice of the same ramp by occurrence', () => {
  const ramp = SpeedRamp.create(shape, { mode: 'speed', rate: 4 });
  const held = {
    ...clip,
    start: 2,
    sourceStart: 2,
    sourceEnd: 10,
    [speedRamp]: ramp,
    holds: [
      {
        id: 'hold',
        at: 6,
        duration: 1,
        frameTime: 5.98,
        frameDuration: 0.04,
        shiftAudio: true,
        shiftCamera: true,
      },
    ],
  };
  const repeat = {
    ...held,
    id: 'again',
    occurrenceId: 'second',
    start: 12,
    sourceStart: 6,
    holds: [],
  };
  const after = { ...clip, id: 'click', start: 5.45, sourceStart: 10 };
  const sample = trackClock([held, after, repeat]);
  expect(clipEnd(held)).toBeCloseTo(5.45, 12);
  expect(sample(3.15)?.address.hold?.id).toBe('hold');
  const inside = sample(3.4)!.address;
  expect(inside.sourceTime).toBe(5.98);
  expect(inside.hold?.offset).toBeCloseTo(0.25, 12);
  expect(resultAtAddress(held, inside)).toBe(3.4);
  expect(sample(4.15)?.address).toEqual({ clipId: held.id, sourceTime: 6 });
  expect(sample(5.65)?.address.sourceTime).toBeCloseTo(10.2, 12);
  expect(clipEnd(repeat)).toBeCloseTo(13.3, 12);
  expect(sample(12.25)?.address).toEqual({ clipId: repeat.id, sourceTime: 7 });
  expect(resultAtAddress(held, sample(12.25)!.address)).toBeUndefined();
  expect(resultAtAddress(repeat, { clipId: repeat.id, sourceTime: 6.75 }, 0.25)).toBe(12.25);
  expect(sample(13.3)).toBeUndefined();
});

it('samples shifted source runs on their own file clock across a recording gap', () => {
  const sourceStart = 0.401123;
  const sourceEnd = 8.401123;
  const ramp = SpeedRamp.create({ ...shape, sourceStart, sourceEnd }, { mode: 'speed', rate: 4 });
  const first = { ...clip, start: 0.437001, sourceStart, sourceEnd, [speedRamp]: ramp };
  const next = { ...clip, id: 'next', start: 3.087001, sourceStart, sourceEnd };
  const sample = trackClock([first, next]);
  expect(sample(previousInstant(first.start))).toBeUndefined();
  expect(sample(first.start)?.address.sourceTime).toBe(sourceStart);
  expect(sample(2.99)).toBeUndefined();
  expect(sample(next.start)?.address).toEqual({ clipId: next.id, sourceTime: sourceStart });
  const shifted = resultAtAddress(
    first,
    { clipId: clip.id, sourceTime: sourceStart - 0.125 },
    0.125
  );
  expect(shifted).toBe(first.start);
  const ticks = [1, 200000, 399999, 400000, 1649999, 1650000, 2449999];
  for (const tick of ticks) {
    const result = first.start + tick / 1e6;
    const address = sample(result)!.address;
    const mapped = resultAtAddress(first, address)!;
    expect(Math.round(mapped * 1e6)).toBe(Math.round(result * 1e6));
    expect(Math.floor(sample(mapped)!.address.sourceTime * 30)).toBe(
      Math.floor(address.sourceTime * 30)
    );
  }
});

it('fits picture fades to the resolved ramp duration and reserves the join', () => {
  const before = { ...clip, id: 'before', sourceEnd: 2 };
  const middle = {
    ...clip,
    start: 2,
    sourceStart: 2,
    sourceEnd: 10,
    fadeIn: 1.5,
    fadeOut: 2,
    [speedRamp]: SpeedRamp.create(shape, { mode: 'speed', rate: 4 }),
  };
  const clips = [before, middle];
  const free = clipFadeWindows({ clips, joins: [] }).get(middle.id)!;
  expect(free.fadeIn).toBeCloseTo(1.05, 12);
  expect(free.fadeOut).toBeCloseTo(1.4, 12);
  const joined = clipFadeWindows({
    clips,
    joins: [
      {
        leftId: before.id,
        rightId: middle.id,
        settings: { type: 'dissolve', before: 0.3, after: 0.6 },
      },
    ],
  }).get(middle.id)!;
  expect(joined.fadeIn).toBe(0);
  expect(joined.fadeOut).toBeCloseTo(1.85, 12);
  expect(middle).toMatchObject({ fadeIn: 1.5, fadeOut: 2 });
});
