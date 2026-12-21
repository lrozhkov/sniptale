import { expect, it } from 'vitest';
import { reviewEditInsertionRange, reviewRangePlacementIssue } from './range-placement';
const range = { kind: 'range' as const, start: 1, end: 3 };
it('distinguishes cut intersections, occupation, bounds and limits', () => {
  expect(reviewRangePlacementIssue({ range, edits: [], available: true })).toBeNull();
  expect(reviewRangePlacementIssue({ range, edits: [], available: false, occupied: true })).toBe(
    'occupied'
  );
  expect(reviewRangePlacementIssue({ range, edits: [], available: false, removesAll: true })).toBe(
    'whole-video'
  );
  expect(reviewRangePlacementIssue({ range, edits: [], available: false, limit: true })).toBe(
    'limit'
  );
  expect(reviewRangePlacementIssue({ range, edits: [], available: false })).toBe('invalid-range');
  const cut = {
    id: 'cut',
    kind: 'cut' as const,
    start: 2,
    end: 4,
    requestedStart: 2,
    requestedEnd: 4,
  };
  expect(reviewRangePlacementIssue({ range, edits: [cut], available: true })).toBe('cut');
  expect(
    reviewRangePlacementIssue({ range: { ...range, end: 2 }, edits: [cut], available: true })
  ).toBeNull();
  expect(
    reviewRangePlacementIssue({ range: { kind: 'point', time: 2 }, edits: [cut], available: false })
  ).toBeNull();
});

it('keeps the default and selected source interval across an inserted freeze', () => {
  const freeze = {
    id: 'freeze',
    kind: 'freeze' as const,
    start: 2.025,
    end: 2.025,
    requestedStart: 2.025,
    requestedEnd: 2.025,
    duration: 1,
    frameTime: 2,
    frameDuration: 0.05,
  };
  expect(reviewEditInsertionRange('transition', 2, 10, [freeze])).toEqual({
    kind: 'range',
    start: 2,
    end: 4,
  });
  expect(reviewEditInsertionRange('transition', 2, 10, [freeze], { start: 2, end: 3 })).toEqual({
    kind: 'range',
    start: 2,
    end: 3,
  });
  expect(reviewEditInsertionRange('transition', 2.025, 10, [freeze])).toEqual({
    kind: 'range',
    start: 2.025,
    end: 4.025,
  });
});
