import { runtimeInfo } from '@sniptale/platform/browser/runtime';

type NativeAppChannel = 'stable' | 'beta' | 'dev';

const HOST_NAMES: Record<NativeAppChannel, string> = {
  beta: 'com.sniptale.beta.native_host',
  dev: 'com.sniptale.dev.native_host',
  stable: 'com.sniptale.native_host',
};

export function resolveNativeAppChannel(): NativeAppChannel {
  const manifest = runtimeInfo.getManifest();
  // The isolated Desktop lab changes only the manifest of a release ZIP.
  if (
    manifest.version_name === `${manifest.version} dev laboratory` &&
    runtimeInfo.getURL('') === 'chrome-extension://elhndangpenapadjimfoodlaenpcndpo/'
  )
    return 'dev';
  return typeof __SNIPTALE_NATIVE_CHANNEL__ === 'undefined'
    ? 'stable'
    : __SNIPTALE_NATIVE_CHANNEL__;
}

export function resolveNativeHostName(channel = resolveNativeAppChannel()): string {
  return HOST_NAMES[channel];
}
