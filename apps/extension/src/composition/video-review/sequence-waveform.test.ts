import { afterEach, expect, it, vi } from 'vitest';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { editSequence } from '../../features/video/review/montage/commands';
import { loadReviewWaveformWindow } from '../../workflows/video-review/waveform';
import { hasDirectWaveform, sequenceWaveform, shareSequenceWaveform } from './sequence-waveform';

vi.mock('../../workflows/video-review/waveform', () => ({
  loadReviewWaveformWindow: vi.fn(async (_file, start, end, size) => ({
    start,
    end,
    peaks: new Array<number>(size).fill(0.75),
  })),
}));

const a = sequenceFixture(12);
const source = { ...a.sources[0]!, id: 'B', mediaId: 'media-B', assetId: 'bytes-B', duration: 4 };
const bytes = new File(['video B'], 'B.webm', { type: 'video/webm' });
const sequence = editSequence(
  { ...a, sources: [{ ...a.sources[0]!, hasAudio: false }] },
  {
    kind: 'insert',
    trackId: 'extra',
    source,
    time: 2,
    newTrack: true,
    ripple: false,
  },
  () => crypto.randomUUID()
);
const track = sequence.tracks[1]!;
const clip = track.clips[0]!;
const signal = new AbortController().signal;
afterEach(() => vi.clearAllMocks());

it('shares a window until the last visible row releases the decoder and retries a missing window', async () => {
  const pending = Promise.withResolvers<{ start: number; end: number; peaks: number[] } | null>();
  const loadWindow = vi.fn(
    (_s: number, _e: number, _b: number, _signal: AbortSignal) => pending.promise
  );
  const wave = shareSequenceWaveform({ duration: 12, peaks: [], loadWindow });
  const strip = new AbortController(),
    full = new AbortController();
  const visible = (owner: AbortController) => wave.loadWindow!(0, 12, 120, owner.signal);
  const a = visible(strip),
    b = visible(full);
  await Promise.resolve();
  expect(loadWindow).toHaveBeenCalledOnce();
  const shared = loadWindow.mock.calls[0]![3];
  strip.abort();
  expect(shared.aborted).toBe(false);
  pending.resolve({ start: 0, end: 12, peaks: [1] });
  await expect(a).rejects.toMatchObject({ name: 'AbortError' });
  const value = await b;
  expect(value?.peaks).toEqual([1]);
  const remount = new AbortController();
  expect(await visible(remount)).toBe(value);
  expect(loadWindow).toHaveBeenCalledOnce();
  full.abort();
  remount.abort();
  expect(shared.aborted).toBe(true);
  loadWindow.mockResolvedValueOnce(null);
  const retry = new AbortController();
  await expect(visible(retry)).resolves.toBeNull();
  await expect(visible(retry)).resolves.toEqual(value);
  expect(loadWindow).toHaveBeenCalledTimes(3);
  retry.abort();
});

it('reuses peaks only for the unchanged opening file', () => {
  expect(hasDirectWaveform(a.tracks[0], 'A', 12)).toBe(true);
  expect(hasDirectWaveform(a.tracks[0], 'B', 12)).toBe(false);
  expect(hasDirectWaveform(track, 'A', 12)).toBe(false);
  expect(
    hasDirectWaveform({ ...a.tracks[0]!, clips: [{ ...a.tracks[0]!.clips[0]!, rate: 2 }] }, 'A', 12)
  ).toBe(false);
});

it('requests only the audible physical B window including its offset, placement and speed', async () => {
  const read = vi.fn(async () => ({ file: bytes }));
  const shifted = {
    ...track,
    clips: [{ ...clip, rate: 2 as const, audio: { offset: 1, volume: 0.4 } }],
  };
  const wave = sequenceWaveform(sequence, shifted, { read }, 12);
  await expect(wave.loadWindow!(0, 2, 4, signal)).resolves.toBeNull();
  expect(read).not.toHaveBeenCalled();
  await expect(wave.loadWindow!(2, 5, 6, signal)).resolves.toEqual({
    start: 2,
    end: 5,
    peaks: [0, 0.75, 0.75, 0.75, 0, 0],
  });
  expect(read).toHaveBeenCalledWith('B', signal);
  expect(loadReviewWaveformWindow).toHaveBeenCalledWith(bytes, 0, 3, 3, signal);
  expect(wave.levelAt!(2)).toBe(0);
  expect(wave.levelAt!(3)).toBe(0.4);
  expect(wave.levelAt!(4)).toBe(0);
});

it('keeps the successful repetition after another window fails', async () => {
  const read = vi.fn(async () => ({ file: bytes })).mockRejectedValueOnce(new Error('missing'));
  const repeated = {
    ...track,
    clips: [clip, { ...clip, id: 'other', occurrenceId: 'second', start: 7 }],
  };
  const wave = sequenceWaveform(sequence, repeated, { read }, 12);
  await expect(wave.loadWindow!(4, 9, 5, signal)).resolves.toEqual({
    start: 4,
    end: 9,
    peaks: [0, 0, 0, 0.75, 0.75],
  });
  expect(loadReviewWaveformWindow).toHaveBeenCalledWith(bytes, 0, 2, 2, signal);
});

it('cancels the stale material read before starting a decoder', async () => {
  let complete!: (file: { file: File }) => void;
  const pending = new Promise<{ file: File }>((resolve) => {
    complete = resolve;
  });
  const blocked = new AbortController();
  const wave = sequenceWaveform(sequence, track, { read: () => pending }, 12);
  const request = wave.loadWindow!(1, 4, 3, blocked.signal);
  blocked.abort();
  complete({ file: bytes });
  await expect(request).rejects.toMatchObject({ name: 'AbortError' });
  expect(loadReviewWaveformWindow).not.toHaveBeenCalled();
});
