import { expect, it } from 'vitest';
import {
  applyReviewPeakEnvelope,
  ReviewPeakCollector,
  reviewPeakEnvelope,
  reviewPeakLimits,
} from './peak-reduction';

it('uses the same linear ramps across chunks and an excerpt starting inside the attack', () => {
  const dip = { start: 480, end: 720, db: 6 };
  const gain = 10 ** (-6 / 20);
  const envelope = reviewPeakEnvelope([dip]);
  expect(envelope).toEqual([
    { frame: 240, gain: 1 },
    { frame: 480, gain },
    { frame: 720, gain },
    { frame: 1440, gain: 1 },
  ]);
  const input = new Float32Array(1600).fill(1);
  const whole = input.slice();
  applyReviewPeakEnvelope(whole, 0, envelope);
  expect(whole[239]).toBe(1);
  expect(whole[360]).toBeCloseTo((1 + gain) / 2, 6);
  expect(whole[480]).toBeCloseTo(gain, 6);
  expect(whole[719]).toBeCloseTo(gain, 6);
  expect(whole[1080]).toBeCloseTo((1 + gain) / 2, 6);
  expect(whole[1440]).toBe(1);
  const chunks = input.slice();
  for (let frame = 0; frame < chunks.length; frame += 127) {
    applyReviewPeakEnvelope(chunks.subarray(frame, frame + 127), frame, envelope);
  }
  expect(chunks).toEqual(whole);
  const excerpt = input.slice(360);
  const shifted = { start: dip.start - 360, end: dip.end - 360, db: dip.db };
  applyReviewPeakEnvelope(excerpt, 0, reviewPeakEnvelope([shifted]));
  expect(excerpt).toEqual(whole.slice(360));
});

it('merges overlapping ramps without stacking or mutating dips and shares touching endpoints', () => {
  const dips = [
    { start: 960, end: 1200, db: 9 },
    { start: 0, end: 240, db: 3 },
    { start: 2160, end: 2400, db: 6 },
  ];
  const envelope = reviewPeakEnvelope(dips);
  expect(dips[0]!.start).toBe(960);
  expect(envelope.map(({ frame }) => frame)).toEqual([-240, 0, 1200, 1920, 2160, 2400, 3120]);
  const plane = new Float32Array(3200).fill(1);
  applyReviewPeakEnvelope(plane, 0, envelope);
  expect(plane[0]).toBeCloseTo(10 ** (-9 / 20), 6);
  expect(plane[960]).toBeCloseTo(10 ** (-9 / 20), 6);
  expect(plane[1920]).toBe(1);
  expect(plane[2160]).toBeCloseTo(10 ** (-6 / 20), 6);
  expect(reviewPeakEnvelope([])).toEqual([]);
});

it('preserves the release of a plateau that ended before the excerpt', () => {
  const envelope = reviewPeakEnvelope([{ start: -480, end: -360, db: 6 }]);
  const plane = Float32Array.of(1, -1);
  applyReviewPeakEnvelope(plane, 0, envelope);
  expect(plane[0]).toBeCloseTo((1 + 10 ** (-6 / 20)) / 2, 6);
  expect(plane[1]!).toBeLessThan(-plane[0]!);
});

it('keeps 512 separate short plateaus and rejects the whole proposal after losing needed windows', () => {
  const clicks = new ReviewPeakCollector();
  for (let i = 0; i < reviewPeakLimits.count; i++) {
    clicks.observe(1.1, clicks.end - 120);
    for (let skip = 0; skip < 6; skip++) clicks.closeWindow();
  }
  const groups = clicks.finish(clicks.end, null, -1).peaks;
  expect(groups.flatMap((group) => group.dips)).toHaveLength(512);

  const proposal = (gain: number) => {
    const collector = new ReviewPeakCollector();
    for (let i = 0; i < 20_000; i++) {
      collector.observe(0.1, collector.end - 10);
      collector.closeWindow();
    }
    collector.observe(1.2, collector.end - 10);
    return collector.finish(collector.end, gain, -1);
  };
  expect(proposal(2).peaks).toHaveLength(1);
  expect(proposal(20)).toEqual({ peaks: [], peakOverflow: true });
});
