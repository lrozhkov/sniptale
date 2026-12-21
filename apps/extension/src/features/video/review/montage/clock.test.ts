import { expect, it } from 'vitest';
import {
  clipEnd,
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
