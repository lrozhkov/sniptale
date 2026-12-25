import { expect, it } from 'vitest';
import { applySequenceChange, planRecordingGroup, planSequenceEdit } from './history';
import { parseReviewSequence, parseSequenceChange } from './parser';
import { recordedOffset, recordingSpan } from './recording-group';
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
