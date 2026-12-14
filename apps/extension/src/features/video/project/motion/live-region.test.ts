import { expect, it } from 'vitest';
import { liveSourceRect, liveValues, validNativeLive } from './live-region';

const row = { sourceX: 0.25, sourceY: 0.4, sourceWidth: 0.5, sourceHeight: 0.12, shadow: 0.3 };
it('never samples incomplete or out-of-crop regions including the texel boundary', () => {
  const source = { width: 1280, height: 720 };
  const crop = { x: 0.2, y: 0.2, width: 0.6, height: 0.6 };
  expect(liveSourceRect(row, source, crop)).toEqual({ x: 0.25, y: 0.4, width: 0.5, height: 0.12 });
  for (const sourceX of [0.1, 0.2, 0.3, 0.76])
    expect(liveSourceRect({ ...row, sourceX }, source, crop)).toBeNull();
  expect(liveValues({ sourceX: 0 })).toBeNull();
  expect(liveValues({ x: 0 })).toBeUndefined();
  expect(validNativeLive({ ...row, assetId: 'a', sourceInstanceId: 's' })).toBe(true);
  expect(validNativeLive({ ...row, assetId: 'a' })).toBe(false);
});
