import { expect, it } from 'vitest';
import { resolveVideoCodecLevel, reviewWebCodecString } from './codec-level';
it.each([
  [1920, 1080, 30, '28'],
  [1920, 1080, 60, '2a'],
  [3840, 2160, 60, '34'],
])('resolves AVC level for %sx%s at %s fps', (width, height, fps, level) => {
  expect(
    resolveVideoCodecLevel('avc1.640028', {
      width: Number(width),
      height: Number(height),
      fps: Number(fps),
    })
  ).toBe('avc1.6400' + level);
});
it('keeps HEVC frame-rate limits and leaves other codec families unchanged', () => {
  expect(resolveVideoCodecLevel('hvc1.1.6.L123.B0', { width: 3840, height: 2160, fps: 60 })).toBe(
    'hvc1.1.6.L153.B0'
  );
  expect(resolveVideoCodecLevel('vp8', { width: 1920, height: 1080, fps: 60 })).toBe('vp8');
});

it('selects AV1 Main and VP9 profile 0 levels from picture, dimensions, rate and fallback budget', () => {
  const config = { width: 1920, height: 1080, fps: 30, bitrate: 8_000_000 };
  const uhd = { width: 3840, height: 2160, fps: 60, bitrate: 35_000_000 };
  expect(reviewWebCodecString('av1', config)).toBe('av01.0.08M.08');
  expect(reviewWebCodecString('av1', { ...config, fps: 60 })).toBe('av01.0.09M.08');
  expect(reviewWebCodecString('av1', { ...config, bitrate: 20_000_000 })).toBe('av01.0.09M.08');
  expect(reviewWebCodecString('av1', uhd)).toBe('av01.0.13M.08');
  expect(reviewWebCodecString('av1', { ...uhd, fps: 120 })).toBe('av01.0.14M.08');
  expect(reviewWebCodecString('av1', { ...config, width: 256, height: 4000 })).toBe(
    'av01.0.12M.08'
  );
  expect(reviewWebCodecString('vp9', config)).toBe('vp09.00.40.08');
  expect(reviewWebCodecString('vp9', { ...config, fps: 60 })).toBe('vp09.00.41.08');
  expect(reviewWebCodecString('vp9', uhd)).toBe('vp09.00.51.08');
  expect(resolveVideoCodecLevel('vp09.00.10.08', config)).toBe('vp09.00.10.08');
  for (const change of [
    { fps: NaN },
    { bitrate: Infinity },
    { width: 0 },
    { width: 16385 },
    { height: 8705 },
  ]) {
    expect(() => reviewWebCodecString('av1', { ...config, ...change })).toThrow(
      'Unsupported export codec level'
    );
  }
});
