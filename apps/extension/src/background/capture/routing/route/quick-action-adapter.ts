import { browserTabs } from '@sniptale/platform/browser/tabs';
import { isOwnedSnapshotViewerPage } from '../../../../features/tab-capabilities/url';
import { getPreparationTarget } from '../../../../features/tab-capabilities/runtime';
import { isGallerySenderUrl } from '../../../../platform/navigation/extension-pages/sender-url';
import { createRouteErrorResponse } from '../../../routing-contracts/response';
import { handleTriggerQuickAction } from '../actions.quick-action';
import type { CaptureRouteCommandContext } from './types';
import {
  loadQuickActionRuntimeContext,
  loadScreenshotCaptureRuntimeContext,
} from '../../quick-actions/flow/load';
import { reserveDesktopQuickAction } from '../../quick-actions/desktop/workflow';

export function routeQuickActionMessage(args: CaptureRouteCommandContext): boolean {
  if (
    args.routeArgs.message.type !== 'TRIGGER_QUICK_ACTION' &&
    args.routeArgs.message.type !== 'PREPARE_DESKTOP_SCREENSHOT_CAPTURE' &&
    args.routeArgs.message.type !== 'TRIGGER_SCREENSHOT_CAPTURE'
  ) {
    return false;
  }
  const message = args.routeArgs.message;
  if (message.type === 'PREPARE_DESKTOP_SCREENSHOT_CAPTURE') {
    void loadDesktopScreenshotPreparationContext(message)
      .then(async (runtimeContext) => {
        const preparation = await reserveDesktopQuickAction({
          context: runtimeContext,
          tabId: args.context.resolvedTabId,
        });
        args.context.sendResponse({
          success: true,
          result: 'ready',
          imageFormat: runtimeContext.imageFormat,
          imageQuality: runtimeContext.imageQuality,
          delaySeconds: runtimeContext.delaySeconds,
          ...preparation,
        });
      })
      .catch((error: unknown) => args.context.sendResponse(createRouteErrorResponse(error)));
    return true;
  }
  const { resolvedTabId, webSnapshotViewerPorts } = args.context;
  const viewer = webSnapshotViewerPorts?.get(resolvedTabId);
  const context = viewer?.port.sender?.frameId
    ? { ...args.context, webSnapshotViewerPorts: new Map([[resolvedTabId, viewer]]) }
    : args.context;
  const runtimeContextPromise =
    message.type === 'TRIGGER_QUICK_ACTION'
      ? loadQuickActionRuntimeContext(message.actionId)
      : loadScreenshotCaptureRuntimeContext(message.config);
  void runtimeContextPromise
    .then(async (runtimeContext) => {
      await authorizePageAccess({ ...args, context }, runtimeContext.captureMode);
      handleTriggerQuickAction(
        message.type === 'TRIGGER_QUICK_ACTION'
          ? message
          : {
              actionId: 'popup-screenshot-setup',
              ...(message.desktopSelection === undefined
                ? {}
                : { desktopSelection: message.desktopSelection }),
            },
        context,
        runtimeContext
      );
    })
    .catch((error: unknown) => {
      args.context.sendResponse(createRouteErrorResponse(error));
    });
  return true;
}

async function loadDesktopScreenshotPreparationContext(
  message: Extract<
    CaptureRouteCommandContext['routeArgs']['message'],
    { type: 'PREPARE_DESKTOP_SCREENSHOT_CAPTURE' }
  >
) {
  const runtimeContext =
    message.actionId !== undefined
      ? await loadQuickActionRuntimeContext(message.actionId)
      : message.config !== undefined
        ? await loadScreenshotCaptureRuntimeContext(message.config)
        : null;
  if (!runtimeContext || runtimeContext.captureMode !== 'desktop') {
    throw new Error('Desktop screenshot preparation requires a desktop capture configuration');
  }
  return runtimeContext;
}

async function authorizePageAccess(
  args: CaptureRouteCommandContext,
  captureMode: string
): Promise<void> {
  if (captureMode === 'desktop') {
    return;
  }
  const tabId = args.context.resolvedTabId;
  const current = await browserTabs.get(tabId);
  const viewer = args.context.webSnapshotViewerPorts?.get(tabId);
  if (viewer?.port.sender?.frameId) {
    if (
      args.routeArgs.webSnapshotViewerPorts?.get(tabId) !== viewer ||
      getPreparationTarget(current, viewer.port.sender) === current
    )
      throw new Error('The Library viewer has closed.');
    return;
  }
  if (isOwnedSnapshotViewerPage(current.url)) return;
  if (isGallerySenderUrl(current.url)) throw new Error('The Library viewer is not ready.');

  const { pageAccessPort } = args.routeArgs;
  if (!pageAccessPort) {
    throw new Error('Page access port unavailable.');
  }

  await pageAccessPort.ensureActivePageAccessRuntime(tabId);
  await pageAccessPort.waitForContentToolbarReady?.(tabId);
}
