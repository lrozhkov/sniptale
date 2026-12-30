import { SpeedRamp } from '../speed-ramp';
import { expect, it } from 'vitest';
import { editSequence } from './commands';
import {
  sequenceBoundaries,
  sequenceOutput,
  effectiveSequence,
  resultToAuthoredTime,
} from './output';
import { sequenceFixture } from './test-support';

let serial = 0;
const id = () => String(++serial);

it('ends export at the last clip after moving it beyond the edit and back', () => {
  const move = (time: number) =>
    ({
      kind: 'move',
      trackId: 'screen',
      toTrackId: 'screen',
      clipId: 'a1',
      ripple: false,
      time,
    }) as const;
  const moved = editSequence(sequenceFixture(), move(3), id);
  expect(sequenceOutput(moved).duration).toBe(15);
  const restored = editSequence(moved, move(0), id);
  expect(sequenceOutput(restored).duration).toBe(12);
});

it('preserves packets across a neutral split and translates only independent cuts to the muxer', () => {
  const split = editSequence(
    sequenceFixture(),
    { kind: 'split', trackId: 'screen', clipId: 'a1', time: 4.5 },
    id
  );
  expect(sequenceOutput(split, [0, 12])).toMatchObject({
    native: true,
    cuts: [],
    mix: false,
    duration: 12,
  });
  const cut = editSequence(
    split,
    { kind: 'cut', trackId: 'screen', range: { start: 2, end: 6 }, mode: 'ripple' },
    id
  );
  expect(sequenceOutput(cut, [0, 2, 6, 12])).toMatchObject({
    native: false,
    cuts: [{ start: 2, end: 6 }],
    mix: false,
    duration: 8,
  });
  expect(sequenceOutput(cut, [0, 2, 12]).cuts).toBeNull();
  expect(sequenceBoundaries(cut, 'A', [0, 1, 2, 3, 4, 5, 6, 7, 12])).toEqual([0, 1, 2, 3, 8]);
});

it('uses result time for B and repeated A and rejects direct copy across discontinuities', () => {
  const initial = sequenceFixture();
  const insert = {
    kind: 'insert',
    time: 5,
    trackId: 'screen',
    ripple: true,
    newTrack: false,
  } as const;
  const appended = editSequence(
    initial,
    {
      ...insert,
      source: { ...initial.sources[0]!, id: 'B', assetId: 'b', mediaId: 'b', duration: 4 },
    },
    id
  );
  expect(sequenceOutput(appended)).toMatchObject({ cuts: null, mix: true, duration: 16 });
  expect(sequenceBoundaries(appended, 'B', [0, 1, 4])).toEqual([0, 5, 6, 9, 16]);
  const repeat = editSequence(initial, { ...insert, source: initial.sources[0]! }, id);
  expect(sequenceOutput(repeat)).toMatchObject({ cuts: null, mix: true, duration: 24 });
  expect(sequenceBoundaries(repeat, 'A', [0, 3, 6, 12])).toEqual([0, 3, 5, 8, 11, 17, 18, 24]);
});

it('processes a local volume change without forcing video compression', () => {
  const sequence = editSequence(
    sequenceFixture(),
    { kind: 'clip-audio', trackId: 'screen', clipId: 'a1', patch: { volume: 0.5 } },
    id
  );
  expect(sequenceOutput(sequence)).toMatchObject({ cuts: [], mix: true, native: true });
});

it('projects both edges of adjacent hidden holds without moving the other track or losing edits', () => {
  const base = sequenceFixture();
  const original = base.tracks[0]!;
  const hold = {
    id: 'freeze',
    at: 3,
    frameTime: 3,
    frameDuration: 1 / 30,
    duration: 2,
    shiftCamera: false,
    shiftAudio: true,
  };
  const track = {
    ...original,
    clips: [{ ...original.clips[0]!, holds: [hold, { ...hold, id: 'next', duration: 1 }] }],
  };
  const authored = { ...base, tracks: [track, original] };
  const basic = effectiveSequence(authored, 'basic');
  expect(basic.tracks[1]).toBe(original);
  expect(sequenceOutput(basic).duration).toBe(12);
  expect(resultToAuthoredTime(track, 3, 'end')).toBe(3);
  expect(resultToAuthoredTime(track, 3)).toBe(6);
  expect(resultToAuthoredTime(track, 7)).toBe(10);
  expect(effectiveSequence(authored, 'advanced')).toBe(authored);
  expect(sequenceOutput(authored).duration).toBe(15);
});

it('uses corrected physical clock boundaries without permitting a direct download', () => {
  const offset = editSequence(
    sequenceFixture(),
    { kind: 'sync', trackId: 'screen', clipId: 'a1', seconds: 1 },
    id
  );
  expect(sequenceOutput(offset)).toMatchObject({ native: false, cuts: null });
  expect(sequenceBoundaries(offset, 'A', [0, 4, 8, 12])).toEqual([0, 1, 5, 9, 12]);
});

it('keeps the independently timed soundtrack tail even when muted and uses its tempo', () => {
  const base = sequenceFixture();
  const sound = {
    binding: 'timeline' as const,
    id: 'music',
    assetId: 'tone',
    timelineStart: 10,
    duration: 8,
    tempo: 2,
    sourceOffset: 0,
    volume: 1,
    muted: true,
    fadeIn: 0,
    fadeOut: 0,
  };
  const audio = { original: { muted: false, volume: 1 }, music: [sound], voiceover: [] };
  expect(sequenceOutput(base, [], audio)).toMatchObject({
    duration: 14,
    native: false,
    cuts: null,
  });
  expect(
    sequenceOutput(base, [], { ...audio, music: [{ ...sound, dormant: true }] })
  ).toMatchObject({ duration: 12, native: true });
});

it('uses exact independent packet keys after fractional ripple edits', () => {
  const ripple = (start: number, end: number) => ({
    kind: 'cut' as const,
    trackId: 'screen',
    mode: 'ripple' as const,
    discard: true,
    range: { start, end },
  });
  const sequence = editSequence(
    editSequence(sequenceFixture(4), ripple(0.4, 0.8), id),
    ripple(2, 2.4),
    id
  );
  const keys = Array.from({ length: 11 }, (_, i) => (i * 4) / 10);
  expect(sequenceOutput(sequence, keys).cuts).toMatchObject([
    { start: 0.4, end: 0.8 },
    { start: 2.4, end: 2.8, requestedStart: 2.4, requestedEnd: 2.8 },
  ]);
  keys[6] = 2.400002;
  expect(sequenceOutput(sequence, keys).cuts).toBeNull();
});

it('preserves the physical sample timestamp through a neutral fractional split', () => {
  const split = editSequence(
    sequenceFixture(),
    { kind: 'split', trackId: 'screen', clipId: 'a1', time: 0.3 },
    id
  );
  expect(sequenceBoundaries(split, 'A', [0, 0.9, 12])).toEqual([0, 0.9, 12]);
});

it('requires a rendered picture in both modes even with no other changes to the packets', () => {
  const source = sequenceFixture();
  const sequence = editSequence(
    source,
    {
      kind: 'clip-framing',
      changes: [{ clipId: 'a1', value: { crop: { x: 0, y: 0, width: 1, height: 0.2 } } }],
    },
    id
  );
  for (const mode of ['advanced', 'basic'] as const) {
    expect(sequenceOutput(effectiveSequence(sequence, mode), [0, 12])).toMatchObject({
      native: false,
      cuts: null,
      mix: false,
    });
  }
});

it('places shifted keyframes on both sides of a hold inside a ramp', () => {
  const sequence = sequenceFixture();
  const clip = sequence.tracks[0]!.clips[0]!;
  clip.sourceStart = 1;
  clip.sourceEnd = 4;
  clip.syncOffset = 1;
  clip.rate = 2;
  clip.ramp = SpeedRamp.create(
    { sourceStart: 1, sourceEnd: 4, inSeconds: 1, outSeconds: 0, curve: 'smooth' },
    { mode: 'speed', rate: 2 }
  ).store();
  clip.holds = [
    {
      id: 'hold',
      at: 2.5,
      frameTime: 2.5,
      frameDuration: 1 / 30,
      duration: 1,
      shiftCamera: false,
      shiftAudio: true,
    },
  ];
  expect(sequenceBoundaries(sequence, 'A', [0, 0.59375, 1.5, 2, 3])).toEqual([
    0, 0.5, 1, 2.25, 2.75,
  ]);
  expect(sequenceOutput(sequence)).toMatchObject({ native: false, cuts: null, duration: 2.75 });
});
