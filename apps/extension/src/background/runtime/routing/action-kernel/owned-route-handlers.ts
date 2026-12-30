import {
  createNativeEditorVectorCatalogRoute,
  routeEditorVectorCatalogMessage,
} from '../../../vector-catalog/route';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import { attachOffscreenCommandCapability } from '@sniptale/platform/security/offscreen-command-capability';
import {
  ensureOffscreenDocument,
  waitForOffscreenReady,
} from '../../../offscreen-document/service';
import { getBackgroundRuntimeMessaging } from '../../../routing-contracts/runtime-messaging/services';
import { createSimplifyRoute, routeSimplifyMessage } from '../../../simplify/route';
import { routeSyncProductCommand } from '../../../sync-connection/product-route';
import { routePageLaunchPreferencesMessage } from '../../page-access/page-launch-preferences';
import {
  routeAISecretUnlockMessage,
  routeAiSettingsQueryMessage,
  routeAiSettingsMutationMessage,
  routeLlmMessage,
  routeLlmSessionMessage,
  routeScenarioEditorLlmMessage,
} from '../../../ai/routes';
import { routeAiSettingsNavigationMessage } from '../../../ai/settings/navigation-route';
import { routePageAccessMessage } from '../../../page-access/route';
import { routeNativeAppRuntimeMessage } from '../../native-app/route';
import { routeContentRuntimeWakeupMessage } from '../../page-access/wakeup-route';
import { routePagePackageJobMessage } from '../../../capture/page-package/job/route';
import { eraseLocalExtensionDataFromBackground } from '../runtime-wiring/privacy-erasure';
import { routeLocalDataErasureMessage } from '../../../application/privacy-erasure/route';
import { routeSettingsTransferMessage } from '../../../application/settings-transfer/route';
import { routePopupTabRouteCapabilityRequest } from '../capabilities/popup-tab/route-capabilities';
import * as contentCaps from '../../../routing-contracts/capabilities/content-action/route';
import type { ContentSenderBinding } from '../../../routing-contracts/capabilities/content-action/capability-store';
import {
  getAnnotationForkSessionSenderBinding,
  getContentActionCapabilityIssuanceSenderBinding,
  getContentRuntimeWakeupSenderBinding,
  type BackgroundOwnedRouteContext,
} from '../../../routing-contracts/owned-route-context';
import { backgroundOwnedRouteInventory } from './owned-route-inventory';
import type { BackgroundOwnedRouteHandlerId } from '../../../routing-contracts/owned-route-context';
import type { ActionResult, BackgroundOwnedAction } from './types';
import { routeSyncConnectionOriginPermission } from '../../../sync-connection/route';
import { routeVoiceInputOffscreenEvent } from '../../../voice-input/route';
import { routeFrameAnnotationRasterMessage } from '../../../frame-annotation-raster/route';
import { routeAnnotationForkSessionMessage } from '../../../annotation-fork-session/route';
import { routeAggregatePromotionMessage } from '../../../application/aggregate-promotion/route';
import {
  cancelPopupExportPagePackage,
  requestPopupExportPagePackage,
} from '../boundary/popup-export-routing';

type BackgroundOwnedRouteHandler = (
  action: BackgroundOwnedAction,
  routeContext: BackgroundOwnedRouteContext | null
) => ActionResult | null;

type BackgroundOwnedRouteDispatcher = {
  readonly handlerId: BackgroundOwnedRouteHandlerId;
  readonly messageTypes: readonly string[];
  readonly ownerModule: string;
  readonly route: BackgroundOwnedRouteHandler;
};

const vectorCatalogRoute = createNativeEditorVectorCatalogRoute();

const simplifyRoute = createSimplifyRoute({
  async ensureDocument() {
    await ensureOffscreenDocument('Compute Simplify image effects in a dedicated worker');
    await waitForOffscreenReady();
  },
  send: (command) =>
    getBackgroundRuntimeMessaging().sendRuntimeMessage(
      attachOffscreenCommandCapability({ ...command, type: MessageType.OFFSCREEN_SIMPLIFY_COMMAND })
    ),
  createId: () => crypto.randomUUID(),
});

/** Releases this registered route instance's sessions when the native tab lifecycle ends. */
export const retireSimplifySessionsForTab = simplifyRoute.retireTab;

const keepOpen = (handled: boolean): ActionResult | null =>
  handled ? { handled: true, keepChannelOpen: true } : null;

export const backgroundOwnedHandlerBindings = {
  'vector-catalog': (action) =>
    keepOpen(
      routeEditorVectorCatalogMessage(
        vectorCatalogRoute,
        action.message,
        action.context.sender,
        action.context.sendResponse
      )
    ),
  'page-launch-preferences': routePageLaunchPreferencesAction,
  'aggregate-promotion': routeAggregatePromotionAction,
  'ai-secret-unlock': routeAiSecretUnlockAction,
  'ai-settings-mutation': routeAiSettingsMutationAction,
  'ai-settings-navigation': routeAiSettingsNavigationAction,
  'ai-settings-query': routeAiSettingsQueryAction,
  'annotation-fork-session': routeAnnotationForkSessionAction,
  'content-action-capability-issuance': routeContentActionCapabilityIssuance,
  'content-runtime-wakeup': routeContentRuntimeWakeupAction,
  simplify: (action) =>
    keepOpen(
      routeSimplifyMessage(
        simplifyRoute,
        action.message,
        action.context.sender,
        action.context.sendResponse
      )
    ),
  'frame-annotation-raster': routeFrameAnnotationRasterAction,
  'llm-content-processing': routeLlmAction,
  'llm-scenario-editor-processing': routeScenarioEditorLlmAction,
  'llm-session': routeLlmSessionAction,
  'local-data-erasure': routeLocalDataErasureAction,
  'native-app-runtime': routeNativeAppRuntimeAction,
  'page-access': routePageAccessAction,
  'popup-export-job': routePopupExportJobAction,
  'popup-tab-route-capability-issuance': routePopupTabRouteCapabilityAction,
  'settings-transfer': routeSettingsTransferAction,
  'sync-product': (action) =>
    keepOpen(
      routeSyncProductCommand(action.message, action.context.sender, action.context.sendResponse)
    ),
  'sync-connection-origin-permission': routeSyncConnectionOriginPermissionAction,
  'voice-input-offscreen-event': routeVoiceInputOffscreenEventAction,
} satisfies Record<BackgroundOwnedRouteHandlerId, BackgroundOwnedRouteHandler>;

export const backgroundOwnedRouteDispatchers = backgroundOwnedRouteInventory.map((entry) => ({
  handlerId: entry.handlerId,
  messageTypes: entry.messageTypes,
  ownerModule: entry.ownerModule,
  route: backgroundOwnedHandlerBindings[entry.handlerId],
})) as readonly BackgroundOwnedRouteDispatcher[];

export function dispatchBackgroundOwnedRoute(
  action: BackgroundOwnedAction,
  routeContext: BackgroundOwnedRouteContext | null
): ActionResult {
  const dispatcher = backgroundOwnedRouteDispatchers.find((entry) =>
    entry.messageTypes.includes(action.message.type)
  );
  return dispatcher?.route(action, routeContext) ?? { handled: false };
}

function routePopupExportJobAction(action: BackgroundOwnedAction): ActionResult | null {
  return keepOpen(
    routePagePackageJobMessage(action.message, action.context.sendResponse, {
      cancelPagePackage: cancelPopupExportPagePackage,
      requestPagePackage: requestPopupExportPagePackage,
    })
  );
}

function routeAggregatePromotionAction(action: BackgroundOwnedAction): ActionResult | null {
  return keepOpen(routeAggregatePromotionMessage(action.message, action.context.sendResponse));
}

function routeFrameAnnotationRasterAction(action: BackgroundOwnedAction): ActionResult | null {
  return keepOpen(routeFrameAnnotationRasterMessage(action.message, action.context.sendResponse));
}

function routeSyncConnectionOriginPermissionAction(
  action: BackgroundOwnedAction
): ActionResult | null {
  const { runtimeState, sender, sendResponse } = action.context;
  if (runtimeState.syncCredentialRoute?.(action.message, sender, sendResponse))
    return keepOpen(true);
  if (runtimeState.syncOriginPermissionRoute)
    return keepOpen(runtimeState.syncOriginPermissionRoute(action.message, sender, sendResponse));
  return keepOpen(routeSyncConnectionOriginPermission(action.message, sender, sendResponse));
}

function routeVoiceInputOffscreenEventAction(action: BackgroundOwnedAction): ActionResult | null {
  return keepOpen(
    routeVoiceInputOffscreenEvent(
      action.message,
      action.context.sendResponse,
      action.context.runtimeState.voiceInputRuntime
    )
  );
}

function routeNativeAppRuntimeAction(
  action: BackgroundOwnedAction,
  routeContext: BackgroundOwnedRouteContext | null
): ActionResult | null {
  return keepOpen(
    routeNativeAppRuntimeMessage(
      action.message,
      action.context.sender,
      action.context.sendResponse,
      routeContext
    )
  );
}

function routeLlmSessionAction(action: BackgroundOwnedAction): ActionResult | null {
  return keepOpen(
    routeLlmSessionMessage(
      action.message,
      action.context.sender,
      action.context.sendResponse,
      action.context.runtimeState.secretProtection
    )
  );
}

function routeAiSettingsQueryAction(
  action: BackgroundOwnedAction,
  routeContext: BackgroundOwnedRouteContext | null
): ActionResult | null {
  return keepOpen(
    routeAiSettingsQueryMessage(
      action.message,
      action.context.sender,
      action.context.sendResponse,
      routeContext,
      action.context.runtimeState.secretProtection
    )
  );
}

function routeAiSettingsMutationAction(action: BackgroundOwnedAction): ActionResult | null {
  return keepOpen(
    routeAiSettingsMutationMessage(
      action.message,
      action.context.sender,
      action.context.sendResponse,
      action.context.runtimeState.secretProtection,
      action.context.runtimeState.aiSettingsMutator
    )
  );
}

function routeAiSettingsNavigationAction(
  action: BackgroundOwnedAction,
  routeContext: BackgroundOwnedRouteContext | null
): ActionResult | null {
  return keepOpen(
    routeAiSettingsNavigationMessage(action.message, action.context.sendResponse, routeContext)
  );
}

function routeAnnotationForkSessionAction(
  action: BackgroundOwnedAction,
  routeContext: BackgroundOwnedRouteContext | null
): ActionResult | null {
  return keepOpen(
    routeAnnotationForkSessionMessage({
      message: action.message,
      senderBinding: getAnnotationForkSessionSenderBinding(routeContext, action.message),
      sendResponse: action.context.sendResponse,
    })
  );
}

function routeAiSecretUnlockAction(
  action: BackgroundOwnedAction,
  routeContext: BackgroundOwnedRouteContext | null
): ActionResult | null {
  return keepOpen(
    routeAISecretUnlockMessage(
      action.message,
      action.context.sender,
      action.context.sendResponse,
      routeContext,
      action.context.runtimeState.secretProtection,
      action.context.runtimeState.secretUnlockSync
    )
  );
}

function routePageAccessAction(action: BackgroundOwnedAction): ActionResult | null {
  return keepOpen(routePageAccessMessage(action.message, action.context.sendResponse));
}

function routeContentRuntimeWakeupAction(
  action: BackgroundOwnedAction,
  routeContext: BackgroundOwnedRouteContext | null
): ActionResult | null {
  return keepOpen(
    routeContentRuntimeWakeupMessage({
      message: action.message,
      runtimeState: action.context.runtimeState,
      senderBinding: getContentRuntimeWakeupSenderBinding(routeContext, action.message),
      sendResponse: action.context.sendResponse,
    })
  );
}

function routeLocalDataErasureAction(action: BackgroundOwnedAction): ActionResult | null {
  return keepOpen(
    routeLocalDataErasureMessage(
      action.message,
      action.context.sendResponse,
      action.context.runtimeState,
      eraseLocalExtensionDataFromBackground
    )
  );
}

function routeSettingsTransferAction(action: BackgroundOwnedAction): ActionResult | null {
  return keepOpen(
    routeSettingsTransferMessage(
      action.message,
      action.context.sendResponse,
      action.context.runtimeState.secretProtection
    )
  );
}

function routeLlmAction(action: BackgroundOwnedAction): ActionResult | null {
  return keepOpen(
    routeLlmMessage(
      action.message,
      action.context.sendResponse,
      action.context.sender,
      action.context.runtimeState.secretProtection
    )
  );
}

function routeScenarioEditorLlmAction(action: BackgroundOwnedAction): ActionResult | null {
  return keepOpen(
    routeScenarioEditorLlmMessage(
      action.message,
      action.context.sendResponse,
      action.context.sender,
      action.context.runtimeState.secretProtection
    )
  );
}

function routePopupTabRouteCapabilityAction(action: BackgroundOwnedAction): ActionResult | null {
  return keepOpen(
    routePopupTabRouteCapabilityRequest(
      action.message,
      action.context.sender,
      action.context.sendResponse
    )
  );
}

function routeContentActionCapabilityIssuance(
  action: BackgroundOwnedAction,
  routeContext: BackgroundOwnedRouteContext | null
): ActionResult | null {
  const { message } = action;
  const { sendResponse, sender } = action.context;
  const preauthorizedSenderBinding = getContentActionCapabilityIssuanceSenderBinding(
    routeContext,
    message
  );

  return routeContentActionCapabilityIssuanceRequest({
    message,
    preauthorizedSenderBinding,
    sendResponse,
    sender,
  });
}

function routeContentActionCapabilityIssuanceRequest(args: {
  message: BackgroundOwnedAction['message'];
  preauthorizedSenderBinding: ContentSenderBinding | null;
  sendResponse: BackgroundOwnedAction['context']['sendResponse'];
  sender: chrome.runtime.MessageSender;
}): ActionResult | null {
  const handled =
    contentCaps.routeContentPrivilegedActionActivationKeyRequest(
      args.message,
      args.sender,
      args.sendResponse,
      args.preauthorizedSenderBinding
    ) ||
    contentCaps.routeContentPrivilegedActionRuntimeTokenRequest(
      args.message,
      args.sender,
      args.sendResponse,
      args.preauthorizedSenderBinding
    ) ||
    contentCaps.routeContentPrivilegedActionProofRequest(
      args.message,
      args.sender,
      args.sendResponse,
      args.preauthorizedSenderBinding
    ) ||
    contentCaps.routeContentPrivilegedActionCapabilityRequest(
      args.message,
      args.sender,
      args.sendResponse,
      args.preauthorizedSenderBinding
    );

  return handled ? { handled: true, keepChannelOpen: false } : null;
}

function routePageLaunchPreferencesAction(action: BackgroundOwnedAction): ActionResult | null {
  return keepOpen(routePageLaunchPreferencesMessage(action.message, action.context.sendResponse));
}
