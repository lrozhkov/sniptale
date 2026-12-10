interface OrderedExportFrameLease {
  release(): void;
}

type PendingRenderResult<Frame> = { ok: true; frame: Frame } | { ok: false; error: unknown };

/**
 * Bounded ordered export drain: overlaps up to `maximumInFlightCompose` (1 or 2)
 * future composes with the current ordered encode/audio consumer, preserving
 * strict timeline ordering, earliest-failure precedence, and single release of
 * every lease.
 */
export async function drainOrderedExportFrames<Item, Frame extends OrderedExportFrameLease>(args: {
  items: Iterable<Item>;
  signal: AbortSignal;
  overlap: boolean;
  maximumInFlightCompose?: 1 | 2;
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

  const maxCompose: 1 | 2 = args.maximumInFlightCompose === 2 ? 2 : 1;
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

  const pending: Array<{ item: Item; promise: Promise<PendingRenderResult<Frame>> }> = [];
  let iteratorDone = false;
  const fillPending = () => {
    while (pending.length < maxCompose && !iteratorDone && !child.signal.aborted) {
      const nextStep = iterator.next();
      if (nextStep.done) {
        iteratorDone = true;
        break;
      }
      pending.push({ item: nextStep.value, promise: startRender(nextStep.value) });
    }
  };
  const drainPending = async () => {
    const remaining = pending.splice(0);
    if (!remaining.length) return;
    const settled = await Promise.all(remaining.map((entry) => entry.promise));
    for (const result of settled) if (result.ok) result.frame.release();
  };

  try {
    args.signal.throwIfAborted();
    pending.push({ item: firstStep.value, promise: startRender(firstStep.value) });
    fillPending();

    while (pending.length > 0) {
      const current = pending.shift()!;
      const currentResult = await current.promise;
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
        const consumePromise = args.consume(current.item, currentFrame);
        fillPending();
        await consumePromise;
        args.signal.throwIfAborted();
      } catch (error) {
        consumeFailure = { error };
      } finally {
        releaseCurrent();
      }

      if (consumeFailure) {
        child.abort(args.signal.aborted ? args.signal.reason : consumeFailure.error);
        await drainPending();
        throw args.signal.aborted ? args.signal.reason : consumeFailure.error;
      }

      args.onConsumed?.(current.item);
    }
  } finally {
    if (!child.signal.aborted && (args.signal.aborted || pending.length > 0)) {
      child.abort(args.signal.aborted ? args.signal.reason : undefined);
    }
    args.signal.removeEventListener('abort', abortChild);
    await drainPending();
  }
}
