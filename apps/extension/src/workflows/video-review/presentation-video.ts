import { VideoSample } from 'mediabunny';
import type { PresentationPreviewWindow } from '../../features/video/review/presentation-preview';
import type { VideoExportSampleWindow } from '../../features/video/project/export/size-estimate';
import {
  iteratePresentationCandidates,
  type PresentationSequencePlan,
} from '../../features/video/review/presentation-sequence';
import type { createReviewPresentationRenderer } from './presentation-render';
import { drainOrderedExportFrames } from './ordered-export-frames';

/** Drains composed frames on the frozen sequence clock; both renderer and output remain borrowed. */
export async function renderPresentationVideo(args: {
  plan: PresentationSequencePlan;
  renderer: Pick<Awaited<ReturnType<typeof createReviewPresentationRenderer>>, 'render'>;
  output: { add(sample: VideoSample): Promise<void> };
  signal: AbortSignal;
  overlap?: boolean;
  maximumInFlightCompose?: 1 | 2;
  windows?: readonly VideoExportSampleWindow[];
  ticks?: { startTick: number; endTick: number };
  window?: PresentationPreviewWindow;
  onProgress?(fraction: number): void;
}): Promise<number> {
  let count = 0;
  const overlap = !!args.overlap && !args.windows && !args.window;
  const maximumInFlightCompose: 1 | 2 = overlap && args.maximumInFlightCompose === 2 ? 2 : 1;
  await drainOrderedExportFrames({
    items: iteratePresentationVideoFrames(args.plan, args),
    signal: args.signal,
    overlap,
    maximumInFlightCompose,
    render: ({ candidate }, renderSignal) =>
      overlap ? args.renderer.render(candidate, renderSignal) : args.renderer.render(candidate),
    consume: async ({ timestampUs, durationUs }, frame) => {
      args.signal.throwIfAborted();
      const sample = new VideoSample(frame.canvas, {
        timestamp: timestampUs / 1_000_000,
        duration: durationUs / 1_000_000,
      });
      try {
        await args.output.add(sample);
        args.signal.throwIfAborted();
        count++;
      } finally {
        sample.close();
      }
    },
    onConsumed: ({ timestampUs, durationUs }) => {
      args.onProgress?.(
        (timestampUs + durationUs) /
          (args.window ? args.window.endUs - args.window.startUs : args.plan.totalDurationUs)
      );
    },
  });
  return count;
}

/** One lazy lattice selection feeds rendering and decoder admission, including sparse probes. */
export function* iteratePresentationVideoFrames(
  plan: PresentationSequencePlan,
  selection: {
    window?: PresentationPreviewWindow | undefined;
    windows?: readonly VideoExportSampleWindow[] | undefined;
    ticks?: { startTick: number; endTick: number };
  } = {}
) {
  const frames = selection.window
    ? presentationPreviewFrames(plan, selection.window)
    : (function* () {
        for (const candidate of iteratePresentationCandidates(plan, selection.ticks))
          yield { candidate, timestampUs: candidate.timestampUs, durationUs: candidate.durationUs };
      })();
  for (const frame of frames) {
    if (
      selection.windows &&
      !selection.windows.some(
        (window) =>
          frame.candidate.timestampUs >= window.start * 1_000_000 &&
          frame.candidate.timestampUs < window.end * 1_000_000
      )
    )
      continue;
    yield frame;
  }
}

/** Validate bounded derived data against the original plan before opening any frame lease. */
export function presentationPreviewFrames(
  plan: PresentationSequencePlan,
  window: PresentationPreviewWindow
) {
  if (
    ![window.startUs, window.endUs].every(Number.isSafeInteger) ||
    window.startUs < 0 ||
    window.endUs <= window.startUs ||
    window.endUs > plan.totalDurationUs ||
    window.endUs - window.startUs > 4_000_000 ||
    !window.frames.length ||
    window.frames.length > 122
  )
    throw new Error('Invalid presentation preview window');
  let end = 0;
  let previousTick = -1;
  const frames = window.frames.map((frame) => {
    const candidate = [
      ...iteratePresentationCandidates(plan, { startTick: frame.tick, endTick: frame.tick + 1 }),
    ][0]!;
    if (
      frame.tick <= previousTick ||
      candidate.timestampUs !== frame.sequenceTimeUs ||
      candidate.durationUs !== frame.sequenceDurationUs ||
      frame.containerTimeUs !== candidate.timestampUs - window.startUs ||
      frame.containerTimeUs !== end ||
      !Number.isSafeInteger(frame.durationUs) ||
      frame.durationUs <= 0
    )
      throw new Error('Presentation preview candidate does not match the sequence');
    previousTick = frame.tick;
    end = frame.containerTimeUs + frame.durationUs;
    return { candidate, timestampUs: frame.containerTimeUs, durationUs: frame.durationUs };
  });
  if (
    end !== window.endUs - window.startUs ||
    window.frames.slice(0, -1).some((frame) => frame.durationUs < 33_333)
  )
    throw new Error('Invalid presentation preview cadence');
  return frames;
}
