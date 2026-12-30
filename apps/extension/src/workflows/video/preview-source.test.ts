import { afterEach, expect, it, vi } from 'vitest';
import { VideoSample } from 'mediabunny';
import { createReviewExportDiagnostics } from '../video-review/export-diagnostics';
import {
  createPreviewSourceProvider,
  isolatedSourceOpener,
  PreviewSourceSupersededError,
  resolvePreviewSourceOrdinaryTime,
  resolvePreviewSourceRequest,
  type PreviewSourceDemand,
  type PreviewSourceLease,
  type PreviewSourceStream,
} from './preview-source';

it('shares ordinary rounded lookup while preserving logical, leading and EOF times', () => {
  expect(resolvePreviewSourceOrdinaryTime(0.1, 1)).toEqual({
    target: 0.1,
    effectiveTime: 0.1,
    lookupTime: 0.10000200000000001,
  });
  expect(resolvePreviewSourceOrdinaryTime(0, 1, 1 / 60)).toMatchObject({
    target: 0,
    effectiveTime: 1 / 60,
  });
  const edge = resolvePreviewSourceOrdinaryTime(0.999999, 1);
  expect(edge.lookupTime).toBeLessThan(1);
  expect(edge.lookupTime).toBeGreaterThan(edge.target);
});

it.each([NaN, Infinity, -1, 1])('rejects invalid ordinary target%s', (target) => {
  expect(() => resolvePreviewSourceOrdinaryTime(target, 1)).toThrow();
});

it('selects the common rounded future packet and a negative first PTS without shifting targets', async () => {
  const f = fixture([-0.1, 0.100001, 0.2], 1);
  const first = await f.provider.acquire([demand(0)], signal());
  expect(binding(first)).toMatchObject({ target: 0, timestamp: -0.1, nextTimestamp: 0.100001 });
  first?.release();
  const next = await f.provider.acquire([demand(0.1)], signal());
  expect(binding(next)).toMatchObject({ target: 0.1, timestamp: 0.100001, nextTimestamp: 0.2 });
  next?.release();
  f.provider.dispose();
});

it('uses the nearest container tick for an admitted interval without crossing its end', async () => {
  const f = fixture([4, 4.033, 4.067, 4.1], 5);
  Object.assign(f.stream, { timeResolution: 1000 });
  const target = 4.066674;
  const selected = await f.provider.acquire(
    [{ ...demand(target), sourceTimeGrid: { start: 4, end: 4.133 } }],
    signal()
  );
  expect(binding(selected)).toMatchObject({ target, timestamp: 4.067, nextTimestamp: 4.1 });
  selected?.release();
  f.provider.dispose();
  const bounded = fixture([4, 4.033, 4.067, 4.1], 5);
  Object.assign(bounded.stream, { timeResolution: 1000 });
  const retained = await bounded.provider.acquire(
    [{ ...demand(target), sourceTimeGrid: { start: 4, end: 4.067 } }],
    signal()
  );
  expect(binding(retained)).toMatchObject({ target, timestamp: 4.033, nextTimestamp: 4.067 });
  retained?.release();
  bounded.provider.dispose();
});

const signal = () => new AbortController().signal;
const demand = (time: number, id = 'frame', url = 'blob:source'): PreviewSourceDemand => ({
  id,
  url,
  time,
});
function sample(timestamp: number): VideoSample {
  return new VideoSample(new Uint8Array(16), {
    format: 'RGBA',
    codedWidth: 2,
    codedHeight: 2,
    timestamp,
    duration: 0.016667,
  });
}
function fixture(timestamps = [0, 0.1, 0.3, 0.4], end = 0.5) {
  const samples = timestamps.map(sample);
  const closed = samples.map((value) => vi.spyOn(value, 'close'));
  let index = 0;
  const next = vi.fn(async (): Promise<IteratorResult<VideoSample>> => {
    const value = samples[index++];
    return value ? { done: false, value } : { done: true, value: undefined };
  });
  const returned = vi.fn(async (): Promise<IteratorResult<VideoSample>> => ({
    done: true,
    value: undefined,
  }));
  const iterator: AsyncIterableIterator<VideoSample> = {
    next,
    return: returned,
    [Symbol.asyncIterator]() {
      return this;
    },
  };
  const stream: PreviewSourceStream = { end, samples: vi.fn(() => iterator), dispose: vi.fn() };
  const open = vi.fn(async (): Promise<PreviewSourceStream | null> => stream);
  const provider = createPreviewSourceProvider({ open });
  return { provider, open, stream, iterator, next, returned, samples, closed };
}
function binding(lease: PreviewSourceLease | null, id = 'frame') {
  if (!lease) throw new Error('Expected a supported source lease.');
  const result = lease.bindings.get(id);
  if (!result) throw new Error('Expected the requested source binding.');
  return result;
}
afterEach(() => vi.restoreAllMocks());

it('keeps the outgoing decoder when a pending speed read reaches the retained join endpoint', async () => {
  const gate = Promise.withResolvers<void>();
  let opens = 0;
  const provider = createPreviewSourceProvider({
    open: async () => ({
      end: 1,
      dispose: vi.fn(),
      async *samples() {
        opens++;
        yield sample(0);
        yield sample(0.1);
        await gate.promise;
        yield sample(0.2);
      },
    }),
  });
  const base = { ...demand(0.05), cursor: 'clip', rangeStart: 0, rangeEnd: 0.15 };
  const lease = await provider.acquire([{ ...base, readAhead: true }], signal());
  lease?.release();
  const next = provider.acquire([{ ...base, time: 0.15, endpoint: 'retained-end' }], signal());
  gate.resolve();
  const end = await next;
  expect(binding(end).timestamp).toBe(0.1);
  expect(opens).toBe(1);
  end?.release();
  provider.dispose();
});

it('uses successor PTS instead of nominal duration and reuses one stream across logical clip requests', async () => {
  const f = fixture([39.15, 39.183333, 39.216667, 39.283333, 39.316667, 39.35], 40);
  const lease = await f.provider.acquire([demand(39.292117233, 'incoming-speed')], signal());
  expect(binding(lease, 'incoming-speed')).toMatchObject({
    timestamp: 39.283333,
    nextTimestamp: 39.316667,
    target: 39.292117233,
  });
  expect(binding(lease, 'incoming-speed').source).toMatchObject({
    sourceWidth: 2,
    sourceHeight: 2,
    orientation: { rotation: 0, flip: false },
  });
  const next = await f.provider.acquire([demand(39.3, 'another-instance')], signal());
  expect(binding(next, 'another-instance').timestamp).toBe(39.283333);
  expect(binding(next, 'another-instance').source).not.toBe(
    binding(lease, 'incoming-speed').source
  );
  expect(f.open).toHaveBeenCalledOnce();
  expect(f.stream.samples).toHaveBeenCalledOnce();
  expect(f.next).toHaveBeenCalledTimes(5);
  lease?.release();
  next?.release();
  f.provider.dispose();
});

it('acquires a finite sorted aperture and keeps distinct exposure bindings for one logical clip', async () => {
  const f = fixture();
  const lease = await f.provider.acquire(
    [demand(0.32, 'nominal'), demand(0.02, 'earlier'), demand(0.15, 'exposure')],
    signal()
  );
  expect(['earlier', 'exposure', 'nominal'].map((id) => binding(lease, id).timestamp)).toEqual([
    0, 0.1, 0.3,
  ]);
  expect(f.stream.samples).toHaveBeenCalledWith(0.02, 0.5);
  lease?.release();
  f.provider.dispose();
});

it('keeps only selected predecoded frames for a later playback pass', async () => {
  const f = fixture([0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9], 1);
  const warm = await f.provider.acquire(
    [demand(0.01, 'first'), demand(0.31, 'second'), demand(0.81, 'exit')],
    signal(),
    { retainSelectedSamples: true }
  );
  warm?.release();
  expect(f.closed[0]).not.toHaveBeenCalled();
  expect(f.closed[3]).not.toHaveBeenCalled();
  expect(f.closed[2]).toHaveBeenCalledOnce();
  expect(f.closed[7]).toHaveBeenCalledOnce();
  const reads = f.next.mock.calls.length;
  for (const [time, timestamp, nextTimestamp] of [
    [0.01, 0, 0.1],
    [0.31, 0.3, 0.4],
    [0.81, 0.8, 0.9],
  ] as const) {
    const lease = await f.provider.acquire([demand(time)], signal());
    expect(binding(lease)).toMatchObject({ timestamp, nextTimestamp });
    lease?.release();
  }
  expect(f.next).toHaveBeenCalledTimes(reads);
  expect(f.stream.samples).toHaveBeenCalledOnce();
  expect(f.closed[0]).toHaveBeenCalledOnce();
  f.provider.dispose();
});

it('selects the final duplicate PTS and uses verified end only for the terminal interval', async () => {
  const f = fixture([0, 0.1, 0.1, 0.3], 0.5);
  const clone = vi.spyOn(f.samples[2]!, 'clone');
  const lease = await f.provider.acquire([demand(0.2)], signal());
  expect(binding(lease)).toMatchObject({ timestamp: 0.1, nextTimestamp: 0.3 });
  expect(clone).toHaveBeenCalledOnce();
  expect(f.closed[1]).toHaveBeenCalledOnce();
  const terminal = await f.provider.acquire([demand(0.49)], signal());
  expect(binding(terminal)).toMatchObject({ timestamp: 0.3, nextTimestamp: 0.5 });
  await expect(f.provider.acquire([demand(0.5)], signal())).rejects.toThrow(
    'Preview source frame is unavailable.'
  );
  lease?.release();
  terminal?.release();
  f.provider.dispose();
});

it('keeps half-open boundary selection and allows only microsecond rounding', async () => {
  const f = fixture();
  const lease = await f.provider.acquire(
    [demand(0.1, 'edge'), demand(0.099999, 'rounded'), demand(0.09999, 'before')],
    signal()
  );
  expect(binding(lease, 'edge').timestamp).toBe(0.1);
  expect(binding(lease, 'rounded').timestamp).toBe(0.1);
  expect(binding(lease, 'before').timestamp).toBe(0);
  lease?.release();
  f.provider.dispose();
});

it('validates retained range and duplicate identities before opening a source', async () => {
  const f = fixture();
  for (const demands of [
    [demand(NaN)],
    [demand(-1)],
    [demand(0.1), demand(0.2)],
    [{ ...demand(0.2), rangeStart: 0.3 }],
    [{ ...demand(0.2), rangeEnd: 0.1 }],
  ]) {
    await expect(f.provider.acquire(demands, signal())).rejects.toThrow(
      'Preview source frame is unavailable.'
    );
  }
  expect(f.open).not.toHaveBeenCalled();
  f.provider.dispose();
});

it('returns early unsupported for a new URL after another URL succeeded and keeps decode failures fixed', async () => {
  const open = vi.fn(async (): Promise<PreviewSourceStream | null> => null);
  const unsupported = createPreviewSourceProvider({ open });
  expect(await unsupported.acquire([demand(0)], signal())).toBeNull();
  unsupported.dispose();
  const f = fixture();
  const lease = await f.provider.acquire([demand(0.05)], signal());
  f.provider.retainSources(new Set(['blob:unsupported']));
  f.open.mockResolvedValueOnce(null);
  expect(await f.provider.acquire([demand(0, 'missing', 'blob:unsupported')], signal())).toBeNull();
  expect(binding(lease).timestamp).toBe(0);
  lease?.release();
  f.provider.dispose();
  const failed = fixture();
  failed.next.mockRejectedValueOnce(new Error('Private decoder data'));
  await expect(failed.provider.acquire([demand(0)], signal())).rejects.toThrow(
    /^Preview source frame is unavailable\.$/
  );
  failed.provider.dispose();
});

it('keeps GPU borrower clones alive when URLs retire and releases them exactly once', async () => {
  const f = fixture();
  const clones: VideoSample[] = [];
  const original = f.samples[0]!.clone.bind(f.samples[0]);
  vi.spyOn(f.samples[0]!, 'clone').mockImplementation(() => {
    const clone = original();
    clones.push(clone);
    vi.spyOn(clone, 'close');
    return clone;
  });
  const first = await f.provider.acquire([demand(0.02)], signal());
  const second = await f.provider.acquire([demand(0.03)], signal());
  f.provider.retainSources(new Set());
  expect(f.closed[0]).toHaveBeenCalledOnce();
  expect(f.stream.dispose).toHaveBeenCalledOnce();
  expect(clones.map((clone) => vi.mocked(clone.close).mock.calls.length)).toEqual([0, 0]);
  first?.release();
  first?.release();
  expect(clones.map((clone) => vi.mocked(clone.close).mock.calls.length)).toEqual([1, 0]);
  f.provider.dispose();
  expect(clones.map((clone) => vi.mocked(clone.close).mock.calls.length)).toEqual([1, 0]);
  second?.release();
  expect(clones.map((clone) => vi.mocked(clone.close).mock.calls.length)).toEqual([1, 1]);
});

it('keeps only latest pending acquire and aborting a request does not dispose the physical stream', async () => {
  const f = fixture();
  const started = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<IteratorResult<VideoSample>>();
  f.next.mockImplementationOnce(() => {
    started.resolve();
    return gate.promise;
  });
  const controller = new AbortController();
  const first = f.provider
    .acquire([demand(0.02)], controller.signal)
    .catch((error: unknown) => error);
  await started.promise;
  const obsolete = f.provider.acquire([demand(0.12)], signal()).catch((error: unknown) => error);
  const latest = f.provider.acquire([demand(0.32)], signal());
  expect(await obsolete).toBeInstanceOf(PreviewSourceSupersededError);
  expect(await obsolete).toBeInstanceOf(DOMException);
  expect(await obsolete).toMatchObject({
    name: 'AbortError',
    message: 'Preview source request was cancelled.',
  });
  controller.abort();
  expect(await first).toMatchObject({ name: 'AbortError' });
  expect(await first).not.toBeInstanceOf(PreviewSourceSupersededError);
  expect(f.stream.dispose).not.toHaveBeenCalled();
  gate.resolve({ done: false, value: sample(0) });
  const lease = await latest;
  expect(binding(lease).timestamp).toBe(0.3);
  expect(f.open).toHaveBeenCalledOnce();
  expect(f.stream.samples).toHaveBeenCalledOnce();
  lease?.release();
  f.provider.dispose();
});

it('retires a removed URL after the active opening settles and preserves its borrower', async () => {
  const f = fixture();
  const opening = Promise.withResolvers<PreviewSourceStream | null>();
  f.open.mockImplementationOnce(() =>
    opening.promise.then((value) => {
      if (!value) throw new Error('Missing stream');
      return value;
    })
  );
  const pending = f.provider.acquire([demand(0)], signal());
  f.provider.retainSources(new Set());
  expect(f.stream.dispose).not.toHaveBeenCalled();
  opening.resolve(f.stream);
  const lease = await pending;
  expect(binding(lease).timestamp).toBe(0);
  await Promise.resolve();
  expect(f.stream.dispose).toHaveBeenCalledOnce();
  lease?.release();
  f.provider.dispose();
});

it('disposes pending reads and closes a sample that arrives after disposal', async () => {
  const f = fixture();
  const started = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<IteratorResult<VideoSample>>();
  f.next.mockImplementationOnce(() => {
    started.resolve();
    return gate.promise;
  });
  const pending = f.provider.acquire([demand(0)], signal()).catch((error: unknown) => error);
  await started.promise;
  const queued = f.provider.acquire([demand(0.1)], signal()).catch((error: unknown) => error);
  f.provider.dispose();
  f.provider.dispose();
  expect(await pending).toMatchObject({ name: 'AbortError' });
  expect(await pending).not.toBeInstanceOf(PreviewSourceSupersededError);
  expect(await queued).toMatchObject({ name: 'AbortError' });
  expect(await queued).not.toBeInstanceOf(PreviewSourceSupersededError);
  const late = sample(0);
  const close = vi.spyOn(late, 'close');
  gate.resolve({ done: false, value: late });
  await gate.promise;
  await Promise.resolve();
  expect(close).toHaveBeenCalledOnce();
  expect(f.stream.dispose).toHaveBeenCalledOnce();
  await expect(f.provider.acquire([demand(0)], signal())).rejects.toMatchObject({
    name: 'AbortError',
  });
});

it('charges allocationSize and refuses over-budget successor storage while preserving borrowed samples', async () => {
  const f = fixture();
  for (const value of f.samples)
    vi.spyOn(value, 'allocationSize').mockReturnValue(70 * 1024 * 1024);
  await expect(f.provider.acquire([demand(0.02)], signal())).rejects.toMatchObject({
    name: 'EffectRuntimeResourceError',
  });
  expect(f.samples[0]!.allocationSize).toHaveBeenCalledOnce();
  expect(f.samples[1]!.allocationSize).toHaveBeenCalledOnce();
  expect(f.closed[1]).toHaveBeenCalledOnce();
  f.provider.dispose();
});

it('rejects an early absent frame and an invalid terminal end without fabricating an interval', async () => {
  const f = fixture([0.1, 0.2], 0.3);
  await expect(f.provider.acquire([demand(0)], signal())).rejects.toThrow(
    'Preview source frame is unavailable.'
  );
  f.provider.dispose();
  const invalid = fixture([0], Infinity);
  await expect(invalid.provider.acquire([demand(0)], signal())).rejects.toThrow(
    'Preview source frame is unavailable.'
  );
  invalid.provider.dispose();
});

it('restarts only the iterator for a backward seek outside retained storage and keeps prior GPU leases', async () => {
  const f = fixture();
  const clones: VideoSample[] = [];
  const originalClone = VideoSample.prototype.clone;
  vi.spyOn(VideoSample.prototype, 'clone').mockImplementation(function (this: VideoSample) {
    const clone = originalClone.call(this);
    clones.push(clone);
    vi.spyOn(clone, 'close');
    return clone;
  });
  vi.mocked(f.stream.samples).mockImplementation(async function* (start: number) {
    for (let time = Math.floor(start * 10) / 10; time < 0.5; time += 0.1) yield sample(time);
  });
  const first = await f.provider.acquire([demand(0.32)], signal());
  const second = await f.provider.acquire([demand(0.02)], signal());
  expect(binding(first).timestamp).toBeCloseTo(0.3);
  expect(binding(second).timestamp).toBe(0);
  expect(f.open).toHaveBeenCalledOnce();
  expect(f.stream.samples).toHaveBeenCalledTimes(2);
  expect(vi.mocked(clones[0]!.close)).not.toHaveBeenCalled();
  first?.release();
  second?.release();
  f.provider.dispose();
  expect(clones.map((clone) => vi.mocked(clone.close).mock.calls.length)).toEqual([1, 1]);
});

it('reuses a bounded decoded lookbehind while sampling repeatedly backwards', async () => {
  const f = fixture([], 3);
  vi.mocked(f.stream.samples).mockImplementation(async function* (start: number) {
    for (let tick = Math.floor(start * 10); tick < 30; tick++) yield sample(tick / 10);
  });
  const provider = createPreviewSourceProvider({ open: f.open, bidirectional: true });
  for (const time of [0.02, 0.52, 0.32]) {
    const lease = await provider.acquire([demand(time)], signal(), {
      discontinuity: time === 0.32,
    });
    expect(binding(lease).timestamp).toBeCloseTo(Math.floor(time * 10) / 10);
    lease?.release();
  }
  expect(f.stream.samples).toHaveBeenCalledOnce();
  const before = await provider.acquire([demand(1.52)], signal());
  before?.release();
  const distant = await provider.acquire([demand(0.82)], signal(), { discontinuity: true });
  expect(binding(distant).timestamp).toBeCloseTo(0.8);
  distant?.release();
  // The new reverse window supplies earlier samples without another seek.
  const reverse = await provider.acquire([demand(0.52)], signal(), { discontinuity: true });
  expect(binding(reverse).timestamp).toBeCloseTo(0.5);
  reverse?.release();
  expect(f.stream.samples).toHaveBeenCalledTimes(2);
  provider.dispose();
});

it('leaves native decoder surfaces available while skipping ahead with a lookbehind', async () => {
  let live = 0;
  const stream: PreviewSourceStream = {
    end: 3,
    async *samples(start) {
      for (let tick = Math.floor(start * 60); tick < 180; tick++) {
        // A decoder with a finite output pool cannot produce another surface
        // while its consumer retains every previously decoded sample.
        if (live >= 6) throw new Error('All decoder surfaces are retained');
        const value = sample(tick / 60);
        live++;
        const close = value.close.bind(value);
        vi.spyOn(value, 'close').mockImplementation(() => {
          live--;
          close();
        });
        yield value;
      }
    },
    dispose: vi.fn(),
  };
  const provider = createPreviewSourceProvider({ open: async () => stream, bidirectional: true });
  try {
    const held = await provider.acquire([demand(0.02)], signal());
    held?.release();
    const next = await provider.acquire([demand(1.51)], signal());
    expect(binding(next).timestamp).toBeCloseTo(1.5);
    next?.release();
    const reverse = await provider.acquire([demand(1.49)], signal(), { discontinuity: true });
    expect(binding(reverse).timestamp).toBeCloseTo(89 / 60);
    reverse?.release();
  } finally {
    provider.dispose();
  }
  expect(live).toBe(0);
});

it('decodes only the retained sample aperture on a distant reverse request', async () => {
  const f = fixture([], 3);
  let decoded = 0;
  vi.mocked(f.stream.samples).mockImplementation(async function* (start: number) {
    for (let tick = Math.floor(start * 60); tick < 180; tick++) {
      decoded++;
      yield sample(tick / 60);
    }
  });
  const provider = createPreviewSourceProvider({ open: f.open, bidirectional: true });
  try {
    const forward = await provider.acquire([demand(1.51)], signal());
    forward?.release();
    decoded = 0;
    const reverse = await provider.acquire([demand(0.75)], signal(), { discontinuity: true });
    expect(binding(reverse).timestamp).toBeCloseTo(0.75);
    reverse?.release();
    expect(decoded).toBeLessThanOrEqual(7);
    const previous = await provider.acquire([demand(0.72)], signal(), { discontinuity: true });
    expect(binding(previous).timestamp).toBeCloseTo(43 / 60);
    previous?.release();
    expect(f.stream.samples).toHaveBeenCalledTimes(2);
  } finally {
    provider.dispose();
  }
});

it('bounds the decoded ring by entry count while advancing one continuous iterator', async () => {
  const values: VideoSample[] = [];
  const closeCounts = new Map<VideoSample, number>();
  const stream: PreviewSourceStream = {
    end: 101,
    async *samples(start) {
      for (let time = Math.floor(start); time < 101; time++) {
        const value = sample(time);
        values.push(value);
        const close = value.close.bind(value);
        vi.spyOn(value, 'close').mockImplementation(() => {
          closeCounts.set(value, (closeCounts.get(value) ?? 0) + 1);
          close();
        });
        yield value;
      }
    },
    dispose: vi.fn(),
  };
  const iterator = vi.spyOn(stream, 'samples');
  const open = vi.fn(async () => stream);
  const provider = createPreviewSourceProvider({ open });
  const lease = await provider.acquire([demand(0.02)], signal());
  const tail = await provider.acquire([demand(98.2)], signal());
  expect(binding(tail).timestamp).toBe(98);
  expect(iterator).toHaveBeenCalledOnce();
  expect(open).toHaveBeenCalledOnce();
  expect(values.length).toBe(100);
  expect(values.filter((value) => !closeCounts.has(value)).length).toBeLessThanOrEqual(64);
  lease?.release();
  tail?.release();
  provider.dispose();
  expect(values.every((value) => closeCounts.get(value) === 1)).toBe(true);
});

it('opens only the bound blob and releases the decoder on refusal, failure and cancellation', async () => {
  const file = new Blob(['verified']);
  const entered = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<boolean>();
  const canDecode = vi
    .fn<() => Promise<boolean>>()
    .mockResolvedValueOnce(false)
    .mockRejectedValueOnce(new Error('decode failure'))
    .mockImplementationOnce(() => {
      entered.resolve();
      return gate.promise;
    });
  const fromBlob = vi.fn();
  const fromUrl = vi.fn();
  const dispose = vi.fn();
  vi.doMock('mediabunny', async (importOriginal) => ({
    ...(await importOriginal<typeof import('mediabunny')>()),
    Input: class {
      dispose = dispose;
      async getPrimaryVideoTrack() {
        return { canDecode };
      }
    },
    BlobSource: class {
      constructor(value: Blob) {
        fromBlob(value);
      }
    },
    UrlSource: class {
      constructor() {
        fromUrl();
      }
    },
  }));
  try {
    const open = isolatedSourceOpener({ key: 'source', file });
    await expect(open('other', signal())).rejects.toThrow('unavailable');
    await expect(open('source', AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
    expect(fromBlob).not.toHaveBeenCalled();
    await expect(open('source', signal())).resolves.toBeNull();
    expect(dispose).toHaveBeenCalledOnce();
    await expect(open('source', signal())).rejects.toThrow('decode failure');
    expect(dispose).toHaveBeenCalledTimes(2);
    const controller = new AbortController();
    const pending = open('source', controller.signal);
    await entered.promise;
    controller.abort();
    expect(dispose).toHaveBeenCalledTimes(3);
    gate.resolve(false);
    await expect(pending).resolves.toBeNull();
    expect(dispose).toHaveBeenCalledTimes(3);
    expect(fromBlob.mock.calls).toEqual([[file], [file], [file]]);
    expect(fromUrl).not.toHaveBeenCalled();
  } finally {
    vi.doUnmock('mediabunny');
  }
});

it('uses track decodability for early default-opener fallback and disposes its input', async () => {
  const dispose = vi.fn();
  const canDecode = vi.fn(async () => false);
  vi.doMock('mediabunny', async (importOriginal) => ({
    ...(await importOriginal<typeof import('mediabunny')>()),
    Input: class {
      dispose = dispose;
      async getPrimaryVideoTrack() {
        return { canDecode };
      }
    },
    UrlSource: class {},
  }));
  try {
    const provider = createPreviewSourceProvider();
    expect(await provider.acquire([demand(0)], signal())).toBeNull();
    expect(canDecode).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledOnce();
    provider.dispose();
    expect(dispose).toHaveBeenCalledOnce();
  } finally {
    vi.doUnmock('mediabunny');
  }
});

it('keeps retired physical storage charged until its last GPU borrower releases it', async () => {
  const open = vi.fn(async (url: string): Promise<PreviewSourceStream> => ({
    end: 0.3,
    async *samples() {
      for (const time of [0, 0.1, 0.2]) {
        const value = sample(time);
        vi.spyOn(value, 'allocationSize').mockReturnValue(
          (url === 'blob:first' ? 40 : 60) * 1024 * 1024
        );
        yield value;
      }
    },
    dispose: vi.fn(),
  }));
  const provider = createPreviewSourceProvider({ open });
  const first = await provider.acquire([demand(0.02, 'first', 'blob:first')], signal());
  provider.retainSources(new Set(['blob:second']));
  await Promise.resolve();
  await expect(
    provider.acquire([demand(0.02, 'second', 'blob:second')], signal())
  ).rejects.toMatchObject({ name: 'EffectRuntimeResourceError' });
  expect(binding(first, 'first').timestamp).toBe(0);
  first?.release();
  const next = await provider.acquire([demand(0.02, 'second', 'blob:second')], signal());
  expect(binding(next, 'second').timestamp).toBe(0);
  expect(open.mock.calls.map(([url]) => url)).toEqual(['blob:first', 'blob:second', 'blob:second']);
  next?.release();
  provider.dispose();
});

it('does not open or allocate for a pre-aborted request', async () => {
  const f = fixture();
  const controller = new AbortController();
  controller.abort();
  await expect(f.provider.acquire([demand(0)], controller.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(f.open).not.toHaveBeenCalled();
  expect(f.next).not.toHaveBeenCalled();
  f.provider.dispose();
});

it('rebases an explicit distant forward aperture once per URL without reopening its input', async () => {
  const starts: number[] = [];
  let decoded = 0;
  const open = vi.fn(async (): Promise<PreviewSourceStream> => ({
    end: 100,
    async *samples(start) {
      starts.push(start);
      for (let index = Math.floor(start * 10); index < 1000; index++) {
        decoded++;
        yield sample(index / 10);
      }
    },
    dispose: vi.fn(),
  }));
  const provider = createPreviewSourceProvider({ open });
  const initial = await provider.acquire([demand(0.02)], signal());
  initial?.release();
  const before = decoded;
  const seek = await provider.acquire([demand(37.5, 'lower'), demand(37.55, 'upper')], signal(), {
    discontinuity: true,
  });
  expect(binding(seek, 'lower')).toMatchObject({ timestamp: 37.5, nextTimestamp: 37.6 });
  expect(starts).toEqual([0.02, 37.5]);
  expect(decoded - before).toBe(2);
  expect(open).toHaveBeenCalledOnce();
  const cached = await provider.acquire([demand(37.52)], signal(), { discontinuity: true });
  expect(binding(cached).timestamp).toBe(37.5);
  expect(starts).toEqual([0.02, 37.5]);
  expect(decoded - before).toBe(2);
  seek?.release();
  cached?.release();
  provider.dispose();
});

function forwardJumpFixture(keyframe: () => Promise<number | null>, bidirectional = false) {
  const starts: number[] = [];
  const decoded: number[] = [];
  let retainedClone: VideoSample | undefined;
  const findKeyframe = vi.fn(keyframe);
  const provider = createPreviewSourceProvider({
    bidirectional,
    async open() {
      return {
        end: 30,
        keyframeAtOrBefore: findKeyframe,
        async *samples(start) {
          starts.push(start);
          const firstIndex = Math.floor(start / 2) * 60;
          for (let index = firstIndex; index < 900; index++) {
            decoded.push(index / 30);
            const frame = sample(index / 30);
            if (index === 638) {
              const clone = frame.clone.bind(frame);
              vi.spyOn(frame, 'clone').mockImplementation(() => {
                retainedClone = clone();
                return retainedClone;
              });
            }
            yield frame;
          }
        },
        dispose: vi.fn(),
      };
    },
  });
  return {
    provider,
    starts,
    decoded,
    findKeyframe,
    get retainedClone() {
      return retainedClone;
    },
  };
}

it('can cancel an initial hover at the first keyframe instead of waiting for the whole GOP', async () => {
  const entered = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const starts: number[] = [];
  const decoded: number[] = [];
  const provider = createPreviewSourceProvider({
    bidirectional: true,
    async open() {
      return {
        end: 8,
        keyframeAtOrBefore: async (time) => Math.floor(time / 2) * 2,
        async *samples(start) {
          starts.push(start);
          entered.resolve();
          await resume.promise;
          // A sink cannot yield until it reaches its requested start.
          for (let tick = Math.floor(start / 2) * 60; tick < 240; tick++) {
            decoded.push(tick / 30);
            if (tick >= Math.floor(start * 30)) yield sample(tick / 30);
          }
        },
        dispose: vi.fn(),
      };
    },
  });
  const controller = new AbortController();
  const read = provider.acquire([demand(2.726)], controller.signal, { interactiveSeek: true });
  const rejected = expect(read).rejects.toMatchObject({ name: 'AbortError' });
  await entered.promise;
  controller.abort();
  const next = provider.acquire([demand(6)], signal(), { interactiveSeek: true });
  resume.resolve();
  await rejected;
  const selected = await next;
  expect(starts).toEqual([2, 6]);
  expect(decoded).toEqual([2, 6, 181 / 30]);
  expect(binding(selected).timestamp).toBe(6);
  selected?.release();
  provider.dispose();
});

it('keeps hover lookbehind inside the target GOP and continues each cursor independently', async () => {
  const f = forwardJumpFixture(async () => 4, true);
  f.findKeyframe.mockResolvedValueOnce(6).mockResolvedValueOnce(2);
  const read = (time: number, cursor = 'a') =>
    f.provider.acquire([{ ...demand(time), cursor }], signal(), { interactiveSeek: true });
  const first = await read(6);
  (await read(2, 'b'))?.release();
  const before = f.decoded.length;
  const back = await read(4);
  expect(f.decoded.slice(before)).toEqual([4, 121 / 30]);
  expect(binding(first).timestamp).toBe(6);
  expect(binding(back).timestamp).toBe(4);
  first?.release();
  back?.release();
  (await read(4))?.release();
  (await read(2.05, 'b'))?.release();
  (await read(5.5))?.release();
  const count = f.decoded.length;
  const near = await read(5.55);
  expect(binding(near).timestamp).toBe(166 / 30);
  expect(f.decoded.length - count).toBe(1);
  near?.release();
  expect(f.starts).toEqual([6, 2, 4]);
  expect(f.findKeyframe.mock.calls).toEqual([[6], [2], [4], [5.5]]);
  f.findKeyframe.mockResolvedValueOnce(6);
  (await read(6))?.release();
  expect(f.starts).toEqual([6, 2, 4, 6]);
  f.provider.dispose();
});

it.each([null, 2, 4.1, 'failure'] as const)(
  'preserves floor selection before a key on a reverse hover with index %s',
  async (anchor) => {
    const f = forwardJumpFixture(async () => {
      if (anchor === 'failure') throw new Error('Unusable index');
      return anchor;
    }, true);
    (await f.provider.acquire([demand(6)], signal()))?.release();
    const previous = await f.provider.acquire([demand(3.99)], signal(), { interactiveSeek: true });
    expect(f.findKeyframe).toHaveBeenCalledExactlyOnceWith(3.99);
    expect(f.starts[1]).toBeCloseTo(3.99 - 4 / 30);
    expect(binding(previous)).toMatchObject({ timestamp: 119 / 30, nextTimestamp: 4 });
    previous?.release();
    f.provider.dispose();
  }
);

it('keeps the active decoder if a reverse hover is cancelled during key lookup', async () => {
  const entered = Promise.withResolvers<void>();
  const result = Promise.withResolvers<number>();
  const f = forwardJumpFixture(() => {
    entered.resolve();
    return result.promise;
  }, true);
  (await f.provider.acquire([demand(6)], signal()))?.release();
  const controller = new AbortController();
  const read = f.provider.acquire([demand(4.01)], controller.signal, { interactiveSeek: true });
  const rejected = expect(read).rejects.toMatchObject({ name: 'AbortError' });
  await entered.promise;
  expect(f.provider.readingInteractiveSample).toBe(true);
  controller.abort();
  expect(f.provider.readingInteractiveSample).toBe(false);
  result.resolve(4);
  await rejected;
  (await f.provider.acquire([demand(6.07)], signal()))?.release();
  expect(f.starts).toEqual([6]);
  f.provider.dispose();
});

it('skips superseded GOPs after a large forward jump and keeps an earlier borrowed frame', async () => {
  const f = forwardJumpFixture(async () => 24);
  const previous = await f.provider.acquire([demand(21.267)], signal());
  const before = f.decoded.length;
  const next = await f.provider.acquire([demand(25.067)], signal());
  expect(f.findKeyframe).toHaveBeenCalledExactlyOnceWith(25.067);
  expect(f.starts).toEqual([21.267, 24]);
  expect(f.decoded[before]).toBe(24);
  expect(f.decoded.length - before).toBe(34);
  expect(binding(previous).timestamp).toBe(638 / 30);
  expect(f.retainedClone?.allocationSize()).toBe(16);
  expect(binding(next)).toMatchObject({ timestamp: 752 / 30, nextTimestamp: 25.1, target: 25.067 });
  const nearby = await f.provider.acquire([demand(25.13)], signal());
  expect(binding(nearby).timestamp).toBe(25.1);
  expect(f.findKeyframe).toHaveBeenCalledOnce();
  previous?.release();
  expect(() => f.retainedClone?.allocationSize()).toThrow('VideoSample is closed.');
  next?.release();
  nearby?.release();
  f.provider.dispose();
});

it.each([null, 21.3, 21.9, 26, 'failure'] as const)(
  'continues exact sequential decode when keyframe metadata is %s',
  async (anchor) => {
    const f = forwardJumpFixture(async () => {
      if (anchor === 'failure') throw new Error('Unusable keyframe index');
      return anchor;
    });
    const previous = await f.provider.acquire([demand(21.267)], signal());
    previous?.release();
    const next = await f.provider.acquire([demand(25.067)], signal());
    expect(f.findKeyframe).toHaveBeenCalledOnce();
    expect(f.starts).toEqual([21.267]);
    expect(binding(next)).toMatchObject({ timestamp: 752 / 30, nextTimestamp: 25.1 });
    next?.release();
    f.provider.dispose();
  }
);

it('seeks to a distant outgoing join endpoint without walking the intervening hover frames', async () => {
  const f = forwardJumpFixture(async () => 24, true);
  const cursor = 'outgoing';
  const previous = await f.provider.acquire([{ ...demand(1), cursor }], signal());
  const before = f.decoded.length;
  const read = () =>
    f.provider.acquire(
      [{ ...demand(24), cursor, rangeEnd: 24, endpoint: 'retained-end' }],
      signal(),
      { interactiveSeek: true }
    );
  const left = await read();
  expect(f.findKeyframe).not.toHaveBeenCalled();
  expect(f.starts).toHaveLength(2);
  expect(f.starts[1]).toBeLessThan(24);
  expect(f.decoded[before]).toBe(22);
  expect(f.decoded.length - before).toBe(61);
  expect(binding(previous).timestamp).toBe(1);
  expect(binding(left)).toMatchObject({
    timestamp: 719 / 30,
    nextTimestamp: 24,
    heldAtRetainedEnd: true,
  });
  (await read())?.release();
  expect(f.starts).toHaveLength(2);
  left?.release();
  previous?.release();
  f.provider.dispose();
});

it('retains the strict left-hand endpoint and never skips it using the keyframe index', async () => {
  const f = forwardJumpFixture(async () => 24);
  const previous = await f.provider.acquire([demand(21.267)], signal());
  previous?.release();
  const retained = await f.provider.acquire(
    [{ ...demand(25), rangeEnd: 25, endpoint: 'retained-end' }],
    signal()
  );
  expect(f.findKeyframe).not.toHaveBeenCalled();
  expect(binding(retained)).toMatchObject({
    timestamp: 749 / 30,
    nextTimestamp: 25,
    heldAtRetainedEnd: true,
  });
  retained?.release();
  f.provider.dispose();
});

it('does not replace the sequential stream after a keyframe lookup is cancelled', async () => {
  const entered = Promise.withResolvers<void>();
  const keyframe = Promise.withResolvers<number>();
  const f = forwardJumpFixture(() => {
    entered.resolve();
    return keyframe.promise;
  });
  const previous = await f.provider.acquire([demand(21.267)], signal());
  previous?.release();
  const controller = new AbortController();
  const superseded = f.provider.acquire([demand(25.067)], controller.signal);
  const rejected = expect(superseded).rejects.toMatchObject({ name: 'AbortError' });
  await entered.promise;
  controller.abort();
  keyframe.resolve(24);
  await rejected;
  const next = await f.provider.acquire([demand(21.404)], signal());
  expect(binding(next).timestamp).toBe(21.4);
  expect(f.starts).toEqual([21.267]);
  next?.release();
  f.provider.dispose();
});

it('retires consumed originals before a pending finite-output read while its GPU clone stays borrowed', async () => {
  const reading = Promise.withResolvers<void>();
  const continueRead = Promise.withResolvers<void>();
  const originals = new Set<VideoSample>();
  const cloneCounts = new Map<VideoSample, number>();
  const cloneOrigins = new Map<VideoSample, VideoSample>();
  const backingCount = () => new Set([...originals, ...cloneOrigins.values()]).size;
  const next = vi.fn();
  const stream: PreviewSourceStream = {
    end: 1,
    samples(start) {
      let index = Math.floor(start * 10);
      const iterator: AsyncIterableIterator<VideoSample> = {
        async next() {
          next();
          if (next.mock.calls.length === 3) {
            reading.resolve();
            await continueRead.promise;
          }
          if (backingCount() >= 2)
            throw new Error('Controlled source output capacity is exhausted.');
          const value = sample(index++ / 10);
          originals.add(value);
          const close = value.close.bind(value);
          vi.spyOn(value, 'close').mockImplementation(() => {
            originals.delete(value);
            close();
          });
          const clone = value.clone.bind(value);
          vi.spyOn(value, 'clone').mockImplementation(() => {
            const borrowed = clone();
            const closeBorrowed = borrowed.close.bind(borrowed);
            vi.spyOn(borrowed, 'close').mockImplementation(() => {
              cloneCounts.set(borrowed, (cloneCounts.get(borrowed) ?? 0) + 1);
              closeBorrowed();
              cloneOrigins.delete(borrowed);
              continueRead.resolve();
            });
            cloneCounts.set(borrowed, 0);
            cloneOrigins.set(borrowed, value);
            return borrowed;
          });
          return { done: false, value };
        },
        [Symbol.asyncIterator]() {
          return this;
        },
      };
      return iterator;
    },
    dispose: vi.fn(),
  };
  const samples = vi.spyOn(stream, 'samples');
  const provider = createPreviewSourceProvider({ open: async () => stream });
  const first = await provider.acquire([demand(0.02)], signal());
  const pending = provider.acquire([demand(0.32)], signal());
  await reading.promise;
  expect([...cloneCounts.values()]).toEqual([0]);
  expect(backingCount()).toBe(2);
  first?.release();
  const nextFrame = await pending;
  expect(binding(nextFrame)).toMatchObject({ timestamp: 0.3, nextTimestamp: 0.4 });
  expect(samples).toHaveBeenCalledOnce();
  expect(next).toHaveBeenCalledTimes(5);
  expect(originals.size).toBe(2);
  nextFrame?.release();
  provider.dispose();
  expect(originals.size).toBe(0);
  expect([...cloneCounts.values()]).toEqual([1, 1]);
});

it('retires old ring originals before awaiting iterator return while keeping GPU clones charged', async () => {
  const events: string[] = [];
  const clones: VideoSample[] = [];
  const stream: PreviewSourceStream = {
    end: 1,
    samples(start) {
      let index = Math.floor(start * 10);
      const iterator: AsyncIterableIterator<VideoSample> = {
        async next() {
          const value = sample(index++ / 10);
          const close = value.close.bind(value);
          vi.spyOn(value, 'close').mockImplementation(() => {
            events.push(`close:${value.timestamp}`);
            close();
          });
          const clone = value.clone.bind(value);
          vi.spyOn(value, 'clone').mockImplementation(() => {
            const borrowed = clone();
            vi.spyOn(borrowed, 'close');
            clones.push(borrowed);
            return borrowed;
          });
          return { done: false, value };
        },
        async return() {
          events.push('return');
          return { done: true, value: undefined };
        },
        [Symbol.asyncIterator]() {
          return this;
        },
      };
      return iterator;
    },
    dispose: vi.fn(),
  };
  const provider = createPreviewSourceProvider({ open: async () => stream });
  const first = await provider.acquire([demand(0.32)], signal());
  const backward = await provider.acquire([demand(0.02)], signal());
  expect(events.indexOf('close:0.3')).toBeLessThan(events.indexOf('return'));
  expect(events.indexOf('close:0.4')).toBeLessThan(events.indexOf('return'));
  expect(vi.mocked(clones[0]!.close)).not.toHaveBeenCalled();
  expect(binding(first).timestamp).toBe(0.3);
  first?.release();
  backward?.release();
  provider.dispose();
  expect(clones.map((clone) => vi.mocked(clone.close).mock.calls.length)).toEqual([1, 1]);
});

it('keeps the selected terminal bracket alive when its target is within rounding distance of EOF', async () => {
  const f = fixture([0, 0.1, 0.3], 0.5);
  const lease = await f.provider.acquire([demand(0.499999)], signal());
  expect(binding(lease)).toMatchObject({ timestamp: 0.3, nextTimestamp: 0.5 });
  const cached = await f.provider.acquire([demand(0.499999)], signal(), { discontinuity: true });
  expect(binding(cached)).toMatchObject({ timestamp: 0.3, nextTimestamp: 0.5 });
  lease?.release();
  cached?.release();
  f.provider.dispose();
});

it('does not install an aborted discontinuity iterator after its old return settles', async () => {
  const returning = Promise.withResolvers<void>();
  const finishReturn = Promise.withResolvers<void>();
  const starts: number[] = [];
  let firstReturn = true;
  const stream: PreviewSourceStream = {
    end: 100,
    samples(start) {
      starts.push(start);
      let index = Math.floor(start * 10);
      const iterator: AsyncIterableIterator<VideoSample> = {
        async next() {
          return { done: false, value: sample(index++ / 10) };
        },
        async return() {
          if (firstReturn) {
            firstReturn = false;
            returning.resolve();
            await finishReturn.promise;
          }
          return { done: true, value: undefined };
        },
        [Symbol.asyncIterator]() {
          return this;
        },
      };
      return iterator;
    },
    dispose: vi.fn(),
  };
  const provider = createPreviewSourceProvider({ open: async () => stream });
  const initial = await provider.acquire([demand(0.02)], signal());
  initial?.release();
  const controller = new AbortController();
  const replaced = provider
    .acquire([demand(37.5)], controller.signal, { discontinuity: true })
    .catch((error: unknown) => error);
  await returning.promise;
  controller.abort();
  expect(await replaced).toMatchObject({ name: 'AbortError' });
  const latest = provider.acquire([demand(0.02)], signal());
  finishReturn.resolve();
  const lease = await latest;
  expect(binding(lease).timestamp).toBe(0);
  expect(starts).toEqual([0.02, 0.02]);
  lease?.release();
  provider.dispose();
});

it('admits the verified leading sample explicitly while preserving target and original PTS', async () => {
  const f = fixture([1 / 60, 2 / 60, 0.1]);
  Object.assign(f.stream, { leadingSampleTime: 1 / 60 });
  const lease = await f.provider.acquire(
    [{ ...demand(0), rangeStart: 0, rangeEnd: 0.5 }],
    signal()
  );
  expect(binding(lease)).toMatchObject({
    target: 0,
    sampleTime: 1 / 60,
    timestamp: 1 / 60,
    nextTimestamp: 2 / 60,
  });
  expect(f.stream.samples).toHaveBeenCalledWith(1 / 60, 0.5);
  const ordinary = await f.provider.acquire([demand(0.02)], signal());
  expect(binding(ordinary).timestamp).toBe(1 / 60);
  expect(binding(ordinary)).not.toHaveProperty('sampleTime');
  lease?.release();
  ordinary?.release();
  f.provider.dispose();
});

it.each(['missing', 'mismatch', 'outside-end', 'outside-start', 'invalid'] as const)(
  'rejects leading sampling for %s admission',
  async (reason) => {
    const f = fixture([1 / 60, 2 / 60, 0.1]);
    if (reason !== 'missing')
      Object.assign(f.stream, {
        leadingSampleTime: reason === 'mismatch' ? 0.01 : reason === 'invalid' ? NaN : 1 / 60,
      });
    await expect(
      f.provider.acquire(
        [
          {
            ...demand(0),
            rangeStart: reason === 'outside-start' ? 0.02 : 0,
            rangeEnd: reason === 'outside-end' ? 1 / 60 : 0.5,
          },
        ],
        signal()
      )
    ).rejects.toThrow('Preview source frame is unavailable.');
    f.provider.dispose();
  }
);

function defaultLeadingFixture(
  first: number,
  rate = 60,
  resolution = 60000,
  stats?: Promise<{ averagePacketRate: number }>
) {
  const dispose = vi.fn();
  const computePacketStats = vi.fn(async () => (stats ? await stats : { averagePacketRate: rate }));
  const getTimeResolution = vi.fn(async () => resolution);
  const samples = vi.fn(async function* () {
    for (const time of [first, first + 1 / 60, 0.2]) yield sample(time);
  });
  vi.doMock('mediabunny', async (importOriginal) => ({
    ...(await importOriginal<typeof import('mediabunny')>()),
    Input: class {
      dispose = dispose;
      async getPrimaryVideoTrack() {
        return {
          canDecode: async () => true,
          getDecoderConfig: async () => ({ codec: 'avc1.42001f' }),
          computeDuration: async () => 0.5,
          getFirstTimestamp: async () => first,
          getTimeResolution,
          computePacketStats,
        };
      }
    },
    UrlSource: class {},
    VideoSampleSink: class {
      samples = samples;
    },
  }));
  return { dispose, computePacketStats, getTimeResolution, samples };
}

it.each([1 / 60, 0, 0.2, NaN] as const)(
  'bounds default leading admission from metadata for first PTS %s',
  async (first) => {
    const f = defaultLeadingFixture(first);
    const provider = createPreviewSourceProvider();
    try {
      if (first === 1 / 60 || first === 0) {
        const lease = await provider.acquire([demand(0)], signal());
        expect(binding(lease).target).toBe(0);
        expect(binding(lease).timestamp).toBe(first);
        if (first > 0) expect(binding(lease)).toHaveProperty('sampleTime', first);
        else expect(binding(lease)).not.toHaveProperty('sampleTime');
        lease?.release();
      } else
        await expect(provider.acquire([demand(0)], signal())).rejects.toThrow(
          'Preview source frame is unavailable.'
        );
      if (first > 0) {
        expect(f.computePacketStats).toHaveBeenCalledWith(256, { metadataOnly: true });
        expect(f.getTimeResolution).toHaveBeenCalledOnce();
      } else {
        expect(f.computePacketStats).not.toHaveBeenCalled();
        expect(f.getTimeResolution).toHaveBeenCalledOnce();
      }
    } finally {
      provider.dispose();
      vi.doUnmock('mediabunny');
    }
  }
);

it.each([
  [NaN, 60000],
  [0, 60000],
  [60, NaN],
  [60, 0],
])('rejects invalid admission metadata rate=%s resolution=%s', async (rate, resolution) => {
  defaultLeadingFixture(1 / 60, rate, resolution);
  const provider = createPreviewSourceProvider();
  try {
    await expect(provider.acquire([demand(0)], signal())).rejects.toThrow(
      'Preview source frame is unavailable.'
    );
  } finally {
    provider.dispose();
    vi.doUnmock('mediabunny');
  }
});

it('disposes a source cancelled while its bounded metadata probe is pending', async () => {
  const stats = Promise.withResolvers<{ averagePacketRate: number }>();
  const entered = Promise.withResolvers<void>();
  const f = defaultLeadingFixture(1 / 60, 60, 60000, stats.promise);
  f.computePacketStats.mockImplementation(async () => {
    entered.resolve();
    return await stats.promise;
  });
  const provider = createPreviewSourceProvider();
  try {
    const pending = provider.acquire([demand(0)], signal()).catch((error: unknown) => error);
    await entered.promise;
    provider.dispose();
    stats.resolve({ averagePacketRate: 60 });
    expect(await pending).toMatchObject({ name: 'AbortError' });
    // The physical opening continuation checks its cancellation before making a sink.
    await stats.promise;
    await Promise.resolve();
    await Promise.resolve();
    expect(f.dispose).toHaveBeenCalledOnce();
    expect(f.samples).not.toHaveBeenCalled();
  } finally {
    provider.dispose();
    vi.doUnmock('mediabunny');
  }
});

it.each(['open', 'decode'] as const)(
  'retains the %s cause behind a fixed source error and controlled summary',
  async (stage) => {
    const cause = new Error('private decoder details');
    const stream: PreviewSourceStream = {
      end: 1,
      samples() {
        return {
          async next(): Promise<IteratorResult<VideoSample>> {
            throw cause;
          },
          [Symbol.asyncIterator]() {
            return this;
          },
        };
      },
      dispose: vi.fn(),
    };
    const provider = createPreviewSourceProvider({
      open: async () => {
        if (stage === 'open') throw cause;
        return stream;
      },
    });
    const summary = vi.fn();
    const attempt = createReviewExportDiagnostics(
      { destination: 'preview', route: 'render' },
      summary
    );
    try {
      const failure = await attempt
        .phase('decode', () => provider.acquire([demand(0.02)], signal()))
        .catch((value: unknown) => value);
      expect(failure).toMatchObject({
        stage: 'decode',
        cause: {
          message: 'Preview source frame is unavailable.',
          cause,
        },
      });
      attempt.reportFailure(failure);
      expect(summary).toHaveBeenCalledExactlyOnceWith(
        'preview outcome=failed route=render destination=preview stage=decode code=decode-failed'
      );
      expect(summary.mock.calls[0]![0]).not.toContain('private decoder details');
    } finally {
      provider.dispose();
    }
  }
);

it.each([1000, 1e9 / 3_000_000])(
  'keeps strict request intent on the verified %s timestamp grid',
  (resolution) => {
    const end = 700 / resolution;
    const request = {
      id: 'held',
      url: 'blob:grid',
      time: end,
      rangeEnd: end,
      endpoint: 'retained-end' as const,
    };
    const selected = resolvePreviewSourceRequest(request, end + 1, undefined, resolution);
    expect(selected).toMatchObject({
      retainedEnd: end,
      strictEnd: end,
      decodeTime: 699 / resolution,
      lookupTime: 699 / resolution,
    });
    expect(selected.lookupTime).toBeLessThan(end);
    expect(
      resolvePreviewSourceRequest(
        { id: 'ordinary', url: 'blob:grid', time: 0.1 },
        end + 1,
        undefined,
        resolution
      ).lookupTime
    ).toBe(resolvePreviewSourceOrdinaryTime(0.1, end + 1).lookupTime);
  }
);
it('opens an ordinary real source with a fractional container resolution', async () => {
  const f = defaultLeadingFixture(0, 30, 1e9 / 3_000_000);
  const provider = createPreviewSourceProvider();
  const lease = await provider.acquire([demand(0)], signal());
  expect(binding(lease)).toMatchObject({ timestamp: 0, target: 0 });
  expect(f.getTimeResolution).toHaveBeenCalledOnce();
  lease?.release();
  provider.dispose();
});

it('shares an opaque identity per retained sample only on opt-in', async () => {
  const stream: PreviewSourceStream = {
    end: 0.5,
    samples: vi.fn(() => {
      const items = [sample(0), sample(0.1), sample(0.2)];
      let index = 0;
      return {
        async next(): Promise<IteratorResult<VideoSample>> {
          const value = items[index++];
          return value ? { done: false, value } : { done: true, value: undefined };
        },
        async return(): Promise<IteratorResult<VideoSample>> {
          for (const remaining of items.slice(index)) remaining.close();
          index = items.length;
          return { done: true, value: undefined };
        },
        [Symbol.asyncIterator]() {
          return this;
        },
      };
    }),
    dispose: vi.fn(),
  };
  const provider = createPreviewSourceProvider({ open: vi.fn(async () => stream) });
  try {
    // Ordinary moving acquire advances the sample without allocating or exposing sampleIdentity.
    const ordinary = await provider.acquire([demand(0.02)], signal());
    expect('sampleIdentity' in binding(ordinary)).toBe(false);
    expect(binding(ordinary).sampleIdentity).toBeUndefined();
    ordinary?.release();

    // Opt-in on the already-retained sample lazily allocates and shares one frozen opaque token.
    const first = await provider.acquire([demand(0.02)], signal(), { sampleIdentity: true });
    const second = await provider.acquire([demand(0.05)], signal(), { sampleIdentity: true });
    const token1 = binding(first).sampleIdentity;
    const token2 = binding(second).sampleIdentity;
    expect(typeof token1).toBe('object');
    expect(token1).not.toBeNull();
    expect(Object.isFrozen(token1)).toBe(true);
    expect(Object.keys(token1!)).toEqual([]);
    expect(token2).toBe(token1);
    expect(binding(first).source).not.toBe(binding(second).source);
    first?.release();
    second?.release();

    // Ordinary acquire on the same retained sample still omits sampleIdentity.
    const ordinaryAfter = await provider.acquire([demand(0.05)], signal());
    expect('sampleIdentity' in binding(ordinaryAfter)).toBe(false);
    ordinaryAfter?.release();

    const restarted = await provider.acquire([demand(0.02)], signal(), {
      discontinuity: true,
      sampleIdentity: true,
    });
    const token3 = binding(restarted).sampleIdentity;
    expect(binding(restarted).timestamp).toBe(0);
    expect(token3).toBe(token1);
    restarted?.release();

    provider.retainSources(new Set());
    const reopened = await provider.acquire([demand(0.02)], signal(), { sampleIdentity: true });
    const token4 = binding(reopened).sampleIdentity;
    expect(binding(reopened).timestamp).toBe(0);
    expect(token4).toBeDefined();
    expect(token4).not.toBe(token3);
    reopened?.release();
  } finally {
    provider.dispose();
  }
});

it('advances two clip read positions on one physical asset without reopening their iterators', async () => {
  const starts: number[] = [];
  const stream: PreviewSourceStream = {
    end: 15,
    timeResolution: 1000,
    async *samples(start, end) {
      starts.push(start);
      for (let tick = Math.floor(start * 10); tick / 10 < end; tick++) yield sample(tick / 10);
    },
    dispose: vi.fn(),
  };
  const open = vi.fn(async () => stream);
  const provider = createPreviewSourceProvider({ open });
  try {
    for (let index = 0; index < 8; index++) {
      const first = 0.02 + index / 10;
      const second = 10.02 + index / 10;
      const lease = await provider.acquire(
        [
          { ...demand(first, 'left'), cursor: 'clip-left' },
          { ...demand(second, 'right'), cursor: 'clip-right' },
        ],
        signal()
      );
      try {
        expect(binding(lease, 'left').timestamp).toBe(index / 10);
        expect(binding(lease, 'right').timestamp).toBe(10 + index / 10);
      } finally {
        lease?.release();
      }
    }
    expect(open).toHaveBeenCalledOnce();
    expect(starts).toEqual([0.02, 10.02]);
    const seek = await provider.acquire([{ ...demand(0.02), cursor: 'clip-left' }], signal(), {
      discontinuity: true,
    });
    expect(binding(seek).timestamp).toBe(0);
    seek?.release();
    const resume = await provider.acquire([{ ...demand(10.82), cursor: 'clip-right' }], signal());
    expect(binding(resume).timestamp).toBe(10.8);
    resume?.release();
    expect(starts).toHaveLength(3);
  } finally {
    provider.dispose();
  }
  expect(stream.dispose).toHaveBeenCalledOnce();
});

it('recovers one failing iterator without disturbing the live second placement of the same file', async () => {
  const starts: number[] = [];
  let failSecond = true;
  const stream: PreviewSourceStream = {
    end: 15,
    timeResolution: 1000,
    async *samples(start, end) {
      starts.push(start);
      if (start > 8 && failSecond) {
        failSecond = false;
        throw new Error('one position failed');
      }
      for (let tick = Math.floor(start * 10); tick / 10 < end; tick++) yield sample(tick / 10);
    },
    dispose: vi.fn(),
  };
  const open = vi.fn(async () => stream);
  const provider = createPreviewSourceProvider({ open });
  const read = (time: number, cursor: string) =>
    provider.acquire([{ ...demand(time), cursor }], signal());
  try {
    const first = await read(0.02, 'left');
    try {
      await expect(read(10.02, 'right')).rejects.toThrow('Preview source frame is unavailable');
      expect(stream.dispose).not.toHaveBeenCalled();
      expect(binding(first).timestamp).toBe(0);
      const next = await read(0.12, 'left');
      expect(binding(next).timestamp).toBe(0.1);
      next?.release();
      const retry = await read(10.02, 'right');
      expect(binding(retry).timestamp).toBe(10);
      retry?.release();
      expect(open).toHaveBeenCalledOnce();
      expect(starts).toEqual([0.02, 10.02, 10.02]);
    } finally {
      first?.release();
    }
  } finally {
    provider.dispose();
  }
  expect(stream.dispose).toHaveBeenCalledOnce();
});

it('admits a named placement when previously opened unnamed assets have no decoded frames', async () => {
  const f = fixture();
  f.provider.dispose();
  const provider = createPreviewSourceProvider({
    open: async (url) => (url === 'blob:source' ? f.stream : null),
  });
  try {
    for (let index = 0; index < 65; index++)
      expect(
        await provider.acquire([demand(0, 'probe', 'blob:absent-' + index)], signal())
      ).toBeNull();
    const available = await provider.acquire([{ ...demand(0.02), cursor: 'placement' }], signal());
    expect(binding(available).timestamp).toBe(0);
    available?.release();
  } finally {
    provider.dispose();
  }
});

it.each([
  [0.48, false],
  [0.5, false],
  [0.5, true],
] as const)(
  'recovers the exact hover at %s inside a gap evicted by a second UHD layer (duplicate PTS: %s)',
  async (time, duplicate) => {
    const borrowed = Promise.withResolvers<void>();
    const starts: string[] = [];
    const originals: VideoSample[] = [];
    const provider = createPreviewSourceProvider({
      bidirectional: true,
      open: async (url) => ({
        end: 2,
        timeResolution: 1000,
        keyframeAtOrBefore: async () => 0,
        async *samples(start) {
          starts.push(url);
          if (url === 'blob:b') await borrowed.promise;
          const bytes = 3840 * 2160 * (duplicate && url === 'blob:b' ? 4 : 1.5);
          const ticks = Array.from({ length: 50 }, (_, index) => index);
          if (duplicate && url === 'blob:a') ticks.splice(16, 0, 16);
          for (const tick of ticks) {
            if (tick < Math.floor(start * 25)) continue;
            const value = sample(tick / 25);
            vi.spyOn(value, 'allocationSize').mockReturnValue(bytes);
            vi.spyOn(value, 'close');
            originals.push(value);
            if (url === 'blob:a' && tick === 11) {
              const clone = value.clone.bind(value);
              vi.spyOn(value, 'clone').mockImplementation(() => {
                borrowed.resolve();
                return clone();
              });
            }
            yield value;
          }
        },
        dispose: vi.fn(),
      }),
    });
    const read = (at: number, layers: string[]) =>
      provider.acquire(
        layers.map((cursor) => ({ ...demand(at, cursor, 'blob:' + cursor), cursor })),
        signal(),
        { interactiveSeek: true, outputTime: at }
      );
    try {
      (await read(0.6, ['a']))?.release();
      const overlap = await read(0.45, ['a', 'b']);
      expect(binding(overlap, 'a').timestamp).toBe(0.44);
      // The pinned 0.44 sample survives, but its immediate successor does not.
      expect(originals[11]!.close).not.toHaveBeenCalled();
      expect(originals[12]!.close).toHaveBeenCalledOnce();
      overlap?.release();
      if (duplicate) {
        // The larger B leaves only 0.44 and the first 0.64 in A. Release B,
        // then replace the incomplete 0.64 without extending the 0.44 interval.
        expect(originals[15]!.close).toHaveBeenCalledOnce();
        expect(originals[16]!.close).not.toHaveBeenCalled();
        (await read(0.46, ['a']))?.release();
        const later = await read(0.65, ['a']);
        expect(binding(later, 'a').timestamp).toBe(0.64);
        expect(originals[16]!.close).toHaveBeenCalledOnce();
        later?.release();
      }
      const next = await read(time, ['a']);
      expect(binding(next, 'a')).toMatchObject({ timestamp: 0.48, nextTimestamp: 0.52 });
      expect(starts).toEqual(['blob:a', 'blob:b', 'blob:a']);
      next?.release();
    } finally {
      provider.dispose();
    }
    for (const value of originals) expect(value.close).toHaveBeenCalledOnce();
  }
);

it('preserves both active read positions when their exact samples exceed the shared budget', async () => {
  const secondRead = Promise.withResolvers<void>();
  const originals: VideoSample[] = [];
  let readingSuccessors = 0;
  let sampleBytes = 34 * 1024 * 1024;
  const provider = createPreviewSourceProvider({
    open: async () => ({
      end: 12,
      async *samples(start) {
        for (const offset of [0, 0.1]) {
          if (offset > 0) {
            if (++readingSuccessors === 2) secondRead.resolve();
            await secondRead.promise;
          }
          const value = sample(Math.floor(start) + offset);
          vi.spyOn(value, 'allocationSize').mockReturnValue(sampleBytes);
          vi.spyOn(value, 'close');
          originals.push(value);
          yield value;
        }
      },
      dispose() {},
    }),
  });
  const demands = [
    { ...demand(0.02, 'left'), cursor: 'left' },
    { ...demand(10.02, 'right'), cursor: 'right' },
  ];
  try {
    await expect(provider.acquire(demands, signal())).rejects.toMatchObject({
      name: 'EffectRuntimeResourceError',
    });
    sampleBytes = 16;
    const retry = await provider.acquire(demands, signal());
    expect(binding(retry, 'left').timestamp).toBe(0);
    expect(binding(retry, 'right').timestamp).toBe(10);
    retry?.release();
  } finally {
    provider.dispose();
  }
  expect(originals.every((value) => vi.mocked(value.close).mock.calls.length === 1)).toBe(true);
});

it('shares a UHD sample across six equal placements and separates a placement when it moves', async () => {
  const starts: number[] = [];
  const originals: VideoSample[] = [];
  const provider = createPreviewSourceProvider({
    open: async () => ({
      end: 5,
      async *samples(start) {
        starts.push(start);
        for (const offset of [0, 0.1, 0.2]) {
          const value = sample(Math.floor(start) + offset);
          vi.spyOn(value, 'allocationSize').mockReturnValue((3840 * 2160 * 3) / 2);
          vi.spyOn(value, 'close');
          originals.push(value);
          yield value;
        }
      },
      dispose() {},
    }),
  });
  const placements = Array.from({ length: 6 }, (_, index) => ({
    ...demand(0.02, String(index)),
    cursor: 'clip:' + index,
  }));
  try {
    const shared = await provider.acquire(placements, signal(), { sampleIdentity: true });
    try {
      const first = binding(shared, '0');
      for (const { id } of placements) {
        expect(binding(shared, id).timestamp).toBe(0);
        expect(binding(shared, id).sampleIdentity).toBe(first.sampleIdentity);
      }
      expect(starts).toEqual([0.02]);
      const other = await provider.acquire(
        [placements[0]!, { ...placements[1]!, time: 3.02 }],
        signal(),
        { sampleIdentity: true }
      );
      try {
        expect(binding(other, '0').sampleIdentity).toBe(first.sampleIdentity);
        expect(binding(other, '1').timestamp).toBe(3);
        expect(starts).toEqual([0.02, 3.02]);
      } finally {
        other?.release();
      }
    } finally {
      shared?.release();
    }
  } finally {
    provider.dispose();
  }
  for (const value of originals) expect(value.close).toHaveBeenCalledOnce();
});

it.each(['use', 'seek', 'different-range'] as const)(
  'delivers current sources while an upcoming position is blocked, then handles %s',
  async (action) => {
    const started = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    const starts: number[] = [];
    const originals: VideoSample[] = [];
    const stream: PreviewSourceStream = {
      end: 15,
      async *samples(start) {
        starts.push(start);
        if (starts.length === 1 && start === 10.02) {
          started.resolve();
          await gate.promise;
        }
        for (let tick = Math.floor(start * 10); tick < 150; tick++) {
          const value = sample(tick / 10);
          originals.push(value);
          vi.spyOn(value, 'close');
          yield value;
        }
      },
      dispose: vi.fn(),
    };
    const open = vi.fn(async () => stream);
    const provider = createPreviewSourceProvider({ open });
    const scope = new AbortController();
    const future = { ...demand(10.02, 'fixed'), cursor: 'right' };
    expect(provider.prefetch).toEqual(expect.any(Function));
    const preparation = provider.prefetch!([future], scope.signal).catch(() => undefined);
    try {
      await started.promise;
      const now = await provider.acquire([{ ...demand(0.02), cursor: 'left' }], signal());
      expect(binding(now).timestamp).toBe(0);
      now?.release();
      if (action === 'use') {
        const required = provider.acquire([future], signal());
        gate.resolve();
        const ready = await required;
        expect(binding(ready, 'fixed').timestamp).toBe(10);
        ready?.release();
        const next = await provider.acquire([{ ...future, time: 10.12 }], signal());
        expect(binding(next, 'fixed').timestamp).toBe(10.1);
        next?.release();
        expect(starts).toEqual([10.02, 0.02]);
      } else if (action === 'seek') {
        scope.abort();
        const sought = await provider.acquire([{ ...future, time: 5.02 }], signal());
        expect(binding(sought, 'fixed').timestamp).toBe(5);
        sought?.release();
        expect(starts).toEqual([10.02, 0.02, 5.02]);
      } else {
        const acquired = provider.acquire([{ ...future, rangeStart: 10, rangeEnd: 11 }], signal());
        try {
          await vi.waitFor(() => expect(starts).toEqual([10.02, 0.02, 10.02]));
        } finally {
          gate.resolve();
          const ready = await acquired;
          expect(binding(ready, 'fixed').timestamp).toBe(10);
          ready?.release();
        }
      }
      expect(open).toHaveBeenCalledOnce();
    } finally {
      gate.resolve();
      await preparation;
      provider.dispose();
    }
    expect(stream.dispose).toHaveBeenCalledOnce();
    expect(originals.every((value) => vi.mocked(value.close).mock.calls.length === 1)).toBe(true);
  }
);

it.each(['complete', 'fail'] as const)(
  'starts the independent position while the first decoder is blocked and drains on %s',
  async (outcome) => {
    const started: number[] = [];
    const clones: VideoSample[] = [];
    const hold = Promise.withResolvers<void>();
    const stream: PreviewSourceStream = {
      end: 15,
      timeResolution: 1000,
      async *samples(start, end) {
        started.push(start);
        if (start < 1) {
          await hold.promise;
          if (outcome === 'fail') throw new Error('left decoder failed');
        }
        for (let tick = Math.floor(start * 10); tick / 10 < end; tick++) {
          const original = sample(tick / 10);
          const clone = original.clone.bind(original);
          vi.spyOn(original, 'clone').mockImplementation(() => {
            const value = clone();
            clones.push(value);
            vi.spyOn(value, 'close');
            return value;
          });
          yield original;
        }
      },
      dispose: vi.fn(),
    };
    const open = vi.fn(async () => stream);
    const provider = createPreviewSourceProvider({ open });
    const result = provider
      .acquire(
        [
          { ...demand(0.02, 'left'), cursor: 'left' },
          { ...demand(10.02, 'right'), cursor: 'right' },
          { ...demand(10.12, 'right-next'), cursor: 'right' },
        ],
        signal()
      )
      .then(
        (lease) => ({ lease }),
        (error: unknown) => ({ error })
      );
    try {
      await vi.waitFor(() => expect(started).toEqual([0.02, 10.02]));
      await vi.waitFor(() => expect(clones).toHaveLength(2));
      hold.resolve();
      const finished = await result;
      if (outcome === 'complete') {
        if (!('lease' in finished)) throw new Error('Missing complete frame');
        expect(binding(finished.lease, 'left').timestamp).toBe(0);
        expect(binding(finished.lease, 'right').timestamp).toBe(10);
        expect(binding(finished.lease, 'right-next').timestamp).toBe(10.1);
        expect([...finished.lease!.bindings.keys()]).toEqual(['left', 'right', 'right-next']);
        finished.lease?.release();
      } else {
        expect(finished).toHaveProperty('error');
      }
      expect(open).toHaveBeenCalledOnce();
      expect(clones.every((value) => vi.mocked(value.close).mock.calls.length === 1)).toBe(true);
    } finally {
      hold.resolve();
      const value = await result;
      if ('lease' in value) value.lease?.release();
      provider.dispose();
    }
  }
);

it('retires departed placement decoders while borrowed frames and the next declared input survive', async () => {
  const running = new Set<number>();
  const starts: number[] = [];
  const firstBorrowers: VideoSample[] = [];
  const stream: PreviewSourceStream = {
    end: 30,
    async *samples(start) {
      starts.push(start);
      running.add(start);
      try {
        for (let tick = Math.floor(start * 10); tick < 300; tick++) {
          const value = sample(tick / 10);
          vi.spyOn(value, 'allocationSize').mockReturnValue(1920 * 1080 * 1.5);
          if (tick === 0) {
            const clone = value.clone.bind(value);
            vi.spyOn(value, 'clone').mockImplementation(() => {
              const borrowed = clone();
              vi.spyOn(borrowed, 'close');
              firstBorrowers.push(borrowed);
              return borrowed;
            });
          }
          yield value;
        }
      } finally {
        running.delete(start);
      }
    },
    dispose: vi.fn(),
  };
  const open = vi.fn(async () => stream);
  const provider = createPreviewSourceProvider({ open });
  const held: PreviewSourceLease[] = [];
  const input = (index: number) => ({ ...demand(index + 0.02), cursor: 'clip-' + index });
  try {
    const first = await provider.acquire([input(0)], signal(), { outputTime: 0 });
    expect(first).not.toBeNull();
    held.push(first!);
    await provider.prefetch!([input(12)], signal(), 12);
    for (let index = 1; index <= 12; index++) {
      const current = await provider.acquire([input(index)], signal(), { outputTime: index });
      try {
        expect(binding(current).timestamp).toBe(index);
        expect([...running].sort((a, b) => a - b)).toEqual(
          index === 12 ? [12.02] : [index + 0.02, 12.02]
        );
        expect(firstBorrowers).toHaveLength(1);
        expect(firstBorrowers[0]!.close).not.toHaveBeenCalled();
      } finally {
        current?.release();
      }
    }
    expect(starts.filter((time) => time === 12.02)).toHaveLength(1);
    expect(open).toHaveBeenCalledOnce();
  } finally {
    for (const lease of held) lease.release();
    provider.dispose();
  }
  await vi.waitFor(() => expect(running.size).toBe(0));
  expect(firstBorrowers[0]!.close).toHaveBeenCalledOnce();
});

it.each(['deadline', 'cancel', 'use'] as const)(
  'releases completed future decoder interest on %s and keeps a claimed position live',
  async (finish) => {
    const starts: number[] = [];
    const returns: number[] = [];
    const provider = createPreviewSourceProvider({
      open: async () => ({
        end: 10,
        async *samples(start) {
          starts.push(start);
          try {
            for (let i = Math.floor(start * 10); i < 100; i++) yield sample(i / 10);
          } finally {
            returns.push(start);
          }
        },
        dispose() {},
      }),
    });
    const scope = new AbortController();
    const present = { ...demand(0.02), cursor: 'current' };
    const future = { ...demand(8.02), cursor: 'upcoming' };
    try {
      await provider.prefetch!([future], scope.signal, 2);
      (await provider.acquire([present], signal(), { outputTime: 1 }))?.release();
      expect(returns).toEqual([]);
      if (finish === 'use') {
        (await provider.acquire([future], signal(), { outputTime: 2 }))?.release();
        scope.abort();
        (
          await provider.acquire([{ ...future, time: 8.12 }], signal(), { outputTime: 2.1 })
        )?.release();
        expect(starts).toEqual([8.02, 0.02]);
        expect(returns).toEqual([0.02]);
      } else {
        if (finish === 'cancel') scope.abort();
        else (await provider.acquire([present], signal(), { outputTime: 2.1 }))?.release();
        await vi.waitFor(() => expect(returns).toEqual([8.02]));
      }
    } finally {
      provider.dispose();
    }
  }
);

it('retires departed readers on an unsupported complete output and can return to the original file', async () => {
  const active = new Set<number>();
  const open = vi.fn(async (url: string): Promise<PreviewSourceStream | null> => {
    if (url === 'blob:unsupported') return null;
    return {
      end: 10,
      async *samples(start) {
        active.add(start);
        try {
          for (let tick = Math.floor(start * 10); tick < 100; tick++) yield sample(tick / 10);
        } finally {
          active.delete(start);
        }
      },
      dispose() {},
    };
  });
  const provider = createPreviewSourceProvider({ open });
  provider.retainSources(new Set(['blob:source', 'blob:unsupported']));
  const position = (time: number, id: string) => ({ ...demand(time, id), cursor: id });
  const missing = { ...demand(0, 'missing', 'blob:unsupported'), cursor: 'missing' };
  const first = await provider.acquire([position(0.02, 'a'), position(3.02, 'b')], signal(), {
    outputTime: 0,
  });
  try {
    expect(active.size).toBe(2);
    await provider.prefetch!([position(7.02, 'next')], signal(), 3);
    expect(await provider.acquire([missing], signal())).toBeNull();
    expect(active.size).toBe(3);
    expect(await provider.acquire([missing], signal(), { outputTime: 2 })).toBeNull();
    await vi.waitFor(() => expect([...active]).toEqual([7.02]));
    expect(binding(first, 'a').source.sourceWidth).toBe(2);
    const returned = await provider.acquire([position(7.02, 'next')], signal(), { outputTime: 3 });
    try {
      expect(binding(returned, 'next').timestamp).toBe(7);
      expect(open).toHaveBeenCalledTimes(2);
    } finally {
      returned?.release();
    }
  } finally {
    first?.release();
    provider.dispose();
  }
});
