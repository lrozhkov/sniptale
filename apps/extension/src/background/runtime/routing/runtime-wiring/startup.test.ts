const prepareTranslations = vi.hoisted(() => vi.fn(async (): Promise<void> => undefined));
vi.mock('../../../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../../../platform/i18n')>()),
  prepareTranslations,
}));
import { expect, it, vi } from 'vitest';

const migrateHighlighterSystemPresetCatalog = vi.hoisted(() => vi.fn(async () => true));
const migrateCalloutSystemPresetCatalog = vi.hoisted(() => vi.fn(async () => true));
const migrateStepBadgeSystemPresetCatalog = vi.hoisted(() => vi.fn(async () => true));
const ensureActivePageAccessRuntime = vi.hoisted(() => vi.fn(async () => undefined));
const recoverPendingVideoRecordingCameraPeerCleanup = vi.hoisted(() => vi.fn(async () => true));
const reconcileRetiredProjectExport = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('../../../media/video/runtime/handlers/export/reconcile', () => ({
  reconcileRetiredProjectExport,
}));
const recoverScenarioAssetPublications = vi.hoisted(() => vi.fn(async () => 0));
vi.mock('../../../../composition/persistence/scenario/aggregate-mutations', async (original) => ({
  ...(await original<
    typeof import('../../../../composition/persistence/scenario/aggregate-mutations')
  >()),
  recoverScenarioAssetPublications,
}));
const startDraftMaintenance = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('./draft-maintenance', () => ({ startDraftMaintenance }));

vi.mock('../../../../composition/persistence/highlighter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../composition/persistence/highlighter')>()),
  migrateHighlighterSystemPresetCatalog,
}));

vi.mock('../../../../composition/persistence/callout-presets', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../composition/persistence/callout-presets')>()),
  migrateCalloutSystemPresetCatalog,
}));

vi.mock('../../../../composition/persistence/step-badge-presets', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../../composition/persistence/step-badge-presets')
  >()),
  migrateStepBadgeSystemPresetCatalog,
}));

vi.mock('../../../page-access/service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../page-access/service')>()),
  ensureActivePageAccessRuntime,
}));

vi.mock('../../../media/video/content-surface/camera-peer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../media/video/content-surface/camera-peer')>()),
  recoverPendingVideoRecordingCameraPeerCleanup,
}));

import {
  cleanupCapture,
  cleanupExpiredProjectExportInputs,
  flushMicrotasks,
  initializeBackgroundRuntimeWiringMocks,
  initializeAiStorageAccess,
  reconcileCaptureJobDownloadOnStartup,
  reconcileCaptureJobsOnStartup,
  recoverInterruptedSessions,
  recoverVideoCaptureSurfaceOnStartup,
  resetVideoRecordingRuntimeState,
  createModeState,
} from '../../../../../../../tooling/test/support/background-runtime-wiring.test-support';
import { runStartupMaintenance } from './startup';
import { createViewerPortRegistration } from '../../../capture/page-preparation/viewer-ports.test-support';

const actionRecovery = vi.hoisted(() => {
  const complete = vi.fn().mockResolvedValue(undefined);
  return { begin: vi.fn(() => complete), complete };
});
vi.mock('../../../media/video/runtime/session-state/badge-state/recovery', () => ({
  beginActionRecovery: actionRecovery.begin,
}));

const logger = {
  log: vi.fn(),
  warn: vi.fn(),
};

it('runs startup maintenance and warns when maintenance promises reject', async () => {
  const state = createModeState();
  initializeBackgroundRuntimeWiringMocks.ensurePersistentStorage.mockRejectedValue(
    new Error('persist failed')
  );
  vi.mocked(state.scenarioSessionService.recoverPendingAssets).mockRejectedValueOnce(
    new Error('inventory failed')
  );
  recoverScenarioAssetPublications.mockRejectedValueOnce(new Error('replay failed'));
  startDraftMaintenance.mockRejectedValueOnce(new Error('alarm setup failed'));
  reconcileRetiredProjectExport.mockRejectedValueOnce(new Error('export ledger failed'));
  cleanupExpiredProjectExportInputs.mockRejectedValue(new Error('export input cleanup failed'));
  recoverInterruptedSessions.mockRejectedValue(new Error('recovery failed'));
  recoverVideoCaptureSurfaceOnStartup.mockRejectedValue(new Error('surface recovery failed'));
  reconcileCaptureJobsOnStartup.mockRejectedValue(new Error('capture reconcile failed'));
  initializeAiStorageAccess.mockRejectedValue(new Error('ai init failed'));
  migrateStepBadgeSystemPresetCatalog.mockRejectedValue(new Error('step badge migration failed'));

  runStartupMaintenance(state, logger);
  await flushMicrotasks();
  await flushMicrotasks();

  expect(startDraftMaintenance).toHaveBeenCalledWith(logger);
  expect(state.scenarioSessionService.recoverPendingAssets).toHaveBeenCalledOnce();
  expect(recoverScenarioAssetPublications).toHaveBeenCalledOnce();
  expect(logger.warn).toHaveBeenCalledWith(
    'Scenario pending asset cleanup failed',
    expect.any(Error)
  );
  expect(logger.warn).toHaveBeenCalledWith(
    'Scenario publication recovery failed',
    expect.any(Error)
  );
  expect(reconcileRetiredProjectExport).toHaveBeenCalledOnce();
  expect(logger.warn).toHaveBeenCalledWith(
    'Retired export reconciliation failed (non-critical)',
    expect.any(Error)
  );
  expect(cleanupExpiredProjectExportInputs).toHaveBeenCalledOnce();
  expect(recoverInterruptedSessions).toHaveBeenCalledOnce();
  expect(reconcileCaptureJobsOnStartup).toHaveBeenCalledWith({
    cleanupInterruptedCapture: cleanupCapture,
    reconcileExportingDownload: reconcileCaptureJobDownloadOnStartup,
  });
  expect(initializeAiStorageAccess).toHaveBeenCalledOnce();
  expect(migrateHighlighterSystemPresetCatalog).toHaveBeenCalledOnce();
  expect(migrateCalloutSystemPresetCatalog).toHaveBeenCalledOnce();
  expect(migrateStepBadgeSystemPresetCatalog).toHaveBeenCalledOnce();
  expect(resetVideoRecordingRuntimeState).toHaveBeenCalledOnce();
  expect(actionRecovery.begin).toHaveBeenCalledBefore(resetVideoRecordingRuntimeState);
  expect(resetVideoRecordingRuntimeState).toHaveBeenCalledBefore(
    recoverVideoCaptureSurfaceOnStartup
  );
  expect(actionRecovery.complete).toHaveBeenCalledWith(
    prepareTranslations.mock.results[0]!.value,
    recoverVideoCaptureSurfaceOnStartup.mock.results[0]!.value
  );
  expect(recoverPendingVideoRecordingCameraPeerCleanup).toHaveBeenCalledOnce();
  expect(recoverVideoCaptureSurfaceOnStartup).toHaveBeenCalledWith(ensureActivePageAccessRuntime);
  expect(logger.warn).toHaveBeenCalledWith(
    'Failed to request persistent storage',
    expect.any(Error)
  );
  expect(logger.warn).toHaveBeenCalledWith(
    'Draft maintenance scheduling failed',
    expect.any(Error)
  );
  expect(logger.warn).toHaveBeenCalledWith(
    'Project export input cleanup failed (non-critical)',
    expect.any(Error)
  );
  expect(logger.warn).toHaveBeenCalledWith(
    'Diagnostics recovery failed (non-critical)',
    expect.any(Error)
  );
  expect(logger.warn).toHaveBeenCalledWith(
    'Capture job reconciliation failed (non-critical)',
    expect.any(Error)
  );
  expect(logger.warn).toHaveBeenCalledWith(
    'AI storage initialization failed (non-critical)',
    expect.any(Error)
  );
  expect(logger.warn).toHaveBeenCalledWith(
    'Step badge preset catalog migration failed (non-critical)',
    expect.any(Error)
  );
  expect(logger.warn).toHaveBeenCalledWith(
    'Capture surface recovery failed; new preset mutations remain blocked',
    expect.any(Error)
  );
});

it('resets reconstructible and disposable state during startup maintenance', () => {
  const state = createModeState();
  state.captureGuardState.isCapturing = true;
  state.webSnapshotViewerPorts?.set(7, createViewerPortRegistration({}));

  runStartupMaintenance(state, logger);

  expect(state.highlighterModeState).toEqual(new Map());
  expect(state.quickEditModeState).toEqual(new Map());
  expect(state.screenshotModeState).toEqual(new Map());
  expect(state.viewportState).toEqual(new Map());
  expect(state.captureGuardState.isCapturing).toBe(false);
  expect(state.webSnapshotViewerPorts).toEqual(new Map());
});

it('prepares translated preset migrations without delaying recording recovery', async () => {
  vi.clearAllMocks();
  let complete!: () => void;
  prepareTranslations.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      complete = resolve;
    })
  );
  runStartupMaintenance(createModeState(), logger);
  expect(migrateHighlighterSystemPresetCatalog).not.toHaveBeenCalled();
  expect(migrateCalloutSystemPresetCatalog).not.toHaveBeenCalled();
  expect(migrateStepBadgeSystemPresetCatalog).not.toHaveBeenCalled();
  expect(resetVideoRecordingRuntimeState).toHaveBeenCalledOnce();
  expect(actionRecovery.begin).toHaveBeenCalledBefore(resetVideoRecordingRuntimeState);
  expect(resetVideoRecordingRuntimeState).toHaveBeenCalledBefore(
    recoverVideoCaptureSurfaceOnStartup
  );
  expect(actionRecovery.complete).toHaveBeenCalledWith(
    prepareTranslations.mock.results[0]!.value,
    recoverVideoCaptureSurfaceOnStartup.mock.results[0]!.value
  );
  expect(recoverVideoCaptureSurfaceOnStartup).toHaveBeenCalledOnce();
  complete();
  await flushMicrotasks();
  expect(migrateHighlighterSystemPresetCatalog).toHaveBeenCalledOnce();
  expect(migrateCalloutSystemPresetCatalog).toHaveBeenCalledOnce();
  expect(migrateStepBadgeSystemPresetCatalog).toHaveBeenCalledOnce();
});
