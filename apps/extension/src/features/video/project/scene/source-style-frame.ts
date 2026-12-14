import { hasWindowKeys, windowValues, placeSourceWindow } from './window-motion';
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

type WindowSlice = { index: number; start: number; end: number; through: number };
const windowIndex = new WeakMap<VideoProject['clips'], WindowSlice[]>();

function windowSlices(clips: VideoProject['clips']) {
  const prior = windowIndex.get(clips);
  if (prior) return prior;
  const entries: WindowSlice[] = [];
  clips.forEach((clip, index) => {
    if (clip.type === 'VIDEO')
      entries.push({
        index,
        start: clip.startTime,
        end: clip.startTime + clip.duration,
        through: 0,
      });
  });
  entries.sort((a, b) => a.start - b.start);
  let end = 0;
  for (const entry of entries) entry.through = end = Math.max(end, entry.end);
  windowIndex.set(clips, entries);
  return entries;
}

function windowLayout(clip: VideoProjectVideoClip, padding: number) {
  return {
    padding,
    cornerRadius: clip.windowCornerRadius ?? 0,
    shadow: { intensity: clip.shadowIntensity ?? 0, color: clip.shadowColor ?? '#475569ff' },
  };
}

export function sourceWindowLayoutAt(project: VideoProject, time: number) {
  const track = project.tracks.find(
    (track) => track.kind === 'PRIMARY' && track.isRoot && track.role !== 'CAMERA'
  );
  if (!track) return undefined;
  const clip = project.clips.find(
    (c) =>
      c.type === 'VIDEO' &&
      c.trackId === track.id &&
      c.startTime <= time &&
      time < c.startTime + c.duration
  );
  if (clip?.type === 'VIDEO')
    return windowLayout(clip, Math.min(4096, mediaWindowPadding(project, clip.transform)));
  return undefined;
}

/** Only the original source window follows scene geometry. Independent video layers keep their own transforms. */
function windowAt(base: VideoProject, time: number, view = base) {
  const fill = view.sceneBackground;
  const keys = fill?.motion?.keys;
  if (!fill || fill.enabled === false || !keys || !hasWindowKeys(keys)) return view;
  const track = view.tracks.find(
    (track) => track.kind === 'PRIMARY' && track.isRoot && track.role !== 'CAMERA'
  );
  if (!track?.visible) return view;
  const slices = windowSlices(base.clips);
  let low = 0,
    high = slices.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (slices[mid]!.start <= time) low = mid + 1;
    else high = mid;
  }
  let clips: VideoProject['clips'] | undefined;
  for (let i = low - 1; i >= 0 && slices[i]!.through > time; i--) {
    const slice = slices[i]!;
    if (slice.end <= time) continue;
    const clip = view.clips[slice.index];
    if (clip?.type !== 'VIDEO' || clip.trackId !== track.id) continue;
    const values = windowValues(windowLayout(clip, 0), keys, time);
    clips ??= view.clips.slice();
    clips[slice.index] = {
      ...clip,
      transform: {
        ...clip.transform,
        ...placeSourceWindow(clip.transform, view, values, !!keys.padding),
      },
      ...(keys.cornerRadius ? { windowCornerRadius: values.cornerRadius } : {}),
      ...(keys.shadowIntensity || keys.shadowColor
        ? {
            shadowIntensity: values.shadowIntensity,
            shadowColor: values.shadowColor,
            shadowMode: clip.shadowMode ?? 'BACKDROP',
          }
        : {}),
    };
  }
  return clips ? { ...view, clips } : view;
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
  if (!groups.length) return { project: windowAt(project, time) };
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
  if (!active.length) return { project: windowAt(project, time) };
  active.sort((a, b) => b.order - a.order);
  const edge = active.findLast((item) => item.edge)?.edge;
  if (!edge)
    return { project: windowAt(project, time, sceneWithStyles(project, active, 'toSlice')) };
  const from = windowAt(project, time, sceneWithStyles(project, active, 'fromSlice'));
  const to = windowAt(project, time, sceneWithStyles(project, active, 'toSlice'));
  return { project: edge.beforeMidpoint ? from : to, edge, from, to };
}
