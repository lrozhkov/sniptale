import {
  hasLegacyLibraryCapture,
  isUneditedLegacyImage,
  legacyImageProjectId,
  legacyQuickEditProjectId,
} from '../../../../composition/persistence/media-library/legacy-projects';
import { decodePortableImageHistory } from '../root-codecs/image-history';
import { hydratePersistedImageHistory } from '../../../../composition/persistence/image-workspaces/history-codec';
import {
  readImageWorkspaceIdentity,
  restoreImageWorkspaceIdentity,
} from '../../../../composition/persistence/image-workspaces/identity';
import { createRecordingEventsStore } from '../../../../composition/persistence/recordings/recording-events/store';
import { stageRecordingEventsStream } from '../../../../composition/persistence/recordings/recording-events/snapshot';
import {
  publishStagedRecordingEventsInTransaction,
  linkRecordingEventsSnapshotInTransaction,
} from '../../../../composition/persistence/recordings/recording-events/publication';
import {
  recordingEventsStagingIdentity,
  retireJournalRecordingEventStagesInTransaction,
} from '../../../../composition/persistence/recordings/recording-events/staging';
import type { RecordingEventsWriter } from '../../../../composition/persistence/recordings/recording-events/contracts';
import {
  readAssetResidencyCopyInTransaction,
  retireAssetResidencyCopyInTransaction,
} from '../../../../composition/persistence/assets/residency';
import { initDB } from '../../../../composition/persistence/infrastructure/indexed-db/core';
import { createRecordingCursorTrajectoryStore } from '../../../../composition/persistence/recordings/cursor-trajectory/store';
import {
  publishStagedCursorTrajectoryInTransaction,
  linkCursorTrajectorySnapshotInTransaction,
} from '../../../../composition/persistence/recordings/cursor-trajectory/publication';
import {
  cursorTrajectoryStagingIdentity,
  retireJournalCursorTrajectoryStagesInTransaction,
} from '../../../../composition/persistence/recordings/cursor-trajectory/staging';
import type { RecordingCursorTrajectoryWriter } from '../../../../composition/persistence/recordings/cursor-trajectory/contracts';
import { stageCursorTrajectoryStream } from '../cursor-trajectory';
import { assetResidencyCopyId } from '../../../../composition/persistence/assets/residency-records';
import { ASSET_RESIDENCY_STORE } from '../../../../composition/persistence/infrastructure/indexed-db/core.stores';
import {
  captureImageInTransaction,
  captureMediaInTransaction,
  captureVideoReviewInTransaction,
  allocateRestoredImageRevision,
  readEnabledCaptureProfile,
} from '../../../../composition/persistence/sync-capture/capture';
import { captureRootKey } from '../../../../composition/persistence/sync-capture/contracts';
import {
  readCaptureRootState,
  parseCapturedMediaRows,
} from '../../../../composition/persistence/sync-capture/guards';
import {
  publishPreparedMediaSourceInTransaction,
  publishPreparedMediaProjectChildInTransaction,
} from '../../../../composition/persistence/media-library/source-publication';
import {
  createLibraryLifecycle,
  promoteLibraryLifecycle,
} from '../../../../composition/persistence/library-lifecycle/contracts';
import { createVideoWorkspaceStore } from '../../../../composition/persistence/review-workspaces/storage';
import { parseVideoWorkspace } from '../../../../composition/persistence/review-workspaces/parser';
import { freezeScenarioMediaRepresentations } from '../../../../composition/persistence/scenario/library-publication';
import { sameMediaSource } from '../../../../composition/persistence/media-library/dependencies';
import {
  deleteMediaSidecars,
  releaseMediaSource,
  releaseUnpublishedProjectAssets,
} from '../../../../composition/persistence/media-library/delete-cascade.sources';
import { replaceSanitizedSnapshotPackage } from './page-package';
import {
  VIDEO_WORKSPACES_STORE,
  VIDEO_REVIEW_IDENTITIES_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
  VIDEO_WORKSPACE_DRAFTS_STORE,
  PROJECT_ASSETS_STORE,
  PROJECT_EXPORTS_STORE,
  PROJECT_EXPORT_INPUTS_STORE,
  VIDEO_PROJECTS_STORE,
  SCENARIO_ASSETS_STORE,
} from '../../../../composition/persistence/infrastructure/indexed-db/core.stores';
import { parseProjectExportEntry } from '../../../../composition/persistence/projects/read-guards';
import {
  appendCommittedArchiveRootInTransaction,
  buildPhysicalDeleteOperation,
  completePhysicalDeleteOperation,
  readAssetFile,
  type AssetRef,
  type PhysicalDeleteAssetOperation,
} from '../../../../composition/persistence/assets';
import { putAggregatePresentationBackupRestore } from '../../../../composition/persistence/aggregate-presentations/backup-restore';
import { createAggregatePresentationKey } from '../../../../composition/persistence/aggregate-presentations/contracts';
import { preparePortableAggregatePresentation } from './presentation';
import { decodePortableEditorDocument } from '../root-codecs/editor-document';
import { putImageWorkspaceBackupRestore } from '../../../../composition/persistence/image-workspaces/backup-restore';
import { parseImageWorkspaceEntry } from '../../../../composition/persistence/image-workspaces/parser';
import type { StoredImageWorkspaceEntry } from '../../../../composition/persistence/image-workspaces/contracts';
import {
  AGGREGATE_PRESENTATIONS_STORE,
  ASSET_OPERATIONS_STORE,
  ASSET_OWNERS_STORE,
  ASSET_REFS_STORE,
  IMAGE_WORKSPACE_IDENTITIES_STORE,
  IMAGE_WORKSPACES_STORE,
  MEDIA_LIBRARY_STORE,
  RECORDING_TELEMETRY_STORE,
  RECORDING_CURSOR_TRAJECTORIES_STORE,
  RECORDING_CURSOR_BLOCKS_STORE,
  RECORDING_EVENTS_STORE,
  NATIVE_TRANSFER_SESSIONS_STORE,
  STORE_NAME,
  THUMBNAILS_STORE,
  WEB_SNAPSHOTS_STORE,
  SYNC_CAPTURE_STORE,
  SYNC_OUTBOX_STORE,
} from '../../../../composition/persistence/infrastructure/indexed-db/core';
import { runWithIndexedDbMutation } from '../../../../composition/persistence/infrastructure/indexed-db/mutation';
import type {
  MediaLibraryEntry,
  MediaThumbnailEntry,
} from '../../../../composition/persistence/media-library/contracts';
import {
  parseMediaLibraryEntry,
  parseMediaThumbnailEntry,
} from '../../../../composition/persistence/media-library/read-guards';
import { putRecordingBackupRestore } from '../../../../composition/persistence/recordings/backup-restore';
import type {
  RecordingTelemetryEntry,
  StoredRecordingEntry,
} from '../../../../composition/persistence/recordings/contracts';
import { parseRecordingEntry } from '../../../../composition/persistence/recordings/index.guards';
import { parseRecordingTelemetryEntry } from '../../../../composition/persistence/recordings/telemetry.guards';
import { createRecordingMediaId } from '../../../../features/media-hub/media-id';
import {
  assertSequenceSources,
  type SequenceOriginal,
} from '../../../../composition/persistence/review-workspaces/sequence-sources';
import { readSpeedRamps } from '../../../../features/video/review/speed-ramp-storage';
import { collectReviewAssetReferences } from '../../../../composition/persistence/review-workspaces/asset-refs';
import {
  isPortableRampReview,
  isRampSnapshot,
  readArchiveSnapshot,
  type ArchiveSnapshot,
  type RestoredSequenceSource,
} from '../../../../composition/persistence/review-workspaces/backup-restore';
import { putWebSnapshotBackupRestore } from '../../../../composition/persistence/web-snapshots/backup-restore';
import { parseStoredWebSnapshotRecord } from '../../../../composition/persistence/web-snapshots';
import type { StoredWebSnapshotRecord } from '../../../../composition/persistence/web-snapshots/contracts';
import {
  type ArchiveMediaMetadata,
  linkedQuickEditPrefix,
  parsePortableMediaMetadata,
  preparePortableMediaOriginal,
} from '../root-codecs/media';
import type { ArchiveRootPublisher } from '../restore';
import { publishMediaHubLibraryChanged } from '../../../../features/media-hub/events';
import { FOLDER_STORES } from '../../../../composition/persistence/library-folders/store';
import {
  prepareArchivePlacements,
  publishArchivePlacements,
  type ArchiveFolderRestore,
  type RestoredFolderItem,
} from '../../../../composition/persistence/library-folders/restore';
import type { StagedArchiveObject } from '../staging';
import { rebaseTemporaryLifecycle } from '../restore-lifecycle';
import {
  hasMediaReviewAssetConflict,
  isCaptureReview,
  rebaseRestoredVideoReview,
  prepareMediaReviewAssets,
  prepareStandaloneMediaVideoReview,
  verifyPreparedMediaReviewAnnotations,
  publishMediaReviewAssets,
  publishStandaloneMediaVideoReview,
} from './media-review-assets';
import {
  assertLinkedProjectSourceCurrent,
  hasLinkedEditorClaims,
  prepareLinkedProjectSource,
  prepareProtectedArchiveSource,
  type LinkedProjectSource,
} from './linked-project';

type MutableStore = {
  delete(key: IDBValidKey): Promise<unknown>;
  get(key: IDBValidKey): Promise<unknown>;
  getAll(): Promise<unknown[]>;
  put(value: unknown): Promise<unknown>;
};

interface MediaRestoreStores {
  media: MutableStore;
  owners: MutableStore & { index(name: 'assetId'): { count(assetId: string): Promise<number> } };
  presentations: MutableStore;
  recordings: MutableStore;
  refs: MutableStore;
  telemetry: MutableStore;
  thumbnails: MutableStore;
  snapshots: MutableStore;
  workspaces: MutableStore;
  videoWorkspaces: MutableStore;
  videoDrafts: MutableStore;
  videoProjects: MutableStore;
  projectAssets: MutableStore;
  projectExports: MutableStore;
}

function newId(): string {
  if (typeof crypto.randomUUID !== 'function')
    throw new Error('Secure restore IDs are unavailable.');
  return crypto.randomUUID();
}

function objectMap(staged: readonly StagedArchiveObject[]) {
  return new Map(staged.map((object) => [object.objectId, object]));
}

function requireObject(
  objects: ReadonlyMap<string, StagedArchiveObject>,
  objectId: string
): StagedArchiveObject {
  const object = objects.get(objectId);
  if (!object) throw new Error(`Media archive object is missing: ${objectId}.`);
  return object;
}

async function deleteExistingMediaRoot(args: {
  tx: Parameters<typeof deleteMediaSidecars>[0];
  mediaId: string;
  operation: PhysicalDeleteAssetOperation;
  stores: MediaRestoreStores;
}) {
  const current = parseMediaLibraryEntry(await args.stores.media.get(args.mediaId));
  if (!current) return;
  const candidates = await deleteMediaSidecars(args.tx, args.mediaId, args.operation);
  if (current.source.kind === 'project-asset') candidates.delete(current.source.projectAssetId);
  await releaseUnpublishedProjectAssets(args.tx, candidates, args.operation);
  await releaseMediaSource(args.tx, current, args.operation, { retainRecordingRecovery: true });
  await args.stores.media.delete(args.mediaId);
}

function remapMediaIdentity(metadata: PortableMedia, duplicate: boolean) {
  if (!duplicate) return metadata.entry;
  if (metadata.linkedSourceMediaId) {
    const prefix = metadata.videoReview ? linkedQuickEditPrefix(metadata.entry.source.kind) : '';
    if (prefix === null) throw new Error('Invalid linked Quick Edit source.');
    return { ...metadata.entry, id: `${prefix}${newId()}` };
  }
  if (metadata.projectAsset) {
    const id = newId();
    return {
      ...metadata.entry,
      id: `project-asset:${id}`,
      source: { kind: 'project-asset' as const, projectAssetId: id },
    };
  }
  if (metadata.projectExport) {
    const id = newId();
    return {
      ...metadata.entry,
      id: `export:${id}`,
      source: {
        kind: 'project-export' as const,
        exportId: id,
        projectId: metadata.projectExport.projectId,
      },
    };
  }
  if (metadata.recording) {
    const recordingId = newId();
    return {
      ...metadata.entry,
      id: createRecordingMediaId(recordingId),
      source: { kind: 'recording' as const, recordingId },
    };
  }
  if (metadata.webSnapshot) {
    const id = newId();
    return { ...metadata.entry, id, source: { kind: 'web-snapshot' as const, snapshotId: id } };
  }
  return { ...metadata.entry, id: newId() };
}

type PortableMedia = ArchiveMediaMetadata;

type StagedObjectMap = ReadonlyMap<string, StagedArchiveObject>;

async function hasMediaSourceConflict(metadata: PortableMedia): Promise<boolean> {
  return runWithIndexedDbMutation(async (db) => {
    const relatedId =
      metadata.entry.source.kind === 'recording'
        ? metadata.entry.source.recordingId
        : metadata.entry.source.kind === 'web-snapshot'
          ? metadata.entry.source.snapshotId
          : null;
    const values = await Promise.all([
      db.get(MEDIA_LIBRARY_STORE, metadata.entry.id),
      db.get(IMAGE_WORKSPACES_STORE, metadata.entry.id),
      db.get(VIDEO_WORKSPACES_STORE, metadata.entry.id),
      db.get(VIDEO_WORKSPACE_DRAFTS_STORE, metadata.entry.id),
      metadata.projectAsset && !metadata.linkedSourceMediaId
        ? db.get(PROJECT_ASSETS_STORE, metadata.projectAsset.id)
        : undefined,
      metadata.projectExport && !metadata.linkedSourceMediaId
        ? db.get(PROJECT_EXPORTS_STORE, metadata.projectExport.id)
        : undefined,
      db.get(
        AGGREGATE_PRESENTATIONS_STORE,
        createAggregatePresentationKey({ id: metadata.entry.id, kind: 'image' })
      ),
      relatedId && metadata.recording && !metadata.linkedSourceMediaId
        ? db.get(STORE_NAME, relatedId)
        : undefined,
      relatedId && metadata.webSnapshot ? db.get(WEB_SNAPSHOTS_STORE, relatedId) : undefined,
    ]);
    return values.some((value) => value !== undefined);
  });
}

function prepareRecording(args: {
  metadata: PortableMedia;
  original: StagedArchiveObject;
  targetEntry: PortableMedia['entry'];
}): { recording: StoredRecordingEntry | null; telemetry?: RecordingTelemetryEntry } {
  const recordingId =
    args.targetEntry.source.kind === 'recording' ? args.targetEntry.source.recordingId : null;
  const recording =
    args.metadata.recording && recordingId
      ? parseRecordingEntry({
          ...args.metadata.recording.entry,
          ...(args.metadata.videoReview
            ? {
                lifecycle: promoteLibraryLifecycle(
                  args.metadata.recording.entry.lifecycle ??
                    createLibraryLifecycle('library', args.metadata.recording.entry.createdAt),
                  Date.now()
                ),
              }
            : {}),
          assetId: args.original.ref.assetId,
          id: recordingId,
          mimeType: args.original.ref.mimeType,
          size: args.original.ref.size,
        })
      : null;
  if (args.metadata.recording && !recording) {
    throw new Error('Restored recording metadata is invalid.');
  }
  const telemetry =
    recording && args.metadata.recording?.telemetry
      ? (parseRecordingTelemetryEntry({
          ...args.metadata.recording.telemetry,
          recordingId: recording.id,
        }) ?? undefined)
      : undefined;
  if (recording && args.metadata.recording?.telemetry && !telemetry) {
    throw new Error('Restored recording telemetry is invalid.');
  }
  return { recording, ...(telemetry ? { telemetry } : {}) };
}

function prepareSnapshot(args: {
  metadata: PortableMedia;
  objects: StagedObjectMap;
  targetEntry: PortableMedia['entry'];
}): StoredWebSnapshotRecord | null {
  if (!args.metadata.webSnapshot || args.targetEntry.source.kind !== 'web-snapshot') return null;
  const packageObject = requireObject(args.objects, args.metadata.webSnapshot.packageObjectId);
  const screenshotObject = requireObject(
    args.objects,
    args.metadata.webSnapshot.screenshotObjectId
  );
  const snapshot = parseStoredWebSnapshotRecord({
    ...args.metadata.webSnapshot.entry,
    id: args.targetEntry.source.snapshotId,
    packageAssetId: packageObject.ref.assetId,
    screenshotAssetId: screenshotObject.ref.assetId,
    screenshotMimeType: screenshotObject.ref.mimeType,
    screenshotSize: screenshotObject.ref.size,
    size: packageObject.ref.size,
  });
  if (!snapshot) throw new Error('Restored web snapshot metadata is invalid.');
  return snapshot;
}

// Gallery thumbnails are 320×180; 8 MiB allows legacy encodings and bounds the byte copy.
const MAX_RESTORED_THUMBNAIL_BYTES = 8 * 1024 * 1024;

async function prepareThumbnail(args: {
  mediaId: string;
  metadata: PortableMedia;
  objects: StagedObjectMap;
}): Promise<MediaThumbnailEntry | null> {
  if (!args.metadata.thumbnail) return null;
  const ref = requireObject(args.objects, args.metadata.thumbnail.objectId).ref;
  if (ref.size > MAX_RESTORED_THUMBNAIL_BYTES)
    throw new Error('Restored media thumbnail exceeds the 8 MiB limit.');
  const file = await readAssetFile(ref, `${args.mediaId}-thumbnail`);
  const thumbnail = parseMediaThumbnailEntry({
    ...args.metadata.thumbnail,
    assetId: args.mediaId,
    // Restore cleanup deletes the staging file after publication.
    blob: new Blob([await file.arrayBuffer()], { type: file.type }),
  });
  if (!thumbnail) throw new Error('Restored media thumbnail is invalid.');
  return thumbnail;
}

async function prepareWorkspace(args: {
  mediaId: string;
  metadata: PortableMedia;
  objects: StagedObjectMap;
  linkedSource?: LinkedProjectSource;
}): Promise<{ refs: AssetRef[]; workspace: StoredImageWorkspaceEntry | null }> {
  if (!args.metadata.workspace) return { refs: [], workspace: null };
  const portableAssets = args.metadata.workspace.document.assets;
  const history = args.metadata.workspace.history;
  const objectIds = new Set([
    ...portableAssets.map(({ objectId }) => objectId),
    ...(history?.snapshots.map(({ objectId }) => objectId) ?? []),
    ...(history?.values.map(({ objectId }) => objectId) ?? []),
  ]);
  const assetsByObjectId = new Map(
    [...objectIds].map((objectId) => [objectId, requireObject(args.objects, objectId).ref.assetId])
  );
  const document = decodePortableEditorDocument({
    document: args.metadata.workspace.document,
    assetsByObjectId,
  });
  const workspace = parseImageWorkspaceEntry({
    ...args.metadata.workspace,
    aggregateId: args.mediaId,
    ...(args.linkedSource
      ? { sourceMediaId: args.linkedSource.media.id, lifecycle: args.metadata.entry.lifecycle }
      : {}),
    document,
    ...(history ? { history: decodePortableImageHistory({ history, assetsByObjectId }) } : {}),
  });
  if (!workspace) throw new Error('Restored image workspace is invalid.');
  const refs = [
    ...new Map(
      [...objectIds].map((objectId) => {
        const ref = requireObject(args.objects, objectId).ref;
        return [ref.assetId, ref] as const;
      })
    ).values(),
  ];
  if (workspace.history) await hydratePersistedImageHistory({ history: workspace.history, refs });
  return { refs, workspace };
}

function prepareProjectVideo(
  metadata: PortableMedia,
  media: ReturnType<typeof parseMediaLibraryEntry>,
  original: StagedArchiveObject
) {
  if (!media) throw new Error('Restored media metadata is invalid.');
  const projectAsset = preparePortableMediaOriginal({
    metadata,
    media,
    originalRef: original.ref,
  });
  const projectExport =
    metadata.projectExport && media.source.kind === 'project-export'
      ? parseProjectExportEntry({
          ...metadata.projectExport,
          id: media.source.exportId,
          assetId: original.ref.assetId,
          size: original.ref.size,
          mimeType: original.ref.mimeType,
        })
      : null;
  if ((metadata.projectAsset && !projectAsset) || (metadata.projectExport && !projectExport)) {
    throw new Error('Restored project video is invalid.');
  }
  return { projectAsset, projectExport };
}

async function prepareMediaRoot(args: {
  metadata: PortableMedia;
  objects: StagedObjectMap;
  strategy: 'replace' | 'skip' | 'duplicate';
  rootIdMap: Readonly<Record<string, string>>;
}) {
  const original = requireObject(args.objects, args.metadata.originalObjectId);
  const linkedSource = args.metadata.linkedSourceMediaId
    ? await prepareLinkedProjectSource({
        archivedSourceId: args.metadata.linkedSourceMediaId,
        roots: args.rootIdMap,
        original: original.ref,
        sourceKind: args.metadata.entry.source.kind,
        mediaKind: args.metadata.entry.kind,
      })
    : undefined;
  const sequenceLinks = new Map<string, LinkedProjectSource>();
  const primary = args.metadata.videoReview?.primaryMediaId;
  if (primary) {
    if (!linkedSource) throw new Error('Review sequence needs linked Library sources.');
    sequenceLinks.set(primary, linkedSource);
    for (const source of args.metadata.reviewSources ?? []) {
      if (!source.libraryMediaId) throw new Error('Review sequence source is unresolved.');
      const restored = await prepareLinkedProjectSource({
        archivedSourceId: source.libraryMediaId,
        roots: args.rootIdMap,
        original: requireObject(args.objects, source.originalObjectId).ref,
        sourceKind: source.entry.source.kind,
        mediaKind: source.entry.kind,
      });
      sequenceLinks.set(source.libraryMediaId, restored);
    }
  }
  const sequenceSources = new Map<string, RestoredSequenceSource>();
  const originals = new Map<string, SequenceOriginal>();
  for (const [id, { media, asset, recordingGroup }] of sequenceLinks) {
    if (!asset) throw new Error('Review sequence original bytes are missing.');
    originals.set(id, { media, ref: asset, recordingGroup });
    sequenceSources.set(id, {
      mediaId: media.id,
      assetId: asset.assetId,
      ...(media.source.kind === 'recording' ? { recordingId: media.source.recordingId } : {}),
      ...(media.recordingGroup ? { groupId: media.recordingGroup.groupId } : {}),
    });
  }
  const targetEntry = remapMediaIdentity(
    args.metadata,
    args.strategy === 'duplicate' && (await hasMediaSourceConflict(args.metadata))
  );
  const acceptedEntry =
    args.metadata.workspace || args.metadata.videoReview
      ? {
          ...targetEntry,
          lifecycle: promoteLibraryLifecycle(
            targetEntry.lifecycle ?? createLibraryLifecycle('library', targetEntry.updatedAt),
            Date.now()
          ),
        }
      : targetEntry;
  const restoredEntry = rebaseTemporaryLifecycle(acceptedEntry);
  const restoredSource =
    restoredEntry.source.kind === 'stored-asset'
      ? { kind: 'stored-asset' as const, assetId: original.ref.assetId }
      : restoredEntry.source;
  const screenshotBlob =
    restoredEntry.source.kind === 'screenshot'
      ? await (async () => {
          const file = await readAssetFile(original.ref, restoredEntry.filename);
          return new Blob([await file.arrayBuffer()], { type: file.type });
        })()
      : undefined;
  const media = parseMediaLibraryEntry({
    ...restoredEntry,
    source: restoredSource,
    ...(screenshotBlob ? { blob: screenshotBlob } : {}),
    ...(args.metadata.savedIndependently === undefined
      ? {}
      : { savedIndependently: args.metadata.savedIndependently }),
  });
  if (!media) throw new Error('Restored media metadata is invalid.');
  const recording = prepareRecording({
    metadata: args.metadata,
    original,
    targetEntry: restoredEntry,
  });
  const snapshot = prepareSnapshot({
    metadata: args.metadata,
    objects: args.objects,
    targetEntry: restoredEntry,
  });
  let { workspace, refs } = await prepareWorkspace({
    mediaId: restoredEntry.id,
    metadata: args.metadata,
    objects: args.objects,
    ...(linkedSource ? { linkedSource } : {}),
  });
  const legacyImage =
    !linkedSource && workspace
      ? parseImageWorkspaceEntry({
          ...workspace,
          aggregateId: legacyImageProjectId(media.id),
          sourceMediaId: media.id,
          lifecycle: media.lifecycle,
        })
      : null;
  const legacyImageId = legacyImage?.aggregateId ?? null;
  if (workspace && legacyImage) {
    const matchesOriginal =
      media.imageContentState === 'original' ||
      args.metadata.workspace?.document.sourceImage.objectId === args.metadata.originalObjectId;
    const discard =
      media.lifecycle?.trashedAt === undefined &&
      matchesOriginal &&
      isUneditedLegacyImage(workspace, media.filename);
    workspace = discard ? null : legacyImage;
    if (discard) refs = [];
  }
  const [thumbnail, presentation] = await Promise.all([
    prepareThumbnail({ mediaId: restoredEntry.id, metadata: args.metadata, objects: args.objects }),
    preparePortableAggregatePresentation({
      getObjectRef: (objectId) => requireObject(args.objects, objectId).ref,
      invalidMessage: 'Restored aggregate presentation is invalid.',
      metadata: args.metadata.presentation,
      targetId: legacyImageId ?? restoredEntry.id,
    }),
  ]);
  const reviewAssets = await prepareMediaReviewAssets({
    createId: newId,
    rootIdMap: { ...args.rootIdMap, [`media:library-item:${args.metadata.entry.id}`]: media.id },
    metadata: args.metadata,
    objects: args.objects,
  });
  const projectVideo = prepareProjectVideo(args.metadata, media, original);
  const protectedOriginal =
    args.strategy === 'replace' && !linkedSource
      ? await runWithIndexedDbMutation((db) =>
          prepareProtectedArchiveSource(db, {
            mediaId: media.id,
            original: original.ref,
            sourceKind: args.metadata.entry.source.kind,
            mediaKind: args.metadata.entry.kind,
          })
        )
      : null;
  const legacyReviewId =
    !linkedSource && args.metadata.videoReview ? legacyQuickEditProjectId(media) : undefined;
  const source = linkedSource ?? protectedOriginal;
  const sourceAsset = source?.asset;
  const videoReview = prepareStandaloneMediaVideoReview({
    mediaId: media.id,
    metadata: args.metadata,
    original,
    reviewAssets,
    ...(primary ? { sequenceSources, originals } : {}),
    ...(legacyReviewId ? { projectId: legacyReviewId } : {}),
    ...(source && sourceAsset
      ? {
          linkedSource: {
            mediaId: source.media.id,
            assetId: sourceAsset.assetId,
            ...(source.media.source.kind === 'recording'
              ? { recordingId: source.media.source.recordingId }
              : {}),
          },
        }
      : {}),
  });
  if (videoReview) await verifyPreparedMediaReviewAnnotations(videoReview, reviewAssets);
  const legacyProjectId = (workspace && legacyImageId) || (videoReview && legacyReviewId) || null;
  return {
    linkedSource,
    sequenceLinks,
    protectedOriginal,
    legacyProjectId,
    media: legacyImageId
      ? { ...media, workspaceRevision: 0, imageContentState: 'original' as const }
      : media,
    original,
    presentation: legacyImageId && !workspace ? null : presentation,
    snapshot,
    thumbnail,
    ...projectVideo,
    reviewAssets,
    videoReview,
    ...recording,
    workspace,
    refs,
  };
}

type PreparedMediaRoot = Awaited<ReturnType<typeof prepareMediaRoot>>;

function isCaptureImage(media: MediaLibraryEntry): boolean {
  return (
    (media.source.kind === 'screenshot' ||
      media.source.kind === 'stored-asset' ||
      media.source.kind === 'project-asset') &&
    (media.kind === 'image' || media.kind === 'screenshot')
  );
}

/** Broad archive restores can contain graphs outside the original-only capture pilot. */
function isCaptureOriginal(prepared: PreparedMediaRoot): boolean {
  if (
    prepared.presentation ||
    prepared.workspace ||
    prepared.videoReview ||
    prepared.reviewAssets.length
  )
    return false;
  if (prepared.snapshot && prepared.media.source.kind === 'web-snapshot') return true;
  return (
    parseCapturedMediaRows({
      media: prepared.media,
      ...(prepared.recording
        ? { recording: prepared.recording, telemetry: prepared.telemetry ?? null }
        : prepared.projectExport
          ? { projectExport: prepared.projectExport }
          : prepared.projectAsset
            ? { projectAsset: prepared.projectAsset }
            : {}),
      ref: prepared.original.ref,
    }) !== null &&
    (!prepared.thumbnail ||
      prepared.media.source.kind === 'recording' ||
      prepared.media.source.kind === 'project-export')
  );
}

async function captureRestoredMedia(
  tx: Parameters<typeof captureMediaInTransaction>[0],
  prepared: PreparedMediaRoot
) {
  const id = prepared.media.id;
  const options = { origin: 'local-restore' } as const;
  if (prepared.linkedSource) {
    if (prepared.workspace) await captureImageInTransaction(tx, id, options);
    else if (prepared.videoReview) await captureVideoReviewInTransaction(tx, id, options);
    return;
  }
  // New hidden sources wait for their project. Existing causal roots must record the replacement.
  let captureSource = !prepared.protectedOriginal;
  if (captureSource && prepared.media.savedIndependently === false) {
    const profile = await readEnabledCaptureProfile(tx);
    captureSource = Boolean(
      profile &&
      (await readCaptureRootState(tx, captureRootKey(profile.spaceId, 'media', id), () => {
        throw new Error('Restored original has an invalid sync predecessor.');
      }))
    );
  }
  if (captureSource && isCaptureImage(prepared.media))
    await captureImageInTransaction(tx, id, options);
  else if (isCaptureReview(prepared))
    await captureVideoReviewInTransaction(tx, prepared.legacyProjectId ?? id, options);
  else if (captureSource && isCaptureOriginal(prepared))
    await captureMediaInTransaction(tx, id, options);
  if (prepared.legacyProjectId && prepared.workspace)
    await captureImageInTransaction(tx, prepared.legacyProjectId, options);
}

async function hasRelatedMediaConflict(stores: MediaRestoreStores, prepared: PreparedMediaRoot) {
  if (prepared.projectAsset)
    return Boolean(await stores.projectAssets.get(prepared.projectAsset.id));
  if (prepared.projectExport)
    return Boolean(await stores.projectExports.get(prepared.projectExport.id));
  if (prepared.recording) return Boolean(await stores.recordings.get(prepared.recording.id));
  if (prepared.snapshot) return Boolean(await stores.snapshots.get(prepared.snapshot.id));
  return false;
}

async function detectMediaConflicts(stores: MediaRestoreStores, prepared: PreparedMediaRoot) {
  const raw: unknown = await stores.media.get(prepared.media.id);
  const current = parseMediaLibraryEntry(raw);
  if (raw !== undefined && (!current || current.id !== prepared.media.id))
    throw new Error('Invalid existing media cannot be replaced safely.');
  if (
    current &&
    !(current.source.kind === 'stored-asset' && prepared.media.source.kind === 'stored-asset') &&
    !sameMediaSource(current.source, prepared.media.source)
  )
    throw new Error('Archive replacement cannot change a published source identity.');
  const relatedConflict = await hasRelatedMediaConflict(stores, prepared);
  const sidecarConflict = Boolean(
    (await stores.workspaces.get(prepared.media.id)) ||
    (await stores.videoWorkspaces.get(prepared.media.id)) ||
    (await stores.videoDrafts.get(prepared.media.id)) ||
    (await stores.presentations.get(
      createAggregatePresentationKey({ id: prepared.media.id, kind: 'image' })
    ))
  );
  if (await hasMediaReviewAssetConflict(stores, prepared.reviewAssets, prepared.media.id)) {
    throw new Error('Restored media review asset identity is already in use.');
  }
  return {
    conflict: Boolean(current || relatedConflict || sidecarConflict),
    current,
    currentRevision: current?.workspaceRevision ?? 0,
    relatedConflict,
    sidecarConflict,
  };
}

async function detectLinkedProjectConflicts(
  stores: MediaRestoreStores,
  prepared: PreparedMediaRoot,
  sourceMediaId: string,
  id = prepared.media.id,
  existing?: ArchiveSnapshot | null
) {
  const [media, rawImage, rawReview, draft] = await Promise.all([
    stores.media.get(id),
    stores.workspaces.get(id),
    existing === undefined ? stores.videoWorkspaces.get(id) : existing?.workspace,
    existing === undefined ? stores.videoDrafts.get(id) : existing?.draft,
  ]);
  if (media !== undefined) throw new Error('A linked project cannot replace a Library original.');
  const image = prepared.workspace ? parseImageWorkspaceEntry(rawImage) : null;
  const sameImage = image?.sourceMediaId === sourceMediaId;
  const review = existing?.workspace ?? (prepared.videoReview && parseVideoWorkspace(rawReview));
  const next = prepared.videoReview?.workspace;
  const sequence = review?.formatVersion === 5 || review?.formatVersion === 7;
  const sameReview =
    next?.formatVersion === 5 || next?.formatVersion === 7
      ? sequence && review.aggregateId === id
      : !sequence &&
        review?.sourceMediaId === sourceMediaId &&
        (next?.formatVersion !== 6 || review.sourceAssetId === next.sourceAssetId);
  if (
    (rawImage !== undefined && !sameImage) ||
    ((rawReview !== undefined || draft !== undefined) && !sameReview)
  )
    throw new Error('A linked project cannot replace an unrelated project.');
  if (await hasMediaReviewAssetConflict(stores, prepared.reviewAssets, sourceMediaId))
    throw new Error('Restored media review asset identity is already in use.');
  return {
    conflict: Boolean(sameImage || sameReview),
    current: null,
    currentRevision: sameImage ? image.revision : 0,
    relatedConflict: false,
    sidecarConflict: false,
  };
}

async function publishPreparedMedia(
  tx: Parameters<typeof publishStandaloneMediaVideoReview>[0],
  args: {
    metadata: PortableMedia;
    objects: StagedObjectMap;
    prepared: PreparedMediaRoot;
    stores: MediaRestoreStores;
  }
) {
  const publishSource = !args.prepared.linkedSource && !args.prepared.protectedOriginal;
  if (publishSource) {
    await publishPreparedMediaSourceInTransaction(args.prepared, args.stores);
    if (args.prepared.thumbnail) await args.stores.thumbnails.put(args.prepared.thumbnail);
    await publishPreparedMediaProjectChildInTransaction(args.prepared, args.stores);
  }
  await publishMediaReviewAssets(args.prepared.reviewAssets, {
    media: args.stores.media,
    owners: args.stores.owners,
    projectAssets: args.stores.projectAssets,
    refs: args.stores.refs,
    videoWorkspaces: args.stores.videoWorkspaces,
    videoDrafts: args.stores.videoDrafts,
  });
  await publishStandaloneMediaVideoReview(tx, args.prepared.videoReview, args.stores);
  if (args.prepared.recording && publishSource) {
    await putRecordingBackupRestore({
      entry: args.prepared.recording,
      ownerStore: args.stores.owners,
      ref: args.prepared.original.ref,
      refStore: args.stores.refs,
      recordingStore: args.stores.recordings,
      ...(args.prepared.telemetry ? { telemetry: args.prepared.telemetry } : {}),
      telemetryStore: args.stores.telemetry,
    });
  }
  if (args.prepared.snapshot && args.metadata.webSnapshot) {
    await putWebSnapshotBackupRestore({
      ownerStore: args.stores.owners,
      packageRef: requireObject(args.objects, args.metadata.webSnapshot.packageObjectId).ref,
      record: args.prepared.snapshot,
      refStore: args.stores.refs,
      screenshotRef: requireObject(args.objects, args.metadata.webSnapshot.screenshotObjectId).ref,
      snapshotStore: args.stores.snapshots,
    });
  }
  if (args.prepared.workspace) {
    await putImageWorkspaceBackupRestore({
      entry: args.prepared.workspace,
      ownerStore: args.stores.owners,
      refsByAssetId: new Map(args.prepared.refs.map((ref) => [ref.assetId, ref])),
      refStore: args.stores.refs,
      workspaceStore: args.stores.workspaces,
    });
  }
  if (args.prepared.presentation) {
    await putAggregatePresentationBackupRestore({
      entry: args.prepared.presentation,
      store: args.stores.presentations,
    });
  }
}

async function commitPreparedMediaRoot(args: {
  metadata: PortableMedia;
  folders?: ArchiveFolderRestore;
  objects: StagedObjectMap;
  operation: PhysicalDeleteAssetOperation;
  prepared: PreparedMediaRoot;
  rootKey: string;
  session: { operationId: string; strategy: 'replace' | 'skip' | 'duplicate' };
  cursorStage?: { writer: RecordingCursorTrajectoryWriter; journalId: string };
  eventsStage?: { writer: RecordingEventsWriter; journalId: string };
}) {
  return runWithIndexedDbMutation(async (db, permit) => {
    const tx = db.transaction(
      [
        ...FOLDER_STORES,
        MEDIA_LIBRARY_STORE,
        ASSET_RESIDENCY_STORE,
        SYNC_CAPTURE_STORE,
        SYNC_OUTBOX_STORE,
        THUMBNAILS_STORE,
        IMAGE_WORKSPACE_IDENTITIES_STORE,
        IMAGE_WORKSPACES_STORE,
        VIDEO_WORKSPACES_STORE,
        VIDEO_REVIEW_IDENTITIES_STORE,
        VIDEO_WORKSPACE_HISTORY_STORE,
        VIDEO_WORKSPACE_DRAFTS_STORE,
        VIDEO_PROJECTS_STORE,
        SCENARIO_ASSETS_STORE,
        PROJECT_ASSETS_STORE,
        PROJECT_EXPORTS_STORE,
        PROJECT_EXPORT_INPUTS_STORE,
        AGGREGATE_PRESENTATIONS_STORE,
        STORE_NAME,
        RECORDING_TELEMETRY_STORE,
        RECORDING_CURSOR_TRAJECTORIES_STORE,
        RECORDING_CURSOR_BLOCKS_STORE,
        RECORDING_EVENTS_STORE,
        NATIVE_TRANSFER_SESSIONS_STORE,
        WEB_SNAPSHOTS_STORE,
        ASSET_REFS_STORE,
        ASSET_OWNERS_STORE,
        ASSET_OPERATIONS_STORE,
      ],
      'readwrite'
    );
    const stores = {
      media: tx.objectStore(MEDIA_LIBRARY_STORE),
      owners: tx.objectStore(ASSET_OWNERS_STORE),
      presentations: tx.objectStore(AGGREGATE_PRESENTATIONS_STORE),
      recordings: tx.objectStore(STORE_NAME),
      refs: tx.objectStore(ASSET_REFS_STORE),
      telemetry: tx.objectStore(RECORDING_TELEMETRY_STORE),
      thumbnails: tx.objectStore(THUMBNAILS_STORE),
      snapshots: tx.objectStore(WEB_SNAPSHOTS_STORE),
      workspaces: tx.objectStore(IMAGE_WORKSPACES_STORE),
      videoWorkspaces: createVideoWorkspaceStore(tx),
      videoDrafts: tx.objectStore(VIDEO_WORKSPACE_DRAFTS_STORE),
      videoProjects: tx.objectStore(VIDEO_PROJECTS_STORE),
      projectAssets: tx.objectStore(PROJECT_ASSETS_STORE),
      projectExports: tx.objectStore(PROJECT_EXPORTS_STORE),
    };
    async function checkpointSkippedRoot() {
      if (args.cursorStage)
        await retireJournalCursorTrajectoryStagesInTransaction(tx, args.cursorStage.journalId);
      if (args.eventsStage)
        await retireJournalRecordingEventStagesInTransaction(tx, args.eventsStage.journalId);
      await appendCommittedArchiveRootInTransaction(
        tx.objectStore(ASSET_OPERATIONS_STORE),
        args.session.operationId,
        {
          rootKey: args.rootKey,
          targetRootId: args.prepared.media.id,
          imported: false,
          conflicted: true,
        }
      );
      await tx.done;
      return { conflicted: true, imported: false };
    }
    try {
      const linked = args.prepared.linkedSource;
      if (linked) await assertLinkedProjectSourceCurrent(tx, linked);
      for (const source of args.prepared.sequenceLinks.values())
        if (source !== linked) await assertLinkedProjectSourceCurrent(tx, source);
      const sequence = args.prepared.videoReview?.workspace;
      if (sequence?.formatVersion === 5 || sequence?.formatVersion === 7)
        await assertSequenceSources(tx, sequence, sequence);
      let existing: ArchiveSnapshot | null | undefined;
      if (args.prepared.videoReview && isRampSnapshot(args.prepared.videoReview)) {
        if (!linked || (await readEnabledCaptureProfile(tx)))
          throw new Error('Review archive requires compatible sync capture.');
        existing = await readArchiveSnapshot(tx, args.prepared.media.id, readSpeedRamps);
        if (existing) await assertSequenceSources(tx, existing.workspace, existing.workspace);
      }
      const protectedSource = args.prepared.protectedOriginal;
      const legacyProjectId = args.prepared.legacyProjectId;
      if (protectedSource) {
        await assertLinkedProjectSourceCurrent(tx, protectedSource);
        if (!legacyProjectId) return await checkpointSkippedRoot();
      }
      const legacyProjectConflict = legacyProjectId
        ? await detectLinkedProjectConflicts(
            stores,
            args.prepared,
            args.prepared.media.id,
            legacyProjectId
          )
        : null;
      const nativeConflict = linked
        ? await detectLinkedProjectConflicts(
            stores,
            args.prepared,
            linked.media.id,
            args.prepared.media.id,
            existing
          )
        : await detectMediaConflicts(stores, args.prepared);
      const conflict = {
        ...nativeConflict,
        conflict: nativeConflict.conflict || Boolean(legacyProjectConflict?.conflict),
      };
      if (conflict.conflict && args.session.strategy === 'skip')
        return await checkpointSkippedRoot();
      if (args.session.strategy === 'replace' && conflict.current && conflict.sidecarConflict) {
        const id = conflict.current.id;
        const capture = tx.objectStore(SYNC_CAPTURE_STORE);
        const rawImage: unknown = await stores.workspaces.get(id);
        const rawVideo: unknown = await stores.videoWorkspaces.get(id);
        const image = parseImageWorkspaceEntry(rawImage);
        const video = parseVideoWorkspace(rawVideo);
        const readCapture = (key: string) => capture.get(key);
        if (
          (image &&
            image.sourceMediaId === undefined &&
            (await hasLegacyLibraryCapture(readCapture, 'media', id))) ||
          (video &&
            video.sourceMediaId === undefined &&
            (await hasLegacyLibraryCapture(readCapture, 'video-review', id)))
        ) {
          return await checkpointSkippedRoot();
        }
      }
      if (conflict.conflict && args.session.strategy === 'duplicate') {
        throw new Error('Media restore conflict changed after preflight.');
      }
      if (
        !conflict.current &&
        (conflict.relatedConflict || conflict.sidecarConflict) &&
        args.session.strategy === 'replace'
      ) {
        throw new Error('Media restore child belongs to another root.');
      }
      if (isCaptureImage(args.prepared.media) && !protectedSource) {
        const id = args.prepared.media.id;
        const rootKind = linked && args.prepared.workspace ? 'image-project' : 'media';
        const retirement =
          rootKind === 'image-project'
            ? ((await readImageWorkspaceIdentity(tx, id))?.retiredRevision ?? 0)
            : 0;
        const revision = await allocateRestoredImageRevision(
          tx,
          id,
          Math.max(conflict.currentRevision, retirement),
          rootKind
        );
        if (revision !== null) {
          const sourceRevision = args.prepared.media.workspaceRevision ?? 0;
          args.prepared.media = { ...args.prepared.media, workspaceRevision: revision };
          if (args.prepared.workspace && !legacyProjectId)
            args.prepared.workspace = { ...args.prepared.workspace, revision };
          if (args.prepared.presentation && !legacyProjectId)
            args.prepared.presentation =
              args.prepared.presentation.presentationRevision === sourceRevision
                ? { ...args.prepared.presentation, presentationRevision: revision }
                : null;
        }
      }
      if (legacyProjectId && args.prepared.workspace) {
        const retirement =
          (await readImageWorkspaceIdentity(tx, legacyProjectId))?.retiredRevision ?? 0;
        const revision = await allocateRestoredImageRevision(
          tx,
          legacyProjectId,
          Math.max(legacyProjectConflict?.currentRevision ?? 0, retirement),
          'image-project'
        );
        if (revision !== null) {
          if (args.prepared.presentation?.presentationRevision === args.prepared.workspace.revision)
            args.prepared.presentation = {
              ...args.prepared.presentation,
              presentationRevision: revision,
            };
          args.prepared.workspace = { ...args.prepared.workspace, revision };
        }
      }
      await rebaseRestoredVideoReview(
        tx,
        args.prepared,
        Boolean(legacyProjectConflict?.conflict || (linked && conflict.conflict)),
        existing
      );
      const replacedProjectId = legacyProjectConflict?.conflict
        ? legacyProjectId
        : linked && conflict.conflict
          ? args.prepared.media.id
          : null;
      const items: RestoredFolderItem[] = [];
      if (!protectedSource && (linked || args.prepared.media.savedIndependently !== false)) {
        const kind = linked
          ? args.prepared.workspace
            ? 'image-project'
            : 'video-review'
          : 'media';
        items.push({
          source: { kind, id: args.metadata.entry.id },
          target: { kind, id: args.prepared.media.id },
        });
      }
      if (legacyProjectId) {
        const kind = args.prepared.workspace ? 'image-project' : 'video-review';
        items.push({
          source: { kind, id: legacyProjectId },
          target: { kind, id: legacyProjectId },
        });
      }
      const placements = await prepareArchivePlacements(
        tx,
        args.session.strategy,
        args.folders,
        items
      );
      const released = replacedProjectId
        ? await deleteMediaSidecars(tx, replacedProjectId, args.operation)
        : null;
      if (legacyProjectId && args.prepared.workspace)
        await restoreImageWorkspaceIdentity(tx, legacyProjectId);
      if (conflict.current && !protectedSource && args.session.strategy === 'replace') {
        if (await hasLinkedEditorClaims(tx, conflict.current))
          throw new Error('A restored original acquired another project before replacement.');
        await freezeScenarioMediaRepresentations(tx, conflict.current);
        await deleteExistingMediaRoot({
          tx,
          mediaId: args.prepared.media.id,
          operation: args.operation,
          stores,
        });
      }
      if (!protectedSource) {
        const previousInlineCopy = await readAssetResidencyCopyInTransaction(
          tx,
          assetResidencyCopyId({ kind: 'inline-image', mediaId: args.prepared.media.id })
        );
        if (previousInlineCopy)
          await retireAssetResidencyCopyInTransaction(tx, previousInlineCopy, permit);
        if (args.prepared.media.kind === 'image' || args.prepared.media.kind === 'screenshot')
          await restoreImageWorkspaceIdentity(tx, args.prepared.media.id);
      }
      if (released && existing && isRampSnapshot(existing)) {
        // The legacy sidecar owner cannot enumerate references in physical 9/10 rows.
        for (const ref of collectReviewAssetReferences(existing.workspace))
          released.add(ref.slice('project-asset:'.length));
      }
      await publishPreparedMedia(tx, { ...args, stores });
      if (released) await releaseUnpublishedProjectAssets(tx, released, args.operation);
      if (args.cursorStage) {
        if (!args.prepared.recording || !args.metadata.recording?.cursorAttachment)
          throw new Error('Restored cursor source has no recording owner.');
        const publishedCursor = await publishStagedCursorTrajectoryInTransaction({
          tx,
          stagingWriter: args.cursorStage.writer,
          recordingId: args.prepared.recording.id,
          descriptor: args.metadata.recording.cursorAttachment.descriptor,
          mintGeneration: () => crypto.randomUUID(),
        });
        const snapshot = args.prepared.telemetry?.cursorTrajectorySnapshot;
        if (!snapshot) throw new Error('Restored cursor snapshot file is missing.');
        await linkCursorTrajectorySnapshotInTransaction(tx, publishedCursor, snapshot.ref.assetId);
        await retireJournalCursorTrajectoryStagesInTransaction(tx, args.cursorStage.journalId);
      }
      if (args.eventsStage) {
        if (!args.prepared.recording || !args.metadata.recording?.eventsAttachment)
          throw new Error('Restored events source has no recording owner.');
        const published = await publishStagedRecordingEventsInTransaction({
          tx,
          stagingWriter: args.eventsStage.writer,
          recordingId: args.prepared.recording.id,
          descriptor: args.metadata.recording.eventsAttachment.descriptor,
          mintGeneration: () => crypto.randomUUID(),
        });
        const snapshot = args.prepared.telemetry?.recordingEventsSnapshot;
        if (!snapshot) throw new Error('Restored event snapshot file is missing.');
        await linkRecordingEventsSnapshotInTransaction(tx, published, snapshot.ref.assetId);
        await retireJournalRecordingEventStagesInTransaction(tx, args.eventsStage.journalId);
      }
      if (args.operation.assetIds.length > 0) {
        await tx.objectStore(ASSET_OPERATIONS_STORE).put(args.operation);
      }
      await appendCommittedArchiveRootInTransaction(
        tx.objectStore(ASSET_OPERATIONS_STORE),
        args.session.operationId,
        {
          rootKey: args.rootKey,
          targetRootId: args.prepared.media.id,
          imported: true,
          conflicted: conflict.conflict,
        }
      );
      await captureRestoredMedia(tx, args.prepared);
      await publishArchivePlacements(tx, placements);
      await tx.done;
      if (placements.length) publishMediaHubLibraryChanged('update', []);
      return { conflicted: conflict.conflict, imported: true };
    } catch (error) {
      try {
        tx.abort();
      } catch {
        /* Transaction may already be closed. */
      }
      await tx.done.catch(() => undefined);
      throw error;
    }
  });
}

function retainedMediaAssetIds(args: {
  imported: boolean;
  metadata: PortableMedia;
  objects: StagedObjectMap;
  prepared: PreparedMediaRoot;
}): string[] {
  if (!args.imported) return [];
  return [
    ...(args.prepared.telemetry?.cursorTrajectorySnapshot
      ? [args.prepared.telemetry.cursorTrajectorySnapshot.ref.assetId]
      : []),
    ...(args.prepared.telemetry?.recordingEventsSnapshot
      ? [args.prepared.telemetry.recordingEventsSnapshot.ref.assetId]
      : []),
    ...(!args.prepared.linkedSource &&
    !args.prepared.protectedOriginal &&
    (args.prepared.media.source.kind === 'stored-asset' ||
      args.prepared.recording ||
      args.prepared.projectAsset ||
      args.prepared.projectExport)
      ? [args.prepared.original.ref.assetId]
      : []),
    ...(args.prepared.snapshot && args.metadata.webSnapshot
      ? [
          requireObject(args.objects, args.metadata.webSnapshot.packageObjectId).ref.assetId,
          requireObject(args.objects, args.metadata.webSnapshot.screenshotObjectId).ref.assetId,
        ]
      : []),
    ...args.prepared.refs.map((ref) => ref.assetId),
    ...args.prepared.reviewAssets.map((asset) => asset.ref.assetId),
  ];
}

export const mediaLibraryRootPublisher: ArchiveRootPublisher = {
  profile: 'media:library-item',
  prepareStaged: replaceSanitizedSnapshotPackage,
  async checkpointSkipIfExisting({ envelope, session, reviewReader }) {
    const metadata = parsePortableMediaMetadata(envelope.metadata, {
      allowLibraryRelationships: true,
      reader: reviewReader,
    });
    // Validate the existing editor history and its originals before recording Skip.
    if (metadata.videoReview && isPortableRampReview(metadata.videoReview)) return false;
    return runWithIndexedDbMutation(async (db) => {
      const store = metadata.linkedSourceMediaId
        ? metadata.workspace
          ? IMAGE_WORKSPACES_STORE
          : VIDEO_WORKSPACES_STORE
        : MEDIA_LIBRARY_STORE;
      const tx = db.transaction([store, ASSET_OPERATIONS_STORE], 'readwrite');
      if (!(await tx.objectStore(store).get(metadata.entry.id))) {
        await tx.done;
        return false;
      }
      await appendCommittedArchiveRootInTransaction(
        tx.objectStore(ASSET_OPERATIONS_STORE),
        session.operationId,
        {
          rootKey: `media:library-item:${envelope.descriptor.rootId}`,
          targetRootId: metadata.entry.id,
          imported: false,
          conflicted: true,
        }
      );
      await tx.done;
      return true;
    });
  },
  async publish({ envelope, session, staged, journal, lifecyclePermit, folders, reviewReader }) {
    const metadata = parsePortableMediaMetadata(envelope.metadata, {
      allowLibraryRelationships: true,
      reader: reviewReader,
    });
    const objects = objectMap(staged);
    const prepared = await prepareMediaRoot({
      metadata,
      objects,
      strategy: session.strategy,
      rootIdMap: session.rootIdMap,
    });
    const operation = buildPhysicalDeleteOperation([]);
    const attachment =
      prepared.linkedSource || prepared.protectedOriginal
        ? undefined
        : metadata.recording?.cursorAttachment;
    let cursorStage: { writer: RecordingCursorTrajectoryWriter; journalId: string } | undefined;
    if (attachment) {
      const object = requireObject(objects, attachment.objectId);
      const file = await readAssetFile(object.ref, 'cursor.bin');
      const privateIdentity = cursorTrajectoryStagingIdentity(journal.journalId, {
        recordingId: attachment.recordingId,
        trajectoryId: attachment.descriptor.trajectoryId,
      });
      const writer = await stageCursorTrajectoryStream({
        store: createRecordingCursorTrajectoryStore({
          database: initDB,
          mintGeneration: () => crypto.randomUUID(),
        }),
        attachment,
        source: {
          size: file.size,
          pipeTo: (sink, signal) => file.stream().pipeTo(sink, signal ? { signal } : {}),
        },
        stagingRecordingId: `${privateIdentity.recordingId}:${crypto.randomUUID()}`,
        stagingJournalId: journal.journalId,
      });
      cursorStage = { writer, journalId: journal.journalId };
      if (!prepared.telemetry) throw new Error('Restored cursor snapshot has no telemetry owner.');
      prepared.telemetry = {
        ...prepared.telemetry,
        cursorTrajectorySnapshot: {
          sourceRecordingId: attachment.sourceRecordingId,
          width: attachment.width,
          height: attachment.height,
          ref: { ...object.ref, sha256: attachment.descriptor.streamSha256 },
        },
      };
    }
    const eventsAttachment =
      prepared.linkedSource || prepared.protectedOriginal
        ? undefined
        : metadata.recording?.eventsAttachment;
    let eventsStage: { writer: RecordingEventsWriter; journalId: string } | undefined;
    if (eventsAttachment) {
      const object = requireObject(objects, eventsAttachment.objectId);
      const file = await readAssetFile(object.ref, 'events.bin');
      const privateIdentity = recordingEventsStagingIdentity(journal.journalId, {
        recordingId: eventsAttachment.recordingId,
        eventStreamId: eventsAttachment.descriptor.eventStreamId,
      });
      const writer = await stageRecordingEventsStream({
        store: createRecordingEventsStore({
          database: initDB,
          mintGeneration: () => crypto.randomUUID(),
        }),
        identity: {
          ...privateIdentity,
          recordingId: `${privateIdentity.recordingId}:${crypto.randomUUID()}`,
        },
        sourceIdentity: eventsAttachment,
        source: {
          size: file.size,
          pipeTo: (sink, signal) => file.stream().pipeTo(sink, signal ? { signal } : {}),
        },
        stagingJournalId: journal.journalId,
      });
      eventsStage = { writer, journalId: journal.journalId };
      if (!prepared.telemetry) throw new Error('Restored event snapshot has no telemetry owner.');
      prepared.telemetry = {
        ...prepared.telemetry,
        recordingEventsSnapshot: {
          sourceRecordingId: eventsAttachment.sourceRecordingId,
          ref: { ...object.ref, sha256: eventsAttachment.descriptor.streamSha256 },
        },
      };
    }
    const result = await commitPreparedMediaRoot({
      metadata,
      ...(folders ? { folders } : {}),
      objects,
      operation,
      prepared,
      rootKey: `media:library-item:${envelope.descriptor.rootId}`,
      session,
      ...(cursorStage ? { cursorStage } : {}),
      ...(eventsStage ? { eventsStage } : {}),
    });
    if (operation.assetIds.length > 0) {
      await completePhysicalDeleteOperation(operation, lifecyclePermit).catch(() => undefined);
    }
    return {
      ...result,
      retainedAssetIds: retainedMediaAssetIds({
        imported: result.imported,
        metadata,
        objects,
        prepared,
      }),
    };
  },
};
