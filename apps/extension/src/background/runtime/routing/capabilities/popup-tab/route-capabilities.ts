import { runtimeInfo } from '@sniptale/platform/browser/runtime';
import { browserTabs } from '@sniptale/platform/browser/tabs';
import { browserScripting } from '@sniptale/platform/browser/scripting';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import type { ResponseSender } from '@sniptale/runtime-contracts/messaging/message-types';
import { isOwnedSnapshotViewerPage } from '../../../../../features/tab-capabilities/url';
import { isGallerySenderUrl } from '../../../../../platform/navigation/extension-pages/sender-url';
import { resolveLibraryToolFrame } from '../../../../../platform/navigation/extension-pages/library-frame';
import type {
  PopupTabRouteCapabilityPayload,
  PopupTabRouteOperation,
} from '@sniptale/runtime-contracts/messaging/contracts/runtime-message/popup-export';
import {
  createCapabilityContext,
  isCapabilityContextAuthorized,
  resolveCapabilityOrigin,
  type CapabilityContext,
} from '@sniptale/platform/security/capability-context';
import { createRouteErrorResponse } from '../../../../routing-contracts/response';
import { hasActivePageAccess } from '../../../../page-access/service';
import { hasPreauthorizedPopupTabRouteCapabilityRequestMessage } from './preauthorization';
import { createPrivilegedCapabilityStore } from '../../../../routing-contracts/capabilities/privileged-authority/state';

const POPUP_TAB_ROUTE_CAPABILITY_TTL_MS = 60_000;

type PopupTabRouteTarget = string | null | { libraryViewerDocumentId: string };

type PopupTabRouteCapabilityRecord = {
  capabilityContext: CapabilityContext;
  state: 'admitted' | 'issued';
  operation: PopupTabRouteOperation;
  requestId: string;
  senderUrl: string;
  tabId: number;
  target: PopupTabRouteTarget;
};

type PopupTabRouteCapabilityRequest = {
  type: typeof MessageType.REQUEST_POPUP_TAB_ROUTE_CAPABILITY;
  operation: PopupTabRouteOperation;
  requestId: string;
  tabId: number;
};

const popupTabRouteCapabilities = createPrivilegedCapabilityStore<PopupTabRouteCapabilityRecord>({
  domain: 'background.privileged.popup-tab-route-capabilities',
  policyId: 'popup-tab-route-capabilities',
  storageClass: 'memory-only',
});
const popupTabRouteOperations = new Set<string>([
  MessageType.EXPORT_POPUP_PREVIEW,
  MessageType.EXPORT_POPUP_BUILD_PACKAGE,
  MessageType.CONSUME_POPUP_EXPORT_LAUNCH_INTENT,
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPopupTabRouteOperation(value: unknown): value is PopupTabRouteOperation {
  return typeof value === 'string' && popupTabRouteOperations.has(value);
}

function parsePopupTabRouteCapabilityRequest(
  message: unknown
): PopupTabRouteCapabilityRequest | null {
  if (!isRecord(message)) {
    return null;
  }

  if (
    message['type'] !== MessageType.REQUEST_POPUP_TAB_ROUTE_CAPABILITY ||
    typeof message['tabId'] !== 'number' ||
    typeof message['requestId'] !== 'string' ||
    !isPopupTabRouteOperation(message['operation'])
  ) {
    return null;
  }

  return {
    operation: message['operation'],
    requestId: message['requestId'],
    tabId: message['tabId'],
    type: MessageType.REQUEST_POPUP_TAB_ROUTE_CAPABILITY,
  };
}

export function isPopupTabRouteSenderUrl(senderUrl: string | undefined): senderUrl is string {
  const popupUrl = runtimeInfo.getURL('apps/extension/src/popup/index.html');
  return (
    senderUrl === popupUrl ||
    senderUrl?.startsWith(`${popupUrl}?`) === true ||
    senderUrl?.startsWith(`${popupUrl}#`) === true
  );
}

function createCapabilityToken(): string {
  return crypto.randomUUID();
}

function deleteExpiredCapabilities(now: number): void {
  for (const [token, record] of popupTabRouteCapabilities.entries()) {
    if (record.capabilityContext.expiresAtEpochMs <= now) {
      popupTabRouteCapabilities.delete(token);
    }
  }
}

function issuePopupTabRouteCapability(
  message: PopupTabRouteCapabilityRequest,
  senderUrl: string,
  target: PopupTabRouteTarget
): string {
  const now = Date.now();
  deleteExpiredCapabilities(now);

  const token = createCapabilityToken();
  const expiresAtEpochMs = now + POPUP_TAB_ROUTE_CAPABILITY_TTL_MS;
  popupTabRouteCapabilities.set(token, {
    capabilityContext: createCapabilityContext({
      expiresAtEpochMs,
      origin: resolveCapabilityOrigin(senderUrl),
      scopes: ['ipc:popup-export-tab-route'],
      tabId: message.tabId,
      token,
    }),
    state: 'issued',
    operation: message.operation,
    requestId: message.requestId,
    senderUrl,
    tabId: message.tabId,
    target,
  });
  return token;
}

async function resolvePopupTabRouteTargetDocument(
  tabId: number
): Promise<PopupTabRouteTarget | undefined> {
  const tab = await browserTabs.get(tabId);
  if (isOwnedSnapshotViewerPage(tab.url)) {
    return null;
  }
  if (isGallerySenderUrl(tab.url)) {
    const frame = await resolveLibraryToolFrame(tabId, 'archive');
    return frame && isOwnedSnapshotViewerPage(frame.url)
      ? { libraryViewerDocumentId: frame.documentId }
      : undefined;
  }

  if (!(await hasActivePageAccess(tabId))) return undefined;
  const [injection] = await browserScripting.executeScript({
    func: () => undefined,
    target: { frameIds: [0], tabId },
  });
  return typeof injection?.documentId === 'string' && injection.documentId.length > 0
    ? injection.documentId
    : undefined;
}

export function routePopupTabRouteCapabilityRequest(
  message: unknown,
  sender: chrome.runtime.MessageSender,
  sendResponse: ResponseSender
): boolean {
  const capabilityRequest = parsePopupTabRouteCapabilityRequest(message);
  if (!capabilityRequest) {
    return false;
  }

  if (
    typeof message !== 'object' ||
    message === null ||
    !sender.url ||
    !hasPreauthorizedPopupTabRouteCapabilityRequestMessage(message)
  ) {
    sendResponse(createRouteErrorResponse('Unauthorized tab route capability sender'));
    return true;
  }

  void resolvePopupTabRouteTargetDocument(capabilityRequest.tabId)
    .then((target) => {
      if (target === undefined) {
        sendResponse(createRouteErrorResponse('Page access is required for export.'));
        return;
      }

      const capabilityToken = issuePopupTabRouteCapability(capabilityRequest, sender.url!, target);
      sendResponse({ success: true, capabilityToken });
    })
    .catch((error: unknown) => {
      sendResponse(createRouteErrorResponse(error));
    });
  return true;
}

export function assertPopupTabRouteCapability(args: {
  message: PopupTabRouteCapabilityPayload & { type: PopupTabRouteOperation; tabId: number };
  senderUrl: string | undefined;
}): void {
  const record = popupTabRouteCapabilities.get(args.message.tabRouteCapabilityToken);

  if (
    !record ||
    record.state !== 'issued' ||
    !isCapabilityContextAuthorized(record.capabilityContext, {
      origin: resolveCapabilityOrigin(args.senderUrl),
      scope: 'ipc:popup-export-tab-route',
      tabId: args.message.tabId,
      token: args.message.tabRouteCapabilityToken,
    })
  ) {
    if (record?.state === 'issued') {
      popupTabRouteCapabilities.delete(args.message.tabRouteCapabilityToken);
    }
    throw new Error('Invalid tab route capability');
  }

  if (
    record.senderUrl !== args.senderUrl ||
    record.tabId !== args.message.tabId ||
    record.operation !== args.message.type ||
    record.requestId !== args.message.tabRouteRequestId
  ) {
    popupTabRouteCapabilities.delete(args.message.tabRouteCapabilityToken);
    throw new Error('Invalid tab route capability');
  }

  popupTabRouteCapabilities.set(args.message.tabRouteCapabilityToken, {
    ...record,
    state: 'admitted',
  });
}

export async function assertPopupTabRouteTargetDocument(args: {
  tabId: number;
  token: string;
}): Promise<PopupTabRouteTarget> {
  const record = popupTabRouteCapabilities.get(args.token);
  popupTabRouteCapabilities.delete(args.token);
  if (!record || record.state !== 'admitted' || record.tabId !== args.tabId) {
    throw new Error('Invalid tab route capability');
  }
  if (record.target === null) return null;
  if (typeof record.target === 'object') {
    const frame = await resolveLibraryToolFrame(args.tabId, 'archive');
    if (frame?.documentId !== record.target.libraryViewerDocumentId) {
      throw new Error('Invalid tab route capability target document');
    }
    return record.target;
  }
  const [injection] = await browserScripting.executeScript({
    func: () => undefined,
    target: { frameIds: [0], tabId: args.tabId },
  });
  if (injection?.documentId !== record.target) {
    throw new Error('Invalid tab route capability target document');
  }
  return injection.documentId;
}

export function resetPopupTabRouteCapabilitiesForTests(): void {
  popupTabRouteCapabilities.clear();
}
