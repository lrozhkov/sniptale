import type { VideoEditorPlaybackTimeSource } from '../../contracts/controller-store';
import type { NativePreviewSourceReader } from '../../../workflows/video/native-composition/types';
import type { VideoEditorMotionPreview } from '../../contracts/workspace';
import type { VideoProjectEffectInstancePatch } from '../../contracts/commands/patches';
import type { VideoProjectActionOccurrence } from '../../../features/video/project/action-occurrences';
import type React from 'react';

import type { VideoCompositionCameraState } from '../../../features/video/composition/types';
import type { VideoEditorPlacementMode } from '../../contracts/placement';
import type { VideoEditorPlaybackRange } from '../../interaction/playback/range';
import type {
  VideoProject,
  VideoProjectActionPreset,
  VideoProjectAudioClip,
  VideoProjectClip,
  VideoProjectMotionRegion,
  VideoProjectShapeType,
  VideoProjectVideoClip,
  VideoTrackKind,
} from '../../../features/video/project/types/index';
import type { VideoProjectAnnotationTemplatePatch } from '../../../features/video/project/annotation/contract';
import type {
  VideoEditorActionEventPatch,
  VideoEditorMotionRegionPatch,
} from '../../contracts/commands/patches';
import type { VideoEditorObjectTrackActions } from '../../contracts/commands/object-tracks';

import type { PreviewStageImportHandlers } from '../../contracts/insertion';
import type {
  VideoPreviewRenderer,
  VideoEditorPreviewFrameRate,
  VideoEditorPreviewRasterPreset,
  VideoEditorPreviewZoom,
} from '../../contracts/preview-runtime';
import type { VideoEditorPreviewRasterSize } from './sizing/raster';
import type { VideoEditorPreviewStatus } from '../../contracts/preview-runtime';
/** One immutable Native request context borrows the mounted source provider. */
export interface NativePreviewSourceRuntime extends NativePreviewSourceReader {
  prepare(time: number, signal: AbortSignal): Promise<'ready' | 'retry'>;
}

export type PreviewStageInteractionMode = 'rotate' | 'move' | 'nw' | 'ne' | 'sw' | 'se';
export type VideoPreviewCanvasInsertKind = 'arrow' | 'line' | 'shape' | 'text';
export type PreviewStageAudioBankClip = VideoProjectAudioClip | VideoProjectVideoClip;
export interface PreviewStageGuide {
  axis: 'x' | 'y';
  position: number;
}

export interface PreviewStageGridSettings {
  color: string;
  enabled: boolean;
  magnetEnabled: boolean;
  size: number;
  snapEnabled: boolean;
}

export type PreviewStageInteractionHandler = (
  event: React.PointerEvent,
  clip: VideoProjectClip,
  mode: PreviewStageInteractionMode
) => void;

export type PreviewStageVideoRefs = React.MutableRefObject<Record<string, HTMLVideoElement | null>>;
export type PreviewStageAudioRefs = React.MutableRefObject<Record<string, HTMLAudioElement | null>>;

export type PreviewEffectRuntimeSource =
  | 'audio'
  | 'visual'
  | 'recording-history'
  | 'camera-history';

export interface PreviewEffectRuntimeFeedback {
  failed: boolean;
  onFailure: (source: PreviewEffectRuntimeSource, error: unknown) => void;
  onRecovery: (source: PreviewEffectRuntimeSource) => void;
  onRetry: () => void;
  retryVersion: number;
}

/** Camera-relative UI may observe the accepted front without driving its owner every frame. */
export interface PreviewStageCameraAccess {
  read(): {
    readonly camera: VideoCompositionCameraState;
    readonly time: number;
    readonly facts?: VideoProject | undefined;
  } | null;
  subscribe(listener: () => void): () => void;
}

export interface PreviewStagePlaybackCallbacks {
  /** Borrows the mounted renderer's playback request until its cleanup runs. */
  readAudioOutputDelay?: (() => number | undefined) | undefined;
  registerPlaybackRequest?:
    | ((
        request: (time: number, transportTime?: number, transportEnd?: number) => void
      ) => () => void)
    | undefined;
  /** Published only for an accepted completed scene job. */
  onCameraPresented?:
    | ((camera: VideoCompositionCameraState, time: number, facts?: VideoProject) => void)
    | undefined;
}

export interface PreviewStageCanvasProps extends PreviewStagePlaybackCallbacks {
  /** Mounted source authority; exact samples do not depend on hidden video readiness. */
  sourceRuntime?: NativePreviewSourceRuntime;
  activeInsertKind: VideoPreviewCanvasInsertKind | null;
  activeClips: VideoProjectClip[];
  audioBankClips: PreviewStageAudioBankClip[];
  audioRefs: PreviewStageAudioRefs;
  assetUrls: Record<string, string>;
  beginInteraction: PreviewStageInteractionHandler;
  camera: VideoCompositionCameraState;
  cameraAccess?: PreviewStageCameraAccess | undefined;
  /** A pending paused frame keeps media loading but blocks camera-relative editing. */
  cameraInteractionEnabled?: boolean | undefined;
  currentTime: number;
  playbackTime?: VideoEditorPlaybackTimeSource | undefined;
  effectRuntimeFeedback: PreviewEffectRuntimeFeedback;
  guides?: PreviewStageGuide[];
  grid?: PreviewStageGridSettings;
  isPlaying: boolean;
  mode: 'editor' | 'player';
  onGuideChange?: (guides: PreviewStageGuide[]) => void;
  onClearActiveInsertKind: () => void;
  onClearPlacementMode: () => void;
  onSelectClip: (clipId: string | null) => void;
  onUpdateActionEventDetails: (actionEventId: string, patch: VideoEditorActionEventPatch) => void;
  motionProject?: VideoProject | undefined;
  onPreviewMotion?: ((preview: VideoEditorMotionPreview | null) => void) | undefined;
  onUpdateMotionRegion: (motionRegionId: string, patch: VideoEditorMotionRegionPatch) => void;
  onUpsertObjectTrackCorrectionAnchor?:
    | VideoEditorObjectTrackActions['upsertObjectTrackCorrectionAnchor']
    | undefined;
  onAddShapeOverlay: (shapeType: VideoProjectShapeType) => string | null;
  onAddTextOverlay: () => string | null;
  onPreviewEffectControls?:
    | ((instanceId: string, controls: Record<string, number> | null) => void)
    | undefined;
  /** Freeze the presented edit time before transport can leave the selected effect. */
  onBeginEffectAnchorDrag?: ((presentedTime: number) => void) | undefined;
  onPreviewEffectAnchors?:
    | ((instanceId: string, anchors: Record<string, { x: number; y: number }> | null) => void)
    | undefined;
  onUpdateEffectInstance?:
    | ((instanceId: string, patch: VideoProjectEffectInstancePatch) => void)
    | undefined;
  onUpdateClipTransform: (clipId: string, patch: Partial<VideoProjectClip['transform']>) => void;
  onUpdateAnnotationClipTemplate: (
    clipId: string,
    patch: VideoProjectAnnotationTemplatePatch
  ) => void;
  placementMode: VideoEditorPlacementMode | null;
  previewRasterSize: VideoEditorPreviewRasterSize;
  previewRenderer?: VideoPreviewRenderer | undefined;
  previewInteractionActive: boolean;
  renderGenerationRef?: React.MutableRefObject<number>;
  project: VideoProject;
  effectPreparationProject?: VideoProject | undefined;
  transformInteraction?: { readonly clipId: string } | undefined;
  selectedActionOccurrence: VideoProjectActionOccurrence | null;
  selectedClip: VideoProjectClip | null;
  selectedClipId: string | null;
  selectedEffectInstanceId?: string | null | undefined;
  selectedClipLocked: boolean;
  selectedMotionRegion: VideoProjectMotionRegion | null;
  stageRef: React.RefObject<HTMLDivElement | null>;
  stageSizeStyle: React.CSSProperties;
  videoBankClips: VideoProjectClip[];
  videoRefs: PreviewStageVideoRefs;
}

/** A workspace-owned alternate viewer kept mounted alongside the montage canvas. */
export interface PreviewStageAlternateView {
  active: boolean;
  content: React.ReactNode;
}

export interface PreviewStageSurfaceProps extends PreviewStageCanvasProps {
  alternateView?: PreviewStageAlternateView | undefined;
  headerContent?: React.ReactNode;
  headerActions?: React.ReactNode;
  isPlaying: boolean;
  playbackRange: VideoEditorPlaybackRange | null;
  onAddActionEvent: (preset: VideoProjectActionPreset) => void;
  onAddMotionRegion: () => void;
  onAddTrack: (kind?: VideoTrackKind) => void;
  onAddShapeOverlay: (shapeType: VideoProjectShapeType) => string | null;
  onAddSubtitleOverlay?: (() => void) | undefined;
  onAddTextOverlay: () => string | null;
  onEnableCursorTrack: () => void;
  onImport: PreviewStageImportHandlers;
  onPreviewRendererChange?: ((renderer: VideoPreviewRenderer) => void) | undefined;
  onPreviewPreferencesRetry: () => void;
  onPreviewFrameRateChange?: ((frameRate: VideoEditorPreviewFrameRate) => void) | undefined;
  onPreviewRasterPresetChange: (preset: VideoEditorPreviewRasterPreset) => void;
  onPreviewZoomChange: (zoom: VideoEditorPreviewZoom) => void;
  onSeek: (time: number) => void;
  onSelectScene: () => void;
  onTogglePlay: () => void;
  previewRenderer?: VideoPreviewRenderer | undefined;
  previewPreferencesSaveFailed: boolean;
  previewShowFrameRate?: boolean | undefined;
  onPreviewShowFrameRateChange?: ((value: boolean) => void) | undefined;
  previewFrameRate?: VideoEditorPreviewFrameRate | undefined;
  previewRasterPreset: VideoEditorPreviewRasterPreset;
  previewZoom: VideoEditorPreviewZoom;
  previewStatus: VideoEditorPreviewStatus;
}

export interface PreviewStageAnnotationTargetOverlayProps {
  camera: VideoCompositionCameraState;
  onUpdateAnnotationClipTemplate: (
    clipId: string,
    patch: VideoProjectAnnotationTemplatePatch
  ) => void;
  project: VideoProject;
  selectedClip: VideoProjectClip | null;
  selectedClipLocked: boolean;
  stageRef: React.RefObject<HTMLDivElement | null>;
}

export interface PreviewStageVideoSyncParams {
  project?: VideoProject;
  assetUrls: Record<string, string>;
  activeClips: VideoProjectClip[];
  currentTime: number;
  playbackTime?: VideoEditorPlaybackTimeSource | undefined;
  isPlaying: boolean;
  syncedClips: VideoProjectClip[];
  videoRefs: PreviewStageVideoRefs;
}

export interface PreviewStageAudioSyncParams {
  audioRefs: PreviewStageAudioRefs;
  currentTime: number;
  playbackTime?: VideoEditorPlaybackTimeSource | undefined;
  isPlaying: boolean;
  mutePreviewAudio?: boolean;
  project: VideoProject;
  syncedClips: VideoProjectClip[];
}
