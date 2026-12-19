import { VideoMessageType } from '@sniptale/runtime-contracts/video/messages';
import type { VideoRuntimeMessage } from '../../../../../contracts/video/types/messages';
import {
  AUTHORIZED,
  reject,
  type IpcAuthorizationResult,
} from '../../../../routing-contracts/authorization-result';

/** No product document owns the retired Montage export protocol. */
export async function authorizeProjectExportRuntimeMessage(args: {
  message: VideoRuntimeMessage;
  sender?: chrome.runtime.MessageSender | undefined;
}): Promise<IpcAuthorizationResult> {
  const { type } = args.message;
  if (
    type === VideoMessageType.START_PROJECT_EXPORT ||
    type === VideoMessageType.CANCEL_PROJECT_EXPORT ||
    type === VideoMessageType.GET_PROJECT_EXPORT_CAPABILITIES
  )
    return reject('Unauthorized project export capability');
  return AUTHORIZED;
}
