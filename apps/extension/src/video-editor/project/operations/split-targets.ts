import {
  canSplitProjectClipAtTime,
  getLinkedClipIds,
  isClipActiveAtTime,
} from '../../../features/video/project/timeline';
import type { VideoProject, VideoProjectClip } from '../../../features/video/project/types';
import type { VideoEditorSelection, VideoEditorSplitTarget } from '../../contracts/selection';
import { getPresentedTracks } from './presented-tracks';

function selectedCandidates(
  selection: VideoEditorSelection,
  activeTrack: string | null,
  crossing: VideoProjectClip[]
): string[] {
  if (selection.kind === 'clip-group') {
    const ids = new Set(crossing.map((clip) => clip.id));
    return [selection.anchorClipId, ...selection.clipIds].filter((id) => ids.has(id));
  }
  if (selection.kind === 'clip') return [selection.clipId];
  if (selection.kind !== 'track' && selection.kind !== 'scene') return [];
  const trackId = selection.kind === 'track' ? selection.trackId : activeTrack;
  const matches = crossing.filter((clip) => clip.trackId === trackId);
  return matches.length === 1 ? [matches[0]!.id] : [];
}

/** Return one crossing anchor per linked operation, with the primary target first. */
export function resolveSplitAnchors(
  project: VideoProject,
  selection: VideoEditorSelection,
  activeTrack: string | null,
  target: VideoEditorSplitTarget,
  time: number
): string[] {
  if (typeof target === 'string') {
    return canSplitProjectClipAtTime(project, target, time) ? [target] : [];
  }
  const tracks = new Set(getPresentedTracks(project).map((track) => track.id));
  const implicit =
    target.kind === 'all' || selection.kind === 'track' || selection.kind === 'scene';
  const crossing = project.clips.filter(
    (clip) =>
      tracks.has(clip.trackId) &&
      clip.startTime < time &&
      (implicit ? isClipActiveAtTime(clip, time) : time < clip.startTime + clip.duration)
  );
  const candidates =
    target.kind === 'all'
      ? crossing.map((clip) => clip.id)
      : selectedCandidates(selection, activeTrack, crossing);
  const seen = new Set<string>();
  const anchors: string[] = [];
  for (const id of candidates) {
    if (seen.has(id)) continue;
    for (const member of getLinkedClipIds(project, id)) seen.add(member);
    if (canSplitProjectClipAtTime(project, id, time)) anchors.push(id);
    else if (target.kind !== 'all') return [];
  }
  return anchors;
}
