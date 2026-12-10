import { describe, expect, it, vi } from 'vitest';
import { drainOrderedExportFrames } from './ordered-export-frames';

async function flushMicrotasks(ticks = 8) {
  for (let i = 0; i < ticks; i += 1) await Promise.resolve();
}

type ParallelOrderedExportArgs<Item, Frame extends { release(): void }> = Parameters<
  typeof drainOrderedExportFrames<Item, Frame>
>[0] & {
  maximumInFlightCompose?: 1 | 2;
};

function runParallelOrderedExport<Item, Frame extends { release(): void }>(
  args: ParallelOrderedExportArgs<Item, Frame>
) {
  return drainOrderedExportFrames(args);
}

describe('drainOrderedExportFrames', () => {
  it('overlaps at most one future render with one ordered consumer and bounds leases to two', async () => {
    const consume0Entered = Promise.withResolvers<void>();
    const consume0Gate = Promise.withResolvers<void>();
    const render1Gate = Promise.withResolvers<void>();

    const rendered: number[] = [];
    const consumed: number[] = [];
    const progress: number[] = [];
    const releases: ReturnType<typeof vi.fn>[] = [];
    let activeRenders = 0;
    let peakRenders = 0;
    let activeLeases = 0;
    let peakLeases = 0;

    const run = drainOrderedExportFrames({
      items: [0, 1, 2, 3],
      signal: new AbortController().signal,
      overlap: true,
      render: async (item) => {
        activeRenders += 1;
        peakRenders = Math.max(peakRenders, activeRenders);
        rendered.push(item);
        try {
          if (item === 1) await render1Gate.promise;
        } finally {
          activeRenders -= 1;
        }
        activeLeases += 1;
        peakLeases = Math.max(peakLeases, activeLeases);
        let released = false;
        const release = vi.fn(() => {
          if (released) return;
          released = true;
          activeLeases -= 1;
        });
        releases.push(release);
        return { item, release };
      },
      consume: async (item, frame) => {
        expect(frame.item).toBe(item);
        if (item === 0) {
          consume0Entered.resolve();
          await consume0Gate.promise;
        }
        consumed.push(item);
      },
      onConsumed: (item) => {
        progress.push(item);
      },
    });

    let started1DuringConsume0 = false;
    let started2BeforeRelease0 = false;
    let started2AfterRender1Ready = false;
    let peakDuringConsume0 = 0;
    try {
      await consume0Entered.promise;
      await flushMicrotasks();
      started1DuringConsume0 = rendered.includes(1);
      started2BeforeRelease0 = rendered.includes(2);
      render1Gate.resolve();
      await flushMicrotasks();
      peakDuringConsume0 = peakLeases;
      started2AfterRender1Ready = rendered.includes(2);
    } finally {
      render1Gate.resolve();
      consume0Gate.resolve();
    }

    await run;
    expect(started1DuringConsume0).toBe(true);
    expect(started2BeforeRelease0).toBe(false);
    expect(started2AfterRender1Ready).toBe(false);
    expect(peakDuringConsume0).toBe(2);
    expect(peakLeases).toBe(2);
    expect(peakRenders).toBe(1);
    expect(activeLeases).toBe(0);
    expect(consumed).toEqual([0, 1, 2, 3]);
    expect(progress).toEqual([0, 1, 2, 3]);
    expect(releases).toHaveLength(4);
    expect(releases.every((release) => release.mock.calls.length === 1)).toBe(true);
  });

  it('keeps serial mode strictly one-at-a-time when overlap is false', async () => {
    const consume0Entered = Promise.withResolvers<void>();
    const consume0Gate = Promise.withResolvers<void>();
    const rendered: number[] = [];
    let activeLeases = 0;
    let peakLeases = 0;

    const run = drainOrderedExportFrames({
      items: [0, 1, 2],
      signal: new AbortController().signal,
      overlap: false,
      render: async (item) => {
        rendered.push(item);
        activeLeases += 1;
        peakLeases = Math.max(peakLeases, activeLeases);
        return {
          release: vi.fn(() => {
            activeLeases -= 1;
          }),
        };
      },
      consume: async (item) => {
        if (item === 0) {
          consume0Entered.resolve();
          await consume0Gate.promise;
        }
      },
    });

    let started1DuringConsume0 = false;
    try {
      await consume0Entered.promise;
      await flushMicrotasks();
      started1DuringConsume0 = rendered.includes(1);
    } finally {
      consume0Gate.resolve();
    }

    await run;
    expect(started1DuringConsume0).toBe(false);
    expect(peakLeases).toBe(1);
    expect(activeLeases).toBe(0);
  });

  it.each(['ready-lease', 'future-error'] as const)(
    'aborts child signal, drains future render (%s), releases leases once, and preserves current failure',
    async (futureOutcome) => {
      const unhandled: unknown[] = [];
      const onUnhandled = (reason: unknown) => unhandled.push(reason);
      process.on('unhandledRejection', onUnhandled);

      const consume0Entered = Promise.withResolvers<void>();
      const consume0Gate = Promise.withResolvers<void>();
      const render1Gate = Promise.withResolvers<void>();
      const releases: ReturnType<typeof vi.fn>[] = [];
      let childSignalFor1: AbortSignal | undefined;
      let activeLeases = 0;

      const run = drainOrderedExportFrames({
        items: [0, 1, 2],
        signal: new AbortController().signal,
        overlap: true,
        render: async (item, signal) => {
          if (item === 1) {
            childSignalFor1 = signal;
            await render1Gate.promise;
            if (futureOutcome === 'future-error') throw new Error('future-render-failed');
          }
          activeLeases += 1;
          const release = vi.fn(() => {
            activeLeases -= 1;
          });
          releases.push(release);
          return { release };
        },
        consume: async (item) => {
          if (item === 0) {
            consume0Entered.resolve();
            await consume0Gate.promise;
            throw new Error('current-consume-failed');
          }
        },
      });

      let childAbortedBeforeFutureSettled = false;
      try {
        await consume0Entered.promise;
        await flushMicrotasks();
        consume0Gate.resolve();
        await flushMicrotasks();
        childAbortedBeforeFutureSettled = childSignalFor1?.aborted === true;
        render1Gate.resolve();
        await expect(run).rejects.toThrow('current-consume-failed');
        await flushMicrotasks();
      } finally {
        consume0Gate.resolve();
        render1Gate.resolve();
        process.off('unhandledRejection', onUnhandled);
      }

      expect(childAbortedBeforeFutureSettled).toBe(true);
      expect(activeLeases).toBe(0);
      expect(releases).toHaveLength(futureOutcome === 'ready-lease' ? 2 : 1);
      expect(releases.every((release) => release.mock.calls.length === 1)).toBe(true);
      expect(unhandled).toEqual([]);
    }
  );

  it('completes current frame before surfacing a future render failure', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);

    const consume0Entered = Promise.withResolvers<void>();
    const consume0Gate = Promise.withResolvers<void>();
    const render1Gate = Promise.withResolvers<void>();
    const consumed: number[] = [];
    const progress: number[] = [];
    const releases: ReturnType<typeof vi.fn>[] = [];

    let settled = false;
    const run = drainOrderedExportFrames({
      items: [0, 1, 2],
      signal: new AbortController().signal,
      overlap: true,
      render: async (item) => {
        if (item === 1) {
          await render1Gate.promise;
          throw new Error('render-1-failed');
        }
        const release = vi.fn();
        releases.push(release);
        return { release };
      },
      consume: async (item) => {
        if (item === 0) {
          consume0Entered.resolve();
          await consume0Gate.promise;
        }
        consumed.push(item);
      },
      onConsumed: (item) => {
        progress.push(item);
      },
    });
    void run.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      }
    );

    let settledBeforeConsume0Done = false;
    try {
      await consume0Entered.promise;
      await flushMicrotasks();
      render1Gate.resolve();
      await flushMicrotasks();
      settledBeforeConsume0Done = settled;
      consume0Gate.resolve();
      await expect(run).rejects.toThrow('render-1-failed');
      await flushMicrotasks();
    } finally {
      render1Gate.resolve();
      consume0Gate.resolve();
      process.off('unhandledRejection', onUnhandled);
    }

    expect(settledBeforeConsume0Done).toBe(false);
    expect(consumed).toEqual([0]);
    expect(progress).toEqual([0]);
    expect(releases).toHaveLength(1);
    expect(releases[0]).toHaveBeenCalledOnce();
    expect(unhandled).toEqual([]);
  });

  it('aborts child signal and releases both leases once on external abort', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);

    const controller = new AbortController();
    const consume0Entered = Promise.withResolvers<void>();
    const consume0Gate = Promise.withResolvers<void>();
    const render1Gate = Promise.withResolvers<void>();
    const releases: ReturnType<typeof vi.fn>[] = [];
    let childSignalFor1: AbortSignal | undefined;
    let activeLeases = 0;

    const run = drainOrderedExportFrames({
      items: [0, 1, 2],
      signal: controller.signal,
      overlap: true,
      render: async (item, signal) => {
        if (item === 1) {
          childSignalFor1 = signal;
          await render1Gate.promise;
        }
        activeLeases += 1;
        const release = vi.fn(() => {
          activeLeases -= 1;
        });
        releases.push(release);
        return { release };
      },
      consume: async (item) => {
        if (item === 0) {
          consume0Entered.resolve();
          await consume0Gate.promise;
        }
      },
    });

    try {
      await consume0Entered.promise;
      await flushMicrotasks();
      render1Gate.resolve();
      await flushMicrotasks();
      controller.abort();
      consume0Gate.resolve();
      await expect(run).rejects.toMatchObject({ name: 'AbortError' });
      await flushMicrotasks();
    } finally {
      render1Gate.resolve();
      consume0Gate.resolve();
      process.off('unhandledRejection', onUnhandled);
    }

    expect(childSignalFor1?.aborted).toBe(true);
    expect(activeLeases).toBe(0);
    expect(releases).toHaveLength(2);
    expect(releases.every((release) => release.mock.calls.length === 1)).toBe(true);
    expect(unhandled).toEqual([]);
  });

  it('does not abort child signal on successful completion with no outstanding work', async () => {
    const parent = new AbortController();
    const signals: AbortSignal[] = [];

    await drainOrderedExportFrames({
      items: [0, 1, 2],
      signal: parent.signal,
      overlap: true,
      render: async (_item, signal) => {
        signals.push(signal);
        return { release: vi.fn() };
      },
      consume: async () => undefined,
    });

    expect(signals).toHaveLength(3);
    expect(signals[0]).toBeInstanceOf(AbortSignal);
    expect(signals[0]).not.toBe(parent.signal);
    expect(signals.every((signal) => signal === signals[0] && !signal.aborted)).toBe(true);
  });

  it('does no work for an empty iterable', async () => {
    const render = vi.fn();
    const consume = vi.fn();
    await drainOrderedExportFrames({
      items: [],
      signal: new AbortController().signal,
      overlap: true,
      render,
      consume,
    });
    expect(render).not.toHaveBeenCalled();
    expect(consume).not.toHaveBeenCalled();
  });
});

describe('two-in-flight compose ordered export drain', () => {
  it('submits two renders before first completes and caps budget at two active plus one consumed', async () => {
    const render0Entered = Promise.withResolvers<void>();
    const render0Gate = Promise.withResolvers<void>();
    const render1Entered = Promise.withResolvers<void>();
    const render1Gate = Promise.withResolvers<void>();
    const render2Entered = Promise.withResolvers<void>();
    const render2Gate = Promise.withResolvers<void>();
    const consume0Entered = Promise.withResolvers<void>();
    const consume0Gate = Promise.withResolvers<void>();

    const rendered: number[] = [];
    const consumed: number[] = [];
    const progress: number[] = [];
    const releases: ReturnType<typeof vi.fn>[] = [];
    let activeRenders = 0;
    let peakRenders = 0;
    let activeLeases = 0;
    let peakLeases = 0;
    let activeTotal = 0;
    let peakTotal = 0;

    const run = runParallelOrderedExport({
      items: [0, 1, 2, 3],
      signal: new AbortController().signal,
      overlap: true,
      maximumInFlightCompose: 2,
      render: async (item) => {
        activeRenders += 1;
        peakRenders = Math.max(peakRenders, activeRenders);
        activeTotal += 1;
        peakTotal = Math.max(peakTotal, activeTotal);
        rendered.push(item);
        try {
          if (item === 0) {
            render0Entered.resolve();
            await render0Gate.promise;
          } else if (item === 1) {
            render1Entered.resolve();
            await render1Gate.promise;
          } else if (item === 2) {
            render2Entered.resolve();
            await render2Gate.promise;
          }
        } finally {
          activeRenders -= 1;
        }
        activeLeases += 1;
        peakLeases = Math.max(peakLeases, activeLeases);
        let released = false;
        const release = vi.fn(() => {
          if (released) return;
          released = true;
          activeLeases -= 1;
          activeTotal -= 1;
        });
        releases.push(release);
        return { item, release };
      },
      consume: async (item, frame) => {
        expect(frame.item).toBe(item);
        if (item === 0) {
          consume0Entered.resolve();
          await consume0Gate.promise;
        }
        consumed.push(item);
      },
      onConsumed: (item) => {
        progress.push(item);
      },
    });

    let bothSubmittedBefore0Done = false;
    let started2Before0Done = false;
    let started2DuringConsume0 = false;
    let started3WhileBudgetFull = false;
    let peakBudgetDuringConsume0 = 0;
    try {
      await render0Entered.promise;
      await Promise.race([render1Entered.promise, flushMicrotasks(32)]);
      bothSubmittedBefore0Done = rendered.includes(0) && rendered.includes(1) && peakRenders === 2;
      started2Before0Done = rendered.includes(2);

      render0Gate.resolve();
      await consume0Entered.promise;
      await Promise.race([render2Entered.promise, flushMicrotasks(32)]);
      started2DuringConsume0 = rendered.includes(2);
      started3WhileBudgetFull = rendered.includes(3);

      render1Gate.resolve();
      render2Gate.resolve();
      await flushMicrotasks(32);
      peakBudgetDuringConsume0 = peakTotal;
      started3WhileBudgetFull = started3WhileBudgetFull || rendered.includes(3);
    } finally {
      render0Gate.resolve();
      render1Gate.resolve();
      render2Gate.resolve();
      consume0Gate.resolve();
    }

    await run;
    expect(bothSubmittedBefore0Done).toBe(true);
    expect(started2Before0Done).toBe(false);
    expect(started2DuringConsume0).toBe(true);
    expect(started3WhileBudgetFull).toBe(false);
    expect(peakRenders).toBe(2);
    expect(peakBudgetDuringConsume0).toBeLessThanOrEqual(3);
    expect(peakTotal).toBeLessThanOrEqual(3);
    expect(peakLeases).toBeLessThanOrEqual(3);
    expect(activeLeases).toBe(0);
    expect(consumed).toEqual([0, 1, 2, 3]);
    expect(progress).toEqual([0, 1, 2, 3]);
    expect(releases).toHaveLength(4);
    expect(releases.every((release) => release.mock.calls.length === 1)).toBe(true);
  });

  it('publishes ready current frame even while future render remains blocked', async () => {
    const render0Entered = Promise.withResolvers<void>();
    const render0Gate = Promise.withResolvers<void>();
    const render1Entered = Promise.withResolvers<void>();
    const render1Gate = Promise.withResolvers<void>();
    const consume0Done = Promise.withResolvers<void>();

    const rendered: number[] = [];
    const consumed: number[] = [];
    const progress: number[] = [];
    const releases: ReturnType<typeof vi.fn>[] = [];

    const run = runParallelOrderedExport({
      items: [0, 1, 2],
      signal: new AbortController().signal,
      overlap: true,
      maximumInFlightCompose: 2,
      render: async (item) => {
        rendered.push(item);
        if (item === 0) {
          render0Entered.resolve();
          await render0Gate.promise;
        } else if (item === 1) {
          render1Entered.resolve();
          await render1Gate.promise;
        }
        const release = vi.fn();
        releases.push(release);
        return { item, release };
      },
      consume: async (item) => {
        consumed.push(item);
      },
      onConsumed: (item) => {
        progress.push(item);
        if (item === 0) consume0Done.resolve();
      },
    });

    let started1Before0Done = false;
    let released0While1Blocked = false;
    let progress0While1Blocked = false;
    try {
      await render0Entered.promise;
      await Promise.race([render1Entered.promise, flushMicrotasks(32)]);
      started1Before0Done = rendered.includes(1);

      render0Gate.resolve();
      await consume0Done.promise;
      await flushMicrotasks(16);
      released0While1Blocked = releases[0]?.mock.calls.length === 1;
      progress0While1Blocked = progress.includes(0);
    } finally {
      render0Gate.resolve();
      render1Gate.resolve();
    }

    await run;
    expect(started1Before0Done).toBe(true);
    expect(released0While1Blocked).toBe(true);
    expect(progress0While1Blocked).toBe(true);
    expect(consumed).toEqual([0, 1, 2]);
    expect(progress).toEqual([0, 1, 2]);
    expect(releases).toHaveLength(3);
    expect(releases.every((release) => release.mock.calls.length === 1)).toBe(true);
  });

  it('aborts and drains both pending renders on consume failure without leaking leases', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);

    const consume0Entered = Promise.withResolvers<void>();
    const consume0Gate = Promise.withResolvers<void>();
    const render1Gate = Promise.withResolvers<void>();
    const render2Entered = Promise.withResolvers<void>();
    const render2Gate = Promise.withResolvers<void>();

    const rendered: number[] = [];
    const releases: ReturnType<typeof vi.fn>[] = [];
    const childSignals: AbortSignal[] = [];
    let activeLeases = 0;
    let settled = false;

    const run = runParallelOrderedExport({
      items: [0, 1, 2, 3],
      signal: new AbortController().signal,
      overlap: true,
      maximumInFlightCompose: 2,
      render: async (item, signal) => {
        rendered.push(item);
        childSignals.push(signal);
        if (item === 1) await render1Gate.promise;
        if (item === 2) {
          render2Entered.resolve();
          await render2Gate.promise;
        }
        activeLeases += 1;
        const release = vi.fn(() => {
          activeLeases -= 1;
        });
        releases.push(release);
        return { item, release };
      },
      consume: async (item) => {
        if (item === 0) {
          consume0Entered.resolve();
          await consume0Gate.promise;
          throw new Error('consume-0-failed');
        }
      },
    });
    void run.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      }
    );

    let bothFutureStarted = false;
    let childAbortedWhilePending = false;
    let settledBeforeDrainDone = false;
    try {
      await consume0Entered.promise;
      await Promise.race([render2Entered.promise, flushMicrotasks(32)]);
      bothFutureStarted = rendered.includes(1) && rendered.includes(2);

      consume0Gate.resolve();
      await flushMicrotasks(32);
      childAbortedWhilePending = childSignals.every((signal) => signal.aborted);
      settledBeforeDrainDone = settled;

      render1Gate.resolve();
      render2Gate.resolve();
      await expect(run).rejects.toThrow('consume-0-failed');
      await flushMicrotasks(16);
    } finally {
      consume0Gate.resolve();
      render1Gate.resolve();
      render2Gate.resolve();
      process.off('unhandledRejection', onUnhandled);
    }

    expect(bothFutureStarted).toBe(true);
    expect(childAbortedWhilePending).toBe(true);
    expect(settledBeforeDrainDone).toBe(false);
    expect(activeLeases).toBe(0);
    expect(releases).toHaveLength(3);
    expect(releases.every((release) => release.mock.calls.length === 1)).toBe(true);
    expect(unhandled).toEqual([]);
  });

  it('finishes frame 0 before surfacing earlier failure from in-flight frame 1', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);

    const render0Entered = Promise.withResolvers<void>();
    const render0Gate = Promise.withResolvers<void>();
    const render1Entered = Promise.withResolvers<void>();
    const render1Gate = Promise.withResolvers<void>();
    const consume0Entered = Promise.withResolvers<void>();
    const consume0Gate = Promise.withResolvers<void>();

    const rendered: number[] = [];
    const consumed: number[] = [];
    const progress: number[] = [];
    const releases: ReturnType<typeof vi.fn>[] = [];
    let activeLeases = 0;
    let settled = false;

    const run = runParallelOrderedExport({
      items: [0, 1, 2],
      signal: new AbortController().signal,
      overlap: true,
      maximumInFlightCompose: 2,
      render: async (item) => {
        rendered.push(item);
        if (item === 0) {
          render0Entered.resolve();
          await render0Gate.promise;
        } else if (item === 1) {
          render1Entered.resolve();
          await render1Gate.promise;
          throw new Error('render-1-failed');
        }
        activeLeases += 1;
        const release = vi.fn(() => {
          activeLeases -= 1;
        });
        releases.push(release);
        return { item, release };
      },
      consume: async (item) => {
        if (item === 0) {
          consume0Entered.resolve();
          await consume0Gate.promise;
        }
        consumed.push(item);
      },
      onConsumed: (item) => {
        progress.push(item);
      },
    });
    void run.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      }
    );

    let started1Before0Done = false;
    let settledBeforeConsume0Done = false;
    try {
      await render0Entered.promise;
      await Promise.race([render1Entered.promise, flushMicrotasks(32)]);
      started1Before0Done = rendered.includes(1);

      render1Gate.resolve();
      await flushMicrotasks(16);
      render0Gate.resolve();
      await consume0Entered.promise;
      await flushMicrotasks(16);
      settledBeforeConsume0Done = settled;

      consume0Gate.resolve();
      await expect(run).rejects.toThrow('render-1-failed');
      await flushMicrotasks(16);
    } finally {
      render0Gate.resolve();
      render1Gate.resolve();
      consume0Gate.resolve();
      process.off('unhandledRejection', onUnhandled);
    }

    expect(started1Before0Done).toBe(true);
    expect(settledBeforeConsume0Done).toBe(false);
    expect(consumed).toEqual([0]);
    expect(progress).toEqual([0]);
    expect(activeLeases).toBe(0);
    expect(releases.every((release) => release.mock.calls.length === 1)).toBe(true);
    expect(unhandled).toEqual([]);
  });

  it('aborts child and releases all three active leases once on external abort', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);

    const controller = new AbortController();
    const consume0Entered = Promise.withResolvers<void>();
    const consume0Gate = Promise.withResolvers<void>();
    const render1Gate = Promise.withResolvers<void>();
    const render2Entered = Promise.withResolvers<void>();
    const render2Gate = Promise.withResolvers<void>();

    const rendered: number[] = [];
    const releases: ReturnType<typeof vi.fn>[] = [];
    const childSignals: AbortSignal[] = [];
    let activeLeases = 0;

    const run = runParallelOrderedExport({
      items: [0, 1, 2, 3],
      signal: controller.signal,
      overlap: true,
      maximumInFlightCompose: 2,
      render: async (item, signal) => {
        rendered.push(item);
        childSignals.push(signal);
        if (item === 1) await render1Gate.promise;
        if (item === 2) {
          render2Entered.resolve();
          await render2Gate.promise;
        }
        activeLeases += 1;
        const release = vi.fn(() => {
          activeLeases -= 1;
        });
        releases.push(release);
        return { item, release };
      },
      consume: async (item) => {
        if (item === 0) {
          consume0Entered.resolve();
          await consume0Gate.promise;
        }
      },
    });

    let bothFutureStarted = false;
    try {
      await consume0Entered.promise;
      await Promise.race([render2Entered.promise, flushMicrotasks(32)]);
      bothFutureStarted = rendered.includes(1) && rendered.includes(2);

      render1Gate.resolve();
      render2Gate.resolve();
      await flushMicrotasks(32);
      controller.abort();
      consume0Gate.resolve();
      await expect(run).rejects.toMatchObject({ name: 'AbortError' });
      await flushMicrotasks(16);
    } finally {
      render1Gate.resolve();
      render2Gate.resolve();
      consume0Gate.resolve();
      process.off('unhandledRejection', onUnhandled);
    }

    expect(bothFutureStarted).toBe(true);
    expect(childSignals.every((signal) => signal.aborted)).toBe(true);
    expect(activeLeases).toBe(0);
    expect(releases).toHaveLength(3);
    expect(releases.every((release) => release.mock.calls.length === 1)).toBe(true);
    expect(unhandled).toEqual([]);
  });
});
