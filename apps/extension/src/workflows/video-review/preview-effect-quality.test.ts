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

it('does not combine queue durations with direct GPU costs in one non-sustained pressure sequence', () => {
  const f = fixture();
  let resultTime = 0;
  const step = (gpuMs?: number, durationMs = 50, readyFrames = 1) => {
    const t = f.select({ resultTime: (resultTime += 1 / 60) });
    t.observe(durationMs, { resultTime, readyFrames }, gpuMs);
    return t;
  };
  // With readyFrames = 1 (not an empty-reserve sustained backlog), switching from direct GPU
  // timing to queue fallback must preserve hysteresis and restart the sequence in queue units.
  step(25);
  step(25);
  step();
  expect(f.select({ resultTime: resultTime + 1 / 60 }).pixelLimit).toBe(900_000);
  step();
  step();
  expect(f.select({ resultTime: resultTime + 1 / 60 }).pixelLimit).toBe(506_250);

  // Even with readyFrames = 0, a mild queue latency (<= 2 * period) is not a sustained backlog,
  // so switching modes still resets pressure.
  const mild = fixture();
  let mildTime = 0;
  const mildStep = (gpuMs?: number) => {
    const t = mild.select({ resultTime: (mildTime += 1 / 60) });
    t.observe(25, { resultTime: mildTime, readyFrames: 0 }, gpuMs);
    return t;
  };
  mildStep(25);
  mildStep(25);
  mildStep();
  expect(mild.select({ resultTime: mildTime + 1 / 60 }).pixelLimit).toBe(900_000);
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

it('adapts 30 FPS cold transition before ready reserve collapses and remembers confirmed level', () => {
  const quality = createPreviewEffectQuality();
  const scene = {};
  const scope = {};
  const displayPixels = 1257 * 707;
  const level1Pixels = Math.floor(displayPixels * 0.75 ** 2);

  // Cold 30 FPS entry with a pre-transition ready reserve: direct GPU cost > 33.33ms
  // must keep sampling and step down before the reserve drains to zero.
  const firstRun = new AbortController();
  let resultTime = 1.5;
  for (let i = 0; i < 3; i++) {
    resultTime += 1 / 30;
    const readyFrames = 4 - i;
    const ticket = quality.select({
      scene,
      scope,
      signal: firstRun.signal,
      resultTime,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    });
    expect(ticket.pixelLimit).toBe(displayPixels);
    expect(ticket.sampleGpuWork).toBe(true);
    ticket.observe(70, { resultTime: resultTime - readyFrames / 30, readyFrames }, 70);
  }

  // Once stepped down, direct GPU timings well inside the 30 FPS budget confirm the level
  // even while the ready reserve is still rebuilding at 1 frame.
  for (let i = 0; i < 4; i++) {
    resultTime += 1 / 30;
    const ticket = quality.select({
      scene,
      scope,
      signal: firstRun.signal,
      resultTime,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    });
    expect(ticket.pixelLimit).toBe(level1Pixels);
    expect(ticket.sampleGpuWork).toBe(true);
    ticket.observe(24, { resultTime: resultTime - 1 / 30, readyFrames: 1 }, 22);
  }

  // Repeat playback starts immediately at the confirmed working raster instead of stalling again.
  const repeatRun = new AbortController();
  const repeatTicket = quality.select({
    scene,
    scope,
    signal: repeatRun.signal,
    resultTime: 1.5 + 1 / 30,
    fps: 30,
    basePixels: displayPixels,
    displayPixels,
  });
  expect(repeatTicket.pixelLimit).toBe(level1Pixels);

  // Fast GPUs keep the full 30 FPS pixel target and stop sampling once the reserve is healthy.
  const fastScope = {};
  const fastRun = new AbortController();
  const fastFirst = quality.select({
    scene,
    scope: fastScope,
    signal: fastRun.signal,
    resultTime: 2,
    fps: 30,
    basePixels: displayPixels,
    displayPixels,
  });
  expect(fastFirst.sampleGpuWork).toBe(true);
  fastFirst.observe(18, { resultTime: 2 - 4 / 30, readyFrames: 4 }, 18);
  const fastSecond = quality.select({
    scene,
    scope: fastScope,
    signal: fastRun.signal,
    resultTime: 2 + 1 / 30,
    fps: 30,
    basePixels: displayPixels,
    displayPixels,
  });
  expect(fastSecond.pixelLimit).toBe(displayPixels);
  expect(fastSecond.sampleGpuWork).toBe(false);
});

it('treats the next queued frame at readyFrames = 1 as near-deadline for queue-only adaptation', () => {
  const quality = createPreviewEffectQuality();
  const scene = {};
  const scope = {};
  const displayPixels = 1257 * 707;
  const level1Pixels = Math.floor(displayPixels * 0.75 ** 2);
  const firstRun = new AbortController();
  let resultTime = 1.5;

  // Far-ahead frames with readyFrames = 1 must still be ignored.
  for (let i = 0; i < 4; i++) {
    resultTime += 1 / 30;
    const ticket = quality.select({
      scene,
      scope,
      signal: firstRun.signal,
      resultTime,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    });
    expect(ticket.pixelLimit).toBe(displayPixels);
    ticket.observe(70, { resultTime: resultTime - 6 / 30, readyFrames: 1 });
  }

  // With 1 ready frame ahead, the completing frame sits at playback.resultTime + 2 / fps.
  for (let i = 0; i < 3; i++) {
    resultTime += 1 / 30;
    const ticket = quality.select({
      scene,
      scope,
      signal: firstRun.signal,
      resultTime,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    });
    expect(ticket.pixelLimit).toBe(displayPixels);
    ticket.observe(70, { resultTime: resultTime - 2 / 30, readyFrames: 1 });
  }

  // Four fast completions at readyFrames = 1 confirm the adapted level for repeat playback.
  for (let i = 0; i < 4; i++) {
    resultTime += 1 / 30;
    const ticket = quality.select({
      scene,
      scope,
      signal: firstRun.signal,
      resultTime,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    });
    expect(ticket.pixelLimit).toBe(level1Pixels);
    ticket.observe(22, { resultTime: resultTime - 2 / 30, readyFrames: 1 });
  }

  const repeatTicket = quality.select({
    scene,
    scope,
    signal: new AbortController().signal,
    resultTime: 1.5 + 1 / 30,
    fps: 30,
    basePixels: displayPixels,
    displayPixels,
  });
  expect(repeatTicket.pixelLimit).toBe(level1Pixels);
});

it('reuses confirmed quality across edits with same workloadKey and invalidates on key/fps/pixel change', () => {
  const quality = createPreviewEffectQuality();
  const displayPixels = 1257 * 707;
  const level1Pixels = Math.floor(displayPixels * 0.75 ** 2);
  const heavyKey = 'cut:scene:BowTie:3d,lens';

  // Confirm level 1 on the original scene and transition plan.
  const firstRun = new AbortController();
  const originalScene = {};
  const originalPlan = {};
  let resultTime = 1.5;
  for (let i = 0; i < 3; i++) {
    resultTime += 1 / 30;
    const ticket = quality.select({
      scene: originalScene,
      scope: originalPlan,
      workloadKey: heavyKey,
      signal: firstRun.signal,
      resultTime,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    });
    expect(ticket.pixelLimit).toBe(displayPixels);
    ticket.observe(70, { resultTime: resultTime - 2 / 30, readyFrames: 2 }, 70);
  }
  for (let i = 0; i < 4; i++) {
    resultTime += 1 / 30;
    const ticket = quality.select({
      scene: originalScene,
      scope: originalPlan,
      workloadKey: heavyKey,
      signal: firstRun.signal,
      resultTime,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    });
    expect(ticket.pixelLimit).toBe(level1Pixels);
    ticket.observe(22, { resultTime: resultTime - 1 / 30, readyFrames: 2 }, 22);
  }

  // Shifting the transition and overlapping effects creates new scene and scope objects,
  // but keeps the same workloadKey, fps, and display pixel budget.
  const movedTicket = quality.select({
    scene: {},
    scope: {},
    workloadKey: heavyKey,
    signal: new AbortController().signal,
    resultTime: 4.5,
    fps: 30,
    basePixels: displayPixels,
    displayPixels,
  });
  expect(movedTicket.pixelLimit).toBe(level1Pixels);

  // Removing overlapping heavy effects changes the workloadKey and resets to full resolution.
  const lightTicket = quality.select({
    scene: {},
    scope: {},
    workloadKey: 'cut:scene:BowTie:',
    signal: new AbortController().signal,
    resultTime: 4.5,
    fps: 30,
    basePixels: displayPixels,
    displayPixels,
  });
  expect(lightTicket.pixelLimit).toBe(displayPixels);

  // Changing fps or pixel budget invalidates the cached workload entry.
  const fpsChanged = quality.select({
    scene: {},
    scope: {},
    workloadKey: heavyKey,
    signal: new AbortController().signal,
    resultTime: 4.5,
    fps: 60,
    basePixels: 460_800,
    displayPixels,
  });
  expect(fpsChanged.pixelLimit).toBe(460_800);

  const resized = quality.select({
    scene: {},
    scope: {},
    workloadKey: heavyKey,
    signal: new AbortController().signal,
    resultTime: 4.5,
    fps: 30,
    basePixels: 640 * 360,
    displayPixels: 640 * 360,
  });
  expect(resized.pixelLimit).toBe(640 * 360);
});

it('starts heavy cold GL workloads at initialLevel, promotes on fast GPUs, and steps down on slow GPUs', () => {
  const displayPixels = 1257 * 707;
  const level1Pixels = Math.floor(displayPixels * 0.75 ** 2);
  const level2Pixels = Math.floor(displayPixels * 0.75 ** 4);
  const heavyKey = 'cut:scene:BowTie:3d,lens';

  // Mid-tier GPU: safe start at level 1 avoids cold stall, confirms level 1, and reuses after edit.
  const mid = createPreviewEffectQuality();
  const midRun = new AbortController();
  const midScene = {};
  const midScope = {};
  let t = 1.5;
  for (let i = 0; i < 4; i++) {
    t += 1 / 30;
    const ticket = mid.select({
      scene: midScene,
      scope: midScope,
      workloadKey: heavyKey,
      initialLevel: 1,
      signal: midRun.signal,
      resultTime: t,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    });
    expect(ticket.pixelLimit).toBe(level1Pixels);
    expect(ticket.sampleGpuWork).toBe(true);
    ticket.observe(24, { resultTime: t - 3 / 30, readyFrames: 3 }, 24);
  }
  expect(
    mid.select({
      scene: {},
      scope: {},
      workloadKey: heavyKey,
      initialLevel: 1,
      signal: new AbortController().signal,
      resultTime: 4.5,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    }).pixelLimit
  ).toBe(level1Pixels);

  // Fast GPU: promotes from safe start level 1 back to full level 0 inside the first pass,
  // confirms level 0, and starts subsequent edited passes directly at full level 0.
  const fast = createPreviewEffectQuality();
  const fastRun = new AbortController();
  const fastScene = {};
  const fastScope = {};
  t = 1.5;
  for (let i = 0; i < 2; i++) {
    t += 1 / 30;
    const ticket = fast.select({
      scene: fastScene,
      scope: fastScope,
      workloadKey: heavyKey,
      initialLevel: 1,
      signal: fastRun.signal,
      resultTime: t,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    });
    expect(ticket.pixelLimit).toBe(level1Pixels);
    ticket.observe(10, { resultTime: t - 4 / 30, readyFrames: 4 }, 10);
  }
  for (let i = 0; i < 2; i++) {
    t += 1 / 30;
    const ticket = fast.select({
      scene: fastScene,
      scope: fastScope,
      workloadKey: heavyKey,
      initialLevel: 1,
      signal: fastRun.signal,
      resultTime: t,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    });
    expect(ticket.pixelLimit).toBe(displayPixels);
    expect(ticket.sampleGpuWork).toBe(true);
    ticket.observe(16, { resultTime: t - 4 / 30, readyFrames: 4 }, 16);
  }
  const fastSettled = fast.select({
    scene: fastScene,
    scope: fastScope,
    workloadKey: heavyKey,
    initialLevel: 1,
    signal: fastRun.signal,
    resultTime: t + 1 / 30,
    fps: 30,
    basePixels: displayPixels,
    displayPixels,
  });
  expect(fastSettled.pixelLimit).toBe(displayPixels);
  expect(fastSettled.sampleGpuWork).toBe(false);
  expect(
    fast.select({
      scene: {},
      scope: {},
      workloadKey: heavyKey,
      initialLevel: 1,
      signal: new AbortController().signal,
      resultTime: 4.5,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    }).pixelLimit
  ).toBe(displayPixels);

  // Borderline GPU: if promoted level 0 is pressured, step back to level 1 without oscillating.
  const borderline = createPreviewEffectQuality();
  const borderlineRun = new AbortController();
  const borderlineScene = {};
  const borderlineScope = {};
  t = 1.5;
  for (let i = 0; i < 2; i++) {
    t += 1 / 30;
    borderline
      .select({
        scene: borderlineScene,
        scope: borderlineScope,
        workloadKey: heavyKey,
        initialLevel: 1,
        signal: borderlineRun.signal,
        resultTime: t,
        fps: 30,
        basePixels: displayPixels,
        displayPixels,
      })
      .observe(14, { resultTime: t - 4 / 30, readyFrames: 4 }, 14);
  }
  for (let i = 0; i < 3; i++) {
    t += 1 / 30;
    const ticket = borderline.select({
      scene: borderlineScene,
      scope: borderlineScope,
      workloadKey: heavyKey,
      initialLevel: 1,
      signal: borderlineRun.signal,
      resultTime: t,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    });
    expect(ticket.pixelLimit).toBe(displayPixels);
    ticket.observe(45, { resultTime: t - 2 / 30, readyFrames: 2 }, 45);
  }
  for (let i = 0; i < 4; i++) {
    t += 1 / 30;
    const ticket = borderline.select({
      scene: borderlineScene,
      scope: borderlineScope,
      workloadKey: heavyKey,
      initialLevel: 1,
      signal: borderlineRun.signal,
      resultTime: t,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    });
    expect(ticket.pixelLimit).toBe(level1Pixels);
    ticket.observe(14, { resultTime: t - 4 / 30, readyFrames: 4 }, 14);
  }
  expect(
    borderline.select({
      scene: {},
      scope: {},
      workloadKey: heavyKey,
      initialLevel: 1,
      signal: new AbortController().signal,
      resultTime: 4.5,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    }).pixelLimit
  ).toBe(level1Pixels);

  // Slow GPU: steps down from level 1 directly to level 2 in one step and reuses level 2 after edit.
  const slow = createPreviewEffectQuality();
  const slowRun = new AbortController();
  const slowScene = {};
  const slowScope = {};
  t = 1.5;
  for (let i = 0; i < 3; i++) {
    t += 1 / 30;
    const ticket = slow.select({
      scene: slowScene,
      scope: slowScope,
      workloadKey: heavyKey,
      initialLevel: 1,
      signal: slowRun.signal,
      resultTime: t,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    });
    expect(ticket.pixelLimit).toBe(level1Pixels);
    ticket.observe(48, { resultTime: t - 2 / 30, readyFrames: 2 }, 48);
  }
  for (let i = 0; i < 4; i++) {
    t += 1 / 30;
    const ticket = slow.select({
      scene: slowScene,
      scope: slowScope,
      workloadKey: heavyKey,
      initialLevel: 1,
      signal: slowRun.signal,
      resultTime: t,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    });
    expect(ticket.pixelLimit).toBe(level2Pixels);
    ticket.observe(22, { resultTime: t - 2 / 30, readyFrames: 2 }, 22);
  }
  expect(
    slow.select({
      scene: {},
      scope: {},
      workloadKey: heavyKey,
      initialLevel: 1,
      signal: new AbortController().signal,
      resultTime: 4.5,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    }).pixelLimit
  ).toBe(level2Pixels);
});

it('steps down under sustained backlog with empty reserve during directCost, keeps full quality if healthy', () => {
  const displayPixels = 1257 * 707;
  const level1Pixels = Math.floor(displayPixels * 0.75 ** 2);
  const level2Pixels = Math.floor(displayPixels * 0.75 ** 4);

  // Stalled queue with empty reserve and material direct GPU time (22ms at 30 FPS)
  // must step down through level 0 -> 1 -> 2 after the existing pressure sequence.
  const stalled = createPreviewEffectQuality();
  const stalledRun = new AbortController();
  const stalledScene = {};
  const stalledScope = {};
  let t = 1.5;
  for (let i = 0; i < 3; i++) {
    t += 1 / 30;
    const ticket = stalled.select({
      scene: stalledScene,
      scope: stalledScope,
      signal: stalledRun.signal,
      resultTime: t,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    });
    expect(ticket.pixelLimit).toBe(displayPixels);
    ticket.observe(190, { resultTime: t, readyFrames: 0 }, 22);
  }
  for (let i = 0; i < 3; i++) {
    t += 1 / 30;
    const ticket = stalled.select({
      scene: stalledScene,
      scope: stalledScope,
      signal: stalledRun.signal,
      resultTime: t,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    });
    expect(ticket.pixelLimit).toBe(level1Pixels);
    ticket.observe(190, { resultTime: t, readyFrames: 0 }, 22);
  }
  for (let i = 0; i < 3; i++) {
    t += 1 / 30;
    const ticket = stalled.select({
      scene: stalledScene,
      scope: stalledScope,
      signal: stalledRun.signal,
      resultTime: t,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    });
    expect(ticket.pixelLimit).toBe(level2Pixels);
    ticket.observe(190, { resultTime: t, readyFrames: 0 }, 22);
  }

  // Opposite healthy case: overlapping wall-clock fence delay with a healthy ready reserve
  // must preserve full quality.
  const healthy = createPreviewEffectQuality();
  const healthyRun = new AbortController();
  const healthyScene = {};
  const healthyScope = {};
  t = 1.5;
  for (let i = 0; i < 6; i++) {
    t += 1 / 30;
    const readyFrames = i < 3 ? 2 : 4;
    const ticket = healthy.select({
      scene: healthyScene,
      scope: healthyScope,
      signal: healthyRun.signal,
      resultTime: t,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    });
    expect(ticket.pixelLimit).toBe(displayPixels);
    ticket.observe(190, { resultTime: t - readyFrames / 30, readyFrames }, 22);
  }
  expect(
    healthy.select({
      scene: healthyScene,
      scope: healthyScope,
      signal: healthyRun.signal,
      resultTime: t + 1 / 30,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    }).pixelLimit
  ).toBe(displayPixels);
});

it('steps down 1257x707 30 FPS 0->1->2 under backlog, confirms recovery, and keeps healthy frames full', () => {
  const displayPixels = 1257 * 707;
  const level1Pixels = Math.floor(displayPixels * 0.75 ** 2);
  const level2Pixels = Math.floor(displayPixels * 0.75 ** 4);

  // 1) Regression from diagnostics-6: 1257x707 @ 30 FPS with alternating direct GPU timing
  // (number) and unavailable timestamp fallback (undefined), high completion latency, and empty
  // reserve must advance through level 0 -> 1 -> 2 instead of resetting pressure on every flip.
  const stalled = createPreviewEffectQuality();
  const stalledRun = new AbortController();
  const stalledScene = {};
  const stalledScope = {};
  let t = 1.5;
  const sequence: Array<{
    durationMs: number;
    gpuMs?: number | undefined;
    expectedPixels: number;
  }> = [
    { durationMs: 190, gpuMs: 40.5, expectedPixels: displayPixels },
    { durationMs: 214, gpuMs: undefined, expectedPixels: displayPixels },
    { durationMs: 140, gpuMs: 27.8, expectedPixels: displayPixels },
    { durationMs: 201, gpuMs: undefined, expectedPixels: level1Pixels },
    { durationMs: 156, gpuMs: 23.0, expectedPixels: level1Pixels },
    { durationMs: 221, gpuMs: undefined, expectedPixels: level1Pixels },
  ];
  for (const sample of sequence) {
    t += 1 / 30;
    const ticket = stalled.select({
      scene: stalledScene,
      scope: stalledScope,
      signal: stalledRun.signal,
      resultTime: t,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    });
    expect(ticket.pixelLimit).toBe(sample.expectedPixels);
    ticket.observe(sample.durationMs, { resultTime: t, readyFrames: 0 }, sample.gpuMs);
  }
  expect(
    stalled.select({
      scene: stalledScene,
      scope: stalledScope,
      signal: stalledRun.signal,
      resultTime: t + 1 / 30,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    }).pixelLimit
  ).toBe(level2Pixels);

  // 2) Unit-pure trial references and alternating recovery: wall-clock queue latencies (190-210ms)
  // must not inflate the direct GPU reference (avg 25ms), and alternating healthy completions confirm
  // the adapted level for repeat playback.
  const unchanged = createPreviewEffectQuality();
  const unchangedRun = new AbortController();
  const unchangedScene = {};
  const unchangedScope = {};
  t = 1.5;
  for (const [durationMs, gpuMs] of [
    [190, 26],
    [210, undefined],
    [170, 24],
  ] as const) {
    t += 1 / 30;
    unchanged
      .select({
        scene: unchangedScene,
        scope: unchangedScope,
        signal: unchangedRun.signal,
        resultTime: t,
        fps: 30,
        basePixels: displayPixels,
        displayPixels,
      })
      .observe(durationMs, { resultTime: t, readyFrames: 0 }, gpuMs);
  }
  for (const [durationMs, gpuMs] of [
    [175, 30],
    [175, undefined],
    [175, 30],
    [175, undefined],
  ] as const) {
    t += 1 / 30;
    const ticket = unchanged.select({
      scene: unchangedScene,
      scope: unchangedScope,
      signal: unchangedRun.signal,
      resultTime: t,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    });
    expect(ticket.pixelLimit).toBe(level1Pixels);
    ticket.observe(durationMs, { resultTime: t - 2 / 30, readyFrames: 2 }, gpuMs);
  }
  expect(
    unchanged.select({
      scene: unchangedScene,
      scope: unchangedScope,
      signal: new AbortController().signal,
      resultTime: 1.5 + 1 / 30,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    }).pixelLimit
  ).toBe(displayPixels);

  const recovered = createPreviewEffectQuality();
  const recoveredRun = new AbortController();
  const recoveredScene = {};
  const recoveredScope = {};
  t = 1.5;
  for (const [durationMs, gpuMs] of [
    [190, 26],
    [210, undefined],
    [170, 24],
  ] as const) {
    t += 1 / 30;
    recovered
      .select({
        scene: recoveredScene,
        scope: recoveredScope,
        signal: recoveredRun.signal,
        resultTime: t,
        fps: 30,
        basePixels: displayPixels,
        displayPixels,
      })
      .observe(durationMs, { resultTime: t, readyFrames: 0 }, gpuMs);
  }
  for (const [durationMs, gpuMs] of [
    [22, 16],
    [22, undefined],
    [20, 15],
    [22, undefined],
  ] as const) {
    t += 1 / 30;
    const ticket = recovered.select({
      scene: recoveredScene,
      scope: recoveredScope,
      signal: recoveredRun.signal,
      resultTime: t,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    });
    expect(ticket.pixelLimit).toBe(level1Pixels);
    ticket.observe(durationMs, { resultTime: t - 2 / 30, readyFrames: 2 }, gpuMs);
  }
  expect(
    recovered.select({
      scene: recoveredScene,
      scope: recoveredScope,
      signal: new AbortController().signal,
      resultTime: 1.5 + 1 / 30,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    }).pixelLimit
  ).toBe(level1Pixels);

  // 3) Cheap direct GPU timing breaks a fallback streak and prevents false degradation.
  const cheapDirect = createPreviewEffectQuality();
  const cheapRun = new AbortController();
  const cheapScene = {};
  const cheapScope = {};
  t = 1.5;
  for (const gpuMs of [undefined, undefined, 3.6, undefined, undefined] as const) {
    t += 1 / 30;
    const ticket = cheapDirect.select({
      scene: cheapScene,
      scope: cheapScope,
      signal: cheapRun.signal,
      resultTime: t,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    });
    expect(ticket.pixelLimit).toBe(displayPixels);
    ticket.observe(190, { resultTime: t, readyFrames: 0 }, gpuMs);
  }
  expect(
    cheapDirect.select({
      scene: cheapScene,
      scope: cheapScope,
      signal: cheapRun.signal,
      resultTime: t + 1 / 30,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    }).pixelLimit
  ).toBe(displayPixels);

  // 4) Healthy ready reserve with alternating direct/fallback timing keeps full quality.
  const healthy = createPreviewEffectQuality();
  const healthyRun = new AbortController();
  const healthyScene = {};
  const healthyScope = {};
  t = 1.5;
  for (let i = 0; i < 6; i++) {
    t += 1 / 30;
    const readyFrames = i % 2 === 0 ? 2 : 4;
    const ticket = healthy.select({
      scene: healthyScene,
      scope: healthyScope,
      signal: healthyRun.signal,
      resultTime: t,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    });
    expect(ticket.pixelLimit).toBe(displayPixels);
    ticket.observe(
      190,
      { resultTime: t - readyFrames / 30, readyFrames },
      i % 2 === 0 ? 22 : undefined
    );
  }
  expect(
    healthy.select({
      scene: healthyScene,
      scope: healthyScope,
      signal: healthyRun.signal,
      resultTime: t + 1 / 30,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    }).pixelLimit
  ).toBe(displayPixels);
});

it('confirms level 2 when reserve recovers despite busy-timing fence spike and keeps level on repeat', () => {
  const quality = createPreviewEffectQuality();
  const scene = {};
  const scope = {};
  const displayPixels = 1257 * 707;
  const level1Pixels = Math.floor(displayPixels * 0.75 ** 2);
  const level2Pixels = Math.floor(displayPixels * 0.75 ** 4);
  const workloadKey = 'cut:scene:BowTie:3d,dof,lens';
  const run1 = new AbortController();
  let t = 0.3;

  // Safe-start level 1 (942x530) hits sustained backlog -> steps down to level 2 (707x397)
  // with trialDirectReferenceMs = 18, trialQueueReferenceMs = 80 (0.8 * 80 = 64ms).
  for (const [durationMs, gpuMs] of [
    [78, 18],
    [82, undefined],
    [80, 18],
  ] as const) {
    t += 1 / 30;
    quality
      .select({
        scene,
        scope,
        workloadKey,
        initialLevel: 1,
        signal: run1.signal,
        resultTime: t,
        fps: 30,
        basePixels: displayPixels,
        displayPixels,
      })
      .observe(durationMs, { resultTime: t, readyFrames: 0 }, gpuMs);
  }

  // S04 pattern: level 2 recovers to readyFrames=6..8, with one overlapping
  // queue-only outlier (durationMs=72ms > 64ms) at readyFrames=8.
  for (const [durationMs, readyFrames, gpuMs] of [
    [45, 6, 16],
    [46, 7, undefined],
    [72, 8, undefined],
    [44, 8, 15],
    [45, 8, undefined],
  ] as const) {
    t += 1 / 30;
    const ticket = quality.select({
      scene,
      scope,
      workloadKey,
      initialLevel: 1,
      signal: run1.signal,
      resultTime: t,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    });
    expect(ticket.pixelLimit).toBe(level2Pixels);
    ticket.observe(durationMs, { resultTime: t - readyFrames / 30, readyFrames }, gpuMs);
  }

  // Next repeat (new preparationSignal) preserves confirmed level 2 for the same workload.
  expect(
    quality.select({
      scene,
      scope,
      workloadKey,
      initialLevel: 1,
      signal: new AbortController().signal,
      resultTime: 0.3,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    }).pixelLimit
  ).toBe(level2Pixels);

  // Same workloadKey on a rebuilt scene/scope reuses confirmed level 2, while a different
  // workloadKey stays at its own initialLevel without leaking a global downgrade.
  expect(
    quality.select({
      scene: {},
      scope: {},
      workloadKey,
      initialLevel: 1,
      signal: new AbortController().signal,
      resultTime: 0.3,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    }).pixelLimit
  ).toBe(level2Pixels);

  expect(
    quality.select({
      scene: {},
      scope: {},
      workloadKey: 'cut:scene:BowTie:3d',
      initialLevel: 1,
      signal: new AbortController().signal,
      resultTime: 0.3,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    }).pixelLimit
  ).toBe(level1Pixels);
});

it('resets downgrade recovery on queue delays, empty reserve, or slow GPU; skips outlier for recovery', () => {
  const displayPixels = 1257 * 707;
  const level1Pixels = Math.floor(displayPixels * 0.75 ** 2);
  const level2Pixels = Math.floor(displayPixels * 0.75 ** 4);
  const workloadKey = 'cut:scene:BowTie:3d,dof,lens';

  const runRecoveryAfterStepDown = (
    samples: ReadonlyArray<
      readonly [durationMs: number, readyFrames: number, gpuMs?: number | undefined]
    >
  ) => {
    const quality = createPreviewEffectQuality();
    const scene = {};
    const scope = {};
    const run1 = new AbortController();
    let t = 0.3;

    for (const [durationMs, gpuMs] of [
      [78, 18],
      [82, undefined],
      [80, 18],
    ] as const) {
      t += 1 / 30;
      quality
        .select({
          scene,
          scope,
          workloadKey,
          initialLevel: 1,
          signal: run1.signal,
          resultTime: t,
          fps: 30,
          basePixels: displayPixels,
          displayPixels,
        })
        .observe(durationMs, { resultTime: t, readyFrames: 0 }, gpuMs);
    }

    for (const [durationMs, readyFrames, gpuMs] of samples) {
      t += 1 / 30;
      const ticket = quality.select({
        scene,
        scope,
        workloadKey,
        initialLevel: 1,
        signal: run1.signal,
        resultTime: t,
        fps: 30,
        basePixels: displayPixels,
        displayPixels,
      });
      expect(ticket.pixelLimit).toBe(level2Pixels);
      ticket.observe(durationMs, { resultTime: t - readyFrames / 30, readyFrames }, gpuMs);
    }

    return quality.select({
      scene,
      scope,
      workloadKey,
      initialLevel: 1,
      signal: new AbortController().signal,
      resultTime: 0.3,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    }).pixelLimit;
  };

  // Repeated queue-only delay (consecutive or interleaved) resets the recovery series.
  expect(
    runRecoveryAfterStepDown([
      [45, 6, 16],
      [46, 7, undefined],
      [72, 8, undefined],
      [74, 8, undefined],
      [44, 8, 15],
      [45, 8, undefined],
    ])
  ).toBe(level1Pixels);

  expect(
    runRecoveryAfterStepDown([
      [45, 6, 16],
      [72, 8, undefined],
      [46, 7, undefined],
      [74, 8, undefined],
      [44, 8, 15],
      [45, 8, undefined],
    ])
  ).toBe(level1Pixels);

  // A queue-only delay when the ready reserve is empty resets recovery instead of skipping.
  expect(
    runRecoveryAfterStepDown([
      [45, 6, 16],
      [46, 7, undefined],
      [72, 0, undefined],
      [44, 8, 15],
      [45, 8, undefined],
    ])
  ).toBe(level1Pixels);

  // A direct measured GPU sample above the recovery threshold resets recovery even at readyFrames=8.
  expect(
    runRecoveryAfterStepDown([
      [45, 6, 16],
      [46, 7, undefined],
      [72, 8, 30],
      [44, 8, 15],
      [45, 8, undefined],
    ])
  ).toBe(level1Pixels);

  // The skipped queue-only outlier does not count as one of the 4 required recovery samples.
  expect(
    runRecoveryAfterStepDown([
      [45, 6, 16],
      [46, 7, undefined],
      [44, 8, 15],
      [72, 8, undefined],
    ])
  ).toBe(level1Pixels);
});

it('holds quality tier during holdAdaptation, resumes after release, and keeps workload changes intact', () => {
  const quality = createPreviewEffectQuality();
  const displayPixels = 1257 * 707;
  const level1Pixels = Math.floor(displayPixels * 0.75 ** 2);
  const level2Pixels = Math.floor(displayPixels * 0.75 ** 4);
  const heavyKey = 'cut:scene:BowTie:3d,lens';
  const scene = {};
  const scope = {};
  const run = new AbortController();
  let t = 1.5;

  // Enter at level 1 and accumulate two pressured samples (one short of stepping down to level 2).
  for (let i = 0; i < 2; i++) {
    t += 1 / 30;
    const ticket = quality.select({
      scene,
      scope,
      workloadKey: heavyKey,
      initialLevel: 1,
      signal: run.signal,
      resultTime: t,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    });
    expect(ticket.pixelLimit).toBe(level1Pixels);
    ticket.observe(190, { resultTime: t, readyFrames: 0 }, 70);
  }

  // Select a ticket before hold starts; its late feedback arriving during hold must not adapt.
  t += 1 / 30;
  const inFlightBeforeHold = quality.select({
    scene,
    scope,
    workloadKey: heavyKey,
    initialLevel: 1,
    signal: run.signal,
    resultTime: t,
    fps: 30,
    basePixels: displayPixels,
    displayPixels,
  });
  expect(inFlightBeforeHold.pixelLimit).toBe(level1Pixels);
  inFlightBeforeHold.observe(190, { resultTime: t, readyFrames: 0, holdAdaptation: true }, 70);

  // Sustained pressure during hold must keep level 1 (no step-down to level 2).
  for (let i = 0; i < 4; i++) {
    t += 1 / 30;
    const ticket = quality.select({
      scene,
      scope,
      workloadKey: heavyKey,
      initialLevel: 1,
      signal: run.signal,
      resultTime: t,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    });
    expect(ticket.pixelLimit).toBe(level1Pixels);
    ticket.observe(190, { resultTime: t, readyFrames: 0, holdAdaptation: true }, 70);
  }

  // Fast completions during hold must also keep level 1 (no promotion to level 0 and no confirmation).
  for (let i = 0; i < 4; i++) {
    t += 1 / 30;
    const ticket = quality.select({
      scene,
      scope,
      workloadKey: heavyKey,
      initialLevel: 1,
      signal: run.signal,
      resultTime: t,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    });
    expect(ticket.pixelLimit).toBe(level1Pixels);
    ticket.observe(8, { resultTime: t - 4 / 30, readyFrames: 4, holdAdaptation: true }, 6);
  }

  // Real workload or geometry changes during hold are not masked by the held scope.
  expect(
    quality.select({
      scene,
      scope: {},
      workloadKey: 'cut:scene:BowTie:',
      initialLevel: 0,
      signal: run.signal,
      resultTime: t + 1 / 30,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    }).pixelLimit
  ).toBe(displayPixels);
  expect(
    quality.select({
      scene,
      scope: {},
      workloadKey: heavyKey,
      initialLevel: 1,
      signal: run.signal,
      resultTime: t + 1 / 30,
      fps: 30,
      basePixels: 640 * 360,
      displayPixels: 640 * 360,
    }).pixelLimit
  ).toBe(Math.floor(640 * 360 * 0.75 ** 2));

  // Release hold: the existing level 1 stays selected (no restart) and normal adaptation resumes.
  t += 1 / 30;
  const resumed = quality.select({
    scene,
    scope,
    workloadKey: heavyKey,
    initialLevel: 1,
    signal: run.signal,
    resultTime: t,
    fps: 30,
    basePixels: displayPixels,
    displayPixels,
  });
  expect(resumed.pixelLimit).toBe(level1Pixels);
  resumed.observe(190, { resultTime: t, readyFrames: 0, holdAdaptation: false }, 70);

  expect(
    quality.select({
      scene,
      scope,
      workloadKey: heavyKey,
      initialLevel: 1,
      signal: run.signal,
      resultTime: t + 1 / 30,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    }).pixelLimit
  ).toBe(level2Pixels);

  // Ordinary behavior without holdAdaptation remains unchanged.
  const ordinary = createPreviewEffectQuality();
  const ordinaryRun = new AbortController();
  const ordinaryScene = {};
  const ordinaryScope = {};
  let ordinaryTime = 1.5;
  for (let i = 0; i < 3; i++) {
    ordinaryTime += 1 / 30;
    const ticket = ordinary.select({
      scene: ordinaryScene,
      scope: ordinaryScope,
      signal: ordinaryRun.signal,
      resultTime: ordinaryTime,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    });
    expect(ticket.pixelLimit).toBe(displayPixels);
    ticket.observe(190, { resultTime: ordinaryTime, readyFrames: 0 }, 70);
  }
  expect(
    ordinary.select({
      scene: ordinaryScene,
      scope: ordinaryScope,
      signal: ordinaryRun.signal,
      resultTime: ordinaryTime + 1 / 30,
      fps: 30,
      basePixels: displayPixels,
      displayPixels,
    }).pixelLimit
  ).toBe(level1Pixels);
});
