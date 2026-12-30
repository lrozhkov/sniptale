import { beginActionRecovery } from '../../../media/video/runtime/session-state/badge-state/recovery';
import { prepareTranslations } from '../../../../platform/i18n';
import { recoverScenarioAssetPublications } from '../../../../composition/persistence/scenario/aggregate-mutations';
import { ensurePersistentStorage } from '../../../../composition/persistence/infrastructure/indexed-db/core';
import { removeRetiredSynchronizedSettings } from '../../../../composition/persistence/settings';
import { startDraftMaintenance } from './draft-maintenance';
import {
  initializeAiStorageAccess,
  readAiStorageReadiness,
} from '../../../../composition/persistence/ai-settings/init';
import { migrateHighlighterSystemPresetCatalog } from '../../../../composition/persistence/highlighter';
import { migrateCalloutSystemPresetCatalog } from '../../../../composition/persistence/callout-presets';
import { migrateStepBadgeSystemPresetCatalog } from '../../../../composition/persistence/step-badge-presets';
import { reconcileRetiredProjectExport } from '../../../media/video/runtime/handlers/export/reconcile';
import { cleanupExpiredProjectExportInputs } from '../../../../composition/persistence/project-export-inputs';
import {
  cleanupCapture,
  reconcileCaptureJobDownloadOnStartup,
  reconcileCaptureJobsOnStartup,
} from '../../../capture/lifecycle';
import { recoverInterruptedSessions } from '../../../diagnostics/lifecycle';
import { clearRetiredFullPageCaptureLease } from '../../../storage/full-page-capture';
import { clearRetiredDiagnosticSnapshots } from '../../../storage/diagnostics/active-sessions';
import { recoverInterruptedPagePackageJob } from '../../../capture/page-package/job/recovery';
import { reconcileBackgroundRuntimeStartupState } from '../../../application/runtime-state';
import {
  recoverVideoCaptureSurfaceOnStartup,
  resetVideoRecordingRuntimeState,
} from '../../../media/lifecycle';
import { type BackgroundModeState, type RuntimeWiringLogger } from './shared';
import { ensureActivePageAccessRuntime } from '../../../page-access/service';
import { recoverPendingVideoRecordingCameraPeerCleanup } from '../../../media/video/content-surface/camera-peer';

export function runStartupMaintenance(
  state: BackgroundModeState,
  logger: RuntimeWiringLogger
): void {
  reconcileBackgroundRuntimeStartupState(state);

  state.scenarioSessionService.recoverPendingAssets().catch((error) => {
    logger.warn('Scenario pending asset cleanup failed', error);
  });
  recoverScenarioAssetPublications().catch((error) => {
    logger.warn('Scenario publication recovery failed', error);
  });

  Promise.all([clearRetiredFullPageCaptureLease(), clearRetiredDiagnosticSnapshots()]).catch(
    (error) => {
      logger.warn('Retired diagnostics state cleanup failed (non-critical)', error);
    }
  );
  removeRetiredSynchronizedSettings().catch((error) => {
    logger.warn('Retired synchronized settings cleanup failed (non-critical)', error);
  });
  recoverInterruptedPagePackageJob().catch((error) => {
    logger.warn('Page Package restart reconciliation failed (non-critical)', error);
  });

  ensurePersistentStorage().catch((error) => {
    logger.warn('Failed to request persistent storage', error);
  });

  void startDraftMaintenance(logger).catch((error: unknown) => {
    logger.warn('Draft maintenance scheduling failed', error);
  });

  reconcileRetiredProjectExport().catch((error) => {
    logger.warn('Retired export reconciliation failed (non-critical)', error);
  });
  cleanupExpiredProjectExportInputs().catch((error) => {
    logger.warn('Project export input cleanup failed (non-critical)', error);
  });

  recoverInterruptedSessions().catch((error) => {
    logger.warn('Diagnostics recovery failed (non-critical)', error);
  });

  reconcileCaptureJobsOnStartup({
    cleanupInterruptedCapture: cleanupCapture,
    reconcileExportingDownload: reconcileCaptureJobDownloadOnStartup,
  }).catch((error) => {
    logger.warn('Capture job reconciliation failed (non-critical)', error);
  });

  const aiPreparation = state.secretProtection
    ? state.secretProtection.prepare().then(async () => {
        if ((await readAiStorageReadiness()).requiresReset)
          await state.secretProtection?.resetParticipant('ai');
        await initializeAiStorageAccess();
      })
    : initializeAiStorageAccess();
  aiPreparation.catch((error) => {
    logger.warn('AI storage initialization failed (non-critical)', error);
  });

  const presetTranslations = prepareTranslations('background');
  presetTranslations
    .then(() => migrateHighlighterSystemPresetCatalog())
    .catch((error) => {
      logger.warn('Highlighter preset catalog migration failed (non-critical)', error);
    });

  presetTranslations
    .then(() => migrateCalloutSystemPresetCatalog())
    .catch((error) => {
      logger.warn('Callout preset catalog migration failed (non-critical)', error);
    });

  presetTranslations
    .then(() => migrateStepBadgeSystemPresetCatalog())
    .catch((error) => {
      logger.warn('Step badge preset catalog migration failed (non-critical)', error);
    });

  const restoreAction = beginActionRecovery();
  resetVideoRecordingRuntimeState();
  recoverPendingVideoRecordingCameraPeerCleanup().catch((error) => {
    logger.warn('Embedded camera peer retirement recovery failed', error);
  });
  const surface = recoverVideoCaptureSurfaceOnStartup(ensureActivePageAccessRuntime);
  void restoreAction(presetTranslations, surface);
  surface.catch((error) => {
    logger.warn('Capture surface recovery failed; new preset mutations remain blocked', error);
  });
}
