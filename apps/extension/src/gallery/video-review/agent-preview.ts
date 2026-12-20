import type {
  EditingPreviewResource,
  EditingRequest,
} from '@sniptale/runtime-contracts/video/editing';
import { QuickEditExportUnavailable } from '../../workflows/video-review/export-unavailable';
import { createReviewExportDiagnostics } from '../../workflows/video-review/export-diagnostics';
import { exportReviewedVideo } from '../../workflows/video-review/export-lifecycle';
import { probeReviewVideo } from '../../workflows/video-review/freeze-frame';
import { extractReviewSpeechWav } from '../../workflows/video-review/speech-audio';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { effectiveSequence } from '../../features/video/review/montage/output';
import { sequenceDuration } from '../../features/video/review/montage/clock';
import { isSequenceVideo } from '../../features/video/review/source-identity';
import type { LoadedReview } from '../../composition/video-review/use-session';
import type { useReviewExport } from '../../composition/video-review/use-export';

export type PreviewContext = {
  resource: LoadedReview;
  exporter: Pick<ReturnType<typeof useReviewExport>, 'index' | 'renderSettings' | 'checkingCodecs'>;
};

type Request = Extract<EditingRequest, { type: 'preview.range' }>;
type RenderSheet = (
  context: PreviewContext,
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

async function render(
  context: PreviewContext,
  request: Request,
  signal: AbortSignal,
  job: PreviewJob,
  sheet: RenderSheet
) {
  const { start, end, mode } = request;
  if (request.timeDomain === 'source') {
    const { resource, exporter } = context;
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
export function createAgentPreview(context: () => PreviewContext, sheet: RenderSheet) {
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
        document,
        snapshot: { workspace },
      } = current.resource.session.getSnapshot();
      const source = request.timeDomain === 'source';
      if (source && request.mode !== 'audio') throw Error('invalid-request');
      const sequence =
        document.sequence && effectiveSequence(document.sequence, workspace.advanced.ui.mode);
      const originals = sequence?.sources.filter(isSequenceVideo);
      if (
        source &&
        originals &&
        (originals.length !== 1 || originals[0]?.id !== current.resource.sequenceSource?.id)
      )
        throw Error('source-unavailable');
      const duration = source
        ? (originals?.[0]?.duration ?? workspace.source.duration)
        : sequence
          ? sequenceDuration(sequence, document.advancedContent.audio)
          : (buildReviewTimeMap(workspace.source.duration, document.edits).at(-1)?.resultEnd ?? 0);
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
