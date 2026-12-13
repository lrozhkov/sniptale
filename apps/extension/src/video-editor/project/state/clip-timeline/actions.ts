import { resolveSplitAnchors } from '../../operations/split-targets';
import { activateRetainedEffectHost } from '../../../../features/video/project/effect-instance/placement';
import { getLinkedClipIds } from '../../../../features/video/project/timeline/basics';
import { swapProjectClips } from './reorder';
import { applyVideoProjectMutationPatch } from '../../../../features/video/project/mutation';
import type { VideoEditorProjectState, VideoEditorProjectSliceSet } from '../contracts';
import type { VideoEditorClipTimingResult } from '../../../contracts/commands/timeline';
import { VideoEditorSelectionKind } from '../../../contracts/selection';
import { applyProjectUpdate, areClipTracksEditable, detachLinkedClips } from '../helpers';
import {
  closeProjectTrackGap,
  moveProjectClip,
  trimProjectClipEnd,
  trimProjectClipStart,
} from './mutations';
import { duplicateProjectClipsWithResult, splitProjectClipsAtTimeWithResult } from './split';

type VideoEditorStoreSet = VideoEditorProjectSliceSet;

type VideoEditorProjectClipTimelineActionKeys =
  | 'swapClip'
  | 'moveClip'
  | 'trimClipStart'
  | 'trimClipEnd'
  | 'splitClipAt'
  | 'deleteClip'
  | 'duplicateClip'
  | 'detachClipGroup'
  | 'closeTrackGap';

export function createVideoEditorProjectClipTimelineActions(
  set: VideoEditorStoreSet
): Pick<VideoEditorProjectState, VideoEditorProjectClipTimelineActionKeys> {
  return {
    moveClip: createMoveClipAction(set),
    swapClip: (clipId, direction) =>
      set((state) =>
        applyProjectUpdate(state, (project) => swapProjectClips(project, clipId, direction))
      ),
    closeTrackGap: createCloseTrackGapAction(set),
    trimClipStart: createClipTimingAction(set, trimProjectClipStart),
    trimClipEnd: createClipTimingAction(set, trimProjectClipEnd),
    splitClipAt: createSplitClipAction(set),
    deleteClip: createDeleteClipAction(set),
    duplicateClip: createDuplicateClipAction(set),
    detachClipGroup: (clipId) =>
      set((state) => applyProjectUpdate(state, (project) => detachLinkedClips(project, clipId))),
  };
}

function createDuplicateClipAction(
  set: VideoEditorStoreSet
): VideoEditorProjectState['duplicateClip'] {
  return (clipId) =>
    set((state) => {
      if (!state.project) return {};
      const result = duplicateProjectClipsWithResult(state.project, clipId);
      if (!result) return {};
      const patch = applyProjectUpdate(state, () => result.project);
      if (!patch.project) return patch;
      return {
        ...patch,
        selection: { kind: VideoEditorSelectionKind.CLIP, clipId: result.duplicateClipId },
        selectedTrackId: result.duplicateTrackId,
      };
    });
}

function createSplitClipAction(set: VideoEditorStoreSet): VideoEditorProjectState['splitClipAt'] {
  return (target, splitTime) =>
    set((state) => {
      if (!state.project) return {};
      const anchors = resolveSplitAnchors(
        state.project,
        state.selection,
        state.selectedTrackId,
        target,
        splitTime
      );
      const lineage = new Map<string, string>();
      let project = state.project;
      let result: ReturnType<typeof splitProjectClipsAtTimeWithResult> = null;
      for (const id of anchors) {
        const split = splitProjectClipsAtTimeWithResult(project, id, splitTime);
        if (!split) return {};
        result ??= split;
        for (const [source, child] of split.trailingClipIdsBySourceId) lineage.set(source, child);
        project = split.project;
      }
      if (!result) return {};
      const patch = applyProjectUpdate(state, () => project, lineage);
      if (!patch.project || state.selection.kind === VideoEditorSelectionKind.ACTION_OCCURRENCE)
        return patch;
      return {
        ...patch,
        selection: { kind: VideoEditorSelectionKind.CLIP, clipId: result.trailingClipId },
        selectedTrackId: result.trailingTrackId,
      };
    });
}

function createMoveClipAction(set: VideoEditorStoreSet): VideoEditorProjectState['moveClip'] {
  return (clipId, startTime, trackId, timelineLaneId) => {
    let result: VideoEditorClipTimingResult | null = null;
    set((state) => {
      const patch = applyProjectUpdate(state, (project) =>
        activateExplicitlyRetimedEffects(
          project,
          moveProjectClip(project, clipId, startTime, trackId, timelineLaneId),
          clipId
        )
      );
      result = resolveAppliedClipTiming(patch.project ?? state.project, clipId);
      return patch;
    });
    return result;
  };
}

function createClipTimingAction(
  set: VideoEditorStoreSet,
  mutate: (
    project: NonNullable<VideoEditorProjectState['project']>,
    clipId: string,
    time: number
  ) => NonNullable<VideoEditorProjectState['project']>
): VideoEditorProjectState['trimClipStart'] {
  return (clipId, time) => {
    let result: VideoEditorClipTimingResult | null = null;
    set((state) => {
      const patch = applyProjectUpdate(state, (project) =>
        activateExplicitlyRetimedEffects(project, mutate(project, clipId, time), clipId)
      );
      result = resolveAppliedClipTiming(patch.project ?? state.project, clipId);
      return patch;
    });
    return result;
  };
}

function resolveAppliedClipTiming(
  project: VideoEditorProjectState['project'] | undefined,
  clipId: string
): VideoEditorClipTimingResult | null {
  const clip = project?.clips.find((item) => item.id === clipId);
  return clip
    ? {
        clipId,
        duration: clip.duration,
        endTime: clip.startTime + clip.duration,
        startTime: clip.startTime,
        timelineLaneId: clip.timelineLaneId ?? null,
        trackId: clip.trackId,
      }
    : null;
}

function createDeleteClipAction(set: VideoEditorStoreSet): VideoEditorProjectState['deleteClip'] {
  return (clipId) =>
    set((state) => {
      const project = state.project;
      if (!project) {
        return {};
      }

      const clipIds = typeof clipId === 'string' ? [clipId] : [...new Set(clipId)];
      if (clipIds.length === 0 || !areClipTracksEditable(project, clipIds)) {
        return {};
      }

      return applyProjectUpdate(state, () =>
        applyVideoProjectMutationPatch(project, {
          clips: project.clips.filter((item) => !clipIds.includes(item.id)),
        })
      );
    });
}

function createCloseTrackGapAction(
  set: VideoEditorStoreSet
): VideoEditorProjectState['closeTrackGap'] {
  return (trackId, gapStart, gapEnd) =>
    set((state) =>
      applyProjectUpdate(state, (project) =>
        closeProjectTrackGap(project, trackId, gapStart, gapEnd)
      )
    );
}

function activateExplicitlyRetimedEffects(
  before: NonNullable<VideoEditorProjectState['project']>,
  after: NonNullable<VideoEditorProjectState['project']>,
  clipId: string
) {
  if (before === after) return after;
  const selected = new Set(getLinkedClipIds(before, clipId));
  const previous = new Map(before.clips.map((clip) => [clip.id, clip]));
  let activated = false;
  const clips = after.clips.map((clip) => {
    const old = previous.get(clip.id);
    if (
      clip.type !== 'EFFECT' ||
      !selected.has(clip.id) ||
      !clip.sourceRange?.dormant ||
      !old ||
      (Math.abs(old.startTime - clip.startTime) <= 1e-7 &&
        Math.abs(old.duration - clip.duration) <= 1e-7)
    )
      return clip;
    activated = true;
    return activateRetainedEffectHost(clip);
  });
  return activated ? applyVideoProjectMutationPatch(after, { clips }) : after;
}
