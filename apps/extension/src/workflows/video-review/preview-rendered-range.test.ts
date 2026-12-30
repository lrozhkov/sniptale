// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resolveQuickEditEffectiveState } from '../../features/video/review/advanced/effective';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { prepareReviewRenderedRange } from './preview-rendered-range';

const io = vi.hoisted(() => ({
  main: vi.fn(),
  quality: vi.fn(),
  video: vi.fn(),
  add: vi.fn(),
  close: vi.fn(),
  closeSample: vi.fn(),
  cancel: vi.fn(),
  finalize: vi.fn(),
  provider: vi.fn(),
}));

vi.mock('./presentation-main', () => ({ createReviewPresentationMain: io.main }));
vi.mock('../video/preview-source', () => ({ createPreviewSourceProvider: io.provider }));
vi.mock('mediabunny', () => ({
  BufferTarget: class {
    buffer = new ArrayBuffer(16);
  },
  Output: class {
    addVideoTrack() {}
    start = vi.fn();
    finalize = io.finalize;
    cancel = io.cancel;
  },
  Quality: class {
    constructor(config: unknown) {
      io.quality(config);
    }
  },
  VideoSample: class {
    constructor(
      readonly canvas: HTMLCanvasElement,
      readonly timing: { timestamp: number; duration: number }
    ) {}
    close = io.closeSample;
  },
  VideoSampleSource: class {
    constructor(config: unknown) {
      io.video(config);
    }
    add = io.add;
    close = io.close;
  },
  WebMOutputFormat: class {},
}));

function fixture() {
  const controller = new AbortController();
  const request = {
    start: 1.4,
    frames: 3,
    fps: 30,
    dimensions: { canonical: { width: 32, height: 24 }, backing: { width: 32, height: 24 } },
  };
  const source = {
    file: new Blob(['source']),
    edits: [],
    effective: resolveQuickEditEffectiveState(createQuickEditAdvancedState()),
    fragmentOffset: 0,
    index: {
      duration: 7,
      boundaries: [0, 7],
      videoCodec: 'vp8' as const,
      audioCodec: null,
      container: 'webm' as const,
      rotation: 0 as const,
    },
    readAsset: vi.fn(async () => null),
    signal: controller.signal,
  };
  const releaseComposition = vi.fn();
  const renderAtTime = vi.fn(async (_time: number) => ({
    canvas: document.createElement('canvas'),
    release: releaseComposition,
  }));
  const dispose = vi.fn();
  io.main.mockResolvedValue({ renderAtTime, dispose });
  io.cancel.mockResolvedValue(undefined);
  const releaseSample = vi.fn();
  const decoded = { close: vi.fn() };
  const acquire = vi.fn(async (demands: { time: number }[]) => {
    const time = demands[0]!.time - 0.00051;
    return {
      bindings: new Map([
        [
          'preview-range',
          {
            timestamp: Math.round(time * 1000) / 1000,
            source: { toVideoFrame: () => decoded },
          },
        ],
      ]),
      release: releaseSample,
    };
  });
  const disposeDecoder = vi.fn();
  io.provider.mockReturnValue({ acquire, dispose: disposeDecoder });
  const revoke = vi.fn();
  vi.stubGlobal(
    'URL',
    Object.assign(class extends URL {}, {
      createObjectURL: vi.fn(() => 'blob:ready-range'),
      revokeObjectURL: revoke,
    })
  );
  const image = { close: vi.fn() };
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => image)
  );
  return {
    request,
    source,
    controller,
    renderAtTime,
    releaseComposition,
    dispose,
    acquire,
    releaseSample,
    decoded,
    disposeDecoder,
    revoke,
    image,
  };
}

beforeEach(() => vi.resetAllMocks());
afterEach(() => vi.unstubAllGlobals());

it('composes absolute times and decodes the same frames on a range-local timeline', async () => {
  const f = fixture();
  const range = await prepareReviewRenderedRange(f.request, { ...f.source, preparedScene: true });
  try {
    expect(io.main).toHaveBeenCalledWith(
      expect.objectContaining({ prepareTransitions: true, preparedScene: true })
    );
    expect(io.provider).toHaveBeenCalledWith({ preparedPlayback: true });
    expect(io.quality).toHaveBeenCalledWith(expect.objectContaining({ quantizer: 24 }));
    expect(io.video).toHaveBeenCalledWith(
      expect.objectContaining({
        codec: 'vp9',
        keyFrameInterval: 1,
        fullCodecString: expect.stringMatching(/^vp09\.00\.\d{2}\.08$/),
      })
    );
    expect(f.renderAtTime.mock.calls.map(([time]) => time)).toEqual([
      1.4,
      1.4 + 1 / 30,
      1.4 + 2 / 30,
    ]);
    expect(io.add.mock.calls.map(([sample]) => sample.timing.timestamp)).toEqual([
      0,
      1 / 30,
      2 / 30,
    ]);
    expect(f.releaseComposition).toHaveBeenCalledTimes(3);
    expect(io.closeSample).toHaveBeenCalledTimes(3);
    expect(f.dispose).toHaveBeenCalledOnce();
    expect(f.acquire).toHaveBeenCalledOnce();
    expect(range.hasFrame(1.4)).toBe(true);
    expect(range.hasFrame(1.4 + 1 / 30)).toBe(true);
    expect(range.hasFrame(1.4 + 3 / 30)).toBe(false);
    expect(range.hasFrame(1.45)).toBe(false);
    expect(range.hasFrame(Number.NaN)).toBe(false);
    expect(await range.read(1.45, f.source.signal)).toBeUndefined();
    expect(f.acquire).toHaveBeenCalledOnce();
    expect(await range.read(1.4 + 1 / 30, f.source.signal)).toBe(f.image);
    expect(f.acquire.mock.lastCall?.[0][0]?.time).toBeCloseTo(1 / 30 + 0.00051, 8);
    expect(f.releaseSample).toHaveBeenCalledTimes(2);
    expect(f.decoded.close).toHaveBeenCalledOnce();
    expect(f.image.close).not.toHaveBeenCalled();
  } finally {
    range.dispose();
  }
  expect(f.disposeDecoder).toHaveBeenCalledOnce();
  expect(f.revoke).toHaveBeenCalledExactlyOnceWith('blob:ready-range');
});

it('discards an interrupted composition before opening the new range decoder', async () => {
  const f = fixture();
  io.add.mockImplementationOnce(async () => f.controller.abort(new Error('New document revision')));
  await expect(prepareReviewRenderedRange(f.request, f.source)).rejects.toThrow(
    'New document revision'
  );
  expect(io.cancel).toHaveBeenCalledOnce();
  expect(io.finalize).not.toHaveBeenCalled();
  expect(io.provider).not.toHaveBeenCalled();
  expect(io.closeSample).toHaveBeenCalledOnce();
  expect(f.releaseComposition).toHaveBeenCalledOnce();
  expect(f.dispose).toHaveBeenCalledOnce();
});

it('waits between frames and resumes with the exact next result time', async () => {
  const f = fixture();
  const idle = Promise.withResolvers<void>();
  const waiting = Promise.withResolvers<void>();
  let playing = false;
  io.add.mockImplementationOnce(async () => {
    playing = true;
  });
  const preparation = prepareReviewRenderedRange(f.request, f.source, () => {
    if (!playing) return;
    waiting.resolve();
    return idle.promise;
  });
  await Promise.race([waiting.promise, preparation]);
  expect(f.renderAtTime.mock.calls).toEqual([[f.request.start]]);
  expect(io.finalize).not.toHaveBeenCalled();

  playing = false;
  idle.resolve();
  const range = await preparation;
  try {
    expect(f.renderAtTime.mock.calls.map(([time]) => time)).toEqual([
      f.request.start,
      f.request.start + 1 / 30,
      f.request.start + 2 / 30,
    ]);
    expect(io.main).toHaveBeenCalledOnce();
    expect(io.finalize).toHaveBeenCalledOnce();
  } finally {
    range.dispose();
  }
});

it('keeps handoff frames in the same video while canvas readers stop at the transition end', async () => {
  const f = fixture();
  const range = await prepareReviewRenderedRange({ ...f.request, handoffFrames: 3 }, f.source);
  try {
    expect(f.renderAtTime.mock.calls.map(([time]) => time)).toEqual(
      Array.from({ length: 6 }, (_, index) => 1.4 + index / 30)
    );
    expect(range.video).toEqual({
      url: 'blob:ready-range',
      start: 1.4,
      end: 1.4 + 3 / 30,
      handoffEnd: 1.4 + 6 / 30,
      fps: 30,
      size: f.request.dimensions.backing,
    });
    expect(range.hasFrame(1.4 + 2 / 30)).toBe(true);
    expect(range.hasFrame(1.4 + 3 / 30)).toBe(false);
    expect(await range.read(1.4 + 3 / 30, f.source.signal)).toBeUndefined();
  } finally {
    range.dispose();
  }
  expect(f.revoke).toHaveBeenCalledExactlyOnceWith('blob:ready-range');
});
