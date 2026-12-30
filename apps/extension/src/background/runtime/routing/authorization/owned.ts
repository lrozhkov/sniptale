import {
  isNativeRenderMessage,
  isServerMessage,
} from '../../../../contracts/messaging/contracts/runtime/native-app';
import { getVectorCatalogCallerKey } from '../../../vector-catalog/route';
import { getSimplifyCallerKey } from '../../../simplify/route';
import { parseSyncProductRequest } from '../../../../contracts/messaging/contracts/runtime/sync-product';
import { authorizeSyncProductSender } from '../../../sync-connection/product-route';
import type { AISecretUnlockMessage } from '../../../../contracts/messaging/ai-secret-unlock';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import { isOwnedSettingsPage } from '../../../../platform/navigation/extension-pages';
import {
  authorizeContentLlmRoute,
  authorizeAISecretUnlockSender,
  authorizeLlmSessionRequestRoute,
  authorizeScenarioEditorLlmRoute,
} from '../../../ai/routes';
import { isPopupTabRouteSenderUrl } from '../capabilities/popup-tab/route-capabilities';
import { markPreauthorizedPopupTabRouteCapabilityRequestMessage } from '../capabilities/popup-tab/preauthorization';
import { authorizeContentSender } from '../../../routing-contracts/capabilities/content-action/sender-binding';
import { consumeContentPrivilegedActionCapabilityBinding } from '../../../routing-contracts/capabilities/content-action/route';
import {
  AUTHORIZED,
  authorize,
  reject,
  type IpcAuthorizationResult,
} from '../../../routing-contracts/authorization-result';
import type { BackgroundOwnedAuthorizationRequest } from './background-owned.types';
import {
  backgroundOwnedRouteInventory,
  getBackgroundOwnedRouteInventoryEntry,
} from '../action-kernel/owned-route-inventory';
import {
  createBackgroundOwnedRoutePreauthorization,
  type BackgroundOwnedRouteInventoryEntry,
} from '../../../routing-contracts/owned-route-context';
import { authorizeAiSettingsMutationRoute, authorizeAiSettingsQueryRoute } from './ai-settings';
import {
  classifyBackgroundOwnedSender,
  isPageAccessSenderUrl,
  isWebSnapshotViewerSenderUrl,
} from './sender-classification';
import {
  classifySettingsPageSenderUrl,
  isImageEditorSenderUrl,
  isGallerySenderUrl,
} from '../../../../platform/navigation/extension-pages/sender-url';
import { hasOffscreenRuntimeCapability } from '../../../offscreen-document/sender-policy';

export const backgroundOwnedPolicyAuthorityByMessageType = new Map(
  getBackgroundOwnedPolicyEntries()
);

type BackgroundOwnedAuthorizationDispatcher = {
  readonly authorize: (
    request: BackgroundOwnedAuthorizationRequest,
    entry: BackgroundOwnedRouteInventoryEntry
  ) => IpcAuthorizationResult | Promise<IpcAuthorizationResult>;
  readonly handlerId: BackgroundOwnedRouteInventoryEntry['handlerId'];
  readonly messageTypes: readonly string[];
  readonly ownerModule: string;
  readonly policyAuthorityFamily: string;
};

export const backgroundOwnedAuthorizationBindings = {
  'vector-catalog': (request) =>
    getVectorCatalogCallerKey(request.sender) ? AUTHORIZED : reject('unauthorized'),
  'page-launch-preferences': authorizePageLaunchPreferencesRoute,
  'aggregate-promotion': authorizeAggregatePromotionRoute,
  'ai-secret-unlock': authorizeAiSecretUnlockRoute,
  'ai-settings-mutation': authorizeAiSettingsMutationRoute,
  'ai-settings-navigation': authorizeAiSettingsNavigationRoute,
  'ai-settings-query': authorizeAiSettingsQueryRoute,
  'annotation-fork-session': authorizeAnnotationForkSessionRoute,
  'content-action-capability-issuance': authorizeContentActionCapabilityIssuance,
  'content-runtime-wakeup': authorizeContentRuntimeWakeupRoute,
  simplify: (request) =>
    getSimplifyCallerKey(request.sender) ? AUTHORIZED : reject('Unauthorized simplify sender'),
  'frame-annotation-raster': authorizeFrameAnnotationRasterRoute,
  'llm-content-processing': authorizeContentLlmRoute,
  'llm-scenario-editor-processing': authorizeScenarioEditorLlmRoute,
  'llm-session': authorizeLlmSessionRequestRoute,
  'local-data-erasure': authorizeLocalDataErasureRoute,
  'native-app-runtime': authorizeNativeAppRoute,
  'page-access': authorizePageAccessRoute,
  'popup-export-job': authorizePopupExportJobRoute,
  'popup-tab-route-capability-issuance': authorizePopupTabRouteCapabilityIssuance,
  'settings-transfer': authorizeSettingsTransferRoute,
  'sync-product': authorizeSyncProduct,
  'sync-connection-origin-permission': authorizeSyncConnectionOriginPermission,
  'voice-input-offscreen-event': authorizeVoiceInputOffscreenEvent,
} satisfies Record<
  BackgroundOwnedRouteInventoryEntry['handlerId'],
  BackgroundOwnedAuthorizationDispatcher['authorize']
>;

export const backgroundOwnedAuthorizationDispatchers = backgroundOwnedRouteInventory.map(
  (entry) => ({
    authorize: backgroundOwnedAuthorizationBindings[entry.handlerId],
    handlerId: entry.handlerId,
    messageTypes: entry.messageTypes,
    ownerModule: entry.ownerModule,
    policyAuthorityFamily: entry.policyAuthorityFamily,
  })
) as readonly BackgroundOwnedAuthorizationDispatcher[];

function authorizeAiSecretUnlockRoute(
  request: BackgroundOwnedAuthorizationRequest,
  routeEntry: BackgroundOwnedRouteInventoryEntry
): IpcAuthorizationResult {
  const reason = authorizeAISecretUnlockSender(
    request.message as AISecretUnlockMessage,
    request.sender
  );
  if (reason) {
    return reject(reason);
  }
  return authorize(
    createBackgroundOwnedRoutePreauthorization({
      entry: routeEntry,
      handle: { kind: 'ai-secret-unlock-route' },
      message: request.message,
      senderClassification: classifyBackgroundOwnedSender(request.sender),
    })
  );
}

function authorizePageAccessRoute(
  request: BackgroundOwnedAuthorizationRequest
): IpcAuthorizationResult {
  if (!isPageAccessSenderUrl(request.sender.url)) {
    return reject('Unauthorized page access sender');
  }

  return AUTHORIZED;
}

function authorizeAiSettingsNavigationRoute(
  request: BackgroundOwnedAuthorizationRequest,
  routeEntry: BackgroundOwnedRouteInventoryEntry
): IpcAuthorizationResult {
  const senderDecision = authorizeContentSender(request.sender);
  if (!senderDecision.allowed) {
    return reject('Unauthorized AI settings navigation sender');
  }
  const senderBinding = consumeContentPrivilegedActionCapabilityBinding({
    actionType: MessageType.AI_SETTINGS_NAVIGATION,
    contentIntent: request.message['contentIntent'],
    resolvedTabId: senderDecision.principal.tabId,
    sender: request.sender,
  });
  if (!senderBinding) {
    return reject('Unauthorized AI settings navigation intent');
  }
  return authorize(
    createBackgroundOwnedRoutePreauthorization({
      entry: routeEntry,
      handle: { kind: 'background-owned-route-policy' },
      message: request.message,
      senderClassification: 'content-tab-runtime',
    })
  );
}

function authorizeAnnotationForkSessionRoute(
  request: BackgroundOwnedAuthorizationRequest,
  routeEntry: BackgroundOwnedRouteInventoryEntry
): IpcAuthorizationResult {
  const senderDecision = authorizeContentSender(request.sender);
  if (!senderDecision.allowed) return reject('Unauthorized annotation fork session sender');
  return authorize(
    createBackgroundOwnedRoutePreauthorization({
      entry: routeEntry,
      handle: { kind: 'annotation-fork-session', senderBinding: senderDecision.principal },
      message: request.message,
      senderClassification: 'content-tab-runtime',
    })
  );
}

function authorizeFrameAnnotationRasterRoute(
  request: BackgroundOwnedAuthorizationRequest
): IpcAuthorizationResult {
  return isImageEditorSenderUrl(request.sender.url) ||
    isWebSnapshotViewerSenderUrl(request.sender.url)
    ? AUTHORIZED
    : reject('Unauthorized frame annotation raster sender');
}

function authorizeLocalDataErasureRoute(
  request: BackgroundOwnedAuthorizationRequest
): IpcAuthorizationResult {
  return isOwnedSettingsPage(request.sender.url)
    ? AUTHORIZED
    : reject('Unauthorized local data erasure sender');
}

function authorizeSettingsTransferRoute(
  request: BackgroundOwnedAuthorizationRequest
): IpcAuthorizationResult {
  return classifySettingsPageSenderUrl(request.sender.url) === 'ordinary-settings-page'
    ? AUTHORIZED
    : reject('Unauthorized settings transfer sender');
}

function authorizeAggregatePromotionRoute(
  request: BackgroundOwnedAuthorizationRequest
): IpcAuthorizationResult {
  return isGallerySenderUrl(request.sender.url)
    ? AUTHORIZED
    : reject('Unauthorized aggregate promotion sender');
}

function authorizeNativeAppRoute(
  request: BackgroundOwnedAuthorizationRequest,
  routeEntry: BackgroundOwnedRouteInventoryEntry
): IpcAuthorizationResult {
  const { sender, message } = request;
  const render = message.type === MessageType.NATIVE_APP_RENDER;
  const server = message.type === MessageType.RENDER_SERVER;
  const gallery = isGallerySenderUrl(sender.url);
  if (render || server) {
    if (
      (render && (!isNativeRenderMessage(message) || !gallery)) ||
      (server &&
        (!isServerMessage(message) ||
          (!gallery &&
            (message.action.op === 'render' ||
              classifySettingsPageSenderUrl(sender.url) !== 'ordinary-settings-page')))) ||
      !sender.id ||
      sender.id !== globalThis.chrome?.runtime?.id ||
      (sender.origin !== undefined && sender.origin !== 'chrome-extension://' + sender.id) ||
      sender.frameId !== 0 ||
      !sender.documentId ||
      (sender.documentLifecycle !== undefined && sender.documentLifecycle !== 'active') ||
      sender.tab?.id === undefined ||
      sender.tab.id < 0
    )
      return reject('Unauthorized Desktop export sender');
  } else if (classifySettingsPageSenderUrl(sender.url) !== 'ordinary-settings-page') {
    return reject('Unauthorized native app runtime sender');
  }

  return authorize(
    createBackgroundOwnedRoutePreauthorization({
      entry: routeEntry,
      handle: { kind: 'background-owned-route-policy' },
      message: request.message,
      senderClassification:
        render || (server && gallery)
          ? 'gallery-page'
          : server
            ? 'settings-page'
            : classifyBackgroundOwnedSender(sender),
    })
  );
}

function authorizePopupExportJobRoute(
  request: BackgroundOwnedAuthorizationRequest
): IpcAuthorizationResult {
  return isPopupTabRouteSenderUrl(request.sender.url)
    ? AUTHORIZED
    : reject('Unauthorized popup export job sender');
}

function authorizePopupTabRouteCapabilityIssuance(
  request: BackgroundOwnedAuthorizationRequest
): IpcAuthorizationResult {
  if (!isPopupTabRouteSenderUrl(request.sender.url)) {
    return reject('Unauthorized tab route capability sender');
  }
  markPreauthorizedPopupTabRouteCapabilityRequestMessage(request.message);
  return AUTHORIZED;
}

function authorizeSyncConnectionOriginPermission(
  request: BackgroundOwnedAuthorizationRequest,
  routeEntry: BackgroundOwnedRouteInventoryEntry
): IpcAuthorizationResult {
  if (request.sender.tab || !hasOffscreenRuntimeCapability(request.sender)) {
    return reject(
      request.message.type === MessageType.SYNC_CONNECTION_CREDENTIAL
        ? 'Sync credential query refused'
        : 'Sync origin permission query refused'
    );
  }
  return authorize(
    createBackgroundOwnedRoutePreauthorization({
      entry: routeEntry,
      handle: { kind: 'background-owned-route-policy' },
      message: request.message,
      senderClassification: 'offscreen-document',
    })
  );
}

function authorizeVoiceInputOffscreenEvent(
  request: BackgroundOwnedAuthorizationRequest,
  routeEntry: BackgroundOwnedRouteInventoryEntry
): IpcAuthorizationResult {
  // Chrome may omit documentId for offscreen senders. The canonical policy still binds the
  // sender to this extension's exact offscreen document path and rejects neighboring pages.
  if (!hasOffscreenRuntimeCapability(request.sender)) {
    return reject('Unauthorized voice input offscreen event sender');
  }
  return authorize(
    createBackgroundOwnedRoutePreauthorization({
      entry: routeEntry,
      handle: { kind: 'background-owned-route-policy' },
      message: request.message,
      senderClassification: 'offscreen-document',
    })
  );
}

function authorizeContentActionCapabilityIssuance(
  request: BackgroundOwnedAuthorizationRequest,
  routeEntry: BackgroundOwnedRouteInventoryEntry
): IpcAuthorizationResult {
  const senderDecision = authorizeContentSender(request.sender);
  if (!senderDecision.allowed) {
    return reject('Unauthorized content action capability sender');
  }
  return authorize(
    createBackgroundOwnedRoutePreauthorization({
      entry: routeEntry,
      handle: {
        kind: 'content-action-capability-issuance',
        senderBinding: senderDecision.principal,
      },
      message: request.message,
      senderClassification: 'content-tab-runtime',
    })
  );
}

function authorizeContentRuntimeWakeupRoute(
  request: BackgroundOwnedAuthorizationRequest,
  routeEntry: BackgroundOwnedRouteInventoryEntry
): IpcAuthorizationResult {
  // Passive wake-up has no privileged effect by itself. Chrome can identify dynamically injected
  // isolated-world code by this extension's generated script URL instead of the page URL; admit
  // only this extension's origin here. Pin activation still requires its one-shot capability.
  const senderDecision = authorizeContentSender(request.sender, undefined, {
    allowOwnedExtensionSender: true,
  });
  if (!senderDecision.allowed) {
    return reject(`Unauthorized content runtime wake-up sender: ${senderDecision.reason}`);
  }
  if (
    (request.message['pinToTab'] === true || request.message['autoPinToTab'] === true) &&
    !consumeContentPrivilegedActionCapabilityBinding({
      actionType: MessageType.CONTENT_RUNTIME_WAKEUP,
      contentIntent: request.message['contentIntent'],
      resolvedTabId: senderDecision.principal.tabId,
      sender: request.sender,
    })
  ) {
    return reject('Unauthorized pin-to-tab permission request');
  }
  return authorize(
    createBackgroundOwnedRoutePreauthorization({
      entry: routeEntry,
      handle: { kind: 'content-runtime-wakeup', senderBinding: senderDecision.principal },
      message: request.message,
      senderClassification: 'content-tab-runtime',
    })
  );
}

export function authorizeBackgroundOwnedRoute(
  request: BackgroundOwnedAuthorizationRequest
): IpcAuthorizationResult {
  const authorization = authorizeBackgroundOwnedRouteMaybeAsync(request);
  if (isPromise(authorization)) {
    return reject('Async background-owned IPC authorization requires async dispatch');
  }
  return authorization;
}

export function authorizeBackgroundOwnedRouteMaybeAsync(
  request: BackgroundOwnedAuthorizationRequest
): IpcAuthorizationResult | Promise<IpcAuthorizationResult> {
  const routeEntry = getBackgroundOwnedRouteInventoryEntry(request.message.type);
  const dispatcher = backgroundOwnedAuthorizationDispatchers.find((entry) =>
    entry.messageTypes.includes(request.message.type)
  );
  if (!routeEntry || !dispatcher) {
    return reject(`Missing background-owned IPC policy for ${request.message.type}`);
  }
  return dispatcher.authorize(request, routeEntry);
}

function isPromise<TValue>(value: TValue | Promise<TValue>): value is Promise<TValue> {
  return typeof (value as { then?: unknown }).then === 'function';
}

function getBackgroundOwnedPolicyEntries(): Array<[string, string]> {
  return backgroundOwnedRouteInventory.flatMap((entry) =>
    entry.messageTypes.map((messageType): [string, string] => [
      messageType,
      entry.policyAuthorityFamily,
    ])
  );
}

function authorizePageLaunchPreferencesRoute(
  request: BackgroundOwnedAuthorizationRequest,
  entry: BackgroundOwnedRouteInventoryEntry
): IpcAuthorizationResult {
  const decision = authorizeContentSender(request.sender, undefined, {
    allowOwnedExtensionSender: true,
  });
  if (!decision.allowed) return reject('Unauthorized page-launch preferences sender');
  return authorize(
    createBackgroundOwnedRoutePreauthorization({
      entry,
      handle: { kind: 'background-owned-route-policy' },
      message: request.message,
      senderClassification: 'content-tab-runtime',
    })
  );
}

function authorizeSyncProduct(
  request: BackgroundOwnedAuthorizationRequest
): IpcAuthorizationResult | Promise<IpcAuthorizationResult> {
  const parsed = parseSyncProductRequest(request.message);
  const admission = parsed && authorizeSyncProductSender(parsed.command, request.sender);
  const decide = (allowed: boolean) =>
    allowed ? AUTHORIZED : reject('Sync product command refused');
  return admission instanceof Promise ? admission.then(decide) : decide(Boolean(admission));
}
