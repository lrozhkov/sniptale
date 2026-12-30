import { expect, it, vi } from 'vitest';
import { SpeedRamp } from '../../features/video/review/speed-ramp';
import { setJoin } from '../../features/video/review/montage/appearance';
import { divideClip } from '../../features/video/review/montage/clips';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import type { SequenceClip } from '../../features/video/review/montage/model';
import { prepareSequenceExecution } from '../../workflows/video-review/sequence-frames';
import { createReviewCommandFixture } from './editor-fixture.test-support';
import { stepReviewFrame } from './review-frame-step';

const context = createReviewCommandFixture(() => ({ time: 0, duration: 12 })).capture()!;
const sequence = sequenceFixture();
const track = sequence.tracks[0]!;
const clip = track.clips[0]!;
const execution = (clips: SequenceClip[]) =>
  prepareSequenceExecution({ ...sequence, tracks: [{ ...track, clips }] }, sequence.sources[0]!, {
    read: vi.fn(),
  });

function steps(clips: SequenceClip[], timestamps: number[]) {
  const view = execution(clips);
  const read = vi.fn(async () => async (time: number, direction: -1 | 1, end: number) => {
    const current = timestamps.findLastIndex((stamp) => stamp <= time && stamp < end);
    const index = time >= end && direction < 0 ? current : current + direction;
    return timestamps[index] ?? (direction < 0 ? 0 : end);
  });
  const move = (time: number, direction: -1 | 1) =>
    stepReviewFrame(context, view, time, direction, 30, { read, close: vi.fn() });
  return { move, read };
}

it('steps from the displayed VFR packet through both sides of a retimed repeated clip', async () => {
  const { move } = steps(
    [
      { ...clip, sourceEnd: 0.3 },
      { ...clip, id: 'repeat', start: 0.3, sourceEnd: 0.3, rate: 2 },
    ],
    [0, 0.1, 0.23, 0.3, 0.4]
  );
  expect(await move(0, -1)).toBe(0);
  expect(await move(0.05, 1)).toBeCloseTo(0.1);
  expect(await move(0.1, 1)).toBeCloseTo(0.23);
  expect(await move(0.23, 1)).toBeCloseTo(0.3);
  expect(await move(0.3, -1)).toBeCloseTo(0.23);
  expect(await move(0.3, 1)).toBeCloseTo(0.35);
  expect(await move(0.35, -1)).toBeCloseTo(0.3);
  expect(await move(0.45, -1)).toBeCloseTo(0.415);
});

it.each([30, 60])(
  'keeps neighbouring %i fps packets and maps slow motion to result time',
  async (fps) => {
    const { move } = steps([{ ...clip, rate: 0.5 }], [0, 1 / fps, 2 / fps]);
    expect(await move(0, 1)).toBeCloseTo(2 / fps, 8);
    expect(await move(4 / fps, -1)).toBeCloseTo(2 / fps, 8);
  }
);

it('steps on the composition clock through gaps, static images and held frames', async () => {
  const hold = {
    id: 'f',
    at: 1,
    frameTime: 0.9,
    frameDuration: 0.1,
    duration: 1,
    shiftAudio: true,
    shiftCamera: false,
  };
  for (const target of [
    { ...clip, start: 3 },
    { ...clip, still: true as const },
    { ...clip, holds: [hold] },
  ]) {
    const { move, read } = steps([target], []);
    expect(await move(1, 1)).toBeCloseTo(1 + 1 / 30, 8);
    expect(await move(1.5, -1)).toBeCloseTo(1.5 - 1 / 30, 8);
    expect(read).not.toHaveBeenCalled();
  }
});

it('uses the output clock for dissolves and layered pictures without opening a reader', async () => {
  const split = divideClip(track, 'a1', 2, () => 'right');
  const joined = setJoin(split, 'a1', 'right', { type: 'dissolve', before: 0.2, after: 0.2 });
  const upper = { ...track, id: 'upper', clips: [{ ...clip, id: 'upper-clip' }] };
  for (const tracks of [[joined], [track, upper]]) {
    const view = prepareSequenceExecution({ ...sequence, tracks }, sequence.sources[0]!, {
      read: vi.fn(),
    });
    const read = vi.fn();
    const target = await stepReviewFrame(context, view, 2, 1, 24, { read, close: vi.fn() });
    expect(target).toBeCloseTo(2 + 1 / 24, 8);
    expect(read).not.toHaveBeenCalled();
  }
});

it('crosses removed source time in both directions on the original timeline', async () => {
  const cut = {
    kind: 'cut' as const,
    id: 'skip',
    start: 4,
    end: 7,
    requestedStart: 4,
    requestedEnd: 7,
  };
  const edited = { ...context, document: { ...context.document, edits: [cut] } };
  const step = vi.fn(async (time: number, direction: -1 | 1) => time + direction / 10);
  const reader = { read: async () => step, close: vi.fn() };
  expect(await stepReviewFrame(edited, undefined, 3.9, 1, 30, reader)).toBeCloseTo(4, 8);
  expect(await stepReviewFrame(edited, undefined, 4, 1, 30, reader)).toBeCloseTo(4.1, 8);
  expect(step.mock.calls[1]![0]).toBeCloseTo(7, 8);
  expect(await stepReviewFrame(edited, undefined, 4, -1, 30, reader)).toBeCloseTo(3.9, 8);
});

it('steps both ways on physical packets through an offset speed ramp', async () => {
  const shape = {
    sourceStart: 1,
    sourceEnd: 4,
    curve: 'smooth' as const,
    inSeconds: 1,
    outSeconds: 0,
  };
  const ramp = SpeedRamp.create(shape, { mode: 'speed', rate: 2 }).store();
  const { move } = steps(
    [{ ...clip, sourceStart: 1, sourceEnd: 4, syncOffset: 1, rate: 2, ramp }],
    [0, 0.59375, 1.5, 2, 3]
  );
  expect(await move(0, 1)).toBe(0.5);
  expect(await move(0.5, 1)).toBe(1);
  expect(await move(1, -1)).toBe(0.5);
  expect(await move(1.75, -1)).toBe(1.25);
});
