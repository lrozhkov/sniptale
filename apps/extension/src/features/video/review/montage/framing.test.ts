import { expect, it } from 'vitest';
import { createQuickEditAdvancedContent } from '../advanced/defaults';
import { captureTrackRange } from './composition-media';
import { clipFramingSchema, hasFramingPixels } from './framing';
import { applySequenceChange, planSequenceEdit } from './history';
import type { ClipFraming, ReviewSequence } from './model';
import { parseReviewSequence, parseSequenceOperation } from './parser';
import { sequenceFixture } from './test-support';

const initial = sequenceFixture();
const source = initial.sources[0]!;
const track = initial.tracks[0]!;
const clip = track.clips[0]!;
const ids = () => crypto.randomUUID();
const insert = {
  kind: 'insert',
  trackId: 'other',
  time: 0,
  source,
  newTrack: true,
  ripple: false,
} as const;
const header: ClipFraming = {
  crop: { x: 0, y: 0, width: 1, height: 144 / 1080 },
  basis: { x: 0.1, y: 0, width: 0.8, height: 0.5 },
  fit: 'contain',
  scale: 1.5,
  offsetX: -0.25,
  offsetY: 0.05,
  anchor: { x: 0.5, y: 0, atX: 0.5, atY: 0 },
};

function frame(sequence: ReviewSequence, value: ClipFraming | null, clipId = clip.id) {
  return planSequenceEdit(sequence, { kind: 'clip-framing', changes: [{ clipId, value }] }, ids);
}

it('keeps legacy layout absent through reading and only opts in by a reversible action', () => {
  expect(initial.canvasLayout).toBe(true);
  const { canvasLayout: _layout, ...legacy } = initial;
  expect(parseReviewSequence(legacy)).toEqual(legacy);
  expect(parseReviewSequence({ ...legacy, canvasLayout: false })).toBeNull();
  expect(parseReviewSequence({ ...legacy, defaultFit: 'auto' })).toBeNull();
  const command = { kind: 'canvas-layout', enabled: true } as const;
  const content = {
    ...createQuickEditAdvancedContent(),
    canvas: { width: 1280, height: 720, crop: header.crop! },
  };
  expect(() => planSequenceEdit(legacy, command, ids, undefined, content)).toThrow(
    'canvas-crop-active'
  );
  expect(
    planSequenceEdit(legacy, { ...command, enabled: false }, ids, undefined, content)
  ).toBeNull();
  const { after, change } = planSequenceEdit(legacy, command, ids)!;
  expect(after).toEqual(initial);
  expect(planSequenceEdit(after, command, ids)).toBeNull();
  const saved = parseSequenceOperation({
    id: 'layout',
    at: 1,
    target: 'sequence',
    action: command.kind,
    change,
  })!;
  expect(
    parseSequenceOperation({
      ...saved,
      change: { ...change, framing: { ...change.framing!, index: 1 } },
    })
  ).toBeNull();
  expect(applySequenceChange(after, saved.change, 'undo')).toEqual(legacy);
  expect(applySequenceChange(legacy, saved.change, 'redo')).toEqual(initial);
  expect(() => applySequenceChange(initial, saved.change, 'redo')).toThrow('before-mismatch');
  expect(planSequenceEdit(after, { ...command, enabled: false }, ids)?.after).toEqual(legacy);
});

it('copies only the current default to new ordinary inserts and leaves camera layout alone', () => {
  const withFit = planSequenceEdit(initial, { kind: 'framing-default', fit: 'cover' }, ids)!.after;
  const added = planSequenceEdit(withFit, insert, ids)!.after;
  const reset = planSequenceEdit(added, { kind: 'framing-default', fit: 'auto' }, ids)!.after;
  expect(reset).not.toHaveProperty('defaultFit');
  expect(reset.tracks[0]).toEqual(track);
  expect(reset.tracks[1]?.clips[0]?.framing).toEqual({ fit: 'cover' });
  const third = planSequenceEdit(reset, { ...insert, trackId: 'third' }, ids)!.after;
  expect(third.tracks[2]?.clips[0]).not.toHaveProperty('framing');
  const camera = planSequenceEdit(withFit, { ...insert, camera: true }, ids)!.after;
  const append = planSequenceEdit(
    camera,
    { ...insert, time: source.duration, newTrack: false },
    ids
  )!.after;
  expect(append.tracks[1]?.webcam?.enabled).toBe(true);
  expect(append.tracks[1]?.clips.map((item) => item.framing)).toEqual([undefined, undefined]);
});

it('keeps split pieces independent and duplicates the original framing despite a new default', () => {
  const before = frame({ ...initial, defaultFit: 'cover' }, header)!.after;
  const split = planSequenceEdit(
    before,
    { kind: 'split', trackId: track.id, clipId: clip.id, time: 4 },
    ids
  )!.after;
  const right = split.tracks[0]!.clips[1]!;
  expect(right.framing).toEqual(header);
  const leftOnly = frame(split, null, right.id)!.after;
  const copied = planSequenceEdit(
    leftOnly,
    {
      kind: 'duplicate',
      trackId: track.id,
      toTrackId: track.id,
      clipId: clip.id,
      time: source.duration,
      ripple: false,
    },
    ids
  )!.after;
  expect(copied.tracks[0]?.clips.map((item) => item.framing)).toEqual([header, undefined, header]);
  expect(right.framing).toEqual(header);
  expect(parseReviewSequence(JSON.parse(JSON.stringify(copied)))).toEqual(copied);
});

it('edits across tracks as one change, with no partial result on an unavailable target', () => {
  const before = planSequenceEdit(initial, insert, ids)!.after;
  const other = before.tracks[1]!;
  const changes = [
    { clipId: clip.id, value: header },
    { clipId: other.clips[0]!.id, value: { crop: header.crop! } },
  ];
  const command = { kind: 'clip-framing' as const, changes };
  const locked = { ...before, tracks: [track, { ...other, locked: true }] };
  expect(() => planSequenceEdit(locked, command, ids)).toThrow('track-locked');
  expect(() =>
    planSequenceEdit(before, { ...command, changes: [...changes, changes[0]!] }, ids)
  ).toThrow('duplicate-identity');
  expect(() =>
    planSequenceEdit(
      before,
      { ...command, changes: [...changes, { clipId: 'missing', value: header }] },
      ids
    )
  ).toThrow('missing-clip');
  expect(before.tracks[0]?.clips[0]).not.toHaveProperty('framing');
  const { after, change } = planSequenceEdit(before, command, ids)!;
  expect(after.tracks.map((item) => item.clips[0]?.framing)).toEqual([
    header,
    { crop: header.crop },
  ]);
  expect(applySequenceChange(after, change, 'undo')).toEqual(before);
  expect(applySequenceChange(before, change, 'redo')).toEqual(after);
  expect(planSequenceEdit(after, command, ids)).toBeNull();
  expect(planSequenceEdit(after, { ...command, changes: [] }, ids)).toBeNull();
  expect(frame(initial, { scale: 1, offsetX: 0, offsetY: 0 })).toBeNull();
  expect(frame(initial, null)).toBeNull();
});

it('refuses edits on a cut but restores its framing', () => {
  const cut = planSequenceEdit(
    frame(initial, header)!.after,
    { kind: 'cut', trackId: track.id, mode: 'ripple', range: { start: 2, end: 6 } },
    ids
  )!.after;
  const removed = cut.tracks[0]!.clips.find((item) => item.cut)!;
  expect(() => frame(cut, null, removed.id)).toThrow('missing-clip');
  const restored = planSequenceEdit(
    cut,
    { kind: 'restore', trackId: track.id, cutId: removed.cut!.id },
    ids
  )!.after;
  expect(restored.tracks[0]?.clips.every((item) => !item.cut && item.framing)).toBe(true);
  expect(restored.tracks[0]?.clips.find((item) => item.id === removed.id)?.framing).toEqual(header);
});

it('rejects invalid bounds, offsets, anchors, scales and unrecognized fields on admission', () => {
  for (const framing of [
    { fit: 'auto' },
    { scale: 0.009 },
    { scale: 21 },
    { scale: NaN },
    { offsetX: -20.01 },
    { offsetY: Infinity },
    { anchor: { x: 0, y: 0, atX: 1.01, atY: 1 } },
    { crop: { ...header.crop, x: -0.1 } },
    { basis: { ...header.basis, width: 1 } },
    { crop: { ...header.crop, z: true } },
    { scale: 1, unknown: true },
  ]) {
    expect(clipFramingSchema.safeParse(framing).success).toBe(false);
    expect(
      parseReviewSequence({ ...initial, tracks: [{ ...track, clips: [{ ...clip, framing }] }] })
    ).toBeNull();
  }
});

it('checks the physical pixel limit for clips, history replay and frozen composition ranges', () => {
  const x = 1919 / source.width;
  const y = 1079 / source.height;
  const pixel = { x, y, width: 1 - x, height: 1 - y };
  const tiny = { ...pixel, width: 0.99 / source.width };
  const narrow = { ...pixel, height: 0.99 / source.height };
  const { after, change } = frame(initial, { crop: pixel, basis: pixel })!;
  expect(parseReviewSequence(after)).toEqual(after);
  expect(hasFramingPixels({ crop: narrow }, source)).toBe(false);
  expect(() => frame(initial, { crop: tiny })).toThrow('invalid-clip-framing');
  expect(() => frame(initial, { basis: narrow })).toThrow('invalid-clip-framing');
  const smaller = { ...initial, sources: [{ ...source, width: 960 }] };
  expect(() => applySequenceChange(smaller, change, 'redo')).toThrow('invalid-clip-framing');
  const fragment = captureTrackRange(after.tracks[0]!, { start: 0, end: 2 })!;
  const composition = { initial: { items: [{ id: track.id, fragment }] }, points: [] };
  const saved = frame({ ...after, composition }, null)!.after;
  expect(saved.tracks[0]?.clips[0]?.framing).toBeUndefined();
  expect(fragment.montage?.clips[0]?.framing).toEqual({ crop: pixel, basis: pixel });
  expect(parseReviewSequence(saved)).toEqual(saved);
  expect(parseReviewSequence({ ...smaller, composition })).toBeNull();
});
