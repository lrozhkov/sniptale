import { createReviewPreviewFrameExecution } from './preview-frame-execution';
import type {
  PreviewPerformanceObserver,
  PreviewPerformanceOutcome,
} from './preview-performance-observation';

/** Signals that an admitted presentation frame became obsolete before drawing. */
export class ReviewObsoletePresentation extends DOMException {
  constructor(message = 'Presentation frame became obsolete before draw.') {
    super(message, 'AbortError');
  }
}

/** A scheduler-owned value. Publication must copy or independently retain its front frame. */
interface ReviewPresentationLease<T> {
  value: T;
  release(): void;
}

/** Media sampling is complete; remaining required inputs must settle before render. */
export interface ReviewPresentationCaptureLease<T> extends ReviewPresentationLease<T> {
  ready?: Promise<void>;
}

async function waitForCaptureInputs(ready: Promise<void>, signal: AbortSignal) {
  const cancelled = Promise.withResolvers<void>();
  const abort = () => cancelled.reject(signal.reason);
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) abort();
  try {
    await Promise.race([ready, cancelled.promise]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

/** Generation binds the immutable scene, source, seek and presentation settings. */
export interface ReviewPresentationState<Scene> {
  scene: Scene;
  generation: string;
  visible: boolean;
  playing: boolean;
  /** Prepare one playing-quality output while transport still holds its result clock. */
  priming?: boolean;
  interacting: boolean;
  frameRate: number | null;
  detailedPaused: boolean;
  pausedTime: number;
}

/** Scene time is sampled after preparation, separately from captured media timestamps. */
interface ReviewPresentationRequest<Scene> {
  scene: Scene;
  generation: string;
  quality: 'selected' | 'detailed';
  time: number;
  deadlineSlots?: 3 | 4;
  /** Observation receipt bound to the recording that admitted this request. */
  performanceObserver?: PreviewPerformanceObserver;
}

type ReviewPresentationTickPhase = 'after-paint' | 'prepared-playing-frame';
/** The result clock remains continuous across preparation spans within one transport revision. */
type DisplayClock = {
  epoch: number;
  mapRevision: number;
  time: number;
  fps: number;
  /** Optional independent display publication cadence (Hz) when separated from preparation cadence. */
  displayFps?: number;
};
const PRESENTATION_CLOCK_TOLERANCE_MS = 0.1;

/** Bound queued offscreen surfaces and their visible front to one common raster budget. */
export function resolveBufferedSurfaceCapacity(
  backing: { width: number; height: number },
  maximumPending: number
): number {
  const pixels = backing.width * backing.height;
  if (
    !Number.isSafeInteger(pixels) ||
    backing.width <= 0 ||
    backing.height <= 0 ||
    !Number.isSafeInteger(maximumPending) ||
    maximumPending < 1
  )
    return 0;
  const bytesPerSurface = pixels * 8;
  const budget = 128 * 1024 * 1024;
  return Math.max(0, Math.min(maximumPending, Math.floor(budget / bytesPerSurface) - 1));
}

/** Predict the physical display time and its admissible late edge. Audio transport stays at the output device. */
export function createReviewDisplayCadence() {
  let anchor:
    | { epoch: number; mapRevision: number; fps: number; refresh: number; audio: number }
    | undefined;
  let previousRefresh: number | undefined;
  const intervals: number[] = [];
  return (clock: DisplayClock, refresh: number, now: number) => {
    const { fps } = clock;
    const elapsed = refresh - (previousRefresh ?? refresh);
    previousRefresh = refresh;
    if (elapsed < 0 || elapsed > 100) {
      intervals.length = 0;
      anchor = undefined;
    } else if (elapsed > 0) {
      if (intervals.length === 5) intervals.shift();
      intervals.push(elapsed);
    }
    const callbackDelay = Math.max(0, now - refresh) / 1000;
    const atRefresh = clock.time - callbackDelay;
    if (
      !anchor ||
      anchor.epoch !== clock.epoch ||
      anchor.mapRevision !== clock.mapRevision ||
      anchor.fps !== fps ||
      Math.abs(atRefresh - anchor.audio - (refresh - anchor.refresh) / 1000) > 1 / fps
    ) {
      anchor = {
        epoch: clock.epoch,
        mapRevision: clock.mapRevision,
        fps,
        refresh,
        audio: atRefresh,
      };
    }
    // On the composed path the front reached the screen two to three refreshes after rAF.
    // Use their midpoint and the observed refresh rate. A single missed refresh must not double the horizon.
    const period =
      intervals.length >= 3
        ? intervals.toSorted((a, b) => a - b)[Math.floor(intervals.length / 2)]! / 1000
        : 0;
    // A delayed callback cannot present to the refreshes that elapsed before it started.
    // Advance on the measured display grid, keeping only its remaining fractional delay.
    const missed = period ? Math.floor(callbackDelay / period) : 0;
    const displayRefresh = refresh + missed * period * 1000;
    const remainingDelay = callbackDelay - missed * period;
    const projected = anchor.audio + (displayRefresh - anchor.refresh) / 1000;
    const lead = Math.min(2.5 * period, 3 / fps);
    const upperBound = clock.time + Math.max(0, Math.min(3 * period, 3 / fps) - remainingDelay);
    // Rounding in the anchor and current clock observations can accumulate by two clock samples.
    const horizon =
      projected + lead + (period ? (2 * PRESENTATION_CLOCK_TOLERANCE_MS) / 1000 : -0.25 / fps);
    const expectedTime = Math.min(upperBound, horizon);
    // Two to three refreshes describe an interval, not an exact arrival time.
    // A ready frame which starts inside that interval may use this refresh, but
    // never move its phase by more than half an output period from the estimate.
    const latestTime = Math.min(upperBound, expectedTime + Math.min(period, 1 / fps) / 2);
    return {
      expectedTime,
      latestTime,
      refresh: displayRefresh,
      nextExpectedTime: period ? expectedTime + period : undefined,
    };
  };
}

interface Dependencies<Scene, Prepared, Captured, Completed> {
  /** External transport supplies exact samples instead of requesting recurring clock reads. */
  requestDriven?: boolean;
  allowImmediateCapture?(scene: Scene): boolean;
  canCoalesceRequests?(
    previous: Scene,
    next: Scene,
    active: readonly ReviewPresentationRequest<Scene>[]
  ): boolean;
  canAdmitRequest?(
    scene: Scene,
    active: readonly ReviewPresentationRequest<Scene>[],
    draining: readonly ReviewPresentationRequest<Scene>[]
  ): boolean;
  captureAheadOfCadence?(
    scene: Scene,
    active: readonly ReviewPresentationRequest<Scene>[]
  ): boolean;
  /** The already admitted input satisfies this nearby request within the caller's tolerance. */
  canReuseAdmittedInput?(request: ReviewPresentationRequest<Scene>, next: Scene): boolean;
  /** An accepted pending input can become obsolete while earlier draws remain valid. */
  requestObsolete?(request: ReviewPresentationRequest<Scene>, next: Scene): boolean;
  /** A shared draw can run concurrently only when its input and output are isolated. */
  requireDrawSubmission?: boolean;
  canShareDraw?(
    prepared: Prepared,
    captured: Captured,
    request: ReviewPresentationRequest<Scene>
  ): boolean;
  onDiscardPending?(scene: Scene): void;
  deferErrorsUntilDrain?: boolean;
  /** Only opted-in owners can admit a published playing generation on its animation frame. */
  allowPreparedPlayingFrames?: boolean;
  /** Compatible edits can start when their only slot is free after the first gesture frame. */
  allowImmediateInteractionFrames?: boolean;
  maximumInFlight?(scene: Scene): 1 | 2 | 3 | 4;
  /** Ready outputs retain storage without occupying a capture or render slot. */
  maximumQueuedFrames?(): number | undefined;
  /** An external transport can declare the exact next immutable output before preparation. */
  createBufferedSample?(scene: Scene): { scene: Scene; time: number } | undefined;
  /** Opt in only when preparation and capture retain one immutable gesture frame packet. */
  canCoalesceInteraction?(previous: Scene, next: Scene): boolean;
  /** Independent unclocked samples in one immutable generation may publish in request order. */
  coalescePausedSamples?: boolean;
  /** Opt in only when every active playing request is provably unchanged on the next scene. */
  canAdoptPlayingScene?(
    previous: Scene,
    next: Scene,
    active: readonly ReviewPresentationRequest<Scene>[]
  ): boolean;
  requestTick(
    callback: (refresh?: number) => void,
    phase?: ReviewPresentationTickPhase,
    delay?: number
  ): number;
  cancelTick(id: number): void;
  now(): number;
  sampleTime(request?: ReviewPresentationRequest<Scene>): number;
  fillPlaybackDeadlines?(): boolean | 3 | 4 | undefined;
  /** Undefined hands playback to the regular scheduler. False means its decoded lookahead is full. */
  canBufferPlayback?(): boolean | undefined;
  /** Observes the live transport independently of frame admission and buffering. */
  observePlaybackClock?(): void;
  /** Optional wall-clock measurement; absence leaves the execution path uninstrumented. */
  performanceObserver?(): PreviewPerformanceObserver | undefined;
  bufferedDisplayClock?(): DisplayClock | undefined;
  canCapture?(request: ReviewPresentationRequest<Scene>): boolean;
  /** A ready independent source can supersede an outgoing decode that is still in progress. */
  captureObsolete?(request: ReviewPresentationRequest<Scene>): boolean;
  /** First legal display use can precede the first result sample of a new interval. */
  publicationFirstUse?(request: ReviewPresentationRequest<Scene>): number | undefined;
  /** The sampled composition is valid at this result time, independent of its exact sample PTS. */
  publicationIntervalContains?(
    request: ReviewPresentationRequest<Scene>,
    displayTime: number
  ): boolean | undefined;
  /** For an elapsed display deadline, false means the sampled segment is no longer visible. */
  publicationReady?(
    request: ReviewPresentationRequest<Scene>,
    displayTime?: number
  ): boolean | undefined;
  prepare(
    request: ReviewPresentationRequest<Scene>,
    signal: AbortSignal
  ): Promise<ReviewPresentationLease<Prepared>>;
  capture(
    prepared: Prepared,
    time: number,
    signal: AbortSignal,
    request?: ReviewPresentationRequest<Scene>
  ): ReviewPresentationCaptureLease<Captured> | Promise<ReviewPresentationCaptureLease<Captured>>;
  render(
    prepared: Prepared,
    captured: Captured,
    request: ReviewPresentationRequest<Scene>,
    signal: AbortSignal,
    retainCapture?: () => () => void,
    onSubmitted?: () => void
  ): ReviewPresentationLease<Completed> | Promise<ReviewPresentationLease<Completed>>;
  publish(
    completed: Completed,
    request: ReviewPresentationRequest<Scene>,
    fromPreviousScene?: boolean,
    displayTime?: number
  ): void | false;
  /** A completed startup output is retained in the same bounded publication queue. */
  onPrimed?(request: ReviewPresentationRequest<Scene>): void;
  onError(error: unknown): void;
}

/** New preparation waits until after paint. Prepared playing frames can use the animation frame. */
export function createReviewPresentationPaintClock() {
  let nextId = 0;
  const ticks = new Map<number, { frame?: number; task?: ReturnType<typeof setTimeout> }>();
  return {
    requestTick(
      callback: (refresh?: number) => void,
      phase: ReviewPresentationTickPhase = 'after-paint',
      delay?: number
    ) {
      const id = ++nextId;
      if (delay !== undefined) {
        const task = setTimeout(() => {
          ticks.delete(id);
          callback();
        }, Math.ceil(delay));
        ticks.set(id, { task });
        return id;
      }
      const tick: { frame: number; task?: ReturnType<typeof setTimeout> } = {
        frame: requestAnimationFrame((refresh) => {
          if (phase === 'prepared-playing-frame') {
            ticks.delete(id);
            callback(refresh);
            return;
          }
          tick.task = setTimeout(() => {
            ticks.delete(id);
            callback();
          }, 0);
        }),
      };
      ticks.set(id, tick);
      return id;
    },
    cancelTick(id: number) {
      const tick = ticks.get(id);
      if (!tick) return;
      if (tick.frame !== undefined) cancelAnimationFrame(tick.frame);
      if (tick.task !== undefined) clearTimeout(tick.task);
      ticks.delete(id);
    },
  };
}

function advancePresentationClock(frameRate: number | null, since: number, now: number) {
  if (!frameRate || !Number.isFinite(since)) return now;
  const period = 1000 / frameRate;
  // Keep the cadence phase; delivery jitter must not add another period to every frame.
  return (
    since +
    Math.max(1, Math.floor((now - since + PRESENTATION_CLOCK_TOLERANCE_MS) / period)) * period
  );
}

/** Bounded request leases retain ordered publication; native transport remains an injected read. */
export function createReviewPreviewPresentation<Scene, Prepared, Captured, Completed>(
  dependencies: Dependencies<Scene, Prepared, Captured, Completed>
) {
  let state: ReviewPresentationState<Scene> | null = null;
  let pending: ReviewPresentationState<Scene> | null = null;
  type Entry = {
    epoch: number;
    sceneVersion: number;
    request: ReviewPresentationRequest<Scene>;
    buffered: boolean;
    sampled: boolean;
    drawing?: boolean;
    exclusiveDraw?: boolean;
    displayTime?: number;
    ready?: (present: boolean) => void;
  };
  const active = new Map<AbortController, Entry>();
  const bufferedDraws = createReviewPreviewFrameExecution(2);
  let publicationTail: Promise<void> | null = null;
  let publication: (() => void) | null = null;
  let tick: number | null = null;
  let epoch = 0;
  let sceneVersion = 0;
  let disposed = false;
  let failed = false;
  let deferredError: { error: unknown } | undefined;
  let lastPublished = -Infinity;
  let lastAdmitted = -Infinity;
  let publishedEpoch = -1;
  let publishedSceneVersion = -1;
  let immediateInteractionEpoch = -1;
  let immediateScheduled = false;
  let lastBufferedTime = -Infinity;
  let lastBufferedRefresh: number | undefined;
  let lastBufferedDisplayClock: { epoch: number; mapRevision: number } | undefined;
  let displayCadence = createReviewDisplayCadence();
  let bufferedPhase: (DisplayClock & { refresh: number }) | undefined;
  let previousBufferedRefresh: number | undefined;
  const current = (version: number) => !disposed && !failed && state?.visible && epoch === version;
  const canRunImmediateInteraction = (version: number) =>
    current(version) && immediateInteractionEpoch === version && publishedEpoch === version;
  const canRunImmediatePrime = (version: number) => current(version) && !!state?.priming;
  // Browser frame clocks can round a 30 FPS interval to 33.3 ms.
  const due = (since: number) =>
    !state?.frameRate ||
    dependencies.now() - since >= 1000 / state.frameRate - PRESENTATION_CLOCK_TOLERANCE_MS;
  const advanceClock = (since: number) =>
    advancePresentationClock(state?.frameRate ?? null, since, dependencies.now());
  const cancelTick = () => {
    if (tick !== null) dependencies.cancelTick(tick);
    tick = null;
  };
  const discardPending = () => {
    const discarded = pending;
    pending = null;
    if (discarded) dependencies.onDiscardPending?.(discarded.scene);
  };
  const setPending = (next: ReviewPresentationState<Scene> | null) => {
    if (pending?.scene !== next?.scene) discardPending();
    pending = next;
  };
  const activeRequests = () =>
    [...active]
      .filter(([controller, entry]) => !controller.signal.aborted && entry.epoch === epoch)
      .map(([, entry]) => entry.request);
  const bufferAvailability = () =>
    !disposed &&
    !failed &&
    state?.visible &&
    state.playing &&
    !state.priming &&
    !state.interacting &&
    publishedEpoch === epoch &&
    publishedSceneVersion === sceneVersion
      ? dependencies.canBufferPlayback?.()
      : undefined;
  const fillBuffer = () => {
    if (!state || bufferAvailability() !== true) return;
    const capacity = dependencies.maximumInFlight?.(state.scene) ?? 1;
    const queuedCapacity = dependencies.maximumQueuedFrames?.() ?? capacity;
    if (active.size >= queuedCapacity) return;
    let working = 0;
    let exclusiveWorking = false;
    for (const entry of active.values()) {
      if (
        !entry.buffered ||
        !entry.sampled ||
        entry.epoch !== epoch ||
        entry.sceneVersion !== sceneVersion
      )
        return;
      if (!entry.ready) {
        working++;
        if (entry.exclusiveDraw) exclusiveWorking = true;
      }
    }
    // Two GPU draws can borrow sources while the decoder prepares the next one.
    // When draw admission is serialized, keep at most one decoded frame waiting.
    if (working < (exclusiveWorking ? 2 : 3)) {
      const sample = dependencies.createBufferedSample?.(state.scene);
      if (dependencies.createBufferedSample && !sample) return;
      const description = sample
        ? { ...state, scene: sample.scene, pausedTime: sample.time }
        : state;
      void present(description, true, capacity, true);
    }
  };
  const showBuffered = (rawRefresh: number) => {
    const clock = dependencies.bufferedDisplayClock?.();
    const interval = clock ? displayCadence(clock, rawRefresh, dependencies.now()) : undefined;
    const refresh = interval?.refresh ?? rawRefresh;
    const elapsed = refresh - (previousBufferedRefresh ?? refresh);
    previousBufferedRefresh = refresh;
    if (
      !clock ||
      !bufferedPhase ||
      bufferedPhase.epoch !== clock.epoch ||
      bufferedPhase.mapRevision !== clock.mapRevision ||
      bufferedPhase.fps !== clock.fps ||
      elapsed < 0 ||
      elapsed > 100
    )
      bufferedPhase = undefined;
    const displayFps =
      clock?.displayFps !== undefined && Number.isFinite(clock.displayFps) && clock.displayFps > 0
        ? clock.displayFps
        : undefined;
    if (
      displayFps !== undefined &&
      clock &&
      lastBufferedRefresh !== undefined &&
      lastBufferedDisplayClock?.epoch === clock.epoch &&
      lastBufferedDisplayClock.mapRevision === clock.mapRevision &&
      elapsed >= 0 &&
      elapsed <= 100
    ) {
      const displayPeriodMs = 1000 / displayFps;
      const displayToleranceMs = Math.min(3, displayPeriodMs * 0.2);
      if (refresh - lastBufferedRefresh < displayPeriodMs - displayToleranceMs) return;
    }
    let through = interval?.latestTime ?? Infinity;
    let phaseTime: number | undefined;
    const tolerance = (2 * PRESENTATION_CLOCK_TOLERANCE_MS) / 1000;
    // The display estimate is the midpoint of a physical interval. Preserve a
    // selected phase against its earlier edge, not against an exact arrival time.
    const intervalUncertainty = interval ? interval.latestTime - interval.expectedTime : 0;
    if (bufferedPhase && interval) {
      const period = 1 / bufferedPhase.fps;
      phaseTime = bufferedPhase.time + (refresh - bufferedPhase.refresh) / 1000;
      if (
        phaseTime > interval.expectedTime + period + tolerance ||
        phaseTime < interval.expectedTime - intervalUncertainty - period - tolerance
      )
        bufferedPhase = undefined;
      else {
        // Keep the selected refresh phase instead of repeatedly rounding the next
        // PTS against a moving interval edge. The transport still bounds phase error.
        const relativeDeadline = phaseTime + tolerance;
        through = Math.max(through, Math.min(relativeDeadline, interval.expectedTime + period));
      }
    }
    const outputPeriod = clock ? 1 / clock.fps : 0;
    const sinceSelection =
      lastBufferedRefresh === undefined ? Infinity : refresh - lastBufferedRefresh;
    // Only preserve a sequential sample if one output opportunity elapsed and
    // it is still within one output period of the admissible display interval.
    const canContinue =
      !!bufferedPhase &&
      !!interval &&
      outputPeriod > 0 &&
      sinceSelection > 0 &&
      Math.round(sinceSelection / (outputPeriod * 1000)) <= 1;
    let sequential: Entry | undefined;
    let sequentialDisplayTime: number | undefined;
    let latest: Entry | undefined;
    let latestDisplayTime: number | undefined;
    let latestAtLastOpportunity = false;
    for (const entry of active.values()) {
      if (!entry.ready || entry.epoch !== epoch || entry.request.time <= lastBufferedTime) continue;
      let lastOpportunity = false;
      if (entry.request.time > through) {
        const firstUse = dependencies.publicationFirstUse?.(entry.request);
        const period = clock ? 1 / clock.fps : 0;
        const firstUseDue =
          interval &&
          firstUse !== undefined &&
          Number.isFinite(firstUse) &&
          firstUse <= interval.expectedTime &&
          entry.request.time - firstUse <= period;
        // A short authored tail may end before the next physical refresh. Use its
        // last legal opportunity, at most one refresh/one output period ahead.
        // Ordinary frames and intervals which have not started keep the normal horizon.
        lastOpportunity =
          interval?.nextExpectedTime !== undefined &&
          entry.request.time <= interval.nextExpectedTime &&
          entry.request.time - interval.expectedTime <= period &&
          dependencies.publicationIntervalContains?.(entry.request, interval.expectedTime) ===
            true &&
          dependencies.publicationIntervalContains(entry.request, interval.nextExpectedTime) ===
            false;
        if (!firstUseDue && !lastOpportunity) continue;
      }
      const displayTime = interval
        ? Math.max(interval.expectedTime, entry.request.time)
        : undefined;
      if (dependencies.publicationReady?.(entry.request, displayTime) === false) {
        // A missed refresh may leave every output slot holding the outgoing side of a cut.
        // Without a display clock a negative response can still mean the frame is early.
        if (clock) entry.ready(false);
        continue;
      }
      if (
        canContinue &&
        interval &&
        entry.request.time <= lastBufferedTime + outputPeriod + tolerance &&
        entry.request.time >=
          interval.expectedTime - intervalUncertainty - outputPeriod - tolerance &&
        (!sequential || sequential.request.time < entry.request.time)
      ) {
        sequential = entry;
        sequentialDisplayTime = displayTime;
      }
      if (!latest || latest.request.time < entry.request.time) {
        latest = entry;
        latestDisplayTime = displayTime;
        latestAtLastOpportunity = lastOpportunity;
      }
    }
    if (!latest) return;
    // The next refresh would expire this authored interval. Its last legal
    // sample takes precedence over an earlier ordinarily admissible phase.
    const continued = sequential !== undefined && sequential !== latest && !latestAtLastOpportunity;
    if (sequential && continued) {
      latest = sequential;
      latestDisplayTime = sequentialDisplayTime;
    }
    if (
      clock &&
      (!bufferedPhase ||
        continued ||
        (phaseTime !== undefined &&
          latest.request.time > phaseTime + (2 * PRESENTATION_CLOCK_TOLERANCE_MS) / 1000))
    ) {
      // A frame selected earlier by the admissible interval establishes a new physical
      // phase. Retaining an older, later phase would delay the next ready frame.
      bufferedPhase = { ...clock, time: latest.request.time, refresh };
    }
    if (latestDisplayTime !== undefined) latest.displayTime = latestDisplayTime;
    lastBufferedTime = latest.request.time;
    lastBufferedRefresh = refresh;
    lastBufferedDisplayClock =
      displayFps !== undefined && clock
        ? { epoch: clock.epoch, mapRevision: clock.mapRevision }
        : undefined;
    for (const entry of active.values()) {
      if (entry.buffered && entry.request.time <= lastBufferedTime) entry.ready?.(entry === latest);
    }
  };
  const admitPending = () => {
    if (!state || !pending) return;
    // A paused request is one-shot: wait until it can publish before consuming it.
    const admissionClock = state.playing || state.interacting ? lastAdmitted : lastPublished;
    const capacity =
      state.playing &&
      !state.interacting &&
      (dependencies.requestDriven ||
        (publishedEpoch === epoch && publishedSceneVersion === sceneVersion))
        ? (dependencies.maximumInFlight?.(state.scene) ?? 1)
        : 1;
    const draining = [...active.values()].some(
      (entry) => entry.epoch !== epoch || entry.sceneVersion !== sceneVersion
    );
    const admitted = dependencies.requestDriven
      ? [...active.values()].filter((entry) => entry.epoch === epoch).length
      : active.size;
    if (
      (!draining || dependencies.requestDriven) &&
      admitted < capacity &&
      (!dependencies.requestDriven || active.size < 4) &&
      pending &&
      dependencies.canAdmitRequest?.(
        pending.scene,
        activeRequests(),
        [...active]
          .filter(([controller, entry]) => controller.signal.aborted || entry.epoch !== epoch)
          .map(([, entry]) => entry.request)
      ) !== false
    ) {
      const clocked =
        state.playing && !state.interacting && !!dependencies.fillPlaybackDeadlines?.();
      const ahead = dependencies.captureAheadOfCadence?.(pending.scene, activeRequests());
      if (clocked || due(admissionClock) || ahead) {
        const next = pending;
        pending = null;
        void present(next, clocked || !!ahead, capacity);
      }
    }
  };
  const schedule = () => {
    if (disposed || failed || !state?.visible) return;
    const buffered =
      bufferAvailability() !== undefined || [...active.values()].some((entry) => entry.buffered);
    if (dependencies.requestDriven && !pending && !publication && !buffered) return;
    if (state.priming && active.size > 0) return;
    if (
      dependencies.requestDriven &&
      pending &&
      (state.playing || dependencies.allowImmediateCapture?.(pending.scene))
    ) {
      admitPending();
      if (!pending && !publication && !buffered) {
        cancelTick();
        return;
      }
    }
    if (
      pending &&
      active.size === 0 &&
      (canRunImmediatePrime(epoch) || canRunImmediateInteraction(epoch))
    ) {
      if (immediateScheduled) return;
      cancelTick();
      immediateScheduled = true;
      const version = epoch;
      queueMicrotask(() => {
        immediateScheduled = false;
        if (pending && active.size === 0 && canRunImmediatePrime(version)) {
          const next = pending;
          pending = null;
          void present(next, true, dependencies.maximumInFlight?.(next.scene) ?? 1, true);
        } else if (pending && active.size === 0 && canRunImmediateInteraction(version)) {
          const next = pending;
          pending = null;
          void present(next, false, 1);
        } else schedule();
      });
      return;
    }
    if (state.priming) return;
    if (tick !== null) return;
    if (
      !publication &&
      !state.playing &&
      !state.interacting &&
      (!pending || (!dependencies.requestDriven && active.size > 0))
    )
      return;
    const delay =
      dependencies.requestDriven && state.playing && state.frameRate && pending
        ? 1000 / state.frameRate - (dependencies.now() - lastAdmitted)
        : 0;
    tick = dependencies.requestTick(
      (refresh) => {
        tick = null;
        if (!state?.visible || failed || disposed) return;
        publication?.();
        if (state.priming) {
          schedule();
          return;
        }
        if (state.playing && !state.interacting && dependencies.captureObsolete) {
          for (const [controller, entry] of active) {
            if (
              entry.buffered &&
              !entry.sampled &&
              entry.epoch === epoch &&
              dependencies.captureObsolete(entry.request)
            )
              controller.abort();
          }
        }
        const buffering = bufferAvailability();
        const buffered =
          buffering !== undefined || [...active.values()].some((entry) => entry.buffered);
        if (buffered) showBuffered(refresh ?? dependencies.now());
        if (state.playing && !state.interacting) dependencies.observePlaybackClock?.();
        if (buffered) {
          if (buffering) fillBuffer();
          schedule();
          return;
        }
        if (state.playing && !dependencies.requestDriven) pending = state;
        admitPending();
        schedule();
      },
      dependencies.allowPreparedPlayingFrames &&
        state.playing &&
        !state.priming &&
        !state.interacting &&
        (dependencies.requestDriven ||
          publishedEpoch === epoch ||
          [...active.values()].some(
            (entry) =>
              entry.buffered &&
              entry.ready &&
              entry.epoch === epoch &&
              entry.sceneVersion === sceneVersion
          ))
        ? 'prepared-playing-frame'
        : 'after-paint',
      delay > PRESENTATION_CLOCK_TOLERANCE_MS ? delay : undefined
    );
  };
  const present = async (
    description: ReviewPresentationState<Scene>,
    clocked: boolean,
    capacity: 1 | 2 | 3 | 4,
    buffered = false
  ) => {
    const version = epoch;
    const immediateInteraction = canRunImmediateInteraction(version);
    const admittedSceneVersion = sceneVersion;
    const controller = new AbortController();
    const observe = description.visible ? dependencies.performanceObserver?.() : undefined;
    const request: ReviewPresentationRequest<Scene> = {
      scene: description.scene,
      generation: description.generation,
      quality:
        description.detailedPaused && !description.playing && !description.interacting
          ? 'detailed'
          : 'selected',
      time: description.pausedTime,
      ...(observe ? { performanceObserver: observe } : {}),
      ...(!dependencies.requestDriven && (capacity === 3 || capacity === 4)
        ? { deadlineSlots: capacity }
        : {}),
    };
    const entry: Entry = {
      epoch: version,
      sceneVersion: admittedSceneVersion,
      request,
      buffered,
      sampled: false,
    };
    active.set(controller, entry);
    const predecessor = buffered ? null : publicationTail;
    let finishPublicationOrder!: () => void;
    const ordering = new Promise<void>((resolve) => {
      finishPublicationOrder = resolve;
    });
    if (!buffered) publicationTail = ordering;
    // Deadline intake can run every display tick. Its cadence must not advance the ordinary phase.
    lastAdmitted =
      clocked || immediateInteraction ? dependencies.now() : advanceClock(lastAdmitted);
    let prepared: ReviewPresentationLease<Prepared> | undefined;
    let captured: ReviewPresentationLease<Captured> | undefined;
    let completed: ReviewPresentationLease<Completed> | undefined;
    let predecessorReady = false;
    const finishRequest = observe?.('request');
    let finishPhase = observe?.('prepare');
    let outcome: PreviewPerformanceOutcome = 'discarded';
    try {
      prepared = await dependencies.prepare(request, controller.signal);
      finishPhase?.('completed');
      finishPhase = undefined;
      if (!current(version) || controller.signal.aborted) return;
      request.time =
        description.playing && !dependencies.requestDriven
          ? dependencies.sampleTime(request)
          : description.pausedTime;
      if (!Number.isFinite(request.time)) throw new Error('Invalid presentation time');
      if (!current(version) || dependencies.canCapture?.(request) === false) return;
      finishPhase = observe?.('capture');
      const capture = dependencies.capture(
        prepared.value,
        request.time,
        controller.signal,
        request
      );
      const source = capture instanceof Promise ? await capture : capture;
      finishPhase?.('completed');
      finishPhase = undefined;
      let captureBorrows = 0;
      let captureRetired = false;
      const retainCapture = () => {
        if (captureRetired) throw new ReviewObsoletePresentation();
        captureBorrows++;
        let held = true;
        return () => {
          if (!held) return;
          held = false;
          if (--captureBorrows === 0) {
            captureRetired = true;
            source.release();
          }
        };
      };
      captured = { value: source.value, release: retainCapture() };
      if (!current(version) || controller.signal.aborted) {
        void source.ready?.catch(() => {});
        return;
      }
      entry.sampled = true;
      if (buffered) queueMicrotask(fillBuffer);
      if (source.ready) {
        finishPhase = observe?.('inputs');
        await waitForCaptureInputs(source.ready, controller.signal);
        finishPhase?.('completed');
        finishPhase = undefined;
        if (!current(version) || controller.signal.aborted) return;
      }
      const staleDraw =
        dependencies.requestDriven &&
        [...active.values()].some((other) => other.drawing && other.epoch !== version);
      const shared = dependencies.canShareDraw
        ? !staleDraw && dependencies.canShareDraw(prepared.value, captured.value, request)
        : buffered && !dependencies.requestDriven;
      entry.exclusiveDraw = !shared;
      if (buffered || dependencies.canShareDraw) finishPhase = observe?.('admission');
      let releaseDraw: Awaited<ReturnType<typeof bufferedDraws.acquire>> | undefined;
      try {
        releaseDraw =
          buffered || dependencies.canShareDraw
            ? await bufferedDraws.acquire(
                !shared,
                controller.signal,
                dependencies.requireDrawSubmission
              )
            : undefined;
      } catch (error) {
        entry.exclusiveDraw = false;
        throw error;
      }
      finishPhase?.('completed');
      finishPhase = undefined;
      try {
        if (!current(version) || controller.signal.aborted) return;
        entry.drawing = true;
        finishPhase = observe?.('render');
        completed = await dependencies.render(
          prepared.value,
          captured.value,
          request,
          controller.signal,
          retainCapture,
          releaseDraw?.submitted
        );
        finishPhase?.('completed');
        finishPhase = undefined;
      } finally {
        entry.drawing = false;
        entry.exclusiveDraw = false;
        releaseDraw?.();
      }
      finishPhase = observe?.('ready');
      if (buffered) {
        // Rendering has passed its GPU fence. A completed image owns the receipt and its output.
        const source = captured,
          descriptionLease = prepared;
        captured = undefined;
        prepared = undefined;
        try {
          source.release();
        } finally {
          descriptionLease.release();
        }
        if (!current(version) || request.time <= lastBufferedTime) return;
        const selected = await new Promise<boolean>((resolve) => {
          const settle = (show: boolean) => {
            delete entry.ready;
            controller.signal.removeEventListener('abort', discard);
            resolve(show);
          };
          const discard = () => settle(false);
          entry.ready = settle;
          controller.signal.addEventListener('abort', discard, { once: true });
          if (state?.priming) dependencies.onPrimed?.(request);
          else queueMicrotask(fillBuffer);
        });
        if (!selected || !current(version)) return;
      } else if (dependencies.requestDriven) {
        const source = captured;
        captured = undefined;
        source.release();
      }
      if (predecessor) await predecessor;
      predecessorReady = true;
      if (!current(version) || controller.signal.aborted) return;
      const ready =
        dependencies.publicationReady?.(request) ?? (immediateInteraction ? true : undefined);
      const publicationDue = () => dependencies.publicationReady?.(request) ?? due(lastPublished);
      if (!buffered && !(ready ?? due(lastPublished))) {
        if (!description.playing && !description.interacting) {
          if (!dependencies.requestDriven) {
            pending = state;
            return;
          }
        }
        // Keep the sole completed lease until its publication slot instead of rerendering it.
        await new Promise<void>((resolve) => {
          const finish = () => {
            if (publication === wake) publication = null;
            controller.signal.removeEventListener('abort', finish);
            resolve();
          };
          const wake = () => {
            if (publicationDue()) finish();
          };
          publication = wake;
          controller.signal.addEventListener('abort', finish, { once: true });
          schedule();
        });
        if (!current(version) || controller.signal.aborted) return;
      }
      finishPhase?.('completed');
      finishPhase = observe?.('publish');
      if (
        dependencies.publish(
          completed.value,
          request,
          admittedSceneVersion !== sceneVersion,
          entry.displayTime
        ) === false
      ) {
        if (buffered && bufferedPhase?.time === request.time) bufferedPhase = undefined;
        return;
      }
      finishPhase?.('completed');
      finishPhase = undefined;
      outcome = 'completed';
      if (current(version)) {
        lastPublished = ready === undefined ? advanceClock(lastPublished) : dependencies.now();
        const firstPublication = publishedEpoch !== version;
        publishedEpoch = version;
        if (admittedSceneVersion === sceneVersion) publishedSceneVersion = admittedSceneVersion;
        if (
          firstPublication &&
          dependencies.allowPreparedPlayingFrames &&
          state?.playing &&
          !state.interacting
        )
          cancelTick();
      }
    } catch (error) {
      if (controller.signal.aborted || error instanceof ReviewObsoletePresentation) return;
      outcome = 'failed';
      if (current(version)) {
        failed = true;
        for (const request of active.keys()) request.abort();
        discardPending();
        cancelTick();
        if (dependencies.deferErrorsUntilDrain) deferredError = { error };
        else dependencies.onError(error);
      }
    } finally {
      const diagnosticOutcome =
        controller.signal.aborted && outcome === 'discarded' ? 'aborted' : outcome;
      finishPhase?.(diagnosticOutcome);
      finishRequest?.(diagnosticOutcome);
      try {
        completed?.release();
      } finally {
        try {
          captured?.release();
        } finally {
          try {
            prepared?.release();
          } finally {
            active.delete(controller);
            const finishOrder = () => {
              finishPublicationOrder();
              if (publicationTail === ordering) publicationTail = null;
            };
            // A skipped intake cannot remove an earlier, ready frame from the chain.
            if (predecessor && !predecessorReady) void predecessor.then(finishOrder);
            else finishOrder();
            if (buffered && entry.sampled && current(version)) queueMicrotask(fillBuffer);
            if (deferredError && active.size === 0) {
              const failure = deferredError;
              deferredError = undefined;
              if (!disposed) {
                const failedEpoch = epoch;
                dependencies.onError(failure.error);
                if (failed && epoch === failedEpoch && pending) invalidate();
              }
            }
            schedule();
          }
        }
      }
    }
  };
  const invalidate = () => {
    if (disposed) return;
    epoch++;
    sceneVersion++;
    lastBufferedTime = -Infinity;
    lastBufferedRefresh = undefined;
    lastBufferedDisplayClock = undefined;
    displayCadence = createReviewDisplayCadence();
    bufferedPhase = undefined;
    previousBufferedRefresh = undefined;
    failed = false;
    if (dependencies.requestDriven) publicationTail = null;
    for (const request of active.keys()) request.abort();
    cancelTick();
    setPending(state?.visible ? state : null);
    schedule();
  };
  return {
    readyFrameCount() {
      if (publishedEpoch !== epoch || publishedSceneVersion !== sceneVersion) return 0;
      let ready = 0;
      for (const entry of active.values()) {
        if (entry.epoch !== epoch || entry.request.time <= lastBufferedTime) continue;
        if (!entry.buffered || entry.sceneVersion !== sceneVersion || !entry.ready) break;
        ready++;
      }
      return ready;
    },
    update(next: ReviewPresentationState<Scene>) {
      if (disposed) return false;
      if (next.frameRate !== null && (!Number.isFinite(next.frameRate) || next.frameRate <= 0))
        throw new Error('Invalid presentation frame rate');
      const changed =
        !state ||
        state.generation !== next.generation ||
        state.scene !== next.scene ||
        state.visible !== next.visible ||
        state.playing !== next.playing ||
        !!state.priming !== !!next.priming ||
        state.interacting !== next.interacting ||
        state.frameRate !== next.frameRate ||
        state.detailedPaused !== next.detailedPaused ||
        ((!next.playing || dependencies.requestDriven) && state.pausedTime !== next.pausedTime);
      // The new FPS policy follows the published phase after pending admissions are invalidated.
      if (state?.frameRate !== next.frameRate) lastAdmitted = lastPublished;
      const coalescing =
        state &&
        state.visible &&
        next.visible &&
        !state.playing &&
        !next.playing &&
        state.frameRate === next.frameRate &&
        state.detailedPaused === next.detailedPaused &&
        ((state.interacting &&
          next.interacting &&
          state.pausedTime === next.pausedTime &&
          dependencies.canCoalesceInteraction?.(state.scene, next.scene)) ||
          (dependencies.coalescePausedSamples &&
            !state.interacting &&
            !next.interacting &&
            state.generation === next.generation &&
            state.scene === next.scene));
      const coalescingRequests =
        dependencies.requestDriven &&
        !failed &&
        !!state &&
        state.visible &&
        next.visible &&
        state.generation === next.generation &&
        state.playing === next.playing &&
        state.interacting === next.interacting &&
        state.frameRate === next.frameRate &&
        state.detailedPaused === next.detailedPaused &&
        dependencies.canCoalesceRequests?.(state.scene, next.scene, activeRequests());
      const adopting =
        changed &&
        !coalescing &&
        !failed &&
        !!state &&
        state.visible &&
        next.visible &&
        state.playing &&
        next.playing &&
        !state.interacting &&
        !next.interacting &&
        state.frameRate === next.frameRate &&
        state.detailedPaused === next.detailedPaused &&
        publishedEpoch === epoch &&
        [...active.values()].every((entry) => entry.epoch === epoch) &&
        !!dependencies.canAdoptPlayingScene?.(
          state.scene,
          next.scene,
          [...active.values()].map((entry) => entry.request)
        );
      const startPrimed =
        !failed &&
        !!state?.priming &&
        !next.priming &&
        state.playing &&
        next.playing &&
        state.visible &&
        next.visible &&
        !state.interacting &&
        !next.interacting &&
        state.generation === next.generation &&
        state.scene === next.scene &&
        state.frameRate === next.frameRate &&
        state.detailedPaused === next.detailedPaused;
      if (
        coalescingRequests &&
        activeRequests().some((request) =>
          dependencies.canReuseAdmittedInput?.(request, next.scene)
        )
      ) {
        discardPending();
        dependencies.onDiscardPending?.(next.scene);
        return false;
      }
      state = { ...next };
      if (changed) {
        if (deferredError) {
          setPending(state.visible ? state : null);
        } else if (startPrimed) {
          pending = state;
          schedule();
        } else if (coalescing || coalescingRequests) {
          if (state.interacting && dependencies.allowImmediateInteractionFrames)
            immediateInteractionEpoch = epoch;
          for (const [controller, entry] of active) {
            if (entry.epoch === epoch && dependencies.requestObsolete?.(entry.request, next.scene))
              controller.abort();
          }
          setPending(state);
          schedule();
        } else if (adopting) {
          sceneVersion++;
          pending = state;
          schedule();
        } else invalidate();
      }
      return adopting || startPrimed;
    },
    invalidate,
    wake: schedule,
    withdraw(scene: Scene, cancelActive: boolean) {
      if (pending?.scene === scene) discardPending();
      if (cancelActive) {
        for (const [controller, entry] of active) {
          if (entry.request.scene === scene) controller.abort();
        }
      }
      if (
        dependencies.requestDriven &&
        !pending &&
        !publication &&
        bufferAvailability() === undefined &&
        ![...active.values()].some((entry) => entry.buffered)
      )
        cancelTick();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      epoch++;
      sceneVersion++;
      for (const request of active.keys()) request.abort();
      discardPending();
      state = null;
      cancelTick();
    },
  };
}
