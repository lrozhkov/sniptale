import {
  createReviewMixMeter,
  createReviewPeakComparison,
} from '../../features/video/audio/loudness';
import type { ReviewDocument } from '../../features/video/review/types';
import type { ReviewSpeechEnhancement } from '../../features/video/review/speech-enhancement';
import type { ReviewMaster } from '../../workflows/video-review/audio-master';
import type { ReviewMediaIndex } from '../../workflows/video-review/media-index';
import {
  speechAuditionDocument,
  type SpeechAnalysis,
  type SpeechScope,
  type SpeechWindow,
} from '../../workflows/video-review/speech-enhancement';
import {
  measureReviewMix,
  renderReviewMixWindow,
} from '../../workflows/video-review/export-lifecycle';

export type SpeechMedia = Parameters<typeof renderReviewMixWindow>[0]['resource'];
export type SpeechVariant = 'before' | 'after' | 'raw';

export interface SpeechDraft {
  analysis: SpeechAnalysis;
  snapshot: Parameters<typeof renderReviewMixWindow>[0]['snapshot'];
  document: ReviewDocument;
  scope: SpeechScope;
  index: ReviewMediaIndex;
}

function channels(buffer: AudioBuffer) {
  return Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
}

function measured(buffer: AudioBuffer) {
  const meter = createReviewMixMeter();
  const planes = channels(buffer);
  meter.push(planes);
  const report = meter.finish();
  if (report.loudness !== null) return { buffer, report, level: report.loudness };
  // No integrated reading is possible below 400 ms. Match only the audition by its overall RMS.
  let power = 0;
  for (const plane of planes) for (const value of plane) power += value * value;
  const level = power ? 10 * Math.log10(power / (buffer.length * buffer.numberOfChannels)) : null;
  return { buffer, report, level };
}

export type SpeechAudition = Awaited<ReturnType<typeof prepareAudition>>;

function worsensPeak(after: number | null, before: number | null) {
  return after !== null && after >= 0 && (before === null || before < 0 || after > before);
}

/** Check the whole changed interval, independently of the excerpt or temporary isolation. */
export async function checkSpeechMix(
  resource: SpeechMedia,
  draft: SpeechDraft,
  edits: ReviewSpeechEnhancement[],
  result: SpeechWindow,
  signal: AbortSignal,
  onProgress: (progress: number) => void
) {
  const { snapshot, index, document, scope } = draft;
  const proposal = speechAuditionDocument(document, scope, edits, false, false);
  const scan = (after: boolean) =>
    measureReviewMix({
      resource,
      snapshot,
      index,
      signal,
      audioOnly: true,
      indexAssetId: resource.sequenceSource?.assetId,
      selection: { kind: 'range', ...result, result },
      document: after ? proposal : document,
      onProgress: (value) => {
        if (!signal.aborted) onProgress(Math.round(after ? 55 * value : 55 + 20 * value));
      },
    });
  const after = await scan(true);
  signal.throwIfAborted();
  if (after.truePeak === null) throw new Error('Empty speech mix.');
  if (after.truePeak < 0) return;
  const before = await scan(false);
  signal.throwIfAborted();
  if (worsensPeak(after.truePeak, before.truePeak)) {
    return (after.fragmentOffset ?? result.start) + (after.peakTime ?? 0);
  }

  // Both outputs already overload. Compare aligned, bounded windows without retaining the project PCM.
  const compare = createReviewPeakComparison();
  const start = after.fragmentOffset ?? result.start;
  const frames = Math.round(after.mainDuration * 48_000);
  const step = 20 * 48_000;
  for (let frame = 0; frame < frames; frame += step) {
    const until = Math.min(frame + step, frames);
    const window = {
      start: start + frame / 48_000,
      end: start + Math.min(after.mainDuration, until / 48_000),
    };
    const render = (source: ReviewDocument) =>
      renderReviewMixWindow({
        resource,
        snapshot,
        index,
        signal,
        window,
        indexAssetId: resource.sequenceSource?.assetId,
        document: source,
      });
    const prior = await render(document);
    signal.throwIfAborted();
    const next = await render(proposal);
    signal.throwIfAborted();
    const time = compare(channels(prior), channels(next), until === frames);
    if (time !== undefined) return start + time;
    onProgress(Math.round(75 + (25 * until) / frames));
  }
}

export async function prepareAudition(
  resource: SpeechMedia,
  draft: SpeechDraft,
  edits: ReviewSpeechEnhancement[],
  window: SpeechWindow,
  solo: boolean,
  raw: boolean,
  signal: AbortSignal
) {
  const { snapshot, index, document, scope } = draft;
  const render = async (proposal: ReviewSpeechEnhancement[] | undefined, unprocessed: boolean) => {
    const buffer = await renderReviewMixWindow({
      resource,
      snapshot,
      index,
      signal,
      window,
      indexAssetId: resource.sequenceSource?.assetId,
      document: speechAuditionDocument(
        document,
        scope,
        proposal,
        solo,
        unprocessed,
        snapshot.workspace.advanced.ui.mode
      ),
    });
    signal.throwIfAborted();
    return measured(buffer);
  };
  const before = await render(document.advancedContent.audio.speechEnhancement, false);
  const after = await render(edits, false);
  const original = raw ? await render(undefined, true) : undefined;
  const peak =
    !solo &&
    after.report.truePeak !== null &&
    after.report.truePeak >= 0 &&
    (worsensPeak(after.report.truePeak, before.report.truePeak) ||
      createReviewPeakComparison()(channels(before.buffer), channels(after.buffer)) !== undefined);
  const samples = original ? [before, after, original] : [before, after];
  const target = Math.min(
    ...samples.map(
      ({ report, level }) => (level ?? Infinity) - Math.max(0, (report.truePeak ?? -1) + 1)
    )
  );
  if (!Number.isFinite(target)) throw new Error('Empty speech comparison.');
  const atLevel = ({ buffer, level }: ReturnType<typeof measured>) => ({
    buffer,
    volume: level === null ? 0 : 10 ** (Math.min(0, target - level) / 20),
  });
  return {
    before: atLevel(before),
    after: atLevel(after),
    raw: original && atLevel(original),
    peak,
  };
}

export function startComparison(
  data: SpeechAudition,
  variant: SpeechVariant,
  ended: () => void,
  master: ReviewMaster | undefined
) {
  let audition: ReturnType<NonNullable<typeof master>['audition']> | undefined;
  const context = new AudioContext({ sampleRate: 48000 });
  const nodes = new Map<
    SpeechVariant,
    { source: AudioBufferSourceNode; gain: GainNode; level: number }
  >();
  let released = false;
  function stop() {
    if (released) return;
    released = true;
    for (const { source, gain } of nodes.values()) {
      source.onended = null;
      source.disconnect();
      gain.disconnect();
    }
    audition?.dispose();
    void context.close().catch(() => undefined);
  }
  async function start() {
    audition = master?.audition(context);
    await Promise.all([context.resume(), audition?.prepare()]);
    if (released) return;
    const when = context.currentTime + 0.02;
    for (const key of ['before', 'after', 'raw'] as const) {
      const sample = data[key];
      if (!sample) continue;
      const source = context.createBufferSource();
      const gain = context.createGain();
      nodes.set(key, { source, gain, level: sample.volume });
      source.buffer = sample.buffer;
      gain.gain.value = key === variant ? sample.volume : 0;
      source.connect(gain);
      gain.connect(context.destination);
      if (audition) gain.connect(audition.input);
      if (key === 'before') source.onended = ended;
      source.start(when);
    }
  }
  return {
    stop,
    start,
    select(next: SpeechVariant) {
      variant = next;
      for (const [key, { gain, level }] of nodes)
        gain.gain.setTargetAtTime(next === key ? level : 0, context.currentTime, 0.008);
    },
  };
}
