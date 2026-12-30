import { expect, it, vi } from 'vitest';
import { createReviewRectangle } from '../../features/video/review/annotation-effects/shape';
import { graphicOverlay } from './graphic-gesture';
import { createGraphicMovement } from './graphic-movement';

it('keeps a later drag live when a previous field publication finishes', () => {
  const movement = createGraphicMovement();
  const receive = vi.fn(() => true);
  const detach = movement.subscribe(receive);
  const before = { enabled: true, instances: [] };
  const first = { ...before };
  const second = { ...before };
  expect(movement.preview(before, first)).toBe(true);
  expect(movement.preview(before, second)).toBe(true);
  movement.clear(first);
  expect(receive).toHaveBeenCalledTimes(2);
  movement.clear(second);
  movement.clear();
  expect(receive).toHaveBeenLastCalledWith(null);
  expect(receive).toHaveBeenCalledTimes(3);
  detach();
  expect(movement.preview(before, first)).toBe(false);
});

it('separates a new gesture immediately after submission, before the editor confirms it', () => {
  const tokens: object[] = [];
  const movement = createGraphicMovement();
  movement.subscribe((change) => {
    if (change) tokens.push(change.token);
    return true;
  });
  const before = { enabled: true, instances: [] };
  const last = { ...before };
  movement.preview(before, { ...before });
  movement.preview(before, last);
  movement.submitting(last);
  movement.preview(before, { ...before });
  expect(tokens).toHaveLength(3);
  expect(tokens[0]).toBe(tokens[1]);
  expect(tokens[1]).not.toBe(tokens[2]);
});

it('preserves filtered overlay membership when one visible clip and one hidden clip change together', () => {
  const shown = createReviewRectangle(0, 3, 0);
  const hidden = createReviewRectangle(0, 3, 1, true);
  const source = { enabled: true, instances: [], shapeClips: [shown, hidden] };
  const visible = { ...source, shapeClips: [shown] };
  const after = {
    ...source,
    shapeClips: [
      { ...shown, x: 0.4 },
      { ...hidden, x: 0.4 },
    ],
  };
  expect(graphicOverlay(source, visible, after)?.shapeClips).toEqual([after.shapeClips[0]]);
  expect(graphicOverlay(source, undefined, after)).toBeUndefined();
  expect(graphicOverlay(source, visible, undefined)).toBe(visible);
});
