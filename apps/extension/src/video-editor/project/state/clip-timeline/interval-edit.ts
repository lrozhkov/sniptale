import { isProjectCameraDataWithinBudget } from '../../../../features/video/project/camera/transition-phase';
import { applyVideoProjectMutationPatch } from '../../../../features/video/project/mutation';
import { getLinkedClipIds } from '../../../../features/video/project/timeline';
import type { VideoProject, VideoProjectClip } from '../../../../features/video/project/types';
import type { VideoEditorSelection } from '../../../contracts/selection';
import { mergeTimeRanges, type TimeRange } from '../../operations/time-ranges';
import { reconcileProjectMutation } from '../helpers';
import { createShiftedClipStartPatch } from './clip-shifts';
import { splitProjectClipsBeforeSourceRemoval } from './split';

const epsilon = 1e-6;
type Mode = 'ripple' | 'overwrite';
const end = (clip: VideoProjectClip) => clip.startTime + clip.duration;

function synchronousTracks(
  project: VideoProject,
  selected: VideoProjectClip[],
  from: number,
  until: number
) {
  const tracks = new Set(selected.map((clip) => clip.trackId));
  const links = new Map<string, Set<string>>();
  for (const clip of project.clips) {
    if (!clip.groupId || clip.linkMode !== 'LINKED') continue;
    const ids = links.get(clip.groupId) ?? new Set<string>();
    ids.add(clip.trackId);
    links.set(clip.groupId, ids);
  }
  for (const id of tracks) {
    for (const clip of project.clips) {
      if (
        clip.trackId !== id ||
        !clip.groupId ||
        clip.linkMode !== 'LINKED' ||
        end(clip) <= from ||
        clip.startTime >= until
      )
        continue;
      for (const peer of links.get(clip.groupId) ?? []) tracks.add(peer);
    }
  }
  return tracks;
}

function divideAt(project: VideoProject, time: number, tracks: Set<string>, retained: Set<string>) {
  const visited = new Set<string>();
  let next = project;
  for (const clip of project.clips) {
    if (
      !tracks.has(clip.trackId) ||
      retained.has(clip.id) ||
      visited.has(clip.id) ||
      clip.startTime >= time - epsilon ||
      end(clip) <= time + epsilon
    )
      continue;
    for (const id of getLinkedClipIds(project, clip.id)) visited.add(id);
    const split = splitProjectClipsBeforeSourceRemoval(next, clip.id, time);
    if (!split) return null;
    next = reconcileProjectMutation(next, split.project, split.trailingClipIdsBySourceId);
  }
  return next;
}

function removeInterval(
  project: VideoProject,
  range: TimeRange,
  tracks: Set<string>,
  retained: Set<string>,
  mode: Mode
) {
  const left = divideAt(project, range.startTime, tracks, retained);
  if (!left) return null;
  const cut = divideAt(left, range.endTime, tracks, retained);
  if (!cut) return null;
  const clips = cut.clips.filter(
    (clip) =>
      !tracks.has(clip.trackId) ||
      retained.has(clip.id) ||
      clip.startTime < range.startTime - epsilon ||
      end(clip) > range.endTime + epsilon
  );
  const remaining = applyVideoProjectMutationPatch(cut, { clips });
  if (mode === 'overwrite') return reconcileProjectMutation(cut, remaining);
  const tail = clips.filter(
    (clip) => tracks.has(clip.trackId) && clip.startTime >= range.endTime - epsilon
  );
  const patch = createShiftedClipStartPatch({
    project: remaining,
    clipIds: new Set(tail.map((clip) => clip.id)),
    delta: range.startTime - range.endTime,
  });
  return reconcileProjectMutation(cut, applyVideoProjectMutationPatch(remaining, patch));
}

/** Describe the affected rows before admission. Split and shift only on explicit confirmation. */
export function describeIntervalEdit(
  project: VideoProject,
  selection: VideoEditorSelection,
  mode: Mode,
  time: number
) {
  const ids =
    selection.kind === 'clip'
      ? [selection.clipId]
      : selection.kind === 'clip-group'
        ? selection.clipIds
        : [];
  const selected = project.clips.filter((clip) => ids.includes(clip.id));
  if (!selected.length || selected.length !== ids.length) return null;
  const overwrite = mode === 'overwrite';
  if (overwrite && selected.length !== 1) return null;
  const retained = new Set(overwrite ? getLinkedClipIds(project, selected[0]!.id) : []);
  const delta = overwrite ? time - selected[0]!.startTime : 0;
  if (overwrite && (!Number.isFinite(delta) || Math.abs(delta) < epsilon)) return null;
  const affected = overwrite ? project.clips.filter((clip) => retained.has(clip.id)) : selected;
  // Only a common destination interval can be replaced without erasing outside a shorter stream.
  if (
    overwrite &&
    affected.some(
      (clip) =>
        Math.abs(clip.startTime - selected[0]!.startTime) > epsilon ||
        Math.abs(clip.duration - selected[0]!.duration) > epsilon
    )
  )
    return null;
  const ranges = mergeTimeRanges(
    affected.map((clip) => ({
      startTime: clip.startTime + delta,
      endTime: end(clip) + delta,
    })),
    epsilon
  );
  const start = ranges[0]!.startTime;
  if (start < 0 || ranges.some((range) => range.endTime <= range.startTime)) return null;
  const tracks = synchronousTracks(
    project,
    affected,
    start,
    overwrite ? ranges[0]!.endTime : Infinity
  );
  const rows = project.tracks.filter((track) => tracks.has(track.id));
  const locked = rows.some((track) => track.locked || track.kind === 'SUBTITLE');
  return {
    ranges,
    rows,
    locked,
    prepare() {
      if (locked) return null;
      let next = project;
      for (const range of ranges.toReversed()) {
        const result = removeInterval(next, range, tracks, retained, mode);
        if (!result) return null;
        next = result;
      }
      if (!isProjectCameraDataWithinBudget(next.clips)) return null;
      if (!overwrite) return next;
      return applyVideoProjectMutationPatch(
        next,
        createShiftedClipStartPatch({
          project: next,
          clipIds: retained,
          delta,
        })
      );
    },
  };
}

/** syncProjectRevision acknowledges a save by replacing only the persisted timestamp. */
export function matchesIntervalSource(source: VideoProject, current: VideoProject) {
  if (source === current) return true;
  const keys = Object.keys(source) as (keyof VideoProject)[];
  return (
    keys.length === Object.keys(current).length &&
    keys.every(
      (key) =>
        Object.hasOwn(current, key) && (key === 'updatedAt' || Object.is(source[key], current[key]))
    )
  );
}
