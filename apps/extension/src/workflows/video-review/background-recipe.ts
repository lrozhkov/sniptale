import {
  backgroundRecipeSchema,
  localPreparationSchema,
  type SizeProbe,
  matchesBackgroundRecipe,
  matchesManagedRecipe,
  managedMp4Profile,
  prepareRenderSchema,
  matchesSizeRecipe,
  sizeMp4PlanSchema,
  sizeMp4Profile,
  sizeRecipeSchema,
  type SizeMp4Plan,
  sizeWindowSchema,
  type BackgroundRecipe,
  type RenderPreparation,
} from '@sniptale/runtime-contracts/video/render-jobs';
import { localSizeBitrate, serverProfilePlan } from './render-planner';
import { hashResidencyBlob } from '../../composition/persistence/assets/opfs-residency';
import { getMediaLibraryEntry } from '../../composition/persistence/media-library';
import { getRecording } from '../../composition/persistence/recordings';
import { getRecordingTelemetry } from '../../composition/persistence/recordings/telemetry';
import type { VideoWorkspaceSnapshot } from '../../composition/persistence/review-workspaces/contracts';
import { getAdmittedVideoWorkspaceDocument } from '../../composition/persistence/review-workspaces/parser';
import { matchesSequenceMedia } from '../../composition/persistence/review-workspaces/sequence-sources';
import { resolveQuickEditExportPlan } from '../../features/video/review/advanced/effective';
import { replayReviewHistory, reviewDocumentBaseline } from '../../features/video/review/document';
import { sameReviewValue } from '../../features/video/review/history-value';
import { updateCompositionPosition } from '../../features/video/review/montage/composition';
import { createSequence } from '../../features/video/review/montage/clips';
import { projectSequenceVisuals } from '../../features/video/review/montage/materials';
import type { ReviewSequence } from '../../features/video/review/montage/model';
import { sameReviewVideoContainer } from '../../features/video/review/source-identity';
import { inspectDesktopSource, inspectSizeSource } from './desktop-source';
import { inspectManagedAudio } from './server-mp4';
import { reviewOutputPeakDips } from './mix-peaks';

const maxInput = 16 * 1024 * 1024;
const geometry = { width: 160, height: 90, durationUs: 12_000_000 };
const media = { container: 'mp4', video: 'avc', audio: 'aac' } as const;
// Compare to the same neutral placement, clock and audio that the Gallery gives a new import.
// Track names, locking and chapter names have no effect on the published frames.
function singleOriginal(sequence: ReviewSequence, allowWindow: boolean) {
  const [source] = sequence.sources;
  const [track] = sequence.tracks;
  const clip = track?.clips[0];
  if (
    !source?.mediaId ||
    !source.mediaId.startsWith('recording:') ||
    source.recording ||
    !source.hasAudio ||
    !track ||
    !clip ||
    sequence.sources.length !== 1 ||
    sequence.tracks.length !== 1 ||
    sequence.sounds.length ||
    sequence.backgrounds.length ||
    (sequence.composition && !allowWindow) ||
    sequence.unplaced?.length ||
    sequence.structure?.scenes.some((scene) => scene.excluded)
  )
    return null;
  const neutral = createSequence(source, {
    trackId: track.id,
    clipId: clip.id,
    occurrenceId: clip.occurrenceId,
  });
  const { name: _name, ...authored } = track;
  const normal = neutral.tracks[0]!;
  // Only the static rectangle can differ. Keep the clock, clips, audio and all other
  // visual facts in the comparison. The renderer receives the actual window below.
  const { composition, ...base } = sequence;
  const placement = composition ? composition.initial.items[0]?.position : track.position;
  const window =
    allowWindow && sequence.canvasLayout === true && placement?.layout.kind === 'window';
  const position = window ? sizeWindowSchema.parse(placement) : undefined;
  // Gallery stores an initial scene. Accept only the exact position command on a neutral track.
  if (
    composition &&
    (!position ||
      !sameReviewValue(composition, updateCompositionPosition(neutral, track.id, position, true)))
  )
    return null;
  const copyTrack =
    position && !composition ? { ...authored, position: normal.position } : authored;
  if (!sameReviewValue({ ...copyTrack, locked: false }, normal)) return null;
  return {
    original: { ...source, mediaId: source.mediaId },
    ...(position
      ? {
          position,
          copySequence: { ...base, tracks: [copyTrack] },
        }
      : {}),
  };
}

function projection({ workspace, draft }: VideoWorkspaceSnapshot, size?: SizeMp4Plan) {
  const expected = size ?? geometry;
  const { aggregateId, generation, revision, advanced, source } = workspace;
  if (
    draft ||
    workspace.formatVersion !== 5 ||
    !workspace.project ||
    workspace.project.lifecycle.trashedAt !== undefined ||
    !generation ||
    !backgroundRecipeSchema.shape.generation.safeParse(generation).success ||
    !backgroundRecipeSchema.shape.revision.safeParse(revision).success ||
    advanced.ui.mode !== 'advanced' ||
    source.width !== expected.width ||
    source.height !== expected.height ||
    (size ? Math.round(source.duration * 1_000_000) : source.duration * 1_000_000) !==
      expected.durationUs ||
    source.size > maxInput ||
    !sameReviewVideoContainer(source.mimeType, 'video/mp4')
  )
    return null;
  const document =
    getAdmittedVideoWorkspaceDocument(workspace) ??
    replayReviewHistory(
      workspace.history,
      workspace.cursor,
      source,
      reviewDocumentBaseline(workspace)
    );
  const { sequence, advancedContent } = document;
  const selected = sequence && singleOriginal(sequence, !!size);
  if (!selected) return null;
  const { original } = selected;
  if (
    original.assetId !== workspace.sourceAssetId ||
    original.mediaId !== (workspace.sourceMediaId ?? aggregateId) ||
    original.size !== source.size ||
    original.width !== source.width ||
    original.height !== source.height ||
    original.duration !== source.duration ||
    !sameReviewVideoContainer(original.mimeType, source.mimeType) ||
    document.edits.length ||
    document.annotations.length ||
    document.canvasComments.length ||
    advancedContent.interactionTimeline?.presses.length ||
    advancedContent.interactionTimeline?.overrides.length
  )
    return null;
  const applied = { ...projectSequenceVisuals(sequence, advancedContent), ui: advanced.ui };
  const features = resolveQuickEditExportPlan({
    advanced: applied,
    document: selected.copySequence ? { ...document, sequence: selected.copySequence } : document,
    originalAudioPresent: true,
    peakReductionApplied: !!reviewOutputPeakDips(document, advanced.ui, false)?.length,
  });
  const background = applied.background;
  if (
    features.kind !== 'ready' ||
    features.audio !== 'copy' ||
    features.reasons.length !== 1 ||
    features.reasons[0] !== 'background' ||
    !background.enabled ||
    background.type !== 'solid' ||
    background.motion ||
    background.layout.shadow ||
    background.layout.blur ||
    !/^#[a-f0-9]{6}(?:ff)?$/i.test(background.color)
  )
    return null;
  const { padding, cornerRadius } = background.layout;
  return {
    target: { aggregateId, generation, revision },
    ...selected,
    background: {
      enabled: true,
      type: 'solid',
      color: background.color.slice(0, 7).toLowerCase(),
      layout: { padding, cornerRadius },
    } satisfies BackgroundRecipe['review']['background'],
  };
}

function describe(
  selected: NonNullable<ReturnType<typeof projection>>,
  sha256: string,
  size?: SizeMp4Plan
) {
  const { generation, revision } = selected.target;
  const { width, height, durationUs } = size ?? geometry;
  const value = {
    recipeVersion: 1,
    engine: 'sniptale-1',
    generation,
    revision,
    source: { sha256, ...media, width, height, durationUs },
    range: { startUs: 0, endUs: durationUs },
    review: {
      background: selected.background,
      ...(selected.position ? { position: selected.position } : {}),
    },
  } as const;
  if (!(size ? sizeRecipeSchema : backgroundRecipeSchema).safeParse(value).success)
    throw new Error('unsupported');
  const recipe = new Blob([JSON.stringify(value, null, 2), '\n'], { type: 'application/json' });
  return { value, recipe };
}

/** Synchronous eligibility for the same applied revision that preparation consumes. */
export function projectBackground(snapshot: VideoWorkspaceSnapshot, size?: SizeMp4Plan) {
  try {
    const selected = projection(snapshot, size);
    if (selected && size) {
      // A descriptor digest has fixed width. Check the full budget before a capability probe.
      const { recipe } = describe(selected, '0'.repeat(64), size);
      if (recipe.size + selected.original.size > maxInput) return null;
    }
    return selected;
  } catch {
    return null;
  }
}

async function descriptor(blob: Blob, signal: AbortSignal) {
  signal.throwIfAborted();
  const sha256 = await hashResidencyBlob(blob, () => signal.throwIfAborted());
  signal.throwIfAborted();
  return { sha256, bytes: blob.size };
}

/** The caller holds the asset read lease through upload. Only Gallery probes local decode. */
export async function prepareBackgroundRecipe(
  snapshot: VideoWorkspaceSnapshot,
  key: string,
  signal: AbortSignal,
  inspect: boolean,
  plan: RenderPreparation['plan'],
  bitrate?: number
) {
  signal.throwIfAborted();
  const size = plan.profileId === sizeMp4Profile.id ? sizeMp4PlanSchema.parse(plan) : undefined;
  const selected = projectBackground(snapshot, size);
  if (!selected || !prepareRenderSchema.shape.key.safeParse(key).success)
    throw new Error('unsupported');
  const { original, target } = selected;
  const { generation, revision } = target;
  const entry = await getMediaLibraryEntry(original.mediaId);
  signal.throwIfAborted();
  if (
    entry?.source.kind !== 'recording' ||
    entry.lifecycle?.trashedAt !== undefined ||
    entry.recordingGroup ||
    entry.recordingMetadata ||
    entry.id !== original.mediaId
  )
    throw new Error('stale');
  const { recordingId } = entry.source;
  const recording = await getRecording(recordingId);
  signal.throwIfAborted();
  if (
    !recording ||
    recording.id !== recordingId ||
    recording.lifecycle?.trashedAt !== undefined ||
    recording.recordingGroup ||
    recording.recordingMetadata ||
    recording.file.size !== original.size ||
    !matchesSequenceMedia(original, entry, recording)
  )
    throw new Error('stale');
  const telemetry = await getRecordingTelemetry(recordingId);
  signal.throwIfAborted();
  if (telemetry) throw new Error('unsupported');
  const source = recording.file;
  if (inspect) {
    try {
      if (size) await inspectSizeSource(source, signal, size);
      else await inspectDesktopSource(source, signal);
      if (size || plan.profileId === managedMp4Profile.id) {
        const bytes = await inspectManagedAudio(source, signal, size);
        if (size && bitrate !== undefined && localSizeBitrate(size, bytes) !== bitrate)
          throw new Error('unsupported');
      }
    } catch {
      signal.throwIfAborted();
      throw new Error('unsupported');
    }
  }
  const resource = await descriptor(source, signal);
  const { value, recipe } = describe(selected, resource.sha256, size);
  if (source.size + recipe.size > maxInput) throw new Error('unsupported');
  const prepare = prepareRenderSchema.parse({
    op: 'prepare',
    key,
    snapshot: {
      revision,
      generation,
      recipe: await descriptor(recipe, signal),
      resources: [resource],
      engine: value.engine,
      recipeVersion: value.recipeVersion,
      features: selected.position ? ['background', 'window'] : ['background'],
    },
    plan,
  });
  const matches = size
    ? matchesSizeRecipe(prepare, sizeRecipeSchema.parse(value))
    : plan.profileId === managedMp4Profile.id
      ? matchesManagedRecipe(prepare, value)
      : matchesBackgroundRecipe(prepare, value);
  if (!matches) throw new Error('unsupported');
  return { prepare, mediaId: original.mediaId, sourceAssetId: original.assetId, recipe, source };
}

export async function prepareServerExport(
  snapshot: VideoWorkspaceSnapshot,
  key: string,
  signal: AbortSignal,
  inspect: boolean,
  fps: number,
  container: 'webm' | 'mp4' | SizeProbe = 'webm'
) {
  const input = await prepareBackgroundRecipe(
    snapshot,
    key,
    signal,
    inspect,
    typeof container === 'string' ? serverProfilePlan(fps, container) : container.plan,
    typeof container === 'string' ? undefined : container.bitrate
  );
  if (
    input.prepare.plan.fps.numerator !== fps ||
    !localPreparationSchema.safeParse(input.prepare).success
  )
    throw new Error('unsupported');
  return input;
}
