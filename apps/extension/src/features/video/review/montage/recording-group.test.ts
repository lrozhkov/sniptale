import { SpeedRamp, movingTimeAt } from '../speed-ramp';
import { readSpeedRamps } from '../speed-ramp-storage';
import { clipEnd, trackClock } from './clock';
import { expect, it } from 'vitest';
import { applySequenceChange, planRecordingGroup, planSequenceEdit } from './history';
import { parseReviewSequence, parseSequenceChange } from './parser';
import {
  recordedOffset,
  recordingSpan,
  previewRecordingSpeed,
  previewMicrophoneSpeed,
} from './recording-group';
import type { SequenceSource } from './model';
import { sequenceFixture } from './test-support';
import { createSequenceAudioPlan } from './audio';

const base = sequenceFixture();
function source(
  id: string,
  role: 'display' | 'camera' | 'microphone',
  startedAt?: number
): SequenceSource {
  return {
    ...base.sources[0]!,
    id,
    assetId: 'asset-' + id,
    mediaId: 'recording:' + id,
    recording: {
      id,
      role,
      groupId: 'g',
      ...(startedAt === undefined ? {} : { startedAt }),
      ...(role === 'display' ? { sharedAudioId: 'system' } : {}),
    },
    ...(role === 'microphone' ? { width: 0, height: 0, mimeType: 'audio/webm' } : {}),
    ...(role === 'camera' ? { hasAudio: false } : {}),
  };
}
const screen = source('A', 'display', 5);
const late = source('B', 'display', 7);
const camera = source('C', 'camera', 3);
const microphone = source('M', 'microphone');
const sequence = { ...base, sources: [screen] };
const ids = () => crypto.randomUUID();

it('aligns the recording on its selected screen with one reversible operation and one shared sound', () => {
  expect(recordedOffset(screen, late)).toBe(2);
  expect(recordedOffset(late, screen)).toBe(-2);
  expect(recordedOffset(screen, microphone)).toBeUndefined();
  const { after, change } = planRecordingGroup(
    sequence,
    [
      { source: camera, offset: recordedOffset(screen, camera)! },
      { source: late, offset: recordedOffset(screen, late)! },
      { source: microphone, offset: 1.75 },
    ],
    ids
  );
  expect(after.tracks.map((track) => track.clips[0]?.sourceId)).toEqual(['A', 'B', 'C']);
  expect(after.tracks[0]?.position.layout).toEqual({ kind: 'full' });
  expect(after.tracks[1]?.position.layout).toEqual({ kind: 'full' });
  expect(after.tracks[1]?.webcam).toBeUndefined();
  expect(after.tracks[1]?.clips[0]).toMatchObject({ start: 2, sourceStart: 0 });
  expect(after.tracks[2]?.clips[0]).toMatchObject({ start: 0, sourceStart: 2 });
  expect(after.tracks[2]?.webcam?.position.layout.kind).toBe('window');
  expect(after.sounds[0]).toMatchObject({ sourceId: 'M', lane: 'voiceover', start: 1.75 });
  const audio = createSequenceAudioPlan(after);
  expect(audio(1).map((part) => part.sourceId)).toEqual(['A']);
  expect(audio(3).map((part) => [part.sourceId, part.sourceTime])).toEqual([
    ['A', 3],
    ['M', 1.25],
  ]);
  expect(parseReviewSequence(after)).toEqual(after);
  expect(parseSequenceChange(change)).toEqual(change);
  expect(applySequenceChange(after, change, 'undo')).toEqual(sequence);
  expect(applySequenceChange(sequence, change, 'redo')).toEqual(after);
  const removed = planSequenceEdit(after, { kind: 'delete-track', trackId: 'screen' }, ids)!;
  expect(removed.after.tracks[0]?.clips[0]?.start).toBe(2);
  expect(removed.after.sounds).toEqual(after.sounds);
});

it('uses the insertion default for additional displays and keeps the recording camera automatic', () => {
  const { after } = planRecordingGroup(
    { ...sequence, defaultFit: 'cover' },
    [
      { source: camera, offset: 0 },
      { source: late, offset: 2 },
    ],
    ids
  );
  expect(after.tracks.map((track) => track.clips[0]?.framing)).toEqual([
    undefined,
    { fit: 'cover' },
    undefined,
  ]);
});

it('rejects invalid groups, duplicate, malformed and non-overlapping members before publication', () => {
  const candidate = (member: SequenceSource) =>
    planRecordingGroup(
      sequence,
      [
        { source: late, offset: 1 },
        { source: member, offset: 0 },
      ],
      ids
    );
  expect(() => candidate(late)).toThrow('recording-member');
  expect(() => candidate(screen)).toThrow('recording-member');
  expect(() =>
    candidate({ ...camera, recording: { ...camera.recording!, groupId: 'another' } })
  ).toThrow('recording-member');
  expect(() => candidate({ ...microphone, hasAudio: false })).toThrow('recording-microphone');
  expect(() =>
    candidate({ ...microphone, recording: { ...microphone.recording!, role: 'display' } })
  ).toThrow('invalid-source');
  for (const offset of [-12, NaN, Infinity])
    expect(() => recordingSpan({ source: late, offset })).toThrow('recording-offset');
  expect(sequence.sources).toEqual([screen]);
  expect(sequence.tracks).toHaveLength(1);
});

it('keeps microphones distinct and bars audio-only originals from video clips', () => {
  const second = source('M2', 'microphone');
  const { after } = planRecordingGroup(
    sequence,
    [
      { source: microphone, offset: 0 },
      { source: second, offset: 0 },
    ],
    ids
  );
  expect(createSequenceAudioPlan(after)(1).map((part) => part.sourceId)).toEqual(['A', 'M', 'M2']);
  const track = after.tracks[0]!;
  expect(
    parseReviewSequence({
      ...after,
      tracks: [{ ...track, clips: [{ ...track.clips[0], sourceId: 'M' }] }],
    })
  ).toBeNull();
});

it('retimes a placed screen, camera and microphone as one operation or refuses the whole edit', () => {
  let index = 0;
  const next = () => 'placed-' + ++index;
  const placed = (offset: number) =>
    planRecordingGroup(
      sequence,
      [
        { source: camera, offset: -2 },
        { source: late, offset: 2 },
        { source: microphone, offset },
      ],
      next
    ).after;
  const row = placed(1.75);
  const ramp = SpeedRamp.create(
    { sourceStart: 2, sourceEnd: 10, curve: 'smooth', inSeconds: 0.4, outSeconds: 0.8 },
    { mode: 'speed', rate: 4 }
  ).store();
  const edit = (original: typeof row, locked = false) =>
    planSequenceEdit(
      original,
      {
        kind: 'speed',
        trackIds: original.tracks.map((track) => track.id),
        range: { start: 2, end: 10 },
        rate: 4,
        spacing: 'ripple',
        ramp,
        microphoneSourceIds: ['M'],
      },
      next,
      locked ? new Set(['voiceover']) : undefined,
      undefined,
      undefined,
      readSpeedRamps
    )!;
  const { after, change } = edit(row);
  const at = (index: number) => trackClock(after.tracks[index]!.clips)(2.2)?.address.sourceTime;
  expect(at(0)).toBeCloseTo(2.3125, 12);
  expect(at(1)).toBeCloseTo(0.3125, 12);
  expect(at(2)).toBeCloseTo(4.3125, 12);
  expect(
    createSequenceAudioPlan(after)(2.2).find(({ sourceId }) => sourceId === 'M')?.sourceTime
  ).toBeCloseTo(0.5625, 12);
  expect(parseReviewSequence(after, readSpeedRamps)).toEqual(after);
  expect(applySequenceChange(after, change, 'undo')).toEqual(row);
  expect(applySequenceChange(row, change, 'redo')).toEqual(after);
  expect(() => edit(row, true)).toThrow('track-locked');
  const held = (index: number, at: number) => {
    const track = row.tracks[index]!;
    return {
      ...track,
      clips: track.clips.map((clip) => ({
        ...clip,
        holds: [
          {
            id: next(),
            at,
            frameTime: at,
            frameDuration: 0.1,
            duration: 1,
            shiftAudio: true,
            shiftCamera: true,
          },
        ],
      })),
    };
  };
  const shared = (at: number) =>
    previewRecordingSpeed(row, held(0, 4), held(1, at), {
      range: { start: 2, end: 11 },
      rate: 4,
      ramp,
    });
  expect(shared(2).ramp?.sourceStart).toBe(0);
  expect(() => shared(3)).toThrow('recording-offset');
  const trimmed = placed(2.5);
  trimmed.sounds[0]!.sourceStart = 1;
  const before = structuredClone(trimmed);
  expect(() => edit(trimmed)).toThrow('recording-offset');
  expect(trimmed).toEqual(before);
});

it('clips late video and early microphone to their shared recording clock in both lock modes', () => {
  let serial = 0;
  const next = () => 'coverage-' + ++serial;
  const original = planRecordingGroup(
    sequence,
    [
      { source: camera, offset: 2.3125 },
      { source: microphone, offset: -3 },
    ],
    next
  ).after;
  const primary = original.tracks[0]!,
    member = original.tracks[1]!;
  const shape = {
    sourceStart: 2,
    sourceEnd: 10,
    curve: 'smooth',
    inSeconds: 0.4,
    outSeconds: 0.8,
  } as const;
  const range = { start: 2, end: 10 };
  const edit = (value: typeof original, command: Parameters<typeof planSequenceEdit>[1]) =>
    planSequenceEdit(value, command, next, undefined, undefined, undefined, readSpeedRamps)!;
  const targets = {
    kind: 'speed',
    trackIds: [primary.id, member.id],
    range,
    microphoneSourceIds: ['M'],
  } as const;
  for (const goal of [
    { mode: 'speed', rate: 4 },
    { mode: 'duration', duration: 2 },
    { mode: 'speed', rate: 0.5 },
    { mode: 'duration', duration: 16 },
  ] as const) {
    const motion = SpeedRamp.create(shape, goal);
    const command = {
      ...targets,
      spacing: 'ripple',
      rate: motion.profile.rate,
      ramp: motion.store(),
    } as const;
    const picture = previewRecordingSpeed(original, primary, member, command);
    const audio = previewMicrophoneSpeed(original, primary, 'M', command);
    const { after, change } = edit(original, command);
    const time = (sample: number) => 2 + movingTimeAt(motion.window(2, 10), sample);
    const video = after.tracks[1]!.clips[0]!,
      mic = after.sounds.find((s) => s.ramp)!;
    expect(video.start).toBeCloseTo(time(2.3125), 12);
    expect(video.ramp?.coverage).toEqual({ offset: 0.3125, length: 8 });
    expect(mic.ramp?.coverage).toEqual({ offset: 0, length: 8 });
    expect(clipEnd(mic)).toBeCloseTo(time(9), 12);
    expect(picture.layout.clips[0]!.start).toBe(video.start);
    expect(clipEnd(audio.clips.at(-1)!)).toBe(clipEnd(mic));
    const cameraAt = trackClock(after.tracks[1]!.clips);
    const soundAt = createSequenceAudioPlan(after);
    expect(cameraAt(time(2.125))).toBeFalsy();
    expect(cameraAt(time(2.5))?.address.sourceTime).toBeCloseTo(0.1875, 12);
    expect(cameraAt(time(9.5))?.address.sourceTime).toBeCloseTo(7.1875, 12);
    expect(soundAt(time(8.95)).find(({ sourceId }) => sourceId === 'M')?.sourceTime).toBeCloseTo(
      11.95,
      12
    );
    expect(soundAt(time(9.5)).some(({ sourceId }) => sourceId === 'M')).toBe(false);
    expect(parseReviewSequence(after)).toBeNull();
    expect(parseReviewSequence(after, readSpeedRamps)).toEqual(after);
    expect(parseSequenceChange(change, readSpeedRamps)).toEqual(change);
    expect(applySequenceChange(after, change, 'undo')).toEqual(original);
    expect(applySequenceChange(original, change, 'redo')).toEqual(after);
    const reset = edit(after, { ...targets, range: { start: 2, end: time(10) }, rate: 1 }).after;
    expect(reset.tracks[1]!.clips[0]!.start).toBeCloseTo(2.3125, 12);
    expect(clipEnd(reset.sounds.at(-1)!)).toBeCloseTo(9, 12);
  }
  const locked = { ...original, tracks: [primary, { ...member, locked: true }] };
  expect(() => edit(locked, { ...targets, rate: 2 })).toThrow('track-locked');
  const flat = edit(original, { ...targets, rate: 2 }).after;
  expect(flat.tracks[1]!.clips[0]!.start).toBeCloseTo(2.15625, 12);
  expect(clipEnd(flat.sounds.at(-1)!)).toBeCloseTo(5.5, 12);
});
