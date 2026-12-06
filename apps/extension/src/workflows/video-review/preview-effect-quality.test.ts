import { expect, it } from 'vitest';
import { createPreviewEffectQuality } from './preview-effect-quality';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { createQuickEditSpotlight } from '../../features/video/project/scene/focus-appearance';

function fixture() {
  const quality = createPreviewEffectQuality();
  const scope = {};
  const scene = {};
  const lifetime = new AbortController();
  let time = 0;
  const select = (overrides = {}) =>
    quality.select({
      scene,
      scope,
      signal: lifetime.signal,
      resultTime: (time += 1 / 60),
      fps: 60,
      basePixels: 900_000,
      displayPixels: 2_000_000,
      ...overrides,
    });
  const complete = (duration: number, readyFrames: number, ahead = 0) => {
    const ticket = select();
    ticket.observe(duration, { resultTime: time - ahead, readyFrames });
    return ticket.pixelLimit;
  };
  return { quality, scope, scene, lifetime, select, complete };
}

it('requires expensive, near-deadline completions and a depleted ready reserve', () => {
  const f = fixture();
  for (let i = 0; i < 6; i++) expect(f.complete(50, 8)).toBe(900_000);
  for (let i = 0; i < 6; i++) expect(f.complete(50, 0, 0.2)).toBe(900_000);
  for (let i = 0; i < 6; i++) expect(f.complete(8, 0)).toBe(900_000);
  for (let i = 0; i < 3; i++) expect(f.complete(50, 1)).toBe(900_000);
  expect(f.select().pixelLimit).toBe(506_250);
});

it('derives a stable physical source budget from the live pixel limit and authored sampling density', () => {
  const quality = createPreviewEffectQuality();
  const plain = { zoomRegions: [], clicks: [] };
  expect(quality.sourceRasterPixelLimit(plain, undefined)).toBeUndefined();
  expect(quality.sourceRasterPixelLimit(plain, 400_000)).toBe(900_000);
  const zoom = {
    ...createQuickEditZoomRegion({ id: 'zoom', at: 1 }),
    transform: { scale: 1.8, centerX: 0.5, centerY: 0.5 },
  };
  const scene = { zoomRegions: [zoom], clicks: [] };
  expect(quality.sourceRasterPixelLimit(scene, 400_000)).toBe(1_296_000);
  expect(quality.sourceRasterPixelLimit(scene, 200_000)).toBe(648_000);
  const lens = {
    ...zoom,
    spotlight: { ...createQuickEditSpotlight(), effect: 'magnify' as const, magnification: 2.5 },
  };
  expect(quality.sourceRasterPixelLimit({ zoomRegions: [zoom, lens], clicks: [] }, 400_000)).toBe(
    2_500_000
  );
});

it('does not reduce a raster for a slow queue when measured GPU execution is cheap', () => {
  const f = fixture();
  let resultTime = 0;
  for (let i = 0; i < 6; i++) {
    const t = f.select({ resultTime: (resultTime += 1 / 60) });
    t.observe(60, { resultTime, readyFrames: 0 }, 4.5);
    expect(t.pixelLimit).toBe(900_000);
  }
  for (let i = 0; i < 3; i++) {
    const t = f.select({ resultTime: (resultTime += 1 / 60) });
    t.observe(60, { resultTime, readyFrames: 0 }, 25);
    expect(t.pixelLimit).toBe(900_000);
  }
  expect(f.select({ resultTime: resultTime + 1 / 60 }).pixelLimit).toBe(506_250);
});

it('measures only depleted reserves or an unconfirmed raster trial', () => {
  const f = fixture();
  let resultTime = 0;
  const step = (readyFrames: number, gpuMs: number | null) => {
    const t = f.select({ resultTime: (resultTime += 1 / 60) });
    t.observe(50, { resultTime, readyFrames }, gpuMs);
    return t;
  };
  expect(step(8, 4.5).sampleGpuWork).toBe(true);
  expect(step(8, null).sampleGpuWork).toBe(false);
  expect(step(0, null).sampleGpuWork).toBe(false);
  for (let i = 0; i < 3; i++) expect(step(0, 25).sampleGpuWork).toBe(true);
  for (let i = 0; i < 4; i++) expect(step(6, 8).sampleGpuWork).toBe(true);
  expect(step(6, null).sampleGpuWork).toBe(false);
  expect(f.select({ resultTime: resultTime + 1 / 60 }).pixelLimit).toBe(506_250);
});

it('holds the trial in the span and only learns it after the reserve and cost recover', () => {
  const f = fixture();
  for (let i = 0; i < 3; i++) f.complete(50, 1);
  for (let i = 0; i < 3; i++) expect(f.complete(10, 3)).toBe(506_250);
  expect(f.select({ signal: new AbortController().signal }).pixelLimit).toBe(900_000);

  // Re-run the trial and observe four successive healthy completions.
  const signal = new AbortController().signal;
  let resultTime = 1;
  const step = (duration: number, readyFrames: number) => {
    const ticket = f.select({ signal, resultTime: (resultTime += 1 / 60) });
    ticket.observe(duration, { resultTime, readyFrames });
    return ticket.pixelLimit;
  };
  for (let i = 0; i < 3; i++) expect(step(50, 1)).toBe(900_000);
  for (let i = 0; i < 4; i++) expect(step(10, 3)).toBe(506_250);
  expect(f.select({ signal: new AbortController().signal }).pixelLimit).toBe(506_250);
  expect(f.select({ scope: {} }).pixelLimit).toBe(900_000);
  expect(f.select({ scene: {} }).pixelLimit).toBe(900_000);
  expect(f.select({ fps: 30 }).pixelLimit).toBe(900_000);
});

it('confirms improved throughput with a recovered reserve despite overlapping queue fences', () => {
  const recovered = fixture();
  for (let i = 0; i < 3; i++) recovered.complete(50, 1);
  for (let i = 0; i < 4; i++) recovered.complete(22, 4);
  expect(recovered.select({ signal: new AbortController().signal }).pixelLimit).toBe(506_250);

  const unchanged = fixture();
  for (let i = 0; i < 3; i++) unchanged.complete(50, 1);
  for (let i = 0; i < 4; i++) unchanged.complete(45, 4);
  expect(unchanged.select({ signal: new AbortController().signal }).pixelLimit).toBe(900_000);
});

it('does not combine queue durations with direct GPU costs in one pressure sequence', () => {
  const f = fixture();
  let resultTime = 0;
  const step = (gpuMs?: number) => {
    const t = f.select({ resultTime: (resultTime += 1 / 60) });
    t.observe(50, { resultTime, readyFrames: 0 }, gpuMs);
    return t;
  };
  step(25);
  step(25);
  step(); // direct timing unavailable; restart the comparison in queue units.
  expect(f.select({ resultTime: resultTime + 1 / 60 }).pixelLimit).toBe(900_000);
  step();
  step();
  expect(f.select({ resultTime: resultTime + 1 / 60 }).pixelLimit).toBe(506_250);
});

it('ignores late completions from older requests, levels, or canceled playback', () => {
  const f = fixture();
  const older = f.select({ resultTime: 0 });
  const newer = f.select({ resultTime: 1 });
  newer.observe(50, { resultTime: 1, readyFrames: 1 });
  older.observe(50, { resultTime: 1, readyFrames: 1 });
  newer.observe(50, { resultTime: 1, readyFrames: 1 });
  const pending = f.select({ resultTime: 2 });
  pending.observe(50, { resultTime: 2, readyFrames: 1 });
  expect(f.select({ resultTime: 3 }).pixelLimit).toBe(900_000);
  f.lifetime.abort();
  f.select({ resultTime: 3 }).observe(50, { resultTime: 3, readyFrames: 0 });
  expect(f.select({ signal: new AbortController().signal }).pixelLimit).toBe(900_000);
  const live = new AbortController().signal;
  for (let i = 0; i < 3; i++) {
    const resultTime = 4 + i / 60;
    f.select({ resultTime, signal: live }).observe(50, { resultTime, readyFrames: 0 });
    f.select({ resultTime: resultTime + 1 });
  }
  expect(f.select({ signal: live }).pixelLimit).toBe(506_250);
});

it('bounds the trial ladder and starts from the actual display area', () => {
  const f = fixture();
  for (let i = 0; i < 12; i++) {
    const resultTime = i / 60;
    const ticket = f.select({ displayPixels: 400_000, resultTime });
    ticket.observe(50, { resultTime, readyFrames: 0 });
  }
  expect(f.select({ displayPixels: 400_000 }).pixelLimit).toBe(126_562);
});
