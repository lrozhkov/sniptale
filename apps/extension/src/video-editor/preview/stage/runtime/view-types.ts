import type { VideoEditorMotionPreview } from '../../../contracts/workspace';
import type { VideoEditorProjectActions } from '../../../contracts/commands/project';
import type { VideoProjectEffectInstancePatch } from '../../../contracts/commands/patches';
import type { VideoProjectActionOccurrence } from '../../../../features/video/project/action-occurrences';
import type { ReactNode } from 'react';
import type { VideoProjectAnnotationTemplatePatch } from '../../../../features/video/project/annotation/contract';
import type {
  VideoProject,
  VideoProjectActionPreset,
  VideoProjectMotionRegion,
  VideoProjectShapeType,
  VideoTrackKind,
} from '../../../../features/video/project/types';
import type { VideoEditorObjectTrackActions } from '../../../contracts/commands/object-tracks';
import type {
  VideoEditorActionEventPatch,
  VideoEditorMotionRegionPatch,
} from '../../../contracts/commands/patches';
import type { PreviewStageImportHandlers } from '../../../contracts/insertion';
import type { VideoEditorPlacementMode } from '../../../contracts/placement';
import type { VideoEditorPlaybackRange } from '../../../interaction/playback/range';
import type { PlaybackPreviewRuntime } from '../../../interaction/playback/types';
import type {
  VideoEditorPreviewMode,
  VideoPreviewRenderer,
  VideoEditorPreviewFrameRate,
  VideoEditorPreviewRasterPreset,
  VideoEditorPreviewZoom,
} from '../../../contracts/preview-runtime';
import type {
  PreviewStageAlternateView,
  PreviewStageGridSettings,
  VideoPreviewCanvasInsertKind,
} from '../types';

export interface PreviewStageProps {
  alternateView?: PreviewStageAlternateView | undefined;
  /** Workspace context for the stage header; hidden during native fullscreen. */
  headerContent?: ReactNode;
  headerActions?: ReactNode;
  project: VideoProject;
  assetUrls: Record<string, string>;
  currentTime: number;
  grid: PreviewStageGridSettings;
  isPlaying: boolean;
  mutePreviewAudio?: boolean;
  playbackRange: VideoEditorPlaybackRange | null;
  previewMode: VideoEditorPreviewMode;
  previewRenderer?: VideoPreviewRenderer | undefined;
  onPreviewRendererChange?: ((renderer: VideoPreviewRenderer) => void) | undefined;
  previewPreferencesSaveFailed: boolean;
  previewShowFrameRate?: boolean | undefined;
  onPreviewShowFrameRateChange?: ((value: boolean) => void) | undefined;
  previewFrameRate?: VideoEditorPreviewFrameRate | undefined;
  previewRasterPreset: VideoEditorPreviewRasterPreset;
  previewZoom: VideoEditorPreviewZoom;
  placementMode: VideoEditorPlacementMode | null;
  selectedClipId: string | null;
  selectedEffectInstanceId?: string | null | undefined;
  selectedActionOccurrence: VideoProjectActionOccurrence | null;
  selectedMotionRegion: VideoProjectMotionRegion | null;
  onAddActionEvent: (preset: VideoProjectActionPreset) => void;
  onAddMotionRegion: () => void;
  activeInsertKind: VideoPreviewCanvasInsertKind | null;
  onClearActiveInsertKind: () => void;
  onClearPlacementMode: () => void;
  onSelectClip: (clipId: string | null) => void;
  onSelectScene: () => void;
  onUpdateAnnotationClipTemplate: (
    clipId: string,
    patch: VideoProjectAnnotationTemplatePatch
  ) => void;
  onUpdateActionEventDetails: (actionEventId: string, patch: VideoEditorActionEventPatch) => void;
  onUpdateEffectInstance?:
    | ((instanceId: string, patch: VideoProjectEffectInstancePatch) => void)
    | undefined;
  onUpdateClipTransform: VideoEditorProjectActions['updateClipTransform'];
  motionProject?: VideoProject | undefined;
  onPreviewMotion?: ((preview: VideoEditorMotionPreview | null) => void) | undefined;
  onUpdateMotionRegion: (motionRegionId: string, patch: VideoEditorMotionRegionPatch) => void;
  onUpsertObjectTrackCorrectionAnchor?:
    | VideoEditorObjectTrackActions['upsertObjectTrackCorrectionAnchor']
    | undefined;
  onAddTrack: (kind?: VideoTrackKind) => void;
  onAddSubtitleOverlay?: (() => void) | undefined;
  onAddTextOverlay: () => string | null;
  onAddShapeOverlay: (shapeType: VideoProjectShapeType) => string | null;
  onEnableCursorTrack: () => void;
  onImport: PreviewStageImportHandlers;
  registerPreviewRuntime: (runtime: PlaybackPreviewRuntime | null) => void;
  onSeek: (time: number) => void;
  onPausePlayback: (presentedTime?: number) => number;
  onPreviewModeChange: (mode: VideoEditorPreviewMode) => void;
  onPreviewPreferencesRetry: () => void;
  onPreviewFrameRateChange?: ((frameRate: VideoEditorPreviewFrameRate) => void) | undefined;
  onPreviewRasterPresetChange: (rasterPreset: VideoEditorPreviewRasterPreset) => void;
  onPreviewZoomChange: (zoom: VideoEditorPreviewZoom) => void;
  onTogglePlay: () => void;
}
