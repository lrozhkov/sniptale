import { includedDocument } from '../../features/video/review/montage/scene-edit';
import {
  reviewExportFacts,
  projectExportChoice,
} from '../../composition/video-review/export-projection';
import { reviewRenderProfile } from '../../workflows/video-review/render-planner';
import {
  exportQuery,
  request,
  type ExportStatus,
} from '../../composition/video-review/export-contract';
import {
  exportReviewedVideo,
  snapshotPreviewFile,
} from '../../workflows/video-review/export-lifecycle';
import {
  exportReviewedMaterial,
  ReviewMaterialExportError,
} from '../../workflows/video-review/material-export';
import { createReviewExportDiagnostics } from '../../workflows/video-review/export-diagnostics';
import { resolveReviewOutputProfile } from '../../workflows/video-review/render-settings';
import {
  supportedReviewVideoCodecs,
  type ReviewRenderSettings,
} from '../../workflows/video-review/media-index';
import type { OutputContext } from './agent-output';
import { withReviewProbe } from '../../composition/video-review/use-size-estimate';
import { estimateReviewExportSize } from '../../workflows/video-review/estimate-size';

async function exportCodecs(
  dimensions: Parameters<typeof supportedReviewVideoCodecs>[1],
  settings: ReviewRenderSettings
) {
  const [mp4, webm] = await Promise.all([
    supportedReviewVideoCodecs('mp4', dimensions),
    supportedReviewVideoCodecs('webm', { ...dimensions, av1Quality: settings.quality ?? 'HIGH' }),
  ]);
  return { mp4, webm };
}

export function projectExport(
  context: () => OutputContext,
  admit: (version: string) => boolean,
  render = exportReviewedVideo,
  renderMaterial = exportReviewedMaterial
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
    const state = resource.session.getSnapshot();
    const { snapshot, document } = state;
    const advanced = { ui: snapshot.workspace.advanced.ui, ...document.advancedContent };
    return { resource, index, snapshot, advanced, state };
  }
  async function runMaterial(
    job: ExportStatus,
    material: Extract<ExportStatus['request'], { material: unknown }>['material'],
    signal: AbortSignal
  ) {
    try {
      const { resource, snapshot, index } = inputs();
      signal.throwIfAborted();
      const value = await renderMaterial({
        snapshot,
        index: index.physical ?? index,
        indexAssetId: resource.sequenceSource?.assetId,
        signal,
        material,
        onProgress: (fraction) => {
          job.progress = Math.round(fraction * 100);
        },
      });
      signal.throwIfAborted();
      result = { id: job.id, file: value.file };
      job.receipt = value.receipt;
      if (value.dimensions) job.dimensions = value.dimensions;
      job.phase = 'ready';
      job.progress = 100;
    } catch (error) {
      if (error instanceof ReviewMaterialExportError) job.errorCode = error.code;
      job.phase = signal.aborted ? 'cancelled' : 'failed';
    } finally {
      job.estimate = null;
      active = undefined;
    }
  }
  async function run(job: ExportStatus, signal: AbortSignal) {
    if ('material' in job.request) {
      await runMaterial(job, job.request.material, signal);
      return;
    }
    const { destination, selection } = job.request;
    const diagnostics = createReviewExportDiagnostics({ destination, signal });
    try {
      const { resource, snapshot, index, advanced } = inputs();
      const { settings: renderSettings, render: intent } = job.request;
      // The shared planner re-probes the actual profile, including the selected interval.
      const outputCodecs = intent
        ? undefined
        : await exportCodecs(
            resolveReviewOutputProfile(index, advanced, renderSettings),
            renderSettings
          );
      signal.throwIfAborted();
      const value = await render({
        snapshot,
        renderSettings,
        ...(intent ? { render: intent } : {}),
        index: { ...(index.physical ?? index), ...(outputCodecs ? { outputCodecs } : {}) },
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
      const { action, settings: input, render } = exportQuery.parse(raw);
      const { resource, index, advanced, state } = inputs();
      const { document } = state;
      const facts = render
        ? reviewExportFacts(
            document,
            advanced.ui,
            resource.telemetry,
            resource.source.duration,
            index
          )
        : null;
      const source = facts?.index ?? index;
      const renderSettings =
        render && facts
          ? reviewRenderProfile({ ...facts, index: source, renderSettings: input, render }).settings
          : input;
      const profile = resolveReviewOutputProfile(
        source,
        facts?.advanced ?? advanced,
        renderSettings
      );
      if (action === 'codecs') return exportCodecs(profile, renderSettings);
      if (active || probe) throw Error('busy');
      probe = new AbortController();
      try {
        const outputCodecs = await exportCodecs(profile, renderSettings);
        probe.signal.throwIfAborted();
        const probed = { ...source, outputCodecs };
        const choice = facts
          ? projectExportChoice({ ...facts, index: probed }, input, render)
          : null;
        if (choice?.plan.kind === 'unavailable') throw Error('unsupported');
        return await withReviewProbe(
          resource,
          probed,
          choice?.renderSettings ?? renderSettings,
          probe.signal,
          estimateReviewExportSize,
          render ? { ...state, document: includedDocument(document) } : state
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
