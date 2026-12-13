import type { AnimatedTitle } from '../types/model';
import type { ReviewAnnotationTextClip } from '../../review/annotation-effects/types';
import { parseTextClip, textWorkFitsUnanchored } from '../../review/annotation-effects/validation';
import { animationElapsed } from '../effect-instance/timing';
import type { VideoProjectClip, VideoProjectTextClip } from '../types';
import { isRecord, isBoundedNumber } from '../validation/primitives';

const fields = new Set([
  'id',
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
}
