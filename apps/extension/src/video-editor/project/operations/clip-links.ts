import { createClipGroupId } from '../../../features/video/project/factories/creation';
import { applyVideoProjectMutationPatch } from '../../../features/video/project/mutation';
import {
  areProjectClipsEditable,
  getLinkedClipIds,
} from '../../../features/video/project/timeline';
import { VideoClipLinkMode, type VideoProject } from '../../../features/video/project/types';
import type { VideoEditorSelection } from '../../contracts/selection';

/** Existing links move as a unit. Show the expanded membership before changing it. */
export function resolveClipLinkEdit(project: VideoProject, selection: VideoEditorSelection) {
  const selected =
    selection.kind === 'clip-group'
      ? selection.clipIds
      : selection.kind === 'clip'
        ? [selection.clipId]
        : [];
  const first = selected[0];
  if (!first) return null;
  const linked = getLinkedClipIds(project, first);
  const members = new Set<string>();
  for (const id of selected) {
    if (members.has(id)) continue;
    const ids = getLinkedClipIds(project, id);
    if (!ids.length) return null;
    for (const member of ids) members.add(member);
  }
  if (members.size < 2) return null;
  const detach = linked.length === members.size;
  if (
    !detach &&
    project.clips.some(
      (clip) => members.has(clip.id) && (clip.type === 'EFFECT' || clip.type === 'SUBTITLE')
    )
  )
    return null;
  const enabled = areProjectClipsEditable(project, [...members]);
  return {
    enabled,
    detach,
    count: members.size,
    apply(current: VideoProject) {
      if (!enabled || current !== project) return current;
      const groupId = detach ? null : createClipGroupId();
      const linkMode = detach ? VideoClipLinkMode.DETACHED : VideoClipLinkMode.LINKED;
      return applyVideoProjectMutationPatch(current, {
        clips: current.clips.map((clip) =>
          members.has(clip.id) ? { ...clip, linkMode, groupId } : clip
        ),
      });
    },
  };
}
