import { expect, it, vi, beforeEach } from 'vitest';
import { measureReviewExportSize } from './measure-export-size';
const io = vi.hoisted(() => ({
  settings: vi.fn(),
  start: vi.fn(),
  finalize: vi.fn(),
  cancel: vi.fn(),
  add: vi.fn(),
}));
vi.mock('./media-output', () => ({
  createReviewVideoSampleSource(
    settings: unknown,
    packet: (value: { byteLength: number; type: string }) => void
  ) {
    io.settings(settings);
    return {
      async add(sample: { timestamp: number }, options?: { keyFrame: boolean }) {
        io.add(sample.timestamp, !!options?.keyFrame);
        packet({
          byteLength: options?.keyFrame ? 1000 : 100,
          type: options?.keyFrame ? 'key' : 'delta',
        });
      },
      close() {},
    };
  },
}));
vi.mock('mediabunny', async (load) => ({
  ...(await load<typeof import('mediabunny')>()),
  Output: class {
    addVideoTrack() {}
    start() {
      return io.start();
    }
    finalize() {
      return io.finalize();
    }
    cancel() {
      return io.cancel();
    }
  },
  VideoSample: class {
    timestamp: number;
    duration = 0.5;
    constructor(frame: VideoFrame) {
      this.timestamp = frame.timestamp / 1e6;
    }
    setTimestamp(value: number) {
      this.timestamp = value;
    }
    close() {}
  },
}));
beforeEach(() => {
  vi.clearAllMocks();
  io.start.mockResolvedValue(undefined);
  io.finalize.mockResolvedValue(undefined);
  io.cancel.mockResolvedValue(undefined);
});
function fixture() {
  const controller = new AbortController();
  const frame = (timestamp: number, displayWidth = 160) =>
    ({ timestamp: timestamp * 1e6, displayWidth, displayHeight: 90 }) as VideoFrame;
  return {
    controller,
    frame,
    profile: {
      codec: 'vp8' as const,
      format: 'webm' as const,
      width: 160,
      height: 90,
      fps: 2,
      bitrate: 200000,
      quality: 'HIGH' as const,
    },
    windows: [
      { start: 1, end: 2 },
      { start: 3, end: 4 },
    ],
    duration: 10,
    audioBitrate: 128000,
    keyframeRate: 0.6,
    signal: controller.signal,
    async render(encode: (frame: VideoFrame) => Promise<void>) {
      for (const timestamp of [1, 1.5, 3, 3.5]) await encode(frame(timestamp));
    },
  };
}
it('uses the actual Gallery encoder with isolated, locally timed GOP samples', async () => {
  const result = await measureReviewExportSize(fixture());
  expect(io.settings).toHaveBeenCalledTimes(2);
  expect(io.settings).toHaveBeenCalledWith({
    codec: 'vp8',
    fullCodecString: 'vp8',
    frameRate: 2,
    bitrate: 200000,
    quality: 'HIGH',
  });
  expect(io.add.mock.calls).toEqual([
    [0, true],
    [0.5, false],
    [0, true],
    [0.5, false],
  ]);
  expect(io.finalize).toHaveBeenCalledTimes(2);
  expect(result.sampledSeconds).toBe(2);
  expect(result.bytes).toBe(Math.ceil(((1000 * 0.6 + 100 * 1.4) * 10 + 160000) * 1.02 + 4096));
});
it('cancels the isolated encoder on sparse-render failure and refuses mismatched frames', async () => {
  const f = fixture();
  await expect(
    measureReviewExportSize({
      ...f,
      async render(encode) {
        await encode(f.frame(1));
        await encode(f.frame(1.5, 162));
      },
    })
  ).rejects.toThrow('dimensions');
  expect(io.cancel).toHaveBeenCalledOnce();
  await expect(
    measureReviewExportSize({
      ...f,
      async render(encode) {
        await encode(f.frame(2.5));
      },
    })
  ).rejects.toThrow('outside');
});
it('cancels promptly on abort without producing a projected size', async () => {
  const f = fixture();
  await expect(
    measureReviewExportSize({
      ...f,
      async render(encode) {
        await encode(f.frame(1));
        f.controller.abort();
        await encode(f.frame(1.5));
      },
    })
  ).rejects.toThrow();
  expect(io.cancel).toHaveBeenCalled();
});
