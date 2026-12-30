import type { RampFormat } from '../../../features/video/review/speed-ramp-storage';
import {
  createArchiveWriter,
  type ArchiveRootDescriptor,
  type ArchiveTransferProgress,
  type ExportSink,
} from '../../../composition/archive-transfer';
import { encodeCatalogShards } from './catalog';
import {
  parseArchiveRootDescriptor,
  parseRootEnvelope,
  parseBoundedJson,
  parseManifestV6,
} from './codec';
import {
  MEDIA_HUB_BACKUP_FORMAT,
  MEDIA_HUB_BACKUP_ROOT_PROFILE_ORDER,
  MEDIA_HUB_BACKUP_VERSION,
  MAX_ROOT_METADATA_BYTES,
  MAX_EXPANDED_ARCHIVE_METADATA_BYTES,
  type ArchiveLibraryFolders,
  type MediaHubBackupRootInventoryItem,
  type MediaHubBackupCatalogShard,
  type MediaHubBackupManifestV6,
  type MediaHubBackupPrivacyFlags,
} from './contracts';
import {
  CATALOG_ROOT,
  MANIFEST_PATH,
  MEDIA_HUB_BACKUP_LAYOUT,
  MEDIA_HUB_BACKUP_PAYLOAD_LAYOUT,
  MEDIA_HUB_BACKUP_ORGANIZATION_LAYOUT,
  MEDIA_HUB_BACKUP_SHARED_LAYOUT,
  isSharedBackupLayout,
  assertReviewProjectLayout,
  assertCursorAttachmentLayout,
  assertImageHistoryLayout,
  assertLinkedLibraryLayout,
  resolveMediaHubBackupMetadataLayout,
  type MediaHubBackupLayout,
} from './layout';
import { encodeBackupMetadata } from './metadata-transport';
import { assertBackupByteBudget } from './errors';
import {
  BackupSnapshotCleanupError,
  disposeBackupObjectSnapshots,
  finalizeSharedBackupSnapshots,
  isBackupSnapshotStorageError,
  prepareSharedBackupExport,
  snapshotBackupRoot,
  type ExportObjectSnapshot,
} from './shared-object-export';
import {
  isActivePersistenceMutationTransitionPermit,
  runWithPersistenceMutationTransition,
  type PersistenceMutationTransitionPermit,
} from '../../../composition/persistence/infrastructure/mutation-barrier';
import { openArchiveRootObjectSource } from './object-source';
import { parseSharedRootEnvelope } from './shared-object-envelope';
import { parsePortableMediaMetadata } from './root-codecs/media';
import {
  parsePortableScenarioProjectMetadata,
  parsePortableVideoProjectMetadata,
} from './root-codecs/projects';
import { scenarioLibraryMediaId } from '../../../composition/persistence/scenario/library-publication';
import { createRecordingMediaId } from '../../../features/media-hub/media-id';
import { collectVideoProjectHistorySources } from '../../../features/video/project/history-capture';
import type { GallerySavedView } from '../../../composition/persistence/gallery-saved-views';
import type { JsonValue, MediaHubBackupRootEnvelope } from './contracts';
import {
  assertArchiveFolderItems,
  collectArchiveFolderItems,
  selectArchiveFolderMembers,
} from './folders';

export type {
  ArchiveRootObjectSource,
  ArchiveRootPayload,
  MediaHubBackupRootInventoryItem,
} from './contracts';

interface PlannedCatalog {
  descriptor: MediaHubBackupCatalogShard;
  text: string;
}

export interface MediaHubBackupExportPlanV6 {
  catalogs: PlannedCatalog[];
  explicitBranches?: ReadonlySet<string>;
  explicitRootKeys?: ReadonlySet<string>;
  manifest: MediaHubBackupManifestV6;
  roots: MediaHubBackupRootInventoryItem[];
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new DOMException('Media backup export was cancelled.', 'AbortError');
}

function isAbortError(error: unknown, signal: AbortSignal | undefined): boolean {
  return (
    Boolean(signal?.aborted) ||
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

function signalOptions(signal: AbortSignal | undefined): { signal?: AbortSignal } {
  return signal ? { signal } : {};
}

function profileKey(descriptor: ArchiveRootDescriptor): string {
  return descriptor.rootKind === 'media' ? `media:${descriptor.mediaSubtype}` : descriptor.rootKind;
}

function rootKey(descriptor: ArchiveRootDescriptor): string {
  return `${profileKey(descriptor)}:${descriptor.rootId}`;
}

function canonicalRootKey(descriptor: ArchiveRootDescriptor): string {
  return rootKey(descriptor).toLocaleLowerCase('en-US');
}

function mediaDependencyKey(id: string): string {
  return `media:library-item:${id}`.toLocaleLowerCase('en-US');
}

function scenarioDependencyKey(id: string): string {
  return `scenario-project:${id}`.toLocaleLowerCase('en-US');
}

interface RootDependencyInfo {
  dependencies: Set<string>;
  privateOrigin: boolean;
  scenarioAssetDeps: string[];
  scenarioAssetIds: string[];
}

function extractRootDependencies(
  descriptor: ArchiveRootDescriptor,
  metadata: JsonValue,
  reader?: RampFormat
): RootDependencyInfo {
  const dependencies = new Set<string>();
  const scenarioAssetDeps: string[] = [];
  const scenarioAssetIds: string[] = [];
  let privateOrigin = false;
  const addMedia = (id: string | null | undefined) => {
    if (id) dependencies.add(mediaDependencyKey(id));
  };
  if (descriptor.rootKind === 'media' && descriptor.mediaSubtype === 'library-item') {
    const parsed = parsePortableMediaMetadata(metadata, {
      allowLibraryRelationships: true,
      reader,
    });
    privateOrigin = parsed.savedIndependently === false;
    addMedia(parsed.linkedSourceMediaId);
    for (const source of parsed.reviewSources ?? []) addMedia(source.libraryMediaId);
    addMedia(parsed.projectAsset?.originMediaId);
    for (const asset of parsed.reviewAssets ?? []) {
      addMedia(asset.libraryMediaId);
      addMedia(asset.entry.originMediaId);
    }
  } else if (descriptor.rootKind === 'scenario-project') {
    const parsed = parsePortableScenarioProjectMetadata(metadata);
    for (const { entry } of parsed.assets) {
      scenarioAssetIds.push(entry.id);
      addMedia(entry.borrowedMediaId);
      addMedia(entry.galleryAssetId);
      addMedia(scenarioLibraryMediaId(entry.id));
    }
  } else if (descriptor.rootKind === 'video-project') {
    const parsed = parsePortableVideoProjectMetadata(metadata);
    for (const asset of parsed.projectAssets) {
      addMedia(asset.libraryMediaId);
      addMedia(asset.entry.originMediaId);
    }
    for (const exp of parsed.projectExports) {
      addMedia(exp.libraryMediaId);
    }
    const { effectSnapshots: _ignored, ...projectWithoutSnapshots } = parsed.entry.project;
    for (const source of [
      ...collectVideoProjectHistorySources(projectWithoutSnapshots),
      ...(parsed.history?.sources ?? []),
    ]) {
      if (source.kind === 'library-asset') addMedia(source.id);
      else if (source.kind === 'recording') addMedia(createRecordingMediaId(source.id));
      else if (source.kind === 'project-asset') addMedia(`project-asset:${source.id}`);
      else if (source.kind === 'scenario-project')
        dependencies.add(scenarioDependencyKey(source.id));
      else if (source.kind === 'scenario-asset') scenarioAssetDeps.push(source.id);
    }
  }
  return { dependencies, privateOrigin, scenarioAssetDeps, scenarioAssetIds };
}

function resolveSurvivingRoots(args: {
  allKeys: readonly string[];
  depsByRoot: ReadonlyMap<string, ReadonlySet<string>>;
  explicitRootKeys?: ReadonlySet<string>;
  failedKeys: ReadonlySet<string>;
  privateOrigins: ReadonlySet<string>;
}): { omittedUserRootCount: number; survivingKeys: Set<string> } {
  const dependentsByTarget = new Map<string, Set<string>>();
  for (const [root, deps] of args.depsByRoot) {
    for (const target of deps) {
      const dependents = dependentsByTarget.get(target) ?? new Set<string>();
      dependents.add(root);
      dependentsByTarget.set(target, dependents);
    }
  }
  const omitted = new Set<string>(args.failedKeys);
  const queue = [...omitted];
  for (const current of queue) {
    for (const dependent of dependentsByTarget.get(current) ?? []) {
      if (omitted.has(dependent)) continue;
      omitted.add(dependent);
      queue.push(dependent);
    }
  }
  const isSeedRoot = (key: string) =>
    args.explicitRootKeys !== undefined
      ? args.explicitRootKeys.has(key)
      : !args.privateOrigins.has(key);
  const reachable = new Set<string>();
  const reachQueue: string[] = [];
  for (const key of args.allKeys) {
    if (!omitted.has(key) && isSeedRoot(key)) {
      reachable.add(key);
      reachQueue.push(key);
    }
  }
  for (const current of reachQueue) {
    for (const dep of args.depsByRoot.get(current) ?? []) {
      if (omitted.has(dep) || reachable.has(dep)) continue;
      reachable.add(dep);
      reachQueue.push(dep);
    }
  }
  const survivingKeys = new Set<string>();
  for (const key of args.allKeys) {
    if (!omitted.has(key) && reachable.has(key)) {
      survivingKeys.add(key);
    }
  }
  let omittedUserRootCount = 0;
  for (const key of omitted) {
    if (isSeedRoot(key)) omittedUserRootCount += 1;
  }
  return { omittedUserRootCount, survivingKeys };
}

function catalogPath(profile: string, index: number): string {
  const label =
    profile === 'media:library-item'
      ? 'media'
      : profile === 'media:effect-bundle'
        ? 'effect-bundles'
        : profile === 'video-project'
          ? 'video-projects'
          : 'scenario-projects';
  return `${CATALOG_ROOT}/${label}-${String(index + 1).padStart(6, '0')}.ndjson`;
}

function createArchiveId(): string {
  if (typeof crypto.randomUUID !== 'function') {
    throw new Error('Secure media backup archive IDs are unavailable.');
  }
  return crypto.randomUUID();
}

export function buildMediaHubBackupExportPlanV6(args: {
  layout?: MediaHubBackupLayout;
  archiveId?: string;
  exportedAt?: string;
  galleryViews?: GallerySavedView[];
  libraryFolders?: ArchiveLibraryFolders;
  privacy: MediaHubBackupPrivacyFlags;
  roots: MediaHubBackupRootInventoryItem[];
}): MediaHubBackupExportPlanV6 {
  const rootKeys = new Set<string>();
  const metadataPaths = new Set<string>();
  const grouped = new Map<string, MediaHubBackupRootInventoryItem[]>();
  for (const item of args.roots) {
    const descriptor = parseArchiveRootDescriptor(item.descriptor);
    const key = rootKey(descriptor).toLocaleLowerCase('en-US');
    const metadataPath = descriptor.metadataPath.toLocaleLowerCase('en-US');
    if (rootKeys.has(key)) throw new Error('Media backup export root identity is duplicated.');
    if (metadataPaths.has(metadataPath)) {
      throw new Error('Media backup export metadata path is duplicated.');
    }
    rootKeys.add(key);
    metadataPaths.add(metadataPath);
    const profile = profileKey(descriptor);
    const group = grouped.get(profile) ?? [];
    group.push({ ...item, descriptor });
    grouped.set(profile, group);
  }

  const profileOrder = MEDIA_HUB_BACKUP_ROOT_PROFILE_ORDER;
  const roots = profileOrder.flatMap((profile) => grouped.get(profile) ?? []);
  const catalogs: PlannedCatalog[] = [];
  for (const profile of profileOrder) {
    const items = grouped.get(profile) ?? [];
    const shards = encodeCatalogShards(items.map((item) => item.descriptor));
    shards.forEach((shard, index) => {
      const first = shard.descriptors[0];
      if (!first) return;
      catalogs.push({
        descriptor: {
          ...(first.rootKind === 'media' ? { mediaSubtype: first.mediaSubtype } : {}),
          objectCount: shard.descriptors.reduce((total, item) => total + item.objectCount, 0),
          path: catalogPath(profile, index),
          rootCount: shard.descriptors.length,
          rootKind: first.rootKind,
          totalBytes: shard.descriptors.reduce((total, item) => total + item.totalBytes, 0),
        },
        text: shard.text,
      });
    });
  }

  const rootsByProfile = {
    effectBundles: grouped.get('media:effect-bundle')?.length ?? 0,
    libraryItems: grouped.get('media:library-item')?.length ?? 0,
    scenarioProjects: grouped.get('scenario-project')?.length ?? 0,
    videoProjects: grouped.get('video-project')?.length ?? 0,
  };
  const manifest: MediaHubBackupManifestV6 = {
    archiveId: args.archiveId ?? createArchiveId(),
    catalogs: catalogs.map((catalog) => catalog.descriptor),
    exportedAt: args.exportedAt ?? new Date().toISOString(),
    format: MEDIA_HUB_BACKUP_FORMAT,
    ...(args.galleryViews ? { galleryViews: structuredClone(args.galleryViews) } : {}),
    ...(args.libraryFolders ? { libraryFolders: structuredClone(args.libraryFolders) } : {}),
    layout: args.libraryFolders
      ? MEDIA_HUB_BACKUP_ORGANIZATION_LAYOUT
      : (args.layout ?? MEDIA_HUB_BACKUP_LAYOUT),
    privacy: args.privacy,
    totals: {
      bytes: roots.reduce((total, item) => total + item.descriptor.totalBytes, 0),
      objects: roots.reduce((total, item) => total + item.descriptor.objectCount, 0),
      roots: roots.length,
      rootsByProfile,
    },
    version: MEDIA_HUB_BACKUP_VERSION,
  };
  return { catalogs, manifest, roots };
}

interface PreparedPartialRoot {
  envelope: MediaHubBackupRootEnvelope;
  expandedBytes: number;
  item: MediaHubBackupRootInventoryItem;
  rawMetadata: JsonValue;
  snapshots: ExportObjectSnapshot[];
}

async function runWithBackupTransitionAdmission<T>(
  permit: PersistenceMutationTransitionPermit | undefined,
  operation: (activePermit: PersistenceMutationTransitionPermit) => Promise<T>
): Promise<T> {
  if (permit !== undefined) {
    if (!isActivePersistenceMutationTransitionPermit(permit)) {
      throw new Error('Persistence transition permit is not active.');
    }
    return operation(permit);
  }
  return runWithPersistenceMutationTransition(operation);
}

async function exportPartialSharedMediaHubBackupV6(args: {
  reviewReader?: RampFormat;
  onOmittedRoots?: (count: number) => void;
  onProgress?: (progress: ArchiveTransferProgress) => void;
  persistenceTransitionPermit?: PersistenceMutationTransitionPermit;
  plan: MediaHubBackupExportPlanV6;
  signal?: AbortSignal;
  sink: ExportSink;
}): Promise<void> {
  const progress: ArchiveTransferProgress = {
    bytesRead: 0,
    bytesWritten: 0,
    currentFilename: null,
    rootsComplete: 0,
  };
  const report = () => args.onProgress?.({ ...progress });
  return runWithBackupTransitionAdmission(
    args.persistenceTransitionPermit,
    async (persistenceTransitionPermit) => {
      const writer = createArchiveWriter(args.sink, {
        onBytesWritten(bytesWritten) {
          progress.bytesWritten = bytesWritten;
          report();
        },
      });
      const allSnapshots: ExportObjectSnapshot[] = [];
      let hasPrimaryError = false;
      let primaryError: unknown = undefined;
      try {
        throwIfAborted(args.signal);
        progress.currentFilename = MANIFEST_PATH;
        report();
        const explicitRootKeys = args.plan.explicitRootKeys
          ? new Set([...args.plan.explicitRootKeys].map((key) => key.toLocaleLowerCase('en-US')))
          : undefined;
        const allKeys: string[] = [];
        const failedKeys = new Set<string>();
        const privateOrigins = new Set<string>();
        const depsByRoot = new Map<string, Set<string>>();
        const scenarioAssetDepsByRoot = new Map<string, string[]>();
        const scenarioAssetToRootKey = new Map<string, string>();
        const preparedByKey = new Map<string, PreparedPartialRoot>();

        for (const [index, item] of args.plan.roots.entries()) {
          throwIfAborted(args.signal);
          const key = canonicalRootKey(item.descriptor);
          allKeys.push(key);
          try {
            const payload = await item.load(args.signal);
            const depInfo = extractRootDependencies(
              item.descriptor,
              payload.metadata,
              args.reviewReader
            );
            depsByRoot.set(key, depInfo.dependencies);
            if (depInfo.scenarioAssetDeps.length > 0) {
              scenarioAssetDepsByRoot.set(key, depInfo.scenarioAssetDeps);
            }
            for (const assetId of depInfo.scenarioAssetIds) {
              scenarioAssetToRootKey.set(assetId, key);
            }
            if (depInfo.privateOrigin && !explicitRootKeys?.has(key)) {
              privateOrigins.add(key);
            }
            const encoded = await encodeBackupMetadata(
              { ...item, load: async () => payload },
              index + 1,
              args.signal,
              args.reviewReader
            );
            const snapped = await snapshotBackupRoot(encoded.item, args.signal, {
              onSnapshot(snapshot) {
                allSnapshots.push(snapshot);
              },
              persistenceTransitionPermit,
            });
            preparedByKey.set(key, {
              envelope: snapped.envelope,
              expandedBytes: encoded.expandedBytes,
              item: encoded.item,
              rawMetadata: payload.metadata,
              snapshots: snapped.snapshots,
            });
          } catch (error) {
            if (isAbortError(error, args.signal)) throw error;
            if (isBackupSnapshotStorageError(error)) throw error.cause;
            failedKeys.add(key);
          }
        }

        for (const [root, assetIds] of scenarioAssetDepsByRoot) {
          const deps = depsByRoot.get(root) ?? new Set<string>();
          for (const assetId of assetIds) {
            const scenarioKey = scenarioAssetToRootKey.get(assetId);
            if (scenarioKey) deps.add(scenarioKey);
          }
          depsByRoot.set(root, deps);
        }

        const { omittedUserRootCount, survivingKeys } = resolveSurvivingRoots({
          allKeys,
          depsByRoot,
          ...(explicitRootKeys !== undefined ? { explicitRootKeys } : {}),
          failedKeys,
          privateOrigins,
        });

        for (const [key, entry] of preparedByKey) {
          if (survivingKeys.has(key)) continue;
          await Promise.allSettled(entry.snapshots.map((snapshot) => snapshot.dispose()));
          preparedByKey.delete(key);
        }

        const { libraryFolders, ...baseManifest } = args.plan.manifest;
        let layout: MediaHubBackupLayout = libraryFolders
          ? MEDIA_HUB_BACKUP_SHARED_LAYOUT
          : baseManifest.layout;
        const folderItems = new Set<string>();
        let expandedBytes = 0;
        const survivingItems: MediaHubBackupRootInventoryItem[] = [];
        for (const key of allKeys) {
          if (!survivingKeys.has(key)) continue;
          const entry = preparedByKey.get(key);
          if (!entry) continue;
          layout = resolveMediaHubBackupMetadataLayout(layout, entry.rawMetadata);
          if (libraryFolders?.placements.length)
            collectArchiveFolderItems(
              folderItems,
              entry.item.descriptor,
              entry.rawMetadata,
              args.reviewReader
            );
          expandedBytes += entry.expandedBytes;
          assertBackupByteBudget(expandedBytes, MAX_EXPANDED_ARCHIVE_METADATA_BYTES, 'encode');
          survivingItems.push(entry.item);
        }

        const survivingFolders =
          libraryFolders && omittedUserRootCount
            ? selectArchiveFolderMembers(libraryFolders, folderItems, args.plan.explicitBranches)
            : libraryFolders;
        assertArchiveFolderItems(survivingFolders, folderItems);
        const survivorPlan = buildMediaHubBackupExportPlanV6({
          ...baseManifest,
          ...(survivingFolders ? { libraryFolders: survivingFolders } : {}),
          layout,
          roots: survivingItems,
        });
        const orderedPrepared = survivorPlan.roots.map((item) => {
          const entry = preparedByKey.get(canonicalRootKey(item.descriptor));
          if (!entry) throw new Error('Prepared media backup root is missing from survivor plan.');
          return entry;
        });
        const finalized = await finalizeSharedBackupSnapshots(
          orderedPrepared.map((entry) => ({
            envelope: entry.envelope,
            snapshots: entry.snapshots,
          }))
        );
        survivorPlan.manifest = {
          ...survivorPlan.manifest,
          sharedObjects: finalized.sharedObjects,
        };
        const manifestText = JSON.stringify(survivorPlan.manifest);
        assertBackupByteBudget(
          new TextEncoder().encode(manifestText).byteLength,
          MAX_ROOT_METADATA_BYTES,
          'encode'
        );
        parseManifestV6(parseBoundedJson(manifestText));
        await writer.addText(MANIFEST_PATH, manifestText, signalOptions(args.signal));
        for (const catalog of survivorPlan.catalogs) {
          throwIfAborted(args.signal);
          progress.currentFilename = catalog.descriptor.path;
          report();
          await writer.addText(catalog.descriptor.path, catalog.text, signalOptions(args.signal));
        }
        for (const [index, item] of survivorPlan.roots.entries()) {
          throwIfAborted(args.signal);
          const entry = orderedPrepared[index]!;
          assertReviewProjectLayout(entry.rawMetadata, survivorPlan.manifest.layout);
          assertCursorAttachmentLayout(entry.rawMetadata, survivorPlan.manifest.layout);
          assertImageHistoryLayout(entry.rawMetadata, survivorPlan.manifest.layout);
          assertLinkedLibraryLayout(entry.rawMetadata, survivorPlan.manifest.layout);
          const prepared = finalized.roots[index]!;
          parseSharedRootEnvelope(prepared.metadata, finalized.sharedObjects);
          progress.currentFilename = item.descriptor.metadataPath;
          report();
          const metadataText = JSON.stringify(prepared.metadata);
          assertBackupByteBudget(
            new TextEncoder().encode(metadataText).byteLength,
            MAX_ROOT_METADATA_BYTES,
            'encode'
          );
          await writer.addText(
            item.descriptor.metadataPath,
            metadataText,
            signalOptions(args.signal)
          );
          for (const object of prepared.objects) {
            throwIfAborted(args.signal);
            const source = await openArchiveRootObjectSource(object, args.signal);
            progress.currentFilename = object.ref.filename;
            report();
            try {
              await writer.addSource(object.ref.path, source, {
                ...signalOptions(args.signal),
                compress: object.ref.mimeType.toLowerCase() === 'application/json',
              });
            } finally {
              await object.dispose().catch(() => undefined);
            }
            progress.bytesRead += source.size;
            report();
          }
          progress.rootsComplete += 1;
          report();
        }
        progress.currentFilename = null;
        report();
        throwIfAborted(args.signal);
        await writer.close();
        if (omittedUserRootCount > 0) args.onOmittedRoots?.(omittedUserRootCount);
      } catch (error) {
        hasPrimaryError = true;
        primaryError = error;
        try {
          await writer.abort(error);
        } catch (abortError) {
          primaryError = new AggregateError(
            [error, abortError],
            'Media backup export cleanup failed.',
            { cause: error }
          );
        }
      }
      const cleanupFailures = await disposeBackupObjectSnapshots(allSnapshots);
      if (hasPrimaryError) {
        if (cleanupFailures.length > 0) {
          const rootCause =
            primaryError instanceof AggregateError && primaryError.cause !== undefined
              ? primaryError.cause
              : primaryError;
          throw new AggregateError(
            [primaryError, ...cleanupFailures],
            'Media backup export cleanup failed.',
            { cause: rootCause }
          );
        }
        throw primaryError;
      }
      if (cleanupFailures.length > 0) {
        throw new BackupSnapshotCleanupError(cleanupFailures);
      }
    }
  );
}

export async function exportMediaHubBackupV6(args: {
  reviewReader?: RampFormat;
  allowPartialLibraryBackup?: boolean;
  onOmittedRoots?: (count: number) => void;
  onProgress?: (progress: ArchiveTransferProgress) => void;
  persistenceTransitionPermit?: PersistenceMutationTransitionPermit;
  plan: MediaHubBackupExportPlanV6;
  signal?: AbortSignal;
  sink: ExportSink;
}): Promise<void> {
  if (args.allowPartialLibraryBackup && isSharedBackupLayout(args.plan.manifest.layout)) {
    return exportPartialSharedMediaHubBackupV6(args);
  }
  const progress: ArchiveTransferProgress = {
    bytesRead: 0,
    bytesWritten: 0,
    currentFilename: null,
    rootsComplete: 0,
  };
  const report = () => args.onProgress?.({ ...progress });
  const writer = createArchiveWriter(args.sink, {
    onBytesWritten(bytesWritten) {
      progress.bytesWritten = bytesWritten;
      report();
    },
  });
  try {
    throwIfAborted(args.signal);
    progress.currentFilename = MANIFEST_PATH;
    report();
    if (
      args.plan.manifest.layout === MEDIA_HUB_BACKUP_PAYLOAD_LAYOUT ||
      isSharedBackupLayout(args.plan.manifest.layout)
    ) {
      const roots: MediaHubBackupRootInventoryItem[] = [];
      const folderItems = new Set<string>();
      let expandedBytes = 0;
      let layout: MediaHubBackupLayout = args.plan.manifest.layout;
      for (const [index, item] of args.plan.roots.entries()) {
        throwIfAborted(args.signal);
        const payload = await item.load(args.signal);
        if (args.plan.manifest.libraryFolders?.placements.length)
          collectArchiveFolderItems(
            folderItems,
            item.descriptor,
            payload.metadata,
            args.reviewReader
          );
        const encoded = await encodeBackupMetadata(
          { ...item, load: async () => payload },
          index + 1,
          args.signal,
          args.reviewReader
        );
        layout = resolveMediaHubBackupMetadataLayout(layout, payload.metadata);
        expandedBytes += encoded.expandedBytes;
        assertBackupByteBudget(expandedBytes, MAX_EXPANDED_ARCHIVE_METADATA_BYTES, 'encode');
        roots.push(encoded.item);
      }
      assertArchiveFolderItems(args.plan.manifest.libraryFolders, folderItems);
      args = {
        ...args,
        plan: buildMediaHubBackupExportPlanV6({ ...args.plan.manifest, layout, roots }),
      };
    }
    const shared = isSharedBackupLayout(args.plan.manifest.layout)
      ? await prepareSharedBackupExport(args.plan.roots, args.signal)
      : null;
    if (shared) args.plan.manifest = { ...args.plan.manifest, sharedObjects: shared.sharedObjects };
    const manifestText = JSON.stringify(args.plan.manifest);
    assertBackupByteBudget(
      new TextEncoder().encode(manifestText).byteLength,
      MAX_ROOT_METADATA_BYTES,
      'encode'
    );
    parseManifestV6(parseBoundedJson(manifestText));
    await writer.addText(MANIFEST_PATH, manifestText, signalOptions(args.signal));
    for (const catalog of args.plan.catalogs) {
      throwIfAborted(args.signal);
      progress.currentFilename = catalog.descriptor.path;
      report();
      await writer.addText(catalog.descriptor.path, catalog.text, signalOptions(args.signal));
    }
    for (const [index, item] of args.plan.roots.entries()) {
      throwIfAborted(args.signal);
      const payload = await item.load(args.signal);
      assertReviewProjectLayout(payload.metadata, args.plan.manifest.layout);
      assertCursorAttachmentLayout(payload.metadata, args.plan.manifest.layout);
      assertImageHistoryLayout(payload.metadata, args.plan.manifest.layout);
      assertLinkedLibraryLayout(payload.metadata, args.plan.manifest.layout);
      const prepared = shared?.roots[index];
      const envelope =
        prepared?.metadata ??
        parseRootEnvelope({
          descriptor: item.descriptor,
          metadata: payload.metadata,
          objects: payload.objects.map((object) => object.ref),
        });
      if (prepared) parseSharedRootEnvelope(envelope, shared!.sharedObjects);
      progress.currentFilename = item.descriptor.metadataPath;
      report();
      const metadataText = JSON.stringify(envelope);
      assertBackupByteBudget(
        new TextEncoder().encode(metadataText).byteLength,
        MAX_ROOT_METADATA_BYTES,
        'encode'
      );
      await writer.addText(item.descriptor.metadataPath, metadataText, signalOptions(args.signal));
      for (const object of prepared?.objects ?? payload.objects) {
        throwIfAborted(args.signal);
        const source = await openArchiveRootObjectSource(object, args.signal);
        progress.currentFilename = object.ref.filename;
        report();
        await writer.addSource(object.ref.path, source, {
          ...signalOptions(args.signal),
          compress: object.ref.mimeType.toLowerCase() === 'application/json',
        });
        progress.bytesRead += source.size;
        report();
      }
      progress.rootsComplete += 1;
      report();
    }
    progress.currentFilename = null;
    report();
    await writer.close();
  } catch (error) {
    await writer.abort(error).catch((abortError: unknown) => {
      throw new AggregateError([error, abortError], 'Media backup export cleanup failed.', {
        cause: error,
      });
    });
    throw error;
  }
}
