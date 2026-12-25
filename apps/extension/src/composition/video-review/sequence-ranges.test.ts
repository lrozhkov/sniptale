import { expect, it, vi } from 'vitest';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { editSequence } from '../../features/video/review/montage/commands';
import { effectiveSequence } from '../../features/video/review/montage/output';
import {
  sequenceBasicRange,
  sequenceGapAt,
  sequenceCutMarks,
  sequenceCutRange,
  sequenceEditRange,
  sequenceSimpleConflict,
  sequenceSpeedPieces,
} from './sequence-ranges';

const initial = sequenceFixture();
const source = {
  ...initial.sources[0]!,
  id: 'B',
  assetId: 'other',
  mediaId: 'portrait',
  duration: 4,
};
let next = 0;
const ids = () => 'part-' + next++;
const inserted = editSequence(
  initial,
  { kind: 'insert', trackId: 'screen', newTrack: false, ripple: true, time: 6, source },
  ids
);
const track = inserted.tracks[0]!;
const [first, middle, last] = track.clips;
const point = (time: number) => ({ kind: 'point' as const, time });
const range = (start: number, end: number) => ({ kind: 'range' as const, start, end });

it('selects a bounded gap including empty time before the first displayed clip', () => {
  const lane = { ...track, clips: [first!, last!] };
  expect(sequenceGapAt(lane, 7.25)).toEqual({ start: 6, end: 10 });
  expect(sequenceGapAt({ ...lane, gaps: [{ start: 6, end: 10 }] }, 6)).toEqual({
    start: 6,
    end: 10,
  });
  expect(sequenceGapAt(lane, 10)).toBeUndefined();
  expect(sequenceGapAt(track, 7)).toBeUndefined();
  expect(sequenceGapAt({ ...lane, clips: [last!] }, 7)).toEqual({ start: 0, end: 10 });
  expect(sequenceGapAt({ ...lane, clips: [first!] }, 7)).toBeUndefined();
});

it('requires a selected range and keeps its complete extent across a seam', () => {
  for (const kind of ['cut', 'background', 'speed'] as const) {
    expect(sequenceEditRange(kind, track, 16, point(5.5))).toBeUndefined();
    expect(sequenceEditRange(kind, track, 16, point(6))).toBeUndefined();
    expect(sequenceEditRange(kind, track, 16, range(6, 6))).toBeUndefined();
    expect(sequenceEditRange(kind, track, 16, range(9.95, 10))).toEqual({ start: 9.95, end: 10 });
    const short = sequenceEditRange(kind, track, 16, range(9.951, 10));
    if (kind === 'speed') expect(short).toBeUndefined();
    else expect(short).toEqual({ start: 9.951, end: 10 });
  }
  expect(sequenceEditRange('cut', track, 16, point(16))).toBeUndefined();
  expect(sequenceEditRange('cut', track, 16, range(5, 11))).toEqual({ start: 5, end: 11 });
  expect(sequenceEditRange('cut', track, 16, range(5, 17))).toEqual({ start: 5, end: 16 });
  expect(sequenceEditRange('cut', { ...track, locked: true }, 16, range(1, 2))).toBeUndefined();
  const gap = { ...track, clips: [first!, last!] };
  expect(sequenceEditRange('speed', gap, 16, point(7))).toBeUndefined();
  for (const kind of ['cut', 'background'] as const) {
    expect(sequenceEditRange(kind, gap, 16, range(5, 11))).toEqual({ start: 5, end: 11 });
    expect(sequenceEditRange(kind, gap, 16, range(5, 9))).toEqual({
      start: 5,
      end: kind === 'cut' ? 9 : 6,
    });
    expect(sequenceEditRange(kind, gap, 16, range(7, 11))).toEqual({
      start: kind === 'cut' ? 7 : 10,
      end: 11,
    });
    expect(sequenceEditRange(kind, gap, 16, range(6, 10))).toEqual(
      kind === 'cut' ? { start: 6, end: 10 } : undefined
    );
  }
  expect(
    sequenceSpeedPieces(gap, range(5, 11), 2).map(({ before, after }) => [before, after])
  ).toEqual([
    [1, 0.5],
    [1, 0.5],
  ]);
});

it('snaps each basic boundary on the physical source and reuses the A index across insertions', async () => {
  const read = vi.fn(async (sourceId: string) =>
    sourceId === 'A' ? [0, 2, 4, 6, 8, 10, 12] : [0, 1, 3, 4]
  );
  expect(await sequenceBasicRange(track, track, range(3.75, 7.2), read)).toEqual({
    start: 4,
    end: 7,
  });
  expect(read.mock.calls.map(([id]) => id)).toEqual(['A', 'B']);
  read.mockClear();
  expect(await sequenceBasicRange(track, track, range(3.75, 12.1), read)).toEqual({
    start: 4,
    end: 12,
  });
  expect(read.mock.calls).toEqual([['A']]);
  read.mockClear();
  expect(await sequenceBasicRange(track, track, range(6, 10), read)).toEqual({ start: 6, end: 10 });
  expect(read).not.toHaveBeenCalled();
  await expect(sequenceBasicRange(track, track, range(7.1, 7.2), read)).rejects.toThrow(
    'invalid-range'
  );
  await expect(sequenceBasicRange(track, track, range(6, 7.2), async () => [])).rejects.toThrow(
    'missing-boundaries'
  );
  const shifted = { ...track, clips: [first!, { ...middle!, syncOffset: 0.25 }, last!] };
  expect(await sequenceBasicRange(shifted, shifted, range(7.2, 9.3), read)).toEqual({
    start: 7.25,
    end: 9.25,
  });
});

it('keeps an endpoint on its own side of a hidden hold and refuses a simple cut through it', async () => {
  const hold = {
    id: 'held',
    at: 3,
    frameTime: 2.99,
    frameDuration: 0.04,
    duration: 1,
    shiftAudio: true,
    shiftCamera: false,
  };
  const held = editSequence(initial, { kind: 'hold', trackId: 'screen', clipId: 'a1', hold }, ids);
  const raw = held.tracks[0]!;
  const basic = effectiveSequence(held, 'basic').tracks[0]!;
  const read = async () => [0, 3, 6, 9, 12];
  expect(await sequenceBasicRange(basic, raw, range(0, 3), read)).toEqual({ start: 0, end: 3 });
  expect(await sequenceBasicRange(basic, raw, range(3, 6), read)).toEqual({ start: 4, end: 7 });
  expect(
    sequenceSimpleConflict(held, {
      kind: 'cut',
      trackId: 'screen',
      mode: 'ripple',
      range: range(2, 5),
    })
  ).toBe('hidden-freeze');
  expect(sequenceSpeedPieces(raw, range(2, 5), 2)).toMatchObject([{ before: 3, after: 2 }]);
});

it('restores a cross-file cut as one mark and never hides an existing ripple boundary', () => {
  for (const mode of ['ripple', 'background'] as const) {
    const edited = editSequence(
      inserted,
      { kind: 'cut', trackId: 'screen', range: { start: 5, end: 11 }, mode },
      ids
    ).tracks[0]!;
    const marks = sequenceCutMarks(edited);
    expect(marks).toHaveLength(1);
    expect(marks[0]!.duration).toBe(6);
    expect(sequenceCutRange(edited, marks[0]!.first.cut!.id)).toEqual({ start: 5, end: 11 });
    expect(() => sequenceCutRange(edited, 'missing')).toThrow('missing-cut');
    expect(sequenceEditRange('cut', edited, 16, range(4, 6))).toEqual({
      start: 4,
      end: mode === 'ripple' ? 6 : 5,
    });
    for (const action of ['ripple', 'background'] as const) {
      const selection = range(4, mode === 'ripple' ? 6 : 12);
      const project = { ...inserted, tracks: [edited] };
      const result = editSequence(
        project,
        { kind: 'cut', trackId: 'screen', mode: action, range: selection, discard: true },
        ids
      );
      const hidden = result.tracks[0]!.clips.filter((clip) => clip.cut);
      expect(hidden.map((clip) => clip.id)).toEqual(
        edited.clips.filter((clip) => clip.cut).map((clip) => clip.id)
      );
      expect(result.tracks[0]!.clips.filter((clip) => !clip.cut)).toMatchObject([
        { sourceEnd: 4 },
        { sourceStart: 8 },
      ]);
      const restored = editSequence(
        result,
        { kind: 'restore', trackId: 'screen', cutId: hidden[0]!.cut!.id },
        ids
      );
      expect(restored.tracks[0]!.clips.some((clip) => clip.cut)).toBe(false);
    }
  }
});

it.each(['ripple', 'background'] as const)(
  'discards two partial clips around a gap with %s',
  (mode) => {
    const cleared = editSequence(
      inserted,
      { kind: 'cut', trackId: 'screen', mode: 'background', discard: true, range: range(6, 10) },
      ids
    );
    const result = editSequence(
      cleared,
      { kind: 'cut', trackId: 'screen', mode, discard: true, range: range(5, 11) },
      ids
    );
    expect(result.tracks[0]!.clips).toMatchObject([
      { start: 0, sourceEnd: 5 },
      { start: mode === 'ripple' ? 5 : 11, sourceStart: 7 },
    ]);
    expect(result.tracks[0]!.gaps).toEqual(mode === 'ripple' ? undefined : [{ start: 5, end: 11 }]);
  }
);

it.each([
  [6, 10, 6],
  [7, 9, 8],
  [5, 8, 7],
  [8, 11, 8],
])('collapses only %s to %s in and around a stored gap', (start, end, landing) => {
  const cleared = editSequence(
    inserted,
    { kind: 'cut', trackId: 'screen', mode: 'background', discard: true, range: range(6, 10) },
    ids
  );
  const result = editSequence(
    cleared,
    { kind: 'cut', trackId: 'screen', mode: 'ripple', discard: true, range: range(start, end) },
    ids
  );
  expect(result.tracks[0]!.clips.at(-1)!.start).toBe(landing);
});
