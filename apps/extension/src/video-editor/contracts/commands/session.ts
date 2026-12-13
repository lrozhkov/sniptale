import type { VideoProjectWorkspaceReadResult } from '../../../composition/persistence/projects/contracts';
import type { RecordingTelemetryEntry } from '../../../composition/persistence/recordings/contracts';
import type { VideoProject } from '../../../features/video/project/types/index';
import type { VideoEditorNativeWorkspace, VideoEditorSaveState } from '../session-state';
import type {
  VideoEditorTypingSpanTarget,
  VideoEditorTypingCompressionRequest,
  VideoEditorTypingCompressionResult,
} from './timeline';

export interface VideoEditorSessionActions {
  setProject: (
    project: VideoProject,
    recordingId?: string | null,
    workspace?: Extract<VideoProjectWorkspaceReadResult, { status: 'ready' }>
  ) => void;
  syncNativeWorkspace: (expectedSessionId: symbol, workspace: VideoEditorNativeWorkspace) => void;
  updateProject: (updater: (project: VideoProject) => VideoProject) => void;
  syncProjectRevision: (expectedProject: VideoProject, persistedUpdatedAt: number) => void;
  setReady: (ready: boolean) => void;
  setError: (error: string | null) => void;
  setAutosaveEnabled: (enabled: boolean) => void;
  setSaveState: (state: VideoEditorSaveState) => void;
  setCurrentTime: (time: number) => void;
  setPlaying: (playing: boolean) => void;
  togglePlaying: () => void;
  setPixelsPerSecond: (pixelsPerSecond: number) => void;
  clearPlacementMode: () => void;
  selectScene: () => void;
  selectSourceVoiceover: (documentId: string) => void;
  selectComment: (documentId: string, commentId: string, projectTime?: number) => void;
  selectTrack: (trackId: string | null) => void;
  selectClip: (
    clipId: string | null,
    intent?: 'replace' | 'toggle' | 'range' | { kind: 'marquee'; clipIds: readonly string[] }
  ) => void;
  selectTransition: (transitionId: string) => void;
  selectCursorSegment: (sampleId: string) => void;
  selectObjectTrack: (objectTrackId: string) => void;
  selectActionOccurrence: (
    eventId: string,
    clipId: string | null,
    observedAction?: import('../recording-events').VideoEditorRecordingActionObservation
  ) => void;
  selectHistoryLane: () => void;
  selectHistorySpan: (target: VideoEditorTypingSpanTarget) => void;
  applyTypingCompression: (
    request: VideoEditorTypingCompressionRequest,
    expectedProject: VideoProject
  ) => VideoEditorTypingCompressionResult;
  selectMotionLane: () => void;
  selectMotionRegion: (motionRegionId: string, part?: 'connection') => void;
  startActionPointPlacement: (eventId: string, clipId: string | null) => void;
  startMotionFocusPlacement: (motionRegionId: string) => void;
  startMotionAreaPlacement: (motionRegionId: string) => void;

  setRecordingTelemetry: (recordingTelemetry: readonly RecordingTelemetryEntry[]) => void;
}
