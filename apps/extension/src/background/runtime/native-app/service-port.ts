import type { browserNativeMessaging } from '@sniptale/platform/browser/native-messaging';
import { runtimeInfo } from '@sniptale/platform/browser/runtime';
import { isNativeProductVersion } from '../../../contracts/native-app';
import { createNativeHelloMessage } from './outbound';
import type { NativeControllerAcquireReason } from './service-types';

export function openNativeRuntimePort(args: {
  connectNative: typeof browserNativeMessaging.connectNative;
  handleDisconnect: (port: chrome.runtime.Port) => void;
  handleMessage: (message: unknown, port: chrome.runtime.Port) => void;
  hostName: string;
  reason: NativeControllerAcquireReason;
  connectionIntent: 'user-requested' | 'automatic';
  setPendingReason: (reason: NativeControllerAcquireReason) => void;
  onSetAdvertisement: (advertised: boolean) => void;
}): chrome.runtime.Port {
  const extensionVersion = runtimeInfo.getManifest().version;
  if (!isNativeProductVersion(extensionVersion)) throw new Error('Invalid extension version');
  const port = args.connectNative(args.hostName);
  port.onMessage.addListener(args.handleMessage);
  port.onDisconnect.addListener(() => args.handleDisconnect(port));
  const hello = createNativeHelloMessage({
    connectionIntent: args.connectionIntent,
    extensionId: chrome.runtime.id,
    extensionVersion,
  });
  try {
    port.postMessage(hello);
  } catch (error) {
    port.disconnect();
    throw error;
  }
  args.onSetAdvertisement(hello.capabilities.includes('recording-set-v1'));
  if (args.reason !== 'initial-connect') {
    args.setPendingReason(args.reason);
  }
  return port;
}
