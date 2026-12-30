import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { VideoPreviewCacheRecord } from '../../composition/persistence/video-preview-cache';
import type { EncodedVideoPacketSource, VideoSample } from 'mediabunny';
import {
  reviewCheckpointFrameCount,
  reviewRetainedTimeRanges,
  reviewExportCheckpointKey,
  withReviewExportCheckpoint,
  withReviewCheckpointFallback,
  ReviewExportCheckpointIncompatible,
  openReviewExportCheckpoint,
  beginReviewExportCheckpoint,
  type ReviewExportCheckpointRange,
} from './export-checkpoints';

afterEach(() => vi.unstubAllGlobals());

it('binds the checkpoint identity to the content, generation, source and exact output settings', async () => {
  const basis = {
    generation: 'g1',
    sourceAssetId: 'asset1',
    revision: 12,
    fps: 60,
    enhancement: 'bicubic-sharpen',
  };
  const key = await reviewExportCheckpointKey(basis);
  expect(await reviewExportCheckpointKey({ ...basis })).toBe(key);
  for (const patch of [
    { generation: 'g2' },
    { sourceAssetId: 'asset2' },
    { revision: 13 },
    { fps: 30 },
    { enhancement: 'off' },
    { codec: 'av1', quality: 'HIGH' },
    { codec: 'av1', quality: 'MEDIUM' },
  ])
    expect(await reviewExportCheckpointKey({ ...basis, ...patch })).not.toBe(key);
  expect(await reviewExportCheckpointKey({ ...basis, codec: 'av1', quality: 'HIGH' })).not.toBe(
    await reviewExportCheckpointKey({ ...basis, codec: 'av1', quality: 'MEDIUM' })
  );
  const target = { ...basis, renderSettings: { videoBitrate: 200000 } };
  expect(await reviewExportCheckpointKey(target)).not.toBe(
    await reviewExportCheckpointKey({ ...basis, renderSettings: { videoBitrate: 210000 } })
  );
  expect(await reviewExportCheckpointKey(target)).not.toBe(
    await reviewExportCheckpointKey({ ...basis, renderSettings: { quality: 'HIGH' } })
  );
  expect(reviewCheckpointFrameCount(60)).toBe(300);
  expect(reviewCheckpointFrameCount(30)).toBe(150);
});

it('holds exclusive reuse authority; a concurrent writer uses the normal route', async () => {
  const identity = {
    projectId: 'p',
    storageKey: 'key',
    token: { databaseInstanceId: 'instance', jobId: 'job' },
  };
  let held = false;
  const request = vi.fn(
    async (
      _name: string,
      _options: unknown,
      callback: (lock: object | null) => Promise<unknown>
    ) => {
      if (held) return callback(null);
      held = true;
      try {
        return await callback({});
      } finally {
        held = false;
      }
    }
  );
  vi.stubGlobal('navigator', { locks: { request } });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let entered!: () => void;
  const ready = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const first = withReviewExportCheckpoint(identity, async (active) => {
    expect(active).toBe(identity);
    entered();
    await gate;
  });
  await ready;
  await withReviewExportCheckpoint(identity, async (active) => {
    expect(active).toBeUndefined();
  });
  release();
  await first;
  await withReviewExportCheckpoint(identity, async (active) => {
    expect(active).toBe(identity);
  });
  expect(request).toHaveBeenCalledTimes(3);
});

it('does not turn an actual rendering failure into a second invisible render', async () => {
  const identity = {
    projectId: 'p',
    storageKey: 'key',
    token: { databaseInstanceId: 'instance', jobId: 'job' },
  };
  vi.stubGlobal('navigator', {
    locks: {
      request: async (
        _key: string,
        _options: unknown,
        callback: (lock: object) => Promise<unknown>
      ) => callback({}),
    },
  });
  const render = vi.fn(async () => {
    throw Error('render failed');
  });
  await expect(withReviewExportCheckpoint(identity, render)).rejects.toThrow('render failed');
  expect(render).toHaveBeenCalledOnce();
});

it('retries only a segmented encoder compatibility failure with a fresh direct writer', async () => {
  const identity = {
    projectId: 'p',
    storageKey: 'key',
    token: { databaseInstanceId: 'instance', jobId: 'job' },
  };
  const reset = vi.fn();
  const signal = new AbortController().signal;
  const run = vi
    .fn()
    .mockRejectedValueOnce(
      new Error('encode', { cause: new ReviewExportCheckpointIncompatible('codec changed') })
    )
    .mockResolvedValueOnce('result');
  await expect(withReviewCheckpointFallback(identity, signal, run, reset)).resolves.toBe('result');
  expect(run.mock.calls).toEqual([[identity], [undefined]]);
  expect(reset).toHaveBeenCalledOnce();
  const cleanup = new AggregateError(
    [new ReviewExportCheckpointIncompatible('codec changed')],
    'cleanup failed'
  );
  run.mockReset().mockRejectedValueOnce(cleanup);
  await expect(withReviewCheckpointFallback(identity, signal, run, reset)).rejects.toBe(cleanup);
  expect(run).toHaveBeenCalledOnce();
});

type TestPacket = { timestamp: number; duration: number; type: 'key' | 'delta' };
type TestChunk = {
  packets: TestPacket[];
  codec: string;
  width: number;
  height: number;
  description?: number[];
};
const checkpointIo = vi.hoisted(() => ({
  load: vi.fn(),
  commit: vi.fn(),
  remove: vi.fn(),
  begin: vi.fn(),
  cancel: vi.fn(),
  dispose: vi.fn(),
  description: [1],
  invalidPacket: false,
}));
vi.mock('../../composition/persistence/video-preview-cache', async (original) => ({
  ...(await original<typeof import('../../composition/persistence/video-preview-cache')>()),
  loadVideoPreviewCacheRecord: checkpointIo.load,
  commitVideoPreviewCacheRecord: checkpointIo.commit,
  deleteVideoPreviewCacheRecord: checkpointIo.remove,
  beginVideoPreviewCacheJob: checkpointIo.begin,
}));
vi.mock('../../composition/persistence/infrastructure/mutation-barrier', async (original) => ({
  ...(await original<
    typeof import('../../composition/persistence/infrastructure/mutation-barrier')
  >()),
  runWithDurableAssetLifecycleLock: (operation: () => Promise<unknown>) => operation(),
  runWithPersistenceMutationTransition: (operation: () => Promise<unknown>) => operation(),
}));
vi.mock('./media-output', () => ({
  createReviewVideoSampleSource: vi.fn((settings: { codec: string }) => ({
    packets: [] as TestPacket[],
    codec: settings.codec,
    async add(sample: TestPacket, options?: { keyFrame: boolean }) {
      this.packets.push({
        timestamp: sample.timestamp,
        duration: sample.duration,
        type: options?.keyFrame ? 'key' : 'delta',
      });
    },
    close() {},
  })),
}));
vi.mock('mediabunny', async (original) => ({
  ...(await original<typeof import('mediabunny')>()),
  BufferTarget: class {
    buffer: ArrayBuffer | null = null;
  },
  BlobSource: class {
    constructor(readonly blob: Blob) {}
  },
  Input: class {
    constructor(private readonly input: { source: { blob: Blob } }) {}
    async getPrimaryVideoTrack() {
      const chunk = JSON.parse(await this.input.source.blob.text()) as TestChunk;
      return {
        ...chunk,
        getDisplayWidth: async () => chunk.width,
        getDisplayHeight: async () => chunk.height,
        getTimeResolution: async () => 1000,
        getDecoderConfig: async () => ({
          codec: chunk.codec,
          codedWidth: chunk.width,
          codedHeight: chunk.height,
          description: new Uint8Array(chunk.description ?? []),
        }),
      };
    }
    async getAudioTracks() {
      return [];
    }
    dispose() {
      checkpointIo.dispose();
    }
  },
  EncodedPacketSink: class {
    constructor(private readonly track: TestChunk) {}
    async *packets() {
      for (const packet of this.track.packets)
        yield { ...packet, clone: (patch: Partial<TestPacket>) => ({ ...packet, ...patch }) };
    }
  },
  Output: class {
    private track?: { packets: TestPacket[]; codec: string };
    constructor(private readonly args: { target: { buffer: ArrayBuffer | null } }) {}
    addVideoTrack(track: { packets: TestPacket[]; codec: string }) {
      this.track = track;
    }
    async start() {}
    async finalize() {
      const packetList = this.track!.packets;
      if (checkpointIo.invalidPacket) packetList[0]!.type = 'delta';
      this.args.target.buffer = new TextEncoder().encode(
        JSON.stringify({
          codec: this.track!.codec,
          width: 160,
          height: 90,
          packets: packetList,
          description: checkpointIo.description,
        })
      ).buffer;
    }
    async cancel() {
      await checkpointIo.cancel();
    }
  },
}));

function checkpointFixture(rangeCount = 2) {
  const identity = {
    projectId: 'p',
    storageKey: 'key',
    token: { databaseInstanceId: 'instance', jobId: 'job' },
  };
  const controller = new AbortController();
  const config = {
    identity,
    signal: controller.signal,
    container: 'webm' as const,
    width: 160,
    height: 90,
    frameCount: rangeCount * 2,
    settings: { codec: 'vp8' as const, fullCodecString: 'vp8', frameRate: 2, bitrate: 500000 },
  };
  const ranges: ReviewExportCheckpointRange[] = Array.from({ length: rangeCount }, (_, index) => ({
    index,
    startFrame: index * 2,
    frames: [0, 1].map((n) => ({ timestamp: index + n / 2, duration: 0.5 })),
  }));
  let persisted: VideoPreviewCacheRecord | null = null;
  checkpointIo.load.mockImplementation(async () => persisted);
  checkpointIo.commit.mockImplementation(async (_token, record: VideoPreviewCacheRecord) => {
    const segments = new Map(persisted?.segments.map((segment) => [segment.index, segment]) ?? []);
    for (const segment of record.segments) segments.set(segment.index, segment);
    persisted = { ...record, segments: [...segments.values()] };
  });
  checkpointIo.remove.mockImplementation(async () => {
    persisted = null;
    return true;
  });
  const add = vi.fn(async (_packet: TestPacket, _config?: unknown) => undefined);
  const render = vi.fn(
    async (
      range: ReviewExportCheckpointRange,
      output: { add(sample: VideoSample): Promise<void> }
    ) => {
      for (const frame of range.frames) {
        const sample = {
          ...frame,
          clone() {
            return {
              ...frame,
              setTimestamp(value: number) {
                this.timestamp = value;
              },
              setDuration(value: number) {
                this.duration = value;
              },
              close() {},
            };
          },
        } as unknown as VideoSample;
        await output.add(sample);
      }
      return range.frames.length;
    }
  );
  return {
    config,
    ranges,
    controller,
    add,
    render,
    get record() {
      return persisted;
    },
    setRecord(value: VideoPreviewCacheRecord | null) {
      persisted = value;
    },
    async open(overrides: Partial<typeof config> = {}) {
      const checkpoint = await openReviewExportCheckpoint({ ...config, ...overrides });
      if (!checkpoint) throw new Error('Checkpoint unavailable');
      return checkpoint;
    },
    write(
      checkpoint: NonNullable<Awaited<ReturnType<typeof openReviewExportCheckpoint>>>,
      index: number,
      allowCached: boolean,
      onReused = vi.fn(),
      beforePacket = vi.fn()
    ) {
      const range = ranges[index]!;
      return checkpoint.write({
        range,
        allowCached,
        onReused,
        beforePacket,
        render: (output) => render(range, output),
        source: { add } as unknown as EncodedVideoPacketSource,
      });
    },
  };
}

beforeEach(() => {
  for (const fn of [
    checkpointIo.load,
    checkpointIo.commit,
    checkpointIo.remove,
    checkpointIo.begin,
    checkpointIo.cancel,
    checkpointIo.dispose,
  ])
    fn.mockReset();
  checkpointIo.description = [1];
  checkpointIo.invalidPacket = false;
});

it('persists chunks before mux, then reuses the validated prefix after interruption', async () => {
  const f = checkpointFixture();
  const first = await f.open();
  expect(await first.retainedRanges(f.ranges)).toEqual(new Set());
  expect(await f.write(first, 0, false)).toBe(2);
  expect(checkpointIo.commit).toHaveBeenCalledOnce();
  expect(checkpointIo.commit.mock.invocationCallOrder[0]).toBeLessThan(
    f.add.mock.invocationCallOrder[0]!
  );
  f.render.mockClear();
  f.add.mockClear();
  const retry = await f.open();
  expect(await retry.retainedRanges(f.ranges)).toEqual(new Set([0]));
  const reused = vi.fn(),
    audio = vi.fn();
  await f.write(retry, 0, true, reused, audio);
  expect(f.render).not.toHaveBeenCalled();
  expect(reused).toHaveBeenCalledWith(1);
  expect(audio.mock.calls).toEqual([[0.5], [1]]);
  await f.write(retry, 1, false);
  expect(f.render).toHaveBeenCalledOnce();
  expect(f.add.mock.calls.map(([packet]) => (packet as TestPacket).timestamp)).toEqual([
    0, 0.5, 1, 1.5,
  ]);
});

it('does not reuse corrupt or mismatched retained bytes; incompatible new chunks fail over', async () => {
  const f = checkpointFixture();
  const first = await f.open();
  await f.write(first, 0, false);
  const accepted = f.record!;
  f.setRecord({ ...accepted, segments: [{ ...accepted.segments[0]!, fingerprint: 'bad' }] });
  const corrupt = await f.open();
  expect(await corrupt.retainedRanges(f.ranges)).toEqual(new Set());
  await f.write(corrupt, 0, false);
  expect(f.render).toHaveBeenCalledTimes(2);
  f.setRecord({ ...accepted, width: 200 });
  const wrong = await f.open();
  expect(await wrong.retainedRanges(f.ranges)).toEqual(new Set());
  expect(checkpointIo.remove).toHaveBeenCalled();
  checkpointIo.invalidPacket = true;
  await expect(f.write(wrong, 0, false)).rejects.toBeInstanceOf(ReviewExportCheckpointIncompatible);
});

it('does not stop muxing when advisory checkpoint storage refuses a commit', async () => {
  const f = checkpointFixture();
  checkpointIo.commit.mockRejectedValueOnce(new Error('quota'));
  const checkpoint = await f.open();
  await f.write(checkpoint, 0, false);
  await f.write(checkpoint, 1, false);
  expect(f.add).toHaveBeenCalledTimes(4);
  expect(checkpointIo.commit).toHaveBeenCalledOnce();
});

it('refuses to mix incompatible decoder configurations and removes the exact retained set', async () => {
  const f = checkpointFixture();
  const checkpoint = await f.open();
  await f.write(checkpoint, 0, false);
  checkpointIo.description = [2];
  await expect(f.write(checkpoint, 1, false)).rejects.toBeInstanceOf(
    ReviewExportCheckpointIncompatible
  );
  expect(f.add).toHaveBeenCalledTimes(2);
  expect(checkpointIo.remove).toHaveBeenCalledWith(
    f.config.identity.token,
    f.config.identity.storageKey
  );
});

it('does not open unbounded or unavailable cache jobs and preserves the direct route', async () => {
  const f = checkpointFixture();
  for (const patch of [
    { width: 4098 },
    { height: 4098 },
    { width: 161 },
    { height: 91 },
    { frameCount: 0 },
    { frameCount: 1.5 },
  ])
    await expect(openReviewExportCheckpoint({ ...f.config, ...patch })).resolves.toBeNull();
  checkpointIo.load.mockRejectedValueOnce(new Error('storage unavailable'));
  await expect(openReviewExportCheckpoint(f.config)).resolves.toBeNull();
  checkpointIo.begin
    .mockResolvedValueOnce(f.config.identity.token)
    .mockRejectedValueOnce(new Error('storage unavailable'));
  await expect(beginReviewExportCheckpoint()).resolves.toBe(f.config.identity.token);
  await expect(beginReviewExportCheckpoint()).resolves.toBeUndefined();
  const run = vi.fn(async () => 1);
  vi.stubGlobal('navigator', {});
  await expect(withReviewExportCheckpoint(f.config.identity, run)).resolves.toBe(1);
  vi.stubGlobal('navigator', {
    locks: {
      request: async () => {
        throw new Error('lock refused');
      },
    },
  });
  await expect(withReviewExportCheckpoint(f.config.identity, run)).resolves.toBe(1);
  expect(run.mock.calls).toEqual([[undefined], [undefined]]);
});

it('reuses valid independent chunks on both sides of a corrupt middle chunk', async () => {
  const f = checkpointFixture(3);
  const first = await f.open();
  for (let index = 0; index < 3; index++) await f.write(first, index, false);
  const record = f.record!;
  f.setRecord({
    ...record,
    segments: record.segments.map((segment) =>
      segment.index === 1 ? { ...segment, fingerprint: 'bad' } : segment
    ),
  });
  f.render.mockClear();
  const retry = await f.open();
  const retained = await retry.retainedRanges(f.ranges);
  expect(retained).toEqual(new Set([0, 2]));
  expect(reviewRetainedTimeRanges(f.ranges, retained)).toEqual([
    { start: 0, end: 1 },
    { start: 2, end: 3 },
  ]);
  for (let index = 0; index < 3; index++) await f.write(retry, index, retained.has(index));
  expect(f.render).toHaveBeenCalledExactlyOnceWith(f.ranges[1], expect.any(Object));
});

it('preserves a failed chunk cancellation and never starts a second writer', async () => {
  const f = checkpointFixture();
  const checkpoint = await f.open();
  f.render.mockResolvedValueOnce(0);
  checkpointIo.cancel.mockRejectedValueOnce(new Error('cancel refused'));
  const retry = vi.fn(async () => f.write(checkpoint, 0, false));
  await expect(
    withReviewCheckpointFallback(f.config.identity, f.config.signal, retry, vi.fn())
  ).rejects.toBeInstanceOf(AggregateError);
  expect(retry).toHaveBeenCalledOnce();
});
