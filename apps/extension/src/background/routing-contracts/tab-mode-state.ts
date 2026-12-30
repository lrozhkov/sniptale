import type { AppliedViewportPresetPayload } from '@sniptale/runtime-contracts/messaging/message-types';

export type ScreenshotViewport = AppliedViewportPresetPayload | null;

export type ViewportState = Map<number, ScreenshotViewport>;

type ScreenshotViewportOwner = 'capture-surface' | 'viewer';

export type ViewportOwnerState = Map<number, ScreenshotViewportOwner>;

export type ModeState = Map<number, boolean>;

export type PendingViewerPortRequest = (error: Error) => void;

export type ViewerPortRegistration = {
  generation: string;
  pendingRequests: Set<PendingViewerPortRequest>;
  port: chrome.runtime.Port;
};

export type WebSnapshotViewerPortRegistration = ViewerPortRegistration & {
  connectionOrder?: number;
};

export type WebSnapshotViewerPorts = Map<number, WebSnapshotViewerPortRegistration>;
