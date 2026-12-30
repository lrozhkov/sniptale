import { beforeEach, expect, it, vi } from 'vitest';
import { acquireNativeIngestionPermit } from '../../capture/native-app/lifecycle-gate';

const mocks = vi.hoisted(() => ({
  quiesceForPrivacyErasure: vi.fn(),
  interruptNativeRender: vi.fn(),
  interruptServer: vi.fn(),
}));

vi.mock('./render-server', () => ({ renderServer: { interrupt: mocks.interruptServer } }));
vi.mock('./render-job', () => ({
  interruptNativeRender: mocks.interruptNativeRender,
}));

vi.mock('./service-singleton', () => ({
  getNativeAppRuntimeService: () => ({
    quiesceForPrivacyErasure: mocks.quiesceForPrivacyErasure,
  }),
}));

import { nativeIngestionPrivacyErasureCleanupAdapter } from './privacy-erasure';

beforeEach(() => {
  vi.clearAllMocks();
});

it('revokes native runtime authority before reporting verified cleanup', async () => {
  await expect(nativeIngestionPrivacyErasureCleanupAdapter.cleanup()).resolves.toEqual([
    {
      id: 'native-ingestion-runtime-state',
      remainingCount: 0,
      severity: 'required',
      status: 'verified-empty',
    },
  ]);
  expect(mocks.quiesceForPrivacyErasure).toHaveBeenCalledOnce();
});

it('stops offline recovery on reservation before draining its cleanup permit', async () => {
  const release = acquireNativeIngestionPermit();
  if (!release) throw new Error('Missing native reservation');
  const exclusion = nativeIngestionPrivacyErasureCleanupAdapter.reserveErasureExclusion();
  try {
    expect(mocks.interruptNativeRender).toHaveBeenCalledOnce();
    expect(mocks.interruptServer).toHaveBeenCalledOnce();
    expect(mocks.quiesceForPrivacyErasure).not.toHaveBeenCalled();
    expect(acquireNativeIngestionPermit()).toBeNull();
    release();
    await exclusion.waitForActiveMutations();
    await nativeIngestionPrivacyErasureCleanupAdapter.cleanup();
    expect(mocks.interruptNativeRender).toHaveBeenCalledBefore(mocks.quiesceForPrivacyErasure);
  } finally {
    release();
    exclusion.release();
  }
});
