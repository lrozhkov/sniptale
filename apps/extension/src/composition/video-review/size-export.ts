import type { SizeProbe } from '@sniptale/runtime-contracts/video/render-jobs';
import { projectBackground } from '../../workflows/video-review/background-recipe';
import { localSizePlan, planLocalSize } from '../../workflows/video-review/render-planner';
import { inspectSizeSource } from '../../workflows/video-review/desktop-source';
import { inspectManagedAudio } from '../../workflows/video-review/server-mp4';
import { reviewExportFacts, type ExportIndex } from './export-projection';
import type { LoadedReview } from './use-session';

type SizeContext = { resource: LoadedReview; exporter: { index: ExportIndex | null } };
type State = Pick<ReturnType<LoadedReview['session']['getSnapshot']>, 'snapshot' | 'document'>;

/** Both local transports inspect the same applied edits, physical source and exact AAC budget. */
export async function resolveSizePlan(
  { resource, exporter }: SizeContext,
  { snapshot, document }: State,
  targetBytes: number,
  signal: AbortSignal,
  probe: (settings: SizeProbe) => Promise<boolean>
) {
  try {
    signal.throwIfAborted();
    const index = exporter.index?.physical ?? exporter.index;
    const { file } = resource;
    if (!index || resource.telemetry || !(file instanceof Blob)) return null;
    const plan = localSizePlan(index, targetBytes);
    const selected = plan && projectBackground(snapshot, plan);
    if (!plan || !selected || selected.original.size !== file.size) return null;
    await inspectSizeSource(file, signal, plan);
    const audioBytes = await inspectManagedAudio(file, signal, plan);
    const { workspace } = snapshot;
    // The verified window has no timing or audio changes. Use the same projection
    // as projectBackground for the AAC copy decision, never for frame composition.
    const facts = reviewExportFacts(
      selected.copySequence ? { ...document, sequence: selected.copySequence } : document,
      workspace.advanced.ui,
      resource.telemetry,
      workspace.source.duration,
      exporter.index
    );
    return await planLocalSize({ ...facts, index, signal }, plan, audioBytes, probe);
  } catch {
    signal.throwIfAborted();
    return null;
  }
}

/** Keep all media in Gallery until a separate user action authorizes submission. */
export function gallerySizeChoice(context: SizeContext, state: State, targetBytes: number) {
  const { index } = context.exporter;
  const plan = index && localSizePlan(index.physical ?? index, targetBytes);
  const projection = plan && projectBackground(state.snapshot, plan);
  if (!plan || !projection || context.resource.telemetry) return;
  return {
    target: projection.target,
    plan,
    async inspect(signal: AbortSignal) {
      let checked: SizeProbe | undefined;
      const selected = await resolveSizePlan(context, state, targetBytes, signal, async (probe) => {
        checked = probe;
        return true;
      });
      return selected ? checked : undefined;
    },
  };
}
