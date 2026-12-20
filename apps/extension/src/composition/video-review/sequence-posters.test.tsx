import { expect, it, vi } from 'vitest';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { editSequence } from '../../features/video/review/montage/commands';
import { prepareSequenceExecution } from '../../workflows/video-review/sequence-frames';
import type { ReviewSequenceMaterial } from '../../workflows/video-review/sequence-media';
import { paintSequencePoster } from './sequence-posters';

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
  return { render, canvas, media };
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
