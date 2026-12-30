import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { probeReviewAv1 } from './av1-probe';

const io = vi.hoisted(() => ({
  add: vi.fn(),
  config: vi.fn(),
  cancel: vi.fn(),
  finalize: vi.fn(),
  dispose: vi.fn(),
  close: vi.fn(),
  sample: vi.fn(),
  decoded: vi.fn(),
  canDecode: vi.fn(),
  wrongSize: false,
}));
vi.mock('mediabunny', () => ({
  WEBM: {},
  WebMOutputFormat: class {},
  BufferTarget: class {},
  BlobSource: class {},
  Output: class {
    state = 'pending';
    target = { buffer: new ArrayBuffer(17) };
    addVideoTrack() {}
    async start() {
      this.state = 'started';
    }
    async finalize() {
      await io.finalize();
      this.state = 'finalized';
    }
    async cancel() {
      io.cancel();
      this.state = 'canceled';
    }
  },
  Quality: class {
    constructor(readonly options: unknown) {}
  },
  VideoSample: class {
    close = io.sample;
  },
  VideoSampleSource: class {
    constructor(settings: { onEncoderConfig: (config: VideoEncoderConfig) => void }) {
      const config = { codec: 'av01.0.00M.08', width: 160, height: 90 };
      settings.onEncoderConfig(config);
      io.config(settings, config);
    }
    add = io.add;
  },
  Input: class {
    dispose = io.dispose;
    async getPrimaryVideoTrack() {
      return { codec: 'av1', canDecode: io.canDecode };
    }
  },
  VideoSampleSink: class {
    async *samples() {
      yield { displayWidth: 160, displayHeight: 90, timestamp: 0, close: io.decoded };
      yield {
        displayWidth: io.wrongSize ? 158 : 160,
        displayHeight: 90,
        timestamp: 0.033,
        close: io.decoded,
      };
    }
  },
}));

const profile = {
  width: 160,
  height: 90,
  codec: 'av01.0.00M.08',
  quality: 'HIGH' as const,
  fps: 30,
  bitrate: 1_200_000,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal(
    'VideoFrame',
    class {
      close = io.close;
    }
  );
  vi.stubGlobal('VideoDecoder', class {});
  io.wrongSize = false;
  io.canDecode.mockResolvedValue(true);
});
afterEach(() => vi.unstubAllGlobals());

it('shares a pending check and verifies real factory settings and both decoded clocks', async () => {
  const ready = Promise.withResolvers<void>();
  io.finalize.mockReturnValueOnce(ready.promise);
  const a = probeReviewAv1(profile);
  const b = probeReviewAv1({ ...profile });
  expect(a).toBe(b);
  ready.resolve();
  await expect(a).resolves.toBe(true);
  await expect(probeReviewAv1(profile)).resolves.toBe(true);
  expect(io.config).toHaveBeenCalledWith(
    expect.objectContaining({
      codec: 'av1',
      fullCodecString: profile.codec,
      hardwareAcceleration: 'no-preference',
      keyFrameInterval: 2,
      contentHint: 'text',
      quality: expect.objectContaining({ options: { quantizer: 32, bitrate: profile.bitrate } }),
    }),
    expect.objectContaining({ framerate: 30 })
  );
  expect(io.finalize).toHaveBeenCalledOnce();
  expect(io.add).toHaveBeenCalledTimes(2);
  expect(io.sample).toHaveBeenCalledTimes(2);
  expect(io.close).toHaveBeenCalledTimes(2);
  expect(io.decoded).toHaveBeenCalledTimes(2);
  expect(io.dispose).toHaveBeenCalledOnce();
  await expect(probeReviewAv1({ ...profile, quality: 'MEDIUM' })).resolves.toBe(true);
  expect(io.finalize).toHaveBeenCalledTimes(2);
});

it('does not memoize a submission, finalization, decode or layout refusal', async () => {
  const request = { ...profile, quality: 'LOW' as const };
  io.add.mockRejectedValueOnce(Error('busy'));
  await expect(probeReviewAv1(request)).resolves.toBe(false);
  expect(io.cancel).toHaveBeenCalledOnce();
  expect(io.close).toHaveBeenCalledOnce();
  io.finalize.mockRejectedValueOnce(Error('unsupported'));
  await expect(probeReviewAv1(request)).resolves.toBe(false);
  expect(io.cancel).toHaveBeenCalledTimes(2);
  io.canDecode.mockResolvedValueOnce(false);
  await expect(probeReviewAv1(request)).resolves.toBe(false);
  io.wrongSize = true;
  await expect(probeReviewAv1(request)).resolves.toBe(false);
  expect(io.decoded).toHaveBeenCalledTimes(2);
  io.wrongSize = false;
  await expect(probeReviewAv1(request)).resolves.toBe(true);
  expect(io.dispose).toHaveBeenCalledTimes(3);
});

it('rejects invalid geometry and bounds a stuck probe without blocking a later request', async () => {
  for (const patch of [{ width: 159 }, { height: 0 }, { width: 10000 }, { fps: 0 }, { fps: NaN }]) {
    await expect(probeReviewAv1({ ...profile, ...patch })).resolves.toBe(false);
  }
  expect(io.config).not.toHaveBeenCalled();
  const controller = new AbortController();
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(controller.signal);
  const submitted = Promise.withResolvers<void>();
  const pending = Promise.withResolvers<void>();
  try {
    io.add.mockImplementationOnce(() => {
      submitted.resolve();
      return pending.promise;
    });
    const request = { ...profile, quality: 'ULTRA' as const };
    const job = probeReviewAv1(request);
    await submitted.promise;
    controller.abort();
    await expect(job).resolves.toBe(false);
    expect(io.cancel).toHaveBeenCalledOnce();
    pending.resolve();
    await expect(probeReviewAv1(request)).resolves.toBe(true);
  } finally {
    pending.resolve();
    timeout.mockRestore();
  }
});

it('does not reuse a constant quality trial for an explicit VBR budget', async () => {
  const options = { ...profile, bitrate: 307000 };
  await expect(probeReviewAv1(options)).resolves.toBe(true);
  await expect(probeReviewAv1({ ...options, variableOnly: true })).resolves.toBe(true);
  expect(io.config).toHaveBeenCalledTimes(2);
  expect(io.config.mock.calls[1]![0].quality.options).toEqual({ bitrate: 307000 });
});

it('evicts the oldest successful AV1 probe after eight distinct profiles', async () => {
  const requests = Array.from({ length: 9 }, (_, i) => ({ ...profile, bitrate: 2_000_000 + i }));
  for (const request of requests) await expect(probeReviewAv1(request)).resolves.toBe(true);
  await expect(probeReviewAv1(requests[1]!)).resolves.toBe(true);
  expect(io.finalize).toHaveBeenCalledTimes(9);
  await expect(probeReviewAv1(requests[0]!)).resolves.toBe(true);
  expect(io.finalize).toHaveBeenCalledTimes(10);
});
