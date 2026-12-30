import type { NativeAudioSourceMode } from '../video/types/types';
import { NATIVE_RECORDING_MAX_TOTAL_BYTES } from './constants';

export type NativePlatformKind = 'windows' | 'macos' | 'linux';
export type NativeCaptureMode = 'screen' | 'active-window' | 'all-screens' | 'region';
export type NativeRecordingMode = Exclude<NativeCaptureMode, 'all-screens'>;
export type NativeAudioSource = NativeAudioSourceMode;

export interface NativePlatform {
  kind: NativePlatformKind;
  version: string;
  arch: 'x64' | 'arm64';
  displayServer?: 'win32' | 'quartz' | 'wayland' | 'x11' | 'unknown';
  packageKind?: 'wix-msi' | 'pkg' | 'dmg' | 'deb' | 'rpm' | 'appimage' | 'tar' | 'unknown';
}

export interface NativeAutostartState {
  supported: boolean;
  enabled: boolean;
  method:
    | 'windows-hkcu-run'
    | 'macos-launch-agent'
    | 'linux-systemd-user'
    | 'linux-xdg-autostart'
    | 'none'
    | 'unknown';
}

/**
 * Host-reported installation state used for compatibility and repair guidance.
 * These fields are parsed protocol data, not extension-verified binary attestation.
 */
export interface NativeInstallState {
  platform: NativePlatform;
  appVersion: string;
  appCacheSchemaVersion: number;
  installerVersion: string;
  nativeHostManifestVersion: string;
  updateChannel: 'stable' | 'beta' | 'dev';
  /** Reported by the connected native host; not verified against a pinned key by the extension. */
  signedBinary: boolean;
  /** Reported by the connected native host; the extension does not verify OS rollback policy. */
  rollbackProtected: boolean;
  autostart: NativeAutostartState;
  notarized?: boolean;
  /** Host-reported package health used to request repair, not an extension security verdict. */
  packageIntegrity: 'valid' | 'invalid' | 'unknown' | 'unsupported';
}

export type NativeCapabilityUnavailableReason =
  | 'os-too-old'
  | 'encoder-missing'
  | 'device-busy'
  | 'permission-denied'
  | 'policy-denied'
  | 'unsupported-browser'
  | 'unsupported-profile'
  | 'unsupported-platform'
  | 'unsupported-display-server'
  | 'platform-permission-required'
  | 'notarization-invalid'
  | 'protected-content'
  | 'unknown';

export interface NativeMicrophoneDevice {
  id: string;
  label: string;
  isDefault: boolean;
  available: boolean;
}

/** Limits for the bounded v1 Native attachment protocol. */
export interface NativeHistoryAttachmentLimits {
  maxBlockBytes: number;
  maxBlockRecords: number;
  maxChunkRawBytes: number;
  maxManifestEntries: number;
}

/** Fixed wire limits. A peer can impose smaller capture and storage limits. */
export const NATIVE_RECORDING_SETS_V1 = {
  version: 1,
  maxMembers: 4,
  maxSegmentsPerStream: 256,
  maxSessionUs: 43_200_000_000,
  maxTotalBytes: NATIVE_RECORDING_MAX_TOTAL_BYTES,
} as const;

export interface NativeAppCapabilities {
  /** A host offer alone does not authorize delivery. */
  recordingSets?: typeof NATIVE_RECORDING_SETS_V1;
  /** An independent offer. Capture and controller authority do not grant an export. */
  renderJobs?: import('../video/render-jobs').RenderOffer;
  attachments?: NativeHistoryAttachmentLimits & {
    cursorTrajectoryFormats: Array<'cursor-trajectory-v1'>;
  };
  eventAttachments?: NativeHistoryAttachmentLimits & {
    recordingEventFormats: Array<'recording-events-v1'>;
  };
  capture: {
    screenshotModes: NativeCaptureMode[];
    videoModes: NativeRecordingMode[];
    supportsFreezeRegionSelection: boolean;
  };
  codecs: {
    containers: Array<'mp4'>;
    video: Array<'h264'>;
    audio: Array<'aac'>;
    hardwareEncoderAvailable: boolean;
    unavailableReasons: NativeCapabilityUnavailableReason[];
  };
  audio: {
    microphoneDevices: NativeMicrophoneDevice[];
    supportsMicrophone: boolean;
    supportsSystemAudio: boolean;
    supportsMixedAudio: boolean;
    unavailableReasons: NativeCapabilityUnavailableReason[];
  };
  limits: {
    maxChunkBytes: number;
    maxRecordingBytes: number;
    maxScreenshotBytes: number;
    maxFps: number;
    maxWidth: number;
    maxHeight: number;
  };
}
