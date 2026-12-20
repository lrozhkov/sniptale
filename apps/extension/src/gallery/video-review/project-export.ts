import { z } from 'zod';
import {
  settings,
  request,
  type ExportStatus,
} from '../../composition/video-review/export-contract';
import {
  exportReviewedVideo,
  snapshotPreviewFile,
} from '../../workflows/video-review/export-lifecycle';
import { createReviewExportDiagnostics } from '../../workflows/video-review/export-diagnostics';
import { resolveReviewOutputProfile } from '../../workflows/video-review/render-settings';
import {
  supportedReviewVideoCodecs,
  type ReviewRenderSettings,
} from '../../workflows/video-review/media-index';
import type { OutputContext } from './agent-output';
import { withReviewProbe } from '../../composition/video-review/use-size-estimate';
import { estimateReviewExportSize } from '../../workflows/video-review/estimate-size';

async function exportCodecs(dimensions: Parameters<typeof supportedReviewVideoCodecs>[1]) {
  const [mp4, webm] = await Promise.all([
    supportedReviewVideoCodecs('mp4', dimensions),
    supportedReviewVideoCodecs('webm', dimensions),
  ]);
  return { mp4, webm };
}

export function projectExport(
  context: () => OutputContext,
  admit: (version: string) => boolean,
  render = exportReviewedVideo
) {
  let active: AbortController | undefined;
  let latest: ExportStatus | null = null;
  let result: { id: string; file: File } | undefined;
  let preview: typeof result;
  let probe: AbortController | undefined;
  function inputs() {
    const { resource, exporter } = context();
    const { index } = exporter;
    if (!index) throw Error('indexing');
    const { snapshot, document } = resource.session.getSnapshot();
    const advanced = { ui: snapshot.workspace.advanced.ui, ...document.advancedContent };
    return { resource, index, snapshot, advanced };
  }
  async function run(job: ExportStatus, signal: AbortSignal) {
    const { destination, selection } = job.request;
    const diagnostics = createReviewExportDiagnostics({ destination, signal });
    try {
      const { resource, snapshot, index, advanced } = inputs();
      const renderSettings = job.request.settings as ReviewRenderSettings;
      const outputCodecs = await exportCodecs(
        resolveReviewOutputProfile(index, advanced, renderSettings)
      );
      signal.throwIfAborted();
      const value = await render({
        snapshot,
        renderSettings,
        index: { ...(index.physical ?? index), outputCodecs },
        indexAssetId: resource.sequenceSource?.assetId,
        signal,
        destination,
        diagnostics,
        ...(selection
          ? {
              selection: {
                kind: selection.kind,
                start: selection.start,
                end: selection.end,
                ...(selection.result ? { result: selection.result } : {}),
              },
            }
          : {}),
        onProgress: (fraction) => {
          job.progress = Math.round(fraction * 100);
        },
        onTimeEstimate: (estimate) => {
          job.estimate = estimate;
        },
        onPublishing: () => {
          job.phase = 'publishing';
        },
      });
      try {
        const file =
          destination === 'download'
            ? await snapshotPreviewFile(value.file, value.receipt.filename, value.file.type, signal)
            : value.file;
        if (destination !== 'gallery') signal.throwIfAborted();
        if (destination === 'preview') preview = { id: job.id, file };
        else result = { id: job.id, file };
        job.receipt = value.receipt;
        if ('outputDimensions' in value && value.outputDimensions)
          job.dimensions = value.outputDimensions;
        job.phase = 'ready';
        job.progress = 100;
      } finally {
        await value.release?.();
      }
    } catch (error) {
      diagnostics.reportFailure(error);
      job.phase = signal.aborted ? 'cancelled' : 'failed';
    } finally {
      job.estimate = null;
      active = undefined;
    }
  }
  return {
    busy: () => !!active,
    status: () =>
      latest && {
        ...latest,
        ...(result ? { retained: { id: result.id, filename: result.file.name } } : {}),
      },
    start(version: string, raw: unknown) {
      const input = request.parse(raw);
      if (active) throw Error('busy');
      if (!admit(version)) throw Error('stale');
      probe?.abort();
      active = new AbortController();
      latest = {
        id: crypto.randomUUID(),
        request: input,
        version,
        phase: 'exporting',
        progress: 0,
        estimate: null,
      };
      void run(latest, active.signal);
      return { ...latest };
    },
    async query(raw: unknown) {
      const { action, settings: input } = z
        .strictObject({ action: z.enum(['codecs', 'estimate']), settings })
        .parse(raw);
      const { resource, index, advanced } = inputs();
      const renderSettings = input as ReviewRenderSettings;
      if (action === 'codecs')
        return exportCodecs(resolveReviewOutputProfile(index, advanced, renderSettings));
      if (active || probe) throw Error('busy');
      probe = new AbortController();
      try {
        return await withReviewProbe(
          resource,
          index,
          renderSettings,
          probe.signal,
          estimateReviewExportSize
        );
      } finally {
        probe = undefined;
      }
    },
    cancel(id: string) {
      if (!latest || latest.id !== id) throw Error('stale');
      if (latest.phase === 'exporting') active?.abort();
      return { ...latest };
    },
    file(id: string) {
      if (preview?.id === id) return { file: preview.file };
      if (!result || result.id !== id) throw Error('stale');
      return { file: result.file };
    },
    close() {
      probe?.abort();
      active?.abort();
      result = undefined;
      preview = undefined;
    },
  };
}
