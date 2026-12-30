vi.mock('../../../secret-protection/composition', async () => {
  const { SecretProtectionAdmissionPermit } =
    await import('../../../../composition/persistence/secret-protection/model');
  const withAdmission: import('../../../../composition/persistence/secret-protection/model').SecretProtectionPort['withAdmission'] =
    (_id, operation) => SecretProtectionAdmissionPermit.run((permit) => operation(null, permit));
  return {
    createBackgroundSecretProtection: () => ({
      service: { prepare: async () => undefined, readKey: async () => null, withAdmission },
      bindSync: () => undefined,
    }),
  };
});
vi.mock('./startup', () => ({ runStartupMaintenance: vi.fn() }));
vi.mock('../../../page-access/lifecycle', () => ({ initializePageAccessLifecycle: vi.fn() }));
vi.mock('../../../design-review-session/ports', () => ({
  createDesignReviewSessionService: vi.fn(() => ({})),
  registerDesignReviewSessionPorts: vi.fn(),
}));
vi.mock('../../../page-recovery/ports', () => ({ registerPageRecoveryPorts: vi.fn() }));
vi.mock('../../../ai/audio/port', () => ({ registerAudioJobPorts: vi.fn() }));
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import { reconcileSyncQueueCaptures } from '../../../../composition/persistence/sync-capture/queue-reconciliation';
import type { SyncConnectionMetadata } from '../../../../composition/persistence/remote-connection/model';
import type { SyncWorkspaceSelection } from '../../../../composition/persistence/remote-connection/workspace-selection';

const {
  configureDownloadPort,
  configureAudioJobPrivacyErasurePort,
  configureDesignReviewSessionPrivacyErasurePort,
  configureSyncPrivacyErasurePort,
  eraseLocalExtensionDataFromBackground,
  registerContentTextPorts,
  registerImageJobPort,
  configureNativeIngestionPrivacyErasureCleanupPort,
  configureScreenshotPrivacyErasureCleanupPort,
  executeDownloadBlob,
  nativeIngestionCleanupAdapter,
  registerInstallListener,
  registerExtensionCommandListener,
  registerAggregateEditorPresencePorts,
  registerWindowBoundsListener,
  registerVoiceInputPorts,
  registerVoiceInputTelemetryPorts,
  registerSecurityE2EControl,
  initializeNativeAppPermissionLifecycle,
  subscribeToLocaleChanges,
  createRetryWakeup,
  runRetryWakeup,
} = vi.hoisted(() => ({
  configureDownloadPort: vi.fn(),
  configureAudioJobPrivacyErasurePort: vi.fn(),
  configureDesignReviewSessionPrivacyErasurePort: vi.fn(),
  configureSyncPrivacyErasurePort: vi.fn(),
  eraseLocalExtensionDataFromBackground: vi.fn(),
  registerContentTextPorts: vi.fn(),
  registerImageJobPort: vi.fn(),
  configureNativeIngestionPrivacyErasureCleanupPort: vi.fn(),
  configureScreenshotPrivacyErasureCleanupPort: vi.fn(),
  executeDownloadBlob: vi.fn(),
  nativeIngestionCleanupAdapter: {},
  registerInstallListener: vi.fn(),
  registerExtensionCommandListener: vi.fn(),
  registerAggregateEditorPresencePorts: vi.fn(),
  registerWindowBoundsListener: vi.fn(),
  registerVoiceInputPorts: vi.fn(),
  registerVoiceInputTelemetryPorts: vi.fn(),
  registerSecurityE2EControl: vi.fn(),
  initializeNativeAppPermissionLifecycle: vi.fn(),
  subscribeToLocaleChanges: vi.fn(() => vi.fn()),
  createRetryWakeup: vi.fn(),
  runRetryWakeup: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../../sync-connection/retry-wakeup', () => ({
  createSyncQueueRetryWakeup: createRetryWakeup,
}));
vi.mock(
  '../../../../composition/persistence/sync-capture/queue-reconciliation',
  async (original) => ({
    ...(await original<
      typeof import('../../../../composition/persistence/sync-capture/queue-reconciliation')
    >()),
    reconcileSyncQueueCaptures: vi.fn(),
  })
);
vi.mock('../../../../composition/persistence/sync-capture/queue-schedule', () => ({
  loadSyncQueueScheduleProgress: vi.fn(),
  initializeSyncQueueSchedulePage: vi.fn(),
  discoverDueSyncQueueOperations: vi.fn(),
  deferDueSyncQueueOperation: vi.fn(),
}));
const syncWiring = vi.hoisted(() => ({
  createCoordinator:
    vi.fn<typeof import('../../../sync-connection/coordinator').createSyncConnectionCoordinator>(),
  createGateway:
    vi.fn<typeof import('../../../sync-connection/offscreen-gateway').createSyncOffscreenGateway>(),
  inspect: vi.fn().mockResolvedValue(null),
  localOnly: vi.fn().mockResolvedValue(undefined),
  planWorkspace:
    vi.fn<
      ReturnType<
        typeof import('../../../sync-connection/coordinator').createSyncConnectionCoordinator
      >['planWorkspace']
    >(),
  productCommand:
    vi.fn<
      ReturnType<
        typeof import('../../../sync-connection/coordinator').createSyncConnectionCoordinator
      >['productCommand']
    >(),
  configureProductRoute:
    vi.fn<typeof import('../../../sync-connection/product-route').configureSyncProductRoute>(),
  productExecutor:
    vi.fn<
      NonNullable<
        import('../../../sync-connection/coordinator').SyncConnectionCoordinatorDependencies['productExecutor']
      >
    >(),
  start: vi.fn(),
  startWorkspace: vi.fn(),
  enrollWorkspace: vi.fn(),
  abandonWorkspace: vi.fn(),
  enrollConnection: vi.fn(),
  revokeJoin: vi.fn().mockResolvedValue(undefined),
  reserveErasure: vi.fn(),
  permissionsRemoved: vi.fn<(isAffected: (origin: string) => boolean) => Promise<void>>(),
  quiesce: vi.fn().mockResolvedValue(undefined),
  release: vi.fn(),
  ensureDocument: vi.fn().mockResolvedValue('11111111-1111-4111-8111-111111111111'),
  inspectExecutor: vi.fn().mockResolvedValue({ kind: 'absent' }),
  startExecutor: vi.fn(),
  startWorkspaceExecutor: vi.fn(),
  stopExecutor: vi.fn(),
  ensureOffscreen: vi.fn().mockResolvedValue(false),
  waitReady: vi.fn().mockResolvedValue(undefined),
  getContexts: vi.fn().mockResolvedValue([]),
  send: vi.fn().mockResolvedValue({ success: true }),
  loadConnection: vi.fn<() => Promise<SyncConnectionMetadata | null>>().mockResolvedValue(null),
  commandConnection: vi.fn().mockResolvedValue(undefined),
  loadWorkspace: vi.fn<() => Promise<SyncWorkspaceSelection | null>>().mockResolvedValue(null),
  revokeWorkspace: vi.fn().mockResolvedValue(undefined),
  contains: vi.fn().mockResolvedValue(true),
  subscribeRemoved:
    vi.fn<(listener: (permissions: chrome.permissions.Permissions) => void) => () => void>(),
  warn: vi.fn(),
}));
vi.mock('../../../sync-connection/product-route', () => ({
  configureSyncProductRoute: syncWiring.configureProductRoute,
}));
vi.mock('../../../sync-connection/coordinator', () => ({
  createSyncConnectionCoordinator: syncWiring.createCoordinator,
}));
vi.mock('../../../sync-connection/offscreen-gateway', () => ({
  createSyncOffscreenGateway: syncWiring.createGateway,
}));
vi.mock('../../../offscreen-document/service', async (original) => ({
  ...(await original<typeof import('../../../offscreen-document/service')>()),
  ensureOffscreenDocument: syncWiring.ensureOffscreen,
  waitForOffscreenReady: syncWiring.waitReady,
}));
vi.mock('@sniptale/platform/browser/runtime', async (original) => {
  const actual = await original<typeof import('@sniptale/platform/browser/runtime')>();
  return {
    ...actual,
    browserRuntime: { ...actual.browserRuntime, getContexts: syncWiring.getContexts },
  };
});
vi.mock('@sniptale/platform/browser/permissions', async (original) => {
  const actual = await original<typeof import('@sniptale/platform/browser/permissions')>();
  return {
    ...actual,
    browserPermissions: {
      ...actual.browserPermissions,
      contains: syncWiring.contains,
      subscribeToRemoved: syncWiring.subscribeRemoved,
    },
  };
});
vi.mock('../../../routing-contracts/runtime-messaging/services', async (original) => ({
  ...(await original<typeof import('../../../routing-contracts/runtime-messaging/services')>()),
  getBackgroundRuntimeMessaging: () => ({ sendRuntimeMessage: syncWiring.send }),
}));
vi.mock('../../../../composition/persistence/remote-connection/store', async (original) => ({
  ...(await original<
    typeof import('../../../../composition/persistence/remote-connection/store')
  >()),
  loadSyncConnection: syncWiring.loadConnection,
  commandSyncConnection: syncWiring.commandConnection,
  enrollSyncWorkspaceConnection: syncWiring.enrollConnection,
}));
vi.mock(
  '../../../../composition/persistence/remote-connection/workspace-allocation',
  async (original) => ({
    ...(await original<
      typeof import('../../../../composition/persistence/remote-connection/workspace-allocation')
    >()),
    revokeSyncWorkspaceAllocation: syncWiring.revokeWorkspace,
  })
);
vi.mock('../../../../composition/persistence/remote-connection/workspace-selection', () => ({
  loadSyncWorkspaceSelection: syncWiring.loadWorkspace,
}));
vi.mock('../../../../composition/persistence/remote-connection/workspace-join', () => ({
  revokeSyncWorkspaceJoin: syncWiring.revokeJoin,
}));
vi.mock('@sniptale/platform/observability/logger', async (original) => {
  const actual = await original<typeof import('@sniptale/platform/observability/logger')>();
  return {
    ...actual,
    createLogger: (options: Parameters<typeof actual.createLogger>[0]) => {
      const logger = actual.createLogger(options);
      return options.namespace === 'BackgroundSyncWiring'
        ? { ...logger, warn: syncWiring.warn }
        : logger;
    },
  };
});
vi.mock('../../../ai/llm/content-text-port', () => ({ registerContentTextPorts }));
vi.mock('../../../ai/image/port', () => ({ registerImageJobPort }));
vi.mock('../../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../platform/i18n')>()),
  subscribeToLocaleChanges,
}));
vi.mock('../../native-app/permission-lifecycle', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../native-app/permission-lifecycle')>()),
  initializeNativeAppPermissionLifecycle,
}));
vi.mock('../../../../platform/security-e2e-control', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../platform/security-e2e-control')>()),
  registerSecurityE2EControl,
}));
vi.mock('../../../application/aggregate-promotion/ports', () => ({
  registerAggregateEditorPresencePorts,
}));

vi.mock('../../../application/privacy-erasure/composition', () => ({
  configureSecretProtectionPrivacyErasurePort: vi.fn(),
  configureNativeIngestionPrivacyErasureCleanupPort,
  configureScreenshotPrivacyErasureCleanupPort,
  configureAudioJobPrivacyErasurePort,
  configureDesignReviewSessionPrivacyErasurePort,
  configureSyncPrivacyErasurePort,
}));
vi.mock('./privacy-erasure', () => ({ eraseLocalExtensionDataFromBackground }));
vi.mock('../../native-app/privacy-erasure', () => ({
  nativeIngestionPrivacyErasureCleanupAdapter: nativeIngestionCleanupAdapter,
}));
vi.mock('../../../routing-contracts/download-port', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../routing-contracts/download-port')>()),
  configureDownloadPort,
}));
vi.mock('../../../capture/download/download-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../capture/download/download-router')>()),
  executeDownloadBlob,
}));
vi.mock('./install', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./install')>()),
  registerInstallListener,
}));
vi.mock('./window-bounds', () => ({ registerWindowBoundsListener }));
vi.mock('../../commands', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../commands')>()),
  registerExtensionCommandListener,
}));
vi.mock('../../../voice-input/coordinator', () => ({
  cleanupVoiceInputForPrivacyErasure: vi.fn(),
  createVoiceInputCoordinator: vi.fn(),
  handleVoiceInputOffscreenEvent: vi.fn(),
  registerVoiceInputPorts,
}));
vi.mock('../../../voice-input/telemetry-port', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../voice-input/telemetry-port')>()),
  registerVoiceInputTelemetryPorts,
}));

import {
  cleanupScreenshotModeAfterNavigation,
  createModeState,
  initializeBackgroundContextMenus,
  nativeAppConnect,
  navigationListenerRef,
  registerWebSnapshotViewerPorts,
  removedListenerRef,
  updatedListenerRef,
} from '../../../../../../../tooling/test/support/background-runtime-wiring.test-support';
import { initializeBackgroundRuntime } from './initialize';

beforeEach(() => {
  createRetryWakeup.mockReturnValue({ run: runRetryWakeup, dispose: vi.fn() });
  runRetryWakeup.mockResolvedValue(undefined);
  syncWiring.createGateway.mockReturnValue({
    ensureDocument: syncWiring.ensureDocument,
    inspectExecutor: syncWiring.inspectExecutor,
    startExecutor: syncWiring.startExecutor,
    startWorkspaceExecutor: syncWiring.startWorkspaceExecutor,
    stopExecutor: syncWiring.stopExecutor,
    productExecutor: syncWiring.productExecutor,
  });
  syncWiring.createCoordinator.mockReturnValue({
    containForSecretProtection: vi.fn(async () => undefined),
    observeActivity: vi.fn(async () => ({
      activity: 'unknown' as const,
      remote: { knowledge: 'unknown' as const },
      failureCode: null,
    })),
    inspect: syncWiring.inspect,
    updateAuthentication: vi.fn(async () => undefined),
    resumeConnection: vi.fn(async () => undefined),
    localOnly: syncWiring.localOnly,
    planWorkspace: syncWiring.planWorkspace,
    selectWorkspace: vi.fn(),
    productCommand: syncWiring.productCommand,
    start: syncWiring.start,
    startWorkspace: syncWiring.startWorkspace,
    enrollWorkspace: syncWiring.enrollWorkspace,
    abandonWorkspace: syncWiring.abandonWorkspace,
    reserveErasure: syncWiring.reserveErasure,
    permissionsRemoved: syncWiring.permissionsRemoved,
  });
  syncWiring.inspect.mockResolvedValue(null);
  syncWiring.reserveErasure.mockReturnValue({
    quiesce: syncWiring.quiesce,
    release: syncWiring.release,
  });
  syncWiring.permissionsRemoved.mockResolvedValue(undefined);
  syncWiring.getContexts.mockResolvedValue([]);
  syncWiring.loadConnection.mockResolvedValue(null);
  syncWiring.loadWorkspace.mockResolvedValue(null);
  syncWiring.revokeWorkspace.mockResolvedValue(undefined);
  syncWiring.quiesce.mockResolvedValue(undefined);
  syncWiring.contains.mockResolvedValue(true);
  syncWiring.commandConnection.mockResolvedValue(undefined);
  syncWiring.subscribeRemoved.mockReturnValue(vi.fn());
});
afterEach(() => vi.unstubAllGlobals());

it('registers all background listeners through the runtime-wiring owner', async () => {
  const state = createModeState();
  initializeNativeAppPermissionLifecycle.mockImplementation((service: { connect: () => void }) => {
    service.connect();
    return vi.fn();
  });

  initializeBackgroundRuntime(state);

  expect(removedListenerRef.current).toEqual(expect.any(Function));
  expect(updatedListenerRef.current).toEqual(expect.any(Function));
  expect(navigationListenerRef.current).toEqual(expect.any(Function));
  expect(configureNativeIngestionPrivacyErasureCleanupPort).toHaveBeenCalledWith(
    nativeIngestionCleanupAdapter
  );
  expect(configureScreenshotPrivacyErasureCleanupPort).toHaveBeenCalledWith({
    disableScreenshotMode: expect.any(Function),
  });
  expect(configureNativeIngestionPrivacyErasureCleanupPort).toHaveBeenCalledBefore(
    nativeAppConnect
  );
  expect(configureDownloadPort).toHaveBeenCalledWith({ executeDownloadBlob });
  expect(configureDownloadPort).toHaveBeenCalledBefore(registerInstallListener);
  expect(registerInstallListener).toHaveBeenCalledBefore(initializeBackgroundContextMenus);
  expect(registerContentTextPorts).toHaveBeenCalledOnce();
  const contentTextJobs = registerContentTextPorts.mock.calls[0]?.[0];
  expect(registerImageJobPort).toHaveBeenCalledOnce();
  const imageJobs = registerImageJobPort.mock.calls[0]?.[0];
  expect(configureAudioJobPrivacyErasurePort).toHaveBeenCalledWith(
    expect.any(Object),
    expect.any(Object),
    contentTextJobs,
    imageJobs
  );
  expect(registerWindowBoundsListener).toHaveBeenCalledOnce();
  expect(registerVoiceInputPorts).toHaveBeenCalledOnce();
  expect(registerVoiceInputTelemetryPorts).toHaveBeenCalledOnce();
  expect(registerAggregateEditorPresencePorts).toHaveBeenCalledOnce();
  expect(registerExtensionCommandListener).toHaveBeenCalledWith(state);
  expect(subscribeToLocaleChanges).toHaveBeenCalledOnce();
  expect(nativeAppConnect).toHaveBeenCalledTimes(1);
  expect(registerWebSnapshotViewerPorts).toHaveBeenCalledWith(
    state.webSnapshotViewerPorts,
    expect.any(Function)
  );
  registerWebSnapshotViewerPorts.mock.calls[0]?.[1](7);
  expect(state.highlighterModeState.has(7)).toBe(false);
  expect(state.quickEditModeState.has(7)).toBe(false);
  expect(cleanupScreenshotModeAfterNavigation).toHaveBeenCalledWith(
    7,
    state.screenshotModeState,
    state.viewportState,
    state.viewportOwnerState,
    state.webSnapshotViewerPorts,
    'viewer-disconnect'
  );
  expect(createRetryWakeup).toHaveBeenCalledOnce();
  await vi.waitFor(() => expect(runRetryWakeup).toHaveBeenCalledOnce());
  expect(initializeBackgroundContextMenus).toHaveBeenCalledWith({
    captureGuardState: state.captureGuardState,
    screenshotModeState: state.screenshotModeState,
    viewportOwnerState: state.viewportOwnerState,
    viewportState: state.viewportState,
  });
});

it('creates a disposable viewer port registry when runtime state omits it', () => {
  const state = createModeState();
  delete (state as Partial<typeof state>).webSnapshotViewerPorts;

  initializeBackgroundRuntime(state);

  expect(registerWebSnapshotViewerPorts).toHaveBeenCalledWith(
    expect.any(Map),
    expect.any(Function)
  );
});

it('registers the security control only in the security E2E build', async () => {
  Object.defineProperty(globalThis, '__SNIPTALE_SECURITY_E2E__', {
    configurable: true,
    value: true,
  });
  try {
    initializeBackgroundRuntime(createModeState());
    expect(registerSecurityE2EControl).toHaveBeenCalledOnce();
    expect(createRetryWakeup).toHaveBeenCalledOnce();
    expect(createRetryWakeup).toHaveBeenCalledWith(
      expect.objectContaining({
        loadConnection: syncWiring.loadConnection,
        reconcileCaptures: reconcileSyncQueueCaptures,
        coordinator: expect.objectContaining({
          start: syncWiring.start,
          inspect: syncWiring.inspect,
          localOnly: syncWiring.localOnly,
          planWorkspace: syncWiring.planWorkspace,
          selectWorkspace: expect.any(Function),
          productCommand: syncWiring.productCommand,
        }),
      })
    );
    await vi.waitFor(() => expect(runRetryWakeup).toHaveBeenCalledOnce());
  } finally {
    Reflect.deleteProperty(globalThis, '__SNIPTALE_SECURITY_E2E__');
  }
});

it('wakes newly activated queue work only after the security start is accepted', async () => {
  vi.stubGlobal('__SNIPTALE_SECURITY_E2E__', true);
  initializeBackgroundRuntime(createModeState());
  const control = registerSecurityE2EControl.mock.calls[0]?.[0];
  expect(control).toBeDefined();
  const input = {
    scope: { spaceId: 'space', connectionGeneration: 3, profileCreatedAt: 1 },
    authorization: nativeConnection().identity,
    operationId: 'operation',
    expectedRevision: 2,
  };
  const receipt = { executorId: 'executor', executorRevision: 3 };
  const accepted = deferred<typeof receipt>();
  syncWiring.start.mockReturnValueOnce(accepted.promise);
  const completion = control.start(input);
  await vi.waitFor(() => expect(runRetryWakeup).toHaveBeenCalledOnce());
  accepted.resolve(receipt);
  expect(await completion).toEqual(receipt);
  expect(syncWiring.start).toHaveBeenCalledWith(input);
  expect(runRetryWakeup).toHaveBeenCalledTimes(2);
  syncWiring.start.mockRejectedValueOnce(new Error('Start refused'));
  await expect(control.start(input)).rejects.toThrow('Start refused');
  expect(runRetryWakeup).toHaveBeenCalledTimes(2);
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function gatewayDependencies() {
  const deps = syncWiring.createGateway.mock.calls[0]?.[0];
  if (!deps) throw new Error('Missing composed sync gateway');
  return deps;
}
function coordinatorDependencies() {
  const deps = syncWiring.createCoordinator.mock.calls[0]?.[0];
  if (!deps) throw new Error('Missing composed sync coordinator');
  return deps;
}
function removedPermissionListener() {
  const listener = syncWiring.subscribeRemoved.mock.calls[0]?.[0];
  if (!listener) throw new Error('Missing permission removal listener');
  return listener;
}
function nativeConnection(): SyncConnectionMetadata {
  return {
    version: 1,
    kind: 'sync-connection',
    key: 'connection',
    binding: {
      provider: 'webdav',
      rootUrl: 'https://dav.example.test/root/',
      accountId: 'alice',
      spaceId: 'space',
      connectionGeneration: 3,
      profileCreatedAt: 1,
    },
    identity: { incarnation: '11111111-1111-4111-8111-111111111111', revision: 2 },
    phase: 'active',
    updateNonce: null,
    credentialId: '22222222-2222-4222-8222-222222222222',
  };
}

function nativeWorkspace(): SyncWorkspaceSelection {
  return {
    source: {
      kind: 'allocation',
      identity: { incarnation: '33333333-3333-4333-8333-333333333333', revision: 3 },
    },
    rootUrl: 'https://dav.example.test/Sniptale-22222222-2222-4222-8222-222222222222/',
    accountId: 'alice',
    createdAt: 1,
    bindingKey: 'allocation-binding',
    phase: 'allocated',
  };
}

it('exposes synchronous privacy reservation while startup adoption is still pending', async () => {
  const adoption = deferred<null>();
  syncWiring.inspect.mockReturnValueOnce(adoption.promise);
  initializeBackgroundRuntime(createModeState());
  expect(syncWiring.inspect).toHaveBeenCalledOnce();
  const port = configureSyncPrivacyErasurePort.mock.calls[0]?.[0];
  expect(port).toBeDefined();
  const reservation = port.reserveErasureExclusion();
  expect(syncWiring.reserveErasure).toHaveBeenCalledOnce();
  expect(reservation.quiesce).toBe(syncWiring.quiesce);
  await reservation.quiesce();
  reservation.release();
  expect(syncWiring.release).toHaveBeenCalledOnce();
  expect(syncWiring.start).not.toHaveBeenCalled();
  expect(registerSecurityE2EControl).not.toHaveBeenCalled();
  adoption.resolve(null);
});

it('preserves document discovery failure and missing identity instead of inventing an absent executor', async () => {
  initializeBackgroundRuntime(createModeState());
  const deps = gatewayDependencies();
  syncWiring.getContexts.mockRejectedValueOnce(new Error('Browser context query unavailable'));
  await expect(deps.getDocumentUrls()).rejects.toThrow('Browser context query unavailable');
  syncWiring.getContexts.mockResolvedValueOnce([{}]);
  await expect(deps.getDocumentUrls()).rejects.toThrow('Sync document identity unavailable');
  const documentUrl =
    'chrome-extension://test/apps/extension/src/offscreen/offscreen.html?offscreenStartupId=live';
  syncWiring.getContexts.mockResolvedValueOnce([{ documentUrl }]);
  expect(await deps.getDocumentUrls()).toEqual([documentUrl]);
  expect(syncWiring.getContexts).toHaveBeenLastCalledWith({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  syncWiring.getContexts.mockResolvedValueOnce([]);
  expect(await deps.getDocumentUrls()).toEqual([]);
});

it('uses the existing document service and runtime transport without starting a page-owned client', async () => {
  initializeBackgroundRuntime(createModeState());
  const deps = gatewayDependencies();
  await deps.ensureDocument();
  expect(syncWiring.ensureOffscreen).toHaveBeenCalledWith('Transfer user-selected sync files');
  await deps.waitForReady();
  expect(syncWiring.waitReady).toHaveBeenCalledOnce();
  const requestId = deps.createRequestId();
  const challenge = coordinatorDependencies().createChallenge();
  expect(requestId).toMatch(/^[0-9a-f-]{36}$/u);
  expect(challenge).toMatch(/^[0-9a-f-]{36}$/u);
  expect(challenge).not.toBe(requestId);
  const message: Parameters<typeof deps.send>[0] = {
    type: MessageType.OFFSCREEN_SYNC_INSPECT,
    requestId,
    challenge,
    offscreenStartupId: '11111111-1111-4111-8111-111111111111',
    capabilityToken: 'test-capability',
  };
  syncWiring.send.mockResolvedValueOnce({ success: true, challenge });
  expect(await deps.send(message)).toEqual({ success: true, challenge });
  expect(syncWiring.send).toHaveBeenCalledWith(message);
  expect(syncWiring.start).not.toHaveBeenCalled();
});

it('awaits durable native pause before exposing revocation completion and propagates refusal', async () => {
  initializeBackgroundRuntime(createModeState());
  const deps = coordinatorDependencies();
  const commit = deferred<void>();
  syncWiring.commandConnection.mockReturnValueOnce(commit.promise);
  let completed = false;
  const revocation = deps.revokeConnection(nativeConnection().identity).then(() => {
    completed = true;
  });
  expect(syncWiring.commandConnection).toHaveBeenCalledExactlyOnceWith(
    nativeConnection().identity,
    'pause'
  );
  await Promise.resolve();
  expect(completed).toBe(false);
  commit.resolve();
  await revocation;
  expect(completed).toBe(true);
  syncWiring.commandConnection.mockRejectedValueOnce(new Error('Native pause refused'));
  await expect(deps.revokeConnection(nativeConnection().identity)).rejects.toThrow(
    'Native pause refused'
  );
});

it('permission removal checks the retained origin and revokes only that origin after a missing grant', async () => {
  initializeBackgroundRuntime(createModeState());
  syncWiring.loadConnection.mockResolvedValue(nativeConnection());
  const checked = deferred<void>();
  const permission = deferred<boolean>();
  syncWiring.contains.mockImplementationOnce(async () => {
    checked.resolve();
    return permission.promise;
  });
  const revoked = deferred<void>();
  syncWiring.permissionsRemoved.mockImplementationOnce(async (isAffected) => {
    expect(isAffected('https://dav.example.test')).toBe(true);
    expect(isAffected('https://other.example.test')).toBe(false);
    expect(isAffected('https://dav.example.test.evil')).toBe(false);
    revoked.resolve();
  });
  removedPermissionListener()({ origins: ['https://unrelated.example.test/*'] });
  await checked.promise;
  expect(syncWiring.contains).toHaveBeenCalledWith({ origins: ['https://dav.example.test/*'] });
  expect(syncWiring.permissionsRemoved).not.toHaveBeenCalled();
  permission.resolve(false);
  await revoked.promise;
  expect(syncWiring.permissionsRemoved).toHaveBeenCalledOnce();
});

it('permission removal preserves an unaffected grant without reading workspace authority', async () => {
  initializeBackgroundRuntime(createModeState());
  const checked = deferred<void>();
  syncWiring.loadConnection.mockResolvedValueOnce(nativeConnection());
  syncWiring.contains.mockImplementationOnce(async () => {
    checked.resolve();
    return true;
  });
  removedPermissionListener()({ origins: ['https://unrelated.example.test/*'] });
  await checked.promise;
  await Promise.resolve();
  expect(syncWiring.permissionsRemoved).not.toHaveBeenCalled();
  expect(syncWiring.contains).toHaveBeenCalledOnce();
  expect(syncWiring.loadWorkspace).not.toHaveBeenCalled();
  expect(syncWiring.start).not.toHaveBeenCalled();
});

it.each(['load', 'permission', 'revocation'] as const)(
  'keeps %s failure in permission lifecycle local and logs a fixed diagnostic',
  async (stage) => {
    initializeBackgroundRuntime(createModeState());
    syncWiring.loadConnection.mockResolvedValue(nativeConnection());
    const privateFailure = new Error('Synthetic private root and credential');
    if (stage === 'load') syncWiring.loadConnection.mockRejectedValueOnce(privateFailure);
    if (stage === 'permission') syncWiring.contains.mockRejectedValueOnce(privateFailure);
    if (stage === 'revocation') {
      syncWiring.contains.mockResolvedValueOnce(false);
      syncWiring.permissionsRemoved.mockRejectedValueOnce(privateFailure);
    }
    const logged = deferred<void>();
    syncWiring.warn.mockImplementation((message: string) => {
      if (message === 'Sync permission revocation failed') logged.resolve();
    });
    removedPermissionListener()({ origins: ['https://dav.example.test/*'] });
    await logged.promise;
    expect(syncWiring.warn).toHaveBeenCalledExactlyOnceWith('Sync permission revocation failed');
  }
);

it('isolates failed startup adoption without starting another producer', async () => {
  syncWiring.inspect.mockRejectedValueOnce(new Error('Synthetic private executor failure'));
  const logged = deferred<void>();
  syncWiring.warn.mockImplementation((message: string) => {
    if (message === 'Sync executor adoption refused') logged.resolve();
  });
  initializeBackgroundRuntime(createModeState());
  await logged.promise;
  expect(syncWiring.warn).toHaveBeenCalledExactlyOnceWith('Sync executor adoption refused');
  expect(syncWiring.start).not.toHaveBeenCalled();
});

it.each([true, false])(
  'security-only erasure reports actual privacy result %s with complete owner options',
  async (success) => {
    vi.stubGlobal('__SNIPTALE_SECURITY_E2E__', true);
    const state = createModeState();
    initializeBackgroundRuntime(state);
    const control = registerSecurityE2EControl.mock.calls[0]?.[0];
    expect(control).toBeDefined();
    const erased = deferred<{ success: boolean }>();
    eraseLocalExtensionDataFromBackground.mockReturnValueOnce(erased.promise);
    const completion = control.erase();
    expect(eraseLocalExtensionDataFromBackground).toHaveBeenCalledExactlyOnceWith(
      {
        type: MessageType.ERASE_LOCAL_EXTENSION_DATA,
        includeAiProviderSecrets: true,
        preservePreferences: false,
      },
      state
    );
    erased.resolve({ success });
    expect(await completion).toBe(success);
  }
);

it('injects native workspace authority and the shared gateway into the same coordinator', async () => {
  vi.stubGlobal('__SNIPTALE_SECURITY_E2E__', true);
  initializeBackgroundRuntime(createModeState());
  const deps = coordinatorDependencies();
  expect(deps.loadWorkspace).toBe(syncWiring.loadWorkspace);
  expect(deps.startWorkspaceExecutor).toBeTypeOf('function');
  const start = {
    source: nativeWorkspace().source,
    authentication: { kind: 'basic' as const, username: 'account', password: 'secret' },
    offscreenStartupId: 'startup',
    executorId: 'executor',
    executorRevision: 1,
  };
  await deps.startWorkspaceExecutor(start);
  expect(syncWiring.startWorkspaceExecutor).toHaveBeenCalledWith(start);
  const allocation = nativeWorkspace();
  const committed = deferred<void>();
  syncWiring.revokeWorkspace.mockReturnValueOnce(committed.promise);
  let settled = false;
  const revocation = deps.revokeWorkspace(allocation.source).then(() => {
    settled = true;
  });
  expect(syncWiring.revokeWorkspace).toHaveBeenCalledExactlyOnceWith(
    allocation.source.identity.incarnation
  );
  await Promise.resolve();
  expect(settled).toBe(false);
  committed.resolve();
  await revocation;
  expect(settled).toBe(true);
  syncWiring.revokeWorkspace.mockRejectedValueOnce(new Error('Native lifetime refusal'));
  await expect(deps.revokeWorkspace(allocation.source)).rejects.toThrow('Native lifetime refusal');
  const control = registerSecurityE2EControl.mock.calls[0]?.[0];
  expect(control.startWorkspace).toBe(syncWiring.startWorkspace);
});

it('revokes a pre-enrollment workspace when its current origin grant is removed', async () => {
  initializeBackgroundRuntime(createModeState());
  syncWiring.loadWorkspace.mockResolvedValue(nativeWorkspace());
  syncWiring.contains.mockResolvedValueOnce(false);
  const revoked = deferred<void>();
  syncWiring.permissionsRemoved.mockImplementationOnce(async (isAffected) => {
    expect(isAffected('https://dav.example.test')).toBe(true);
    expect(isAffected('https://unrelated.example.test')).toBe(false);
    revoked.resolve();
  });
  removedPermissionListener()({ origins: ['https://dav.example.test/*'] });
  await revoked.promise;
  expect(syncWiring.contains).toHaveBeenCalledExactlyOnceWith({
    origins: ['https://dav.example.test/*'],
  });
  expect(syncWiring.permissionsRemoved).toHaveBeenCalledOnce();
  expect(syncWiring.startWorkspace).not.toHaveBeenCalled();
});

it('contains a surviving executor after permission removal with missing native authority', async () => {
  initializeBackgroundRuntime(createModeState());
  const contained = deferred<void>();
  syncWiring.permissionsRemoved.mockImplementationOnce(async (isAffected) => {
    expect(isAffected('https://dav.example.test')).toBe(true);
    expect(isAffected('https://other.example.test')).toBe(true);
    contained.resolve();
  });
  removedPermissionListener()({ origins: ['https://dav.example.test/*'] });
  await contained.promise;
  expect(syncWiring.contains).not.toHaveBeenCalled();
  expect(syncWiring.startWorkspace).not.toHaveBeenCalled();
});

it.each(['connection', 'workspace', 'permission'] as const)(
  'contains uncertain authority after %s read failure and waits for drain before release',
  async (failure) => {
    initializeBackgroundRuntime(createModeState());
    if (failure === 'connection')
      syncWiring.loadConnection.mockRejectedValueOnce(new Error('private-native-error'));
    else if (failure === 'workspace')
      syncWiring.loadWorkspace.mockRejectedValueOnce(new Error('private-native-error'));
    else {
      syncWiring.loadWorkspace.mockResolvedValueOnce(nativeWorkspace());
      syncWiring.contains.mockRejectedValueOnce(new Error('private-permission-error'));
    }
    const entered = deferred<void>();
    const drained = deferred<void>();
    syncWiring.quiesce.mockImplementationOnce(async () => {
      entered.resolve();
      await drained.promise;
    });
    const logged = deferred<void>();
    syncWiring.warn.mockImplementationOnce((message: string) => {
      expect(message).toBe('Sync permission revocation failed');
      logged.resolve();
    });
    removedPermissionListener()({ origins: ['https://dav.example.test/*'] });
    await entered.promise;
    expect(syncWiring.reserveErasure).toHaveBeenCalledOnce();
    expect(syncWiring.release).not.toHaveBeenCalled();
    drained.resolve();
    await logged.promise;
    expect(syncWiring.release).toHaveBeenCalledOnce();
    expect(syncWiring.permissionsRemoved).not.toHaveBeenCalled();
    expect(syncWiring.startWorkspace).not.toHaveBeenCalled();
  }
);

it('releases failed containment and reports only the fixed permission diagnostic', async () => {
  initializeBackgroundRuntime(createModeState());
  syncWiring.loadWorkspace.mockRejectedValueOnce(new Error('private-native-error'));
  syncWiring.quiesce.mockRejectedValueOnce(new Error('private-drain-error'));
  const logged = deferred<void>();
  syncWiring.warn.mockImplementationOnce((message: string) => {
    expect(message).toBe('Sync permission revocation failed');
    logged.resolve();
  });
  removedPermissionListener()({ origins: ['https://dav.example.test/*'] });
  await logged.promise;
  expect(syncWiring.release).toHaveBeenCalledOnce();
  expect(syncWiring.permissionsRemoved).not.toHaveBeenCalled();
});

it('wires JOIN revocation and enrollment through the shared coordinator', async () => {
  vi.stubGlobal('__SNIPTALE_SECURITY_E2E__', true);
  initializeBackgroundRuntime(createModeState());
  const deps = coordinatorDependencies();
  const selected = nativeWorkspace();
  selected.source.kind = 'join';
  await deps.revokeWorkspace(selected.source);
  expect(syncWiring.revokeJoin).toHaveBeenCalledExactlyOnceWith(
    selected.source.identity.incarnation
  );
  expect(deps.enrollConnection).toBeTypeOf('function');
  await deps.enrollConnection(
    selected.source,
    {
      kind: 'basic',
      username: 'account',
      password: 'secret',
    },
    { version: 1, mode: 'on-demand' }
  );
  expect(syncWiring.enrollConnection).toHaveBeenCalledWith(
    selected.source,
    { kind: 'basic', username: 'account', password: 'secret' },
    { version: 1, mode: 'on-demand' },
    null,
    null,
    expect.any(Object)
  );
  expect(await deps.hasOriginPermission('https://dav.example.test')).toBe(true);
  expect(syncWiring.contains).toHaveBeenCalledWith({ origins: ['https://dav.example.test/*'] });
  const control = registerSecurityE2EControl.mock.calls[0]?.[0];
  expect(control?.enrollWorkspace).toBe(syncWiring.enrollWorkspace);
});

it('binds product ingress and retry in production without security controls', async () => {
  vi.stubGlobal('__SNIPTALE_SECURITY_E2E__', false);
  initializeBackgroundRuntime(createModeState());
  const coordinator = syncWiring.createCoordinator.mock.results.at(-1)?.value;
  expect(coordinator).toBeDefined();
  expect(syncWiring.configureProductRoute).toHaveBeenCalledExactlyOnceWith(
    coordinator,
    expect.any(Function),
    expect.any(Function)
  );
  expect(createRetryWakeup).toHaveBeenCalledOnce();
  await vi.waitFor(() => expect(runRetryWakeup).toHaveBeenCalledOnce());
  expect(registerSecurityE2EControl).not.toHaveBeenCalled();
  expect(coordinatorDependencies().productExecutor).toBe(syncWiring.productExecutor);
  expect(coordinator?.planWorkspace).toBe(syncWiring.planWorkspace);
  expect(coordinator?.productCommand).toBe(syncWiring.productCommand);
});
