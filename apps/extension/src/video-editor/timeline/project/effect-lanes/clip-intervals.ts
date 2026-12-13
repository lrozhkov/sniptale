import { createContext } from 'react';
import { normalizeClipPlaybackRate } from '../../../../features/video/project/timeline/basics';
import type {
  VideoProject,
  VideoProjectMotionRegion,
} from '../../../../features/video/project/types';
import type { ProjectTimelineProps } from '../types';

export type ClipInterval = {
  clipId: string;
  id: string;
  start: number;
  end: number;
} & (
  | { kind: 'motion'; region: VideoProjectMotionRegion }
  | { kind: 'filters' | 'source-styles' | 'instance' }
);

export const FX_ROW_HEIGHT = 26;
export function clipIntervals(project: VideoProject) {
  const clips = new Map(project.clips.map((clip) => [clip.id, clip]));
  const groups = new Map<string, ClipInterval[]>();
  function add(item: ClipInterval) {
    const clip = clips.get(item.clipId);
    if (!clip) return;
    const start = Math.max(clip.startTime, item.start);
    const end = Math.min(clip.startTime + clip.duration, item.end);
    if (end <= start) return;
    const group = groups.get(item.clipId) ?? [];
    group.push({ ...item, start, end });
    groups.set(item.clipId, group);
  }
  for (const region of project.motionRegions ?? []) {
    if (!region.sourceBinding || region.sourceBinding.dormant) continue;
    add({
      kind: 'motion',
      region,
      clipId: region.sourceBinding.clipId,
      id: region.id,
      start: region.startTime,
      end: region.startTime + region.duration,
    });
  }
  for (const effect of project.effectInstances ?? []) {
    if (effect.target.kind !== 'clip') continue;
    add({
      kind: 'instance',
      id: effect.id,
      clipId: effect.target.clipId,
      start: effect.startTime,
      end: effect.startTime + effect.duration,
    });
  }
  for (const clip of clips.values()) {
    if (clip.type !== 'VIDEO') continue;
    const filter = clip.sourceFilters?.filters[0];
    if (filter)
      add({
        kind: 'filters',
        clipId: clip.id,
        id: filter.id,
        start: clip.startTime,
        end: clip.startTime + clip.duration,
      });
    const held = clip.playbackWindow?.holdAt !== undefined;
    const rate = held ? 1 : normalizeClipPlaybackRate(clip.playbackRate ?? 1);
    const origin = clip.startTime - (clip.playbackWindow?.offset ?? 0);
    const time = (source: number) => origin + (source - (held ? 0 : clip.sourceStart)) / rate;
    for (const style of clip.sourceStyles ?? []) {
      add({
        kind: 'source-styles',
        id: style.id,
        clipId: clip.id,
        start: time(style.start),
        end: time(style.end),
      });
    }
  }
  return groups;
}

interface ClipEffectState {
  groups: ReturnType<typeof clipIntervals>;
  visible: Map<string, ClipInterval[]>;
  pinned: ReadonlySet<string>;
  toggle(id: string): void;
  pin(id: string): void;
  reveal: ProjectTimelineProps['onRevealEffect'];
}

export const ClipEffectContext = createContext<ClipEffectState | null>(null);
