import { expect, it, vi } from 'vitest';
import type { openReviewAudioClipSource, ReviewAudioClipSource } from './audio-clip-source';
import { createReviewPlaybackOriginalSource } from './audio-playback-original-source';

function decoder() {
  return {
    sampleRate: 48000,
    numberOfChannels: 1,
    length: 48000,
    read: vi.fn<ReviewAudioClipSource['read']>(async (start, end) => ({
      start,
      planes: [new Float32Array(end - start)],
    })),
    dispose: vi.fn(),
  };
}

it('shares a pending open with Play and retains an old file only until its last placement releases it', async () => {
  const first = decoder(),
    next = decoder();
  const opening = Promise.withResolvers<ReviewAudioClipSource>();
  const open = vi
    .fn<typeof openReviewAudioClipSource>()
    .mockReturnValueOnce(opening.promise)
    .mockResolvedValueOnce(next);
  const owner = createReviewPlaybackOriginalSource(open);
  const mounted = new AbortController();
  const playing = new AbortController();
  const file = new Blob(['first']),
    replacement = new Blob(['next']);
  const preload = owner.preload(file, mounted.signal);
  const pending = owner.acquire(file, playing.signal);
  await Promise.resolve();
  expect(open).toHaveBeenCalledOnce();
  await owner.preload(replacement, mounted.signal);
  opening.resolve(first);
  const reader = await pending;
  await preload;
  expect(open).toHaveBeenCalledTimes(2);
  await reader.read(0, 4, playing.signal);
  expect(first.read).toHaveBeenCalledOnce();
  expect(next.read).not.toHaveBeenCalled();
  expect(first.dispose).not.toHaveBeenCalled();
  playing.abort();
  reader.dispose();
  expect(first.dispose).toHaveBeenCalledOnce();
  await expect(reader.read(0, 4, new AbortController().signal)).rejects.toThrow();
  mounted.abort();
  expect(next.dispose).toHaveBeenCalledOnce();
});

it('cancels a pending Play without losing the paused original and closes a late unused source', async () => {
  const first = decoder();
  const opening = Promise.withResolvers<ReviewAudioClipSource>();
  const open = vi.fn<typeof openReviewAudioClipSource>().mockReturnValue(opening.promise);
  const owner = createReviewPlaybackOriginalSource(open);
  const file = new Blob(),
    mounted = new AbortController(),
    playing = new AbortController();
  const preload = owner.preload(file, mounted.signal);
  const pending = owner.acquire(file, playing.signal);
  await Promise.resolve();
  playing.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(open.mock.calls[0]![1].aborted).toBe(false);
  mounted.abort();
  expect(open.mock.calls[0]![1].aborted).toBe(true);
  opening.resolve(first);
  await preload;
  expect(first.dispose).toHaveBeenCalledOnce();
});

it('retries a failed passive open under the foreground command and preserves other assets', async () => {
  const first = decoder(),
    other = decoder();
  const open = vi
    .fn<typeof openReviewAudioClipSource>()
    .mockRejectedValueOnce(new Error('read failed'))
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce(other);
  const owner = createReviewPlaybackOriginalSource(open);
  const file = new Blob(),
    mounted = new AbortController(),
    playing = new AbortController();
  const preload = owner.preload(file, mounted.signal);
  const pending = owner.acquire(file, playing.signal);
  await preload;
  expect(await pending).toBe(first);
  expect(open).toHaveBeenNthCalledWith(2, file, playing.signal);
  expect(await owner.acquire(new Blob(['unrelated']), playing.signal)).toBe(other);
  first.dispose();
  other.dispose();
});
