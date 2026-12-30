import type { EditingRequest, ExportCapabilities } from '@sniptale/runtime-contracts/video/editing';
import { reviewExportFacts } from '../../composition/video-review/export-projection';
import { reviewBrowserProfiles } from '../../workflows/video-review/render-planner';
import { structureFile } from '../../composition/video-review/project-structure';
import { reviewReportText } from '../../composition/video-review/report-actions';
import { durationOf } from '../../features/video/review/document';
import { chapterList } from '../../features/video/review/montage/structure';
import { exportReviewSubtitles } from '../../features/video/review/subtitle-export';
import {
  reviewExportTimeline,
  type ReviewExportReceipt,
} from '../../workflows/video-review/export-lifecycle';
import { exportReviewedMaterial } from '../../workflows/video-review/material-export';
import { localAgentProfile } from './agent-render';
import type { AgentMediaContext } from './agent-media';

type Request = Extract<EditingRequest, { type: 'export.start' }>;
type Material = NonNullable<Request['material']>;
type Range = NonNullable<Request['selection']>;

export type ReportHistory = { lastVideo?: ReviewExportReceipt };

/** Only the open session's index and document can contribute to this read. */
export async function agentExportCapabilities(
  context: AgentMediaContext,
  version: string,
  signal: AbortSignal,
  renderTicket?: string,
  targetBytes?: number
): Promise<ExportCapabilities> {
  const { resource, exporter } = context;
  const accepted = resource.session.getSnapshot();
  const {
    document,
    snapshot: { workspace },
  } = accepted;
  const facts = reviewExportFacts(
    document,
    workspace.advanced.ui,
    resource.telemetry,
    workspace.source.duration,
    exporter.index
  );
  if (!facts.index) throw new Error('indexing');
  if (targetBytes !== undefined) {
    return {
      version,
      providers: [await localAgentProfile(context, accepted, signal, renderTicket, targetBytes)],
    };
  }
  const profiles = await reviewBrowserProfiles({ ...facts, index: facts.index, signal });
  return {
    version,
    providers: [
      profiles.length
        ? { provider: 'browser', status: 'available', profiles }
        : { provider: 'browser', status: 'unavailable', reason: 'unsupported' },
      await localAgentProfile(context, accepted, signal, renderTicket),
    ],
  };
}

export function resultSelection(range: Range) {
  return { kind: 'range' as const, ...range, result: range };
}

/** All media is rendered from the accepted project. Text uses the same clocks and writers as the inspector. */
export async function exportAgentMaterial(
  { resource, exporter, lastVideo }: AgentMediaContext & ReportHistory,
  material: Material,
  mainOffset: number,
  signal: AbortSignal,
  onProgress: (progress: number) => void
) {
  signal.throwIfAborted();
  const { snapshot, document } = resource.session.getSnapshot();
  const { workspace } = snapshot;
  if (material.kind === 'report') return new Blob([await reviewReportText(resource, lastVideo)]);
  if (material.kind === 'markers' || material.kind === 'chapters') {
    const structure = document.sequence?.structure;
    if (!structure) throw Error('empty-range');
    const rows =
      material.kind === 'markers'
        ? structure.markers
        : chapterList(
            structure,
            material.source,
            durationOf(document, workspace.source),
            mainOffset
          );
    if (!rows.length) throw Error('empty-range');
    return new Blob([structureFile(rows, material.kind === 'markers', material.format === 'csv')]);
  }
  if (material.kind === 'subtitles') {
    const { advanced, fullMap } = reviewExportTimeline(
      document,
      workspace.advanced.ui,
      workspace.source.duration
    );
    const fragments = advanced.text?.fragments ?? [];
    const available = new Set(fragments.map(({ id }) => id));
    if (material.ids?.some((id) => !available.has(id))) throw Error('missing-target');
    const result = exportReviewSubtitles({
      fragments,
      segments: fullMap,
      ids: material.ids ?? [...available],
      format: material.format,
      language: material.language ?? null,
      onlyShown: material.onlyShown ?? false,
      normalizeOverlaps: material.normalizeOverlaps ?? false,
      mainOffset,
    });
    if (!result.ok) throw Error(result.reason);
    if (!result.count) throw Error('empty-range');
    return new Blob([result.text]);
  }
  const { index } = exporter;
  if (!index || exporter.checkingCodecs) throw Error('indexing');
  const { file } = await exportReviewedMaterial({
    snapshot,
    index: index.physical ?? index,
    indexAssetId: resource.sequenceSource?.assetId,
    material:
      material.kind === 'frame'
        ? material
        : material.kind === 'animation'
          ? { ...material, selection: resultSelection(material.selection) }
          : {
              kind: 'audio',
              scope: material.scope,
              ...(material.selection && { selection: resultSelection(material.selection) }),
            },
    signal,
    onProgress,
  });
  return file;
}
