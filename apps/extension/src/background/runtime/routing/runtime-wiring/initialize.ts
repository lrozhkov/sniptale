import { requestSyncCheckpointFlush } from '../../../../composition/persistence/sync-capture/checkpoint-commands';
import { createBackgroundSecretProtection } from '../../../secret-protection/composition';
import { createAiSettingsMutator } from '../../../ai/settings/mutations';
import { initializeSyncConnectionRuntime } from './sync-connection';
import {
  createDesignReviewSessionService,
  registerDesignReviewSessionPorts,
} from '../../../design-review-session/ports';
import { restorePinnedToolbarAfterNavigation } from '../../page-access/pinned-toolbar-restore';
import { registerPageRecoveryPorts } from '../../../page-recovery/ports';
import { createAudioJobService } from '../../../ai/audio/service';
import { registerAudioJobPorts } from '../../../ai/audio/port';
import { createContentTextJobService } from '../../../ai/llm/content-text-job';
import { registerContentTextPorts } from '../../../ai/llm/content-text-port';
import { createImageJobService } from '../../../ai/image/service';
import { registerImageJobPort } from '../../../ai/image/port';
import { createReviewTextJobService } from '../../../ai/llm/review-text-job';
import { registerReviewTextPorts } from '../../../ai/llm/review-text-port';
import { createLogger } from '@sniptale/platform/observability/logger';
import { initializeBackgroundContextMenus } from '../../context-menu/service';
import {
  createWebSnapshotViewerPorts,
  registerWebSnapshotViewerPorts,
} from '../../../capture/lifecycle';
import { initializePageAccessLifecycle } from '../../../page-access/lifecycle';
import { nativeIngestionPrivacyErasureCleanupAdapter } from '../../native-app/privacy-erasure';
import { getNativeAppRuntimeService } from '../../native-app/service-singleton';
import { initializeNativeAppPermissionLifecycle } from '../../native-app/permission-lifecycle';
import {
  configureNativeIngestionPrivacyErasureCleanupPort,
  configureAudioJobPrivacyErasurePort,
  configureDesignReviewSessionPrivacyErasurePort,
  configureScreenshotPrivacyErasureCleanupPort,
} from '../../../application/privacy-erasure/composition';
import { configureDownloadPort } from '../../../routing-contracts/download-port';
import { executeDownloadBlob } from '../../../capture/download/download-router';
import { registerInstallListener } from './install';
import { registerNavigationListeners } from './navigation';
import { runStartupMaintenance } from './startup';
import type { BackgroundModeState } from './shared';
import { registerTabLifecycleListeners } from './tab-lifecycle';
import {
  cleanupScreenshotModeAfterNavigation,
  disableScreenshotMode,
} from '../../tab-mode-router-screenshot';
import { clearBackgroundRuntimeTabEditingState } from '../../../application/runtime-state';
import { registerWindowBoundsListener } from './window-bounds';
import {
  createVoiceInputCoordinator,
  registerVoiceInputPorts,
} from '../../../voice-input/coordinator';
import { registerVoiceInputTelemetryPorts } from '../../../voice-input/telemetry-port';
import { registerAggregateEditorPresencePorts } from '../../../application/aggregate-promotion/ports';
import { registerExtensionCommandListener } from '../../commands';
import { subscribeToLocaleChanges } from '../../../../platform/i18n';

const logger = createLogger({ namespace: 'BackgroundRuntimeWiring' });

export function initializeBackgroundRuntime(state: BackgroundModeState): void {
  logger.log('Background service worker loaded');
  const protectionRuntime = createBackgroundSecretProtection();
  const protection = protectionRuntime.service;
  state.secretProtection = protection;
  state.aiSettingsMutator = createAiSettingsMutator(protection);
  const sync = initializeSyncConnectionRuntime(state, protection);
  protectionRuntime.bindSync(sync);
  state.syncCredentialRoute = sync.credentialRoute;
  state.syncOriginPermissionRoute = sync.originPermissionRoute;
  state.secretUnlockSync = {
    async continueSyncIntent(intent) {
      await requestSyncCheckpointFlush(intent.scope, intent.authorization);
      sync.wake();
    },
  };
  void protection.prepare().catch(() => logger.warn('Secret protection startup recovery failed'));

  // The service worker has no localStorage paint hint, so keep its translation state hydrated.
  subscribeToLocaleChanges(() => undefined);
  const audioJobs = createAudioJobService({}, protection);
  const textJobs = createReviewTextJobService({}, protection);
  const contentTextJobs = createContentTextJobService({}, protection);
  const imageJobs = createImageJobService({}, protection);
  configureAudioJobPrivacyErasurePort(audioJobs, textJobs, contentTextJobs, imageJobs);
  registerImageJobPort(imageJobs);
  registerAudioJobPorts(audioJobs);
  registerReviewTextPorts(textJobs);
  registerContentTextPorts(contentTextJobs);
  configureDownloadPort({ executeDownloadBlob });
  runStartupMaintenance(state, logger);
  registerInstallListener(logger);
  registerTabLifecycleListeners(state, logger);
  registerNavigationListeners(state);
  registerWindowBoundsListener();
  const voiceInput = createVoiceInputCoordinator(
    undefined,
    undefined,
    undefined,
    undefined,
    protection
  );
  state.voiceInputRuntime = voiceInput;
  registerVoiceInputPorts(voiceInput);
  registerVoiceInputTelemetryPorts();
  registerAggregateEditorPresencePorts();
  registerPageRecoveryPorts();
  const designReviewSessions = createDesignReviewSessionService();
  configureDesignReviewSessionPrivacyErasurePort(designReviewSessions);
  registerDesignReviewSessionPorts(designReviewSessions, async (tabId) => {
    await restorePinnedToolbarAfterNavigation(tabId, state, true);
  });
  registerExtensionCommandListener(state);
  initializePageAccessLifecycle(logger);
  configureScreenshotPrivacyErasureCleanupPort({
    disableScreenshotMode: (tabId, runtimeState) =>
      disableScreenshotMode(
        tabId,
        runtimeState.screenshotModeState,
        runtimeState.viewportState,
        runtimeState.viewportOwnerState,
        runtimeState.webSnapshotViewerPorts
      ),
  });
  configureNativeIngestionPrivacyErasureCleanupPort(nativeIngestionPrivacyErasureCleanupAdapter);
  initializeNativeAppPermissionLifecycle(getNativeAppRuntimeService());
  const viewerPorts = state.webSnapshotViewerPorts ?? createWebSnapshotViewerPorts();
  registerWebSnapshotViewerPorts(viewerPorts, (tabId) => {
    clearBackgroundRuntimeTabEditingState(state, tabId);
    void cleanupScreenshotModeAfterNavigation(
      tabId,
      state.screenshotModeState,
      state.viewportState,
      state.viewportOwnerState,
      viewerPorts,
      'viewer-disconnect'
    ).catch(() => logger.warn('Failed to release Library viewer preparation'));
  });
  initializeBackgroundContextMenus({
    captureGuardState: state.captureGuardState,
    screenshotModeState: state.screenshotModeState,
    viewportOwnerState: state.viewportOwnerState,
    viewportState: state.viewportState,
  });
}
