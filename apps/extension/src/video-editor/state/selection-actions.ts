import { projectVideoProjectCommentAnchor } from '../../features/video/project/comments/projection';
import { resolveRecordingActionOccurrences } from '../project/operations/recording-events-selection';
import { clampTimelineScale } from '../contracts/timeline-scale';
import type { StateCreator } from 'zustand';
import { clampNumber } from '../../features/video/project/hydration';
import { resolvePlacementModeAfterSelectionChange } from '../project/selection/placement';
import { createSceneSelection, selectVideoEditorClip } from '../project/selection/model';
import { VideoEditorSelectionKind } from '../contracts/selection';
import { createPlacementStateActions } from './placement-actions';
import type { VideoEditorState } from './types';
import { resolveTypingSpanSource } from '../project/state/clip-timeline/source-range';

type VideoEditorStoreSet = Parameters<StateCreator<VideoEditorState>>[0];

export function createSelectionStateActions(set: VideoEditorStoreSet) {
  return {
    clearPlacementMode: () => set({ placementMode: null }),
    setCurrentTime: (time: number) =>
      set((state): Partial<VideoEditorState> => ({
        currentTime: clampNumber(time, 0, Math.max(0, state.project?.duration ?? 0)),
      })),
    setPlaying: (isPlaying: boolean) => set({ isPlaying }),
    togglePlaying: () => set((state) => ({ isPlaying: !state.isPlaying })),
    setPixelsPerSecond: (pixelsPerSecond: number) =>
      set({ pixelsPerSecond: clampTimelineScale(pixelsPerSecond) }),
    selectScene: createSelectSceneAction(set),
    selectSourceVoiceover: ((documentId) =>
      set((state) => {
        const document = state.project?.sourceVoiceoverDocuments?.find(
          (item) => item.id === documentId
        );
        if (!document) return state;
        return {
          selection: { kind: VideoEditorSelectionKind.SOURCE_VOICEOVER, documentId },
          selectedTrackId: document.trackId,
          placementMode: null,
        };
      })) satisfies VideoEditorState['selectSourceVoiceover'],
    selectComment: createSelectCommentAction(set),
    selectTrack: createSelectTrackAction(set),
    selectClip: createSelectClipAction(set),
    selectTransition: createSelectTransitionAction(set),
    selectCursorSegment: createSelectCursorSegmentAction(set),
    selectObjectTrack: createSelectObjectTrackAction(set),
    selectActionOccurrence: createSelectActionOccurrenceAction(set),
    selectHistorySpan: ((target) =>
      set((state) => {
        if (
          !state.project ||
          !resolveTypingSpanSource(state.project, state.recordingTelemetry, target)
        )
          return state;
        return {
          selection: { kind: VideoEditorSelectionKind.HISTORY_SPAN, ...structuredClone(target) },
          selectedTrackId: null,
          placementMode: null,
        };
      })) satisfies VideoEditorState['selectHistorySpan'],
    selectMotionRegion: createSelectMotionRegionAction(set),
    selectHistoryLane: () =>
      set((state) =>
        state.project
          ? {
              selection: { kind: VideoEditorSelectionKind.HISTORY_LANE },
              selectedTrackId: null,
              placementMode: null,
            }
          : state
      ),
    selectMotionLane: () =>
      set((state) =>
        (state.project?.motionRegions?.length ?? 0) > 0
          ? {
              selection: { kind: VideoEditorSelectionKind.MOTION_LANE },
              selectedTrackId: null,
              placementMode: null,
            }
          : state
      ),
    ...createPlacementStateActions(set),
  };
}

export function resolveInitialSelectedClipId(
  project: NonNullable<VideoEditorState['project']>
): string | null {
  return project.clips.find((clip) => clip.type !== 'AUDIO')?.id ?? project.clips[0]?.id ?? null;
}

export function resolveSelectedTrackId(
  state: Pick<VideoEditorState, 'project' | 'selectedTrackId'>,
  selectedClipId: string | null
): string | null {
  if (!selectedClipId) {
    return state.selectedTrackId;
  }

  return (
    state.project?.clips.find((clip) => clip.id === selectedClipId)?.trackId ??
    state.selectedTrackId
  );
}

export function resolveInitialSelectedTrackId(
  project: NonNullable<VideoEditorState['project']> | null
): string | null {
  return project?.tracks[0]?.id ?? null;
}

function createSelectSceneAction(set: VideoEditorStoreSet): VideoEditorState['selectScene'] {
  return () =>
    set((state): Partial<VideoEditorState> => ({
      placementMode: resolvePlacementModeAfterSelectionChange(
        createSceneSelection(),
        state.placementMode
      ),
      selection: createSceneSelection(),
      selectedTrackId: state.selectedTrackId ?? resolveInitialSelectedTrackId(state.project),
    }));
}

function createSelectTrackAction(set: VideoEditorStoreSet): VideoEditorState['selectTrack'] {
  return (selectedTrackId) =>
    set((state) => {
      const selection =
        selectedTrackId === null
          ? createSceneSelection()
          : {
              kind: VideoEditorSelectionKind.TRACK,
              trackId: selectedTrackId,
            };

      return {
        placementMode: resolvePlacementModeAfterSelectionChange(selection, state.placementMode),
        selection,
        selectedTrackId,
      };
    });
}

function createSelectClipAction(set: VideoEditorStoreSet): VideoEditorState['selectClip'] {
  return (selectedClipId, intent = 'replace') =>
    set((state): Partial<VideoEditorState> => {
      if (typeof intent === 'object') {
        if (!state.project) return state;
        const ids = new Set(state.project.clips.map((clip) => clip.id));
        const clipIds = [...new Set(intent.clipIds)].filter((id) => ids.has(id));
        if (intent.clipIds.length && !clipIds.length) return state;
        if (clipIds.length > 1)
          return {
            selection: {
              kind: VideoEditorSelectionKind.CLIP_GROUP,
              clipIds,
              anchorClipId: clipIds[0]!,
            },
            selectedTrackId: null,
            placementMode: null,
          };
        selectedClipId = clipIds[0] ?? null;
        intent = 'replace';
      }
      if (selectedClipId && intent !== 'replace' && state.project) {
        const ordered = [...state.project.clips]
          .sort((a, b) => {
            const trackA =
              state.project!.tracks.find((track) => track.id === a.trackId)?.order ?? 0;
            const trackB =
              state.project!.tracks.find((track) => track.id === b.trackId)?.order ?? 0;
            return trackA - trackB || a.startTime - b.startTime || a.id.localeCompare(b.id);
          })
          .map((clip) => clip.id);
        return {
          selection: selectVideoEditorClip(state.selection, selectedClipId, ordered, intent),
          selectedTrackId: null,
          placementMode: null,
        };
      }
      const selection =
        selectedClipId === null
          ? createSceneSelection()
          : {
              kind: VideoEditorSelectionKind.CLIP,
              clipId: selectedClipId,
            };

      return {
        placementMode: resolvePlacementModeAfterSelectionChange(selection, state.placementMode),
        selection,
        selectedTrackId: resolveSelectedTrackId(state, selectedClipId),
      };
    });
}

function createSelectTransitionAction(
  set: VideoEditorStoreSet
): VideoEditorState['selectTransition'] {
  return (transitionId) =>
    set((state): Partial<VideoEditorState> => {
      const selection = {
        kind: VideoEditorSelectionKind.TRANSITION_JUNCTION,
        transitionId,
      } as const;

      return {
        placementMode: resolvePlacementModeAfterSelectionChange(selection, state.placementMode),
        selection,
        selectedTrackId:
          resolveTransitionTrackId(state.project, transitionId) ?? state.selectedTrackId,
      };
    });
}

function createSelectCursorSegmentAction(
  set: VideoEditorStoreSet
): VideoEditorState['selectCursorSegment'] {
  return (sampleId) =>
    set((state): Partial<VideoEditorState> => {
      const selection = {
        kind: VideoEditorSelectionKind.CURSOR_SEGMENT,
        sampleId,
      } as const;

      return {
        placementMode: resolvePlacementModeAfterSelectionChange(selection, state.placementMode),
        selection,
        selectedTrackId: state.selectedTrackId,
      };
    });
}

function createSelectObjectTrackAction(
  set: VideoEditorStoreSet
): VideoEditorState['selectObjectTrack'] {
  return (objectTrackId) =>
    set((state): Partial<VideoEditorState> => {
      const selection = {
        kind: VideoEditorSelectionKind.OBJECT_TRACK,
        objectTrackId,
      } as const;

      return {
        placementMode: resolvePlacementModeAfterSelectionChange(selection, state.placementMode),
        selection,
        selectedTrackId: state.selectedTrackId,
      };
    });
}

function createSelectActionOccurrenceAction(
  set: VideoEditorStoreSet
): VideoEditorState['selectActionOccurrence'] {
  return (eventId, clipId, observedAction) =>
    set((state): Partial<VideoEditorState> => {
      if (
        !state.project ||
        !resolveRecordingActionOccurrences(state.project, observedAction).some(
          (item) => item.eventId === eventId && item.clipId === clipId
        )
      )
        return {};
      const selection = {
        kind: VideoEditorSelectionKind.ACTION_OCCURRENCE,
        eventId,
        clipId,
        ...(observedAction ? { observedAction: structuredClone(observedAction) } : {}),
      } as const;

      return {
        placementMode: resolvePlacementModeAfterSelectionChange(selection, state.placementMode),
        selection,
        selectedTrackId: state.selectedTrackId,
      };
    });
}

function createSelectMotionRegionAction(
  set: VideoEditorStoreSet
): VideoEditorState['selectMotionRegion'] {
  return (motionRegionId, part) =>
    set((state): Partial<VideoEditorState> => {
      const selection = {
        kind:
          part === 'connection'
            ? VideoEditorSelectionKind.MOTION_CONNECTION
            : VideoEditorSelectionKind.MOTION_REGION,
        motionRegionId,
      } as const;

      return {
        placementMode: resolvePlacementModeAfterSelectionChange(selection, state.placementMode),
        selection,
        selectedTrackId: state.selectedTrackId,
      };
    });
}

function resolveTransitionTrackId(
  project: VideoEditorState['project'],
  transitionId: string
): string | null {
  const transition = (project?.transitions ?? []).find((item) => item.id === transitionId);
  if (!transition) {
    return null;
  }

  return (
    project?.clips.find((clip) => clip.id === transition.leadingClipId)?.trackId ??
    project?.clips.find((clip) => clip.id === transition.trailingClipId)?.trackId ??
    null
  );
}

function createSelectCommentAction(set: VideoEditorStoreSet): VideoEditorState['selectComment'] {
  return (documentId, commentId, projectTime) =>
    set((state) => {
      const document = state.project?.commentDocuments?.find(
        (document) => document.id === documentId
      );
      if (!document) return state;
      const note = document.annotations.find((entry) => entry.id === commentId);
      if (!note || !state.project) return state;
      const spans = projectVideoProjectCommentAnchor(state.project, document, note.anchor).filter(
        (span) => span.start >= 0 && span.start <= state.project!.duration
      );
      const distance = (span: (typeof spans)[number]) =>
        Math.max(span.start - state.currentTime, state.currentTime - span.end, 0);
      const nearest = spans.reduce<(typeof spans)[number] | undefined>(
        (best, span) => (!best || distance(span) < distance(best) ? span : best),
        undefined
      );
      const hinted =
        typeof projectTime === 'number' && Number.isFinite(projectTime)
          ? spans.find((span) => Math.abs(span.start - projectTime) <= 1e-7)
          : undefined;
      const target = hinted ?? nearest;
      return {
        isPlaying: false,
        ...(target ? { currentTime: target.start } : {}),
        selection: { kind: VideoEditorSelectionKind.COMMENT, documentId, commentId },
        selectedTrackId: null,
        placementMode: null,
      };
    });
}
