import { CANONICAL_AUDIO_RATE } from '../../features/video/audio/effects/source';
import { reviewPeakLimits, type ReviewPeakDip } from '../../features/video/audio/peak-reduction';
import type { QuickEditAdvancedState } from '../../features/video/review/advanced/types';
import type { ReviewDocument } from '../../features/video/review/types';
import { activeReviewPeakDips } from './mix-cache';

type PlaybackUi = QuickEditAdvancedState['ui'];

/** Map 48 kHz frames between the editor and full main output, excluding bookends. */
export function reviewPeakClock(document: ReviewDocument, ui: PlaybackUi) {
  const scenes = ui.mode === 'advanced' ? document.sequence?.structure?.scenes : undefined;
  const gaps = (scenes ?? [])
    .filter((scene) => scene.excluded)
    .map((scene) => ({
      start: Math.round(scene.start * CANONICAL_AUDIO_RATE),
      end: Math.round(scene.end * CANONICAL_AUDIO_RATE),
    }));
  return {
    toEditor(frame: number) {
      for (const gap of gaps) {
        if (frame < gap.start) break;
        frame += gap.end - gap.start;
      }
      return frame;
    },
    toOutput(frame: number) {
      let skipped = 0;
      for (const gap of gaps) {
        if (frame < gap.start) break;
        if (frame < gap.end) return undefined;
        skipped += gap.end - gap.start;
      }
      return frame - skipped;
    },
  };
}

/** Resolve the signal before deleting excluded scenes or trimming the editor document. */
export function reviewOutputPeakDips(
  document: ReviewDocument,
  ui: PlaybackUi,
  selection: boolean
): readonly ReviewPeakDip[] | undefined {
  const dips = activeReviewPeakDips(document, ui);
  if (!dips || selection) return dips;
  const clock = reviewPeakClock(document, ui);
  const projected = dips.flatMap((dip) => {
    const start = clock.toOutput(dip.start);
    const width = dip.end - dip.start;
    if (start === undefined || clock.toOutput(dip.end - 1) !== start + width - 1) return [];
    return [{ ...dip, start, end: start + width }];
  });
  return projected.length ? projected : undefined;
}

/** An excerpt can still copy audio when every attenuation lies outside it. */
export function reviewPeakDipsInRange(
  dips: readonly ReviewPeakDip[] | undefined,
  range: { start: number; end: number } | undefined
) {
  if (!range || !dips) return dips;
  const start = Math.round(range.start * CANONICAL_AUDIO_RATE);
  const end = start + Math.round((range.end - range.start) * CANONICAL_AUDIO_RATE);
  const retained = dips.filter(
    (dip) => dip.end + reviewPeakLimits.release > start && dip.start - reviewPeakLimits.attack < end
  );
  return retained.length ? retained : undefined;
}

/** Preserve the phase of an attack, plateau or release already in progress at the trim. */
export function shiftReviewPeakDips(dips: readonly ReviewPeakDip[], fragmentOffset: number) {
  const offset = Math.round(fragmentOffset * CANONICAL_AUDIO_RATE);
  if (!offset) return dips;
  return dips.map(({ start, end, db }) => ({ start: start - offset, end: end - offset, db }));
}
