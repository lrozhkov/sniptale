import { expect, it, vi } from 'vitest';
import { createReviewFramePreparationScheduler } from './preview-frame-preparation';

function fixture(readTime?: () => number | undefined, canRender?: () => boolean) {
  const turns: (() => void)[] = [];
  const scheduler = createReviewFramePreparationScheduler(
    (turn) => turns.push(turn),
    readTime,
    canRender
  );
  const step = () => turns.shift()?.();
  const demand = (firstUse: number, tryStart: () => Promise<unknown> | undefined) => {
    const lifetime = new AbortController();
    return {
      key: {},
      scope: {},
      firstUse,
      tryStart,
      signal: lifetime.signal,
      release: vi.fn(),
      lifetime,
    };
  };
  return { scheduler, step, demand, turns };
}

it('lends one advisory rendering slot only while the ready-frame reserve allows it', async () => {
  let headroom = false;
  const f = fixture(undefined, () => headroom);
  const rendering = Promise.withResolvers<void>();
  const first = {
    ...f.demand(
      3,
      vi.fn(() => rendering.promise)
    ),
    rendersPixels: true as const,
  };
  const next = {
    ...f.demand(
      4,
      vi.fn(() => Promise.resolve())
    ),
    rendersPixels: true as const,
  };
  const source = f.demand(
    5,
    vi.fn(() => Promise.resolve())
  );
  f.scheduler.offer(first);
  f.scheduler.offer(next);
  f.scheduler.offer(source);
  f.step();
  expect(source.tryStart).toHaveBeenCalledOnce();
  expect(first.tryStart).not.toHaveBeenCalled();
  expect(next.tryStart).not.toHaveBeenCalled();
  headroom = true;
  f.scheduler.retry();
  f.step();
  expect(first.tryStart).toHaveBeenCalledOnce();
  expect(next.tryStart).not.toHaveBeenCalled();
  headroom = false;
  rendering.resolve();
  await rendering.promise;
  f.step();
  expect(next.tryStart).not.toHaveBeenCalled();
  headroom = true;
  f.scheduler.retry();
  f.step();
  expect(next.tryStart).toHaveBeenCalledOnce();
});

it('uses the live clock at dispatch even when no new frame observed the deadline', () => {
  let time = 2;
  const f = fixture(() => time);
  const expired = f.demand(
    2.4,
    vi.fn(() => Promise.resolve())
  );
  const future = f.demand(
    2.8,
    vi.fn(() => Promise.resolve())
  );
  f.scheduler.observe(time);
  f.scheduler.offer(expired);
  f.scheduler.offer(future);
  time = 2.5;
  f.step();
  expect(expired.tryStart).not.toHaveBeenCalled();
  expect(expired.release).toHaveBeenCalledOnce();
  expect(future.tryStart).toHaveBeenCalledOnce();
});

it('requires shared headroom for all advisory pixel work even with distinct owners', async () => {
  let headroom = false;
  const f = fixture(undefined, () => headroom);
  const prepared = Promise.withResolvers<void>();
  const presentation = {
    ...f.demand(
      3,
      vi.fn(() => prepared.promise)
    ),
    rendersPixels: true as const,
  };
  const otherOwner = {
    ...f.demand(
      4,
      vi.fn(() => Promise.resolve())
    ),
    rendersPixels: true as const,
  };
  f.scheduler.offer(presentation);
  f.scheduler.offer(otherOwner);
  f.step();
  expect(presentation.tryStart).not.toHaveBeenCalled();
  expect(otherOwner.tryStart).not.toHaveBeenCalled();
  headroom = true;
  f.scheduler.retry();
  f.step();
  expect(presentation.tryStart).toHaveBeenCalledOnce();
  expect(otherOwner.tryStart).not.toHaveBeenCalled();
  prepared.resolve();
  await prepared.promise;
  f.step();
  expect(otherOwner.tryStart).toHaveBeenCalledOnce();
});

it('exposes the live clock to deferred resource admission without a new scheduler dispatch', () => {
  let time = 2;
  const f = fixture(() => time);
  f.scheduler.observe(time);
  time = 3;
  expect(f.scheduler.observedTime).toBe(3);
  time = 1;
  expect(f.scheduler.observedTime).toBe(1);
});

it('orders first use, joins equivalent demands and starts other available resources', async () => {
  const f = fixture();
  const firstReceived = Promise.withResolvers<void>();
  const started: string[] = [];
  let busy = false;
  const first = f.demand(3, () => {
    started.push('first');
    busy = true;
    return firstReceived.promise;
  });
  const next = f.demand(4, () => {
    if (busy) return;
    started.push('next');
    return Promise.resolve();
  });
  const independent = f.demand(5, () => {
    started.push('independent');
    return Promise.resolve();
  });
  const duplicate = { ...first, tryStart: vi.fn(), release: vi.fn() };
  f.scheduler.offer(next);
  f.scheduler.offer(independent);
  f.scheduler.offer(first);
  f.scheduler.offer(duplicate);
  f.scheduler.observe(1);
  expect(f.turns).toHaveLength(1);
  f.step();
  expect(started).toEqual(['first', 'independent']);
  expect(duplicate.tryStart).not.toHaveBeenCalled();
  expect(duplicate.release).toHaveBeenCalledOnce();

  busy = false;
  firstReceived.resolve();
  await firstReceived.promise;
  f.step();
  expect(started).toEqual(['first', 'independent', 'next']);
  await Promise.resolve();
  for (const work of [first, independent, next]) expect(work.release).toHaveBeenCalledOnce();
});

it('does not lose an earlier deadline when the same logical dependency is observed again', () => {
  const f = fixture();
  const started: string[] = [];
  const late = f.demand(5, () => {
    started.push('late');
    return Promise.resolve();
  });
  const early = {
    ...late,
    firstUse: 3,
    tryStart: () => {
      started.push('early');
      return Promise.resolve();
    },
    release: vi.fn(),
  };
  const other = f.demand(4, () => {
    started.push('other');
    return Promise.resolve();
  });
  f.scheduler.offer(late);
  f.scheduler.offer(other);
  f.scheduler.offer(early);
  f.scheduler.observe(2);
  f.step();
  expect(started).toEqual(['early', 'other']);
  expect(late.release).toHaveBeenCalledOnce();
});

it('updates the first-use deadline of a submitted reservation before its executor grants a slot', () => {
  let time = 1;
  const f = fixture(
    () => time,
    () => true
  );
  const settled = Promise.withResolvers<void>();
  let admit: (() => boolean) | undefined;
  const late = {
    ...f.demand(5, () => settled.promise),
    rendersPixels: true as const,
    tryStart: (check?: () => boolean) => {
      admit = check;
      return settled.promise;
    },
  };
  f.scheduler.offer(late);
  f.step();
  expect(admit?.()).toBe(true);
  const early = { ...late, firstUse: 3, tryStart: vi.fn(), release: vi.fn() };
  f.scheduler.offer(early);
  time = 3;
  expect(admit?.()).toBe(false);
  expect(early.tryStart).not.toHaveBeenCalled();
  expect(early.release).toHaveBeenCalledOnce();
  settled.resolve();
});

it('keeps a valid later observation when an obsolete earlier offer arrives', () => {
  const f = fixture(() => 4);
  const later = f.demand(
    5,
    vi.fn(() => Promise.resolve())
  );
  const expired = { ...later, firstUse: 3, tryStart: vi.fn(), release: vi.fn() };
  f.scheduler.offer(later);
  f.scheduler.offer(expired);
  f.step();
  expect(later.tryStart).toHaveBeenCalledOnce();
  expect(expired.tryStart).not.toHaveBeenCalled();
  expect(expired.release).toHaveBeenCalledOnce();
});

it('does not let a cancelled submitted observation suppress another active consumer', async () => {
  const f = fixture();
  const done = Promise.withResolvers<void>();
  const retired = f.demand(3, () => done.promise);
  const active = {
    ...f.demand(
      4,
      vi.fn(() => Promise.resolve())
    ),
    scope: retired.scope,
    key: retired.key,
  };
  f.scheduler.offer(retired);
  f.step();
  retired.lifetime.abort();
  f.scheduler.offer(active);
  f.step();
  expect(active.tryStart).toHaveBeenCalledOnce();
  expect(retired.release).not.toHaveBeenCalled();
  done.resolve();
  await done.promise;
  expect(retired.release).toHaveBeenCalledOnce();
});

it('admits a new revision of a dependency while the retired revision drains', async () => {
  const f = fixture();
  const done = Promise.withResolvers<void>();
  const previous = f.demand(3, () => done.promise);
  const current = {
    ...f.demand(
      4,
      vi.fn(() => Promise.resolve())
    ),
    key: previous.key,
  };
  f.scheduler.offer(previous);
  f.step();

  previous.lifetime.abort();
  f.scheduler.offer(current);
  f.step();
  expect(current.tryStart).toHaveBeenCalledOnce();
  expect(previous.release).not.toHaveBeenCalled();

  done.resolve();
  await done.promise;
  expect(previous.release).toHaveBeenCalledOnce();
  expect(current.release).toHaveBeenCalledOnce();
});

it('replaces queued observations while a compatible submitted dependency settles', async () => {
  const f = fixture();
  const done = Promise.withResolvers<void>();
  const running = f.demand(3, () => done.promise);
  const obsolete = f.demand(4, vi.fn());
  const current = f.demand(
    4,
    vi.fn(() => Promise.resolve())
  );
  f.scheduler.replaceQueued(running.scope, [running]);
  f.step();
  f.scheduler.replaceQueued(running.scope, [obsolete]);
  f.scheduler.replaceQueued(running.scope, [current]);
  f.step();
  expect(obsolete.tryStart).not.toHaveBeenCalled();
  expect(obsolete.release).toHaveBeenCalledOnce();
  expect(current.tryStart).toHaveBeenCalledOnce();
  expect(running.release).not.toHaveBeenCalled();
  done.resolve();
  await done.promise;
  expect(running.release).toHaveBeenCalledOnce();
});

it('releases obsolete queued inputs and retains submitted inputs until the provider settles', async () => {
  const f = fixture();
  const complete = Promise.withResolvers<void>();
  const held = f.demand(5, () => complete.promise);
  const expired = f.demand(4, vi.fn());
  const obsolete = f.demand(6, vi.fn());
  for (const work of [held, expired, obsolete]) f.scheduler.offer(work);
  obsolete.lifetime.abort();
  f.scheduler.observe(4);
  f.scheduler.observe(2);
  f.step();
  for (const work of [expired, obsolete]) {
    expect(work.tryStart).not.toHaveBeenCalled();
    expect(work.release).toHaveBeenCalledOnce();
  }
  held.lifetime.abort();
  expect(held.release).not.toHaveBeenCalled();
  complete.reject(new Error('Cancelled by the provider'));
  await Promise.resolve();
  expect(held.release).toHaveBeenCalledOnce();
});

it('rechecks the same pixel admission at a later executor slot grant', () => {
  let time = 1;
  let headroom = true;
  const f = fixture(
    () => time,
    () => headroom
  );
  const pending = Promise.withResolvers<void>();
  let stillAdmissible: (() => boolean) | undefined;
  const work = {
    ...f.demand(3, () => pending.promise),
    rendersPixels: true as const,
    tryStart: (admit?: () => boolean) => {
      stillAdmissible = admit;
      return pending.promise;
    },
  };
  f.scheduler.offer(work);
  f.step();
  expect(stillAdmissible?.()).toBe(true);
  headroom = false;
  expect(stillAdmissible?.()).toBe(false);
  headroom = true;
  time = 3;
  expect(stillAdmissible?.()).toBe(false);
  time = 1;
  work.lifetime.abort();
  expect(stillAdmissible?.()).toBe(false);
  pending.resolve();
});

it('cancels an expired advisory owner without lending its physical slot before settlement', async () => {
  const f = fixture(undefined, () => true);
  const pending = Promise.withResolvers<void>();
  const first = {
    ...f.demand(
      2,
      vi.fn(() => pending.promise)
    ),
    rendersPixels: true as const,
    expire: vi.fn(),
  };
  const next = {
    ...f.demand(
      3,
      vi.fn(() => Promise.resolve())
    ),
    rendersPixels: true as const,
  };
  f.scheduler.observe(1);
  f.scheduler.offer(first);
  f.scheduler.offer(next);
  f.step();
  expect(first.tryStart).toHaveBeenCalledOnce();
  f.scheduler.observe(2);
  f.scheduler.observe(2.1);
  f.step();
  expect(first.expire).toHaveBeenCalledOnce();
  expect(first.release).not.toHaveBeenCalled();
  expect(next.tryStart).not.toHaveBeenCalled();
  pending.resolve();
  await pending.promise;
  f.step();
  expect(first.release).toHaveBeenCalledOnce();
  expect(next.tryStart).toHaveBeenCalledOnce();
});
