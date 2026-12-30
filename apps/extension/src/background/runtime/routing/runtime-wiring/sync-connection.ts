import {
  sameConnectionScope,
  sameSyncConnectionIdentity,
} from '../../../../composition/persistence/remote-connection/model';
import { capturePreparedDatabase } from '../../../../composition/persistence/infrastructure/indexed-db/core';
import { readSyncQueueSummary } from '../../../../composition/persistence/sync-capture/queue-summary';
import { readPreparedSecretProtectionControl } from '../../../../composition/persistence/secret-protection/transition.store';
import { createSyncRuntimeStatusReader } from '../../../sync-connection/runtime-status';
import { readSecretProtectionControl } from '../../../../composition/persistence/secret-protection/transition.store';
import { readSecretProtectionProfileBinding } from '../../../../composition/persistence/secret-protection/profile.store';
import {
  SecretProtectionLockedError,
  type SecretProtectionService,
} from '../../../../composition/persistence/secret-protection/model';
import {
  createSyncCredentialLeaseOwner,
  createSyncCredentialRoute,
} from '../../../sync-connection/credential-route';
import { routeSyncConnectionOriginPermission } from '../../../sync-connection/route';
import { hasOffscreenRuntimeCapability } from '../../../offscreen-document/sender-policy';
import { materializeDueSyncCheckpoints } from '../../../../composition/persistence/sync-capture/checkpoint-schedule';
import { deliverRetiringSyncQueueHistory } from '../../../../workflows/sync-transfer/queue-history';
import { readLocalOnlyCatalog } from '../../../../workflows/sync-transfer/catalog-view';
import {
  assertSyncLocalOnlySettled,
  completeSyncLocalOnly,
} from '../../../../composition/persistence/remote-connection/local-only';
import { loadMaterializedCatalogSelections } from '../../../../composition/persistence/sync-capture/catalog-admission';
import { subscribeToSyncQueueSettled } from '../../../../platform/runtime-messaging/sync-product-client';
import { configureSyncProductRoute } from '../../../sync-connection/product-route';
import {
  createSyncWorkspaceAllocation,
  loadSyncWorkspaceAllocation,
} from '../../../../composition/persistence/remote-connection/workspace-allocation';
import {
  createSyncWorkspaceJoin,
  loadSyncWorkspaceJoin,
} from '../../../../composition/persistence/remote-connection/workspace-join';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import { loadSyncWorkspaceSelection } from '../../../../composition/persistence/remote-connection/workspace-selection';
import { revokeSyncWorkspaceJoin } from '../../../../composition/persistence/remote-connection/workspace-join';
import { browserRuntime } from '@sniptale/platform/browser/runtime';
import { browserPermissions } from '@sniptale/platform/browser/permissions';
import { createSyncConnectionCoordinator } from '../../../sync-connection/coordinator';
import { createSyncOffscreenGateway } from '../../../sync-connection/offscreen-gateway';
import { createSyncQueueRetryWakeup } from '../../../sync-connection/retry-wakeup';
import { subscribeToChromeEvent } from '@sniptale/platform/browser/callback';
import {
  resumeSecretLockedSyncQueuePage,
  loadSyncQueueScheduleProgress,
  initializeSyncQueueSchedulePage,
  discoverDueSyncQueueOperations,
  deferDueSyncQueueOperation,
} from '../../../../composition/persistence/sync-capture/queue-schedule';
import { discoverInitialSyncRoots } from '../../../../composition/persistence/sync-capture/enrollment';
import { reconcileSyncQueueCaptures } from '../../../../composition/persistence/sync-capture/queue-reconciliation';
import { recoverInterruptedSyncQueueOperation } from '../../../../workflows/sync-transfer/queue';
import {
  beginSyncConnectionAuthUpdate,
  commitSyncConnectionAuthentication,
  loadSyncConnection,
  readPreparedSyncConnection,
  loadSyncConnectionAuthentication,
  enrollSyncWorkspaceConnection,
  commandSyncConnection,
} from '../../../../composition/persistence/remote-connection/store';
import { revokeSyncWorkspaceAllocation } from '../../../../composition/persistence/remote-connection/workspace-allocation';
import {
  ensureOffscreenDocument,
  waitForOffscreenReady,
} from '../../../offscreen-document/service';
import { createOffscreenDocumentContextFilter } from '../../../offscreen-document/create-options';
import { getBackgroundRuntimeMessaging } from '../../../routing-contracts/runtime-messaging/services';
import { createLogger } from '@sniptale/platform/observability/logger';
import {
  configureSyncPrivacyErasurePort,
  configureSecretProtectionPrivacyErasurePort,
} from '../../../application/privacy-erasure/composition';
import { eraseLocalExtensionDataFromBackground } from './privacy-erasure';
import { registerSecurityE2EControl } from '../../../../platform/security-e2e-control';
import type { BackgroundModeState } from './shared';

const logger = createLogger({ namespace: 'BackgroundSyncWiring' });
type Coordinator = ReturnType<typeof createSyncConnectionCoordinator>;

function subscribeToPermissionRemoval(sync: Coordinator): void {
  browserPermissions.subscribeToRemoved(() => {
    void (async () => {
      let origin: string | null;
      try {
        const connection = await loadSyncConnection();
        const workspace = connection ? null : await loadSyncWorkspaceSelection();
        const rootUrl = connection?.binding.rootUrl ?? workspace?.rootUrl;
        origin = rootUrl ? new URL(rootUrl).origin : null;
        if (origin && (await browserPermissions.contains({ origins: [origin + '/*'] }))) return;
      } catch {
        // Unreadable authority cannot establish that a surviving executor is still admitted.
        const reservation = sync.reserveErasure();
        try {
          await reservation.quiesce();
        } finally {
          reservation.release();
        }
        throw new Error('Sync permission authority unavailable');
      }
      await sync.permissionsRemoved((candidate) => origin === null || candidate === origin);
    })().catch(() => logger.warn('Sync permission revocation failed'));
  });
}

function registerSyncRuntimeRoutes(
  sync: Coordinator,
  state: BackgroundModeState,
  protection: SecretProtectionService,
  onPrepared: () => Promise<void>
) {
  const retryWakeup = createSyncQueueRetryWakeup({
    loadConnection: loadSyncConnection,
    canDispatch: async () => {
      try {
        await protection.readKey('webdav');
        return true;
      } catch {
        return false;
      }
    },
    discoverInitialRoots: discoverInitialSyncRoots,
    refreshIncoming: async () => {
      const current = await loadSyncConnection();
      if (!current || current.phase !== 'active' || !current.workspace) return;
      const snapshot = await sync.inspect();
      if (
        snapshot?.phase === 'stopping' ||
        snapshot?.phase === 'failed' ||
        snapshot?.workspace?.state === 'running' ||
        snapshot?.products?.some((job) => job.state === 'running')
      )
        return;
      await sync.productCommand(crypto.randomUUID(), { kind: 'automatic-sync' });
    },
    reconcileCaptures: reconcileSyncQueueCaptures,
    flushCheckpoints: materializeDueSyncCheckpoints,
    loadProgress: loadSyncQueueScheduleProgress,
    initializePage: initializeSyncQueueSchedulePage,
    discoverDue: discoverDueSyncQueueOperations,
    deferDue: deferDueSyncQueueOperation,
    recoverInterrupted: recoverInterruptedSyncQueueOperation,
    coordinator: sync,
    subscribeQueueSettled: subscribeToSyncQueueSettled,
    getAlarm: (name) => chrome.alarms.get(name),
    createAlarm: (name, options) => chrome.alarms.create(name, options),
    subscribeAlarm: (listener) => subscribeToChromeEvent(chrome.alarms?.onAlarm, listener),
    subscribeStartup: (listener) => subscribeToChromeEvent(chrome.runtime?.onStartup, listener),
  });
  const readRuntimeStatus = createSyncRuntimeStatusReader({
    captureDatabase: capturePreparedDatabase,
    readSummary: readSyncQueueSummary,
    readConnection: readPreparedSyncConnection,
    readProtectionControl: readPreparedSecretProtectionControl,
    readProtection: () => protection.readPreparedStatus(),
    hasOriginPermission: (origin) => browserPermissions.contains({ origins: [origin + '/*'] }),
    observeActivity: (binding) => sync.observeActivity(binding),
  });
  configureSyncProductRoute(
    sync,
    () => {
      void retryWakeup.run();
    },
    readRuntimeStatus
  );
  const ready = protection
    .prepare()
    .then(async () => {
      await onPrepared();
      return retryWakeup.run();
    })
    .catch(() => {
      logger.warn('Sync secret recovery refused');
    });
  if (typeof __SNIPTALE_SECURITY_E2E__ !== 'undefined' && __SNIPTALE_SECURITY_E2E__) {
    registerSecurityE2EControl({
      ...sync,
      start: async (input) => {
        const receipt = await sync.start(input);
        void retryWakeup.run();
        return receipt;
      },
      erase: async () =>
        (
          await eraseLocalExtensionDataFromBackground(
            {
              type: MessageType.ERASE_LOCAL_EXTENSION_DATA,
              includeAiProviderSecrets: true,
              preservePreferences: false,
            },
            state
          )
        ).success,
    });
  }
  return {
    ready,
    wake: () => {
      void retryWakeup.run();
    },
  };
}

/** Compose one sync admission, privacy and executor lifetime for this service worker. */
export function initializeSyncConnectionRuntime(
  state: BackgroundModeState,
  protection: SecretProtectionService
) {
  let protectionReady = false;
  const leases = createSyncCredentialLeaseOwner({
    protection,
    workerEpoch: crypto.randomUUID(),
    readControl: readSecretProtectionControl,
    loadConnection: loadSyncConnection,
    loadAuthentication: async (identity, key) =>
      loadSyncConnectionAuthentication(
        identity,
        key,
        key ? await readSecretProtectionProfileBinding() : null
      ),
    hasOriginPermission: (origin) => browserPermissions.contains({ origins: [origin + '/*'] }),
    createId: () => crypto.randomUUID(),
  });
  const credentialRoute = createSyncCredentialRoute({
    leases,
    hasTrustedSender(sender, startupId) {
      if (!hasOffscreenRuntimeCapability(sender) || !sender.url) return false;
      try {
        return new URL(sender.url).searchParams.get('offscreenStartupId') === startupId;
      } catch {
        return false;
      }
    },
  });
  const originPermissionRoute = (
    input: unknown,
    sender: chrome.runtime.MessageSender,
    sendResponse: import('@sniptale/runtime-contracts/messaging/message-types').ResponseSender
  ) =>
    routeSyncConnectionOriginPermission(input, sender, sendResponse, {
      loadConnection: loadSyncConnection,
      loadWorkspace: loadSyncWorkspaceSelection,
      contains: (permissions) => browserPermissions.contains(permissions),
      checkLease: leases.check,
      isLocked: async () => {
        try {
          await protection.readKey('webdav');
          return false;
        } catch (error) {
          return error instanceof SecretProtectionLockedError;
        }
      },
    });
  const syncGateway = createSyncOffscreenGateway({
    issueCredentialLease: (target) => {
      if (!protectionReady) return Promise.reject(new SecretProtectionLockedError());
      return leases.issue(target);
    },
    revokeCredentialLeases: leases.revokeAll,
    ensureDocument: () => ensureOffscreenDocument('Transfer user-selected sync files'),
    waitForReady: () => waitForOffscreenReady(),
    getDocumentUrls: async () => {
      const contexts = await browserRuntime.getContexts(createOffscreenDocumentContextFilter());
      return contexts.map((context) => {
        if (typeof context.documentUrl !== 'string')
          throw new Error('Sync document identity unavailable');
        return context.documentUrl;
      });
    },
    send: (message) => getBackgroundRuntimeMessaging().sendRuntimeMessage(message),
    createRequestId: () => crypto.randomUUID(),
  });
  const sync = createSyncConnectionCoordinator({
    ...syncGateway,
    startWorkspaceExecutor: async (input) => {
      if (input.source.kind === 'join') {
        const join = await loadSyncWorkspaceJoin();
        if (
          !join ||
          !sameSyncConnectionIdentity(join.identity, input.source.identity) ||
          (input.operation === 'discover' ? join.expected !== null : join.expected === null)
        )
          throw new Error('Sync workspace preparation refused');
      } else if (input.operation === 'discover')
        throw new Error('Sync workspace discovery refused');
      return syncGateway.startWorkspaceExecutor(input);
    },
    createWorkspaceSelection: async (input) => {
      if (input.kind === 'allocation') {
        const prior = await loadSyncWorkspaceAllocation();
        const allocation = await createSyncWorkspaceAllocation(
          {
            parentUrl: input.parentUrl,
            accountId: input.accountId,
            ...(input.s3 ? { s3: input.s3 } : {}),
          },
          prior?.phase === 'abandoned' ? prior.identity : null
        );
        return { kind: 'allocation', identity: allocation.identity };
      }
      const join = await createSyncWorkspaceJoin(
        {
          rootUrl: input.rootUrl,
          accountId: input.accountId,
          ...(input.s3 ? { s3: input.s3 } : {}),
          expected: input.expected,
        },
        input.previous?.identity ?? null
      );
      return { kind: 'join', identity: join.identity };
    },
    loadConnection: loadSyncConnection,
    resumeConnection: async (expected) => {
      await protection.withAdmission('webdav', (_key, permit) =>
        commandSyncConnection(expected, 'resume', permit)
      );
    },
    beginAuthenticationUpdate: (connection) =>
      protection.withAdmission('webdav', (_key, permit) =>
        beginSyncConnectionAuthUpdate(connection.binding, connection.identity, permit)
      ),
    commitAuthenticationUpdate: (reservation, authentication) =>
      protection.withAdmission('webdav', async (key, permit) =>
        commitSyncConnectionAuthentication(
          reservation,
          authentication,
          key,
          key ? await readSecretProtectionProfileBinding() : null,
          permit
        )
      ),
    checkLocalOnly: async (connection, snapshotDigest) => {
      await assertSyncLocalOnlySettled(connection);
      const catalog = await readLocalOnlyCatalog();
      if (
        !catalog ||
        catalog.snapshotDigest !== snapshotDigest ||
        !sameConnectionScope(catalog.scope, connection.binding)
      )
        return false;
      const local = await loadMaterializedCatalogSelections(catalog);
      return local.length === catalog.selections.length;
    },
    completeLocalOnly: async (connection, snapshotDigest) => {
      await deliverRetiringSyncQueueHistory(connection.binding);
      const history = await completeSyncLocalOnly(connection, snapshotDigest, readLocalOnlyCatalog);
      try {
        logger.info(`sync.connection.local-only history=${history}`);
      } catch {
        // A committed detach cannot become a refusal because diagnostics failed.
      }
      return history;
    },
    loadWorkspace: loadSyncWorkspaceSelection,
    revokeWorkspace: async (source) => {
      if (source.kind === 'allocation')
        await revokeSyncWorkspaceAllocation(source.identity.incarnation);
      else await revokeSyncWorkspaceJoin(source.identity.incarnation);
    },
    enrollConnection: (source, authentication, storagePolicy) =>
      protection.withAdmission('webdav', async (key, permit) =>
        enrollSyncWorkspaceConnection(
          source,
          authentication,
          storagePolicy,
          key,
          key ? await readSecretProtectionProfileBinding() : null,
          permit
        )
      ),
    hasOriginPermission: (origin) => browserPermissions.contains({ origins: [origin + '/*'] }),
    revokeConnection: async (identity, review) => {
      if (review) await commandSyncConnection(identity, 'pause', undefined, review);
      else await commandSyncConnection(identity, 'pause');
    },
    createChallenge: () => crypto.randomUUID(),
  });
  configureSyncPrivacyErasurePort({ reserveErasureExclusion: () => sync.reserveErasure() });
  configureSecretProtectionPrivacyErasurePort(protection);
  subscribeToPermissionRemoval(sync);
  void sync.inspect().catch(() => logger.warn('Sync executor adoption refused'));
  const { wake, ready } = registerSyncRuntimeRoutes(sync, state, protection, async () => {
    protectionReady = true;
    try {
      await protection.readKey('webdav');
    } catch {
      return;
    }
    await resumeAfterUnlock(false);
  });
  async function resumeAfterUnlock(wakeAfter = true): Promise<void> {
    const selected = await loadSyncConnection();
    if (!selected || selected.phase === 'updating-auth') return;
    const scope = {
      spaceId: selected.binding.spaceId,
      connectionGeneration: selected.binding.connectionGeneration,
      profileCreatedAt: selected.binding.profileCreatedAt,
    };
    let afterKey: string | null = null;
    for (;;) {
      const page = await protection.withAdmission('webdav', () =>
        resumeSecretLockedSyncQueuePage(scope, selected.identity, afterKey, 64)
      );
      if (page.complete) break;
      if (page.afterKey === afterKey) throw new Error('Sync unlock continuation did not advance.');
      afterKey = page.afterKey;
    }
    if (wakeAfter) wake();
  }
  return {
    ready,
    resumeAfterUnlock,
    credentialRoute,
    originPermissionRoute,
    containForSecretProtection: sync.containForSecretProtection,
    revokeCredentialLeases: leases.revokeAll,
    wake,
  };
}
