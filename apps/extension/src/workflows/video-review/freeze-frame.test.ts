import { afterEach, expect, it, vi } from 'vitest';
import { probeReviewVideo, readReviewFreezeFrame } from './freeze-frame';
import type { ConnectedOriginal } from './original-source';
const io = vi.hoisted(() => ({
  created: vi.fn(),
  dispose: vi.fn(),
  close: vi.fn(),
  sample: vi.fn(),
  canDecode: vi.fn(),
  videoTrack: vi.fn(),
  audioTrack: vi.fn(),
  duration: vi.fn(),
  trackDuration: vi.fn(),
  first: 0,
}));
vi.mock('mediabunny', () => ({
  ALL_FORMATS: [],
  BlobSource: class {
    constructor(public readonly blob: Blob) {}
  },
  UrlSource: class {
    constructor(public readonly url: string) {}
  },
  Input: class {
    dispose = io.dispose;
    constructor(options: { source: unknown; formats: unknown }) {
      io.created(options);
    }
    getPrimaryVideoTrack = io.videoTrack;
    getPrimaryAudioTrack = io.audioTrack;
    computeDuration = io.duration;
  },
  VideoSampleSink: class {
    getSample = io.sample;
  },
}));
const connectedOriginal: ConnectedOriginal = {
  name: 'movie.webm',
  type: 'video/webm',
  size: 1024,
  url: 'http://127.0.0.1/original/freeze',
  index: {
    duration: 12,
    boundaries: [0, 6],
    videoCodec: 'vp9',
    audioCodec: 'opus',
    container: 'webm',
    rotation: 0,
  },
};
const resetMocks = () => {
  vi.clearAllMocks();
  io.first = 0;
  io.canDecode.mockResolvedValue(true);
  io.videoTrack.mockImplementation(async () => ({
    canDecode: io.canDecode,
    getFirstTimestamp: async () => io.first,
    computeDuration: io.trackDuration,
  }));
  io.audioTrack.mockResolvedValue({});
  io.duration.mockResolvedValue(12);
  io.trackDuration.mockResolvedValue(12);
};
resetMocks();
afterEach(resetMocks);
it('retains original decoded VFR timing and closes the frame without reading pixels', async () => {
  io.sample.mockResolvedValue({ timestamp: 3.98, duration: 0.04, close: io.close });
  const controller = new AbortController();
  expect(await readReviewFreezeFrame(new Blob(), 4, 12, controller.signal)).toEqual({
    frameTime: 3.98,
    frameDuration: 0.04,
  });
  expect(io.close).toHaveBeenCalledOnce();
  expect(io.dispose).toHaveBeenCalledOnce();
  controller.abort(new Error('late'));
  expect(io.dispose).toHaveBeenCalledOnce();
});
it('uses the first real PTS and the last original frame at EOF', async () => {
  io.first = 0.033;
  io.sample.mockResolvedValueOnce({ timestamp: 0.033, duration: 0.04, close: io.close });
  await readReviewFreezeFrame(new Blob(), 0, 12, new AbortController().signal);
  expect(io.sample).toHaveBeenLastCalledWith(0.033);
  io.sample.mockResolvedValueOnce({ timestamp: 11.98, duration: 0.02, close: io.close });
  expect(
    await readReviewFreezeFrame(new Blob(), 12, 12, new AbortController().signal)
  ).toMatchObject({ frameTime: 11.98 });
  expect(io.close).toHaveBeenCalledTimes(2);
});
it('preserves initial validation order before opening Input for freeze frames', async () => {
  const aborted = new AbortController();
  aborted.abort(new Error('already-aborted'));
  await expect(readReviewFreezeFrame(new Blob(), -1, 12, aborted.signal)).rejects.toThrow(
    'already-aborted'
  );
  await expect(
    readReviewFreezeFrame(new Blob(), -1, 12, new AbortController().signal)
  ).rejects.toThrow('Invalid freeze position.');
  await expect(
    readReviewFreezeFrame(new Blob(), Number.NaN, 12, new AbortController().signal)
  ).rejects.toThrow('Invalid freeze position.');
  expect(io.created).not.toHaveBeenCalled();
  expect(io.dispose).not.toHaveBeenCalled();
});
it('opens connected URLs through UrlSource and closes samples on freeze-frame failure', async () => {
  io.sample.mockResolvedValueOnce({ timestamp: 3.98, duration: 0.04, close: io.close });
  const controller = new AbortController();
  const drawError = new Error('draw-failed');
  await expect(
    readReviewFreezeFrame(connectedOriginal, 4, 12, controller.signal, () => {
      throw drawError;
    })
  ).rejects.toBe(drawError);
  expect(io.created.mock.calls[0]?.[0].source).toMatchObject({ url: connectedOriginal.url });
  expect(io.close).toHaveBeenCalledOnce();
  expect(io.dispose).toHaveBeenCalledOnce();
  controller.abort(new Error('late'));
  expect(io.dispose).toHaveBeenCalledOnce();

  vi.clearAllMocks();
  io.canDecode.mockResolvedValueOnce(false);
  await expect(
    readReviewFreezeFrame(new Blob(), 4, 12, new AbortController().signal)
  ).rejects.toThrow('Freeze source cannot be decoded.');
  expect(io.dispose).toHaveBeenCalledOnce();
});
it('releases a decoded frame that arrives after cancellation and admits no result', async () => {
  const sample = Promise.withResolvers<{ timestamp: number; duration: number; close(): void }>();
  const entered = Promise.withResolvers<void>();
  io.sample.mockImplementation(() => {
    entered.resolve();
    return sample.promise;
  });
  const controller = new AbortController();
  const pending = readReviewFreezeFrame(new Blob(), 4, 12, controller.signal);
  await entered.promise;
  controller.abort(new Error('obsolete'));
  expect(io.dispose).toHaveBeenCalledOnce();
  sample.resolve({ timestamp: 3.98, duration: 0.04, close: io.close });
  await expect(pending).rejects.toThrow('obsolete');
  expect(io.close).toHaveBeenCalledOnce();
});
it('probes local and connected videos, closing all samples and removing the abort listener', async () => {
  io.sample
    .mockResolvedValueOnce({ timestamp: 0, close: io.close })
    .mockResolvedValueOnce({ timestamp: 6, close: io.close })
    .mockResolvedValueOnce({ timestamp: 11.88, close: io.close });
  const controller = new AbortController();
  expect(await probeReviewVideo(connectedOriginal, controller.signal)).toEqual({
    duration: 12,
    audio: true,
    samples: [0, 6, 11.88],
  });
  expect(io.created.mock.calls[0]?.[0].source).toMatchObject({ url: connectedOriginal.url });
  expect(io.close).toHaveBeenCalledTimes(3);
  expect(io.dispose).toHaveBeenCalledOnce();
  controller.abort(new Error('late'));
  expect(io.dispose).toHaveBeenCalledOnce();
});
it('aborts probeReviewVideo before the next sample and preserves original final-sample semantics', async () => {
  const preAborted = new AbortController();
  preAborted.abort(new Error('probe-pre-aborted'));
  await expect(probeReviewVideo(new Blob(), preAborted.signal)).rejects.toThrow(
    'probe-pre-aborted'
  );
  expect(io.created).not.toHaveBeenCalled();

  const sample = Promise.withResolvers<{ timestamp: number; close(): void }>();
  const entered = Promise.withResolvers<void>();
  io.sample.mockImplementationOnce(() => {
    entered.resolve();
    return sample.promise;
  });
  const controller = new AbortController();
  const pending = probeReviewVideo(new Blob(), controller.signal);
  await entered.promise;
  controller.abort(new Error('probe-aborted'));
  expect(io.dispose).toHaveBeenCalledOnce();
  sample.resolve({ timestamp: 0, close: io.close });
  await expect(pending).rejects.toThrow('probe-aborted');
  expect(io.sample).toHaveBeenCalledOnce();
  expect(io.close).toHaveBeenCalledOnce();

  vi.clearAllMocks();
  const finalSample = Promise.withResolvers<{ timestamp: number; close(): void }>();
  const finalEntered = Promise.withResolvers<void>();
  io.sample
    .mockResolvedValueOnce({ timestamp: 0, close: io.close })
    .mockResolvedValueOnce({ timestamp: 6, close: io.close })
    .mockImplementationOnce(() => {
      finalEntered.resolve();
      return finalSample.promise;
    });
  const finalController = new AbortController();
  const finalPending = probeReviewVideo(new Blob(), finalController.signal);
  await finalEntered.promise;
  finalController.abort(new Error('late-final-abort'));
  expect(io.dispose).toHaveBeenCalledOnce();
  finalSample.resolve({ timestamp: 11.88, close: io.close });
  await expect(finalPending).resolves.toEqual({
    duration: 12,
    audio: true,
    samples: [0, 6, 11.88],
  });
  expect(io.close).toHaveBeenCalledTimes(3);
});
it('preserves primary probe errors, closes earlier samples, and disposes Input on failure', async () => {
  io.videoTrack.mockResolvedValueOnce(null);
  await expect(probeReviewVideo(new Blob(), new AbortController().signal)).rejects.toThrow(
    'missing-video'
  );
  expect(io.dispose).toHaveBeenCalledOnce();

  vi.clearAllMocks();
  io.sample.mockResolvedValueOnce({ timestamp: 0, close: io.close }).mockResolvedValueOnce(null);
  const controller = new AbortController();
  await expect(probeReviewVideo(new Blob(), controller.signal)).rejects.toThrow('missing-frame');
  expect(io.close).toHaveBeenCalledOnce();
  expect(io.dispose).toHaveBeenCalledOnce();
  controller.abort(new Error('late'));
  expect(io.dispose).toHaveBeenCalledOnce();

  vi.clearAllMocks();
  const missingSample = Promise.withResolvers<null>();
  const missingEntered = Promise.withResolvers<void>();
  io.sample.mockResolvedValueOnce({ timestamp: 0, close: io.close }).mockImplementationOnce(() => {
    missingEntered.resolve();
    return missingSample.promise;
  });
  const abortedController = new AbortController();
  const pending = probeReviewVideo(new Blob(), abortedController.signal);
  await missingEntered.promise;
  abortedController.abort(new Error('abort-after-missing-start'));
  missingSample.resolve(null);
  await expect(pending).rejects.toThrow('missing-frame');
  expect(io.close).toHaveBeenCalledOnce();
  expect(io.dispose).toHaveBeenCalledTimes(2);
});
