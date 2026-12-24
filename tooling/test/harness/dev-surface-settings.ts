import { exampleProviders, type SettingsExample } from './dev-surface-settings-scenarios';
export { settingsExample, settingsExampleStorage } from './dev-surface-settings-scenarios';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import {
  PAGE_ACCESS_ALL_SITES_ORIGIN_PATTERNS,
  PageAccessOperation,
  type PageAccessResponse,
  type PageAccessStatus,
} from '@sniptale/runtime-contracts/messaging/page-access';
import {
  DEFAULT_AUDIO_TRANSCRIPTION_SYSTEM_PROMPT,
  DEFAULT_GLOBAL_SYSTEM_PROMPT,
  DEFAULT_SCENARIO_EDITOR_SYSTEM_PROMPT,
  DEFAULT_VOICE_INPUT_CORRECTION_SYSTEM_PROMPT,
} from '../../../apps/extension/src/composition/persistence/ai-settings/prompts.constants';
import { DEFAULT_SYNC_CHECKPOINT_INTERVAL } from '../../../apps/extension/src/composition/persistence/sync-capture/checkpoint-contracts';
import type {
  AIModelSelectionBootstrapPayload,
  AISecretProtectionStatusPayload,
  AISettingsPageRuntimeDataPayload,
  AiSettingsMutationResponse,
  AiSettingsQueryResponse,
} from '../../../apps/extension/src/contracts/messaging/ai-settings-runtime';
import type {
  SyncPopupRuntimeStatus,
  SyncProductResponse,
  SyncProductStatus,
} from '../../../apps/extension/src/contracts/messaging/contracts/runtime-message/sync-connection.types';
import type {
  SettingsTransferOperation,
  SettingsTransferResponse,
} from '../../../apps/extension/src/contracts/settings-transfer';
import type { SyncCacheStatus } from '../../../apps/extension/src/contracts/sync-cache';
import { buildSettingsTransferTree } from '../../../apps/extension/src/workflows/settings-transfer/tree';
import type { RuntimeResponseOverride } from './browser-mocks/browser-mocks.types';

const SETTINGS_FIXTURE_UNAVAILABLE_ERROR =
  'This operation is unavailable in the settings development surface fixture.';
const SETTINGS_FIXTURE_CACHE_BUDGET_BYTES = 512 * 1024 * 1024;
const SETTINGS_TRANSFER_OPERATIONS = new Set<SettingsTransferOperation>([
  'read-export-tree',
  'build-export-package',
  'inspect-import',
  'commit-import',
]);

function readOperation(message: unknown): string | null {
  return typeof message === 'object' &&
    message !== null &&
    'operation' in message &&
    typeof message.operation === 'string'
    ? message.operation
    : null;
}

function readSyncCommandKind(message: unknown): string | null {
  if (typeof message !== 'object' || message === null || !('command' in message)) {
    return null;
  }
  const command = message.command;
  return typeof command === 'object' &&
    command !== null &&
    'kind' in command &&
    typeof command.kind === 'string'
    ? command.kind
    : null;
}

function createDisconnectedSyncStatus(): SyncProductStatus {
  return {
    connection: null,
    workspace: null,
    workspaceJob: null,
    products: [],
  };
}

function createSyncCacheStatus(example: SettingsExample): SyncCacheStatus {
  return {
    budgetBytes: SETTINGS_FIXTURE_CACHE_BUDGET_BYTES,
    budgetRevision: 0,
    residentBytes: example === 'studio' ? 192 * 1024 * 1024 : 0,
    missingBytes: 0,
    pinnedBytes: 0,
    pinnedRoots: 0,
    overBudgetBytes: 0,
  };
}

function createDisconnectedSyncRuntimeStatus(): SyncPopupRuntimeStatus {
  return {
    configuration: 'unconfigured',
    connection: null,
    localPublication: 'published',
    activity: 'idle',
    remote: { knowledge: 'unknown' },
    protection: 'not-enrolled',
    issue: null,
    repair: null,
  };
}

const grantedPreviewOrigins = new Set<string>();
const grantedPreviewPermissions = new Set<chrome.runtime.ManifestPermission>();

function hasAllSitesPreviewPermission(): boolean {
  return PAGE_ACCESS_ALL_SITES_ORIGIN_PATTERNS.every((origin) => grantedPreviewOrigins.has(origin));
}

function createPageAccessStatus(allSitesGranted = false): PageAccessStatus {
  return {
    allSitesGranted,
    currentTabActive: false,
    currentTabId: null,
    currentTabOrigin: null,
    siteGranted: false,
    supported: false,
    unsupportedReason: 'missing-tab',
  };
}

function createSecretProtectionStatus(): AISecretProtectionStatusPayload {
  return {
    isEnabled: false,
    isUnlocked: true,
    mode: 'transparent',
    participants: { ai: false, webdav: false },
  };
}

function createModelSelectionBootstrap(example: SettingsExample): AIModelSelectionBootstrapPayload {
  const providers = exampleProviders(example);
  return {
    chromeAiEnabled: false,
    globalSystemPrompt: DEFAULT_GLOBAL_SYSTEM_PROMPT,
    models: providers.map((provider, i) => ({
      id: `30000000-0000-4000-8000-00000000000${i}`,
      providerId: provider.id,
      displayName: `Assistant ${i + 1}`,
      modelCode: `assistant-${i}`,
      systemPrompt: '',
    })),
    providers: providers.map(({ baseUrl: _url, ...provider }) => ({
      ...provider,
      destinationKind: 'external',
    })),
  };
}

function createSettingsRuntimeData(example: SettingsExample): AISettingsPageRuntimeDataPayload {
  return {
    audioTranscriptionSystemPrompt: DEFAULT_AUDIO_TRANSCRIPTION_SYSTEM_PROMPT,
    voiceInputCorrectionSystemPrompt: DEFAULT_VOICE_INPUT_CORRECTION_SYSTEM_PROMPT,
    scenarioEditorSystemPrompt: DEFAULT_SCENARIO_EDITOR_SYSTEM_PROMPT,
    secretProtectionStatus: createSecretProtectionStatus(),
    selectionBootstrap: {
      ...createModelSelectionBootstrap(example),
      providers: exampleProviders(example),
    },
  };
}

function handleAiSettingsQuery(
  message: unknown,
  example: SettingsExample
): AiSettingsQueryResponse {
  switch (readOperation(message)) {
    case 'read-settings-page-runtime-data':
      return { success: true, settingsRuntimeData: createSettingsRuntimeData(example) };
    case 'read-model-selection-bootstrap':
      return { success: true, modelSelection: createModelSelectionBootstrap(example) };
    case 'read-scenario-selection':
      return { success: true, scenarioSelection: null };
    case 'read-scenario-editor-system-prompt':
      return { success: true, scenarioEditorSystemPrompt: DEFAULT_SCENARIO_EDITOR_SYSTEM_PROMPT };
    case 'read-chrome-ai-content-system-prompt':
      return { success: true, systemPrompt: DEFAULT_GLOBAL_SYSTEM_PROMPT };
    default:
      return { success: false, error: SETTINGS_FIXTURE_UNAVAILABLE_ERROR };
  }
}

function handleAiSettingsMutation(message: unknown): AiSettingsMutationResponse {
  if (readOperation(message) === 'read-secret-protection-status') {
    return {
      success: true,
      secretProtectionStatus: createSecretProtectionStatus(),
    };
  }

  return { success: false, error: SETTINGS_FIXTURE_UNAVAILABLE_ERROR };
}

function handleSyncProductCommand(message: unknown, example: SettingsExample): SyncProductResponse {
  switch (readSyncCommandKind(message)) {
    case 'status':
      return {
        success: true,
        result: { kind: 'status', status: createDisconnectedSyncStatus() },
      };
    case 'checkpoint-policy':
      return {
        success: true,
        result: { kind: 'checkpoint-policy', intervalMs: DEFAULT_SYNC_CHECKPOINT_INTERVAL },
      };
    case 'cache-status':
      return {
        success: true,
        result: { kind: 'cache-status', status: createSyncCacheStatus(example) },
      };
    case 'runtime-status':
      return {
        success: true,
        result: { kind: 'runtime-status', status: createDisconnectedSyncRuntimeStatus() },
      };
    default:
      return { success: false, error: 'Sync product command refused' };
  }
}

function handleSettingsTransfer(message: unknown): SettingsTransferResponse {
  const operation = readOperation(message);
  if (operation === 'read-export-tree') {
    return {
      success: true,
      operation: 'read-export-tree',
      tree: buildSettingsTransferTree(),
    };
  }
  const reportedOperation: SettingsTransferOperation =
    operation !== null && SETTINGS_TRANSFER_OPERATIONS.has(operation as SettingsTransferOperation)
      ? (operation as SettingsTransferOperation)
      : 'read-export-tree';
  return {
    success: false,
    operation: reportedOperation,
    errorCode: 'unauthorized',
    error: SETTINGS_FIXTURE_UNAVAILABLE_ERROR,
  };
}

function handlePageAccess(message: unknown): PageAccessResponse {
  const operation = readOperation(message);
  const allSitesGranted = hasAllSitesPreviewPermission();
  if (operation === PageAccessOperation.READ_STATUS) {
    return {
      success: true,
      status: createPageAccessStatus(allSitesGranted),
    };
  }
  if (operation === PageAccessOperation.REGISTER_GRANTED_ALL_SITES && allSitesGranted) {
    return {
      success: true,
      result: 'registered',
      status: createPageAccessStatus(true),
    };
  }
  return {
    success: false,
    result: 'permission-denied',
    status: createPageAccessStatus(allSitesGranted),
    error: SETTINGS_FIXTURE_UNAVAILABLE_ERROR,
  };
}

/** Safe fixture responses for the settings development surface without secrets or network calls. */
export function createSettingsDevRuntimeResponses(
  example: SettingsExample = 'default'
): Record<string, RuntimeResponseOverride> {
  return {
    [MessageType.AI_SETTINGS_QUERY]: (message: unknown) => handleAiSettingsQuery(message, example),
    [MessageType.AI_SETTINGS_MUTATION]: handleAiSettingsMutation,
    [MessageType.SYNC_PRODUCT_COMMAND]: (message: unknown) =>
      handleSyncProductCommand(message, example),
    [MessageType.SETTINGS_TRANSFER]: handleSettingsTransfer,
    [MessageType.PAGE_ACCESS]: handlePageAccess,
  };
}

export { installSettingsDevVoiceHistoryPortMock } from './dev-surface-settings-voice-history-port';

type PermissionEventEmitter = {
  emit?: (permissions: chrome.permissions.Permissions) => void;
};

function readStringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function parsePermissionsQuery(query: unknown): {
  origins: string[];
  permissions: chrome.runtime.ManifestPermission[];
} {
  if (typeof query !== 'object' || query === null) {
    return { origins: [], permissions: [] };
  }
  const record = query as Record<string, unknown>;
  return {
    origins: readStringList(record['origins']),
    permissions: readStringList(record['permissions']) as chrome.runtime.ManifestPermission[],
  };
}

function emitPermissionDelta(
  eventTarget: unknown,
  origins: string[],
  permissions: chrome.runtime.ManifestPermission[]
): void {
  if (origins.length === 0 && permissions.length === 0) return;
  const emitter = eventTarget as PermissionEventEmitter | undefined;
  const delta: chrome.permissions.Permissions = {};
  if (origins.length > 0) delta.origins = origins;
  if (permissions.length > 0) delta.permissions = permissions;
  emitter?.emit?.(delta);
}

function installSettingsDevPermissionsMock(chromeGlobal: Record<string, unknown>): void {
  grantedPreviewOrigins.clear();
  grantedPreviewPermissions.clear();

  const existing =
    typeof chromeGlobal['permissions'] === 'object' && chromeGlobal['permissions'] !== null
      ? (chromeGlobal['permissions'] as Record<string, unknown>)
      : {};

  Object.defineProperty(chromeGlobal, 'permissions', {
    configurable: true,
    value: {
      ...existing,
      contains: (query: unknown, callback?: (granted: boolean) => void) => {
        const { origins, permissions } = parsePermissionsQuery(query);
        const granted =
          origins.every((origin) => grantedPreviewOrigins.has(origin)) &&
          permissions.every((permission) => grantedPreviewPermissions.has(permission));
        callback?.(granted);
        return Promise.resolve(granted);
      },
      getAll: (callback?: (permissions: chrome.permissions.Permissions) => void) => {
        const snapshot: chrome.permissions.Permissions = {
          origins: [...grantedPreviewOrigins],
          permissions: [...grantedPreviewPermissions],
        };
        callback?.(snapshot);
        return Promise.resolve(snapshot);
      },
      request: (query: unknown, callback?: (granted: boolean) => void) => {
        const { origins, permissions } = parsePermissionsQuery(query);
        const addedOrigins = origins.filter((origin) => !grantedPreviewOrigins.has(origin));
        const addedPermissions = permissions.filter(
          (permission) => !grantedPreviewPermissions.has(permission)
        );
        for (const origin of addedOrigins) grantedPreviewOrigins.add(origin);
        for (const permission of addedPermissions) grantedPreviewPermissions.add(permission);
        emitPermissionDelta(existing['onAdded'], addedOrigins, addedPermissions);
        callback?.(true);
        return Promise.resolve(true);
      },
      remove: (query: unknown, callback?: (removed: boolean) => void) => {
        const { origins, permissions } = parsePermissionsQuery(query);
        const removedOrigins = origins.filter((origin) => grantedPreviewOrigins.delete(origin));
        const removedPermissions = permissions.filter((permission) =>
          grantedPreviewPermissions.delete(permission)
        );
        emitPermissionDelta(existing['onRemoved'], removedOrigins, removedPermissions);
        callback?.(true);
        return Promise.resolve(true);
      },
    },
  });
}

/**
 * Install safe settings development surface mocks for file-scheme access and optional permissions.
 */
export function installSettingsDevChromeExtensionMock(
  host: { chrome?: Record<string, unknown> } = window as typeof window & {
    chrome?: Record<string, unknown>;
  },
  example: SettingsExample = 'default'
): void {
  const chromeGlobal = host.chrome;
  if (!chromeGlobal) return;

  installSettingsDevPermissionsMock(chromeGlobal);
  if (example === 'studio') {
    for (const origin of PAGE_ACCESS_ALL_SITES_ORIGIN_PATTERNS) grantedPreviewOrigins.add(origin);
  }

  const existingExtension =
    typeof chromeGlobal['extension'] === 'object' && chromeGlobal['extension'] !== null
      ? (chromeGlobal['extension'] as Record<string, unknown>)
      : {};

  if (typeof existingExtension['isAllowedFileSchemeAccess'] === 'function') return;

  Object.defineProperty(chromeGlobal, 'extension', {
    configurable: true,
    value: {
      ...existingExtension,
      isAllowedFileSchemeAccess: (callback?: (isAllowedAccess: boolean) => void) => {
        callback?.(false);
        return Promise.resolve(false);
      },
    },
  });
}
