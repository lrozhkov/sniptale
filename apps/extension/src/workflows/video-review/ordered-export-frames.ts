interface OrderedExportFrameLease {
  release(): void;
}

type PendingRenderResult<Frame> = { ok: true; frame: Frame } | { ok: false; error: unknown };

/**
 * Bounded two-frame ordered export drain: overlaps at most one future compose
 * with the current ordered encode/audio consumer, preserving strict timeline
 * ordering, earliest-failure precedence, and single release of every lease.
 */
export async function drainOrderedExportFrames<Item, Frame extends OrderedExportFrameLease>(args: {
  items: Iterable<Item>;
  signal: AbortSignal;
  overlap: boolean;
  render(item: Item, signal: AbortSignal): Promise<Frame>;
  consume(item: Item, frame: Frame): Promise<void>;
  onConsumed?(item: Item): void;
}): Promise<void> {
  if (!args.overlap) {
    for (const item of args.items) {
      args.signal.throwIfAborted();
      const frame = await args.render(item, args.signal);
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        frame.release();
      };
      try {
        args.signal.throwIfAborted();
        await args.consume(item, frame);
      } finally {
        release();
      }
      args.onConsumed?.(item);
    }
    return;
  }

  const iterator = args.items[Symbol.iterator]();
  const firstStep = iterator.next();
  if (firstStep.done) return;

  const child = new AbortController();
  const abortChild = () => child.abort(args.signal.reason);
  if (args.signal.aborted) child.abort(args.signal.reason);
  else args.signal.addEventListener('abort', abortChild, { once: true });

  const startRender = (item: Item): Promise<PendingRenderResult<Frame>> => {
    try {
      return args.render(item, child.signal).then(
        (frame): PendingRenderResult<Frame> => ({ ok: true, frame }),
        (error): PendingRenderResult<Frame> => ({ ok: false, error })
      );
    } catch (error) {
      return Promise.resolve({ ok: false, error });
    }
  };

  let currentItem: Item = firstStep.value;
  let currentPending: Promise<PendingRenderResult<Frame>> | null = null;
  let nextItem: Item | undefined;
  let hasNext = false;
  let nextPending: Promise<PendingRenderResult<Frame>> | null = null;

  try {
    args.signal.throwIfAborted();
    currentPending = startRender(currentItem);

    while (currentPending) {
      const currentResult = await currentPending;
      currentPending = null;
      if (!currentResult.ok) throw args.signal.aborted ? args.signal.reason : currentResult.error;
      const currentFrame = currentResult.frame;

      let currentReleased = false;
      const releaseCurrent = () => {
        if (currentReleased) return;
        currentReleased = true;
        currentFrame.release();
      };

      let consumeFailure: { error: unknown } | null = null;
      try {
        args.signal.throwIfAborted();
        const nextStep = iterator.next();
        const consumePromise = args.consume(currentItem, currentFrame);
        if (!nextStep.done && !child.signal.aborted) {
          hasNext = true;
          nextItem = nextStep.value;
          nextPending = startRender(nextItem);
        } else {
          hasNext = false;
          nextItem = undefined;
          nextPending = null;
        }
        await consumePromise;
        args.signal.throwIfAborted();
      } catch (error) {
        consumeFailure = { error };
      } finally {
        releaseCurrent();
      }

      if (consumeFailure) {
        child.abort(args.signal.aborted ? args.signal.reason : consumeFailure.error);
        if (nextPending) {
          const future = await nextPending;
          nextPending = null;
          if (future.ok) future.frame.release();
        }
        throw args.signal.aborted ? args.signal.reason : consumeFailure.error;
      }

      args.onConsumed?.(currentItem);

      if (hasNext && nextPending) {
        currentItem = nextItem as Item;
        currentPending = nextPending;
        nextPending = null;
        nextItem = undefined;
        hasNext = false;
      }
    }
  } finally {
    if (!child.signal.aborted && (args.signal.aborted || currentPending || nextPending)) {
      child.abort(args.signal.aborted ? args.signal.reason : undefined);
    }
    args.signal.removeEventListener('abort', abortChild);
    if (currentPending) {
      const settled = await currentPending;
      if (settled.ok) settled.frame.release();
    }
    if (nextPending) {
      const settled = await nextPending;
      if (settled.ok) settled.frame.release();
    }
  }
}
