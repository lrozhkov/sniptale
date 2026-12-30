import { browserTabs } from '@sniptale/platform/browser/tabs';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import { isOwnedSnapshotViewerPage } from '../../../../../features/tab-capabilities/url';
import { getPreparationTarget } from '../../../../../features/tab-capabilities/runtime';
import { isGallerySenderUrl } from '../../../../../platform/navigation/extension-pages/sender-url';
import { isLibraryToolSender } from '../../../../../platform/navigation/extension-pages/library-frame';
import { isPopupTabRouteSenderUrl } from '../../capabilities/popup-tab/route-capabilities';
import {
  ensureActivePageAccessRuntime,
  hasActivePageAccess,
} from '../../../../page-access/service';
import { createRouteErrorResponse } from '../../../../routing-contracts/response';
import type { ResolvedTabRouteArgs } from './types';

export function routeWithPageAccess(args: ResolvedTabRouteArgs, route: () => boolean): boolean {
  void refreshPageAccess(args)
    .then(() => {
      route();
    })
    .catch((error: unknown) => {
      args.sendResponse(createRouteErrorResponse(error));
    });

  return true;
}

/** Status reads verify access without recreating a runtime after explicit Close. */
export function routeWithReadOnlyPageAccess(
  args: ResolvedTabRouteArgs,
  route: () => boolean
): boolean {
  void verifyPageAccess(args)
    .then(() => {
      route();
    })
    .catch((error: unknown) => {
      args.sendResponse(createRouteErrorResponse(error));
    });
  return true;
}

export function routeWithVerifiedPageAccess(
  args: ResolvedTabRouteArgs,
  authorize: () => boolean,
  route: () => boolean
): boolean {
  void verifyPageAccess(args)
    .then(() => {
      if (!authorize()) {
        return;
      }
      return refreshPageAccess(args).then(() => {
        route();
      });
    })
    .catch((error: unknown) => {
      args.sendResponse(createRouteErrorResponse(error));
    });

  return true;
}

async function isSnapshotViewerTab(args: ResolvedTabRouteArgs): Promise<boolean> {
  const { resolvedTabId, sender, message } = args;
  const tab = await browserTabs.get(resolvedTabId);
  if (!isGallerySenderUrl(tab.url)) return isOwnedSnapshotViewerPage(tab.url);

  const viewer = args.deps.webSnapshotViewerPorts?.get(resolvedTabId)?.port.sender;
  const preparationRequest =
    isPopupTabRouteSenderUrl(sender?.url) && message.type === MessageType.ENABLE_SCREENSHOT_MODE;
  if (preparationRequest && isOwnedSnapshotViewerPage(getPreparationTarget(tab, viewer).url)) {
    return true;
  }
  // The viewer reads its scenario session on mount, before its preparation port may be ready.
  if (
    sender?.tab?.id === resolvedTabId &&
    isOwnedSnapshotViewerPage(sender.url) &&
    (await isLibraryToolSender(sender, 'archive'))
  ) {
    return true;
  }
  throw new Error('The Library viewer is not ready.');
}

async function verifyPageAccess(args: ResolvedTabRouteArgs): Promise<void> {
  if (await isSnapshotViewerTab(args)) {
    return;
  }

  if (!(await hasActivePageAccess(args.resolvedTabId))) {
    throw new Error('Page access is required.');
  }
}

async function refreshPageAccess(args: ResolvedTabRouteArgs): Promise<void> {
  if (await isSnapshotViewerTab(args)) {
    return;
  }

  await ensureActivePageAccessRuntime(args.resolvedTabId);
}
