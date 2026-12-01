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

/** Generation binds the immutable scene, source, seek and presentation settings. */
export interface ReviewPresentationState<Scene> {
  scene: Scene;
  generation: string;
  visible: boolean;
  playing: boolean;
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
}

type ReviewPresentationTickPhase = 'after-paint' | 'prepared-playing-frame';

interface Dependencies<Scene, Prepared, Captured, Completed> {
  /** Only opted-in owners can admit a published playing generation on its animation frame. */
  allowPreparedPlayingFrames?: boolean;
  maximumInFlight?(scene: Scene): 1 | 2 | 3 | 4;
  /** Opt in only when preparation and capture retain one immutable gesture frame packet. */
  canCoalesceInteraction?(previous: Scene, next: Scene): boolean;
  /** Opt in only when every active playing request is provably unchanged on the next scene. */
  canAdoptPlayingScene?(
    previous: Scene,
    next: Scene,
    active: readonly ReviewPresentationRequest<Scene>[]
  ): boolean;
  requestTick(callback: () => void, phase?: ReviewPresentationTickPhase): number;
  cancelTick(id: number): void;
  now(): number;
  sampleTime(request?: ReviewPresentationRequest<Scene>): number;
  fillPlaybackDeadlines?(): boolean | 3 | 4 | undefined;
  canCapture?(request: ReviewPresentationRequest<Scene>): boolean;
  /** A defined value uses the source clock instead of the ordinary display cadence. */
  publicationReady?(request: ReviewPresentationRequest<Scene>): boolean | undefined;
  prepare(
    request: ReviewPresentationRequest<Scene>,
    signal: AbortSignal
  ): Promise<ReviewPresentationLease<Prepared>>;
  capture(
    prepared: Prepared,
    time: number,
    signal: AbortSignal,
    request?: ReviewPresentationRequest<Scene>
  ): ReviewPresentationLease<Captured> | Promise<ReviewPresentationLease<Captured>>;
  render(
    prepared: Prepared,
    captured: Captured,
    request: ReviewPresentationRequest<Scene>,
    signal: AbortSignal
  ): ReviewPresentationLease<Completed> | Promise<ReviewPresentationLease<Completed>>;
  publish(
    completed: Completed,
    request: ReviewPresentationRequest<Scene>,
    fromPreviousScene?: boolean
  ): void | false;
  onError(error: unknown): void;
}

/** New preparation waits until after paint. Prepared playing frames can use the animation frame. */
export function createReviewPresentationPaintClock() {
  let nextId = 0;
  const ticks = new Map<number, { frame: number; task?: ReturnType<typeof setTimeout> }>();
  return {
    requestTick(callback: () => void, phase: ReviewPresentationTickPhase = 'after-paint') {
      const id = ++nextId;
      const tick: { frame: number; task?: ReturnType<typeof setTimeout> } = {
        frame: requestAnimationFrame(() => {
          if (phase === 'prepared-playing-frame') {
            ticks.delete(id);
            callback();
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
      cancelAnimationFrame(tick.frame);
      if (tick.task !== undefined) clearTimeout(tick.task);
      ticks.delete(id);
    },
  };
}

function advancePresentationClock(frameRate: number | null, since: number, now: number) {
  if (!frameRate || !Number.isFinite(since)) return now;
  const period = 1000 / frameRate;
  // Keep the cadence phase; delivery jitter must not add another period to every frame.
  return since + Math.max(1, Math.floor((now - since + 0.1) / period)) * period;
}

/** Bounded request leases retain ordered publication; native transport remains an injected read. */
export function createReviewPreviewPresentation<Scene, Prepared, Captured, Completed>(
  dependencies: Dependencies<Scene, Prepared, Captured, Completed>
) {
  let state: ReviewPresentationState<Scene> | null = null;
  let pending: ReviewPresentationState<Scene> | null = null;
  const active = new Map<
    AbortController,
    { epoch: number; sceneVersion: number; request: ReviewPresentationRequest<Scene> }
  >();
  let publicationTail: Promise<void> | null = null;
  let publication: (() => void) | null = null;
  let tick: number | null = null;
  let epoch = 0;
  let sceneVersion = 0;
  let disposed = false;
  let failed = false;
  let lastPublished = -Infinity;
  let lastAdmitted = -Infinity;
  let publishedEpoch = -1;
  let publishedSceneVersion = -1;
  const current = (version: number) => !disposed && !failed && state?.visible && epoch === version;
  // Browser frame clocks can round a 30 FPS interval to 33.3 ms.
  const due = (since: number) =>
    !state?.frameRate || dependencies.now() - since >= 1000 / state.frameRate - 0.1;
  const advanceClock = (since: number) =>
    advancePresentationClock(state?.frameRate ?? null, since, dependencies.now());
  const cancelTick = () => {
    if (tick !== null) dependencies.cancelTick(tick);
    tick = null;
  };
  const schedule = () => {
    if (disposed || failed || !state?.visible || tick !== null) return;
    if (!state.playing && !state.interacting && (!pending || active.size > 0)) return;
    tick = dependencies.requestTick(
      () => {
        tick = null;
        if (!state?.visible || failed || disposed) return;
        publication?.();
        if (state.playing) pending = state;
        // A paused request is one-shot: wait until it can publish before consuming it.
        const admissionClock = state.playing || state.interacting ? lastAdmitted : lastPublished;
        const capacity =
          state.playing &&
          !state.interacting &&
          publishedEpoch === epoch &&
          publishedSceneVersion === sceneVersion
            ? (dependencies.maximumInFlight?.(state.scene) ?? 1)
            : 1;
        const draining = [...active.values()].some(
          (entry) => entry.epoch !== epoch || entry.sceneVersion !== sceneVersion
        );
        if (!draining && active.size < capacity && pending) {
          const clocked =
            state.playing && !state.interacting && !!dependencies.fillPlaybackDeadlines?.();
          if (clocked || due(admissionClock)) {
            const next = pending;
            pending = null;
            void present(next, clocked, capacity);
          }
        }
        schedule();
      },
      dependencies.allowPreparedPlayingFrames &&
        state.playing &&
        !state.interacting &&
        publishedEpoch === epoch
        ? 'prepared-playing-frame'
        : 'after-paint'
    );
  };
  const present = async (
    description: ReviewPresentationState<Scene>,
    clocked: boolean,
    capacity: 1 | 2 | 3 | 4
  ) => {
    const version = epoch;
    const admittedSceneVersion = sceneVersion;
    const controller = new AbortController();
    const request: ReviewPresentationRequest<Scene> = {
      scene: description.scene,
      generation: description.generation,
      quality:
        description.detailedPaused && !description.playing && !description.interacting
          ? 'detailed'
          : 'selected',
      time: description.pausedTime,
      ...(capacity === 3 || capacity === 4 ? { deadlineSlots: capacity } : {}),
    };
    active.set(controller, { epoch: version, sceneVersion: admittedSceneVersion, request });
    const predecessor = publicationTail;
    let finishPublicationOrder!: () => void;
    const ordering = new Promise<void>((resolve) => {
      finishPublicationOrder = resolve;
    });
    publicationTail = ordering;
    // Deadline intake can run every display tick. Its cadence must not advance the ordinary phase.
    lastAdmitted = clocked ? dependencies.now() : advanceClock(lastAdmitted);
    let prepared: ReviewPresentationLease<Prepared> | undefined;
    let captured: ReviewPresentationLease<Captured> | undefined;
    let completed: ReviewPresentationLease<Completed> | undefined;
    let predecessorReady = false;
    try {
      prepared = await dependencies.prepare(request, controller.signal);
      if (!current(version)) return;
      request.time = description.playing
        ? dependencies.sampleTime(request)
        : description.pausedTime;
      if (!Number.isFinite(request.time)) throw new Error('Invalid presentation time');
      if (!current(version) || dependencies.canCapture?.(request) === false) return;
      const capture = dependencies.capture(
        prepared.value,
        request.time,
        controller.signal,
        request
      );
      captured = capture instanceof Promise ? await capture : capture;
      if (!current(version)) return;
      completed = await dependencies.render(
        prepared.value,
        captured.value,
        request,
        controller.signal
      );
      if (predecessor) await predecessor;
      predecessorReady = true;
      if (!current(version)) return;
      const ready = dependencies.publicationReady?.(request);
      const publicationDue = () => dependencies.publicationReady?.(request) ?? due(lastPublished);
      if (!(ready ?? due(lastPublished))) {
        if (!description.playing && !description.interacting) {
          pending = state;
          return;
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
        });
        if (!current(version)) return;
      }
      if (
        dependencies.publish(completed.value, request, admittedSceneVersion !== sceneVersion) ===
        false
      )
        return;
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
      if (error instanceof ReviewObsoletePresentation) return;
      if (current(version)) {
        failed = true;
        for (const request of active.keys()) request.abort();
        pending = null;
        cancelTick();
        dependencies.onError(error);
      }
    } finally {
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
    failed = false;
    for (const request of active.keys()) request.abort();
    cancelTick();
    pending = state?.visible ? state : null;
    schedule();
  };
  return {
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
        state.interacting !== next.interacting ||
        state.frameRate !== next.frameRate ||
        state.detailedPaused !== next.detailedPaused ||
        (!next.playing && state.pausedTime !== next.pausedTime);
      // The new FPS policy follows the published phase after pending admissions are invalidated.
      if (state?.frameRate !== next.frameRate) lastAdmitted = lastPublished;
      const coalescing =
        state &&
        state.visible &&
        next.visible &&
        !state.playing &&
        !next.playing &&
        state.interacting &&
        next.interacting &&
        state.frameRate === next.frameRate &&
        state.detailedPaused === next.detailedPaused &&
        state.pausedTime === next.pausedTime &&
        dependencies.canCoalesceInteraction?.(state.scene, next.scene);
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
      state = { ...next };
      if (changed) {
        if (coalescing) {
          pending = state;
          schedule();
        } else if (adopting) {
          sceneVersion++;
          pending = state;
          schedule();
        } else invalidate();
      }
      return adopting;
    },
    invalidate,
    dispose() {
      if (disposed) return;
      disposed = true;
      epoch++;
      sceneVersion++;
      for (const request of active.keys()) request.abort();
      pending = null;
      state = null;
      cancelTick();
    },
  };
}
