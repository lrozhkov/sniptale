import { MAX_VIDEO_PROJECT_ITEMS } from '../../../features/video/project/validation/primitives';
import { isHydratableVideoProject } from '../../../features/video/project/validation/root';
import type { VideoEditorBookendPresetUpdateResult } from '../../contracts/insertion';
import { reconcileVideoProjectCompositionJoins } from '../../../features/video/project/scene/joins';
import { reconcileMotionSourceBindings } from '../../../features/video/project/motion/source-binding';
import {
  createVideoProjectTrack,
  getDefaultTrackName,
} from '../../../features/video/project/factories/creation';
import { clampNumber } from '../../../features/video/project/hydration';
import { applyVideoProjectMutationPatch } from '../../../features/video/project/mutation';
import { sourceVoiceoverProjectionFits } from '../../../features/video/project/source-voiceover-projection';
import {
  areProjectClipsEditable,
  getLinkedClipIds,
  syncProjectDuration,
} from '../../../features/video/project/timeline';
import type { VideoProject, VideoProjectClip } from '../../../features/video/project/types/index';
import {
  VideoClipLinkMode,
  VideoProjectClipType,
  VideoTrackKind,
} from '../../../features/video/project/types/index';
import {
  resolvePlacementModeAfterProjectUpdate,
  resolvePlacementModeAfterSelectionChange,
} from '../selection/placement';
import {
  isSourceTimedClip,
  reconcileRecordingInteractionAnchors,
  updateSourceTimedClipTiming,
} from '../operations/source-timed-clips';
import type { VideoEditorProjectState, VideoEditorProjectSliceSet } from './contracts';
import {
  resolveSelectedTrackIdFromSelection,
  resolveSelectionAfterProjectUpdate,
} from './selection';
import { recordVideoEditorProjectHistory } from '../history';

export { isSourceTimedClip, updateSourceTimedClipTiming };

interface EditableClipOperation<TClip extends VideoProjectClip = VideoProjectClip> {
  clip: TClip;
  clipIds: string[];
  clipIdSet: Set<string>;
  affectedClips: VideoProjectClip[];
}

/** Places primary and subtitle tracks before existing rows, and other kinds after them. */
export function getVideoProjectTrackInsertionOrder(project: VideoProject, kind: VideoTrackKind) {
  return kind === VideoTrackKind.PRIMARY || kind === VideoTrackKind.SUBTITLE
    ? Math.min(0, ...project.tracks.map((item) => item.order)) - 1
    : Math.max(0, ...project.tracks.map((item) => item.order)) + 1;
}

export function ensureTrackForKind(
  project: VideoProject,
  kind: VideoTrackKind,
  preferredTrackId?: string | null
): { project: VideoProject; trackId: string } {
  if (preferredTrackId) {
    const preferred = project.tracks.find(
      (track) => track.id === preferredTrackId && track.kind === kind
    );
    if (preferred) {
      return { project, trackId: preferred.id };
    }
  }

  const existing = project.tracks.find((track) => track.kind === kind);
  if (existing) {
    return { project, trackId: existing.id };
  }

  const sequence = project.tracks.filter((track) => track.kind === kind).length + 1;
  const track = createVideoProjectTrack(
    getDefaultTrackName(kind, sequence),
    getVideoProjectTrackInsertionOrder(project, kind),
    kind
  );
  return {
    project: applyVideoProjectMutationPatch(project, {
      tracks: [...project.tracks, track],
    }),
    trackId: track.id,
  };
}

/** Publishes a prepared root only inside the existing exact-root and history admission. */
export function applyGuardedProjectRootMutation(
  set: VideoEditorProjectSliceSet,
  expectedProject: VideoProject,
  prepare: (
    project: VideoProject
  ) => VideoProject | { project: VideoProject; splitLineage: ReadonlyMap<string, string> } | null
): VideoEditorBookendPresetUpdateResult {
  let outcome: VideoEditorBookendPresetUpdateResult = { status: 'rejected', reason: 'no-project' };
  set((state) => {
    const refuse = (reason: Extract<typeof outcome, { status: 'rejected' }>['reason']) => {
      outcome = { status: 'rejected', reason };
      return state;
    };
    const project = state.project;
    if (!project) return state;
    if (project !== expectedProject) return refuse('stale-project');
    if (state.projectHistory.transaction) return refuse('history-busy');
    const plan = prepare(project);
    if (!plan) return refuse('invalid-project');
    const proposed = 'splitLineage' in plan ? plan.project : plan;
    const splitLineage = 'splitLineage' in plan ? plan.splitLineage : undefined;
    if (proposed === project) {
      outcome = { status: 'unchanged' };
      return state;
    }
    const update = applyProjectUpdate(state, () => proposed, splitLineage);
    if (!update.project || !isHydratableVideoProject(update.project))
      return refuse('invalid-project');
    if (update.projectHistory?.error) return refuse('history-unavailable');
    outcome = { status: 'updated' };
    return update;
  });
  return outcome;
}

export function applyProjectUpdate(
  state: VideoEditorProjectState,
  updater: (project: VideoProject) => VideoProject,
  splitLineage?: ReadonlyMap<string, string>
): Partial<VideoEditorProjectState> {
  if (!state.project) {
    return {};
  }

  const updatedProject = updater(state.project);
  if (updatedProject === state.project) {
    return {};
  }
  const nextProject = reconcileProjectMutation(state.project, updatedProject, splitLineage);
  if ((nextProject.inactiveTransitions?.length ?? 0) > MAX_VIDEO_PROJECT_ITEMS) return {};
  if (!sourceVoiceoverProjectionFits(nextProject.sourceVoiceoverDocuments, nextProject.clips))
    return {};
  return {
    ...applyProjectSnapshot(state, nextProject, splitLineage),
    projectHistory: recordVideoEditorProjectHistory(
      state.projectHistory,
      state.project,
      nextProject,
      state.selection
    ),
  };
}

/** Reconcile each temporal mutation before the next split, without publishing history. */
export function reconcileProjectMutation(
  previousProject: VideoProject,
  updatedProject: VideoProject,
  splitLineage?: ReadonlyMap<string, string>
): VideoProject {
  return syncProjectDuration(
    reconcileMotionSourceBindings(
      previousProject,
      reconcileRecordingInteractionAnchors(
        previousProject,
        reconcileVideoProjectCompositionJoins(updatedProject, splitLineage),
        splitLineage
      ),
      splitLineage
    )
  );
}

export function applyProjectSnapshot(
  state: VideoEditorProjectState,
  nextProject: VideoProject,
  splitLineage?: ReadonlyMap<string, string>
): Partial<VideoEditorProjectState> {
  const nextTime = clampNumber(state.currentTime, 0, Math.max(0, nextProject.duration));
  const selectedTrackStillExists = state.selectedTrackId
    ? nextProject.tracks.some((track) => track.id === state.selectedTrackId)
    : false;
  const selection = resolveSelectionAfterProjectUpdate(nextProject, state.selection, splitLineage);
  const selectedTrackId =
    resolveSelectedTrackIdFromSelection(nextProject, selection) ??
    (selectedTrackStillExists ? state.selectedTrackId : (nextProject.tracks[0]?.id ?? null));
  const placementMode = resolvePlacementModeAfterProjectUpdate(
    nextProject,
    resolvePlacementModeAfterSelectionChange(selection, state.placementMode)
  );

  return {
    project: nextProject,
    currentTime: nextTime,
    placementMode,
    selection,
    selectedTrackId,
  };
}

export function getClipOperationIds(project: VideoProject, clipId: string): string[] {
  const ids = getLinkedClipIds(project, clipId);
  return ids.length > 0 ? ids : [clipId];
}

export function resolveEditableClipOperation(
  project: VideoProject,
  clipId: string
): EditableClipOperation | null;
export function resolveEditableClipOperation<TClip extends VideoProjectClip>(
  project: VideoProject,
  clipId: string,
  guard: (clip: VideoProjectClip) => clip is TClip
): EditableClipOperation<TClip> | null;
export function resolveEditableClipOperation<TClip extends VideoProjectClip>(
  project: VideoProject,
  clipId: string,
  guard?: (clip: VideoProjectClip) => clip is TClip
): EditableClipOperation<TClip> | EditableClipOperation | null {
  const clip = project.clips.find((item) => item.id === clipId);
  if (!clip || (guard && !guard(clip))) {
    return null;
  }

  const clipIds = getClipOperationIds(project, clipId);
  if (!areClipTracksEditable(project, clipIds)) {
    return null;
  }

  return {
    clip,
    clipIds,
    clipIdSet: new Set(clipIds),
    affectedClips: project.clips.filter((item) => clipIds.includes(item.id)),
  };
}

export function isTrackCompatibleWithClip(
  track: VideoProject['tracks'][number],
  clip: VideoProjectClip
): boolean {
  if (clip.type === VideoProjectClipType.AUDIO) {
    return track.kind === VideoTrackKind.AUDIO;
  }

  if (clip.type === VideoProjectClipType.SUBTITLE) {
    return track.kind === VideoTrackKind.SUBTITLE;
  }

  if (track.kind === VideoTrackKind.SUBTITLE) {
    return false;
  }

  return track.kind !== VideoTrackKind.AUDIO;
}

export function areClipTracksEditable(project: VideoProject, clipIds: string[]): boolean {
  return areProjectClipsEditable(project, clipIds);
}

export function detachLinkedClips(project: VideoProject, clipId: string): VideoProject {
  const operation = resolveEditableClipOperation(project, clipId);
  if (!operation) {
    return project;
  }

  return applyVideoProjectMutationPatch(project, {
    clips: project.clips.map((clip) =>
      operation.clipIdSet.has(clip.id)
        ? {
            ...clip,
            groupId: null,
            linkMode: VideoClipLinkMode.DETACHED,
          }
        : clip
    ),
  });
}
