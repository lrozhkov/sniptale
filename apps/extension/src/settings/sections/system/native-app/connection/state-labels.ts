import type {
  NativeAppConnectionState,
  NativeAppRuntimeStatus,
} from '../../../../../contracts/native-app/runtime';
import type { TranslationKey } from '../../../../../platform/i18n/types';

type DisplayState = NativeAppConnectionState | 'expired' | 'profile-not-selected';

const connectionStateLabels = {
  expired: 'settings.nativeApp.connectionExpired',
  'profile-not-selected': 'settings.nativeApp.profileNotSelected',
  reconnecting: 'settings.nativeApp.connectionStateReconnecting',
  'trust-required': 'settings.nativeApp.connectionStateTrustRequired',
  'selection-required': 'settings.nativeApp.connectionStateSelectionRequired',
  'app-upgrade-required': 'settings.nativeApp.connectionStateAppUpgradeRequired',
  connected: 'settings.nativeApp.connectionStateConnected',
  'controlled-by-other-profile': 'settings.nativeApp.connectionStateControlledByOtherProfile',
  connecting: 'settings.nativeApp.connectionStateConnecting',
  error: 'settings.nativeApp.connectionStateError',
  'extension-upgrade-required': 'settings.nativeApp.connectionStateExtensionUpgradeRequired',
  'incompatible-protocol': 'settings.nativeApp.connectionStateIncompatibleProtocol',
  'incompatible-settings': 'settings.nativeApp.connectionStateIncompatibleSettings',
  'missing-host': 'settings.nativeApp.connectionStateMissingHost',
  'not-connected': 'settings.nativeApp.connectionStateNotConnected',
  'policy-denied': 'settings.nativeApp.connectionStatePolicyDenied',
  'repair-required': 'settings.nativeApp.connectionStateRepairRequired',
} satisfies Record<DisplayState, TranslationKey>;

function displayState(status: NativeAppRuntimeStatus | null): DisplayState {
  if (!status) return 'not-connected';
  const { connectionState, controllerLease: lease } = status;
  if (
    connectionState === 'controlled-by-other-profile' &&
    lease?.status !== 'owned-by-other-profile'
  ) {
    return 'profile-not-selected';
  }
  if (connectionState !== 'connected') return connectionState;
  // A trusted hello precedes Desktop's decision about the receiving profile.
  if (!lease) return 'connecting';
  if (lease.expiresAtEpochMs <= Date.now()) return 'expired';
  if (lease.status !== 'granted' || lease.selectionStatus !== 'selected')
    return 'profile-not-selected';
  return 'connected';
}

export function getNativeConnectionView(status: NativeAppRuntimeStatus | null) {
  const state = displayState(status);
  const pending = state === 'connecting' || state === 'reconnecting';
  const recovery: TranslationKey | null =
    state === 'app-upgrade-required' || state === 'extension-upgrade-required'
      ? 'settings.nativeApp.compatibilityRetry'
      : state === 'incompatible-protocol' || state === 'incompatible-settings'
        ? 'settings.nativeApp.compatibilityUpdateBoth'
        : null;
  const selection: TranslationKey | null =
    state === 'controlled-by-other-profile'
      ? 'settings.nativeApp.controlledByOtherProfile'
      : state === 'selection-required' || state === 'profile-not-selected'
        ? 'settings.nativeApp.selectProfile'
        : null;
  return {
    state,
    label: connectionStateLabels[state],
    recovery,
    pending,
    selection,
    reconnect: !pending && !selection && state !== 'connected' && state !== 'trust-required',
  } as const;
}
