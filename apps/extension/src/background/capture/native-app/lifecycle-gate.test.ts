import { expect, it } from 'vitest';

import {
  acquireNativeIngestionPermit,
  observeNativeIngestionAuthority,
  reserveNativeIngestionErasureExclusion,
} from './lifecycle-gate';

it('drains every active permit and makes permit and exclusion release idempotent', async () => {
  const releaseFirst = acquireNativeIngestionPermit();
  const releaseSecond = acquireNativeIngestionPermit();
  expect(releaseFirst).not.toBeNull();
  expect(releaseSecond).not.toBeNull();
  const exclusion = reserveNativeIngestionErasureExclusion();
  let drained = false;
  void exclusion.waitForActiveMutations().then(() => {
    drained = true;
  });

  releaseFirst?.();
  releaseFirst?.();
  await Promise.resolve();
  expect(drained).toBe(false);
  releaseSecond?.();
  await exclusion.waitForActiveMutations();
  expect(drained).toBe(true);
  expect(acquireNativeIngestionPermit()).toBeNull();

  exclusion.release();
  exclusion.release();
  const releaseAfter = acquireNativeIngestionPermit();
  expect(releaseAfter).not.toBeNull();
  releaseAfter?.();
  releaseAfter?.();
});

it('interrupts active render during erasure and refuses new leases until the reserve drains', async () => {
  const signal = observeNativeIngestionAuthority();
  const release = acquireNativeIngestionPermit();
  expect(signal?.aborted).toBe(false);
  const first = reserveNativeIngestionErasureExclusion();
  expect(signal?.aborted).toBe(true);
  const second = reserveNativeIngestionErasureExclusion();
  expect(observeNativeIngestionAuthority()).toBeNull();
  release?.();
  await first.waitForActiveMutations();
  first.release();
  expect(observeNativeIngestionAuthority()).toBeNull();
  second.release();
  const next = observeNativeIngestionAuthority();
  expect(next?.aborted).toBe(false);
  expect(next).not.toBe(signal);
  expect(signal?.aborted).toBe(true);
});
