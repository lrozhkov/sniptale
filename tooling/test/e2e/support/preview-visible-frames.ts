import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import type { Locator, Page } from '@playwright/test';
import { performancePercentiles } from './preview-performance-report';
import { gpuPreviewShader } from '../../../../apps/extension/src/features/video/composition/canvas/gpu-preview-shaders';

// Use the lossless image reader shipped with the pinned Playwright screenshot implementation.
const { PNG } = createRequire(import.meta.url)('playwright-core/lib/utilsBundle') as {
  PNG: { sync: { read(bytes: Buffer): { width: number; height: number; data: Buffer } } };
};
type Frame = { timestamp: number; bytes: Buffer };
type Window = { start: number; end: number };
type FrameDigest = { timestamp: number; digest: string };

type GraphicsEvent = { now: number; kind: 'device-lost' | 'uncaptured-error'; reason: string };
declare global {
  interface Window {
    sniptaleTestPreviewGraphics?: {
      context(canvas: HTMLCanvasElement): string | undefined;
      events: readonly GraphicsEvent[];
    };
  }
}

export interface PreviewEffectWindow {
  name: string;
  start: number;
  end: number;
}

type CaptureTiming = {
  durationMs: number;
  changeTimesMs: readonly number[];
  captureTimesMs: readonly number[];
};
type ResultClock = readonly { time: number; elapsedMs: number }[];
type HoldInterval = { startMs: number; endMs: number };

/** Use the settled pixels of each held position to attribute the first visible frame to its input. */
export function measureVisibleDragSteps(
  frames: readonly FrameDigest[],
  inputs: readonly number[],
  releasedAt: number,
  materialChanged: readonly boolean[]
) {
  let previous = frames.findLast((frame) => frame.timestamp < (inputs[0] ?? releasedAt))?.digest;
  const steps = inputs.map((time, index) => {
    const end = inputs[index + 1] ?? releasedAt;
    const interval = frames.filter((frame) => frame.timestamp >= time && frame.timestamp < end);
    const tail = interval.filter((frame) => frame.timestamp >= end - 65);
    const settled = tail[0]?.digest;
    const positionIsVisible =
      previous !== undefined &&
      settled !== undefined &&
      settled !== previous &&
      tail.length >= 2 &&
      tail.at(-1)!.timestamp - tail[0]!.timestamp >= 12 &&
      tail.every((frame) => frame.digest === settled);
    previous = tail.at(-1)?.digest;
    const presented =
      positionIsVisible && materialChanged[index]
        ? interval.find((frame) => frame.digest === settled)
        : undefined;
    return { position: index + 1, elapsedMs: presented ? presented.timestamp - time : null };
  });
  const latencyMs = performancePercentiles(steps.flatMap((step) => step.elapsedMs ?? []));
  const status =
    !steps.length || latencyMs.count !== steps.length || steps.length !== materialChanged.length
      ? 'inconclusive'
      : latencyMs.p95! <= 50
        ? 'passed'
        : 'failed';
  return { status, latencyMs, steps };
}

function elapsedAt(clock: ResultClock, time: number) {
  const next = clock.findIndex((sample) => sample.time >= time);
  if (next < 0) return null;
  const right = clock[next]!;
  if (right.time === time) return right.elapsedMs;
  const left = clock[next - 1];
  if (!left) return null;
  return (
    left.elapsedMs +
    ((right.elapsedMs - left.elapsedMs) * (time - left.time)) / (right.time - left.time)
  );
}

/** Place the edited audio fixture's static interval between two independently observed source flashes. */
export function editedAudioHoldOnScreen(
  clock: ResultClock,
  flashes: readonly number[],
  windowStart: number,
  fps: number
) {
  const first = elapsedAt(clock, 18.5),
    last = elapsedAt(clock, 20.5);
  if (first === null || last === null) return null;
  function nearest(elapsed: number) {
    let best: number | undefined;
    for (const stamp of flashes) {
      const observed = stamp - windowStart;
      if (
        Math.abs(observed - elapsed) < 225 &&
        (best === undefined || Math.abs(observed - elapsed) < Math.abs(best - elapsed))
      )
        best = observed;
    }
    return best;
  }
  const before = nearest(first),
    after = nearest(last);
  if (before === undefined || after === undefined || before >= after) return null;
  // Result 19.0 holds source 23.5. Result 20.0 resumes on that same frame.
  return { startMs: before + 500, endMs: after - 500 + 1000 / fps };
}

function measureVisibleInterval(capture: CaptureTiming, start: number, end: number) {
  function overlappingIntervals(times: readonly number[]) {
    const result: { startMs: number; endMs: number; durationMs: number }[] = [];
    let prior = 0;
    for (const current of [...times, capture.durationMs]) {
      if (current > start && prior < end && current > prior)
        result.push({ startMs: prior, endMs: current, durationMs: current - prior });
      if (current >= end) break;
      prior = current;
    }
    return result;
  }
  const intervals = overlappingIntervals(capture.changeTimesMs);
  const captures = overlappingIntervals(capture.captureTimesMs);
  const longest = intervals.reduce((a, b) => (a.durationMs >= b.durationMs ? a : b));
  const inWindow = (t: number) => t >= start && t < end;
  const changed = capture.changeTimesMs.filter(inWindow).length;
  return {
    elapsedStartMs: start,
    elapsedEndMs: end,
    changed,
    captured: capture.captureTimesMs.filter(inWindow).length,
    fps: (changed * 1000) / (end - start),
    intervalsMs: performancePercentiles(intervals.map((gap) => gap.durationMs)),
    longestGap: {
      ...longest,
      capturesInside: capture.captureTimesMs.filter((t) => t > longest.startMs && t < longest.endMs)
        .length,
    },
    longestCaptureGapMs: Math.max(...captures.map((gap) => gap.durationMs)),
  };
}

function measureMotionWindow(capture: CaptureTiming, start: number, end: number) {
  return measureVisibleInterval(
    {
      durationMs: end,
      changeTimesMs: capture.changeTimesMs.filter((time) => time <= end),
      captureTimesMs: capture.captureTimesMs.filter((time) => time <= end),
    },
    start,
    end
  );
}

/** Locate real compositor samples on the edited timeline, including the two edges of a short event. */
export function visibleEffectWindows(
  capture: CaptureTiming,
  clock: ResultClock,
  windows: readonly PreviewEffectWindow[]
) {
  const monotonic = clock.every(
    (sample, index) =>
      Number.isFinite(sample.time) &&
      Number.isFinite(sample.elapsedMs) &&
      (!index ||
        (sample.time >= clock[index - 1]!.time && sample.elapsedMs >= clock[index - 1]!.elapsedMs))
  );
  return windows.map((window) => {
    const start = elapsedAt(clock, window.start),
      end = elapsedAt(clock, window.end);
    if (
      !monotonic ||
      start === null ||
      end === null ||
      start < 0 ||
      end > capture.durationMs ||
      end <= start
    )
      return { ...window, measured: false as const };
    return { ...window, measured: true as const, ...measureVisibleInterval(capture, start, end) };
  });
}

function measureAuthoredHold(
  capture: CaptureTiming,
  expected: HoldInterval | null,
  frameMs: number,
  captureLimit: number
) {
  if (!expected) return { status: 'inconclusive' as const };
  const middle = (expected.startMs + expected.endMs) / 2;
  const next = capture.changeTimesMs.findIndex((time) => time > middle);
  const startMs = (next < 0 ? capture.changeTimesMs.at(-1) : capture.changeTimesMs[next - 1]) ?? 0;
  const endMs = capture.changeTimesMs[next] ?? capture.durationMs;
  const observed = measureVisibleInterval(
    capture,
    expected.startMs - frameMs,
    expected.endMs + frameMs
  );
  const startErrorMs = startMs - expected.startMs,
    endErrorMs = endMs - expected.endMs;
  const durationErrorMs = endErrorMs - startErrorMs;
  // The reference PTS in this WebM are rounded to the nearest millisecond.
  const toleranceMs = frameMs + 0.5;
  const inPhase =
    Math.max(Math.abs(startErrorMs), Math.abs(endErrorMs), Math.abs(durationErrorMs)) <=
    toleranceMs;
  const status =
    observed.longestCaptureGapMs > captureLimit
      ? ('inconclusive' as const)
      : inPhase
        ? ('passed' as const)
        : ('failed' as const);
  return {
    status,
    expected,
    startMs,
    endMs,
    startErrorMs,
    endErrorMs,
    durationErrorMs,
    toleranceMs,
  };
}

/** Keep raw optical timings. Score motion across a static interval only after both hold edges have been verified. */
export function visiblePlaybackCadence(
  capture: CaptureTiming & { valid: boolean },
  windows: ReturnType<typeof visibleEffectWindows>,
  rate: 30 | 60,
  expectedHold?: HoldInterval | null,
  motionWindow?: Window | null
) {
  const minimumFps = rate === 60 ? 58 : 29;
  const maximumP95Ms = rate === 60 ? 25 : 41.7;
  const maximumGapMs = 100;
  // The 60 Hz witness must distinguish successive refreshes at either playback rate.
  const maximumSampleGapMs = 25;
  const authoredHold =
    expectedHold === undefined || !(capture.durationMs > 0)
      ? undefined
      : measureAuthoredHold(capture, expectedHold, 1000 / rate, maximumP95Ms);
  function motionTime(time: number) {
    if (authoredHold?.status !== 'passed' || time <= authoredHold.startMs) return time;
    const { startMs, endMs } = authoredHold;
    const frameMs = 1000 / rate;
    if (time >= endMs) return time - (endMs - startMs) + frameMs;
    return startMs + (frameMs * (time - startMs)) / (endMs - startMs);
  }
  const motion =
    authoredHold?.status === 'passed'
      ? {
          durationMs: motionTime(capture.durationMs),
          changeTimesMs: capture.changeTimesMs.map(motionTime),
          captureTimesMs: capture.captureTimesMs.map(motionTime),
        }
      : capture;
  function classify(name: string, interval: ReturnType<typeof measureVisibleInterval>) {
    const duration = interval.elapsedEndMs - interval.elapsedStartMs;
    // At either end a partial source period can move one change outside a short observation.
    const enoughChanges =
      duration < 1000
        ? interval.changed >= Math.floor((minimumFps * duration) / 1000)
        : interval.fps >= minimumFps;
    const steady = interval.intervalsMs.p95 !== null && interval.intervalsMs.p95 <= maximumP95Ms;
    const gap = interval.longestGap;
    const sampled = interval.longestCaptureGapMs <= maximumSampleGapMs;
    let longestConfirmedHoldMs = 0;
    let previous: number | undefined,
      first = 0;
    for (const time of motion.captureTimesMs) {
      if (time < gap.startMs || time >= gap.endMs) continue;
      if (previous === undefined || time - previous > maximumSampleGapMs) first = time;
      longestConfirmedHoldMs = Math.max(longestConfirmedHoldMs, time - first);
      previous = time;
    }
    const status = !capture.valid
      ? 'inconclusive'
      : longestConfirmedHoldMs > maximumGapMs
        ? 'failed'
        : enoughChanges && steady && gap.durationMs <= maximumGapMs
          ? 'passed'
          : sampled
            ? 'failed'
            : 'inconclusive';
    return { name, status, longestConfirmedHoldMs, enoughChanges, p95WithinLimit: steady };
  }
  if (!(capture.durationMs > 0))
    return { status: 'inconclusive', minimumFps, maximumP95Ms, maximumGapMs, intervals: [] };
  const rawWindow =
    motionWindow === undefined ? { start: 0, end: capture.durationMs } : motionWindow;
  const completeWindow =
    rawWindow &&
    rawWindow.start >= 0 &&
    rawWindow.end <= capture.durationMs &&
    rawWindow.end > rawWindow.start
      ? rawWindow
      : null;
  const full = completeWindow
    ? measureMotionWindow(motion, motionTime(completeWindow.start), motionTime(completeWindow.end))
    : null;
  const intervals = [
    full ? classify('full', full) : { name: 'full', status: 'unmeasured' as const },
    ...windows.map((w) =>
      w.measured
        ? classify(
            w.name,
            motion === capture
              ? w
              : measureVisibleInterval(
                  motion,
                  motionTime(w.elapsedStartMs),
                  motionTime(w.elapsedEndMs)
                )
          )
        : { name: w.name, status: 'unmeasured' }
    ),
  ];
  const otherFailure = windows.some(
    (w, index) =>
      w.measured &&
      expectedHold &&
      (w.elapsedEndMs < expectedHold.startMs || w.elapsedStartMs > expectedHold.endMs) &&
      intervals[index + 1]?.status === 'failed'
  );
  const status =
    authoredHold?.status === 'inconclusive' && !otherFailure
      ? 'inconclusive'
      : authoredHold?.status === 'failed' || intervals.some((result) => result.status === 'failed')
        ? 'failed'
        : intervals.every((result) => result.status === 'passed')
          ? 'passed'
          : 'inconclusive';
  return {
    status,
    minimumFps,
    maximumP95Ms,
    maximumGapMs,
    intervals,
    ...(motionWindow !== undefined
      ? {
          motionWindow:
            completeWindow && motion !== capture
              ? measureMotionWindow(capture, completeWindow.start, completeWindow.end)
              : full,
        }
      : {}),
    ...(authoredHold ? { authoredHold } : {}),
  };
}

/** Observe actual canvas contexts, device loss and encoding of the production border pipeline. */
export async function witnessPreviewGraphics(page: Page) {
  await page.addInitScript(
    (code) => {
      if (window !== window.top) return;
      const firstFront = () => {
        if (Object.hasOwn(window, 'sniptaleTestFirstPreviewMs')) return;
        Object.defineProperty(window, 'sniptaleTestFirstPreviewMs', { value: performance.now() });
        observer.disconnect();
        document.removeEventListener('sniptale-preview-frame', firstFront, true);
      };
      const observer = new MutationObserver(() => {
        if (
          document.querySelector(
            '[data-ui="gallery.videoReview.manualPreview"] canvas[data-preview-front="true"]'
          )
        )
          firstFront();
      });
      observer.observe(document, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['data-preview-front'],
      });
      document.addEventListener('sniptale-preview-frame', firstFront, true);
      const contexts = new WeakMap<HTMLCanvasElement, string>();
      const events: GraphicsEvent[] = [];
      const context = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (
        this: HTMLCanvasElement,
        ...args: Parameters<typeof context>
      ) {
        const result = Reflect.apply(context, this, args);
        if (result) contexts.set(this, args[0]);
        return result;
      } as typeof context;
      window.sniptaleTestPreviewGraphics = { context: (canvas) => contexts.get(canvas), events };
      if (typeof GPUDevice === 'undefined') return;
      const devices = new WeakSet<GPUDevice>();
      const record = (kind: GraphicsEvent['kind'], reason: string) => {
        if (events.length < 64) events.push({ now: performance.now(), kind, reason });
      };
      const modules = new WeakSet<GPUShaderModule>(),
        pipelines = new WeakSet<GPURenderPipeline>();
      let draws = 0;
      const createModule = GPUDevice.prototype.createShaderModule;
      GPUDevice.prototype.createShaderModule = function (descriptor) {
        if (!devices.has(this)) {
          devices.add(this);
          this.addEventListener('uncapturederror', (event) =>
            record('uncaptured-error', event.error.constructor.name)
          );
          void this.lost.then((info) => record('device-lost', info.reason));
        }
        const module = createModule.call(this, descriptor);
        if (descriptor.code === code) modules.add(module);
        return module;
      };
      const createPipeline = GPUDevice.prototype.createRenderPipelineAsync;
      GPUDevice.prototype.createRenderPipelineAsync = async function (descriptor) {
        const pipeline = await createPipeline.call(this, descriptor);
        if (descriptor.fragment && modules.has(descriptor.fragment.module)) pipelines.add(pipeline);
        return pipeline;
      };
      const setPipeline = GPURenderPassEncoder.prototype.setPipeline;
      GPURenderPassEncoder.prototype.setPipeline = function (pipeline) {
        if (pipelines.has(pipeline)) draws++;
        setPipeline.call(this, pipeline);
      };
      Object.defineProperty(window, 'sniptaleTestPreparedBorderDraws', { get: () => draws });
    },
    gpuPreviewShader(false, false, false, { clip: false, tint: false, border: true })
  );
}

// Gallery rotates front canvases. Resolve the matching element and its bounds in one browser task.
function visibleBounds(target: Locator) {
  return target.evaluateAll(([front]) => {
    if (!front?.isConnected || !front.checkVisibility()) return null;
    const { x, y, width, height } = front.getBoundingClientRect();
    return width > 0 && height > 0 ? { x, y, width, height } : null;
  });
}

/** Observe the browser compositor. Decode the captures only after the timing window closes. */
export async function captureVisiblePreview(
  page: Page,
  target: Locator,
  flashSource?: { width: number; height: number }
) {
  const bounds = await visibleBounds(target);
  const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  if (!bounds || bounds.width <= 0 || bounds.height <= 0)
    throw new Error('Cannot observe an invisible preview');
  const borderDraws = () =>
    page.evaluate(() => Number(Reflect.get(window, 'sniptaleTestPreparedBorderDraws') ?? 0));
  const initialDraws = await borderDraws();
  const frames: Frame[] = [];
  let bytes = 0,
    overflow = false,
    missingTime = false,
    stopped = false;
  // Keep the entire tab changing at display cadence. Chromium's capture sampler can
  // otherwise suppress whole-tab events even while the preview front keeps advancing.
  const marker = await target.evaluateHandle((surface) => {
    const node = document.createElement('div');
    const pixel = Math.max(innerWidth / 384, innerHeight / 256, 1);
    Object.assign(node.style, {
      position: 'fixed',
      left: '0',
      top: '0',
      width: `${3 * pixel}px`,
      height: `${pixel}px`,
      background: '#ffffff',
      zIndex: '2147483647',
      pointerEvents: 'none',
      willChange: 'transform, opacity',
    });
    (
      document.fullscreenElement ??
      surface.closest('dialog:modal') ??
      document.documentElement
    ).append(node);
    node.animate(
      [
        { transform: 'translateX(0)', opacity: 1 },
        { transform: 'translateX(160px)', opacity: 0.15 },
      ],
      { duration: 450, iterations: Infinity, direction: 'alternate' }
    );
    let playTime: number | null = null;
    const play = () => {
      playTime = performance.timeOrigin + performance.now();
    };
    document.addEventListener('click', play, { capture: true, once: true });
    return {
      get playTime() {
        return playTime;
      },
      remove() {
        node.remove();
        document.removeEventListener('click', play, true);
      },
    };
  });
  const removeMarker = async () => {
    try {
      await marker.evaluate((control) => control.remove());
    } finally {
      await marker.dispose();
    }
  };
  const session = await page
    .context()
    .newCDPSession(page)
    .catch(async (error: unknown) => {
      await removeMarker();
      throw error;
    });
  session.on('Page.screencastFrame', (frame) => {
    void session.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(() => {});
    if (stopped || overflow) return;
    if (frame.metadata.timestamp === undefined) {
      missingTime = true;
      return;
    }
    const data = Buffer.from(frame.data, 'base64');
    bytes += data.length;
    if (bytes > 192 * 1024 * 1024 || frames.length >= 5_000) {
      overflow = true;
      return;
    }
    frames.push({ timestamp: frame.metadata.timestamp * 1000, bytes: data });
  });
  const dispose = async () => {
    if (stopped) return;
    stopped = true;
    try {
      await session.send('Page.stopScreencast');
    } finally {
      try {
        await session.detach();
      } finally {
        await removeMarker();
      }
    }
  };
  try {
    await session.send('Page.startScreencast', {
      format: 'png',
      maxWidth: 384,
      maxHeight: 256,
      everyNthFrame: 1,
    });
  } catch (error) {
    await dispose().catch(() => undefined);
    throw error;
  }
  return {
    dispose,
    get received() {
      return frames.length;
    },
    async finish(
      window: Window,
      afterCapture?: () => Promise<void>,
      options?: { includeFrameDigests?: true }
    ) {
      const endBounds = await visibleBounds(target);
      const playTime = await marker.evaluate((control) => control.playTime);
      await dispose();
      await afterCapture?.();
      // The toolbar, timecode and timeline are outside the crop. A front-buffer swap
      // with identical preview pixels must produce an identical digest.
      const captured = frames.filter(
        (frame) => frame.timestamp >= window.start && frame.timestamp <= window.end
      );
      const changes: number[] = [];
      const frameDigests: FrameDigest[] = [];
      let previous: string | null = null;
      let firstMotionMs: number | null = null;
      const from = Math.min(window.start, playTime ?? window.start);
      const prior = frames.findLast((frame) => frame.timestamp < from);
      const observed = frames.filter(
        (frame) => frame.timestamp >= from && frame.timestamp <= window.end
      );
      const flashesMs: number[] = [];
      let wasWhite: boolean | undefined;
      for (const frame of prior ? [prior, ...observed] : observed) {
        const image = PNG.sync.read(frame.bytes);
        const sx = image.width / viewport.width,
          sy = image.height / viewport.height;
        const x = Math.max(0, Math.ceil(bounds.x * sx) + 2),
          y = Math.max(0, Math.ceil(bounds.y * sy) + 2);
        const right = Math.min(image.width, Math.floor((bounds.x + bounds.width) * sx) - 2);
        const bottom = Math.min(image.height, Math.floor((bounds.y + bounds.height) * sy) - 2);
        if (right <= x || bottom <= y)
          throw new Error('Preview crop is outside the visible viewport');
        if (flashSource) {
          // The source has a white 120x120 square on every whole second.
          let white = 0;
          for (const sourceY of [30, 60, 90])
            for (const sourceX of [30, 60, 90]) {
              const px = Math.floor((bounds.x + (bounds.width * sourceX) / flashSource.width) * sx);
              const py = Math.floor(
                (bounds.y + (bounds.height * sourceY) / flashSource.height) * sy
              );
              const offset = (py * image.width + px) * 4;
              if ([0, 1, 2].every((c) => image.data[offset + c]! >= 215)) white++;
            }
          const lit = white >= 8;
          if (lit && wasWhite === false) flashesMs.push(frame.timestamp);
          wasWhite = lit;
        }
        const hash = createHash('sha256');
        for (let row = y; row < bottom; row++) {
          hash.update(
            image.data.subarray(4 * (row * image.width + x), 4 * (row * image.width + right))
          );
        }
        const digest = hash.digest('hex');
        if (options?.includeFrameDigests && frame.timestamp >= window.start)
          frameDigests.push({ timestamp: frame.timestamp, digest });
        if (previous !== null && previous !== digest) {
          if (frame.timestamp >= window.start) changes.push(frame.timestamp - window.start);
          if (firstMotionMs === null && playTime != null && frame.timestamp >= playTime)
            firstMotionMs = frame.timestamp - playTime;
        }
        previous = digest;
      }
      const duration = window.end - window.start;
      const intervals = changes.slice(1).map((value, index) => value - changes[index]!);
      const captureIntervals = captured
        .slice(1)
        .map((frame, i) => frame.timestamp - captured[i]!.timestamp);
      const stableBounds =
        endBounds &&
        (['x', 'y', 'width', 'height'] as const).every(
          (key) => Math.abs(endBounds[key] - bounds[key]) <= 1
        );
      return {
        valid: duration > 0 && !!stableBounds && !overflow && !missingTime && captured.length >= 2,
        coverage: { endBounds, bytes, overflow, missingTime },
        captured: captured.length,
        changed: changes.length,
        durationMs: duration,
        fps: duration > 0 ? (1000 * changes.length) / duration : null,
        intervalsMs: performancePercentiles(intervals),
        captureIntervalsMs: performancePercentiles(captureIntervals),
        longestCaptureGapMs: captureIntervals.length ? Math.max(...captureIntervals) : null,
        playToFirstVisibleChangeMs: firstMotionMs,
        firstChangeOffsetMs:
          firstMotionMs !== null && playTime !== null
            ? playTime + firstMotionMs - window.start
            : null,
        navigationToFirstPreviewMs: await page.evaluate(() => {
          const elapsed: unknown = Reflect.get(window, 'sniptaleTestFirstPreviewMs');
          return typeof elapsed === 'number' ? elapsed : null;
        }),
        longestGapMs: Math.max(
          changes[0] ?? duration,
          ...intervals,
          duration - (changes.at(-1) ?? 0)
        ),
        captureTimesMs: captured.map((frame) => frame.timestamp - window.start),
        changeTimesMs: changes,
        ...(options?.includeFrameDigests ? { frameDigests } : {}),
        ...(flashSource ? { flashesMs } : {}),
        bounds,
        viewport,
        preparedBorderDraws: (await borderDraws()) - initialDraws,
      };
    },
  };
}
