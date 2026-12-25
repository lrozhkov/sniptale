import { expect, it, vi } from 'vitest';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { editSequence } from '../../features/video/review/montage/commands';
import { prepareSequenceExecution } from '../../workflows/video-review/sequence-frames';
import type { ReviewSequenceMaterial } from '../../workflows/video-review/sequence-media';
import * as frames from '../../workflows/video-review/sequence-frames';
import * as sources from '../../workflows/video/preview-source';
import * as drawing from '../../workflows/video-review/sequence-draw';
import { paintSequencePoster, paintScenePoster } from './sequence-posters';

const decode = vi.hoisted(() => vi.fn());
vi.mock('../../workflows/video-review/freeze-frame', () => ({ readReviewFreezeFrame: decode }));

function fixture() {
  const initial = sequenceFixture();
  const source = initial.sources[0]!;
  let serial = 0;
  const sequence = editSequence(
    initial,
    {
      kind: 'insert',
      trackId: 'screen',
      source: { ...source, id: 'B', mediaId: 'media-B', assetId: 'bytes-B', duration: 4 },
      time: 6,
      ripple: true,
      newTrack: false,
    },
    () => String(++serial)
  );
  const media = {
    read: vi.fn(async (id: string) => ({ file: id }) as unknown as ReviewSequenceMaterial),
  };
  const execution = prepareSequenceExecution(sequence, source, media);
  const canvas = {
    hidden: true,
    getContext: () => ({ fillRect: vi.fn() }),
    width: 96,
    height: 54,
  } as unknown as HTMLCanvasElement;
  const render = (index: number, signal = new AbortController().signal) =>
    paintSequencePoster(execution, sequence.tracks[0]!.clips[index]!, canvas, signal);
  return { render, canvas, media, execution };
}

it('decodes the file address of each visible piece including the resumed A and preserves aspect', async () => {
  const draw = vi.fn();
  decode
    .mockReset()
    .mockImplementation((_file, _at, _duration, _signal, paint) =>
      paint({ displayWidth: 1080, displayHeight: 1920, draw })
    );
  const { render, canvas } = fixture();
  await Promise.all([render(0), render(1), render(2)]);
  expect(decode.mock.calls.map(([file, at]) => [file, Number(at.toFixed(3))])).toEqual([
    ['A', 0.15],
    ['B', 0.15],
    ['A', 6.15],
  ]);
  expect(draw).toHaveBeenLastCalledWith(expect.anything(), 32.8125, 0, 30.375, 54);
  expect(canvas.hidden).toBe(false);
});

it('limits decoding, skips a dismissed poster and can continue after a read failure', async () => {
  const { render, media, canvas } = fixture();
  const stop = new AbortController();
  const started = Promise.withResolvers<void>();
  const blocked = Promise.withResolvers<void>();
  decode.mockReset().mockImplementationOnce(() => {
    started.resolve();
    return blocked.promise;
  });
  const first = render(0);
  await started.promise;
  const waiting = render(1, stop.signal);
  const last = render(2);
  expect(media.read).toHaveBeenCalledOnce();
  stop.abort();
  blocked.reject(new Error('decode'));
  await expect(first).rejects.toThrow('decode');
  await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
  await last;
  expect(media.read.mock.calls.map(([id]) => id)).toEqual(['A', 'A']);
  expect(canvas.hidden).toBe(true);
});

it('draws the composition at the scene boundary and releases a cancelled frame', async () => {
  const { execution, canvas } = fixture();
  const draw = vi.fn(),
    release = vi.fn(),
    dispose = vi.fn();
  const stop = new AbortController();
  const acquire = vi.spyOn(frames, 'acquireSequenceFrame').mockImplementation(async () => ({
    bindings: new Map([
      [
        'source',
        {
          source: { sourceWidth: 1920, sourceHeight: 1080, draw },
          target: 3,
          timestamp: 3,
          nextTimestamp: 4,
          url: '',
        },
      ],
    ]),
    release,
  }));
  vi.spyOn(sources, 'createPreviewSourceProvider').mockReturnValue({
    dispose,
  } as unknown as ReturnType<typeof sources.createPreviewSourceProvider>);
  vi.spyOn(drawing, 'createSequenceDrawing').mockReturnValue({ dispose } as unknown as ReturnType<
    typeof drawing.createSequenceDrawing
  >);
  try {
    await paintScenePoster(execution, 3, canvas, stop.signal, 30);
    expect(acquire.mock.calls[0]?.[3]).toBe(3);
    expect(draw).toHaveBeenCalledOnce();
    expect(canvas.hidden).toBe(false);
    acquire.mockImplementationOnce(async () => {
      stop.abort();
      return { bindings: new Map(), release };
    });
    await expect(paintScenePoster(execution, 4, canvas, stop.signal, 30)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(draw).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledTimes(2);
    expect(dispose).toHaveBeenCalledTimes(4);
  } finally {
    vi.restoreAllMocks();
  }
});
