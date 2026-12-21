import type { RefObject } from 'react';

/**
 * Imperative playback clock contract for live DOM updates without React re-renders.
 * Consumers adapt their own transport/clock to this narrow interface without coupling to editor types.
 */
export interface PlayerLiveClock {
  subscribe(listener: () => void): () => void;
  isPlaying(): boolean;
  readTime(): number | null;
  /** Optional throttle interval in ms while playing; omit for immediate updates. */
  intervalMs?: number;
  /** Optional time formatter for the readout and seek aria-valuetext. */
  formatTime?(seconds: number): string;
}

interface PlayerTimeSource {
  /** Discrete time for initial render and paused state. */
  time: number;
  duration: number;
  buffered?: number;
  /** When provided, playback ticks update the seek range and readout directly in the DOM. */
  liveClock?: PlayerLiveClock;
  /** Direct media URL enabling hover frame thumbnails on the timeline. */
  thumbnailSrc?: string;
  /** Optional time formatter for static renders (defaults to mm:ss). */
  formatTime?(seconds: number): string;
}

export interface PlayerAudioCapability {
  muted: boolean;
  volume: number;
  onToggleMute(): void;
  onVolumeChange(value: number): void;
}

interface PlayerSpeedCapability {
  rate: number;
  options?: readonly number[];
  onChange(rate: number): void;
}

export type PlayerScaleMode = 'fit' | 'original';

interface PlayerScaleCapability {
  mode: PlayerScaleMode;
  onChange(mode: PlayerScaleMode): void;
}

interface PlayerControlsLabels {
  play?: string;
  pause?: string;
  seek?: string;
  enterFullscreen?: string;
  exitFullscreen?: string;
}

interface PlayerControlsDataUi {
  fullscreenButton?: string;
}

export interface PlayerControlsModel {
  surface: 'stage' | 'modal' | 'editor-fullscreen';
  fullscreen: boolean;
  ready: boolean;
  playing: boolean;
  pending: boolean;
  buffering?: boolean;
  /** Disables transport actions (play, seek, jump) while keeping fullscreen exit available. */
  disabled?: boolean;
  timeSource: PlayerTimeSource;
  onTogglePlayback(): void;
  onSeek(seconds: number): void;
  onToggleFullscreen(): void;
  audio?: PlayerAudioCapability;
  speed?: PlayerSpeedCapability;
  scale?: PlayerScaleCapability;
  labels?: PlayerControlsLabels;
  dataUi?: PlayerControlsDataUi;
  /** Container ref used to clamp hover frame popovers within the player bounds. */
  containerRef?: RefObject<HTMLDivElement | null>;
  fullscreenButtonRef?: RefObject<HTMLButtonElement | null>;
  fullscreenButtonWrapperRef?: RefObject<HTMLDivElement | null>;
  spaceShortcut?: boolean;
}

export const DEFAULT_PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

export function resolveSeekStepSeconds(duration: number): number {
  return duration > 0 && duration < 10 ? 1 : 5;
}

export function clampPlayerTime(seconds: number, duration: number): number {
  if (!Number.isFinite(seconds) || duration <= 0) return 0;
  return Math.max(0, Math.min(duration, seconds));
}
