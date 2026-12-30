import type {
  EditingPreviewResource,
  EditingRequest,
} from '@sniptale/runtime-contracts/video/editing';
import { withAgentSource, type AgentMediaContext } from './agent-media';
import { QuickEditExportUnavailable } from '../../workflows/video-review/export-unavailable';
import { createReviewExportDiagnostics } from '../../workflows/video-review/export-diagnostics';
import {
  exportReviewedVideo,
  measureReviewMix,
} from '../../workflows/video-review/export-lifecycle';
import { probeReviewVideo } from '../../workflows/video-review/freeze-frame';
import { activeReviewPeakDips, createReviewMixCache } from '../../workflows/video-review/mix-cache';
import type { ReviewSequenceMediaView } from '../../workflows/video-review/sequence-media';
import { prepareSequenceExecution } from '../../workflows/video-review/sequence-frames';
import { extractReviewSpeechWav } from '../../workflows/video-review/speech-audio';
import type { ReviewMixMeasurement } from '../../features/video/audio/loudness';
import type { ReviewOperation } from '../../features/video/review/types';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { resolveQuickEditEffectiveEdits } from '../../features/video/review/advanced/effective';
import { effectiveSequence } from '../../features/video/review/montage/output';
import { sequenceDuration } from '../../features/video/review/montage/clock';
import { isSequenceVideo } from '../../features/video/review/source-identity';
import { peakChoices, peakTrial } from '../../composition/video-review/peak-comparison';
import {
  createFrameReader,
  stepReviewFrame,
} from '../../composition/video-review/review-frame-step';
import type { LoadedReview } from '../../composition/video-review/use-session';
type Request = Extract<EditingRequest, { type: 'preview.range' }>;
type RenderSheet = (
  context: AgentMediaContext,
  times: number[],
  signal: AbortSignal,
  range: { start: number; end: number }
) => Promise<{ frames: { png: string; times?: number[] }[] }>;
type Verification = Awaited<ReturnType<typeof probeReviewVideo>>;
type PreviewJob = {
  jobId: string;
  version: string;
  state: 'running' | 'ready' | 'cancelled' | 'failed';
  progress: number;
  preview?: EditingPreviewResource;
  verification?: Verification;
  error?: string;
};

function resultClock(resource: LoadedReview) {
  const { snapshot, document } = resource.session.getSnapshot();
  const { workspace } = snapshot;
  const { mode } = workspace.advanced.ui;
  const sequence = document.sequence && effectiveSequence(document.sequence, mode);
  const duration = sequence
    ? sequenceDuration(sequence, document.advancedContent.audio)
    : (buildReviewTimeMap(
        workspace.source.duration,
        resolveQuickEditEffectiveEdits(document.edits, mode)
      ).at(-1)?.resultEnd ?? 0);
  return { snapshot, document, sequence, duration };
}

type MixRange = Extract<EditingRequest, { type: 'audio.measure' }>['range'];

function mixSource({ resource, exporter }: AgentMediaContext, range?: MixRange) {
  const { snapshot, document, sequence, duration } = resultClock(resource);
  if (range && !(range.start >= 0 && range.end > range.start && range.end <= duration))
    throw Error('invalid-range');
  if (sequence && !resource.sequenceMedia) throw Error('source-unavailable');
  const index = exporter.index?.physical ?? exporter.index;
  if (!index) throw Error('indexing');
  return {
    resource,
    snapshot: { snapshot, document },
    duration,
    index,
    renderSettings: exporter.renderSettings,
    cache: exporter.mixCache ?? createReviewMixCache(),
  };
}

type MixSource = ReturnType<typeof mixSource>;

async function measureMix(source: MixSource, signal: AbortSignal, range?: MixRange) {
  signal.throwIfAborted();
  const { resource, snapshot, index, renderSettings, cache } = source;
  try {
    const report = await measureReviewMix({
      resource,
      ...snapshot,
      index,
      indexAssetId: resource.sequenceSource?.assetId,
      renderSettings,
      mixCache: cache,
      signal,
      ...(range
        ? {
            selection: { kind: 'range', start: range.start, end: range.end, result: range },
            audioOnly: true,
          }
        : {}),
    });
    signal.throwIfAborted();
    return report;
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof QuickEditExportUnavailable && error.reasons[0])
      throw Error(error.reasons[0], { cause: error });
    throw Error('audio-measurement-failed', { cause: error });
  }
}

function measuredPeaks(source: MixSource, report: ReviewMixMeasurement) {
  const { document, snapshot } = source.snapshot;
  const applied = document.advancedContent.audio.peakReduction;
  const active = !!activeReviewPeakDips(document, snapshot.workspace.advanced.ui);
  const limited = report.limited || (report.truePeak ?? -1) >= 0;
  const choices =
    limited && !active && !report.peakOverflow ? peakChoices(source, report, source.duration) : [];
  return { choices, applied, active };
}

/** Project reports include the bookends. A range uses exact main-result sample boundaries. */
export async function measureAgentMix(
  context: AgentMediaContext,
  range: MixRange,
  signal: AbortSignal
) {
  const source = mixSource(context, range);
  const report = await measureMix(source, signal, range);
  const { peaks, ...levels } = report;
  const { choices, applied, active } = measuredPeaks(source, report);
  return {
    ...levels,
    ...(!range &&
      peaks && { choices: choices.map(({ time, db, window }) => ({ time, db, window })) }),
    ...(applied && { peakCount: applied.count, peakActive: active }),
  };
}

/** Only the current full-output measurement can supply reduction envelopes. */
export async function planAgentPeaks(
  context: AgentMediaContext,
  request: Extract<EditingRequest, { type: 'audio.peaks' }>,
  signal: AbortSignal
): Promise<ReviewOperation> {
  signal.throwIfAborted();
  const before = context.resource.session.getSnapshot().document.advancedContent;
  const { peakReduction, ...audio } = before.audio;
  let after = { ...before, audio };
  if (request.action === 'remove') {
    if (request.indices) throw Error('invalid-request');
    if (!peakReduction) throw Error('no-change');
  } else {
    const indices = new Set(request.indices);
    if (!indices.size || indices.size !== request.indices?.length) throw Error('invalid-request');
    const source = mixSource(context);
    const report = await measureMix(source, signal);
    const { choices } = measuredPeaks(source, report);
    if (!choices.length) throw Error('peaks-unavailable');
    const selected = choices.filter((_, index) => indices.has(index));
    if (selected.length !== indices.size) throw Error('invalid-peak');
    const document = peakTrial(source, selected);
    const trial = await measureMix(
      {
        ...source,
        snapshot: { ...source.snapshot, document },
        cache: createReviewMixCache(),
      },
      signal
    );
    if (trial.truePeak === null) throw Error('audio-measurement-failed');
    if (trial.truePeak >= 0 && trial.truePeak > (report.truePeak ?? -Infinity))
      throw Error('peak-regression');
    after = document.advancedContent;
  }
  return { id: crypto.randomUUID(), at: Date.now(), target: 'advancedContent', before, after };
}

/** Read adjacent timestamps on the editor's result clock without changing the playhead. */
export async function stepAgentFrame(
  { resource, exporter }: AgentMediaContext,
  time: number,
  direction: -1 | 1,
  signal: AbortSignal
): Promise<number> {
  signal.throwIfAborted();
  const { snapshot, document, sequence, duration } = resultClock(resource);
  if (!(time >= 0 && time <= duration)) throw Error('invalid-range');
  if (sequence && !resource.sequenceMedia) throw Error('source-unavailable');
  const { workspace } = snapshot;
  const { ui } = workspace.advanced;
  const reader = createFrameReader();
  signal.addEventListener('abort', reader.close, { once: true });
  let view: ReviewSequenceMediaView | undefined;
  try {
    view = sequence && resource.sequenceMedia?.bind(sequence, signal);
    const execution =
      sequence && view
        ? prepareSequenceExecution(
            sequence,
            workspace.source,
            view,
            document.advancedContent,
            workspace.effectSnapshots,
            ui
          )
        : undefined;
    const next = await stepReviewFrame(
      {
        document,
        advanced: { ...document.advancedContent, ui },
        scope: {
          session: resource.session,
          sourceAssetId: resource.sequenceSource?.assetId ?? workspace.sourceAssetId,
          resource: resource.file,
          sourceUrl: resource.url,
          sourceDuration: workspace.source.duration,
        },
        position: { epoch: 0, mapRevision: 0, resultTime: time, source: null, media: null },
        selection: { kind: 'none' },
        timelineSelection: { kind: 'point', time },
        playbackRange: null,
      },
      execution,
      time,
      direction,
      exporter.renderSettings.frameRate || exporter.index?.frameRate || 30,
      reader
    );
    signal.throwIfAborted();
    return next;
  } catch (error) {
    signal.throwIfAborted();
    throw Error('frame-unavailable', { cause: error });
  } finally {
    signal.removeEventListener('abort', reader.close);
    reader.close();
    view?.release();
  }
}

// extractReviewSpeechWav owns this fixed mono PCM layout. Read its rate from the WAV header.
async function measure(wav: Blob, { levels, start }: Request) {
  const bytes = await wav.arrayBuffer();
  const pcm = new Int16Array(bytes, 44);
  const rate = new DataView(bytes).getUint32(24, true);
  if (!pcm.length || !rate) throw Error('audio-decode');
  const step = 0.25;
  const size = levels ? Math.max(1, Math.round(step * rate)) : pcm.length;
  const windows: { peak: number; rms: number }[] = [];
  let peak = 0;
  let peakAt = null;
  let sum = 0;
  for (let first = 0; first < pcm.length; first += size) {
    const end = Math.min(first + size, pcm.length);
    let localPeak = 0;
    let energy = 0;
    for (let i = first; i < end; i++) {
      const amplitude = Math.abs(pcm[i]! / 32768);
      energy += amplitude * amplitude;
      if (amplitude <= localPeak) continue;
      localPeak = amplitude;
      if (amplitude > peak) {
        peak = amplitude;
        peakAt = start + i / rate;
      }
    }
    sum += energy;
    if (levels)
      windows.push({
        peak: Number(localPeak.toPrecision(5)),
        rms: Number(Math.sqrt(energy / (end - first)).toPrecision(5)),
      });
  }
  return {
    peak,
    rms: Math.sqrt(sum / pcm.length),
    ...(levels ? { levels: { step, peakAt, windows } } : {}),
  };
}

async function originalAudio(
  { resource, exporter }: AgentMediaContext,
  request: Request,
  signal: AbortSignal
) {
  const { start, end } = request;
  if (!exporter.index) throw Error('indexing');
  if (!exporter.index.audioCodec) throw Error('missing-audio');
  if ('url' in resource.file) throw Error('source-unavailable');
  const blob = await extractReviewSpeechWav(resource.file, start, end, signal).catch((error) => {
    signal.throwIfAborted();
    throw Error('audio-decode', { cause: error });
  });
  signal.throwIfAborted();
  return { blob, mimeType: 'audio/wav' as const, times: [], mix: await measure(blob, request) };
}

async function render(
  context: AgentMediaContext,
  request: Request,
  signal: AbortSignal,
  job: PreviewJob,
  sheet: RenderSheet
) {
  const { start, end, mode } = request;
  if (request.timeDomain === 'source') {
    if (request.sourceId) {
      const { sourceId, ...selected } = request;
      return withAgentSource(
        context,
        sourceId,
        signal,
        (input) => originalAudio(input, selected, signal),
        () => signal.throwIfAborted()
      );
    }
    return originalAudio(context, request, signal);
  }
  const settings = {
    frameRate: 30,
    frameRateMode: 'constant',
    resolution: '720P',
    quality: 'HIGH',
  } as const;
  if (mode === 'sheet') {
    const duration = end - start;
    const times = [0, duration / 2, Math.max(0, duration - 1 / 30)];
    const frame = (
      await sheet(
        { ...context, exporter: { ...context.exporter, renderSettings: settings } },
        times,
        signal,
        { start, end }
      )
    ).frames[0]!;
    return {
      blob: new Blob([Uint8Array.from(atob(frame.png), (c) => c.charCodeAt(0))]),
      mimeType: 'image/png',
      times: frame.times ?? times.map((time) => start + time),
      mix: 'unchecked',
    } as const;
  }
  const { exporter, resource } = context;
  if (!exporter.index || exporter.checkingCodecs) throw Error('indexing');
  const { outputCodecs, outputAudioCodecs } = exporter.index;
  const preferWebm =
    outputCodecs?.webm.length &&
    (!outputCodecs.mp4.length || (outputAudioCodecs?.webm && outputAudioCodecs.mp4 !== 'aac'));
  const format = preferWebm ? 'webm' : 'mp4';
  const diagnostics = createReviewExportDiagnostics({ destination: 'preview', signal });
  const result = await exportReviewedVideo({
    snapshot: resource.session.getSnapshot().snapshot,
    index: exporter.index.physical ?? exporter.index,
    indexAssetId: resource.sequenceSource?.assetId,
    diagnostics,
    signal,
    destination: 'preview',
    selection: { kind: 'range', start, end, result: { start, end } },
    renderSettings: {
      ...settings,
      format,
    },
    onProgress: (fraction) => {
      job.progress = Math.min(0.99, fraction);
    },
  }).catch((error) => {
    diagnostics.reportFailure(error);
    if (error instanceof QuickEditExportUnavailable && error.reasons[0])
      throw Error(error.reasons[0], { cause: error });
    throw error;
  });
  try {
    signal.throwIfAborted();
    if (result.file.size > 32 * 2 ** 20) throw Error('preview-too-large');
    const verification = await probeReviewVideo(result.file, signal);
    job.verification = verification;
    const times = verification.samples.map((time) => time + start);
    const wav = verification.audio
      ? await extractReviewSpeechWav(result.file, 0, end - start, signal).catch(() => null)
      : null;
    signal.throwIfAborted();
    if (mode === 'audio' && !wav)
      throw Error(verification.audio ? 'audio-decode' : 'missing-audio');
    const mix = wav ? await measure(wav, request) : verification.audio ? 'unavailable' : 'absent';
    return {
      blob: mode === 'audio' ? wav! : result.file,
      mimeType: mode === 'audio' ? 'audio/wav' : format === 'webm' ? 'video/webm' : 'video/mp4',
      times,
      mix,
    } as const;
  } finally {
    await result.release?.();
  }
}

/** A single short-lived, version-bound result. No paths or binary fields in the public tool response. */
export function createAgentPreview(context: () => AgentMediaContext, sheet: RenderSheet) {
  let job: PreviewJob | undefined;
  let controller: AbortController | undefined;
  let retained: Blob | undefined;
  let unsubscribe: (() => void) | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  function clear() {
    unsubscribe?.();
    unsubscribe = undefined;
    clearTimeout(expiry);
    retained = undefined;
    if (job) delete job.preview;
  }
  function invalidate(reason: string) {
    clear();
    controller?.abort();
    if (job) {
      job.state = 'failed';
      job.error = reason;
    }
  }
  function validate(version: string) {
    if (job && job.version !== version && (controller || retained)) invalidate('stale');
    if (job?.preview && job.preview.expiresAt <= Date.now()) invalidate('expired');
  }
  return {
    busy: () => !!controller,
    close() {
      invalidate('closed');
    },
    validate,
    start(request: Request, observe?: () => void) {
      if (controller) throw Error('busy');
      const current = context();
      const {
        snapshot: { workspace },
        sequence,
        duration: resultDuration,
      } = resultClock(current.resource);
      const source = request.timeDomain === 'source';
      if (source && request.mode !== 'audio') throw Error('invalid-request');
      const originals = sequence?.sources.filter(isSequenceVideo);
      if (
        source &&
        !request.sourceId &&
        originals &&
        (originals.length !== 1 || originals[0]?.id !== current.resource.sequenceSource?.id)
      )
        throw Error('source-unavailable');
      const selected = request.sourceId
        ? originals?.find((item) => item.id === request.sourceId)
        : originals?.[0];
      if (request.sourceId && !selected) throw Error('missing-source');
      const duration = source ? (selected?.duration ?? workspace.source.duration) : resultDuration;
      const { start, end, version, requestId: jobId } = request;
      if (end > duration || end <= start || end - start > 10) throw Error('invalid-range');
      clear();
      const owner = new AbortController();
      controller = owner;
      const next: PreviewJob = { version, jobId, state: 'running', progress: 0 };
      job = next;
      if (observe) unsubscribe = current.resource.session.subscribe(observe);
      void render(current, request, owner.signal, next, sheet)
        .then(({ blob, ...summary }) => {
          owner.signal.throwIfAborted();
          retained = blob;
          next.preview = {
            ...summary,
            timeDomain: request.timeDomain ?? 'result',
            start,
            end,
            uri: 'sniptale://preview/' + crypto.randomUUID(),
            bytes: blob.size,
            expiresAt: Date.now() + 300000,
          };
          next.state = 'ready';
          next.progress = 1;
          expiry = setTimeout(() => invalidate('expired'), 300000);
        })
        .catch((error) => {
          if (next.state !== 'running') return;
          next.state = owner.signal.aborted ? 'cancelled' : 'failed';
          if (!owner.signal.aborted)
            next.error =
              error instanceof Error && /^[a-z-]+$/.test(error.message)
                ? error.message
                : 'preview-failed';
        })
        .finally(() => {
          if (next.state !== 'ready') clear();
          controller = undefined;
        });
      return { ...next };
    },
    status(id: string, cancel: boolean) {
      if (!job || id !== job.jobId) return;
      if (cancel && job.state === 'running') controller?.abort();
      return structuredClone(job);
    },
    async read(uri: string, check: () => void) {
      check();
      if (!retained || job?.preview?.uri !== uri) throw Error('unknown-resource');
      const file = retained;
      const bytes = new Uint8Array(await file.arrayBuffer());
      check();
      if (file !== retained || job?.preview?.uri !== uri) throw Error('unknown-resource');
      const parts = [];
      for (let i = 0; i < bytes.length; i += 24576)
        parts.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24576))));
      return { uri, mimeType: job.preview.mimeType, blob: parts.join('') };
    },
  };
}
