import { legacyQuickEditProjectId } from '../../composition/persistence/media-library/legacy-projects';
import { ensureNativeEditingRootAvailable } from '../sync-transfer/editing-admission';
import { createReviewRecordingHistoryProject } from './recording-review';
import { projectRecordingObservationClock } from '../../features/video/project/observation-clock';
import { ALL_FORMATS, BlobSource, Input } from 'mediabunny';
import { getMediaLibraryEntry } from '../../composition/persistence/media-library';
import { getRecording } from '../../composition/persistence/recordings';
import { getRecordingTelemetry } from '../../composition/persistence/recordings/telemetry';
import { getProjectAsset } from '../../composition/persistence/projects';
import { getProjectExport } from '../../composition/persistence/projects/index.exports';
import type { VideoWorkspaceDiagnostic } from '../../composition/persistence/review-workspaces/parser';
import {
  readVideoWorkspace,
  readVideoWorkspaceOpening,
  VideoWorkspaceError,
} from '../../composition/persistence/review-workspaces/store';
import { parseReviewSource } from '../../features/video/review/validation';
import type { MediaAssetSource } from '../../composition/persistence/media-library/contracts';
import { parseReviewProvenance } from '../../features/video/review/provenance';
import type { ReviewSource } from '../../features/video/review/types';

/** Immutable recording identity used for later history publication. */
export interface ReviewRecordingHistorySource {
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
export async function inspectReviewVideo(file: File, signal: AbortSignal) {
  signal.throwIfAborted();
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  const dispose = () => input.dispose();
  signal.addEventListener('abort', dispose, { once: true });
  try {
    const track = await input.getPrimaryVideoTrack();
    signal.throwIfAborted();
    if (!track) throw new VideoReviewLoadError('metadata', 'missing-track');
    const declaredDuration = await input.getDurationFromMetadata();
    signal.throwIfAborted();
    const [duration, width, height, mimeType] = await Promise.all([
      declaredDuration !== null && Number.isFinite(declaredDuration) && declaredDuration > 0
        ? Promise.resolve(declaredDuration)
        : input.computeDuration(),
      track.getDisplayWidth(),
      track.getDisplayHeight(),
      input.getMimeType(),
    ]);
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
    return { source, provenance: parseReviewProvenance(metadata.comment) };
  } finally {
    signal.removeEventListener('abort', dispose);
    input.dispose();
  }
}

/** Loads the exact original bytes and prepares an editor without publishing a new project. */
export async function loadVideoReviewSource(
  aggregateId: string,
  signal: AbortSignal,
  newProjectSource?: string,
  requireExisting = false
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
    const sourceMediaId = existing
      ? (existing.workspace.sourceMediaId ?? aggregateId)
      : (newProjectSource ?? aggregateId);
    const media = await getMediaLibraryEntry(sourceMediaId);
    signal.throwIfAborted();
    if (!media?.mimeType.startsWith('video/'))
      throw new VideoReviewLoadError('library', 'unavailable');
    if (requireExisting) {
      await ensureNativeEditingRootAvailable({ rootKind: 'video-review', rootId: targetId });
      signal.throwIfAborted();
    }
    if (!existing && !newProjectSource) {
      const migratedId = legacyQuickEditProjectId({ id: sourceMediaId, source: media.source });
      const migrated = await readVideoWorkspace(migratedId);
      signal.throwIfAborted();
      if (
        migrated?.workspace.aggregateId === migratedId &&
        migrated.workspace.sourceMediaId === sourceMediaId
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
    if (!original) throw new VideoReviewLoadError('source', 'unavailable');
    stage = 'metadata';
    const { source, provenance } = await inspectReviewVideo(original.file, signal);
    signal.throwIfAborted();
    stage = 'telemetry';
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
    stage = 'workspace';
    const sourceKind = media.source.kind === 'project-export' ? 'export' : media.source.kind;
    const id =
      existing || newProjectSource
        ? targetId
        : `${sourceKind}:quick-project:${crypto.randomUUID()}`;
    const opening = await readVideoWorkspaceOpening({
      aggregateId: id,
      ...(existing ? { requireExisting: true } : { sourceMediaId }),
      ...(newProjectSource ? { sourceMediaId: newProjectSource } : {}),
      source,
      expectedSourceAssetId: original.assetId,
    });
    signal.throwIfAborted();
    return {
      file: original.file,
      filename: opening.snapshot.workspace.project?.name ?? media.filename,
      source,
      ...(provenance ? { provenance } : {}),
      ...opening,
      telemetry,
      ...(media.source.kind === 'recording' && !media.recordingMetadata
        ? {
            recordingHistorySource: {
              recordingId: media.source.recordingId,
              assetId: original.assetId,
              filename: media.filename,
            },
          }
        : {}),
      ...(historyProject ? { historyProject } : {}),
      ...(media.recordingMetadata ? { recordingMetadata: media.recordingMetadata } : {}),
    };
  } catch (error) {
    signal.throwIfAborted();
    throw toVideoReviewLoadError(error, stage, loadFailureReason(error));
  }
}
