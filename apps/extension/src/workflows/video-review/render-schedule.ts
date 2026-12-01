import { buildReviewTimeMap, reviewSegmentSourceTime } from '../../features/video/review/timeline';
import type { ReviewEdit } from '../../features/video/review/types';
import type { VideoExportSampleWindow } from '../../features/video/project/export/size-estimate';
type Segment = ReturnType<typeof buildReviewTimeMap>[number];

export interface ReviewFrameWindow {
  segment: Segment;
  /** Output timestamps of the window's frames, on the fps lattice. */
  timestamps: number[];
  /** Source positions sampled for each output timestamp. */
  sourceTimes: number[];
}

/** Output frame schedule over kept segments; the last frame never passes the segment end. */
export function reviewRenderFrameSchedule(
  duration: number,
  edits: readonly ReviewEdit[],
  fps: number,
  ranges?: readonly VideoExportSampleWindow[]
): ReviewFrameWindow[] {
  if (!Number.isFinite(fps) || fps <= 0) throw new Error('Render frame rate is invalid.');
  return buildReviewTimeMap(duration, edits)
    .filter((part) => part.kind !== 'cut')
    .flatMap((segment) =>
      (ranges ?? [{ start: segment.resultStart, end: segment.resultEnd }]).flatMap((range) => {
        // A sparse probe shares one output clock, even when edits split a sample window.
        const origin = ranges ? 0 : segment.resultStart;
        const start = Math.max(range.start, segment.resultStart);
        const startFrame = Math.ceil((start - origin) * fps - 1e-9);
        const end = Math.min(range.end, segment.resultEnd);
        const count = Math.max(0, Math.ceil((end - origin) * fps - 1e-9) - startFrame);
        if (!count) return [];
        return [
          {
            segment,
            timestamps: Array.from({ length: count }, (_, k) => origin + (startFrame + k) / fps),
            sourceTimes: Array.from({ length: count }, (_, k) =>
              reviewSegmentSourceTime(segment, origin + (startFrame + k) / fps)
            ),
          },
        ];
      })
    );
}
