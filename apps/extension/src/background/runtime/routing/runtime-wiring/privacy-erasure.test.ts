import { beforeEach, expect, it, vi } from 'vitest';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import type { LocalDataErasureResponse } from '../../../../contracts/messaging/privacy-erasure';
import { createBackgroundRuntimeState } from '../../../application/runtime-state';
import {
  configureNativeIngestionPrivacyErasureCleanupPort,
  configureScreenshotPrivacyErasureCleanupPort,
  configureSecretProtectionPrivacyErasurePort,
  configureSyncPrivacyErasurePort,
} from '../../../application/privacy-erasure/composition';
import { routeLocalDataErasureMessage } from '../../../application/privacy-erasure/route';
import { eraseLocalExtensionDataFromBackground } from './privacy-erasure';

const io = vi.hoisted(() => {
  const reserve = () => ({ release() {}, async waitForActiveMutations() {} });
  const release = vi.fn();
  const participant = { reserveErasureExclusion: reserve, cleanup: async () => [] };
  return {
    participant,
    media: { ...participant, cleanup: vi.fn(async () => []) },
    reserveExport: vi.fn(() => ({ ...reserve(), release })),
    release,
    cancelExport: vi.fn(async () => undefined),
    clearExport: vi.fn(async () => undefined),
    quickTabs: vi.fn<() => number[]>(() => []),
    disable: vi.fn(async () => undefined),
    storage: vi.fn(),
  };
});

vi.mock('../../../media/privacy-erasure/cleanup', () => ({
  mediaPrivacyErasureCleanupAdapter: io.media,
}));
vi.mock('../../../capture/page-package/job/lifecycle-gate', () => ({
  reservePopupExportErasureExclusion: io.reserveExport,
}));
vi.mock('../../../capture/page-package/job', () => ({
  requestActivePagePackageJobCancellationForPrivacyErasure: io.cancelExport,
  erasePopupExportJobState: io.clearExport,
}));
vi.mock('../../../capture/quick-actions/flow/surface', () => ({
  getQuickActionSurfaceTransactionTabIds: io.quickTabs,
}));
vi.mock('../../../capture-surface', () => ({
  getCaptureSurfaceService: () => ({
    releaseOwners: async () => undefined,
    hasOwnerLease: () => false,
  }),
}));
vi.mock('../../../capture-surface/screenshot-session', () => ({
  getScreenshotSurfaceSessionTabIds: () => [],
}));
vi.mock('../../../storage/capture-surface', () => ({ readCaptureSurfaceJournal: async () => [] }));
vi.mock('../../../diagnostics/privacy-erasure/cleanup', () => ({
  diagnosticsPrivacyErasureCleanupAdapter: io.participant,
}));
vi.mock('../../../page-recovery/service', () => ({ pageRecoveryService: io.participant }));
vi.mock('../../../../composition/persistence/privacy-erasure/cleanup', () => ({
  createPrivacyErasureStorageCleanupAdapter: () => ({ cleanup: io.storage }),
}));

const request = {
  type: MessageType.ERASE_LOCAL_EXTENSION_DATA,
  includeAiProviderSecrets: true,
  preservePreferences: false,
} as const;
const cleared = {
  success: true,
  participants: [],
  failedRequiredParticipantIds: [],
  indexedDbStoresCleared: 1,
  localStorageKeysRemoved: [],
  sessionStorageKeysRemoved: [],
  syncStorageKeysRemoved: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  io.storage.mockResolvedValue(cleared);
  configureSecretProtectionPrivacyErasurePort({
    reserveErasure: () => ({ release() {}, async prepare() {} }),
  });
  configureSyncPrivacyErasurePort({
    reserveErasureExclusion: () => ({ release() {}, async quiesce() {} }),
  });
  configureNativeIngestionPrivacyErasureCleanupPort(io.participant);
  configureScreenshotPrivacyErasureCleanupPort({ disableScreenshotMode: io.disable });
});

it('serializes routed and direct erasure through one worker while reserving both immediately', async () => {
  const state = createBackgroundRuntimeState();
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  io.storage.mockImplementationOnce(async () => {
    started.resolve();
    await finish.promise;
    return cleared;
  });
  const response = Promise.withResolvers<LocalDataErasureResponse | undefined>();
  const routed = routeLocalDataErasureMessage(
    { ...request, preservePreferences: true },
    (reply) => response.resolve(reply),
    state,
    eraseLocalExtensionDataFromBackground
  );
  expect(routed).toBe(true);
  const direct = eraseLocalExtensionDataFromBackground(request, state);
  expect(io.reserveExport).toHaveBeenCalledTimes(2);
  await started.promise;
  expect(io.cancelExport).toHaveBeenCalledOnce();
  expect(io.media.cleanup).toHaveBeenCalledExactlyOnceWith(state);
  expect(io.clearExport).toHaveBeenCalledOnce();
  expect(io.release).not.toHaveBeenCalled();
  finish.resolve();
  await expect(response.promise).resolves.toMatchObject({ success: true });
  await expect(direct).resolves.toMatchObject({ success: true });
  expect(io.release).toHaveBeenCalledTimes(2);
  expect(io.cancelExport).toHaveBeenCalledTimes(2);
  expect(io.release.mock.invocationCallOrder[0]).toBeLessThan(
    io.cancelExport.mock.invocationCallOrder[1]!
  );
  expect(io.storage.mock.calls).toEqual([
    [{ includeAiProviderSecrets: true, preservePreferences: true }],
    [{ includeAiProviderSecrets: true, preservePreferences: false }],
  ]);
});

it('refuses persistent erasure while a quick action remains and retries after release', async () => {
  const state = createBackgroundRuntimeState();
  state.quickEditModeState.set(17, true);
  io.quickTabs.mockReturnValueOnce([17]).mockReturnValueOnce([17]);
  const refused = await eraseLocalExtensionDataFromBackground(request, state);
  expect(refused.failedRequiredParticipantIds).toEqual(['background-runtime-state']);
  expect(io.disable).toHaveBeenCalledExactlyOnceWith(17, state);
  expect(io.clearExport).toHaveBeenCalledBefore(io.disable);
  expect(io.storage).not.toHaveBeenCalled();
  expect(state.quickEditModeState.get(17)).toBe(true);
  expect(io.release).toHaveBeenCalledOnce();
  await expect(eraseLocalExtensionDataFromBackground(request, state)).resolves.toMatchObject({
    success: true,
  });
  expect(io.storage).toHaveBeenCalledOnce();
  expect(state.quickEditModeState.has(17)).toBe(false);
  expect(io.release).toHaveBeenCalledTimes(2);
});
