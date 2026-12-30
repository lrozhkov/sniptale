import type {
  NativeRenderMessage,
  NativeRenderResponse,
  ServerMessage,
  ServerResponse,
} from '../../../native-app/render';
import type { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import type {
  NativeAppMutationMessage,
  NativeAppQueryMessage,
  NativeAppRuntimeResponse,
} from '../../../native-app/runtime';

export type RuntimeNativeAppRequestByType = {
  [MessageType.RENDER_SERVER]: ServerMessage;
  [MessageType.NATIVE_APP_RENDER]: NativeRenderMessage;
  [MessageType.NATIVE_APP_QUERY]: NativeAppQueryMessage;
  [MessageType.NATIVE_APP_MUTATION]: NativeAppMutationMessage;
};

export type RuntimeNativeAppResponseByType = {
  [MessageType.RENDER_SERVER]: ServerResponse;
  [MessageType.NATIVE_APP_RENDER]: NativeRenderResponse;
  [MessageType.NATIVE_APP_QUERY]: NativeAppRuntimeResponse;
  [MessageType.NATIVE_APP_MUTATION]: NativeAppRuntimeResponse;
};
