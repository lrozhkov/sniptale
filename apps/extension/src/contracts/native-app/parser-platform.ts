// policyStateIds: [] - native platform parsers use static enum tables only.
import { renderOfferSchema } from '@sniptale/runtime-contracts/video/render-jobs';
import { NATIVE_RECORDING_SETS_V1 } from '@sniptale/runtime-contracts/native-app/platform-types';
import { hasExactKeys } from '@sniptale/runtime-contracts/validation/primitives';
import {
  isNativeProductVersion,
  NATIVE_RECORDING_MAX_TOTAL_BYTES,
  NATIVE_SCREENSHOT_MAX_TOTAL_BYTES,
} from '@sniptale/runtime-contracts/native-app/constants';
import {
  capabilityReasons,
  hasProtocolVersion,
  isAsciiId,
  isBoolean,
  isEnumValue,
  isPositiveInteger,
  isRecord,
  isString,
  isStringArray,
} from './parser-shared';
import type {
  AppHelloMessage,
  NativeAppCapabilities,
  NativeAutostartState,
  NativeCapabilityUnavailableReason,
  NativeInstallState,
  NativePlatform,
} from './types';

export const platformKinds = new Set(['windows', 'macos', 'linux']);
export const captureModes = new Set(['screen', 'active-window', 'all-screens', 'region']);
export const recordingModes = new Set(['screen', 'active-window', 'region']);

const platformArchs = new Set(['x64', 'arm64']);
const displayServers = new Set(['win32', 'quartz', 'wayland', 'x11', 'unknown']);
const packageKinds = new Set(['wix-msi', 'pkg', 'dmg', 'deb', 'rpm', 'appimage', 'tar', 'unknown']);
const autostartMethods = new Set([
  'windows-hkcu-run',
  'macos-launch-agent',
  'linux-systemd-user',
  'linux-xdg-autostart',
  'none',
  'unknown',
]);
const updateChannels = new Set(['stable', 'beta', 'dev']);
const packageIntegrityValues = new Set(['valid', 'invalid', 'unknown', 'unsupported']);

export function isPlatform(value: unknown): value is NativePlatform {
  return (
    isRecord(value) &&
    isEnumValue(value['kind'], platformKinds) &&
    isString(value['version']) &&
    value['version'].length <= 80 &&
    isEnumValue(value['arch'], platformArchs) &&
    (value['displayServer'] === undefined || isEnumValue(value['displayServer'], displayServers)) &&
    (value['packageKind'] === undefined || isEnumValue(value['packageKind'], packageKinds))
  );
}

function isAutostartState(value: unknown): value is NativeAutostartState {
  return (
    isRecord(value) &&
    isBoolean(value['supported']) &&
    isBoolean(value['enabled']) &&
    isEnumValue(value['method'], autostartMethods)
  );
}

export function isInstallState(value: unknown): value is NativeInstallState {
  return (
    isRecord(value) &&
    isPlatform(value['platform']) &&
    isNativeProductVersion(value['appVersion']) &&
    isPositiveInteger(value['appCacheSchemaVersion']) &&
    isString(value['installerVersion']) &&
    isString(value['nativeHostManifestVersion']) &&
    isEnumValue(value['updateChannel'], updateChannels) &&
    isBoolean(value['signedBinary']) &&
    isBoolean(value['rollbackProtected']) &&
    isAutostartState(value['autostart']) &&
    (value['notarized'] === undefined || isBoolean(value['notarized'])) &&
    isEnumValue(value['packageIntegrity'], packageIntegrityValues)
  );
}

function isUnavailableReasonArray(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.length <= 32 &&
    value.every(
      (entry: unknown) =>
        typeof entry === 'string' &&
        capabilityReasons.has(entry as NativeCapabilityUnavailableReason)
    )
  );
}

function isMicrophoneDevices(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.length <= 32 &&
    value.every(
      (entry) =>
        isRecord(entry) &&
        isAsciiId(entry['id']) &&
        isString(entry['label']) &&
        entry['label'].length <= 120 &&
        isBoolean(entry['isDefault']) &&
        isBoolean(entry['available'])
    )
  );
}

function isHistoryAttachments(value: unknown, formatsKey: string, format: string): boolean {
  if (value === undefined) return true;
  return (
    isRecord(value) &&
    Object.keys(value).length === 5 &&
    isStringArray(value[formatsKey], new Set([format]), 1) &&
    value['maxBlockBytes'] === 65536 &&
    value['maxBlockRecords'] === 512 &&
    value['maxChunkRawBytes'] === 32768 &&
    value['maxManifestEntries'] === 32
  );
}

function isCapabilities(value: unknown): value is NativeAppCapabilities {
  const capture = isRecord(value) ? value['capture'] : null;
  const codecs = isRecord(value) ? value['codecs'] : null;
  const audio = isRecord(value) ? value['audio'] : null;
  const limits = isRecord(value) ? value['limits'] : null;

  return (
    isRecord(value) &&
    isHistoryAttachments(value['attachments'], 'cursorTrajectoryFormats', 'cursor-trajectory-v1') &&
    isHistoryAttachments(
      value['eventAttachments'],
      'recordingEventFormats',
      'recording-events-v1'
    ) &&
    isRecord(capture) &&
    isStringArray(capture['screenshotModes'], captureModes, 4) &&
    isStringArray(capture['videoModes'], recordingModes, 3) &&
    isBoolean(capture['supportsFreezeRegionSelection']) &&
    isRecord(codecs) &&
    isStringArray(codecs['containers'], new Set(['mp4']), 1) &&
    isStringArray(codecs['video'], new Set(['h264']), 1) &&
    isStringArray(codecs['audio'], new Set(['aac']), 1) &&
    isBoolean(codecs['hardwareEncoderAvailable']) &&
    isUnavailableReasonArray(codecs['unavailableReasons']) &&
    isRecord(audio) &&
    isMicrophoneDevices(audio['microphoneDevices']) &&
    isBoolean(audio['supportsMicrophone']) &&
    isBoolean(audio['supportsSystemAudio']) &&
    isBoolean(audio['supportsMixedAudio']) &&
    isUnavailableReasonArray(audio['unavailableReasons']) &&
    isRecord(limits) &&
    isPositiveInteger(limits['maxChunkBytes']) &&
    isPositiveInteger(limits['maxRecordingBytes']) &&
    limits['maxRecordingBytes'] <= NATIVE_RECORDING_MAX_TOTAL_BYTES &&
    isPositiveInteger(limits['maxScreenshotBytes']) &&
    limits['maxScreenshotBytes'] <= NATIVE_SCREENSHOT_MAX_TOTAL_BYTES &&
    isPositiveInteger(limits['maxFps']) &&
    isPositiveInteger(limits['maxWidth']) &&
    isPositiveInteger(limits['maxHeight'])
  );
}

function isNumberArray(value: unknown, maxLength: number): boolean {
  return Array.isArray(value) && value.length <= maxLength && value.every(isPositiveInteger);
}

/** A different wire version can be recognized without parsing its command payloads. */
export function isHelloEnvelope(
  value: Record<string, unknown>
): value is Record<string, unknown> & Omit<AppHelloMessage, 'capabilities'> {
  return (
    value['type'] === 'app.hello' &&
    isPositiveInteger(value['protocolVersion']) &&
    isNativeAppIdentity(value['appIdentity']) &&
    value['settingsAuthority'] === 'desktop' &&
    isPositiveInteger(value['settingsSchemaVersion']) &&
    isNativeProductVersion(value['minExtensionVersion']) &&
    isNumberArray(value['supportedProtocolVersions'], 8) &&
    isNumberArray(value['supportedSettingsSchemaVersions'], 8) &&
    isAsciiId(value['appInstanceId']) &&
    isPlatform(value['platform']) &&
    isInstallState(value['install'])
  );
}

export function isRecordingSetOffer(value: unknown): value is typeof NATIVE_RECORDING_SETS_V1 {
  return (
    isRecord(value) &&
    hasExactKeys(value, Object.keys(NATIVE_RECORDING_SETS_V1)) &&
    Object.entries(NATIVE_RECORDING_SETS_V1).every(([key, limit]) => value[key] === limit)
  );
}

/** An unusable optional offer must not take away the capture connection. */
export function parseAppHello(value: Record<string, unknown>): AppHelloMessage | null {
  const capabilities = value['capabilities'];
  if (!hasProtocolVersion(value) || !isHelloEnvelope(value) || !isRecord(capabilities)) return null;
  const { renderJobs, recordingSets, ...capture } = capabilities;
  if (!isCapabilities(capture)) return null;
  const offer = renderJobs === undefined ? null : renderOfferSchema.safeParse(renderJobs);
  return {
    ...value,
    capabilities: {
      ...capture,
      ...(offer?.success ? { renderJobs: offer.data } : {}),
      ...(isRecordingSetOffer(recordingSets) ? { recordingSets } : {}),
    },
  };
}

/** Checks the stable installation identity presented by the Native Messaging host. */
export function isNativeAppIdentity(
  value: unknown
): value is { clientId: string; trustVersion: 1 } {
  return (
    isRecord(value) &&
    typeof value['clientId'] === 'string' &&
    /^[a-f0-9]{64}$/.test(value['clientId']) &&
    value['trustVersion'] === 1
  );
}
