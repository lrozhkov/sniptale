import { expect, it } from 'vitest';
import { recordingSetSequence } from './recording-set';
import { parseReviewSequence } from './parser';
import { trackClock, sequenceDuration } from './clock';
import type { SequenceSource } from './model';

function source(id: string, role: 'display' | 'camera' = 'display'): SequenceSource {
  return {
    id,
    recording: { id, groupId: 'session', role },
    mediaId: 'recording:' + id,
    assetId: 'asset-' + id,
    duration: 8,
    size: 12,
    mimeType: 'video/mp4',
    width: 160,
    height: 90,
    hasAudio: id === 'primary',
  };
}
const ids = () => crypto.randomUUID();
const screen = [[400_000, 8_000_000, 0, 7_600_000]] as const;
const windowRuns = [[1_000_000, 7_000_000, 0, 6_000_000]] as const;

it('preserves the early camera, compact and retained PTS gaps and the background tail', () => {
  const result = recordingSetSequence(
    [
      { source: source('primary'), runs: screen, audioRuns: screen },
      { source: source('second'), runs: windowRuns, audioRuns: [] },
      {
        source: source('cam1', 'camera'),
        runs: [
          [0, 3_000_000, 0, 3_000_000],
          [5_000_000, 8_000_000, 3_000_000, 6_000_000],
        ],
        audioRuns: [],
      },
      {
        source: source('cam2', 'camera'),
        runs: [
          [0, 3_000_000, 0, 3_000_000],
          [5_000_000, 8_000_000, 5_000_000, 8_000_000],
        ],
        audioRuns: [],
      },
    ],
    9_000_000,
    ids
  );
  expect(parseReviewSequence(result)).toEqual(result);
  expect(sequenceDuration(result)).toBe(9);
  expect(result.tracks.map((t) => t.visible)).toEqual([true, false, false, false]);
  const [main, window, compact, retained] = result.tracks.map((t) => trackClock(t.clips));
  expect(main!(0.399)).toBeUndefined();
  expect(main!(0.4)?.address.sourceTime).toBe(0);
  expect(window!(1)?.address.sourceTime).toBe(0);
  expect(window!(7)).toBeUndefined();
  expect(compact!(0)?.address.sourceTime).toBe(0);
  expect(compact!(3 - 1 / 30)).toBeDefined();
  expect(compact!(3)).toBeUndefined();
  expect(compact!(5 - 1 / 30)).toBeUndefined();
  expect(compact!(5)?.address.sourceTime).toBe(3);
  expect(retained!(5)?.address.sourceTime).toBe(5);
  expect(compact!(8)).toBeUndefined();
  expect(result.sounds).toEqual([]);
  expect(result.tracks[2]?.webcam?.position).not.toEqual(result.tracks[3]?.webcam?.position);
});

it('keeps two cameras with identical content independently visible over the same file time', () => {
  const layers = ['primary', 'one', 'two'].map((id) => ({
    source: source(id, id === 'primary' ? 'display' : 'camera'),
    runs: screen,
    audioRuns: id === 'primary' ? screen : [],
  }));
  const result = recordingSetSequence(layers, 8_000_000, ids);
  expect(parseReviewSequence(result)).toEqual(result);
  expect(result.tracks.map((track) => track.visible)).toEqual([true, false, false]);
  const cameras = result.tracks.slice(1);
  expect(cameras[0]!.webcam?.position).not.toEqual(cameras[1]!.webcam?.position);
  expect(cameras.map((t) => t.clips[0]?.sourceId)).toEqual(['one', 'two']);
  expect(cameras[0]!.clips[0]!.occurrenceId).not.toBe(cameras[1]!.clips[0]!.occurrenceId);
});

it('keeps AAC running over a picture gap without retaining a second copy', () => {
  const result = recordingSetSequence(
    [
      {
        source: source('primary'),
        runs: [
          [0, 2_000_000, 0, 2_000_000],
          [3_000_000, 8_000_000, 3_000_000, 8_000_000],
        ],
        audioRuns: [[0, 8_000_000, 0, 8_000_000]],
      },
      { source: source('second'), runs: windowRuns, audioRuns: [] },
    ],
    8_000_000,
    ids
  );
  expect(parseReviewSequence(result)).toEqual(result);
  expect(result.tracks[0]?.clips.every((clip) => clip.audio?.detached)).toBe(true);
  expect(result.sounds).toMatchObject([
    { start: 0, sourceStart: 0, sourceEnd: 8, lane: 'voiceover' },
  ]);
  expect(() => recordingSetSequence([], 8_000_000, ids)).toThrow();
});

it('maps one file clock to session time even if AAC begins earlier or finishes later', () => {
  for (const [first, videoEnd, audioEnd] of [
    [41_666, 11_625_000, 10_986_666],
    [33_333, 3_066_666, 3_093_333],
  ] as const) {
    const end = Math.max(videoEnd, audioEnd);
    const shift = 250_000;
    const result = recordingSetSequence(
      [
        {
          source: { ...source('primary'), duration: end / 1e6 },
          runs: [[shift + first, shift + videoEnd, first, videoEnd]],
          audioRuns: [[shift, shift + audioEnd, 0, audioEnd]],
        },
        { source: source('second'), runs: [[0, 1_000_000, 0, 1_000_000]], audioRuns: [] },
      ],
      shift + end,
      ids
    );
    expect(parseReviewSequence(result)).toEqual(result);
    expect(sequenceDuration(result)).toBeCloseTo((shift + end) / 1e6, 8);
    const clock = trackClock(result.tracks[0]!.clips);
    expect(clock(shift / 1e6)).toBeUndefined();
    expect(clock((first + shift) / 1e6)?.address.sourceTime).toBe(first / 1e6);
    expect(clock((videoEnd + shift - 1) / 1e6)).toBeDefined();
    expect(clock((videoEnd + shift + 1) / 1e6)).toBeUndefined();
    expect(result.tracks[0]!.clips[0]!.audio?.detached).toBe(true);
    expect(result.sounds).toMatchObject([
      { start: shift / 1e6, sourceStart: 0, sourceEnd: audioEnd / 1e6 },
    ]);
  }
});
