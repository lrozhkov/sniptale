import { argsFixture, state } from './render-export.test-support';
import { afterEach, expect, it, vi } from 'vitest';
import { writeReviewFrames } from './render-export';
import type { WatermarkAssets } from '../../features/video/composition/canvas/watermark';
import { createQuickEditWatermark } from '../../features/video/project/scene/watermark';
const painting = vi.hoisted(() => ({
  order: [] as string[],
  load: vi.fn(),
  draw: vi.fn(),
  dispose: vi.fn(),
  prepare: vi.fn(),
}));
vi.mock('../fonts/prepare', () => ({
  prepareLibraryFonts: painting.load,
  LibraryFontUnavailable: class extends Error {},
}));
vi.mock('../../features/video/composition/canvas/watermark', () => ({
  createWatermarkRenderer: painting.prepare,
  measureWatermark: async (settings: unknown, output: unknown, signal: AbortSignal) => ({
    cache: null,
    source: null,
    paint: (assets: unknown) => painting.prepare(settings, output, assets, signal),
  }),
}));
vi.mock('./render-key-animation', () => ({ drawReviewKeys: () => painting.order.push('keys') }));
vi.mock('./cut-transition-frames', async (original) => ({
  ...(await original<typeof import('./cut-transition-frames')>()),
  paintReviewCutBlackout: () => painting.order.push('blackout'),
}));
afterEach(() => {
  vi.clearAllMocks();
  painting.order = [];
});
it('prepares once and paints after keys before whole-frame blackout for every exported frame', async () => {
  const args = argsFixture();
  args.advanced.watermark = { ...createQuickEditWatermark('Saved'), mode: 'text' };
  args.edits = [
    {
      id: 'blackout',
      kind: 'cut',
      start: 0.5,
      end: 1,
      requestedStart: 0.5,
      requestedEnd: 1,
      transition: { type: 'fade-black', before: 0.5, after: 1, color: '#000000' },
    },
  ];
  painting.prepare.mockImplementation(async (_settings, _output, assets: WatermarkAssets) => {
    await assets.read('project-asset:watermark');
    return { draw: () => painting.order.push('watermark'), dispose: painting.dispose };
  });
  await writeReviewFrames(args);
  expect(painting.prepare).toHaveBeenCalledOnce();
  expect(painting.prepare).toHaveBeenCalledWith(
    args.advanced.watermark,
    { width: 320, height: 180 },
    expect.objectContaining({ read: expect.any(Function), unavailable: expect.any(Function) }),
    expect.any(AbortSignal)
  );
  const preparedSignal: unknown = painting.prepare.mock.calls[0]![3];
  expect(preparedSignal).toBeInstanceOf(AbortSignal);
  if (!(preparedSignal instanceof AbortSignal)) throw new Error('Missing composition signal');
  expect(args.readProjectAsset).toHaveBeenCalledOnce();
  expect(args.readProjectAsset).toHaveBeenCalledWith('project-asset:watermark', preparedSignal);
  expect(preparedSignal.aborted).toBe(true);
  expect(args.signal.aborted).toBe(false);
  expect(painting.order).toEqual(
    Array.from({ length: state.encoded.length }, () => ['keys', 'watermark', 'blackout']).flat()
  );
  expect(painting.dispose).toHaveBeenCalledOnce();
});
it('admits a library watermark before any cache paint or encoded frame', async () => {
  const args = argsFixture();
  args.advanced.watermark = { ...createQuickEditWatermark('Знак'), mode: 'text' };
  args.advanced.watermark.text.font = 'face-marck';
  painting.prepare.mockResolvedValue({ draw: painting.draw, dispose: painting.dispose });
  await writeReviewFrames(args);
  expect(painting.load).toHaveBeenNthCalledWith(1, ['face-marck'], {
    strict: true,
    signal: expect.any(AbortSignal),
  });
  expect(painting.load.mock.invocationCallOrder[0]).toBeLessThan(
    painting.prepare.mock.invocationCallOrder[0]!
  );
  expect(painting.draw).toHaveBeenCalledTimes(state.encoded.length);
  expect(painting.load.mock.calls.length).toBeLessThan(state.encoded.length);
});
it('does not encode any frame when watermark resource preparation fails', async () => {
  const args = argsFixture();
  args.advanced.watermark = { ...createQuickEditWatermark('Saved'), mode: 'text' };
  painting.prepare.mockRejectedValueOnce(new Error('font unavailable'));
  await expect(writeReviewFrames(args)).rejects.toThrow('font unavailable');
  expect(state.encoded).toHaveLength(0);
});
it.each([
  { fps: 30, offset: 0 },
  { fps: 30, offset: 4 },
  { fps: 60, offset: 0 },
  { fps: 60, offset: 4 },
] as const)(
  'keeps a static watermark on every frame at $fps fps with fragment offset $offset',
  async ({ fps, offset }) => {
    painting.prepare.mockResolvedValue({ draw: painting.draw, dispose: painting.dispose });
    const args = argsFixture();
    args.advanced.watermark = { ...createQuickEditWatermark('Saved'), mode: 'text' };
    args.index.duration = 0.2;
    await writeReviewFrames({
      ...args,
      fragmentOffset: offset,
      renderSettings: { quality: 'HIGH', frameRate: fps },
    });
    expect(painting.draw).toHaveBeenCalledTimes(state.encoded.length);
    expect(state.encoded.length).toBe(fps / 5);
    expect(state.encoded[0]!.timestamp).toBe(0);
    expect(painting.prepare).toHaveBeenCalledOnce();
  }
);
it('disposes cached watermark resources after an encoder failure', async () => {
  painting.prepare.mockResolvedValue({ draw: painting.draw, dispose: painting.dispose });
  const args = argsFixture();
  args.advanced.watermark = { ...createQuickEditWatermark('Saved'), mode: 'text' };
  await expect(
    writeReviewFrames({
      ...args,
      frameProbe: {
        add: async () => {
          throw new Error('encoder failed');
        },
      },
    })
  ).rejects.toThrow('encoder failed');
  expect(painting.dispose).toHaveBeenCalledOnce();
});

it.each([false, true])(
  'keeps all 60 fps frames with static watermark enabled=%s',
  async (active) => {
    const args = argsFixture();
    args.index.duration = 0.6;
    if (active) args.advanced.watermark = { ...createQuickEditWatermark('Static'), mode: 'text' };
    painting.prepare.mockImplementation(async () => ({
      draw: painting.draw,
      dispose: painting.dispose,
    }));
    await writeReviewFrames({
      ...args,
      renderSettings: { quality: 'HIGH', frameRate: 60 },
    });
    expect(painting.draw).toHaveBeenCalledTimes(36);
    expect(state.encoded).toHaveLength(36);
    for (const [i, frame] of state.encoded.entries()) {
      expect(frame.timestamp).toBeCloseTo(i / 60, 12);
      expect(frame.duration).toBeCloseTo(1 / 60, 12);
    }
  }
);
