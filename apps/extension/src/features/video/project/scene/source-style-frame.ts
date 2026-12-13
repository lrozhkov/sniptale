import { resolveQuickEditSourceStyleTransitionAtTime } from '../../review/advanced/source-style-transitions';
import { getSourceTimedClipProjectOffset } from '../timeline/rate';
import { resolveClipLogicalLaneId } from '../timeline/logical-lanes';
import { maximumMediaPadding, resolveMediaPaddingLayout } from '../factories/framing-presets';
import { mediaWindowPadding } from '../window-geometry';
import type { VideoProject, VideoProjectVideoClip } from '../types';
import type { VideoSourceStyle } from './source-styles';

interface StyleSlice {
  clip: VideoProjectVideoClip;
  style: VideoSourceStyle;
  styleId: string;
  start: number;
  end: number;
}

const slicesByClips = new WeakMap<VideoProject['clips'], StyleSlice[][]>();

/** One continuous style run can cross source cuts, holds and rate changes. */
function styleGroups(clips: VideoProject['clips']) {
  const cached = slicesByClips.get(clips);
  if (cached) return cached;
  const groups = new Map<string, StyleSlice[]>();
  for (const clip of clips) {
    if (clip.type !== 'VIDEO' || !clip.sourceStyles) continue;
    const key = JSON.stringify([
      clip.assetId,
      clip.sourceInstanceId ?? clip.id,
      clip.trackId,
      resolveClipLogicalLaneId(clip),
    ]);
    const slices = groups.get(key) ?? [];
    const offset = (point: number) =>
      clip.playbackWindow?.holdAt !== undefined
        ? point - clip.playbackWindow.offset
        : getSourceTimedClipProjectOffset(clip, point - clip.sourceStart);
    for (const style of clip.sourceStyles) {
      if (style.disabled) continue;
      const start = clip.startTime + Math.max(0, offset(style.start));
      const end = clip.startTime + Math.min(clip.duration, offset(style.end));
      if (end > start) slices.push({ start, end, style, styleId: style.id, clip });
    }
    if (slices.length) groups.set(key, slices);
  }
  const result = [...groups.values()];
  for (const group of result) group.sort((a, b) => a.start - b.start);
  slicesByClips.set(clips, result);
  return result;
}

function applyAppearance(
  project: VideoProject,
  clip: VideoProjectVideoClip,
  style: VideoSourceStyle
) {
  const next = { ...clip };
  if (style.sourceFilters === null) delete next.sourceFilters;
  else if (style.sourceFilters) next.sourceFilters = style.sourceFilters;
  if (style.windowHeader === null) delete next.windowHeader;
  else if (style.windowHeader) next.windowHeader = style.windowHeader;
  const layout =
    style.background?.fill.enabled === false
      ? { padding: 0, windowCornerRadius: 0 }
      : style.background?.layout;
  if (layout) {
    const { padding: _padding, ...fields } = layout;
    delete next.shadowIntensity;
    delete next.shadowMode;
    delete next.shadowColor;
    Object.assign(next, fields);
  }
  if (layout || next.windowHeader !== clip.windowHeader) {
    const source = project.assets.find((asset) => asset.id === clip.assetId)?.metadata;
    const padding = layout?.padding ?? mediaWindowPadding(project, clip.transform);
    const frame =
      source &&
      resolveMediaPaddingLayout(
        source.width * (clip.sourceCrop?.width ?? 1),
        source.height * (clip.sourceCrop?.height ?? 1),
        project.width,
        project.height,
        Math.min(padding, maximumMediaPadding(project.width, project.height)),
        next.windowHeader,
        source
      );
    if (frame) {
      const current = clip.transform;
      next.transform = {
        ...current,
        width: frame.transform.width,
        height: frame.transform.height,
        x: current.x + (current.width - frame.transform.width) / 2,
        y: current.y + (current.height - frame.transform.height) / 2,
      };
      next.fitMode = frame.fitMode;
      next.fitScalePercent = frame.fitScalePercent;
    }
  }
  return next;
}

type StyleEdge = NonNullable<
  ReturnType<typeof resolveQuickEditSourceStyleTransitionAtTime<StyleSlice>>
>;
interface ActiveStyle {
  clip: VideoProjectVideoClip;
  style: VideoSourceStyle;
  order: number;
  edge: StyleEdge | null;
}

function sceneWithStyles(
  project: VideoProject,
  active: ActiveStyle[],
  side: 'fromSlice' | 'toSlice'
) {
  const updates = new Map<string, VideoProjectVideoClip>();
  let sceneBackground = project.sceneBackground;
  for (const { clip, style, edge } of active) {
    const value = edge ? edge[side]?.style : style;
    if (!value) continue;
    updates.set(clip.id, applyAppearance(project, clip, value));
    if (value.background) sceneBackground = value.background.fill;
  }
  if (!updates.size) return project;
  return {
    ...project,
    ...(sceneBackground ? { sceneBackground } : {}),
    clips: project.clips.map((clip) => updates.get(clip.id) ?? clip),
  };
}

/** Resolve on the leaf's composition clock, before computing camera geometry or filter demands. */
export function resolveVideoSourceStyleFrame(project: VideoProject, time: number) {
  const groups = styleGroups(project.clips);
  if (!groups.length) return { project };
  const active: ActiveStyle[] = [];
  for (const group of groups) {
    const slice = group.find((item) => item.start <= time && time < item.end);
    if (!slice) continue;
    const track = project.tracks.find((track) => track.id === slice.clip.trackId);
    if (!track?.visible) continue;
    active.push({
      clip: slice.clip,
      style: slice.style,
      order: track.order,
      edge: resolveQuickEditSourceStyleTransitionAtTime(group, time),
    });
  }
  if (!active.length) return { project };
  active.sort((a, b) => b.order - a.order);
  const edge = active.findLast((item) => item.edge)?.edge;
  if (!edge) return { project: sceneWithStyles(project, active, 'toSlice') };
  const from = sceneWithStyles(project, active, 'fromSlice');
  const to = sceneWithStyles(project, active, 'toSlice');
  return { project: edge.beforeMidpoint ? from : to, edge, from, to };
}
