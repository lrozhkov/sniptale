import {
  WEB_SNAPSHOT_VIEWER_PREPARATION_RESPONSE,
  WEB_SNAPSHOT_VIEWER_EXPORT_RESPONSE,
  WEB_SNAPSHOT_VIEWER_PORT,
  parseViewerExportPortRequest,
  parseViewerPreparationPortRequest,
  parseViewerPreparationCommand,
  type ViewerPopupExportMessage,
  type ViewerPreparationCommand,
  type ViewerPreparationPortRequest,
  type ViewerPreparationPortResponse,
} from '../../../workflows/page-preparation';
import type { PreparationPopupSendResponse } from '../../../content/public/preparation-surface';
import { browserRuntime } from '@sniptale/platform/browser/runtime';

async function handleViewerPreparationPortRequest(
  reply: (response: ViewerPreparationPortResponse) => void,
  request: ViewerPreparationPortRequest,
  onCommand: (command: ViewerPreparationCommand) => void | Promise<void>
): Promise<void> {
  const response: ViewerPreparationPortResponse = {
    type: WEB_SNAPSHOT_VIEWER_PREPARATION_RESPONSE,
    requestId: request.requestId,
    success: true,
    viewerPortGeneration: request.viewerPortGeneration,
  };
  try {
    await onCommand(request.command);
  } catch (error) {
    response.success = false;
    response.error =
      error instanceof Error ? error.message : 'Web snapshot viewer preparation failed.';
  }
  reply(response);
}

export function connectViewerPreparationPort(
  onCommand: (command: ViewerPreparationCommand) => void | Promise<void>,
  onPopupExportRequest?: (
    request: ViewerPopupExportMessage,
    sendResponse: PreparationPopupSendResponse
  ) => void
): () => void {
  const port = browserRuntime.connect({ name: WEB_SNAPSHOT_VIEWER_PORT });
  let connected = true;
  const reply = (response: unknown) => {
    if (connected) port.postMessage(response);
  };
  const listener = (message: unknown) => {
    const exportRequest = parseViewerExportPortRequest(message);
    if (exportRequest) {
      onPopupExportRequest?.(exportRequest.request, (response) => {
        reply({
          type: WEB_SNAPSHOT_VIEWER_EXPORT_RESPONSE,
          requestId: exportRequest.requestId,
          viewerPortGeneration: exportRequest.viewerPortGeneration,
          response,
        });
      });
      return;
    }

    const preparationRequest = parseViewerPreparationPortRequest(message);
    if (preparationRequest) {
      void handleViewerPreparationPortRequest(reply, preparationRequest, onCommand);
      return;
    }

    const command = parseViewerPreparationCommand(message);
    if (command) {
      void onCommand(command);
    }
  };

  const detach = () => {
    connected = false;
    port.onMessage.removeListener(listener);
    port.onDisconnect.removeListener(detach);
  };
  port.onMessage.addListener(listener);
  port.onDisconnect.addListener(detach);
  return () => {
    if (!connected) return;
    detach();
    port.disconnect();
  };
}
