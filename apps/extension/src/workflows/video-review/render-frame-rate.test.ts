import { argsFixture, state } from './render-export.test-support';
import { expect, it } from 'vitest';
import { writeReviewFrames } from './render-export';

it('keeps adjacent cut and speed windows contiguous and clips the final frame', async () => {
  const args = argsFixture();
  args.index.duration = 0.419;
  args.edits = [
    {
      id: 'speed',
      kind: 'speed',
      start: 0.137,
      end: 0.217,
      requestedStart: 0.137,
      requestedEnd: 0.217,
      rate: 2,
      audio: 'mute',
    },
    {
      id: 'cut',
      kind: 'cut',
      start: 0.301,
      end: 0.339,
      requestedStart: 0.301,
      requestedEnd: 0.339,
    },
  ];
  await writeReviewFrames({
    ...args,
    renderSettings: { quality: 'HIGH', frameRate: 60 },
  });
  // Each window starts at its edit boundary. Only its last frame can be short.
  let end = 0;
  const partialEnds: number[] = [];
  for (const { timestamp, duration, close } of state.encoded) {
    expect(timestamp).toBeCloseTo(end, 12);
    expect(duration).toBeGreaterThan(0);
    expect(duration).toBeLessThanOrEqual(1 / 60);
    end = timestamp + duration;
    if (duration < 1 / 60 - 1e-12) partialEnds.push(Math.round(end * 1e6));
    expect(close).toHaveBeenCalledOnce();
  }
  expect(partialEnds).toEqual([137000, 177000, 261000, 341000]);
  expect(end).toBeCloseTo(0.341, 12);
});

it.each([0, 24, 30, 60] as const)(
  'uses the selected cadence for rate %s with a fractional source',
  async (frameRate) => {
    const source = 30000 / 1001;
    const fps = frameRate || source;
    const args = argsFixture({ frameRate: source });
    args.index.duration = 0.341;
    await writeReviewFrames({
      ...args,
      renderSettings: { quality: 'HIGH', frameRate, frameRateMode: 'constant' },
    });
    expect(state.encoded).toHaveLength(Math.ceil(args.index.duration * fps));
    for (const [i, frame] of state.encoded.entries()) {
      expect(frame.timestamp).toBeCloseTo(i / fps, 12);
      expect(frame.timestamp + frame.duration).toBeCloseTo(
        Math.min((i + 1) / fps, args.index.duration),
        12
      );
    }
  }
);
