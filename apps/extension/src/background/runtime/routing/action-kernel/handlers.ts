import { createRouteErrorResponse } from '../../../routing-contracts/response';
import { VideoMessageType } from '@sniptale/runtime-contracts/video/messages';
import { authorizeProjectExportRuntimeMessage } from '../authorization';
import { routeBackgroundOwnedAction } from './owned-route';
import { routeTabAction } from './tab-route';
import type {
  ActionResult,
  BackgroundOwnedAction,
  InternalSignalAction,
  TabAction,
  UnknownAction,
  VideoRuntimeAction,
} from './types';
import { routeVideoRuntimeAction } from './video-runtime-route';

export function handleInternalSignalAction(_action: InternalSignalAction): ActionResult {
  return { handled: true, keepChannelOpen: false };
}

export function handleUnknownAction(action: UnknownAction): ActionResult {
  action.context.logger.warn('Unknown background runtime message type', {
    type: action.message.type,
  });
  action.context.sendResponse(createRouteErrorResponse('Unknown message type'));
  return { handled: true, keepChannelOpen: false };
}

export function handleBackgroundOwnedAction(action: BackgroundOwnedAction): ActionResult {
  return routeBackgroundOwnedAction(action);
}

export function handleVideoRuntimeAction(action: VideoRuntimeAction): ActionResult {
  return routeVideoRuntimeAction(action);
}

export function handleProjectExportRuntimeAction(action: VideoRuntimeAction): ActionResult {
  if (
    action.message.type !== VideoMessageType.START_PROJECT_EXPORT &&
    action.message.type !== VideoMessageType.CANCEL_PROJECT_EXPORT
  ) {
    return { handled: false };
  }
  return refuseMontageExport(action);
}

export function handleProjectExportCapabilitiesAction(action: VideoRuntimeAction): ActionResult {
  if (action.message.type !== VideoMessageType.GET_PROJECT_EXPORT_CAPABILITIES)
    return { handled: false };
  return refuseMontageExport(action);
}

function refuseMontageExport(action: VideoRuntimeAction): ActionResult {
  void authorizeProjectExportRuntimeMessage({
    message: action.message,
    sender: action.context.sender,
  })
    .then((authorization) => {
      action.context.sendResponse(
        createRouteErrorResponse(
          authorization.authorized ? 'Unauthorized project export capability' : authorization.reason
        )
      );
    })
    .catch((error: unknown) => action.context.sendResponse(createRouteErrorResponse(error)));
  return { handled: true, keepChannelOpen: true };
}

export function handleTabAction(action: TabAction): ActionResult {
  return routeTabAction(action);
}
