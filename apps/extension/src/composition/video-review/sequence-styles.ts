import { overrideAppearance } from '../../features/video/review/montage/appearance';
import { trackClock } from '../../features/video/review/montage/clock';
import type {
  AppearanceOverride,
  ReviewSequence,
  SequenceClip,
} from '../../features/video/review/montage/model';
import type {
  QuickEditBackgroundSettings,
  QuickEditSourceStyleFamily,
  QuickEditSourceStyle,
} from '../../features/video/review/advanced/types';
import type { SequenceStyle, SequenceTrack } from '../../features/video/review/montage/model';
import type { SequenceCommand } from '../../features/video/review/montage/commands';
import { sameReviewValue } from '../../features/video/review/history-value';

/** The Review range controls work on the result clock. No file-time anchors are persisted. */
export function styleItems(track: SequenceTrack): QuickEditSourceStyle[] {
  return track.styles.map(({ id, start, end, appearance, enter, exit }) => {
    const { background, windowHeader, sourceFilters } = appearance;
    const inherit = {
      ...(background === undefined ? { background: true as const } : {}),
      ...(windowHeader === undefined ? { windowHeader: true as const } : {}),
      ...(sourceFilters === undefined ? { sourceFilters: true as const } : {}),
    };
    return {
      id,
      start,
      end,
      visualAnchor: [{ start, end, offset: 0, rate: 1 }],
      ...(Object.keys(inherit).length ? { inherit } : {}),
      ...(background ? { background } : {}),
      ...(windowHeader ? { windowHeader } : {}),
      ...(sourceFilters ? { sourceFilters } : {}),
      ...(enter ? { enter } : {}),
      ...(exit ? { exit } : {}),
    };
  });
}

function timelineStyle(item: QuickEditSourceStyle, previous?: SequenceStyle): SequenceStyle {
  const { id, start, end, inherit, background, windowHeader, sourceFilters, enter, exit } = item;
  return {
    id,
    start,
    end,
    appearance: {
      ...(!inherit?.background && background ? { background } : {}),
      ...(!inherit?.windowHeader ? { windowHeader: windowHeader ?? null } : {}),
      ...(!inherit?.sourceFilters ? { sourceFilters: sourceFilters ?? null } : {}),
    },
    ...(enter ? { enter } : {}),
    ...(exit ? { exit } : {}),
    ...(previous?.phaseIn && sameReviewValue(enter, previous.enter)
      ? { phaseIn: previous.phaseIn }
      : {}),
    ...(previous?.phaseOut && sameReviewValue(exit, previous.exit)
      ? { phaseOut: previous.phaseOut }
      : {}),
  };
}

export function styleCommand(
  track: SequenceTrack,
  next: QuickEditSourceStyle[]
): SequenceCommand | null {
  const prior = new Map(track.styles.map((style) => [style.id, style]));
  const changed: SequenceStyle[] = [];
  for (const item of next) {
    const previous = prior.get(item.id);
    const style = timelineStyle(item, previous);
    prior.delete(item.id);
    if (!sameReviewValue(style, previous)) changed.push(style);
  }
  if (changed.length + prior.size > 1) throw new Error('invalid-style-gesture');
  if (changed.length)
    return { kind: 'style', trackId: track.id, style: changed[0]!, replace: false };
  for (const styleId of prior.keys()) return { kind: 'remove-style', trackId: track.id, styleId };
  return null;
}

export function inheritedAppearance(track: SequenceTrack, time: number) {
  const clip = trackClock(track.clips)(time)?.clip;
  return overrideAppearance(track.appearance, clip?.appearance);
}

export function clipFamily(
  track: SequenceTrack,
  clip: SequenceClip,
  family: QuickEditSourceStyleFamily,
  inherit: boolean
) {
  const values: AppearanceOverride = { ...clip.appearance };
  if (inherit) delete values[family];
  else if (family === 'background') values.background = track.appearance.background;
  else if (family === 'windowHeader') values.windowHeader = track.appearance.windowHeader ?? null;
  else values.sourceFilters = track.appearance.sourceFilters ?? null;
  return values;
}

export type WindowPreview = {
  track: SequenceTrack;
  keyId?: string;
  placement: SequenceTrack['position']['placement'];
};

export type SequencePaintPreview =
  | WindowPreview
  | {
      track: SequenceTrack;
      clipId?: string;
      styleId?: string;
      background: QuickEditBackgroundSettings;
    };

/** Preview is discarded if the committed track changes. No gesture data enters project history. */
export function previewSequencePaint(
  sequence: ReviewSequence,
  preview: SequencePaintPreview | undefined
) {
  if (!preview) return sequence;
  const { track } = preview;
  const index = sequence.tracks.findIndex(
    (item) => item === track || (item.id === track.id && sameReviewValue(item, track))
  );
  if (index < 0) return sequence;
  const tracks = sequence.tracks.slice();
  if ('placement' in preview) {
    const { placement, keyId } = preview;
    if (keyId) {
      const key = track.positions.find((item) => item.id === keyId);
      if (key?.layout.kind !== 'window') return sequence;
      tracks[index] = {
        ...track,
        positions: track.positions.map((item) => (item === key ? { ...key, placement } : item)),
      };
    } else {
      if (track.position.layout.kind !== 'window') return sequence;
      tracks[index] = { ...track, position: { ...track.position, placement } };
    }
    return { ...sequence, tracks };
  }
  const { clipId, styleId, background } = preview;
  if (styleId)
    tracks[index] = {
      ...track,
      styles: track.styles.map((style) =>
        style.id === styleId ? { ...style, appearance: { ...style.appearance, background } } : style
      ),
    };
  else if (clipId)
    tracks[index] = {
      ...track,
      clips: track.clips.map((clip) =>
        clip.id === clipId ? { ...clip, appearance: { ...clip.appearance, background } } : clip
      ),
    };
  else tracks[index] = { ...track, appearance: { ...track.appearance, background } };
  return { ...sequence, tracks };
}
