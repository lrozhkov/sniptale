import { SpeedRamp } from '../speed-ramp';
import { readSpeedRamps } from '../speed-ramp-storage';
import { expect, it } from 'vitest';
import { differenceOfSequence, replaySequenceChange } from './change';
import { parseReviewSequence, parseSequenceChange } from './parser';
import { stretchClip, trimSourceAtDelta, rangeSpeedMotion } from './clips';
import { sequenceDuration, trackClock, spanDuration, clipEnd, spanSegments } from './clock';
import { editSequence, type SequenceCommand } from './commands';
import { sequenceFixture } from './test-support';
import { createSequenceAudioPlan, sequenceTrackHasAudio } from './audio';
import type { ReviewSequence } from './model';

const project = sequenceFixture();
const source = project.sources[0]!;
const other = { ...source, id: 'B', mediaId: 'media-B', assetId: 'bytes-B', duration: 4 };
let serial = 0;
const ids = () => 'created-' + ++serial;
const apply = (before: ReviewSequence, command: SequenceCommand) =>
  editSequence(before, command, ids);
const second = apply(project, {
  kind: 'insert',
  trackId: 'camera',
  newTrack: true,
  time: 2,
  source: other,
  ripple: false,
});
const trackId = 'screen';

it('uses the space vacated by a move before shifting later clips for a library insert', () => {
  const moved = apply(project, {
    kind: 'move',
    trackId,
    toTrackId: trackId,
    clipId: 'a1',
    time: 3,
    ripple: false,
  });
  const result = apply(moved, {
    kind: 'insert',
    trackId,
    time: 1,
    source: other,
    ripple: true,
    newTrack: false,
  });
  expect(result.tracks[0]!.clips.map((clip) => clip.start)).toEqual([1, 5]);
});

it('protects gain boundaries in the gap before a clip when stretching its start', () => {
  const gain = { id: 'quiet', start: 3, end: 5.5, volume: 0.25, fadeIn: 0, fadeOut: 0 };
  const quiet = apply(project, { kind: 'gain', trackId, gain });
  const trimmed = apply(quiet, {
    kind: 'trim',
    trackId,
    clipId: 'a1',
    edge: 'start',
    sourceTime: 5,
  });
  expect(trimmed.tracks[0]!.gains).toEqual([gain]);
  const change = {
    kind: 'speed',
    trackIds: [trackId],
    range: { start: 5, end: 12 },
    anchorEnd: true,
  } as const;
  const track = trimmed.tracks[0]!;
  expect(stretchClip(track, track.clips[0]!, 'start', -3)).toBeNull();
  expect(() => apply(trimmed, { ...change, rate: 0.7 })).toThrow('occupied-effect');
  const stretched = apply(trimmed, { ...change, rate: 7 / 9 });
  expect(stretched.tracks[0]!.gains).toHaveLength(1);
  expect(stretched.tracks[0]!.gains[0]!.start).toBe(3);
  expect(stretched.tracks[0]!.gains[0]!.end).toBeCloseTo(3 + (0.5 * 9) / 7, 6);
});

it('stretches only moving footage, leaving a hold and the camera on their own clocks', () => {
  const freeze = {
    id: 'hold',
    at: 3,
    frameTime: 3,
    frameDuration: 0.04,
    shiftCamera: false,
    shiftAudio: true,
    duration: 2,
  };
  const held = apply(second, { kind: 'hold', trackId, clipId: 'a1', hold: freeze });
  const anchored = apply(held, {
    kind: 'speed',
    trackIds: [trackId],
    range: { start: 0, end: 14 },
    anchorEnd: true,
    rate: 4 / 3,
  });
  const clip = anchored.tracks[0]!.clips[0]!;
  expect(clip).toEqual({ ...held.tracks[0]!.clips[0], rate: 4 / 3, start: 3 });
  expect(sequenceDuration(anchored)).toBe(14);
  expect(anchored.tracks[1]).toBe(held.tracks[1]);
  const mix = createSequenceAudioPlan(anchored);
  expect(mix(5.5).map((part) => part.sourceId)).not.toContain('A');
  expect(mix(8)).toContainEqual(
    expect.objectContaining({ sourceId: 'A', sourceTime: 4, rate: 4 / 3 })
  );
});

it('keeps every clip untouched when a source replacement is incompatible or a lane is locked', () => {
  const replace = {
    kind: 'replace-source',
    sourceId: 'A',
    source: { ...other, duration: 12 },
  } as const;
  for (const candidate of [
    source,
    other,
    { ...replace.source, width: 900 },
    { ...replace.source, hasAudio: false },
  ])
    expect(() => apply(project, { ...replace, source: candidate })).toThrow('incompatible-source');
  for (const duplicate of ['first', 'initial-occurrence'])
    expect(() => editSequence(project, replace, () => duplicate)).toThrow('duplicate-occurrence');
  const locked = apply(project, { kind: 'lock', trackId, locked: true });
  expect(() => apply(locked, replace)).toThrow('track-locked');
  const detached = apply(project, { kind: 'detach', trackId, clipId: 'a1', lane: 'voiceover' });
  expect(() => editSequence(detached, replace, ids, new Set(['voiceover']))).toThrow(
    'track-locked'
  );
  expect(detached.sounds[0]?.sourceId).toBe('A');
});
const clipId = 'a1';
const range = { start: 2, end: 6 };

it('does not modify an unlocked clip when a second selected track is locked', () => {
  const camera = second.tracks[1]!;
  const locked = apply(second, { kind: 'lock', trackId: camera.id, locked: true });
  const group = [clipId, camera.clips[0]!.id];
  expect(() => apply(locked, { kind: 'remove', trackId, clipId, group, ripple: false })).toThrow(
    'track-locked'
  );
  expect(locked.tracks[0]).toBe(second.tracks[0]);
  expect(locked.tracks[0]!.clips[0]!.id).toBe(clipId);
});

it('targets a second audio stream without touching the silent first recording', () => {
  const sequence = { ...second, sources: [{ ...source, hasAudio: false }, other] };
  const active = sequence.tracks[1]!;
  const trackId = active.id;
  expect(sequenceTrackHasAudio(sequence, sequence.tracks[0])).toBe(false);
  expect(sequenceTrackHasAudio(sequence, active)).toBe(true);
  const audio = { muted: false, volume: 0.8 };
  expect(() => apply(sequence, { kind: 'track-audio', trackId: 'screen', audio })).toThrow(
    'missing-audio-source'
  );
  const set = apply(sequence, { kind: 'track-audio', trackId, audio });
  const level = apply(set, {
    kind: 'gain',
    trackId,
    gain: { ...range, id: 'quiet', volume: 0.25, fadeIn: 0, fadeOut: 0 },
  });
  const target = { kind: 'clip-audio', trackId, clipId: active.clips[0]!.id } as const;
  const louder = apply(level, { ...target, patch: { volume: 1.6 } });
  expect(createSequenceAudioPlan(louder)(3)).toMatchObject([{ sourceId: 'B', volume: 0.4 }]);
  const reset = apply(louder, { ...target, patch: { volume: null } });
  expect(createSequenceAudioPlan(reset)(3)).toMatchObject([{ sourceId: 'B', volume: 0.2 }]);
  expect(apply(reset, { kind: 'remove-gain', trackId, gainId: 'quiet' })).toStrictEqual(set);
});

it('refuses detached audio pieces shorter than the editor precision at either edge', () => {
  const detached = apply(project, { kind: 'detach', trackId, clipId, lane: 'music' });
  const soundId = detached.sounds[0]!.id;
  for (const time of [0.000000392, 11.999999608]) {
    expect(() =>
      apply(detached, { kind: 'sound', soundId, edit: { kind: 'split', time } })
    ).toThrow('invalid-sound-boundary');
  }
  const minimum = apply(detached, { kind: 'sound', soundId, edit: { kind: 'split', time: 0.001 } });
  expect(minimum.sounds).toHaveLength(2);
});

it('splits, trims, moves and removes one detached signal through a playing hold and a gain ramp', () => {
  const before = apply(project, {
    kind: 'hold',
    trackId,
    clipId,
    hold: {
      id: 'stay',
      at: 2,
      duration: 1,
      frameTime: 2,
      frameDuration: 0.04,
      shiftAudio: false,
      shiftCamera: false,
    },
  });
  const level = apply(before, {
    kind: 'gain',
    trackId,
    gain: { ...range, id: 'fade', volume: 0.2, fadeIn: 2, fadeOut: 2 },
  });
  const transfer = { kind: 'detach', trackId, clipId, lane: 'voiceover' } as const;
  const lock = new Set(['voiceover'] as const);
  expect(() => editSequence(level, transfer, ids, lock)).toThrow('track-locked');
  const detached = apply(level, transfer);
  const soundId = detached.sounds[0]!.id;
  const cut = { kind: 'sound', soundId, edit: { kind: 'split', time: 2.5 } } as const;
  expect(() => editSequence(detached, cut, ids, lock)).toThrow('track-locked');
  const result = apply(detached, cut);
  const secondId = result.sounds[1]!.id;
  const initial = createSequenceAudioPlan(level);
  const split = createSequenceAudioPlan(result);
  for (const time of [2, 2.25, 2.5, 2.75, 4, 5, 11]) {
    expect(split(time)).toHaveLength(1);
    expect(split(time)[0]!.volume).toBeCloseTo(initial(time)[0]!.volume, 10);
    expect(split(time)[0]!.sourceTime).toBeCloseTo(initial(time)[0]!.sourceTime, 10);
  }
  const trim = apply(result, {
    kind: 'sound',
    soundId: secondId,
    edit: { kind: 'trim-start', time: 3 },
  });
  const shorter = apply(trim, {
    kind: 'sound',
    soundId: secondId,
    edit: { kind: 'trim-end', time: 6 },
  });
  const moved = apply(shorter, {
    kind: 'sound',
    soundId: secondId,
    edit: { kind: 'move', time: 8 },
  });
  expect(createSequenceAudioPlan(moved)(8)[0]!.sourceTime).toBe(3);
  expect(createSequenceAudioPlan(moved)(8)[0]!.volume).toBeCloseTo(initial(3)[0]!.volume, 10);
  expect(createSequenceAudioPlan(moved)(11)).toEqual([]);
  expect(
    apply(moved, { kind: 'sound', soundId: secondId, edit: { kind: 'remove' } }).sounds
  ).toEqual([result.sounds[0]]);
  expect(moved.tracks).toEqual(detached.tracks);
});

it('reorders adjacent clips with no gap only on an explicit same-track ripple move', () => {
  const timeline = apply(project, {
    kind: 'insert',
    trackId,
    newTrack: false,
    source: other,
    time: 3,
    ripple: true,
  });
  const middle = timeline.tracks[0]!.clips[1]!;
  const move = {
    kind: 'move',
    trackId,
    clipId: middle.id,
    time: 0,
    toTrackId: trackId,
    ripple: true,
    closeGap: true,
  } as const;
  const before = apply(timeline, move);
  expect(before.tracks[0]!.clips.map(({ sourceId, start }) => [sourceId, start])).toEqual([
    ['B', 0],
    ['A', 4],
    ['A', 7],
  ]);
  expect(apply(before, { ...move, time: 3 })).toEqual(timeline);
  expect(() => apply(timeline, { ...move, kind: 'duplicate' })).toThrow('invalid-reorder');
  expect(() => apply(timeline, { ...move, ripple: false })).toThrow('invalid-reorder');
});

it('changes rate and linked sound with a single partition, preserving silent files and gaps', () => {
  const inserted = apply(project, {
    kind: 'insert',
    trackId,
    time: 4,
    newTrack: false,
    ripple: true,
    source: { ...other, hasAudio: false },
  });
  const command = {
    kind: 'speed',
    trackIds: [trackId],
    range: { start: 2, end: 10 },
    rate: 2,
    audio: 'mute',
  } as const;
  const fast = apply(inserted, command);
  expect(
    fast.tracks[0]!.clips.map(({ sourceId, start, rate, audio }) => [
      sourceId,
      start,
      rate,
      audio?.speedMode,
    ])
  ).toEqual([
    ['A', 0, 1, undefined],
    ['A', 2, 2, 'mute'],
    ['B', 3, 2, undefined],
    ['A', 5, 2, 'mute'],
    ['A', 6, 1, undefined],
  ]);
  expect(apply(fast, { ...command, range: { start: 2.5, end: 5.5 } })).toBe(fast);
  const audible = apply(fast, { ...command, range: { start: 2, end: 3 }, audio: 'speed' });
  expect(audible.tracks[0]!.clips[1]!.audio?.speedMode).toBe('speed');
  expect(audible.tracks[0]!.clips[3]!.audio?.speedMode).toBe('mute');
  expect(sequenceDuration(audible)).toBe(sequenceDuration(fast));
});

it('edits consecutive holds by id and removes the last held-only clip without a zero span', () => {
  const hold = {
    id: 'one',
    at: 2,
    duration: 2,
    frameTime: 1.99,
    frameDuration: 0.04,
    shiftAudio: true,
    shiftCamera: false,
  };
  const one = apply(project, { kind: 'hold', trackId, clipId, hold });
  const two = apply(one, { kind: 'hold', trackId, clipId, hold: { ...hold, id: 'two' } });
  const command = { kind: 'update-hold', trackId, clipId, holdId: 'one' } as const;
  const changed = apply(two, {
    ...command,
    patch: { duration: 0.5, shiftAudio: false, shiftCamera: true },
  });
  expect(sequenceDuration(changed)).toBe(14.5);
  expect(trackClock(changed.tracks[0]!.clips)(2.5)?.address.hold?.id).toBe('two');
  expect(changed.tracks[0]!.clips[0]!.holds[1]).toEqual({ ...hold, id: 'two' });
  expect(() => apply(two, { ...command, patch: { duration: 0.039 } })).toThrow('invalid-hold');
  expect(() => apply(two, { ...command, patch: { at: 14 } })).toThrow('invalid-hold');
  const moved = apply(changed, { ...command, patch: { at: 6 } });
  expect(trackClock(moved.tracks[0]!.clips)(8.2)?.address.sourceTime).toBe(1.99);
  const removed = apply(changed, { ...command, patch: null });
  expect(sequenceDuration(removed)).toBe(14);
  expect(() => apply(removed, { ...command, patch: null })).toThrow('missing-hold');
  const left = apply(one, { kind: 'split', trackId, clipId, time: 2 });
  const middleId = left.tracks[0]!.clips[1]!.id;
  const middle = apply(left, { kind: 'split', trackId, clipId: middleId, time: 4 });
  const result = apply(middle, { ...command, clipId: middleId, patch: null });
  expect(result.tracks[0]!.clips).toHaveLength(2);
  expect(sequenceDuration(result)).toBe(12);
});

it('mutes only an explicitly independent new layer and never the destination track', () => {
  const independent = {
    kind: 'insert',
    trackId: 'other',
    newTrack: true,
    source: other,
    time: 0,
    ripple: false,
    mute: true,
  } as const;
  const sequence = apply(project, independent);
  expect(sequence.tracks.map((track) => track.audio.muted)).toEqual([false, true]);
  expect(second.tracks.map((track) => track.audio.muted)).toEqual([false, false]);
  expect(() => apply(project, { ...independent, trackId, newTrack: false })).toThrow(
    'invalid-insert-mute'
  );
});

it('rejects locked, repeated, stale and wrongly scoped bindings without changing the owner', () => {
  const bind = {
    kind: 'binding',
    trackId,
    clipId,
    before: null,
    after: { kind: 'focus', itemId: 'target', time: 'material', position: 'layer' },
  } as const;
  const attached = apply(project, bind);
  const snapshot = structuredClone(attached);
  expect(() => apply(attached, bind)).toThrow('invalid-binding');
  expect(() =>
    apply(project, {
      kind: 'binding',
      trackId,
      before: null,
      after: bind.after,
    })
  ).toThrow('invalid-binding');
  const link = attached.tracks[0]!.clips[0]!.bindings![0]!;
  const remove = { ...bind, before: link, after: null };
  const locked = apply(attached, { kind: 'lock', trackId, locked: true });
  expect(() => apply(locked, remove)).toThrow('track-locked');
  expect(() => apply(attached, { ...remove, before: { ...link, itemId: 'other' } })).toThrow(
    'before-mismatch'
  );
  expect(apply(attached, { ...bind, before: link })).toBe(attached);
  expect(apply(attached, remove)).toEqual(project);
  expect(attached).toEqual(snapshot);
});

it('keeps all video layers independent and drops unused active references on removal of the first', () => {
  const front = apply(second, { kind: 'order', trackId, index: 1 });
  expect(front.tracks.map((track) => track.id)).toEqual(['camera', 'screen']);
  expect(front.tracks[0]).toBe(second.tracks[1]);
  const shifted = apply(front, { kind: 'shift', trackId: 'camera', seconds: 3 });
  expect(shifted.tracks[0]?.clips[0]?.start).toBe(5);
  expect(shifted.tracks[1]).toBe(project.tracks[0]);
  const deleted = apply(shifted, { kind: 'delete-track', trackId });
  expect(deleted.sources).toEqual([other]);
  expect(sequenceDuration(deleted)).toBe(9);
  const empty = apply(deleted, { kind: 'delete-track', trackId: 'camera' });
  expect(empty.sources).toEqual([]);
  expect(sequenceDuration(empty)).toBe(0);
  expect(sequenceDuration(apply(empty, { kind: 'background', range: { start: 0, end: 14 } }))).toBe(
    14
  );
});

it('applies one rate to explicitly selected tracks, with no change on lock or identical rate', () => {
  const speed = { kind: 'speed', trackIds: [trackId], range, rate: 2 } as const;
  const single = apply(second, speed);
  expect(single.tracks[1]).toBe(second.tracks[1]);
  expect(sequenceDuration(single)).toBe(10);
  expect(apply(single, { ...speed, range: { start: 2, end: 4 } })).toBe(single);
  const both = { ...speed, trackIds: [trackId, 'camera'] };
  const joint = apply(second, both);
  expect(joint.tracks[1]?.clips[0]?.rate).toBe(2);
  const locked = apply(second, { kind: 'lock', trackId: 'camera', locked: true });
  const snapshot = structuredClone(locked);
  expect(() => apply(locked, both)).toThrow('track-locked');
  expect(locked).toEqual(snapshot);
});

it('rejects overlaps, stale targets, reused identities and source changes before publication', () => {
  const added = apply(project, {
    kind: 'insert',
    source: other,
    trackId,
    time: 6,
    ripple: true,
    newTrack: false,
  });
  expect(() => apply(added, { kind: 'trim', trackId, clipId, sourceTime: 7, edge: 'end' })).toThrow(
    'clip-overlap'
  );
  expect(() => apply(added, { kind: 'shift', trackId, seconds: -2 })).toThrow();
  expect(() =>
    apply(added, {
      kind: 'insert',
      source: { ...source, size: 200 },
      trackId,
      time: 0,
      newTrack: false,
      ripple: true,
    })
  ).toThrow('changed-source');
  expect(() => apply(added, { kind: 'remove', trackId, clipId: 'missing', ripple: true })).toThrow(
    'missing-clip'
  );
  expect(() =>
    editSequence(project, { kind: 'split', trackId, clipId, time: 1 }, () => clipId)
  ).toThrow('duplicate-identity');
  expect(() =>
    apply(project, { kind: 'trim', trackId, clipId, edge: 'end', sourceTime: 13 })
  ).toThrow('invalid-span');
  expect(added.tracks[0]?.clips).toHaveLength(3);
});

it('retains the outgoing join through a split but never transfers it onto an unrelated neighbour', () => {
  const split = apply(project, { kind: 'split', trackId, clipId, time: 6 });
  const rightId = split.tracks[0]!.clips[1]!.id;
  const join = apply(split, {
    kind: 'join',
    trackId,
    leftId: clipId,
    rightId,
    settings: { type: 'dissolve', before: 0.4, after: 0.4 },
  });
  const again = apply(join, { kind: 'split', trackId, clipId, time: 3 });
  expect(again.tracks[0]?.joins[0]?.leftId).toBe(again.tracks[0]?.clips[1]?.id);
  const inserted = apply(again, {
    kind: 'insert',
    trackId,
    source: other,
    time: 6,
    newTrack: false,
    ripple: true,
  });
  expect(inserted.tracks[0]?.joins).toHaveLength(0);
});

it('moves to a vacant layer and duplicates a new occurrence sharing the same bytes', () => {
  const divided = apply(second, { kind: 'split', trackId, clipId, time: 2 });
  const move = {
    kind: 'move',
    trackId,
    clipId,
    time: 0,
    toTrackId: 'camera',
    ripple: false,
  } as const;
  const moved = apply(divided, move);
  expect(moved.tracks[0]?.clips).toHaveLength(1);
  expect(moved.tracks[1]?.clips[0]?.occurrenceId).toBe('first');
  const copy = apply(divided, { ...move, kind: 'duplicate' });
  expect(copy.sources).toHaveLength(2);
  expect(copy.tracks[1]?.clips[0]?.occurrenceId).not.toBe('first');
  expect(copy.tracks[1]?.clips[0]?.sourceId).toBe('A');
});

it('keeps an independent tail and retains the resource only used by transferred audio', () => {
  const detach = { kind: 'detach', trackId, clipId, lane: 'music' } as const;
  expect(() => editSequence(project, detach, ids, new Set(['music']))).toThrow('track-locked');
  const audio = apply(sequenceFixture(24), detach);
  const cut = apply(audio, { kind: 'cut', trackId, mode: 'ripple', range: { start: 10, end: 13 } });
  expect(sequenceDuration(cut)).toBe(24);
  expect(trackClock(cut.tracks[0]!.clips)(10)?.address.sourceTime).toBe(13);
  const soundOnly = apply(cut, { kind: 'delete-track', trackId });
  expect(soundOnly.sources[0]?.id).toBe('A');
  expect(sequenceDuration(soundOnly)).toBe(24);
});

it('keeps the original source address and gap through a hold, trim and translation', () => {
  const held = apply(project, {
    kind: 'hold',
    trackId,
    clipId,
    hold: {
      id: 'pause',
      at: 2,
      duration: 3,
      frameDuration: 0.04,
      frameTime: 2,
      shiftAudio: false,
      shiftCamera: false,
    },
  });
  const shifted = apply(held, { kind: 'shift', trackId, seconds: 2 });
  const trimmed = apply(shifted, { kind: 'trim', trackId, clipId, edge: 'start', sourceTime: 1 });
  expect(sequenceDuration(trimmed)).toBe(17);
  const at = trackClock(trimmed.tracks[0]!.clips);
  expect(at(2.5)).toBeUndefined();
  expect(at(4.5)?.address.hold?.offset).toBe(0.5);
});

it('drops position keys inside removed material and keeps the key on its right edge', () => {
  const keys = [0, 1, 2].map((time) => ({
    ...project.tracks[0]!.position,
    id: String(time),
    time,
    transition: { type: 'none', duration: 0 } as const,
  }));
  const divided = apply(
    { ...project, tracks: [{ ...project.tracks[0]!, positions: keys }] },
    { kind: 'split', trackId, clipId, time: 2 }
  );
  const result = apply(divided, { kind: 'remove', trackId, clipId, ripple: true });
  expect(result.tracks[0]!.positions).toEqual([{ ...keys[2], time: 0 }]);
});

it('manages named empty tracks', () => {
  let sequence = project;
  for (let i = 0; i < 40; i++)
    sequence = apply(sequence, { kind: 'add-track', trackId: 'layer-' + i });
  expect(sequence.tracks).toHaveLength(41);
  expect(sequenceDuration(sequence)).toBe(sequenceDuration(project));
  const trackId = 'layer-39';
  const rename = { kind: 'rename-track', trackId, name: '  Камера  ' } as const;
  expect(() => apply(sequence, { kind: 'add-track', trackId })).toThrow();
  expect(() => apply(apply(sequence, { kind: 'lock', trackId, locked: true }), rename)).toThrow();
  const named = apply(sequence, rename);
  expect(parseReviewSequence(named)?.tracks.at(-1)).toMatchObject({ name: 'Камера', clips: [] });
  const change = parseSequenceChange(differenceOfSequence(sequence, named))!;
  expect(replaySequenceChange(named, change, 'undo')).toEqual(sequence);
  expect(replaySequenceChange(sequence, change, 'redo')).toEqual(named);
  expect(apply(named, { ...rename, name: ' ' })).toEqual(sequence);
  const moved = apply(named, { kind: 'order', trackId, index: 0 });
  expect(moved.tracks[0]?.name).toBe('Камера');
  const filled = apply(moved, {
    kind: 'insert',
    trackId,
    newTrack: false,
    time: 0,
    source,
    ripple: false,
  });
  expect(filled.tracks[0]?.clips).toHaveLength(1);
  expect(apply(filled, { kind: 'delete-track', trackId }).sources).toEqual(project.sources);
});

it('preserves animation phases on both sides of a ripple and leaves a timeline style fixed', () => {
  const track = project.tracks[0]!;
  const styles = [
    {
      id: 'recording',
      start: 1,
      end: 7,
      appearance: {},
      enter: { type: 'dissolve' as const, duration: 5 },
    },
    { id: 'pinned', binding: 'timeline' as const, start: 8, end: 9, appearance: {} },
  ];
  const result = apply(
    { ...project, tracks: [{ ...track, styles }] },
    {
      kind: 'cut',
      trackId,
      mode: 'ripple',
      discard: true,
      range: { start: 2, end: 4 },
    }
  );
  expect(result.tracks[0]!.styles).toMatchObject([
    { start: 1, end: 2, phaseOut: 5 },
    { start: 2, end: 5, phaseIn: 3 },
    styles[1]!,
  ]);
});

it('round trips a track matte and blend through history without baking the source', () => {
  const value = {
    blend: 'multiply',
    mask: { sourceId: 'matte', inverted: true, feather: 8 },
  } as const;
  const styled = apply(project, { kind: 'layer-style', trackId, value });
  expect(parseReviewSequence(styled)?.tracks[0]?.layerStyle).toEqual(value);
  const change = parseSequenceChange(differenceOfSequence(project, styled))!;
  expect(replaySequenceChange(styled, change, 'undo')).toEqual(project);
  expect(replaySequenceChange(project, change, 'redo')).toEqual(styled);
  expect(apply(styled, { kind: 'layer-style', trackId, value: {} })).toEqual(project);
});

it('loads a track with reset appearance without forcing layer composition', () => {
  const input = { ...project, tracks: project.tracks.map((item) => ({ ...item, layerStyle: {} })) };
  expect(parseReviewSequence(input)).toEqual(project);
  expect(input.tracks[0]?.layerStyle).toEqual({});
});

const ramp = SpeedRamp.create(
  { sourceStart: 2, sourceEnd: 10, inSeconds: 0.4, outSeconds: 0.8, curve: 'smooth' },
  { mode: 'speed', rate: 4 }
)
  .lock('duration')
  .store();
const curved = apply(project, {
  kind: 'speed',
  trackIds: [trackId],
  range: { start: 2, end: 10 },
  rate: 4,
  spacing: 'ripple',
  ramp,
});

it('preserves the parent window when a hold splits into a motionless piece and a moving tail', () => {
  const middle = curved.tracks[0]!.clips[1]!;
  const held = apply(curved, {
    kind: 'hold',
    trackId,
    clipId: middle.id,
    hold: {
      id: 'pause',
      at: 6,
      duration: 1,
      frameTime: 5.98,
      frameDuration: 0.04,
      shiftCamera: false,
      shiftAudio: true,
    },
  });
  const piece = held.tracks[0]!.clips[1]!;
  const pause = spanSegments(piece).find((part) => part.freezeId === 'pause')!;
  expect(pause.resultStart).toBeCloseTo(3.15, 12);
  expect(spanDuration(piece)).toBeCloseTo(3.45, 12);
  expect(
    rangeSpeedMotion(held.tracks[0]!, { start: pause.resultStart, end: pause.resultEnd })
  ).toBeUndefined();
  const before = apply(held, { kind: 'split', trackId, clipId: piece.id, time: pause.resultEnd });
  const split = apply(before, {
    kind: 'split',
    trackId,
    clipId: piece.id,
    time: pause.resultStart,
  });
  const [, left, still, right] = split.tracks[0]!.clips;
  expect(still!.ramp!.windowStart).toBe(still!.ramp!.windowEnd);
  expect(clipEnd(still!)).toBeCloseTo(pause.resultEnd, 12);
  expect(spanDuration(still!)).toBe(1);
  expect(left!.ramp!.windowEnd).toBe(right!.ramp!.windowStart);
  expect(right!.ramp!.windowStart).toBeCloseTo(1.15, 12);
  expect(right!.ramp!.windowEnd).toBeCloseTo(2.45, 12);
  expect(spanDuration(right!)).toBeCloseTo(1.3, 12);
  expect(trackClock([right!])(right!.start + 0.1)?.address.sourceTime).toBeCloseTo(6.4, 12);
  expect(parseReviewSequence(split, readSpeedRamps)).toEqual(split);
});

it('rolls and trims through the same curve and continues at normal speed beyond its parent', () => {
  const clip = curved.tracks[0]!.clips[1]!;
  const split = apply(curved, { kind: 'split', trackId, clipId: clip.id, time: 2.2 });
  const partner = split.tracks[0]!.clips[2]!;
  const rolled = apply(split, {
    kind: 'trim',
    trackId,
    clipId: clip.id,
    partnerId: partner.id,
    edge: 'end',
    sourceTime: trimSourceAtDelta(split.tracks[0]!.clips[1]!, 'end', 0.1),
  });
  const at = trackClock(rolled.tracks[0]!.clips);
  expect(rolled.tracks[0]!.clips[2]!.start).toBeCloseTo(2.3, 12);
  expect(at(2.2)?.address.sourceTime).toBeCloseTo(2.3125, 12);
  expect(at(4.65)?.address.sourceTime).toBeCloseTo(10.2, 12);
  const single = { ...curved, tracks: [{ ...curved.tracks[0]!, clips: [clip] }] };
  const trim = { kind: 'trim', trackId, clipId: clip.id, edge: 'start' } as const;
  const shorter = apply(single, { ...trim, sourceTime: 2.3125 });
  const start = shorter.tracks[0]!.clips[0]!;
  expect(start.start).toBeCloseTo(2.2, 12);
  const extended = apply(shorter, { ...trim, sourceTime: trimSourceAtDelta(start, 'start', -1.2) });
  const parts = extended.tracks[0]!.clips;
  expect(parts).toHaveLength(2);
  expect(parts[0]?.rate).toBe(1);
  expect(parts[1]?.ramp).toEqual(ramp);
  expect(trackClock(parts)(1.5)?.address.sourceTime).toBeCloseTo(1.5, 12);
  expect(trackClock(parts)(2.2)?.address.sourceTime).toBeCloseTo(2.3125, 12);
  expect(() => apply(single, { ...trim, edge: 'end', sourceTime: 13 })).toThrow();
});
