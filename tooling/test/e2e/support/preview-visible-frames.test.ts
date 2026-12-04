import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import type { Locator, Page } from '@playwright/test';
import { expect, it, vi } from 'vitest';
import {
  captureVisiblePreview,
  editedAudioHoldOnScreen,
  measureVisibleDragSteps,
  visibleEffectWindows,
  visiblePlaybackCadence,
} from './preview-visible-frames';

const { PNG } = createRequire(import.meta.url)('playwright-core/lib/utilsBundle') as {
  PNG: { sync: { write(image: { width: number; height: number; data: Buffer }): Buffer } };
};

it('attributes a held drag position to its input only when the material and visible pixels move before release', () => {
  const frames = [
    { timestamp: 87, digest: 'original' },
    { timestamp: 103, digest: 'original' },
    { timestamp: 134, digest: 'first' },
    { timestamp: 157, digest: 'first' },
    { timestamp: 183, digest: 'first' },
    { timestamp: 215, digest: 'first' },
    { timestamp: 252, digest: 'second' },
    { timestamp: 277, digest: 'second' },
    { timestamp: 292, digest: 'second' },
  ];
  const times = [100, 200];
  expect(measureVisibleDragSteps(frames, times, 300, [true, true])).toEqual({
    status: 'failed',
    latencyMs: { count: 2, p50: 34, p95: 52, p99: 52 },
    steps: [
      { position: 1, elapsedMs: 34 },
      { position: 2, elapsedMs: 52 },
    ],
  });
  expect(measureVisibleDragSteps(frames, times, 300, [true, false])).toMatchObject({
    status: 'inconclusive',
    steps: [{ elapsedMs: 34 }, { elapsedMs: null }],
  });
  expect(measureVisibleDragSteps(frames.slice(0, -2), times, 300, [true, true])).toMatchObject({
    status: 'inconclusive',
    steps: [{ elapsedMs: 34 }, { elapsedMs: null }],
  });
});

it.each([true, false])(
  'counts only visible changes and reads the current front after a swap (replacement visible: %s)',
  async (replacementVisible) => {
    const session = Object.assign(new EventEmitter(), {
      send: vi.fn().mockResolvedValue(undefined),
      detach: vi.fn().mockResolvedValue(undefined),
    });
    const page = {
      context: () => ({ newCDPSession: async () => session }),
      evaluate: vi.fn().mockResolvedValueOnce({ width: 20, height: 12 }).mockResolvedValue(0),
    } as unknown as Page;
    const bounds = { x: 2, y: 1, width: 12, height: 10 };
    let playing = true;
    let replaced = false;
    const target = {
      boundingBox: async () => (replaced ? null : bounds),
      evaluateAll: async () => (playing && (!replaced || replacementVisible) ? bounds : null),
      evaluateHandle: async () => ({ evaluate: async () => {}, dispose: async () => {} }),
    } as unknown as Locator;
    const capture = await captureVisiblePreview(page, target);
    const emit = (ms: number, inside: number, outside: number) => {
      const data = Buffer.alloc(20 * 12 * 4, 255);
      data[4 * (5 * 20 + 6)] = inside;
      data[4 * (5 * 20 + 18)] = outside;
      session.emit('Page.screencastFrame', {
        metadata: { timestamp: ms / 1000 },
        sessionId: ms,
        data: PNG.sync.write({ width: 20, height: 12, data }).toString('base64'),
      });
    };
    emit(900, 0, 0);
    emit(1010, 0, 255);
    emit(1020, 128, 255);
    emit(1030, 128, 255);
    emit(1040, 255, 0);
    replaced = true;
    const result = await capture.finish(
      { start: 1000, end: 1050 },
      async () => {
        playing = false;
      },
      { includeFrameDigests: true }
    );
    expect(result).toMatchObject({
      valid: replacementVisible,
      coverage: {
        endBounds: replacementVisible ? bounds : null,
        overflow: false,
        missingTime: false,
      },
      changed: 2,
      captured: 4,
      fps: 40,
      longestGapMs: 20,
      captureTimesMs: [10, 20, 30, 40],
      changeTimesMs: [20, 40],
    });
    const digests = result.frameDigests!;
    expect(digests.map((frame) => frame.timestamp)).toEqual([1010, 1020, 1030, 1040]);
    expect(digests[1]!.digest).toBe(digests[2]!.digest);
    expect(digests[2]!.digest).not.toBe(digests[3]!.digest);
    expect(playing).toBe(false);
    await capture.dispose();
    expect(session.detach).toHaveBeenCalledOnce();
  }
);

it('fails a confirmed visible freeze and leaves an unsampled interval inconclusive', () => {
  const captureTimesMs = Array.from({ length: 121 }, (_, i) => (i * 1000) / 60);
  const changeTimesMs = captureTimesMs.filter((_, i) => i % 2 === 0);
  const capture = { valid: true, durationMs: 2000, captureTimesMs, changeTimesMs };
  const clock = [
    { time: 0, elapsedMs: 0 },
    { time: 2, elapsedMs: 2000 },
  ];
  const evaluate = (input: typeof capture) =>
    visiblePlaybackCadence(
      input,
      visibleEffectWindows(input, clock, [{ name: 'click', start: 0.9, end: 1.1 }]),
      30
    );
  expect(evaluate(capture)).toMatchObject({ status: 'passed' });
  const frozen = changeTimesMs.filter((time) => time < 800 || time > 1200);
  expect(evaluate({ ...capture, changeTimesMs: frozen })).toMatchObject({
    status: 'failed',
    intervals: expect.arrayContaining([
      expect.objectContaining({ name: 'click', status: 'failed' }),
    ]),
  });
  expect(
    evaluate({
      ...capture,
      changeTimesMs: frozen,
      captureTimesMs: captureTimesMs.filter((time) => time < 800 || time > 1200),
    })
  ).toMatchObject({ status: 'inconclusive' });
});

it('distinguishes a missed capture from a confirmed 50 ms hold', () => {
  const atRefresh = (refresh: number) => (refresh * 1000) / 60;
  const durationMs = atRefresh(30);
  const captureTimesMs = Array.from({ length: 31 }, (_, refresh) => atRefresh(refresh));
  const changeTimesMs = [0, 3, 4, 6, 8, 10, 12, 14, 17, 18, 20, 22, 24, 26, 28, 30].map(atRefresh);
  const capture = { valid: true, durationMs, captureTimesMs, changeTimesMs };
  const withoutTwoRefreshes = {
    ...capture,
    captureTimesMs: captureTimesMs.filter(
      (time) => time !== atRefresh(2) && time !== atRefresh(16)
    ),
  };

  expect(visiblePlaybackCadence(capture, [], 30)).toMatchObject({
    status: 'failed',
    intervals: [{ name: 'full', enoughChanges: true, p95WithinLimit: false }],
  });
  expect(visiblePlaybackCadence(withoutTwoRefreshes, [], 30)).toMatchObject({
    status: 'inconclusive',
    intervals: [{ name: 'full', enoughChanges: true, p95WithinLimit: false }],
  });
});

it('measures a complete 30 seconds after the first visible frame and preserves a later stall', () => {
  const start = 300;
  const end = start + 30000;
  const captureTimesMs = Array.from({ length: 1861 }, (_, index) => (index * 1000) / 60);
  const changeTimesMs = captureTimesMs.filter(
    (time, index) => index % 2 === 0 && time >= start && time <= end
  );
  const input = { valid: true, durationMs: 31000, captureTimesMs, changeTimesMs };
  const measure = (capture: typeof input, interval: { start: number; end: number } | null) =>
    visiblePlaybackCadence(capture, [], 30, undefined, interval);
  expect(visiblePlaybackCadence(input, [], 30).status).toBe('failed');
  expect(measure(input, { start, end })).toMatchObject({
    status: 'passed',
    motionWindow: { elapsedStartMs: start, elapsedEndMs: end, changed: 900, fps: 30 },
  });
  expect(measure(input, null)).toMatchObject({
    status: 'inconclusive',
    motionWindow: null,
  });
  expect(
    measure(
      {
        ...input,
        changeTimesMs: [...changeTimesMs.filter((time) => time < end), end + 500],
      },
      { start, end }
    ).status
  ).toBe('passed');
  expect(measure({ ...input, durationMs: end - 1 }, { start, end }).status).toBe('inconclusive');
  expect(
    measure(
      {
        ...input,
        changeTimesMs: changeTimesMs.filter((time) => time < 8000 || time > 8250),
      },
      { start, end }
    ).status
  ).toBe('failed');
});

it('locates an effect in result time and preserves a stall that crosses the short event', () => {
  const clock = [
    { time: 7.5, elapsedMs: 200 },
    { time: 8, elapsedMs: 700 },
    { time: 8.5, elapsedMs: 1200 },
    { time: 9, elapsedMs: 1700 },
  ];
  const capture = {
    durationMs: 1900,
    changeTimesMs: [185, 685, 690, 710, 880, 910, 990, 1205, 1510],
    captureTimesMs: [
      185, 685, 690, 710, 740, 770, 800, 830, 860, 880, 910, 930, 960, 990, 1205, 1510,
    ],
  };
  const windows = visibleEffectWindows(capture, clock, [
    { name: 'click', start: 8.02, end: 8.19 },
    { name: 'missed', start: 8.31, end: 8.48 },
    { name: 'after-stop', start: 9, end: 12 },
  ]);
  expect(windows[0]).toMatchObject({
    name: 'click',
    measured: true,
    changed: 1,
    longestGap: { startMs: 710, endMs: 880, durationMs: 170, capturesInside: 5 },
    longestCaptureGapMs: 30,
  });
  expect(windows[1]).toMatchObject({
    measured: true,
    longestCaptureGapMs: 215,
    longestGap: { durationMs: 215, capturesInside: 0 },
  });
  expect(windows[2]).toMatchObject({ measured: false });
});

it('anchors each hold edge to the corresponding optical flash in the measured window', () => {
  const clock = [
    { time: 18, elapsedMs: 200 },
    { time: 21, elapsedMs: 3200 },
  ];
  const absoluteStart = 9000;
  const flashes = [100, 689, 1710, 2725, 3850].map((time) => absoluteStart + time);
  expect(editedAudioHoldOnScreen(clock, flashes, absoluteStart, 30)).toEqual({
    startMs: 1189,
    endMs: 2225 + 1000 / 30,
  });
  expect(editedAudioHoldOnScreen(clock, flashes.slice(0, 3), absoluteStart, 30)).toBeNull();
  expect(editedAudioHoldOnScreen(clock.slice(1), flashes, absoluteStart, 30)).toBeNull();
});

it('measures the authored duration separately from motion and still fails a stall on either side', () => {
  const rate = 30,
    period = 1000 / rate,
    durationMs = 4000;
  const captureTimesMs = Array.from({ length: 241 }, (_, i) => (i * period) / 2);
  const moving = captureTimesMs.filter((_, i) => i % 2 === 0);
  const still = { startMs: 1000, endMs: 2000 + period };
  const changeTimesMs = moving.filter(
    (time) => time <= still.startMs + 0.001 || time >= still.endMs - 0.001
  );
  const capture = { valid: true, durationMs, captureTimesMs, changeTimesMs };
  const clock = [
    { time: 0, elapsedMs: 0 },
    { time: 4, elapsedMs: durationMs },
  ];
  const evaluate = (input: typeof capture) =>
    visiblePlaybackCadence(
      input,
      visibleEffectWindows(input, clock, [{ name: 'entry', start: 0.75, end: 1.25 }]),
      rate,
      still
    );
  expect(evaluate(capture)).toMatchObject({ status: 'passed', authoredHold: { status: 'passed' } });
  expect(visiblePlaybackCadence(capture, [], rate).status).toBe('failed');
  expect(evaluate({ ...capture, changeTimesMs: moving })).toMatchObject({
    status: 'failed',
    authoredHold: { status: 'failed' },
  });
  expect(
    evaluate({ ...capture, changeTimesMs: changeTimesMs.filter((t) => t < 1990 || t > 2200) })
  ).toMatchObject({ status: 'failed', authoredHold: { status: 'failed' } });
  const longByTwoFrames = moving.filter(
    (time) => time <= still.startMs - period + 0.001 || time >= still.endMs + period - 0.001
  );
  expect(evaluate({ ...capture, changeTimesMs: longByTwoFrames })).toMatchObject({
    status: 'failed',
    authoredHold: { status: 'failed' },
  });
  expect(
    evaluate({ ...capture, changeTimesMs: changeTimesMs.filter((t) => t < 2800 || t > 3100) })
  ).toMatchObject({ status: 'failed', authoredHold: { status: 'passed' } });
  expect(
    evaluate({ ...capture, captureTimesMs: captureTimesMs.filter((t) => t < 1150 || t > 1750) })
  ).toMatchObject({ status: 'inconclusive', authoredHold: { status: 'inconclusive' } });
});
