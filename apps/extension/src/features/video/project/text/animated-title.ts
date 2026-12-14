import type { AnimatedTitle } from '../types/model';
import type { ReviewAnnotationTextClip } from '../../review/annotation-effects/types';
import { followShape, type ShapeParent } from '../motion/shape-parent';
import {
  annotationLimits,
  parseTextClip,
  textWorkFitsUnanchored,
} from '../../review/annotation-effects/validation';
import { animationElapsed } from '../effect-instance/timing';
import { nativeRectangleValues } from '../motion/rectangle';
import { shapeParent } from '../motion/shape-parent';
import type { VideoProject, VideoProjectClip, VideoProjectTextClip } from '../types';
import { isRecord, isBoundedNumber } from '../validation/primitives';

const fields = new Set([
  'id',
  'parent',
  'clipToBox',
  'enabled',
  'fontSize',
  'color',
  'appearance',
  'entrance',
  'exit',
  'loop',
  'duration',
  'offset',
  'rate',
  'dormant',
]);

export function validAnimatedTitle(value: unknown, text: unknown): value is AnimatedTitle {
  if (
    !isRecord(value) ||
    Object.keys(value).some((key) => !fields.has(key)) ||
    !isBoundedNumber(value['duration'], Number.MIN_VALUE, 86400) ||
    !isBoundedNumber(value['offset'], 0, value['duration']) ||
    !isBoundedNumber(value['rate'], 0, 86400) ||
    (value['dormant'] !== undefined && value['dormant'] !== true)
  )
    return false;
  return !!parseTextClip({
    ...value,
    start: 0,
    end: value['duration'],
    order: 0,
    text,
    transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
  });
}

export function validAnimatedTitleWork(clips: readonly VideoProjectClip[]) {
  return textWorkFitsUnanchored(
    clips.flatMap((clip) => {
      if (clip.type !== 'TEXT' || !clip.title || clip.title.dormant || !clip.title.enabled)
        return [];
      const start = clip.startTime;
      const end = start + clip.duration;
      const { text } = clip;
      if (!clip.animationClock) return [{ start, end, text, enabled: true }];
      const origin = start - (clip.playbackWindow?.offset ?? 0);
      const hold = clip.playbackWindow?.holdAt ?? Infinity;
      return clip.animationClock.slices.flatMap((slice) => {
        if (slice.start > hold) return [];
        const from = Math.max(start, origin + slice.start);
        const to = slice.end > hold ? end : Math.min(end, origin + slice.end);
        return to > from ? [{ start: from, end: to, text, enabled: true }] : [];
      });
    })
  );
}

export function attachedTitle(
  clip: ReviewAnnotationTextClip,
  parent: ShapeParent['pose'],
  plane: { width: number; height: number }
) {
  if (!clip.parent) return clip;
  const frame = followShape(clip, clip.parent.pose, parent, plane);
  const { x, y, width, height } = frame.transform;
  // A tiny authored parent can grow to fill the screen. Keep text rasterization bounded.
  return isBoundedNumber(frame.fontSize, ...annotationLimits.fontSize) &&
    isBoundedNumber(width, ...annotationLimits.extent) &&
    isBoundedNumber(height, ...annotationLimits.extent) &&
    isBoundedNumber(x, ...annotationLimits.position) &&
    isBoundedNumber(y, ...annotationLimits.position)
    ? frame
    : null;
}

export function reparentTitle(
  clip: ReviewAnnotationTextClip,
  next: ShapeParent | null,
  previous?: ShapeParent['pose'] | undefined,
  plane?: { width: number; height: number } | undefined
): ReviewAnnotationTextClip | null {
  if (clip.attachment === 'content') return null;
  const frame = clip.parent ? previous && plane && attachedTitle(clip, previous, plane) : clip;
  if (!frame) return null;
  const { parent: _, clipToBox, ...rest } = frame;
  return next
    ? { ...rest, parent: next }
    : clip.parent || clipToBox
      ? { ...rest, clipToBox: true }
      : rest;
}

export function animatedTitleSample(
  clip: VideoProjectTextClip,
  time: number,
  plane: { width: number; height: number }
) {
  const title = clip.title;
  if (
    !title ||
    title.dormant ||
    !title.enabled ||
    time < clip.startTime ||
    time >= clip.startTime + clip.duration
  )
    return null;
  const elapsed = animationElapsed(clip, time);
  if (elapsed === null) return null;
  const { offset, rate, duration } = title;
  const document = animatedTitleDocument(clip, title, plane);
  return {
    document,
    time: Math.min(duration * (1 - Number.EPSILON), offset + elapsed * rate),
  };
}

export function animatedTitleDocument(
  clip: VideoProjectTextClip,
  title: AnimatedTitle,
  plane: { width: number; height: number }
) {
  const { offset: _offset, rate: _rate, duration, dormant: _inactive, ...settings } = title;
  const box = clip.transform;
  const document: ReviewAnnotationTextClip = {
    ...settings,
    start: 0,
    end: duration,
    order: 0,
    text: clip.text,
    attachment: clip.attachment?.kind === 'source' ? 'content' : 'viewport',
    transform: {
      x: box.x / plane.width,
      y: box.y / plane.height,
      width: box.width / plane.width,
      height: box.height / plane.height,
      rotation: (box.rotation * Math.PI) / 180,
    },
  };
  return document;
}

type TitleSettings = Pick<
  ReviewAnnotationTextClip,
  'enabled' | 'fontSize' | 'color' | 'appearance' | 'entrance' | 'exit' | 'loop'
>;
export function titleSettings({
  enabled,
  fontSize,
  color,
  appearance,
  entrance,
  exit,
  loop,
}: TitleSettings): TitleSettings {
  return { enabled, fontSize, color, ...(appearance ? { appearance } : {}), entrance, exit, loop };
}
export interface AnimatedTitleEdit {
  previous: AnimatedTitle | undefined;
  settings: TitleSettings;
  parentId?: string | null;
}

export function titleParentAt(project: VideoProject, clip: VideoProjectClip, time: number) {
  if (
    clip.type !== 'SHAPE' ||
    !clip.rectangle?.enabled ||
    clip.rectangle.dormant ||
    time < clip.startTime ||
    time >= clip.startTime + clip.duration
  )
    return null;
  const phase = animationElapsed(clip, time);
  if (phase === null) return null;
  const frame = nativeRectangleValues(clip, project, phase);
  return frame.opacity > 0 ? shapeParent(clip.id, frame) : null;
}

export function linkAnimatedTitle(
  project: VideoProject,
  clip: VideoProjectTextClip,
  parentId: string | null,
  time: number
): VideoProjectTextClip | null {
  if (!clip.title || clip.attachment?.kind !== 'viewport' || !Number.isFinite(time)) return null;
  const sample = animatedTitleSample(clip, time, project);
  if (!sample) return null;
  const lookup = (id: string) => {
    const target = project.clips.find((c) => c.id === id);
    return target && project.tracks.some((t) => t.id === target.trackId && t.visible)
      ? titleParentAt(project, target, time)
      : null;
  };
  const parent = parentId === null ? null : lookup(parentId);
  if (parentId !== null && !parent) return null;
  const previous = clip.title.parent && lookup(clip.title.parent.id);
  const frame = reparentTitle(sample.document, parent, previous?.pose, project);
  if (!frame) return null;
  const { parent: _, clipToBox: __, ...title } = clip.title;
  const { x, y, width, height, rotation } = frame.transform;
  return {
    ...clip,
    title: {
      ...title,
      fontSize: frame.fontSize,
      ...(parent ? { parent } : frame.clipToBox ? { clipToBox: true } : {}),
    },
    transform: {
      ...clip.transform,
      x: x * project.width,
      y: y * project.height,
      width: width * project.width,
      height: height * project.height,
      rotation: (rotation * 180) / Math.PI,
    },
  };
}
