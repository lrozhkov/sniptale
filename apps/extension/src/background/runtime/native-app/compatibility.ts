import { runtimeInfo } from '@sniptale/platform/browser/runtime';
import {
  isNativeProductVersion,
  NATIVE_REQUIRED_CAPABILITIES,
  NATIVE_APP_CACHE_SCHEMA_VERSION,
  NATIVE_APP_PROTOCOL_VERSION,
  NATIVE_APP_SETTINGS_SCHEMA_VERSION,
  NATIVE_HOST_MANIFEST_VERSION,
} from '../../../contracts/native-app';
import type { AppHelloMessage } from '../../../contracts/native-app';
import type { NativeAppConnectionState } from '../../../contracts/native-app/runtime';
import { resolveNativeAppChannel } from './host';
import { nativeHelloOffer } from './outbound';

type NativePair = readonly [protocol: number, settings: number];

/** Independent version lists cannot authorize their Cartesian product. V2 pins the hello pair. */
export function selectNativePair(
  extension: readonly NativePair[],
  app: readonly NativePair[],
  explicit: boolean
): NativePair | 'incompatible-protocol' | 'incompatible-settings' {
  let selected: NativePair | undefined;
  let commonProtocol = false;
  for (const pair of extension) {
    const [protocol, settings] = pair;
    if (!explicit && protocol !== NATIVE_APP_PROTOCOL_VERSION) continue;
    if (!app.some(([p]) => p === protocol)) continue;
    commonProtocol = true;
    if (!explicit && settings !== NATIVE_APP_SETTINGS_SCHEMA_VERSION) continue;
    if (!app.some(([p, s]) => p === protocol && s === settings)) continue;
    if (!selected || protocol > selected[0] || (protocol === selected[0] && settings > selected[1]))
      selected = pair;
  }
  return selected ?? (commonProtocol ? 'incompatible-settings' : 'incompatible-protocol');
}

function belowMinimum(value: string, minimum: string): boolean {
  const floor = minimum.split('.').map(Number);
  for (const [index, part] of value.split('.').entries()) {
    const delta = Number(part) - floor[index]!;
    if (delta !== 0) return delta < 0;
  }
  return false;
}

type ExtensionOffer = Omit<ReturnType<typeof nativeHelloOffer>, 'capabilities'> & {
  capabilities: readonly string[];
};

/** Verify the selected values as well as both declarations before granting any authority. */
export function resolveNativeHandshakeFailure(
  message: AppHelloMessage,
  extension: ExtensionOffer = nativeHelloOffer(runtimeInfo.getManifest().version)
): NativeAppConnectionState | null {
  if (!NATIVE_REQUIRED_CAPABILITIES.every((item) => extension.capabilities.includes(item))) {
    return 'incompatible-protocol';
  }
  for (const hello of [extension, message]) {
    if (!hello.supportedProtocolVersions.includes(hello.protocolVersion))
      return 'incompatible-protocol';
    if (!hello.supportedSettingsSchemaVersions.includes(hello.settingsSchemaVersion))
      return 'incompatible-settings';
  }
  const pair = selectNativePair(
    [[extension.protocolVersion, extension.settingsSchemaVersion]],
    [[message.protocolVersion, message.settingsSchemaVersion]],
    false
  );
  if (typeof pair === 'string') return pair;
  const { appVersion } = message.install;
  const { extensionVersion, minAppVersion } = extension;
  if (
    ![appVersion, extensionVersion, minAppVersion, message.minExtensionVersion].every(
      isNativeProductVersion
    )
  )
    return 'error';
  if (belowMinimum(appVersion, minAppVersion)) return 'app-upgrade-required';
  if (belowMinimum(extensionVersion, message.minExtensionVersion)) {
    return 'extension-upgrade-required';
  }
  const channel = resolveNativeAppChannel();
  const unsignedDevHost = channel === 'dev' && !message.install.signedBinary;
  if (
    message.install.appCacheSchemaVersion < NATIVE_APP_CACHE_SCHEMA_VERSION ||
    message.install.nativeHostManifestVersion !== NATIVE_HOST_MANIFEST_VERSION ||
    message.install.updateChannel !== channel ||
    (!message.install.signedBinary && channel !== 'dev') ||
    !message.install.rollbackProtected ||
    // Desktop reports a missing Authenticode signature as invalid package integrity.
    (message.install.packageIntegrity === 'invalid' && !unsignedDevHost)
  ) {
    return 'repair-required';
  }
  return null;
}
