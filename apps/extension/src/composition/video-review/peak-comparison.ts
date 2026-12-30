import { CANONICAL_AUDIO_RATE as rate } from '../../features/video/audio/effects/source';
import {
  createReviewMixMeter,
  type ReviewMixMeasurement,
} from '../../features/video/audio/loudness';
import {
  applyReviewPeakEnvelope,
  reviewPeakEnvelope,
  reviewPeakLimits,
  type ReviewPeakDip,
} from '../../features/video/audio/peak-reduction';
import { renderReviewMixWindow } from '../../workflows/video-review/export-lifecycle';
import { reviewPeakClock } from '../../workflows/video-review/mix-peaks';
import { reviewPeakSignal } from '../../workflows/video-review/mix-cache';
import type { MixSource } from './use-project-sound';

/** Convert a publication measurement to editor coordinates once, before choosing any edits. */
export function peakChoices(source: MixSource, report: ReviewMixMeasurement, duration: number) {
  const { snapshot, document } = source.snapshot;
  const ui = snapshot.workspace.advanced.ui;
  const clock = reviewPeakClock(document, ui);
  const first = Math.round(report.mainStart * rate);
  const length = Math.round(report.mainDuration * rate);
  const gaps =
    ui.mode === 'advanced'
      ? document.sequence?.structure?.scenes.filter((scene) => scene.excluded)
      : undefined;
  const choices = [];
  for (const { time, dips } of report.peaks ?? []) {
    const start = dips[0]!.start - first;
    const end = dips.at(-1)!.end - first;
    if (start < 0 || end > length) continue;
    const left = Math.max(0, start - reviewPeakLimits.attack);
    const right = Math.min(length, end + reviewPeakLimits.release) - 1;
    // Keep an entire click on one side of a cut. Do not audition excluded audio.
    if (clock.toEditor(right) - clock.toEditor(left) !== right - left) continue;
    const at = clock.toEditor(Math.round(time * rate) - first) / rate;
    if (at >= duration) continue;
    const window = {
      start: Math.max(0, at - 1),
      end: Math.min(duration, (clock.toEditor(length - 1) + 1) / rate, at + 1.4),
    };
    for (const gap of gaps ?? []) {
      if (gap.end <= at) window.start = Math.max(window.start, gap.end);
      if (gap.start > at) window.end = Math.min(window.end, gap.start);
    }
    const offset = clock.toEditor(start) - start - first;
    choices.push({
      time,
      window,
      db: Math.max(...dips.map((dip) => dip.db)),
      dips: dips.map((dip) => ({ start: dip.start + offset, end: dip.end + offset, db: dip.db })),
    });
  }
  return choices;
}

export type PeakChoice = ReturnType<typeof peakChoices>[number];

export function peakTrial(source: MixSource, selected: PeakChoice[]) {
  const { document, snapshot } = source.snapshot;
  const content = document.advancedContent;
  const peakReduction = {
    signal: reviewPeakSignal(document, snapshot.workspace.advanced.ui),
    count: selected.length,
    dips: selected.flatMap((choice) => choice.dips),
  };
  return {
    ...document,
    advancedContent: { ...content, audio: { ...content.audio, peakReduction } },
  };
}

export async function readPeakSample(source: MixSource, choice: PeakChoice, signal: AbortSignal) {
  const { index, resource, renderSettings, snapshot } = source;
  if (!index) throw new Error('Review audio is unavailable.');
  const buffer = await renderReviewMixWindow({
    ...snapshot,
    resource,
    index,
    renderSettings,
    signal,
    window: choice.window,
    indexAssetId: resource.sequenceSource?.assetId,
  });
  signal.throwIfAborted();
  return { buffer, start: Math.round(choice.window.start * rate) };
}

function peak(buffer: AudioBuffer) {
  const meter = createReviewMixMeter();
  meter.push(Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i)));
  return meter.finish().truePeak ?? -Infinity;
}

/** Preserve identical speech outside a correction and reserve the same headroom for both versions. */
export function peakAudition(
  { buffer, start }: Awaited<ReturnType<typeof readPeakSample>>,
  dips: ReviewPeakDip[],
  beforeDb = 0,
  afterDb = 0
) {
  const { numberOfChannels, length, sampleRate } = buffer;
  const corrected = new AudioBuffer({ numberOfChannels, length, sampleRate });
  const envelope = reviewPeakEnvelope(dips);
  for (let channel = 0; channel < numberOfChannels; channel++) {
    const plane = corrected.getChannelData(channel);
    plane.set(buffer.getChannelData(channel));
    applyReviewPeakEnvelope(plane, start, envelope);
  }
  const reserve = Math.max(0, 1.001 + Math.max(peak(buffer) + beforeDb, peak(corrected) + afterDb));
  return {
    before: { buffer, volume: 10 ** ((beforeDb - reserve) / 20) },
    after: { buffer: corrected, volume: 10 ** ((afterDb - reserve) / 20) },
    raw: undefined,
    peak: false,
  };
}
