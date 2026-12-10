import { expect, it } from 'vitest';
import { createReviewPreviewFrameExecution } from './preview-frame-execution';

it('keeps FIFO exclusivity between independent GPU executions', async () => {
  const owner = createReviewPreviewFrameExecution(2);
  const signal = new AbortController().signal;
  const first = await owner.acquire(false, signal);
  const second = await owner.acquire(false, signal);
  const order: string[] = [];
  const exclusive = owner.acquire(true, signal).then((release) => {
    order.push('exclusive');
    return release;
  });
  const later = owner.acquire(false, signal).then((release) => {
    order.push('later');
    return release;
  });
  first();
  await Promise.resolve();
  expect(order).toEqual([]);
  second();
  const finishExclusive = await exclusive;
  expect(order).toEqual(['exclusive']);
  finishExclusive();
  const finishLater = await later;
  expect(order).toEqual(['exclusive', 'later']);
  finishLater();
  finishLater();
  const resumed = await Promise.all([owner.acquire(false, signal), owner.acquire(false, signal)]);
  for (const release of resumed) release();
});

it('removes a cancelled waiter without releasing an executing lease', async () => {
  const owner = createReviewPreviewFrameExecution(2);
  const activeController = new AbortController();
  const active = await owner.acquire(false, activeController.signal);
  const waitingController = new AbortController();
  const waiting = owner.acquire(true, waitingController.signal);
  waitingController.abort();
  await expect(waiting).rejects.toBe(waitingController.signal.reason);
  const other = await owner.acquire(false, new AbortController().signal);
  other();
  activeController.abort();
  let started = false;
  const next = owner.acquire(true, new AbortController().signal).then((release) => {
    started = true;
    return release;
  });
  await Promise.resolve();
  expect(started).toBe(false);
  active();
  (await next)();
});

it('rejects an already aborted acquisition and preserves serial capacity', async () => {
  const owner = createReviewPreviewFrameExecution(1);
  const controller = new AbortController();
  controller.abort();
  expect(() => owner.acquire(false, controller.signal)).toThrow();
  const signal = new AbortController().signal;
  const first = await owner.acquire(false, signal);
  let started = false;
  const next = owner.acquire(false, signal).then((release) => {
    started = true;
    return release;
  });
  await Promise.resolve();
  expect(started).toBe(false);
  first();
  (await next)();
});

it('reserves the next shared slot for an admitted dependency without increasing capacity', async () => {
  const owner = createReviewPreviewFrameExecution(2);
  const signal = new AbortController().signal;
  const first = await owner.acquire(false, signal);
  const second = await owner.acquire(false, signal);
  let foregroundStarted = false;
  const foreground = owner.acquire(false, signal).then((release) => {
    foregroundStarted = true;
    return release;
  });
  const reserved = owner.reserveSharedPreparation(() => true, signal);
  expect(reserved).toBeDefined();
  expect(owner.reserveSharedPreparation(() => true, signal)).toBeUndefined();
  first();
  const prep = await reserved;
  expect(prep).toBeTypeOf('function');
  expect(foregroundStarted).toBe(false);
  second();
  const releaseForeground = await foreground;
  expect(foregroundStarted).toBe(true);
  releaseForeground();
  prep!();
});

it.each(['reserve lost', 'cancelled'] as const)(
  'returns the free slot to foreground when the dependency is %s',
  async (reason) => {
    const owner = createReviewPreviewFrameExecution(2);
    const signal = new AbortController().signal;
    const interest = new AbortController();
    let permitted = true;
    const first = await owner.acquire(false, signal);
    const second = await owner.acquire(false, signal);
    const foreground = owner.acquire(false, signal);
    const reserved = owner.reserveSharedPreparation(() => permitted, interest.signal);
    expect(reserved).toBeDefined();
    if (reason === 'reserve lost') permitted = false;
    else interest.abort();
    first();
    expect(await reserved).toBeUndefined();
    (await foreground)();
    second();
  }
);

it.each(['submission', 'release'] as const)(
  'admits the next shared draw only after prior %s',
  async (event) => {
    const owner = createReviewPreviewFrameExecution(2);
    const signal = new AbortController().signal;
    const first = await owner.acquire(false, signal, true);
    const cancelled = new AbortController();
    const cancelledWait = owner.acquire(false, cancelled.signal, true);
    cancelled.abort();
    await expect(cancelledWait).rejects.toBe(cancelled.signal.reason);
    let admitted = false;
    const next = owner.acquire(false, signal, true).then((lease) => {
      admitted = true;
      return lease;
    });
    await Promise.resolve();
    expect(admitted).toBe(false);
    if (event === 'submission') first.submitted();
    else first();
    const second = await next;
    expect(admitted).toBe(true);
    first();
    second.submitted();
    second();
  }
);
