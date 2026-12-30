import {
  createProjectAssetMediaId,
  createProjectExportMediaId,
  createRecordingMediaId,
} from '../../../features/media-hub/media-id';
import { sameReviewValue } from '../../../features/video/review/history-value';
import { replayReviewHistory } from '../../../features/video/review/document';
import type { SequenceSource } from '../../../features/video/review/montage/model';
import {
  isSequenceVideo,
  sameSequenceContainer,
} from '../../../features/video/review/source-identity';
import type { AssetRef } from '../assets/contracts';
import {
  MEDIA_LIBRARY_STORE,
  PROJECT_ASSETS_STORE,
  PROJECT_EXPORTS_STORE,
  STORE_NAME,
} from '../infrastructure/indexed-db/core.stores';
import { parseMediaLibraryEntry } from '../media-library/read-guards';
import type { MediaLibraryEntry } from '../media-library/contracts';
import { parseProjectAssetEntry, parseProjectExportEntry } from '../projects/read-guards';
import { parseRecordingEntry } from '../recordings/index.guards';
import { VideoWorkspaceError, type RampWorkspace, type VideoWorkspace } from './contracts';

type SourceStore =
  | typeof MEDIA_LIBRARY_STORE
  | typeof PROJECT_ASSETS_STORE
  | typeof PROJECT_EXPORTS_STORE
  | typeof STORE_NAME;

interface SourceTransaction {
  objectStore(name: SourceStore): { get(id: string): Promise<unknown> };
}

/** A local source has one immutable descriptor, including in the redo tail. */
export function retainedSequenceSources(
  workspace: Pick<VideoWorkspace | RampWorkspace, 'formatVersion' | 'baseline' | 'history'>
): readonly SequenceSource[] {
  if (workspace.formatVersion !== 5 && workspace.formatVersion !== 7) return [];
  const sequence = workspace.baseline?.sequence;
  if (!sequence) throw new VideoWorkspaceError('invalid');
  const sources = new Map<string, SequenceSource>();
  function retain(source: SequenceSource) {
    const known = sources.get(source.id);
    if (known && !sameReviewValue(source, known)) throw new VideoWorkspaceError('changed-source');
    sources.set(source.id, source);
  }
  sequence.sources.forEach(retain);
  for (const operation of workspace.history) {
    if (operation.target !== 'sequence') continue;
    operation.change.sources?.before.forEach(retain);
    operation.change.sources?.after.forEach(retain);
  }
  return [...sources.values()];
}

/** A transport carrier can change after edits without changing the project's identity. */
export function sequenceCarrier(
  workspace: Pick<
    VideoWorkspace | RampWorkspace,
    'formatVersion' | 'baseline' | 'history' | 'cursor' | 'source'
  >
): SequenceSource | undefined {
  if (workspace.formatVersion !== 5 && workspace.formatVersion !== 7) return undefined;
  const { history, cursor, source, baseline } = workspace;
  const current = replayReviewHistory(history, cursor, source, baseline);
  const active = current.sequence?.sources;
  const video = active?.find(isSequenceVideo);
  if (video) return video;
  const retained = retainedSequenceSources(workspace);
  return retained.find(isSequenceVideo) ?? active?.[0] ?? retained[0];
}

/** Facts from the catalogue, original bytes and recording row, supplied independently of the edit. */
export interface SequenceOriginal {
  media: Pick<MediaLibraryEntry, 'id' | 'kind' | 'size' | 'mimeType' | 'source' | 'recordingGroup'>;
  ref: Pick<AssetRef, 'assetId' | 'size' | 'mimeType'>;
  recordingGroup?: MediaLibraryEntry['recordingGroup'];
}

function sameRecordingGroup(
  group: MediaLibraryEntry['recordingGroup'],
  catalog: MediaLibraryEntry['recordingGroup']
) {
  return (
    group?.groupId === catalog?.groupId &&
    group?.startedAt === catalog?.startedAt &&
    group?.role === catalog?.role
  );
}

/** The first-sample time is immutable even for a source reachable only by Redo. */
export function matchesSequenceOriginal(item: SequenceSource, original: SequenceOriginal): boolean {
  return (
    sameRecordingGroup(original.recordingGroup, original.media.recordingGroup) &&
    matchesSequenceMedia(item, original.media, original.ref)
  );
}

/** Match immutable media identity for an admitted row, archive carrier or frozen capture. */
export function matchesSequenceMedia(
  item: SequenceSource,
  media: SequenceOriginal['media'],
  ref: SequenceOriginal['ref']
): boolean {
  if (
    media.id !== item.mediaId ||
    media.size !== item.size ||
    !sameSequenceContainer(item, media.mimeType) ||
    ref.assetId !== item.assetId ||
    ref.size !== item.size ||
    !sameSequenceContainer(item, ref.mimeType)
  )
    return false;
  const owner = media.source;
  const group = media.recordingGroup;
  if (owner.kind !== 'recording' && (item.recording || group)) return false;
  switch (owner.kind) {
    case 'recording':
      return (
        (media.kind === 'recording' ||
          media.kind === 'video' ||
          (media.kind === 'audio' && group?.role === 'microphone')) &&
        createRecordingMediaId(owner.recordingId) === media.id &&
        (group
          ? item.recording?.id === owner.recordingId &&
            item.recording.groupId === group.groupId &&
            item.recording.startedAt === group.startedAt &&
            item.recording.role === (group.role === 'webcam' ? 'camera' : group.role)
          : !item.recording)
      );
    case 'project-asset':
      return media.kind === 'video' && createProjectAssetMediaId(owner.projectAssetId) === media.id;
    case 'project-export':
      return (
        (media.kind === 'video' || media.kind === 'export') &&
        createProjectExportMediaId(owner.exportId) === media.id
      );
    case 'screenshot':
    case 'stored-asset':
    case 'web-snapshot':
      return false;
  }
}

async function assertOriginal(tx: SourceTransaction, item: SequenceSource, retained: boolean) {
  if (!item.mediaId) throw new VideoWorkspaceError('invalid');
  const media = parseMediaLibraryEntry(await tx.objectStore(MEDIA_LIBRARY_STORE).get(item.mediaId));
  if (!media || (!retained && media.lifecycle?.trashedAt !== undefined))
    throw new VideoWorkspaceError('missing-media');
  // Catalogue geometry can be absent, cached before rotation, or rounded. The bytes
  // belong to the recording, project file, or export row in this same transaction.
  const owner = media.source;
  const checkFile = (file: { assetId: string; size: number; mimeType?: string }) => {
    if (!matchesSequenceMedia(item, media, { ...file, mimeType: file.mimeType ?? 'video/webm' }))
      throw new VideoWorkspaceError('changed-source');
  };
  switch (owner.kind) {
    case 'recording': {
      const row = parseRecordingEntry(await tx.objectStore(STORE_NAME).get(owner.recordingId));
      if (!row || (!retained && row.lifecycle?.trashedAt !== undefined))
        throw new VideoWorkspaceError('missing-media');
      if (
        row.id !== owner.recordingId ||
        !sameRecordingGroup(row.recordingGroup, media.recordingGroup)
      )
        throw new VideoWorkspaceError('changed-source');
      checkFile(row);
      return;
    }
    case 'project-asset': {
      const row = parseProjectAssetEntry(
        await tx.objectStore(PROJECT_ASSETS_STORE).get(owner.projectAssetId)
      );
      if (!row) throw new VideoWorkspaceError('missing-media');
      if (row.id !== owner.projectAssetId) throw new VideoWorkspaceError('changed-source');
      checkFile(row);
      return;
    }
    case 'project-export': {
      const row = parseProjectExportEntry(
        await tx.objectStore(PROJECT_EXPORTS_STORE).get(owner.exportId)
      );
      if (!row) throw new VideoWorkspaceError('missing-media');
      if (row.id !== owner.exportId || row.projectId !== owner.projectId)
        throw new VideoWorkspaceError('changed-source');
      checkFile(row);
      return;
    }
    case 'screenshot':
    case 'stored-asset':
    case 'web-snapshot':
      throw new VideoWorkspaceError('invalid');
  }
}

/** Read-only admission. A new workspace cannot borrow another generation's access to Trash. */
export async function assertSequenceSources(
  tx: SourceTransaction,
  next: VideoWorkspace | RampWorkspace,
  previous?: VideoWorkspace | RampWorkspace
): Promise<void> {
  if (next.formatVersion !== 5 && next.formatVersion !== 7) return;
  if (
    previous &&
    (previous.aggregateId !== next.aggregateId || previous.generation !== next.generation)
  )
    throw new VideoWorkspaceError('conflict');
  const sources = retainedSequenceSources(next);
  const known = new Map(
    (previous === next ? sources : previous ? retainedSequenceSources(previous) : []).map(
      (source) => [source.id, source]
    )
  );
  for (const source of sources) {
    const old = known.get(source.id);
    if (old && !sameReviewValue(old, source)) throw new VideoWorkspaceError('changed-source');
    await assertOriginal(tx, source, !!old);
    known.delete(source.id);
  }
  for (const released of known.values()) await assertOriginal(tx, released, true);
}
