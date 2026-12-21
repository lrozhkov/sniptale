import { buildReviewKeptRuns, reviewAnchoredCueWindows, reviewCueWindow } from './cue-window';
import { reviewMarkerVisualAnchor } from './interaction-timeline';
import type { ReviewTelemetryMarker } from './telemetry';
import type { ReviewTimeSegment } from './timeline';
import type { ReviewKeyAnimation, ReviewKeyStyle } from '../project/action-feedback/key-animation';

export function isReviewKey(marker: ReviewTelemetryMarker): boolean {
  return (
    marker.ref.kind === 'action' && ['KEY', 'KEY_HOLD', 'KEY_MODIFIERS'].includes(marker.eventType)
  );
}
export interface ReviewKeyCue {
  label: string;
  settings: ReviewKeyStyle;
  start: number;
  end: number;
}
/** Fixed viewport captions use result time, with cuts bounding their authored lifetime. */
export function scheduleReviewKeys(
  markers: readonly ReviewTelemetryMarker[],
  settings: readonly ReviewKeyAnimation[],
  segments: readonly ReviewTimeSegment[]
): ReviewKeyCue[] {
  const styles = new Map(settings.map((item) => [item.id, item]));
  let keptRuns: ReturnType<typeof buildReviewKeptRuns> | undefined;
  return markers.flatMap((marker) => {
    const style = isReviewKey(marker) ? styles.get(marker.ref.id) : undefined;
    if (!style?.enabled || !marker.target || marker.sequenceEvent?.excluded) return [];
    const visualAnchor = reviewMarkerVisualAnchor(marker);
    if (visualAnchor) {
      keptRuns ??= buildReviewKeptRuns(segments);
      return reviewAnchoredCueWindows(
        segments,
        visualAnchor,
        style.offset,
        style.before,
        style.after,
        keptRuns
      ).map(({ start, end }) => ({ label: marker.target!, settings: style, start, end }));
    }
    const window = reviewCueWindow(
      segments,
      marker.start,
      style.offset,
      style.before,
      style.after,
      marker.timeDomain
    );
    if (!window) return [];
    const start = Math.max(window.start, marker.sequenceEvent?.start ?? window.start);
    const end = Math.min(window.end, marker.sequenceEvent?.end ?? window.end);
    return end > start ? [{ label: marker.target, settings: style, start, end }] : [];
  });
}
