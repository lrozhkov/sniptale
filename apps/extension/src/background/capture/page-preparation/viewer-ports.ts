import { browserRuntime } from '@sniptale/platform/browser/runtime';
import {
  WEB_SNAPSHOT_VIEWER_EXPORT_REQUEST,
  WEB_SNAPSHOT_VIEWER_PORT,
  parseViewerExportPortResponse,
  type ViewerExportPortRequest,
  type ViewerExportPortResponse,
  type ViewerPopupExportMessage,
  type ViewerPreparationCommand,
} from '../../../workflows/page-preparation';
import { isOwnedSnapshotViewerPage } from '../../../features/tab-capabilities/url';
import { isLibraryToolSender } from '../../../platform/navigation/extension-pages/library-frame';
import type {
  WebSnapshotViewerPortRegistration,
  WebSnapshotViewerPorts,
} from '../../routing-contracts/tab-mode-state';
import { startViewerPortRequestLifecycle } from './viewer-port-request-lifecycle';
import { waitForViewerPreparationResponse } from './viewer-preparation-command';

const VIEWER_POPUP_EXPORT_TIMEOUT_MS = 60000;

export type {
  WebSnapshotViewerPortRegistration,
  WebSnapshotViewerPorts,
} from '../../routing-contracts/tab-mode-state';

export function createWebSnapshotViewerPorts(): WebSnapshotViewerPorts {
  return new Map();
}

function createViewerExportRequestId(): string {
  return `viewer-export-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function createViewerPortGeneration(port: chrome.runtime.Port): string {
  if (typeof port.sender?.documentId === 'string' && port.sender.documentId.length > 0) {
    return port.sender.documentId;
  }

  return `viewer-port-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function rejectPendingViewerPortRequests(
  registration: WebSnapshotViewerPortRegistration,
  error: Error
): void {
  const pendingRequests = [...registration.pendingRequests];
  registration.pendingRequests.clear();
  pendingRequests.forEach((rejectPending) => rejectPending(error));
}

function toViewerPortError(error: unknown): Error {
  return error instanceof Error ? error : new Error('Web snapshot viewer request failed.');
}

function publishViewerPort(
  ports: WebSnapshotViewerPorts,
  tabId: number,
  registration: WebSnapshotViewerPortRegistration,
  onLibraryViewerClosed: (tabId: number) => void
) {
  const previous = ports.get(tabId);
  if ((previous?.connectionOrder ?? 0) > (registration.connectionOrder ?? 0)) return;
  ports.set(tabId, registration);
  if (!previous) return;
  rejectPendingViewerPortRequests(
    previous,
    new Error('Web snapshot viewer was replaced before export responded.')
  );
  previous.port.disconnect();
  if (previous.port.sender?.frameId && previous.generation !== registration.generation) {
    onLibraryViewerClosed(tabId);
  }
}

export function registerWebSnapshotViewerPorts(
  ports: WebSnapshotViewerPorts,
  onLibraryViewerClosed: (tabId: number) => void = () => undefined
): () => void {
  let connectionOrder = 0;
  return browserRuntime.subscribeToConnections((port) => {
    if (
      port.name !== WEB_SNAPSHOT_VIEWER_PORT ||
      typeof port.sender?.tab?.id !== 'number' ||
      !isOwnedSnapshotViewerPage(port.sender.url)
    ) {
      return;
    }

    const tabId = port.sender.tab.id;
    const child = Boolean(port.sender.frameId);
    if (!child && !isOwnedSnapshotViewerPage(port.sender.tab.url)) return;
    let disconnected = false;
    const registration: WebSnapshotViewerPortRegistration = {
      connectionOrder: ++connectionOrder,
      generation: createViewerPortGeneration(port),
      pendingRequests: new Set(),
      port,
    };
    port.onDisconnect.addListener(() => {
      disconnected = true;
      if (ports.get(tabId) === registration) {
        ports.delete(tabId);
        if (child) onLibraryViewerClosed(tabId);
      }
      rejectPendingViewerPortRequests(
        registration,
        new Error('Web snapshot viewer disconnected before export responded.')
      );
    });
    if (!child) {
      publishViewerPort(ports, tabId, registration, onLibraryViewerClosed);
      return;
    }

    void isLibraryToolSender(port.sender, 'archive').then((allowed) => {
      if (allowed && !disconnected) {
        publishViewerPort(ports, tabId, registration, onLibraryViewerClosed);
      }
    });
  });
}

export function sendViewerPreparationCommand(
  ports: WebSnapshotViewerPorts,
  tabId: number,
  command: ViewerPreparationCommand
): Promise<void> {
  const registration = ports.get(tabId);
  if (!registration) {
    throw new Error('Web snapshot viewer is not ready for page preparation.');
  }

  if (registration.port.sender?.frameId) {
    return isLibraryToolSender(registration.port.sender, 'archive').then((current) => {
      if (!current || registration !== ports.get(tabId)) {
        throw new Error('The Library viewer has closed.');
      }
      return waitForViewerPreparationResponse(registration, command);
    });
  }
  return waitForViewerPreparationResponse(registration, command);
}

export function sendViewerPopupExportMessage(
  ports: WebSnapshotViewerPorts,
  tabId: number,
  request: ViewerPopupExportMessage
): Promise<ViewerExportPortResponse['response']> {
  const registration = ports.get(tabId);
  if (!registration) {
    return Promise.reject(new Error('Web snapshot viewer is not ready for export.'));
  }

  return waitForViewerPopupExportResponse(registration, request);
}

function waitForViewerPopupExportResponse(
  registration: WebSnapshotViewerPortRegistration,
  request: ViewerPopupExportMessage
): Promise<ViewerExportPortResponse['response']> {
  return new Promise((resolve, reject) => {
    const requestId = createViewerExportRequestId();
    let cleanup: () => void;
    const rejectWithCleanup = (error: Error) => {
      cleanup();
      reject(error);
    };
    const handleMessage = (message: unknown) => {
      const response = parseViewerExportPortResponse(message, requestId);
      if (!response || response.viewerPortGeneration !== registration.generation) {
        return;
      }

      cleanup();
      resolveViewerPopupExportMessage(resolve, response);
    };
    const handleDisconnect = () => {
      rejectWithCleanup(new Error('Web snapshot viewer disconnected before export responded.'));
    };
    const handleTimeout = () => {
      rejectWithCleanup(new Error('Web snapshot viewer export timed out.'));
    };
    const handleStaleRequest = (error: Error) => {
      rejectWithCleanup(error);
    };

    cleanup = startViewerPortRequestLifecycle(registration, {
      handleDisconnect,
      handleMessage,
      handleStaleRequest,
      handleTimeout,
      timeoutMs: VIEWER_POPUP_EXPORT_TIMEOUT_MS,
    });
    postViewerPopupExportRequest(registration, requestId, request, rejectWithCleanup);
  });
}

function postViewerPopupExportRequest(
  registration: WebSnapshotViewerPortRegistration,
  requestId: string,
  request: ViewerPopupExportMessage,
  rejectWithCleanup: (error: Error) => void
): void {
  try {
    registration.port.postMessage({
      type: WEB_SNAPSHOT_VIEWER_EXPORT_REQUEST,
      requestId,
      viewerPortGeneration: registration.generation,
      request,
    } satisfies ViewerExportPortRequest);
  } catch (error) {
    rejectWithCleanup(toViewerPortError(error));
  }
}

function resolveViewerPopupExportMessage(
  resolve: (response: ViewerExportPortResponse['response']) => void,
  response: ViewerExportPortResponse
) {
  resolve(response.response);
}
