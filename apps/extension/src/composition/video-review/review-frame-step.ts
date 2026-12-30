import { resolveQuickEditEffectiveEdits } from '../../features/video/review/advanced/effective';
import { previousInstant } from '../../features/video/review/montage/clock';
import {
  buildReviewTimeMap,
  reviewSegmentAtResult,
  reviewSegmentResultTime,
  reviewSegmentSourceTime,
} from '../../features/video/review/timeline';
import type { ReviewSequenceExecution } from '../../workflows/video-review/sequence-frames';
import type { ReviewCommandContext } from './command-context';
import { openInsertFrames } from './insert-frame-step';

type Direction = -1 | 1;
type Reader = Awaited<ReturnType<typeof openInsertFrames>>;

/** One metadata reader for the active physical source, including repeated clip occurrences. */
export function createFrameReader() {
  let active: { id: string; abort: AbortController; reader: Promise<Reader> } | undefined;
  function close() {
    active?.abort.abort();
    active = undefined;
  }
  return {
    close,
    read(context: ReviewCommandContext, execution?: ReviewSequenceExecution, id = '') {
      if (active?.id === id) return active.reader;
      close();
      const abort = new AbortController();
      const { signal } = abort;
      const reader = execution
        ? execution.media.read(id, signal).then(({ file }) => openInsertFrames(file, signal))
        : openInsertFrames(context.scope.resource, signal);
      active = { id, abort, reader };
      return reader;
    },
  };
}

function compositionStep(time: number, direction: Direction, fps: number) {
  const frame = time * fps;
  const index = direction > 0 ? Math.floor(frame + 1e-9) + 1 : Math.ceil(frame - 1e-9) - 1;
  return index / fps;
}

/** Step on the accepted result clock. Sample the outgoing side when crossing a cut in reverse. */
export async function stepReviewFrame(
  context: ReviewCommandContext,
  execution: ReviewSequenceExecution | undefined,
  time: number,
  direction: Direction,
  fps: number,
  reader: ReturnType<typeof createFrameReader>
) {
  const edits = resolveQuickEditEffectiveEdits(context.document.edits, context.advanced.ui.mode);
  const segments = execution ? [] : buildReviewTimeMap(context.scope.sourceDuration, edits);
  const duration = execution?.projection.duration ?? segments.at(-1)?.resultEnd ?? 0;
  if (direction < 0 && time <= 0) return 0;
  if (direction > 0 && time >= duration) return duration;
  const probe = direction < 0 ? previousInstant(Math.min(duration, time)) : time;
  const layers = execution?.projection.frameAt(probe).layers;
  const layer = layers?.length === 1 ? layers[0] : undefined;
  const part = layer?.segment ?? reviewSegmentAtResult(segments, probe);
  const grid = compositionStep(time, direction, fps);
  if (!part || layer?.join || layer?.clip.still || part.kind === 'freeze') {
    return Math.max(part?.resultStart ?? 0, Math.min(part?.resultEnd ?? duration, grid));
  }
  const offset = layer?.clip.syncOffset ?? 0;
  const start = part.sourceStart - offset;
  const end = part.sourceEnd - offset;
  const sourceTime = reviewSegmentSourceTime(part, Math.min(time, part.resultEnd)) - offset;
  const step = await reader.read(context, execution, layer?.source.id);
  // Undo the floating point round trip through speed and placement before looking up a packet.
  const at = time >= part.resultEnd ? end : Math.min(previousInstant(end), sourceTime + 1e-9);
  const next = await step(at, direction, end, start);
  if (next >= end) return part.resultEnd;
  if (next <= start) return part.resultStart;
  const logical = Math.max(part.sourceStart, Math.min(part.sourceEnd, next + offset));
  return Math.min(part.resultEnd, reviewSegmentResultTime(part, logical));
}
