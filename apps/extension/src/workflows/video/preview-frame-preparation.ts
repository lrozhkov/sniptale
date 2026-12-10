export interface ReviewFramePreparation {
  /** Resource identity inside one accepted consumer lifetime. */
  readonly key: object;
  readonly scope: object;
  readonly firstUse: number;
  readonly signal: AbortSignal;
  readonly rendersPixels?: true;
  /** Undefined waits for an input or executor. False retires a demand that needs no work. */
  /** Pixel executors may recheck this admission when an existing slot becomes free. */
  tryStart(admit?: () => boolean): Promise<unknown> | undefined | false;
  /** Advisory work may stop when the required output reaches its first use. */
  expire?(): void;
  release?(): void;
}

type Entry = {
  readonly demand: ReviewFramePreparation;
  firstUse: number;
  started: boolean;
  expired: boolean;
  cancel(): void;
};

/** Orders outstanding dependencies separately from ready-frame publication. */
export function createReviewFramePreparationScheduler(
  requestTurn: (dispatch: () => void) => void = (dispatch) => setTimeout(dispatch, 0),
  readTime?: () => number | undefined,
  canStartPixelWork?: () => boolean
) {
  const entries = new Set<Entry>();
  let pixelProducer: Entry | undefined;
  let observedTime = -Infinity;
  let scheduled = false;

  const currentTime = () => {
    const liveTime = readTime?.();
    if (liveTime !== undefined && Number.isFinite(liveTime)) observedTime = liveTime;
    return observedTime;
  };

  const finish = (entry: Entry) => {
    const { demand } = entry;
    if (!entries.delete(entry)) return;
    if (pixelProducer === entry) pixelProducer = undefined;
    demand.signal.removeEventListener('abort', entry.cancel);
    demand.release?.();
  };

  const expire = (time: number) => {
    for (const entry of entries) {
      if (entry.firstUse > time) continue;
      if (!entry.started) finish(entry);
      else if (!entry.expired && entry.demand.expire) {
        entry.expired = true;
        // The physical preparation owns its slot until its promise settles.
        entry.demand.expire();
      }
    }
  };

  const dispatch = () => {
    scheduled = false;
    expire(currentTime());
    const queued = [...entries.values()]
      .filter((entry) => !entry.started)
      .sort((a, b) => a.firstUse - b.firstUse);
    for (const entry of queued) {
      const { demand } = entry;
      if (!entries.has(entry)) continue;
      try {
        if (entry.firstUse <= currentTime() || demand.signal.aborted) {
          finish(entry);
          continue;
        }
        const rendering = demand.rendersPixels && canStartPixelWork ? canStartPixelWork : undefined;
        if (rendering && (pixelProducer || !rendering())) continue;
        entry.started = true;
        if (rendering) pixelProducer = entry;
        const admit = rendering
          ? () =>
              entries.has(entry) &&
              !demand.signal.aborted &&
              entry.firstUse > currentTime() &&
              rendering()
          : undefined;
        const running = demand.tryStart(admit);
        if (running) {
          const settled = () => {
            finish(entry);
            requestDispatch();
          };
          void running.then(settled, settled);
        } else {
          if (pixelProducer === entry) pixelProducer = undefined;
          entry.started = false;
          if (running === false || demand.signal.aborted) finish(entry);
        }
      } catch {
        finish(entry);
      }
    }
  };

  function requestDispatch() {
    if (scheduled || ![...entries.values()].some((entry) => !entry.started)) return;
    scheduled = true;
    requestTurn(dispatch);
  }

  const register = (demand: ReviewFramePreparation) => {
    if (demand.signal.aborted || demand.firstUse <= currentTime()) {
      demand.release?.();
      return;
    }
    // A scope identifies one accepted consumer lifetime. Re-observing its resource must not
    // replace an earlier first use or retain another lease for the same queued work.
    const previous = [...entries].find(
      (entry) =>
        !entry.demand.signal.aborted &&
        entry.demand.scope === demand.scope &&
        entry.demand.key === demand.key
    );
    if (previous) {
      if (previous.started) {
        // A provider can still be waiting on its physical slot. Revalidate its reservation
        // against the earliest declared use without creating another physical request.
        previous.firstUse = Math.min(previous.firstUse, demand.firstUse);
        demand.release?.();
        return;
      }
      if (previous.firstUse <= demand.firstUse) {
        demand.release?.();
        return;
      }
      finish(previous);
    }
    const entry: Entry = {
      demand,
      firstUse: demand.firstUse,
      started: false,
      expired: false,
      cancel() {
        if (!entry.started) finish(entry);
      },
    };
    entries.add(entry);
    demand.signal.addEventListener('abort', entry.cancel, { once: true });
  };

  return {
    retry: requestDispatch,
    get observedTime() {
      return currentTime();
    },
    observe(time: number) {
      observedTime = time;
      expire(time);
      requestDispatch();
    },
    offer(demand: ReviewFramePreparation) {
      register(demand);
      requestDispatch();
    },
    replaceQueued(scope: object, demands: readonly Omit<ReviewFramePreparation, 'scope'>[]) {
      for (const entry of entries) {
        if (!entry.started && entry.demand.scope === scope) finish(entry);
      }
      for (const demand of demands) register({ ...demand, scope });
      requestDispatch();
    },
  };
}
