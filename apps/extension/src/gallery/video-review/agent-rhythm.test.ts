import { expect, it } from 'vitest';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { measureRhythm } from './agent-rhythm';

it('unions overlaps without counting muted speech or extra footage for a still', () => {
  const segments = buildReviewTimeMap(10, []);
  const clip = {
    id: 'a',
    resultSlices: [
      { start: 0, end: 3 },
      { start: 1, end: 4 },
    ],
  };
  const plan = {
    resultDuration: 10,
    voiceover: [{ ...clip, muted: true }],
    titles: [clip],
    focus: [],
  };
  expect(
    measureRhythm(plan, segments, [
      { source: clip.resultSlices, seconds: 5 },
      { source: [], seconds: 2 },
    ])
  ).toMatchObject({
    titleSeconds: 4,
    emphasisSeconds: 4,
    narrationSeconds: 0,
    budget: { deficitSeconds: 3 },
  });
  expect(() =>
    measureRhythm(plan, segments, [{ source: [{ start: 2, end: 11 }], seconds: 10 }])
  ).toThrow('scenes:0:invalid-range');
});
