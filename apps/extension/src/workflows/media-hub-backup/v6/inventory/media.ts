import { imageHistoryJsonAssetIds } from '../../../../composition/persistence/image-workspaces/history-contracts';
import {
  encodePortableImageHistory,
  projectImageHistoryMetadata,
  type PortableImageHistory,
} from '../root-codecs/image-history';
import { MAX_EXPANDED_ROOT_METADATA_BYTES } from '../contracts';
import type { PortableRecordingEventsAttachment } from '../root-codecs/recording-events';
import { portableRecordingTelemetry } from '../root-codecs/cursor-trajectory';
import {
  openStoredCursorTrajectoryStream,
  type CursorTrajectoryArchiveStore,
} from '../cursor-trajectory';
import type { PortableCursorTrajectoryAttachment } from '../root-codecs/cursor-trajectory';
import type { MediaHubBackupRootPreparation } from '../contracts';

import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  isRampStorageVersion,
  type VideoWorkspaceSnapshot,
  type RampWorkspaceSnapshot,
} from '../../../../composition/persistence/review-workspaces/contracts';
import {
  readSpeedRamps,
  type RampFormat,
} from '../../../../features/video/review/speed-ramp-storage';
import {
  type SequenceOriginal,
  matchesSequenceMedia,
  retainedSequenceSources,
  sequenceCarrier,
} from '../../../../composition/persistence/review-workspaces/sequence-sources';
import { projectRecordingMetadataPrivacy } from '../privacy';
import {
  type ArchiveSnapshot,
  isRampSnapshot,
  readArchiveSnapshot,
  preparePortableRampReview,
  readVideoReviewForBackup,
  remapVideoReviewRecordingSource,
  type VideoReviewBackupDatabase,
} from '../../../../composition/persistence/review-workspaces/backup-restore';
import {
  collectReviewAssetReferences,
  encodePortableReviewAssetRefs,
} from '../../../../composition/persistence/review-workspaces/asset-refs';
import {
  PROJECT_ASSETS_STORE,
  PROJECT_EXPORTS_STORE,
  VIDEO_WORKSPACES_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
  VIDEO_WORKSPACE_DRAFTS_STORE,
} from '../../../../composition/persistence/infrastructure/indexed-db/core.stores';
import {
  parseProjectAssetEntry,
  parseProjectExportEntry,
} from '../../../../composition/persistence/projects/read-guards';
import type { ArchivePathAllocator } from '../../../../composition/archive-transfer';
import {
  parseAssetRef,
  readAssetFile,
  type AssetRef,
} from '../../../../composition/persistence/assets';
import { parseImageWorkspaceEntry } from '../../../../composition/persistence/image-workspaces/parser';
import type { StoredImageWorkspaceEntry } from '../../../../composition/persistence/image-workspaces/contracts';
import type {
  MediaLibraryEntry,
  MediaLibraryItem,
  MediaThumbnailEntry,
} from '../../../../composition/persistence/media-library/contracts';
import {
  parseMediaLibraryEntry,
  withoutLocalOriginalClaim,
} from '../../../../composition/persistence/media-library/read-guards';
import type { StoredRecordingEntry } from '../../../../composition/persistence/recordings/contracts';
import { parseRecordingEntry } from '../../../../composition/persistence/recordings/index.guards';
import { parseRecordingTelemetryEntry } from '../../../../composition/persistence/recordings/telemetry.guards';
import { parseStoredWebSnapshotRecord } from '../../../../composition/persistence/web-snapshots';
import {
  ASSET_REFS_STORE,
  IMAGE_WORKSPACES_STORE,
  MEDIA_LIBRARY_STORE,
  RECORDING_TELEMETRY_STORE,
  STORE_NAME,
  THUMBNAILS_STORE,
  WEB_SNAPSHOTS_STORE,
} from '../../../../composition/persistence/infrastructure/indexed-db/core';
import { sanitizeWebSnapshotPackageProvenance } from '../../../../features/web-snapshot/provenance';
import { encodePortableEditorDocument } from '../root-codecs/editor-document';
import {
  encodePortableMediaOriginal,
  encodePortableThumbnail,
  type ArchiveMediaMetadata,
  type PortableMediaMetadata,
  type PortableReviewSource,
} from '../root-codecs/media';
import {
  projectImageWorkspacePrivacy,
  projectImageHistorySnapshotPrivacy,
  projectMediaEntryPrivacy,
  projectRecordingGroupMemberPrivacy,
} from '../privacy';
import type { JsonValue, MediaHubBackupExportOptions } from '../contracts';
import type { ArchiveRootObjectSource, MediaHubBackupRootInventoryItem } from '../export';
import { METADATA_ROOT, withDraftRoot } from '../layout';
import { PAGE_PACKAGE_ARCHIVE_MIME_TYPE } from '@sniptale/runtime-contracts/page-package';
import { buildPortableAggregatePresentation } from './presentation';
import { createObjectCollector, type DeferredInventoryAssets } from './helpers';

interface MediaInventoryDatabase extends VideoReviewBackupDatabase {
  /** A detached, fully inspected Sync capture. Never mix its rows with a live project. */
  readonly frozenRampReview?: RampWorkspaceSnapshot;
  get(store: string, key: unknown): Promise<unknown>;
}

function isThumbnail(value: unknown): value is MediaThumbnailEntry {
  return (
    typeof value === 'object' &&
    value !== null &&
    'assetId' in value &&
    typeof value.assetId === 'string' &&
    'blob' in value &&
    value.blob instanceof Blob &&
    'createdAt' in value &&
    typeof value.createdAt === 'number' &&
    'updatedAt' in value &&
    typeof value.updatedAt === 'number' &&
    'width' in value &&
    typeof value.width === 'number' &&
    'height' in value &&
    typeof value.height === 'number'
  );
}

async function readRefFile(
  db: MediaInventoryDatabase,
  assetId: string,
  filename: string
): Promise<File> {
  const ref = parseAssetRef(await db.get(ASSET_REFS_STORE, assetId));
  if (!ref) throw new Error(`Media backup asset reference is missing: ${assetId}.`);
  return readAssetFile(ref, filename);
}

/** One metadata-only selector serves archive inventory and explicit Library preparation. */
export function isMediaBackupItemSelected(
  item: { id: string; source: { kind: string }; lifecycle?: { storageClass: string } },
  options: MediaHubBackupExportOptions
): boolean {
  if (item.source.kind === 'web-snapshot' && !options.includeWebSnapshots) return false;
  const explicitlySelected = Boolean(options.selected?.mediaAssetIds.includes(item.id));
  if (item.lifecycle?.storageClass === 'temporary' && !options.includeDrafts) return false;
  return options.scope === 'all' || explicitlySelected;
}

function withoutExtension(filename: string): string {
  const index = filename.lastIndexOf('.');
  return index > 0 ? filename.slice(0, index) : filename;
}

function imageExtension(mimeType: string): string {
  if (mimeType === 'image/jpeg') return '.jpg';
  if (mimeType === 'image/webp') return '.webp';
  if (mimeType === 'image/gif') return '.gif';
  return mimeType === 'image/png' ? '.png' : '';
}

function mediaObjectDirectory(
  entry: MediaLibraryEntry,
  options: MediaHubBackupExportOptions
): string[] {
  const isDraft = entry.lifecycle?.storageClass === 'temporary';
  if (entry.source.kind === 'web-snapshot') {
    return withDraftRoot(isDraft, [
      'Web snapshots',
      options.includeSourceMetadata
        ? entry.sourceTitle || withoutExtension(entry.filename)
        : 'Snapshot',
    ]);
  }
  if (entry.mimeType.startsWith('audio/')) return withDraftRoot(isDraft, ['Audio']);
  if (entry.source.kind === 'recording' || entry.mimeType.startsWith('video/')) {
    return withDraftRoot(isDraft, ['Recordings']);
  }
  return withDraftRoot(isDraft, ['Screenshots']);
}

interface MediaObjectCollector {
  add(blob: Blob, filename: string, mimeType?: string, directory?: readonly string[]): string;
  addStream: ReturnType<typeof createObjectCollector>['addStreamObject'];
  addAsset: ReturnType<typeof createObjectCollector>['addAsset'];
  objects: ArchiveRootObjectSource[];
  references: ReturnType<typeof createObjectCollector>['references'];
  sizeOf(objectId: string): number;
}

function createMediaObjectCollector(
  rootIndex: number,
  paths: ArchivePathAllocator,
  deferredAssets: DeferredInventoryAssets | undefined,
  dependencyOnly: boolean
): MediaObjectCollector {
  const collector = createObjectCollector(
    `media-${String(rootIndex + 1).padStart(6, '0')}`,
    paths,
    deferredAssets
  );
  return {
    add(blob, filename, mimeType, directory) {
      return collector.addObject(
        blob,
        filename || `object-${collector.objects.length + 1}`,
        mimeType,
        dependencyOnly ? undefined : directory
      );
    },
    addStream: collector.addStreamObject,
    addAsset: (db, assetId, filename, mimeType, directory) =>
      collector.addAsset(db, assetId, filename, mimeType, dependencyOnly ? undefined : directory),
    objects: collector.objects,
    references: collector.references,
    sizeOf(objectId) {
      const object = collector.references.find((candidate) => candidate.ref.objectId === objectId);
      if (!object) throw new Error(`Media backup object is missing from inventory: ${objectId}.`);
      return object.ref.size;
    },
  };
}

async function buildRecordingSource(args: {
  collector: MediaObjectCollector;
  db: MediaInventoryDatabase;
  cursorStore?: CursorTrajectoryArchiveStore;
  entry: MediaLibraryEntry;
  options: MediaHubBackupExportOptions;
  recording: StoredRecordingEntry;
}) {
  const stored = args.recording;
  const originalObjectId = await args.collector.addAsset(
    args.db,
    stored.assetId,
    stored.filename,
    stored.mimeType,
    mediaObjectDirectory(args.entry, args.options)
  );
  const { assetId: _assetId, recordingMetadata, ...portableRecordingBase } = stored;
  const portableRecording = {
    ...portableRecordingBase,
    ...projectRecordingMetadataPrivacy(recordingMetadata, args.options),
    ...(stored.recordingGroup
      ? {
          recordingGroup: projectRecordingGroupMemberPrivacy(stored.recordingGroup, args.options),
        }
      : {}),
  };
  const rawTelemetry = args.options.includeTelemetry
    ? parseRecordingTelemetryEntry(await args.db.get(RECORDING_TELEMETRY_STORE, stored.id))
    : null;
  const telemetry = rawTelemetry ? portableRecordingTelemetry(rawTelemetry) : null;
  let cursorAttachment: PortableCursorTrajectoryAttachment | undefined;
  const descriptor = telemetry?.cursorTrajectory;
  const snapshot = rawTelemetry?.cursorTrajectorySnapshot;
  if (descriptor && snapshot) {
    const file = await readAssetFile(snapshot.ref, `${stored.id}-cursor.bin`);
    cursorAttachment = {
      recordingId: stored.id,
      sourceRecordingId: snapshot.sourceRecordingId,
      width: snapshot.width,
      height: snapshot.height,
      descriptor,
      objectId: args.collector.add(file, `${stored.id}-cursor.bin`, 'application/octet-stream'),
    };
  } else if (descriptor && descriptor.totalBlocks > 0) {
    const store = args.cursorStore;
    if (!store) throw new Error('Cursor trajectory export requires its frozen source.');
    const head = await store.getHead({
      recordingId: stored.id,
      trajectoryId: descriptor.trajectoryId,
    });
    if (!head || !head.finalized || head.stagingJournalId !== undefined)
      throw new Error('Cursor trajectory export source is unavailable.');
    const attachment: PortableCursorTrajectoryAttachment = {
      recordingId: stored.id,
      sourceRecordingId: head.sourceRecordingId,
      width: head.width,
      height: head.height,
      descriptor,
      objectId: args.collector.addStream(
        descriptor.totalBytes + descriptor.totalBlocks * 4,
        `${stored.id}-cursor.bin`,
        'application/octet-stream',
        async (signal) => {
          signal?.throwIfAborted();
          return openStoredCursorTrajectoryStream(store, attachment, head.writerGeneration);
        }
      ),
    };
    cursorAttachment = attachment;
  }
  let eventsAttachment: PortableRecordingEventsAttachment | undefined;
  const eventsDescriptor = telemetry?.recordingEvents;
  const eventsSnapshot = rawTelemetry?.recordingEventsSnapshot;
  if (eventsDescriptor && eventsDescriptor.totalBlocks > 0) {
    if (!eventsSnapshot)
      throw new Error('Recording events export requires its immutable snapshot.');
    const file = await readAssetFile(eventsSnapshot.ref, `${stored.id}-events.bin`);
    eventsAttachment = {
      recordingId: stored.id,
      sourceRecordingId: eventsSnapshot.sourceRecordingId,
      descriptor: eventsDescriptor,
      objectId: args.collector.add(file, `${stored.id}-events.bin`, 'application/octet-stream'),
    };
  }
  return {
    originalObjectId,
    recording: {
      entry: portableRecording,
      ...(telemetry ? { telemetry } : {}),
      ...(cursorAttachment ? { cursorAttachment } : {}),
      ...(eventsAttachment ? { eventsAttachment } : {}),
    } satisfies NonNullable<PortableMediaMetadata['recording']>,
  };
}

async function buildWebSnapshotSource(args: {
  collector: MediaObjectCollector;
  db: MediaInventoryDatabase;
  entry: MediaLibraryEntry;
  options: MediaHubBackupExportOptions;
  snapshotId: string;
}) {
  const stored = parseStoredWebSnapshotRecord(
    await args.db.get(WEB_SNAPSHOTS_STORE, args.snapshotId)
  );
  if (!stored) {
    throw new Error(`Web snapshot backup metadata is missing: ${args.snapshotId}.`);
  }
  const packageFile = await readRefFile(
    args.db,
    stored.packageAssetId,
    `${stored.id}.sniptale-page-package.zip`
  );
  const sanitized = await sanitizeWebSnapshotPackageProvenance(packageFile, stored.manifest, {
    includeSourceMetadata: args.options.includeSourceMetadata,
  });
  const packageObjectId = args.collector.add(
    sanitized.packageBlob,
    `${stored.id}.sniptale-page-package.zip`,
    PAGE_PACKAGE_ARCHIVE_MIME_TYPE,
    mediaObjectDirectory(args.entry, args.options)
  );
  const screenshotObjectId = await args.collector.addAsset(
    args.db,
    stored.screenshotAssetId,
    args.options.includeSourceMetadata
      ? `${args.entry.sourceTitle || 'screenshot'}${imageExtension(stored.screenshotMimeType)}`
      : `screenshot${imageExtension(stored.screenshotMimeType)}`,
    stored.screenshotMimeType,
    mediaObjectDirectory(args.entry, args.options)
  );
  const { packageAssetId: _package, screenshotAssetId: _screenshot, ...portable } = stored;
  return {
    originalObjectId: packageObjectId,
    webSnapshot: {
      entry: {
        ...portable,
        manifest: sanitized.manifest,
        size: sanitized.packageBlob.size,
      },
      packageObjectId,
      screenshotObjectId,
    } satisfies NonNullable<PortableMediaMetadata['webSnapshot']>,
  };
}

async function buildMediaSource(args: {
  expectedReview?: VideoWorkspaceSnapshot | undefined;
  originalOnlyAssetId?: string;
  collector: MediaObjectCollector;
  db: MediaInventoryDatabase;
  cursorStore?: CursorTrajectoryArchiveStore;
  entry: MediaLibraryEntry;
  options: MediaHubBackupExportOptions;
}): Promise<
  Partial<
    Pick<
      PortableMediaMetadata,
      | 'recording'
      | 'webSnapshot'
      | 'projectAsset'
      | 'projectExport'
      | 'videoReview'
      | 'reviewAssets'
    >
  > & {
    originalObjectId: string;
  }
> {
  const entry = args.entry;
  if (entry.source.kind === 'screenshot') {
    if (!entry.blob) throw new Error(`Screenshot backup bytes are missing: ${entry.id}.`);
    return {
      originalObjectId: args.collector.add(
        entry.blob,
        entry.filename,
        entry.mimeType,
        mediaObjectDirectory(entry, args.options)
      ),
    };
  }
  if (entry.source.kind === 'recording') {
    const recording = parseRecordingEntry(await args.db.get(STORE_NAME, entry.source.recordingId));
    if (!recording) throw new Error('Recording source is missing.');
    if (args.originalOnlyAssetId && recording.assetId !== args.originalOnlyAssetId)
      throw new Error('Review recording changed before backup.');
    const storedReview = args.originalOnlyAssetId
      ? undefined
      : await readVideoReviewForBackup({
          db: args.db,
          aggregateId: entry.id,
          sourceAssetId: recording.assetId,
          expectedSnapshot: args.expectedReview,
        });
    const videoReview = encodePortableReviewAssetRefs(storedReview);
    return {
      ...(await buildRecordingSource({ ...args, entry, recording })),
      ...(videoReview ? { videoReview } : {}),
      ...(storedReview
        ? { reviewAssets: await buildReviewAssets(args.db, args.collector, storedReview.workspace) }
        : {}),
    };
  }
  if (entry.source.kind === 'web-snapshot') {
    return buildWebSnapshotSource({ ...args, entry, snapshotId: entry.source.snapshotId });
  }
  if (entry.source.kind === 'stored-asset') {
    return {
      originalObjectId: await args.collector.addAsset(
        args.db,
        entry.source.assetId,
        entry.filename,
        entry.mimeType,
        mediaObjectDirectory(entry, args.options)
      ),
    };
  }
  const child =
    entry.source.kind === 'project-asset'
      ? parseProjectAssetEntry(await args.db.get(PROJECT_ASSETS_STORE, entry.source.projectAssetId))
      : parseProjectExportEntry(await args.db.get(PROJECT_EXPORTS_STORE, entry.source.exportId));
  if (!child) throw new Error('Project source is missing.');
  if (args.originalOnlyAssetId && child.assetId !== args.originalOnlyAssetId)
    throw new Error('Review project source changed before backup.');
  const storedReview =
    args.originalOnlyAssetId || entry.kind === 'image' || entry.kind === 'screenshot'
      ? undefined
      : await readVideoReviewForBackup({
          db: args.db,
          aggregateId: entry.id,
          sourceAssetId: child.assetId,
          expectedSnapshot: args.expectedReview,
        });
  const videoReview = encodePortableReviewAssetRefs(storedReview);
  const reviewAssets = storedReview
    ? await buildReviewAssets(args.db, args.collector, storedReview.workspace)
    : [];
  const originalObjectId = await args.collector.addAsset(
    args.db,
    child.assetId,
    entry.filename,
    entry.mimeType,
    mediaObjectDirectory(entry, args.options)
  );
  if (entry.source.kind === 'project-asset') {
    const asset = parseProjectAssetEntry(child);
    if (!asset) throw new Error('Project video asset is invalid.');
    return {
      ...encodePortableMediaOriginal({ projectAsset: asset, originalObjectId }),
      ...(videoReview ? { videoReview, reviewAssets } : {}),
    };
  }
  const exportEntry = parseProjectExportEntry(child);
  if (!exportEntry) throw new Error('Project video export is invalid.');
  const { assetId: _exportLocalId, recordingMetadata, ...portableExport } = exportEntry;
  const projectExport = {
    ...portableExport,
    ...projectRecordingMetadataPrivacy(recordingMetadata, args.options),
  };
  return { originalObjectId, projectExport, ...(videoReview ? { videoReview, reviewAssets } : {}) };
}

async function buildReviewAssets(
  db: MediaInventoryDatabase,
  collector: MediaObjectCollector,
  workspace: Parameters<typeof collectReviewAssetReferences>[0]
): Promise<NonNullable<PortableMediaMetadata['reviewAssets']>> {
  const assets: NonNullable<PortableMediaMetadata['reviewAssets']> = [];
  const references = new Set([...collectReviewAssetReferences(workspace)].sort());
  const collected = new Set<string>();
  for (const reference of references) {
    if (!reference.startsWith('project-asset:'))
      throw new Error('Review-referenced asset kind is unsupported.');
    const id = reference.slice('project-asset:'.length);
    if (collected.has(id)) continue;
    collected.add(id);
    const entry = parseProjectAssetEntry(await db.get(PROJECT_ASSETS_STORE, id));
    if (!entry) throw new Error(`Review-referenced project asset is missing: ${reference}.`);
    const media = parseMediaLibraryEntry(await db.get(MEDIA_LIBRARY_STORE, reference));
    const filename = media?.filename ?? id;
    const { assetId: _assetId, ...portable } = entry;
    const videoReview =
      !media && entry.mimeType.startsWith('video/')
        ? await readVideoReviewForBackup({
            db,
            aggregateId: reference,
            sourceAssetId: entry.assetId,
          })
        : undefined;
    if (videoReview)
      for (const reference of [...collectReviewAssetReferences(videoReview.workspace)].sort())
        references.add(reference);
    assets.push({
      entry: portable,
      filename,
      ...(media ? { libraryMediaId: reference } : { publishToLibrary: false }),
      ...(videoReview ? { videoReview: encodePortableReviewAssetRefs(videoReview) } : {}),
      objectId: await collector.addAsset(db, entry.assetId, filename, entry.mimeType),
    });
  }
  return assets;
}

async function buildThumbnail(args: {
  collector: MediaObjectCollector;
  db: MediaInventoryDatabase;
  entry: MediaLibraryEntry;
  isImageAggregate: boolean;
}) {
  if (args.isImageAggregate) return undefined;
  const value = await args.db.get(THUMBNAILS_STORE, args.entry.id);
  if (!isThumbnail(value)) return undefined;
  return encodePortableThumbnail(
    value,
    args.collector.add(value.blob, `${args.entry.id}-thumbnail`, value.blob.type || 'image/png')
  );
}

async function buildWorkspace(args: {
  collector: MediaObjectCollector;
  db: MediaInventoryDatabase;
  entry: MediaLibraryEntry;
  isImageAggregate: boolean;
  options: MediaHubBackupExportOptions;
  linkedImage?: StoredImageWorkspaceEntry;
}): Promise<PortableMediaMetadata['workspace']> {
  if (!args.isImageAggregate) return undefined;
  const stored = parseImageWorkspaceEntry(await args.db.get(IMAGE_WORKSPACES_STORE, args.entry.id));
  if (
    args.linkedImage &&
    (!stored ||
      stored.sourceMediaId !== args.linkedImage.sourceMediaId ||
      stored.revision !== args.linkedImage.revision ||
      stored.lifecycle?.updatedAt !== args.linkedImage.lifecycle?.updatedAt)
  )
    throw new Error('Image project changed during backup preparation.');
  if (!stored) return undefined;
  const privateWorkspace = projectImageWorkspacePrivacy(stored, args.options);
  const objectsByAssetId = new Map<string, string>();
  for (const asset of privateWorkspace.document.assets) {
    if (objectsByAssetId.has(asset.assetId)) continue;
    objectsByAssetId.set(
      asset.assetId,
      await args.collector.addAsset(args.db, asset.assetId, `${args.entry.id}-${asset.role}`)
    );
  }
  const {
    document,
    history,
    publicationId: _publicationId,
    sourceMediaId: _sourceMediaId,
    lifecycle: _lifecycle,
    ...workspaceMetadata
  } = privateWorkspace;
  let portableHistory: PortableImageHistory | undefined;
  if (history) {
    const jsonIds = new Set(imageHistoryJsonAssetIds(history));
    const jsonRefs = new Map<string, AssetRef>();
    let bytes = 0;
    for (const id of jsonIds) {
      const ref = parseAssetRef(await args.db.get(ASSET_REFS_STORE, id));
      if (
        !ref ||
        ref.assetId !== id ||
        ref.mimeType.split(';', 1)[0]!.toLowerCase() !== 'application/json' ||
        ref.size > (history.version === 2 ? MAX_EXPANDED_ROOT_METADATA_BYTES : 64 * 1024 * 1024)
      )
        throw new Error('Image history JSON resource is invalid.');
      bytes += ref.size;
      if (bytes > MAX_EXPANDED_ROOT_METADATA_BYTES)
        throw new Error('Image history exceeds the archive metadata budget.');
      jsonRefs.set(id, ref);
    }
    const projected = await projectImageHistoryMetadata({
      history,
      readJson: async (id) => {
        const ref = jsonRefs.get(id);
        if (!ref) throw new Error('Image history JSON resource is missing.');
        return (await readAssetFile(ref, `${args.entry.id}-history`)).text();
      },
      projectSnapshot: (snapshot) => projectImageHistorySnapshotPrivacy(snapshot, args.options),
    });
    const packedObjectId =
      projected.packed === undefined
        ? undefined
        : args.collector.add(
            new Blob([projected.packed], { type: 'application/json' }),
            `${args.entry.id}-history.json`
          );
    const snapshotObjectIds = packedObjectId
      ? projected.snapshots.map(() => packedObjectId)
      : projected.snapshots.map(({ json }, index) =>
          args.collector.add(
            new Blob([json], { type: 'application/json' }),
            `${args.entry.id}-history-${index}.json`
          )
        );
    if (packedObjectId) objectsByAssetId.set(history.snapshots[0]!.assetId, packedObjectId);
    for (const unit of projected.values)
      if (!objectsByAssetId.has(unit.assetId))
        objectsByAssetId.set(
          unit.assetId,
          await args.collector.addAsset(
            args.db,
            unit.assetId,
            `${args.entry.id}-history-${unit.id}`
          )
        );
    portableHistory = encodePortableImageHistory({
      history,
      objectsByAssetId,
      snapshotObjectIds,
      values: projected.values,
    });
  }
  return {
    ...workspaceMetadata,
    ...(portableHistory ? { history: portableHistory } : {}),
    document: encodePortableEditorDocument({ document, objectsByAssetId }),
  };
}

function buildRootSummary(args: {
  entry: MediaLibraryEntry;
  options: MediaHubBackupExportOptions;
  presentation: PortableMediaMetadata['presentation'];
  source: Partial<Pick<PortableMediaMetadata, 'recording' | 'webSnapshot'>>;
  thumbnail: PortableMediaMetadata['thumbnail'];
}) {
  return {
    draftCount: args.entry.lifecycle?.storageClass === 'temporary' ? 1 : 0,
    recordingCount: args.source.recording ? 1 : 0,
    sourceMetadataCount:
      args.options.includeSourceMetadata &&
      Boolean(args.entry.sourceFavicon || args.entry.sourceTitle || args.entry.sourceUrl)
        ? 1
        : 0,
    telemetryCount:
      args.source.recording?.telemetry ||
      (args.options.includeTelemetry && args.entry.recordingMetadata)
        ? 1
        : 0,
    thumbnailCount:
      (args.thumbnail ? 1 : 0) +
      (args.presentation ? 1 + (args.presentation.previewObjectId ? 1 : 0) : 0),
    webSnapshotCount: args.source.webSnapshot ? 1 : 0,
  };
}

/** Source originals carry telemetry in their own roots. Never follow unrelated editor sidecars. */
async function buildSequenceSources(
  args: { db: MediaInventoryDatabase; options: MediaHubBackupExportOptions },
  collector: MediaObjectCollector,
  review: ArchiveSnapshot,
  carrier: string,
  linked: boolean,
  primary: Pick<PortableMediaMetadata, 'recording'>
) {
  const sources: PortableReviewSource[] = [];
  const originals = new Map<string, SequenceOriginal>();
  for (const item of retainedSequenceSources(review.workspace)) {
    const media =
      item.mediaId && parseMediaLibraryEntry(await args.db.get(MEDIA_LIBRARY_STORE, item.mediaId));
    const ref = parseAssetRef(await args.db.get(ASSET_REFS_STORE, item.assetId));
    if (!media || !ref || !matchesSequenceMedia(item, media, ref))
      throw new Error('Review media original is unavailable.');
    if (originals.has(media.id)) continue;
    if (media.id === carrier) {
      originals.set(media.id, {
        media,
        ref,
        recordingGroup: primary.recording?.entry.recordingGroup,
      });
      continue;
    }
    const { blob: _blob, ...entry } = withoutLocalOriginalClaim(media);
    const owner = await buildMediaSource({
      collector,
      db: args.db,
      entry,
      options: { ...args.options, includeTelemetry: false },
      originalOnlyAssetId: item.assetId,
    });
    originals.set(media.id, { media, ref, recordingGroup: owner.recording?.entry.recordingGroup });
    sources.push({
      entry: projectMediaEntryPrivacy(entry, args.options),
      ...owner,
      ...(linked ? { libraryMediaId: media.id } : {}),
    });
  }
  return { sources, originals };
}

async function buildMediaRoot(args: {
  reader?: RampFormat | undefined;
  expectedReview?: ArchiveSnapshot | undefined;
  sourceMediaId?: string;
  linkedImage?: StoredImageWorkspaceEntry;
  includeLibraryRelationships?: boolean;
  db: MediaInventoryDatabase;
  cursorStore?: CursorTrajectoryArchiveStore;
  item: MediaLibraryItem;
  options: MediaHubBackupExportOptions;
  paths: ArchivePathAllocator;
  prepareRoot?: MediaHubBackupRootPreparation;
  deferredAssets?: DeferredInventoryAssets;
  rootIndex: number;
}): Promise<MediaHubBackupRootInventoryItem> {
  await args.prepareRoot?.({
    rootKind: args.linkedImage ? 'image-project' : args.sourceMediaId ? 'video-review' : 'media',
    rootId: args.item.id,
  });
  const sourceEntry = parseMediaLibraryEntry(
    await args.db.get(MEDIA_LIBRARY_STORE, args.sourceMediaId ?? args.item.id)
  );
  if (!sourceEntry) throw new Error(`Media backup row is invalid: ${args.item.id}.`);
  const linkedSourceMediaId =
    args.linkedImage?.sourceMediaId ??
    (args.includeLibraryRelationships ? args.sourceMediaId : undefined);
  const entry = {
    ...sourceEntry,
    id: args.item.id,
    ...(linkedSourceMediaId && args.item.lifecycle ? { lifecycle: args.item.lifecycle } : {}),
  };
  const collector = createMediaObjectCollector(
    args.rootIndex,
    args.paths,
    args.deferredAssets,
    linkedSourceMediaId !== undefined
  );
  const expectedReview =
    args.expectedReview?.workspace.aggregateId === entry.id ? args.expectedReview : undefined;
  const ramp = expectedReview && isRampSnapshot(expectedReview) ? expectedReview : undefined;
  const originalOnlyAssetId =
    ramp && (sequenceCarrier(ramp.workspace)?.assetId ?? ramp.workspace.sourceAssetId);
  if (
    ramp &&
    (!linkedSourceMediaId ||
      args.reader !== readSpeedRamps ||
      !originalOnlyAssetId ||
      sourceEntry.id !== linkedSourceMediaId)
  )
    throw new Error('Review project requires an admitted Library original.');
  const source = await buildMediaSource({
    collector,
    db: args.db,
    ...(args.cursorStore ? { cursorStore: args.cursorStore } : {}),
    entry,
    options: args.options,
    ...(originalOnlyAssetId ? { originalOnlyAssetId } : {}),
    expectedReview: expectedReview && !isRampSnapshot(expectedReview) ? expectedReview : undefined,
  });
  const isImageAggregate =
    (entry.source.kind === 'screenshot' ||
      entry.source.kind === 'stored-asset' ||
      entry.source.kind === 'project-asset') &&
    (entry.kind === 'image' || entry.kind === 'screenshot');
  const thumbnail = linkedSourceMediaId
    ? undefined
    : await buildThumbnail({ collector, db: args.db, entry, isImageAggregate });
  const workspace = await buildWorkspace({
    collector,
    db: args.db,
    entry,
    isImageAggregate,
    options: args.options,
    ...(args.linkedImage ? { linkedImage: args.linkedImage } : {}),
  });
  const presentation = isImageAggregate
    ? await buildPortableAggregatePresentation({
        addObject: (blob, filename, mimeType) => collector.add(blob, filename, mimeType),
        aggregateId: entry.id,
        aggregateKind: 'image',
        db: args.db,
      })
    : undefined;
  const { blob: _blob, ...entryWithoutBlob } = withoutLocalOriginalClaim(entry);
  const portableEntry =
    entry.source.kind === 'web-snapshot' && !args.options.includeSourceMetadata
      ? {
          ...entryWithoutBlob,
          filename: 'snapshot.sniptale-page-package.zip',
          originalFilename: 'snapshot.sniptale-page-package.zip',
        }
      : entryWithoutBlob;
  const metadata: ArchiveMediaMetadata = {
    entry: {
      ...projectMediaEntryPrivacy(
        { ...portableEntry, size: collector.sizeOf(source.originalObjectId) },
        args.options
      ),
      source: entry.source.kind === 'stored-asset' ? { kind: 'stored-asset' } : entry.source,
    },
    originalObjectId: source.originalObjectId,
    ...(linkedSourceMediaId
      ? { linkedSourceMediaId }
      : args.includeLibraryRelationships && sourceEntry.savedIndependently !== undefined
        ? { savedIndependently: sourceEntry.savedIndependently }
        : {}),
    ...(presentation ? { presentation } : {}),
    ...(source.recording ? { recording: source.recording } : {}),
    ...(source.projectAsset ? { projectAsset: source.projectAsset } : {}),
    ...(source.projectExport ? { projectExport: source.projectExport } : {}),
    ...(source.videoReview ? { videoReview: source.videoReview } : {}),
    ...(source.reviewAssets?.length ? { reviewAssets: source.reviewAssets } : {}),
    ...(thumbnail ? { thumbnail } : {}),
    ...(source.webSnapshot ? { webSnapshot: source.webSnapshot } : {}),
    ...(workspace ? { workspace } : {}),
  };
  const primary = ramp
    ? sequenceCarrier(ramp.workspace)?.mediaId
    : source.videoReview?.primaryMediaId;
  let originals: Map<string, SequenceOriginal> | undefined;
  if (primary) {
    if (!expectedReview || primary !== args.sourceMediaId)
      throw new Error('Review media selection changed before backup.');
    const inventory = await buildSequenceSources(
      args,
      collector,
      expectedReview,
      primary,
      !!linkedSourceMediaId,
      source
    );
    if (inventory.sources.length) metadata.reviewSources = inventory.sources;
    originals = inventory.originals;
  }
  if (ramp && originalOnlyAssetId) {
    const assets = await buildReviewAssets(args.db, collector, ramp.workspace);
    if (assets.length) metadata.reviewAssets = assets;
    const snapshot = await readArchivedReview(args.db, entry.id, args.reader);
    if (!isRampSnapshot(snapshot)) throw new Error('Review project changed before backup.');
    metadata.videoReview = preparePortableRampReview({
      snapshot,
      expectedSnapshot: ramp,
      aggregateId: entry.id,
      sourceAssetId: originalOnlyAssetId,
      ...(originals ? { originals } : {}),
    });
  } else if (!primary && args.sourceMediaId && !linkedSourceMediaId) {
    const localId = entry.id.slice(entry.id.indexOf(':') + 1);
    if (metadata.entry.source.kind === 'recording' && metadata.recording) {
      if (source.videoReview)
        metadata.videoReview = remapVideoReviewRecordingSource(
          source.videoReview,
          metadata.entry.source.recordingId,
          localId
        );
      metadata.entry.source = { kind: 'recording', recordingId: localId };
      metadata.recording = {
        ...metadata.recording,
        entry: { ...metadata.recording.entry, id: localId },
        ...(metadata.recording.cursorAttachment
          ? { cursorAttachment: { ...metadata.recording.cursorAttachment, recordingId: localId } }
          : {}),
        ...(metadata.recording.eventsAttachment
          ? { eventsAttachment: { ...metadata.recording.eventsAttachment, recordingId: localId } }
          : {}),
        ...(metadata.recording.telemetry
          ? { telemetry: { ...metadata.recording.telemetry, recordingId: localId } }
          : {}),
      };
    } else if (metadata.entry.source.kind === 'project-asset' && metadata.projectAsset) {
      metadata.entry.source = { kind: 'project-asset', projectAssetId: localId };
      metadata.projectAsset = { ...metadata.projectAsset, id: localId };
    } else if (metadata.entry.source.kind === 'project-export' && metadata.projectExport) {
      metadata.entry.source = { ...metadata.entry.source, exportId: localId };
      metadata.projectExport = { ...metadata.projectExport, id: localId };
    }
  }
  return {
    descriptor: {
      mediaSubtype: 'library-item',
      metadataPath: `${METADATA_ROOT}/media/${encodeURIComponent(entry.id)}.json`,
      objectCount: collector.references.length,
      rootId: entry.id,
      rootKind: 'media',
      totalBytes: collector.references.reduce((total, object) => total + object.ref.size, 0),
    },
    load: async () => ({ metadata: metadata as unknown as JsonValue, objects: collector.objects }),
    summary: buildRootSummary({ entry, options: args.options, presentation, source, thumbnail }),
  };
}

export async function readArchivedReview(
  db: MediaInventoryDatabase,
  aggregateId: string,
  reader?: RampFormat
): Promise<ArchiveSnapshot> {
  const frozen = db.frozenRampReview;
  if (frozen) {
    if (
      reader !== readSpeedRamps ||
      db.frozenReview ||
      !isRampSnapshot(frozen) ||
      frozen.workspace.aggregateId !== aggregateId
    )
      throw new Error('Unsupported frozen review inventory.');
    return frozen;
  }
  if (db.frozenReview?.workspace.aggregateId === aggregateId) return db.frozenReview;
  const tx = db.transaction(
    [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    'readonly'
  );
  const snapshot = await readArchiveSnapshot(tx, aggregateId, reader);
  await tx.done;
  if (!snapshot) throw new Error('Quick project changed before backup.');
  return snapshot;
}

export async function buildMediaRootInventory(args: {
  reader?: RampFormat | undefined;
  rampProjects?: ReadonlyMap<string, RampWorkspaceSnapshot>;
  expectedReview?: ArchiveSnapshot | undefined;
  reviewWorkspaceHeads?: readonly unknown[];
  imageProjects?: readonly StoredImageWorkspaceEntry[];
  includeLibraryRelationships?: boolean;
  requiredMediaIds?: ReadonlySet<string>;
  db: MediaInventoryDatabase;
  cursorStore?: CursorTrajectoryArchiveStore;
  items: MediaLibraryItem[];
  coveredProjectMediaIds?: ReadonlySet<string>;
  options: MediaHubBackupExportOptions;
  paths: ArchivePathAllocator;
  prepareRoot?: MediaHubBackupRootPreparation;
  deferredAssets?: DeferredInventoryAssets;
  onRootFailure?(item: MediaLibraryItem, error: unknown): boolean;
}): Promise<MediaHubBackupRootInventoryItem[]> {
  const roots: MediaHubBackupRootInventoryItem[] = [];
  const items = args.items
    .filter(
      (item) =>
        isMediaBackupItemSelected(item, args.options) &&
        !args.coveredProjectMediaIds?.has(item.id) &&
        (args.options.scope !== 'all' ||
          !args.includeLibraryRelationships ||
          item.savedIndependently !== false ||
          args.requiredMediaIds?.has(item.id))
    )
    .sort((a, b) => a.id.localeCompare(b.id));
  for (const [rootIndex, item] of items.entries()) {
    try {
      roots.push(await buildMediaRoot({ ...args, item, rootIndex }));
    } catch (error) {
      if (
        (error instanceof Error && error.name === 'AbortError') ||
        !args.onRootFailure?.(item, error)
      )
        throw error;
    }
  }
  let rootIndex = items.length;
  const byId = new Map(args.items.map((item) => [item.id, item]));
  for (const image of args.imageProjects ?? []) {
    const sourceMediaId = image.sourceMediaId;
    const original = sourceMediaId ? byId.get(sourceMediaId) : undefined;
    if (!sourceMediaId || !original || !image.lifecycle)
      throw new Error('Image project original is unavailable for backup.');
    roots.push(
      await buildMediaRoot({
        ...args,
        item: { ...original, id: image.aggregateId, lifecycle: image.lifecycle },
        sourceMediaId,
        linkedImage: image,
        rootIndex: rootIndex++,
      })
    );
  }
  for (const head of args.reviewWorkspaceHeads ?? []) {
    if (
      !isRecord(head) ||
      (typeof head['sourceMediaId'] !== 'string' &&
        head['formatVersion'] !== 8 &&
        !isRampStorageVersion(head['formatVersion']) &&
        !(head['formatVersion'] === 5 && 'history' in head)) ||
      typeof head['aggregateId'] !== 'string'
    )
      continue;
    if (
      args.options.scope === 'selected' &&
      !args.options.selected?.mediaAssetIds.includes(head['aggregateId'])
    )
      continue;
    const archived =
      args.rampProjects?.get(head['aggregateId']) ??
      (await readArchivedReview(args.db, head['aggregateId'], args.reader));
    if (isRampStorageVersion(head['formatVersion']) && !isRampSnapshot(archived))
      throw new Error('Quick project changed before backup.');
    const sequence =
      archived.workspace.formatVersion === 5 || archived.workspace.formatVersion === 7;
    const sourceMediaId = sequence
      ? sequenceCarrier(archived.workspace)?.mediaId
      : archived.workspace.sourceMediaId;
    const source = sourceMediaId ? byId.get(sourceMediaId) : undefined;
    if ((sequence || isRampSnapshot(archived)) && !source)
      throw new Error('Review carrier is unavailable for backup.');
    if (
      !source ||
      (!args.includeLibraryRelationships &&
        archived.workspace.project?.lifecycle.trashedAt !== undefined)
    )
      continue;
    const item = {
      ...source,
      id: archived.workspace.aggregateId,
      ...(archived.workspace.project ? { lifecycle: archived.workspace.project.lifecycle } : {}),
    };
    if (!isMediaBackupItemSelected(item, args.options)) continue;
    roots.push(
      await buildMediaRoot({
        ...args,
        item,
        ...(sourceMediaId ? { sourceMediaId } : {}),
        expectedReview:
          args.expectedReview?.workspace.aggregateId === archived.workspace.aggregateId
            ? args.expectedReview
            : archived,
        rootIndex: rootIndex++,
      })
    );
  }
  return roots;
}
