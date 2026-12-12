import { fetchEditorResource } from '../../platform/runtime-messaging/standalone';
import {
  createMediaHubBackupExportOptions,
  exportMediaHubBackup,
} from '../../workflows/media-hub-backup';
import { createReviewExportDiagnostics } from '../../workflows/video-review/export-diagnostics';
import { exportReviewedVideo } from '../../workflows/video-review/export-lifecycle';
import { writeReviewFrames } from '../../workflows/video-review/render-export';
import { resolveReviewOutputProfile } from '../../workflows/video-review/render-settings';
import { withReviewProbe } from './use-size-estimate';
import type { LoadedReview } from './use-session';
import type { useReviewExport } from './use-export';

export type OutputContext = {
  resource: LoadedReview;
  exporter: Pick<ReturnType<typeof useReviewExport>, 'index' | 'renderSettings' | 'checkingCodecs'>;
};

async function renderFrames(
  { resource, exporter }: OutputContext,
  times: number[],
  signal: AbortSignal,
  sheet: boolean
) {
  const { index, renderSettings } = exporter;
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
    await writeReviewFrames({
      ...input,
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
              context.fillText(sample.timestamp.toFixed(2) + ' s', x + 8, y + h + 19);
              samples.set(tick, sample.timestamp);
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

type Job = {
  version: string;
  jobId: string;
  progress: number;
  state: 'running' | 'ready' | 'cancelled' | 'failed';
  file?: string;
  error?: string;
};

async function transfer(
  context: OutputContext,
  format: 'video' | 'archive',
  job: Job,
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
      const output = await exportReviewedVideo({
        diagnostics,
        snapshot,
        index,
        renderSettings,
        signal,
        destination: 'download',
        onProgress: (fraction) => {
          job.progress = Math.min(0.99, fraction);
        },
      });
      try {
        extension = output.receipt.filename.toLowerCase().endsWith('.mp4') ? 'mp4' : 'webm';
        await write(output.file);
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
    if (!signal.aborted)
      job.error =
        error instanceof Error && /^[a-z-]+$/.test(error.message) ? error.message : 'export-failed';
  }
}

export function createAgentOutput(context: () => OutputContext) {
  let current: Job | undefined;
  let controller: AbortController | undefined;
  return {
    busy: () => Boolean(controller),
    close: () => controller?.abort(),
    async frames(times: number[], sheet = false) {
      const owner = new AbortController();
      controller = owner;
      try {
        return await renderFrames(context(), times, owner.signal, sheet);
      } finally {
        controller = undefined;
      }
    },
    start(version: string, jobId: string, format: 'video' | 'archive') {
      const job: Job = { version, jobId, progress: 0, state: 'running' };
      current = job;
      controller = new AbortController();
      void transfer(context(), format, job, controller.signal).finally(() => {
        controller = undefined;
      });
      return { ...job };
    },
    status(jobId: string, cancel: boolean) {
      if (!current || current.jobId !== jobId) throw new Error('unknown-job');
      if (cancel && current.state === 'running') controller?.abort();
      return { ...current };
    },
  };
}
