import { screenSequence, moveWebcamWindow } from '../../features/video/review/montage/webcam';
import {
  compositionOf,
  compositionTracks,
  compositionTrack,
  updateCompositionPosition,
} from '../../features/video/review/montage/composition';
import { overrideAppearance } from '../../features/video/review/montage/appearance';
import { trackClock } from '../../features/video/review/montage/clock';
import type { ClipFraming, ReviewSequence } from '../../features/video/review/montage/model';
import type { QuickEditSourceStyle } from '../../features/video/review/advanced/types';
import type { SequenceStyle, SequenceTrack } from '../../features/video/review/montage/model';
import type { SequenceCommand } from '../../features/video/review/montage/commands';
import { sameReviewValue } from '../../features/video/review/history-value';

/** The Review range controls work on the result clock. No file-time anchors are persisted. */
export function styleItems(track: SequenceTrack): QuickEditSourceStyle[] {
  return track.styles.map(({ id, start, end, appearance, enter, exit }) => {
    const { windowHeader, sourceFilters } = appearance;
    const inherit = {
      background: true as const,
      ...(windowHeader === undefined ? { windowHeader: true as const } : {}),
      ...(sourceFilters === undefined ? { sourceFilters: true as const } : {}),
    };
    return {
      id,
      start,
      end,
      visualAnchor: [{ start, end, offset: 0, rate: 1 }],
      ...(Object.keys(inherit).length ? { inherit } : {}),
      ...(windowHeader ? { windowHeader } : {}),
      ...(sourceFilters ? { sourceFilters } : {}),
      ...(enter ? { enter } : {}),
      ...(exit ? { exit } : {}),
    };
  });
}

export function timelineStyle(item: QuickEditSourceStyle, previous?: SequenceStyle): SequenceStyle {
  const { id, start, end, inherit, windowHeader, sourceFilters, enter, exit } = item;
  return {
    id,
    start,
    end,
    ...(previous?.binding ? { binding: previous.binding } : {}),
    appearance: {
      ...(previous?.appearance.background ? { background: previous.appearance.background } : {}),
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
  return {
    ...overrideAppearance(track.appearance, clip?.appearance),
    background: { enabled: false as const },
  };
}

export type WindowPreview = {
  basis?: ReviewSequence;
  track: SequenceTrack;
  keyId?: string;
  placement: SequenceTrack['position']['placement'];
};

export type SequencePaintPreview =
  | WindowPreview
  | { basis: ReviewSequence; canvasLayout: true }
  | { track: SequenceTrack; clipId: string; framing: ClipFraming | null };

/** Preview is discarded if the committed track changes. No gesture data enters project history. */
export function previewSequencePaint(
  sequence: ReviewSequence,
  preview: SequencePaintPreview | undefined
) {
  if (!preview) return sequence;
  if ('canvasLayout' in preview)
    return sameReviewValue(sequence, preview.basis)
      ? { ...sequence, canvasLayout: true as const }
      : sequence;
  const { track } = preview;
  if ('clipId' in preview) {
    const index = sequence.tracks.findIndex((item) => item.id === track.id);
    if (index < 0 || !sameReviewValue(sequence.tracks[index], track)) return sequence;
    const tracks = sequence.tracks.slice();
    const clips = track.clips.map((clip) => {
      if (clip.id !== preview.clipId) return clip;
      const next = { ...clip };
      if (preview.framing) next.framing = preview.framing;
      else delete next.framing;
      return next;
    });
    tracks[index] = { ...track, clips };
    return { ...sequence, tracks };
  }
  const screens = preview.basis && !track.webcam?.enabled ? screenSequence(sequence) : sequence;
  const participants =
    preview.basis && !track.webcam?.enabled ? compositionTracks(screens) : sequence.tracks;
  const index = participants.findIndex(
    (item) => item === track || (item.id === track.id && sameReviewValue(item, track))
  );
  if (index < 0) return sequence;
  const tracks = sequence.tracks.slice();
  const { placement, keyId } = preview;
  if (track.webcam?.enabled) {
    if (preview.basis && !sameReviewValue(preview.basis, sequence)) return sequence;
    tracks[index] = { ...track, webcam: moveWebcamWindow(track.webcam, keyId, placement) };
    return { ...sequence, tracks };
  }
  if (preview.basis) {
    const expanded = { ...screens, tracks: participants };
    if (!sameReviewValue(preview.basis, expanded) && !sameReviewValue(preview.basis, screens))
      return sequence;
    const view = compositionTrack(compositionOf(screens), track);
    const current = keyId ? view.positions.find((item) => item.id === keyId) : view.position;
    if (current?.layout.kind !== 'window') return sequence;
    return {
      ...sequence,
      composition: updateCompositionPosition(expanded, track.id, { ...current, placement }),
    };
  }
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
