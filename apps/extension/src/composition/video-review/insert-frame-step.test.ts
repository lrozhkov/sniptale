import { expect, it, vi } from 'vitest';
import { adjacentFrame, openInsertFrames } from './insert-frame-step';

it('steps through adjacent presentation times even when packet durations overlap', async () => {
  const starts = [0, 0.011, 0.022, 0.051, 0.068];
  const read = async (time: number) => {
    const timestamp = starts.findLast((at) => at <= time);
    return timestamp === undefined ? null : { timestamp, duration: 0.04 };
  };
  expect(await adjacentFrame(read, 0, 1, 0.08, 0.001)).toBe(0.011);
  expect(await adjacentFrame(read, 0.022, 1, 0.08, 0.001)).toBe(0.051);
  expect(await adjacentFrame(read, 0.051, -1, 0.08, 0.001)).toBe(0.022);
  expect(await adjacentFrame(read, 0.08, -1, 0.08, 0.001)).toBe(0.068);
  expect(await adjacentFrame(read, 0, -1, 0.08, 0.001)).toBe(0);
});

const decoder = vi.hoisted(() => ({ dispose: vi.fn(), track: vi.fn(), read: vi.fn() }));
vi.mock('mediabunny', () => ({
  ALL_FORMATS: [],
  BlobSource: class {},
  Input: class {
    dispose = decoder.dispose;
    getPrimaryVideoTrack = decoder.track;
  },
  EncodedPacketSink: class {
    getPacket = decoder.read;
  },
}));

it('reads adjacent packet metadata and releases the input on cancel', async () => {
  const controller = new AbortController();
  decoder.track.mockResolvedValue({ getTimeResolution: async () => 1000 });
  decoder.read.mockImplementation((t: number) => ({
    timestamp: Math.floor(t * 25) / 25,
    duration: 0.04,
  }));
  const step = await openInsertFrames(new Blob(), controller.signal);
  expect(await step(0, 1, 1)).toBe(0.04);
  expect(decoder.read).toHaveBeenCalledWith(0.04, { metadataOnly: true });
  controller.abort();
  expect(decoder.dispose).toHaveBeenCalledOnce();
  await expect(step(0, 1, 1)).rejects.toMatchObject({ name: 'AbortError' });
});

it('refuses missing tracks and clamps missing packet steps to the ends', async () => {
  decoder.track.mockResolvedValue(null);
  const controller = new AbortController();
  await expect(openInsertFrames(new Blob(), controller.signal)).rejects.toThrow('missing-video');
  controller.abort();
  expect(await adjacentFrame(async () => null, 0, -1, 1, 0.01)).toBe(0);
  expect(await adjacentFrame(async () => null, 0, 1, 1, 0.01)).toBe(1);
});

it('steps back from an exclusive clip end without borrowing the incoming packet', async () => {
  decoder.track.mockResolvedValue({ getTimeResolution: async () => 1000 });
  decoder.read.mockImplementation((t: number) => ({
    timestamp: Math.floor(t * 10) / 10,
    duration: 0.1,
  }));
  const controller = new AbortController();
  const step = await openInsertFrames(new Blob(), controller.signal);
  expect(await step(1, -1, 1, 0)).toBe(0.9);
  expect(await step(0.95, -1, 0.95, 0.4)).toBe(0.9);
  controller.abort();
});
