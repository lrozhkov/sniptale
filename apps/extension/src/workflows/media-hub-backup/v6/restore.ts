import type { RampFormat } from '../../../features/video/review/speed-ramp-storage';
import { retireJournalRecordingEventStages } from '../../../composition/persistence/recordings/recording-events/staging';
import type { DurableAssetLifecyclePermit } from '../../../composition/persistence/infrastructure/mutation-barrier';
import { runWithDurableAssetLifecycleLock } from '../../../composition/persistence/infrastructure/mutation-barrier';
import { retireJournalCursorTrajectoryStages } from '../../../composition/persistence/recordings/cursor-trajectory/staging';
import { orderLibraryRestoreRoots } from './library-restore-order';
import { parsePortableMediaMetadata } from './root-codecs/media';
import {
  abortArchiveRestoreSession,
  beginArchiveRestoreRoot,
  clearArchiveRestoreCurrentRoot,
  completeArchiveRestoreSession,
  createAssetPublicationJournal,
  deleteReadyJournal,
  collectPreparedAssetCleanupFailures,
  publishReadyJournalWithRetry,
  readArchiveRestoreSession,
  runWithDurableAssetOperation,
  type ArchiveRestoreSession,
  type AssetReadyJournal,
} from '../../../composition/persistence/assets';
import {
  openArchiveReader,
  type ArchiveTransferProgress,
  type ArchiveRootDescriptor,
} from '../../../composition/archive-transfer';
import { restoreGallerySavedViews } from '../../../composition/persistence/gallery-saved-views';
import {
  restoreArchiveFolders,
  type ArchiveFolderRestore,
} from '../../../composition/persistence/library-folders/restore';
import { parseCatalog } from './catalog';
import { parseBoundedJson } from './codec';
import { parseBackupRootEnvelope } from './shared-object-envelope';
import {
  MAX_CATALOG_SHARD_BYTES,
  MAX_ROOT_METADATA_BYTES,
  MEDIA_HUB_BACKUP_ROOT_PROFILE_ORDER,
  type MediaHubBackupCatalogShard,
  type MediaHubBackupRootEnvelope,
  type MediaHubBackupManifestV6,
} from './contracts';
import { verifyMediaHubRestoreResume } from './restore-session';
import { stageArchiveRootObjects, type StagedArchiveObject } from './staging';
import { assertArchiveRootMetadataIdentity } from './root-codecs/root-identity';
import {
  MEDIA_HUB_BACKUP_PAYLOAD_LAYOUT,
  isSharedBackupLayout,
  assertReviewProjectLayout,
  assertCursorAttachmentLayout,
  assertImageHistoryLayout,
  assertLinkedLibraryLayout,
} from './layout';
import { decodeBackupMetadata } from './metadata-transport';
import { assertArchiveRootObjectInventory } from './root-codecs/object-inventory';

export interface ArchiveRootPublicationResult {
  conflicted: boolean;
  imported: boolean;
  retainedAssetIds: string[];
}

export interface ArchiveRootPublisher {
  profile: string;
  prepareStaged?(args: {
    reviewReader?: RampFormat;
    envelope: MediaHubBackupRootEnvelope;
    staged: StagedArchiveObject[];
    session?: ArchiveRestoreSession;
  }): Promise<{ envelope: MediaHubBackupRootEnvelope; staged: StagedArchiveObject[] }>;
  checkpointSkipIfExisting?(args: {
    reviewReader?: RampFormat;
    envelope: MediaHubBackupRootEnvelope;
    session: ArchiveRestoreSession;
  }): Promise<boolean>;
  publish(args: {
    reviewReader?: RampFormat;
    envelope: MediaHubBackupRootEnvelope;
    folders?: ArchiveFolderRestore;
    journal: AssetReadyJournal;
    lifecyclePermit?: DurableAssetLifecyclePermit;
    session: ArchiveRestoreSession;
    staged: StagedArchiveObject[];
  }): Promise<ArchiveRootPublicationResult>;
}

function profile(descriptor: ArchiveRootDescriptor): string {
  return descriptor.rootKind === 'media' ? `media:${descriptor.mediaSubtype}` : descriptor.rootKind;
}

function rootKey(descriptor: ArchiveRootDescriptor): string {
  return `${profile(descriptor)}:${descriptor.rootId}`;
}

function catalogRestorePriority(catalog: MediaHubBackupCatalogShard): number {
  const catalogProfile =
    catalog.rootKind === 'media' ? `media:${catalog.mediaSubtype}` : catalog.rootKind;
  const priority = (MEDIA_HUB_BACKUP_ROOT_PROFILE_ORDER as readonly string[]).indexOf(
    catalogProfile
  );
  return priority === -1 ? Number.MAX_SAFE_INTEGER : priority;
}

function orderedRestoreCatalogs(
  catalogs: readonly MediaHubBackupCatalogShard[]
): MediaHubBackupCatalogShard[] {
  return catalogs
    .map((catalog, index) => ({ catalog, index }))
    .sort(
      (left, right) =>
        catalogRestorePriority(left.catalog) - catalogRestorePriority(right.catalog) ||
        left.index - right.index
    )
    .map(({ catalog }) => catalog);
}

async function cleanupStaged(staged: readonly StagedArchiveObject[]): Promise<void> {
  const failures = await collectPreparedAssetCleanupFailures(
    staged.map((object) => object.ref.assetId)
  );
  if (failures.length > 0) throw new AggregateError(failures, 'Archive restore cleanup failed.');
}

async function cleanupFailedReadyJournal(journal: AssetReadyJournal): Promise<void> {
  await runWithDurableAssetLifecycleLock(async () => {
    await retireJournalCursorTrajectoryStages(journal.journalId);
    await retireJournalRecordingEventStages(journal.journalId);
    await deleteReadyJournal(journal.journalId);
  });
}

async function loadEnvelope(
  reader: Awaited<ReturnType<typeof openArchiveReader>>,
  descriptor: ArchiveRootDescriptor,
  manifest: MediaHubBackupManifestV6,
  signal?: AbortSignal,
  reviewReader?: RampFormat
): Promise<MediaHubBackupRootEnvelope> {
  const entry = reader.entry(descriptor.metadataPath);
  if (!entry) throw new Error(`Media backup root metadata is missing: ${descriptor.metadataPath}.`);
  const { envelope } = parseBackupRootEnvelope(
    parseBoundedJson(await entry.text(MAX_ROOT_METADATA_BYTES), MAX_ROOT_METADATA_BYTES),
    manifest
  );
  if (JSON.stringify(envelope.descriptor) !== JSON.stringify(descriptor)) {
    throw new Error('Media backup root descriptor changed after preflight.');
  }
  const decoded =
    manifest.layout === MEDIA_HUB_BACKUP_PAYLOAD_LAYOUT || isSharedBackupLayout(manifest.layout)
      ? (await decodeBackupMetadata(reader, envelope, signal, reviewReader)).envelope
      : envelope;
  assertArchiveRootMetadataIdentity(descriptor, decoded.metadata, reviewReader);
  assertReviewProjectLayout(decoded.metadata, manifest.layout);
  assertCursorAttachmentLayout(decoded.metadata, manifest.layout);
  assertImageHistoryLayout(decoded.metadata, manifest.layout);
  assertLinkedLibraryLayout(decoded.metadata, manifest.layout);
  if (isSharedBackupLayout(manifest.layout))
    await assertArchiveRootObjectInventory(
      decoded,
      reader,
      manifest.sharedObjects ?? [],
      reviewReader
    );
  return decoded;
}

async function restoreArchiveRoot(args: {
  reviewReader?: RampFormat;
  manifest: MediaHubBackupManifestV6;
  folders?: ArchiveFolderRestore;
  descriptor: ArchiveRootDescriptor;
  progress: ArchiveTransferProgress;
  publisher: ArchiveRootPublisher;
  reader: Awaited<ReturnType<typeof openArchiveReader>>;
  report(): void;
  session: ArchiveRestoreSession;
  signal?: AbortSignal;
}): Promise<ArchiveRestoreSession> {
  const key = rootKey(args.descriptor);
  let session = await beginArchiveRestoreRoot(args.session.operationId, key);
  let staged: StagedArchiveObject[] = [];
  let journal: AssetReadyJournal | null = null;
  try {
    const admission: Pick<typeof args, 'reviewReader'> = args.reviewReader
      ? { reviewReader: args.reviewReader }
      : {};
    let envelope = await loadEnvelope(
      args.reader,
      args.descriptor,
      args.manifest,
      args.signal,
      args.reviewReader
    );
    if (
      session.strategy === 'skip' &&
      args.publisher.checkpointSkipIfExisting &&
      (await args.publisher.checkpointSkipIfExisting({ envelope, session, ...admission }))
    ) {
      const current = await readArchiveRestoreSession(session.operationId);
      if (!current?.skippedRoots.includes(key)) {
        throw new Error('Media backup skipped root did not commit its session checkpoint.');
      }
      args.progress.currentFilename = null;
      args.progress.rootsComplete = current.committedRoots.length;
      args.report();
      return current;
    }
    staged = await stageArchiveRootObjects({
      ...admission,
      envelope,
      reader: args.reader,
      onBytesRead(bytes, filename) {
        args.progress.bytesRead += bytes;
        args.progress.bytesWritten += bytes;
        args.progress.currentFilename = filename;
        args.report();
      },
      ...(args.signal ? { signal: args.signal } : {}),
    });
    if (args.publisher.prepareStaged) {
      const prepared = await args.publisher.prepareStaged({
        envelope,
        staged,
        session,
        ...admission,
      });
      envelope = prepared.envelope;
      staged = prepared.staged;
    }
    journal = await createAssetPublicationJournal({
      assetRefs: staged.map((object) => object.ref),
      domain: 'archive-restore-root',
      operationId: session.operationId,
      payload: { rootKey: key },
    });
    let result: ArchiveRootPublicationResult | null = null;
    await publishReadyJournalWithRetry(journal, async (readyJournal, lifecyclePermit) => {
      result = await args.publisher.publish({
        ...admission,
        envelope,
        ...(args.folders ? { folders: args.folders } : {}),
        journal: readyJournal,
        session,
        staged,
        ...(lifecyclePermit ? { lifecyclePermit } : {}),
      });
    });
    const retained = new Set(
      (result as ArchiveRootPublicationResult | null)?.retainedAssetIds ?? []
    );
    await cleanupStaged(staged.filter((object) => !retained.has(object.ref.assetId)));
    const current = await readArchiveRestoreSession(session.operationId);
    if (!current || !current.committedRoots.includes(key)) {
      throw new Error('Media backup root publication did not commit its session checkpoint.');
    }
    args.progress.currentFilename = null;
    args.progress.rootsComplete = current.committedRoots.length;
    args.report();
    return current;
  } catch (error) {
    const current = await readArchiveRestoreSession(session.operationId);
    if (current?.committedRoots.includes(key)) {
      if (journal) await cleanupFailedReadyJournal(journal);
      return current;
    }
    if (journal) {
      try {
        await cleanupFailedReadyJournal(journal);
      } catch (cleanup) {
        throw new AggregateError([error, cleanup], 'Media backup ready journal cleanup failed.', {
          cause: cleanup,
        });
      }
    }
    await cleanupStaged(staged).catch((cleanupError: unknown) => {
      throw new AggregateError([error, cleanupError], 'Media backup restore rollback failed.', {
        cause: error,
      });
    });
    if (args.folders || (error instanceof DOMException && error.name === 'AbortError')) {
      await clearArchiveRestoreCurrentRoot(session.operationId);
    } else {
      await abortArchiveRestoreSession(session.operationId).catch(() => undefined);
    }
    throw error;
  }
}

export async function restoreMediaHubBackupV6(args: {
  reviewReader?: RampFormat;
  file: Blob;
  operationId: string;
  onProgress?: (progress: ArchiveTransferProgress) => void;
  publishers: readonly ArchiveRootPublisher[];
  signal?: AbortSignal;
}): Promise<ArchiveRestoreSession> {
  return runWithDurableAssetOperation(async (permit) => {
    const admission: Pick<typeof args, 'reviewReader'> = args.reviewReader
      ? { reviewReader: args.reviewReader }
      : {};
    const { inspection, session: verifiedSession } = await verifyMediaHubRestoreResume({
      ...admission,
      file: args.file,
      operationId: args.operationId,
      permit,
    });
    const publishers = new Map(args.publishers.map((publisher) => [publisher.profile, publisher]));
    const reader = await openArchiveReader(args.file);
    try {
      const progress: ArchiveTransferProgress = {
        bytesRead: 0,
        bytesWritten: 0,
        currentFilename: null,
        rootsComplete: verifiedSession.committedRoots.length,
      };
      const report = () => args.onProgress?.({ ...progress });
      let session = verifiedSession;
      const allDescriptors: ArchiveRootDescriptor[] = [];
      for (const catalog of orderedRestoreCatalogs(inspection.manifest.catalogs)) {
        const entry = reader.entry(catalog.path);
        if (!entry) throw new Error(`Media backup catalog is missing: ${catalog.path}.`);
        allDescriptors.push(...parseCatalog(await entry.text(MAX_CATALOG_SHARD_BYTES)));
      }
      const descriptors = await orderLibraryRestoreRoots(allDescriptors, async (descriptor) => {
        const envelope = await loadEnvelope(
          reader,
          descriptor,
          inspection.manifest,
          args.signal,
          args.reviewReader
        );
        const metadata = parsePortableMediaMetadata(envelope.metadata, {
          allowLibraryRelationships: true,
          reader: args.reviewReader,
        });
        const dependencies = (metadata.reviewAssets ?? []).flatMap((asset) =>
          [asset.libraryMediaId, asset.entry.originMediaId].filter(
            (id): id is string => Boolean(id) && id !== descriptor.rootId
          )
        );
        if (metadata.linkedSourceMediaId) dependencies.push(metadata.linkedSourceMediaId);
        for (const source of metadata.reviewSources ?? [])
          if (source.libraryMediaId) dependencies.push(source.libraryMediaId);
        return dependencies;
      });
      if (inspection.manifest.libraryFolders) args.signal?.throwIfAborted();
      const folders = inspection.manifest.libraryFolders
        ? await restoreArchiveFolders(
            verifiedSession,
            inspection.manifest.libraryFolders,
            inspection.folderItems ?? new Set()
          )
        : undefined;
      for (const descriptor of descriptors) {
        if (args.signal?.aborted) {
          throw new DOMException('Media backup restore was cancelled.', 'AbortError');
        }
        const key = rootKey(descriptor);
        if (session.committedRoots.includes(key)) continue;
        const publisher = publishers.get(profile(descriptor));
        if (!publisher)
          throw new Error(`Media backup root publisher is unavailable: ${profile(descriptor)}.`);
        session = await restoreArchiveRoot({
          ...admission,
          manifest: inspection.manifest,
          ...(folders ? { folders } : {}),
          descriptor,
          progress,
          publisher,
          reader,
          report,
          session,
          ...(args.signal ? { signal: args.signal } : {}),
        });
      }
      if (folders) args.signal?.throwIfAborted();
      if (inspection.manifest.galleryViews) {
        await restoreGallerySavedViews(
          inspection.manifest.galleryViews,
          session.strategy,
          inspection.manifest.archiveId
        );
      }
      return completeArchiveRestoreSession(session.operationId);
    } finally {
      await reader.close();
    }
  });
}
