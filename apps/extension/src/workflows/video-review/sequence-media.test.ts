import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import type { SequenceSource } from '../../features/video/review/montage/model';
import type { ConnectedOriginal, ReviewMediaIndex } from './original-source';
import {
  createReviewSequenceMedia,
  firstSequenceVideo,
  isUnavailableSequenceMedia,
  type ReviewSequenceOriginal,
} from './sequence-media';
import { VideoReviewLoadError } from './source';

const inspect = vi.hoisted(() => vi.fn());
vi.mock('./media-index', () => ({ inspectReviewMedia: inspect }));

const sequence = sequenceFixture();
const a = sequence.sources[0]!;
const b = { ...a, id: 'B', assetId: 'bytes-B', mediaId: 'media-B' };
const both = { ...sequence, sources: [a, b] };
const index: ReviewMediaIndex = {
  container: 'webm',
  duration: 12,
  videoCodec: 'vp8',
  audioCodec: 'opus',
  boundaries: [0, 1],
  rotation: 0,
};
function original(source: SequenceSource): ReviewSequenceOriginal {
  const file = new File([new Uint8Array(source.size)], source.id, { type: source.mimeType });
  return { source, file };
}

function deferred<T>() {
  let finish!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    finish = resolve;
  });
  return { promise, finish };
}

beforeEach(() => {
  inspect.mockReset().mockResolvedValue(index);
  let count = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:local-' + ++count);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

it('distinguishes a missing member from an unknown ID or a revoked view and allows retry', async () => {
  const { signal } = new AbortController();
  const resolve = vi.fn(async (source: SequenceSource) => original(source));
  resolve.mockRejectedValueOnce(new VideoReviewLoadError('source', 'unavailable'));
  const owner = createReviewSequenceMedia({ signal, resolve });
  const view = owner.bind(both, signal);
  expect(await view.read('gone', signal).catch(isUnavailableSequenceMedia)).toBe(false);
  expect(await view.read(a.id, signal).catch(isUnavailableSequenceMedia)).toBe(true);
  resolve.mockRejectedValueOnce(new VideoReviewLoadError('source', 'unavailable'));
  expect((await firstSequenceVideo(both, view, signal))?.source).toEqual(b);
  expect((await view.read(b.id, signal)).source).toEqual(b);
  expect((await view.read(a.id, signal)).source).toEqual(a);
  view.release();
  expect(await view.read(b.id, signal).catch(isUnavailableSequenceMedia)).toBe(false);
  await owner.dispose();
});

it('does not request restoration on every frame after confirmed physical loss and retries on a new view', async () => {
  const { signal } = new AbortController();
  const resolve = vi.fn(async (source: SequenceSource) => original(source));
  resolve.mockRejectedValueOnce(new VideoReviewLoadError('source', 'missing-media'));
  const owner = createReviewSequenceMedia({ signal, resolve });
  const view = owner.bind(both, signal);
  for (let frame = 0; frame < 8; frame++)
    expect(await view.read(a.id, signal).catch(isUnavailableSequenceMedia)).toBe(true);
  expect(resolve).toHaveBeenCalledOnce();
  expect((await view.read(b.id, signal)).source).toEqual(b);
  const cancelled = AbortSignal.abort();
  await expect(view.read(a.id, cancelled)).rejects.toBe(cancelled.reason);
  view.release();
  const retry = owner.bind(both, signal);
  expect((await retry.read(a.id, signal)).source).toEqual(a);
  expect(resolve).toHaveBeenCalledTimes(3);
  retry.release();
  await owner.dispose();
});

it('shares an immutable file, URL and packet index across views, keeping history with its media owner', async () => {
  const { signal } = new AbortController();
  const alias = { ...a, id: 'C', mediaId: 'another-owner' };
  const history = vi.fn(async () => ({ telemetry: null, historyProject: null }));
  const resolve = vi.fn(async (source: SequenceSource) => ({ ...original(source), history }));
  const owner = createReviewSequenceMedia({ signal, resolve });
  const first = owner.bind(sequence, signal);
  const next = owner.bind({ ...sequence, sources: [a, alias] }, signal);
  expect(next.generation).toBeGreaterThan(first.generation);
  const [left, right, other] = await Promise.all([
    first.read('A', signal),
    next.read('A', signal),
    next.read('C', signal),
  ]);
  expect(resolve).toHaveBeenCalledTimes(2);
  expect(new Set([left.file, right.file, other.file]).size).toBe(1);
  expect(new Set([left.url, right.url, other.url]).size).toBe(1);
  expect(URL.createObjectURL).toHaveBeenCalledOnce();
  expect(inspect).not.toHaveBeenCalled();
  await Promise.all([left.index(signal), right.index(signal), other.index(signal)]);
  expect(inspect).toHaveBeenCalledOnce();
  await Promise.all([left.history(signal), right.history(signal), other.history(signal)]);
  expect(history).toHaveBeenCalledTimes(2);
  first.release();
  await expect(first.read('A', signal)).rejects.toMatchObject({ name: 'AbortError' });
  await expect(left.index(signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  expect((await next.read('A', signal)).file).toBe(left.file);
  next.release();
  await owner.dispose();
  expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith(left.url);
});

it('cancels a single reader without blocking the current frame or restarting the remaining read', async () => {
  const { signal } = new AbortController();
  const slow = deferred<ReviewSequenceOriginal>();
  const resolve = vi.fn(() => slow.promise);
  const owner = createReviewSequenceMedia({ signal, initial: original(a), resolve });
  const view = owner.bind(both, signal);
  const cancelled = new AbortController();
  const first = view.read('B', cancelled.signal);
  const active = view.read('B', signal);
  cancelled.abort();
  await expect(first).rejects.toMatchObject({ name: 'AbortError' });
  const ready = await view.read('A', signal);
  expect(ready.source).toEqual(a);
  slow.finish(original(b));
  expect((await active).source).toEqual(b);
  expect(resolve).toHaveBeenCalledOnce();
  await owner.dispose();
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
});

it('waits for abandoned native work without publishing a stale URL over a new revision', async () => {
  const { signal } = new AbortController();
  const slow = deferred<ReviewSequenceOriginal>();
  const owner = createReviewSequenceMedia({
    signal,
    initial: original(a),
    resolve: async () => slow.promise,
  });
  const stale = owner.bind(both, signal);
  const late = stale.read('B', signal);
  const active = owner.bind(sequence, signal);
  stale.release();
  await expect(late).rejects.toMatchObject({ name: 'AbortError' });
  await expect(active.read('B', signal)).rejects.toMatchObject({ reason: 'missing-media' });
  await active.read('A', signal);
  const events: string[] = [];
  const cleanup = owner.dispose().then(() => events.push('closed'));
  await Promise.resolve();
  events.push('released-original');
  slow.finish(original(b));
  await cleanup;
  expect(events).toEqual(['released-original', 'closed']);
  expect(URL.createObjectURL).toHaveBeenCalledOnce();
  expect(URL.revokeObjectURL).toHaveBeenCalledOnce();
});

it('rejects substitutions and retries only failed material and index attempts', async () => {
  const { signal } = new AbortController();
  const resolve = vi
    .fn(async (source: SequenceSource) => original(source))
    .mockResolvedValueOnce(original({ ...b, hasAudio: false }));
  const owner = createReviewSequenceMedia({ signal, initial: original(a), resolve });
  const view = owner.bind(both, signal);
  await expect(view.read('B', signal)).rejects.toMatchObject({ reason: 'changed-source' });
  const first = await view.read('A', signal);
  const second = await view.read('B', signal);
  inspect.mockRejectedValueOnce(new Error('index unavailable'));
  await expect(second.index(signal)).rejects.toThrow('index unavailable');
  expect((await view.read('B', signal)).file).toBe(second.file);
  expect((await view.read('A', signal)).url).toBe(first.url);
  await expect(second.index(signal)).resolves.toEqual(index);
  expect(resolve).toHaveBeenCalledTimes(2);
  expect(inspect).toHaveBeenCalledTimes(2);
  await owner.dispose();
});

it('keeps the existing local source ID when Gallery prepares the same material again', async () => {
  const { signal } = new AbortController();
  const insert = vi.fn(async (mediaId: string) => original({ ...a, mediaId, id: 'new-id' }));
  const owner = createReviewSequenceMedia({ signal, initial: original(a), insert });
  const selected = await owner.prepareInsert(a.mediaId!, signal);
  expect(selected).toBe(a);
  expect(insert).toHaveBeenCalledOnce();
  const view = owner.bind(sequence, signal);
  expect((await view.read(a.id, signal)).source).toBe(selected);
  await owner.dispose();
});

it('delivers an audio-only group file without requesting a video index or display telemetry', async () => {
  const signal = new AbortController().signal;
  const microphone: SequenceSource = {
    ...b,
    width: 0,
    height: 0,
    hasAudio: true,
    mimeType: 'audio/webm',
    mediaId: 'recording:mic',
    recording: { role: 'microphone', id: 'mic', groupId: 'g' },
  };
  const owner = createReviewSequenceMedia({ signal, initial: original(microphone) });
  const view = owner.bind({ ...sequence, sources: [microphone] }, signal);
  const loaded = await view.read(microphone.id, signal);
  expect(loaded.file.type).toBe('audio/webm');
  await expect(loaded.history(signal)).resolves.toEqual({ telemetry: null, historyProject: null });
  await expect(loaded.index(signal)).rejects.toMatchObject({ reason: 'missing-track' });
  expect(inspect).not.toHaveBeenCalled();
  view.release();
  await owner.dispose();
});

it('keeps server URLs and indexes with their owner and refuses local fallback', async () => {
  const { signal } = new AbortController();
  const file: ConnectedOriginal = {
    name: 'one.webm',
    size: a.size,
    type: a.mimeType,
    url: 'https://example.test/one',
    index,
  };
  const owner = createReviewSequenceMedia({ signal, initial: { source: a, file } });
  const view = owner.bind(both, signal);
  const media = await view.read('A', signal);
  expect(media.url).toBe(file.url);
  expect(await media.index(signal)).toBe(index);
  await expect(view.read('B', signal)).rejects.toMatchObject({ reason: 'unavailable' });
  await expect(owner.prepareInsert(b.mediaId, signal)).rejects.toMatchObject({
    reason: 'unavailable',
  });
  view.release();
  await owner.dispose();
  expect(inspect).not.toHaveBeenCalled();
  expect(URL.createObjectURL).not.toHaveBeenCalled();
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
});
