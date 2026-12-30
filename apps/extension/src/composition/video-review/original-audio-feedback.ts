import { translate } from '../../platform/i18n';
export type OriginalAudioFeedback = 'too-short' | 'overlap' | 'cut' | 'limit';

/** A rejected audio gesture has no unresolved project action. */
export function reviewOriginalAudioFeedbackMessage(feedback: OriginalAudioFeedback): string {
  const keys = {
    'too-short': 'gallery.videoReview.originalAudioTooShort',
    overlap: 'gallery.videoReview.originalAudioOverlap',
    cut: 'gallery.videoReview.originalAudioCut',
    limit: 'gallery.videoReview.originalAudioLimit',
  } as const;
  return translate(keys[feedback]);
}
