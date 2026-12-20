import { compositionCrops } from '../../features/video/review/montage/composition';
import { resolvePresentationSettings } from '../../features/video/review/advanced/presentation';
import type { QuickEditAdvancedState } from '../../features/video/review/advanced/types';
import { planReviewPresentationSequence } from '../../features/video/review/presentation-sequence';
import {
  sourceFrameSlices,
  sourceMasks,
  checkSourceAccess,
} from '../../workflows/video-review/source-access';
import { createReviewFragment } from '../../features/video/review/fragment';
import { createAgentPreview, type PreviewContext } from './agent-preview';
import { QuickEditExportUnavailable } from '../../workflows/video-review/export-unavailable';
import { readReviewFreezeFrame, probeReviewVideo } from '../../workflows/video-review/freeze-frame';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { durationOf } from '../../features/video/review/document';
import { sameReviewValue } from '../../features/video/review/history-value';
import { spanSegments } from '../../features/video/review/montage/clock';
import { addressableTrack } from './agent-sequence-edit';
import { fetchEditorResource } from '../../platform/runtime-messaging/standalone';
import {
  createMediaHubBackupExportOptions,
  exportMediaHubBackup,
} from '../../workflows/media-hub-backup';
import { createReviewExportDiagnostics } from '../../workflows/video-review/export-diagnostics';
import { exportReviewedVideo } from '../../workflows/video-review/export-lifecycle';
import { writeReviewFrames } from '../../workflows/video-review/render-export';
import { resolveReviewOutputProfile } from '../../workflows/video-review/render-settings';
import { withReviewProbe } from '../../composition/video-review/use-size-estimate';
export type OutputContext = PreviewContext & {
  audioAssets?: ReadonlyMap<
    string,
    import('../../composition/video-review/review-resources').ReviewAudioAsset
  >;
};

/** Full frame probes include the bookends. Editing coordinates stay relative to the main video. */
export function inspectFrameTimeline(
  advanced: QuickEditAdvancedState,
  mainDuration: number,
  exporter?: OutputContext['exporter']
) {
  if (!advanced.presentation || advanced.ui.mode !== 'advanced') return;
  const settings = resolvePresentationSettings(advanced.presentation);
  if (settings.intro.mode === 'none' && settings.outro.mode === 'none') return;
  if (!exporter?.index) return { error: 'indexing' };
  try {
    const { rate } = resolveReviewOutputProfile(exporter.index, advanced, exporter.renderSettings);
    const result = planReviewPresentationSequence({
      settings,
      mainDuration,
      fragmentOffset: 0,
      includeBookends: true,
      rate,
    });
    if (!result.ok) return { error: 'invalid-presentation' };
    return {
      duration: result.plan.totalDurationUs / 1e6,
      segments: result.plan.segments.map(({ name, startUs, endUs }) => ({
        name,
        start: startUs / 1e6,
        end: endUs / 1e6,
      })),
    };
  } catch {
    return { error: 'invalid-output-profile' };
  }
}

async function renderFrames(
  { resource, exporter }: OutputContext,
  times: number[],
  signal: AbortSignal,
  sheet: boolean,
  range?: { start: number; end: number },
  settings?: ExportOptions
) {
  const { index } = exporter;
  const renderSettings = settings ? outputSettings(exporter, settings) : exporter.renderSettings;
  if (!index || exporter.checkingCodecs) throw new Error('indexing');
  return withReviewProbe(resource, index, renderSettings, signal, async (input) => {
    const { fps, width, height } = resolveReviewOutputProfile(
      index,
      input.advanced,
      renderSettings
    );
    if (!sheet && times.length * width * height > 10000000) throw new Error('frame-budget');
    const ticks = times.map((time) => Math.floor(time * fps + 1e-9));
    const unique = [...new Set(ticks)].sort((a, b) => a - b);
    const frames = new Map<number, { time: number; width: number; height: number; png: string }>();
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('canvas-unavailable');
    const columns = Math.min(2, unique.length);
    const scale = Math.min(560 / width, 420 / height);
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    const samples = new Map<number, number>();
    if (sheet) {
      canvas.width = columns * w;
      canvas.height = Math.ceil(unique.length / columns) * (h + 26);
      context.fillStyle = '#15171a';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = 'white';
      context.font = '16px monospace';
    }
    const fragment = range
      ? createReviewFragment({
          selection: { kind: 'range', ...range, result: range },
          duration: index.duration,
          boundaries: index.boundaries,
          snapToKeyframes: false,
          edits: input.edits,
        })
      : null;
    if (range && !fragment) throw new Error('invalid-range');
    const fragmentOffset = fragment?.result.start ?? 0;
    await writeReviewFrames({
      ...input,
      edits: fragment?.edits ?? input.edits,
      fragmentOffset,
      ...(fragment?.edits.some((edit) => edit.kind === 'transition')
        ? { transitionFragment: { edits: input.edits, offset: fragmentOffset } }
        : {}),
      includeBookends: !fragment,
      writer: {
        writeAt: async () => {
          throw new Error('unexpected-write');
        },
      },
      frameProbe: {
        // Presentation timestamps round to microseconds. Center each window on a single output tick.
        windows: unique.map((tick) => ({
          start: Math.max(0, (tick - 0.25) / fps),
          end: (tick + 0.25) / fps,
        })),
        async add(sample) {
          signal.throwIfAborted();
          const frame = sample.toVideoFrame();
          try {
            if (sheet) {
              const tick = Math.round(sample.timestamp * fps);
              const index = unique.indexOf(tick);
              if (index < 0) return;
              const x = (index % columns) * w;
              const y = Math.floor(index / columns) * (h + 26);
              context.drawImage(frame, x, y, w, h);
              const time = fragmentOffset + sample.timestamp;
              context.fillText(time.toFixed(2) + ' s', x + 8, y + h + 19);
              samples.set(tick, time);
              return;
            }
            canvas.width = frame.displayWidth;
            canvas.height = frame.displayHeight;
            context.drawImage(frame, 0, 0);
            const png = canvas.toDataURL('image/png').split(',')[1];
            if (!png) throw new Error('frame-unavailable');
            frames.set(Math.round(sample.timestamp * fps), {
              time: sample.timestamp,
              width: canvas.width,
              height: canvas.height,
              png,
            });
          } finally {
            frame.close();
          }
        },
      },
    });
    if (sheet) {
      const times = unique.map((tick) => {
        const time = samples.get(tick);
        if (time === undefined) throw new Error('invalid-range');
        return time;
      });
      const png = canvas.toDataURL('image/png').split(',')[1];
      if (!png) throw new Error('frame-unavailable');
      return {
        fps,
        frames: [{ time: times[0]!, width: canvas.width, height: canvas.height, png, times }],
      };
    }
    return {
      fps,
      frames: ticks.map((tick) => {
        const frame = frames.get(tick);
        if (!frame) throw new Error('invalid-range');
        return frame;
      }),
    };
  });
}

async function sourceFrames(
  { resource, exporter }: OutputContext,
  times: number[],
  signal: AbortSignal,
  sheet: boolean
) {
  const index = exporter.index?.physical ?? exporter.index;
  if (!index) throw new Error('indexing');
  const state = resource.session.getSnapshot();
  const { workspace } = state.snapshot;
  const sequence = state.document.sequence;
  const track = sequence && addressableTrack(sequence);
  const material = sequence?.sources.find((item) => item.id === track?.clips[0]?.sourceId);
  if (sequence && (!track || !material || !sameReviewValue(material, resource.sequenceSource)))
    throw Error('choose-source');
  const source = material ?? workspace.source;
  const sourceAssetId = material?.assetId ?? workspace.sourceAssetId;
  const segments = buildReviewTimeMap(
    durationOf(state.document, workspace.source),
    state.document.edits
  );
  const physical = track?.clips.flatMap((clip) => (clip.cut ? [] : spanSegments(clip))) ?? segments;
  const masks = sourceMasks(state.document.advancedContent, segments);
  const width = index.width ?? source.width;
  const height = index.height ?? source.height;
  if (!sheet && times.length * width * height > 10000000) throw new Error('frame-budget');
  if (times.some((time) => time > source.duration)) throw new Error('invalid-range');
  const ordered = sheet ? [...new Set(times)].sort((a, b) => a - b) : times;
  const columns = sheet ? Math.min(2, ordered.length) : 1;
  const scale = sheet ? Math.min(560 / width, 420 / height) : 1;
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w * columns;
  canvas.height = sheet ? Math.ceil(ordered.length / columns) * (h + 26) : h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas-unavailable');
  ctx.fillStyle = '#15171a';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = 'white';
  ctx.font = '16px monospace';
  const picture = () => {
    const png = canvas.toDataURL('image/png').split(',')[1];
    if (!png) throw new Error('frame-unavailable');
    return { png, width: canvas.width, height: canvas.height };
  };
  const frames = [];
  const mapping = [];
  for (const [i, requested] of ordered.entries()) {
    const x = (i % columns) * w;
    const y = sheet ? Math.floor(i / columns) * (h + 26) : 0;
    const { frameTime, frameDuration } = await readReviewFreezeFrame(
      resource.file,
      requested,
      source.duration,
      signal,
      (sample) => sample.draw(ctx, x, y, w, h)
    );
    const resultSlices = sourceFrameSlices(physical, frameTime, frameDuration);
    checkSourceAccess(state.document.advancedContent, segments, masks, resultSlices, requested);
    if (track) {
      if (
        (sequence && compositionCrops(sequence, track.id).length) ||
        track.position.crop ||
        track.positions.some((point) => point.crop)
      )
        throw Error('protected-source:crop:ms:' + Math.round(requested * 1000));
      for (const appearance of [
        track.appearance,
        ...track.clips.map((clip) => clip.appearance),
        ...track.styles.map((style) => style.appearance),
        ...track.clips.flatMap(
          (clip) => clip.cut?.saved?.styles.map((style) => style.appearance) ?? []
        ),
      ]) {
        if (appearance?.sourceFilters)
          checkSourceAccess(
            { ...state.document.advancedContent, sourceFilters: appearance.sourceFilters },
            segments,
            masks,
            resultSlices,
            requested
          );
      }
    }
    const sample = { requested, sourceTime: frameTime, resultSlices };
    mapping.push(sample);
    if (sheet) ctx.fillText(frameTime.toFixed(2) + ' s', x + 8, y + h + 19);
    else frames.push({ ...picture(), time: frameTime, mapping: [sample] });
  }
  if (sheet)
    frames.push({
      ...picture(),
      time: mapping[0]!.sourceTime,
      times: mapping.map((m) => m.sourceTime),
      mapping,
    });
  return { fps: index.frameRate, sourceId: sourceAssetId, timeDomain: 'source', frames };
}

type Job = {
  version: string;
  jobId: string;
  progress: number;
  state: 'running' | 'ready' | 'cancelled' | 'failed';
  verification?: Awaited<ReturnType<typeof probeReviewVideo>> | 'unavailable';
  file?: string;
  error?: string;
};

function exportFailureCode(error: unknown) {
  if (error instanceof QuickEditExportUnavailable && error.reasons.length)
    return error.reasons.join(',');
  return error instanceof Error && /^[a-z-]+$/.test(error.message)
    ? error.message
    : 'export-failed';
}

type ExportOptions = Extract<
  import('@sniptale/runtime-contracts/video/editing').EditingRequest,
  { type: 'export.start' }
>['settings'];
function outputSettings(exporter: OutputContext['exporter'], overrides: ExportOptions) {
  const settings = { ...exporter.renderSettings };
  if (overrides?.frameRate !== undefined) settings.frameRate = overrides.frameRate;
  if (overrides?.frameRateMode !== undefined) settings.frameRateMode = overrides.frameRateMode;
  if (overrides?.quality !== undefined) settings.quality = overrides.quality;
  if (overrides?.resolution !== undefined) settings.resolution = overrides.resolution;
  if (overrides?.detailEnhancement !== undefined)
    settings.detailEnhancement = overrides.detailEnhancement;
  return settings;
}

async function transfer(
  context: OutputContext,
  format: 'video' | 'archive',
  job: Job,
  verify: boolean,
  container: 'mp4' | 'webm' | undefined,
  overrides: ExportOptions,
  signal: AbortSignal
) {
  const { resource, exporter } = context;
  const { snapshot } = resource.session.getSnapshot();
  const post = async (action: string, body: Blob) => {
    const response = await fetchEditorResource('/output/' + job.jobId + '/' + action, {
      method: 'POST',
      body,
    });
    if (!response.ok) throw new Error('output-failed');
    return response.text();
  };
  const write = async (blob: Blob) => {
    for (let i = 0; i < blob.size; i += 2 ** 20) {
      signal.throwIfAborted();
      await post('write', blob.slice(i, i + 2 ** 20));
    }
  };
  const diagnostics = createReviewExportDiagnostics({ destination: 'download', signal });
  let extension = 'zip';
  try {
    if (format === 'archive') {
      const options = createMediaHubBackupExportOptions({
        includeDrafts: true,
        scope: 'selected',
        selected: {
          mediaAssetIds: [snapshot.workspace.aggregateId],
          scenarioProjectIds: [],
          videoProjectIds: [],
        },
      });
      await exportMediaHubBackup(options, {
        signal,
        expectedReview: snapshot,
        requireSelected: true,
        createSink: async () => {
          const writable = new WritableStream<Uint8Array>({
            write: (chunk) => write(new Blob([new Uint8Array(chunk)])),
          });
          return {
            writable,
            close: async () => {
              if (!writable.locked) await writable.close();
            },
            abort: async () => {
              if (!writable.locked) await writable.abort();
            },
          };
        },
      });
    } else {
      const { index, renderSettings } = exporter;
      if (!index || exporter.checkingCodecs) throw new Error('indexing');
      const settings = outputSettings(exporter, overrides);
      if (container && container !== (settings.format ?? index.container)) {
        settings.format = container;
        delete settings.codec;
      }
      const output = await exportReviewedVideo({
        diagnostics,
        snapshot,
        index: index.physical ?? index,
        indexAssetId: resource.sequenceSource?.assetId,
        renderSettings: container || overrides ? settings : renderSettings,
        signal,
        destination: 'download',
        onProgress: (fraction) => {
          job.progress = Math.min(0.99, fraction);
        },
      });
      try {
        extension = output.receipt.filename.toLowerCase().endsWith('.mp4') ? 'mp4' : 'webm';
        await write(output.file);
        if (verify)
          job.verification = await probeReviewVideo(output.file, signal).catch(
            () => 'unavailable' as const
          );
      } finally {
        await output.release?.();
      }
    }
    signal.throwIfAborted();
    job.file = await post(extension, new Blob());
    job.state = 'ready';
    job.progress = 1;
  } catch (error) {
    if (format === 'video') diagnostics.reportFailure(error);
    await post('abort', new Blob()).catch(() => undefined);
    job.state = signal.aborted ? 'cancelled' : 'failed';
    if (!signal.aborted) job.error = exportFailureCode(error);
  }
}

export function createAgentOutput(context: () => OutputContext) {
  const preview = createAgentPreview(context, (value, times, signal, range) =>
    renderFrames(value, times, signal, true, range)
  );
  let current: Job | undefined;
  let controller: AbortController | undefined;
  return {
    preview,
    busy: () => Boolean(controller) || preview.busy(),
    close() {
      controller?.abort();
      preview.close();
    },
    async frames(
      times: number[],
      sheet = false,
      timeDomain: 'source' | 'result' = 'result',
      settings?: ExportOptions
    ) {
      const owner = new AbortController();
      controller = owner;
      try {
        if (timeDomain === 'source')
          return await sourceFrames(context(), times, owner.signal, sheet);
        return await renderFrames(context(), times, owner.signal, sheet, undefined, settings);
      } finally {
        controller = undefined;
      }
    },
    start(
      version: string,
      jobId: string,
      format: 'video' | 'archive',
      verify = false,
      container?: 'mp4' | 'webm',
      overrides?: ExportOptions
    ) {
      const job: Job = { version, jobId, progress: 0, state: 'running' };
      current = job;
      controller = new AbortController();
      void transfer(
        context(),
        format,
        job,
        verify,
        container,
        overrides,
        controller.signal
      ).finally(() => {
        controller = undefined;
      });
      return { ...job };
    },
    status(jobId: string, cancel: boolean) {
      const range = preview.status(jobId, cancel);
      if (range) return range;
      if (!current || current.jobId !== jobId) throw new Error('unknown-job');
      if (cancel && current.state === 'running') controller?.abort();
      return { ...current };
    },
  };
}
