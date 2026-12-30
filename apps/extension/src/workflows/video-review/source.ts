import { isSequenceWorkspace } from '../../composition/persistence/review-workspaces/contracts';
import { legacyQuickEditProjectId } from '../../composition/persistence/media-library/legacy-projects';
import { ensureNativeEditingRootAvailable } from '../sync-transfer/editing-admission';
import { hasOnlyMissingReviewOriginals } from '../sync-transfer/native-residency';
import { createReviewRecordingHistoryProject } from './recording-review';
import { projectRecordingObservationClock } from '../../features/video/project/observation-clock';
import { withOriginalInput } from './original-source';
import { recordingSetDuration } from './recording-set';
import { getMediaLibraryEntry } from '../../composition/persistence/media-library';
import { getRecording } from '../../composition/persistence/recordings';
import { getRecordingTelemetry } from '../../composition/persistence/recordings/telemetry';
import { getProjectAsset } from '../../composition/persistence/projects';
import { getProjectExport } from '../../composition/persistence/projects/index.exports';
import {
  getAdmittedVideoWorkspaceDocument,
  type VideoWorkspaceDiagnostic,
} from '../../composition/persistence/review-workspaces/parser';
import type { VideoWorkspaceSnapshot } from '../../composition/persistence/review-workspaces/contracts';
import {
  matchesSequenceMedia,
  retainedSequenceSources,
} from '../../composition/persistence/review-workspaces/sequence-sources';
import {
  readVideoWorkspace,
  readVideoWorkspaceOpening,
  VideoWorkspaceError,
} from '../../composition/persistence/review-workspaces/store';
import { parseReviewSource } from '../../features/video/review/validation';
import {
  isSequenceVideo,
  parseSequenceSourceFacts,
} from '../../features/video/review/source-identity';
import { replayReviewHistory } from '../../features/video/review/document';
import { sameReviewValue } from '../../features/video/review/history-value';
import type { ReviewSequence, SequenceSource } from '../../features/video/review/montage/model';
import type {
  MediaAssetSource,
  MediaLibraryEntry,
} from '../../composition/persistence/media-library/contracts';
import { parseReviewProvenance } from '../../features/video/review/provenance';
import type { ReviewSource } from '../../features/video/review/types';

/** Immutable recording identity used for later history publication. */
interface ReviewRecordingHistorySource {
  recordingId: string;
  assetId: string;
  filename: string;
}

/** Refreshes history without reopening the workspace or decoding its media. */
export async function refreshVideoReviewRecordingHistory(
  identity: ReviewRecordingHistorySource,
  source: ReviewSource,
  signal: AbortSignal
) {
  signal.throwIfAborted();
  const recording = await getRecording(identity.recordingId);
  signal.throwIfAborted();
  if (!recording || recording.assetId !== identity.assetId)
    throw new VideoReviewLoadError('telemetry', 'changed-source');
  const raw = await getRecordingTelemetry(identity.recordingId);
  signal.throwIfAborted();
  const telemetry = raw ? projectRecordingObservationClock(raw) : null;
  const historyProject = telemetry
    ? createReviewRecordingHistoryProject(telemetry, source, identity.filename)
    : null;
  return { telemetry, historyProject };
}

type ReviewLoadStage = 'library' | 'source' | 'metadata' | 'telemetry' | 'workspace' | 'session';
type ReviewLoadReason =
  | 'unavailable'
  | 'invalid-metadata'
  | 'missing-track'
  | 'invalid'
  | 'conflict'
  | 'missing-media'
  | 'changed-source'
  | 'quota'
  | 'storage'
  | 'unknown';

/** Fixed diagnostic vocabulary; never retains source identifiers, content or raw exceptions. */
export class VideoReviewLoadError extends Error {
  constructor(
    public readonly stage: ReviewLoadStage,
    public readonly reason: ReviewLoadReason,
    public readonly diagnostic?: VideoWorkspaceDiagnostic
  ) {
    super(`video-review-open:${stage}:${reason}`);
  }
}

/** Preserves typed workspace validation failures as workspace-stage load errors without losing fallbacks. */
export function toVideoReviewLoadError(
  error: unknown,
  fallbackStage: ReviewLoadStage,
  fallbackReason: ReviewLoadReason = 'unknown'
): VideoReviewLoadError {
  if (error instanceof VideoReviewLoadError) return error;
  if (error instanceof VideoWorkspaceError && error.code === 'invalid' && error.diagnostic) {
    return new VideoReviewLoadError('workspace', error.code, error.diagnostic);
  }
  return new VideoReviewLoadError(fallbackStage, fallbackReason);
}

function loadFailureReason(error: unknown): ReviewLoadReason {
  if (
    error &&
    typeof error === 'object' &&
    'code' in error &&
    (error.code === 'invalid' ||
      error.code === 'conflict' ||
      error.code === 'missing-media' ||
      error.code === 'changed-source')
  )
    return error.code;
  if (error instanceof DOMException) {
    if (error.name === 'QuotaExceededError') return 'quota';
    if (
      ['NotFoundError', 'InvalidStateError', 'NotReadableError', 'UnknownError'].includes(
        error.name
      )
    )
      return 'storage';
  }
  return 'unknown';
}

/** Reads validated Library source locators without publishing or changing their ownership. */
export async function readReviewMediaOriginal(source: MediaAssetSource) {
  if (source.kind === 'recording') return getRecording(source.recordingId);
  if (source.kind === 'project-export') return getProjectExport(source.exportId);
  if (source.kind === 'project-asset') {
    const result = await getProjectAsset(source.projectAssetId);
    return result.status === 'ready' ? result.entry : undefined;
  }
  return undefined;
}

/** Inspects one immutable video source, releasing the decoder on cancellation and failure. */
export async function inspectReviewVideo(
  file: File,
  signal: AbortSignal,
  retained?: SequenceSource
) {
  return withOriginalInput(file, signal, async (input) => {
    const track = await input.getPrimaryVideoTrack();
    signal.throwIfAborted();
    if (!track) throw new VideoReviewLoadError('metadata', 'missing-track');
    const declaredDuration = await input.getDurationFromMetadata();
    signal.throwIfAborted();
    const [metadataDuration, width, height, mimeType, audio] = await Promise.all([
      declaredDuration !== null && Number.isFinite(declaredDuration) && declaredDuration > 0
        ? Promise.resolve(declaredDuration)
        : input.computeDuration(),
      track.getDisplayWidth(),
      track.getDisplayHeight(),
      input.getMimeType(),
      input.getPrimaryAudioTrack(),
    ]);
    signal.throwIfAborted();
    // Only the retained set layer uses the recording ID as its sequence ID. This selects
    // the clock, never authority. Asset, media, codec, geometry and duration still have to match.
    const duration =
      retained?.recording &&
      retained.id === retained.recording.id &&
      /^recording-[0-9a-f]{64}$/.test(retained.id) &&
      retained.recording.startedAt !== undefined &&
      mimeType.startsWith('video/mp4;')
        ? await recordingSetDuration(input, file, signal, retained.duration, audio !== null)
        : metadataDuration;
    signal.throwIfAborted();
    const source = parseReviewSource({
      duration,
      width: Math.round(width),
      height: Math.round(height),
      mimeType,
      size: file.size,
    });
    if (!source) throw new VideoReviewLoadError('metadata', 'invalid-metadata');
    const metadata = await input.getMetadataTags();
    signal.throwIfAborted();
    return {
      source,
      hasAudio: audio !== null,
      provenance: parseReviewProvenance(metadata.comment),
    };
  });
}

function sequenceDescriptor(
  media: MediaLibraryEntry,
  source: ReviewSource,
  identity: Pick<SequenceSource, 'id' | 'assetId' | 'mediaId' | 'hasAudio'>
): SequenceSource {
  const group = media.recordingGroup;
  return {
    ...source,
    ...identity,
    ...(media.source.kind === 'recording' && group
      ? {
          recording: {
            id: media.source.recordingId,
            groupId: group.groupId,
            ...(group.startedAt !== undefined && { startedAt: group.startedAt }),
            role: group.role === 'webcam' ? 'camera' : group.role,
          },
        }
      : {}),
  };
}

async function inspectMicrophone(file: File, signal: AbortSignal) {
  return withOriginalInput(file, signal, async (input) => {
    const [audio, video, mimeType, declared] = await Promise.all([
      input.getPrimaryAudioTrack(),
      input.getPrimaryVideoTrack(),
      input.getMimeType(),
      input.getDurationFromMetadata(),
    ]);
    signal.throwIfAborted();
    if (!audio || video) throw new VideoReviewLoadError('metadata', 'missing-track');
    const duration =
      declared !== null && Number.isFinite(declared) && declared > 0
        ? declared
        : await input.computeDuration();
    signal.throwIfAborted();
    const source = parseSequenceSourceFacts({
      duration,
      width: 0,
      height: 0,
      mimeType,
      size: file.size,
      hasAudio: true,
      recording: { role: 'microphone' },
    });
    if (!source) throw new VideoReviewLoadError('metadata', 'invalid-metadata');
    return { source, hasAudio: true };
  });
}

/** Try normal recovery first. Only the absence of a retained file can allow a partial opening. */
async function prepareReviewOriginals(
  root: { rootKind: 'video-review' | 'media'; rootId: string },
  signal: AbortSignal,
  retained?: () => ReadonlySet<string>
) {
  try {
    await ensureNativeEditingRootAvailable(root);
    signal.throwIfAborted();
    return true;
  } catch (error) {
    signal.throwIfAborted();
    if (!retained || !(await hasOnlyMissingReviewOriginals(root, retained()))) throw error;
    signal.throwIfAborted();
    return false;
  }
}

/** Recheck the Gallery owner for insertion, including when a retained clip already uses its file. */
export async function readReviewSequenceMaterial(
  mediaId: string,
  signal: AbortSignal,
  retained?: SequenceSource
) {
  const { source, file } = await readSequenceFile(mediaId, signal, retained);
  return { source, file };
}

async function readSequenceFile(mediaId: string, signal: AbortSignal, retained?: SequenceSource) {
  signal.throwIfAborted();
  const media = await getMediaLibraryEntry(mediaId);
  signal.throwIfAborted();
  const microphone =
    media?.source.kind === 'recording' && media.recordingGroup?.role === 'microphone';
  if (
    !media ||
    media.id !== mediaId ||
    (!microphone && !media.mimeType.startsWith('video/')) ||
    (!retained && media.lifecycle?.trashedAt !== undefined)
  )
    throw new VideoReviewLoadError('library', 'unavailable');
  const ready = await prepareReviewOriginals(
    { rootKind: 'media', rootId: mediaId },
    signal,
    retained?.mediaId === mediaId ? () => new Set([retained.assetId]) : undefined
  );
  if (!ready) throw new VideoReviewLoadError('source', 'missing-media');
  const original = await readReviewMediaOriginal(media.source);
  signal.throwIfAborted();
  if (!original) throw new VideoReviewLoadError('source', 'unavailable');
  const { source, hasAudio } = microphone
    ? await inspectMicrophone(original.file, signal)
    : await inspectReviewVideo(original.file, signal, retained);
  signal.throwIfAborted();
  const item =
    retained ??
    sequenceDescriptor(media, source, {
      id: crypto.randomUUID(),
      assetId: original.assetId,
      mediaId,
      hasAudio,
    });
  if (
    !matchesSequenceMedia(item, media, { ...source, assetId: original.assetId }) ||
    item.hasAudio !== hasAudio ||
    !sameReviewValue(parseSequenceSourceFacts(item), source)
  )
    throw new VideoReviewLoadError('source', 'changed-source');
  return { source: item, file: original.file, media, facts: source };
}

/** The opening file belongs to this cursor, even after the initial recording has been removed. */
function sequenceOpeningSource({ workspace }: VideoWorkspaceSnapshot): SequenceSource | undefined {
  if (!workspace.baseline?.sequence) throw new VideoReviewLoadError('workspace', 'invalid');
  const { sequence } =
    getAdmittedVideoWorkspaceDocument(workspace) ??
    replayReviewHistory(workspace.history, workspace.cursor, workspace.source, workspace.baseline);
  if (!sequence) throw new VideoReviewLoadError('workspace', 'invalid');
  return sequenceVideoSource(sequence);
}

/** Use the same first active clip for opening and for a local export that can precede Save. */
export function sequenceVideoSource(sequence: ReviewSequence): SequenceSource | undefined {
  const videos = sequence.sources.filter(isSequenceVideo);
  if (!videos.length) return undefined;
  const active = sequence.tracks
    .map((track) => track.clips.find((clip) => !clip.cut))
    .find((clip) => clip !== undefined);
  const selected = active ? videos.find((source) => source.id === active.sourceId) : videos[0];
  if (!selected?.mediaId) throw new VideoReviewLoadError('workspace', 'missing-media');
  return selected;
}

/** Loads the exact original bytes and prepares an editor without publishing a new project. */
export async function loadVideoReviewSource(
  aggregateId: string,
  signal: AbortSignal,
  newProjectSource?: string,
  requireExisting = false,
  mode?: 'sequence' | { exportSource: SequenceSource }
): Promise<Exclude<Awaited<ReturnType<typeof loadReviewOpening>>, { workspaceOnly: true }>> {
  if (typeof mode === 'object' && !newProjectSource) {
    const before = await readExportWorkspace(aggregateId, signal);
    const material = await readExportMaterial(mode.exportSource, signal);
    const { snapshot, filename } = await readExportWorkspace(aggregateId, signal);
    if (
      before.snapshot.workspace.generation !== snapshot.workspace.generation ||
      before.snapshot.workspace.revision !== snapshot.workspace.revision
    )
      throw new VideoReviewLoadError('workspace', 'conflict');
    return { ...material, snapshot, filename };
  }
  const loaded = await loadReviewOpening(
    aggregateId,
    signal,
    newProjectSource,
    requireExisting,
    typeof mode === 'object' ? 'sequence' : mode
  );
  if ('workspaceOnly' in loaded) throw new VideoReviewLoadError('workspace', 'missing-media');
  if (typeof mode === 'object' && !sameReviewValue(mode.exportSource, loaded.sequenceSource)) {
    const { snapshot, filename, original, sequenceSource } = loaded;
    if (!original || !sequenceSource) throw new VideoReviewLoadError('workspace', 'conflict');
    const material = await readExportMaterial(mode.exportSource, signal);
    // Preparing B can outlive a restore of A. Compare A's identity, not the ephemeral draft.
    try {
      const current = await readVideoWorkspaceOpening({
        aggregateId,
        sourceMediaId: original.mediaId,
        source: loaded.source,
        expectedSourceAssetId: sequenceSource.assetId,
        sequenceSource,
      });
      signal.throwIfAborted();
      if (!sameReviewValue(original, current.original))
        throw new VideoReviewLoadError('workspace', 'conflict');
    } catch (error) {
      signal.throwIfAborted();
      throw toVideoReviewLoadError(error, 'workspace', loadFailureReason(error));
    }
    return { ...material, snapshot, filename, original };
  }
  return loaded;
}

function workspaceOpening(snapshot: VideoWorkspaceSnapshot, aggregateId: string) {
  const { project } = snapshot.workspace;
  if (
    !project ||
    project.lifecycle.trashedAt !== undefined ||
    snapshot.workspace.aggregateId !== aggregateId
  )
    throw new VideoReviewLoadError('workspace', 'unavailable');
  return { workspaceOnly: true as const, snapshot, filename: project.name };
}

/** A saved empty sequence still owns Undo and can accept new material without a placeholder file. */
export function loadVideoReviewSequenceOpening(
  aggregateId: string,
  signal: AbortSignal,
  newProjectSource?: string,
  requireExisting = false
) {
  return loadReviewOpening(aggregateId, signal, newProjectSource, requireExisting, 'sequence');
}

async function reopenAfterMissingFile(existing: VideoWorkspaceSnapshot, signal: AbortSignal) {
  const { aggregateId, generation } = existing.workspace;
  const saved = await readVideoWorkspace(aggregateId);
  signal.throwIfAborted();
  if (!saved || saved.workspace.generation !== generation)
    throw new VideoReviewLoadError('workspace', 'conflict');
  return workspaceOpening(saved, aggregateId);
}

async function loadReviewOpening(
  aggregateId: string,
  signal: AbortSignal,
  newProjectSource: string | undefined,
  requireExisting: boolean,
  mode?: 'sequence'
) {
  let stage: ReviewLoadStage = 'library';
  try {
    signal.throwIfAborted();
    let targetId = aggregateId;
    let existing = await readVideoWorkspace(targetId);
    signal.throwIfAborted();
    if (
      requireExisting &&
      (!existing ||
        existing.workspace.aggregateId !== aggregateId ||
        existing.workspace.project?.lifecycle.trashedAt !== undefined)
    )
      throw new VideoReviewLoadError('library', 'unavailable');
    if (mode === 'sequence' && existing && !isSequenceWorkspace(existing.workspace))
      throw new VideoReviewLoadError('workspace', 'invalid');
    const selected =
      existing && isSequenceWorkspace(existing.workspace)
        ? sequenceOpeningSource(existing)
        : undefined;
    if (existing && isSequenceWorkspace(existing.workspace) && !selected) {
      if (mode !== 'sequence') throw new VideoReviewLoadError('workspace', 'missing-media');
      return workspaceOpening(existing, aggregateId);
    }
    const sourceMediaId = existing
      ? (selected?.mediaId ?? existing.workspace.sourceMediaId ?? aggregateId)
      : (newProjectSource ?? aggregateId);
    const media = await getMediaLibraryEntry(sourceMediaId);
    signal.throwIfAborted();
    if (!media?.mimeType.startsWith('video/'))
      throw new VideoReviewLoadError('library', 'unavailable');
    if (requireExisting) {
      const workspace = existing?.workspace;
      await prepareReviewOriginals(
        { rootKind: 'video-review', rootId: targetId },
        signal,
        mode === 'sequence' && workspace && isSequenceWorkspace(workspace)
          ? () => new Set(retainedSequenceSources(workspace).map((source) => source.assetId))
          : undefined
      );
    }
    if (!existing && !newProjectSource && !mode) {
      const migratedId = legacyQuickEditProjectId({ id: sourceMediaId, source: media.source });
      const migrated = await readVideoWorkspace(migratedId);
      signal.throwIfAborted();
      if (
        migrated?.workspace.aggregateId === migratedId &&
        migrated.workspace.sourceMediaId === sourceMediaId &&
        !isSequenceWorkspace(migrated.workspace)
      ) {
        existing = migrated;
        targetId = migratedId;
        await ensureNativeEditingRootAvailable({ rootKind: 'video-review', rootId: targetId });
        signal.throwIfAborted();
      }
    }
    stage = 'source';
    const original = await readReviewMediaOriginal(media.source);
    signal.throwIfAborted();
    // Keep an admitted project alive. The same session will try the other members on its view.
    if (!original && selected && existing && mode === 'sequence')
      return await reopenAfterMissingFile(existing, signal);
    if (!original) throw new VideoReviewLoadError('source', 'unavailable');
    stage = 'metadata';
    const { source, hasAudio, provenance } = await inspectReviewVideo(
      original.file,
      signal,
      selected
    );
    signal.throwIfAborted();
    if (selected && (selected.assetId !== original.assetId || selected.hasAudio !== hasAudio))
      throw new VideoReviewLoadError('source', 'changed-source');
    stage = 'telemetry';
    const recording = await readRecordingContext(media, source, original.assetId, signal);
    stage = 'workspace';
    const sourceKind = media.source.kind === 'project-export' ? 'export' : media.source.kind;
    const id =
      existing || newProjectSource
        ? targetId
        : `${sourceKind}:quick-project:${crypto.randomUUID()}`;
    const sequenceSource =
      selected ??
      (mode === 'sequence'
        ? sequenceDescriptor(media, source, {
            id: 'initial-source',
            mediaId: sourceMediaId,
            assetId: original.assetId,
            hasAudio,
          })
        : undefined);
    const opening = await readVideoWorkspaceOpening({
      aggregateId: id,
      ...(existing ? { requireExisting: true } : { sourceMediaId }),
      ...(selected
        ? { sourceMediaId }
        : newProjectSource
          ? { sourceMediaId: newProjectSource }
          : {}),
      ...(!existing && sequenceSource ? { sequenceSource } : {}),
      source,
      expectedSourceAssetId: original.assetId,
    });
    signal.throwIfAborted();
    if (
      isSequenceWorkspace(opening.snapshot.workspace) !== !!sequenceSource ||
      (sequenceSource && !existing && !opening.original) ||
      (selected &&
        (opening.snapshot.workspace.generation !== existing?.workspace.generation ||
          !sameReviewValue(selected, sequenceOpeningSource(opening.snapshot))))
    )
      throw new VideoReviewLoadError('workspace', 'conflict');
    return {
      file: original.file,
      filename: opening.snapshot.workspace.project?.name ?? media.filename,
      source,
      ...(sequenceSource ? { sequenceSource } : {}),
      ...(provenance ? { provenance } : {}),
      ...opening,
      ...recording,
    };
  } catch (error) {
    signal.throwIfAborted();
    throw toVideoReviewLoadError(error, stage, loadFailureReason(error));
  }
}

/** Check the saved project before remote preparation and recheck it after reading media. */
async function readExportWorkspace(aggregateId: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const snapshot = await readVideoWorkspace(aggregateId);
  signal.throwIfAborted();
  if (!snapshot || !isSequenceWorkspace(snapshot.workspace))
    throw new VideoReviewLoadError('workspace', 'unavailable');
  return workspaceOpening(snapshot, aggregateId);
}

/** Resolve both bytes and recording events from the local cursor, including unsaved Undo. */
async function readExportMaterial(sequenceSource: SequenceSource, signal: AbortSignal) {
  if (!sequenceSource.mediaId || !isSequenceVideo(sequenceSource))
    throw new VideoReviewLoadError('workspace', 'missing-media');
  const {
    file,
    media,
    facts: source,
  } = await readSequenceFile(sequenceSource.mediaId, signal, sequenceSource);
  const recording = await readRecordingContext(media, source, sequenceSource.assetId, signal);
  return { file, source, sequenceSource, ...recording };
}

async function readRecordingContext(
  media: MediaLibraryEntry,
  source: ReviewSource,
  assetId: string,
  signal: AbortSignal
) {
  const rawTelemetry =
    media.source.kind === 'recording' && !media.recordingMetadata
      ? await getRecordingTelemetry(media.source.recordingId)
      : undefined;
  signal.throwIfAborted();
  const telemetry =
    rawTelemetry &&
    (!media.recordingMetadata || rawTelemetry.cursorTrajectory || rawTelemetry.recordingEvents)
      ? projectRecordingObservationClock(rawTelemetry)
      : null;
  const historyProject = telemetry
    ? createReviewRecordingHistoryProject(telemetry, source, media.filename)
    : null;
  return {
    telemetry,
    ...(media.source.kind === 'recording' && !media.recordingMetadata
      ? {
          recordingHistorySource: {
            recordingId: media.source.recordingId,
            assetId,
            filename: media.filename,
          },
        }
      : {}),
    ...(historyProject ? { historyProject } : {}),
    ...(media.recordingMetadata ? { recordingMetadata: media.recordingMetadata } : {}),
  };
}
