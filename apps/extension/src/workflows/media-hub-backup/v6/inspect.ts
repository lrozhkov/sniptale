import type { RampFormat } from '../../../features/video/review/speed-ramp-storage';
import {
  MAX_MEDIA_ARCHIVE_TEXT_ENTRY_BYTES,
  openArchiveReader,
  type ArchiveEntryInfo,
  type ArchiveReader,
  type ArchiveRootDescriptor,
} from '../../../composition/archive-transfer';
import { createArchiveFingerprint, parseCatalog } from './catalog';
import { parseBoundedJson, parseManifestV6 } from './codec';
import { parseBackupRootEnvelope } from './shared-object-envelope';
import { digestBackupObject, verifyBackupSharedObjects } from './shared-objects';
import {
  MAX_CATALOG_SHARD_BYTES,
  MAX_ROOT_METADATA_BYTES,
  type MediaHubBackupManifestV6,
} from './contracts';
import { assertV6MetadataPath, MANIFEST_PATH } from './layout';
import {
  MEDIA_HUB_BACKUP_PAYLOAD_LAYOUT,
  isLinkedLibraryLayout,
  isSharedBackupLayout,
  assertReviewProjectLayout,
  assertCursorAttachmentLayout,
  assertImageHistoryLayout,
  assertLinkedLibraryLayout,
} from './layout';
import { decodeBackupMetadata } from './metadata-transport';
import { assertBackupByteBudget } from './errors';
import { MAX_EXPANDED_ARCHIVE_METADATA_BYTES } from './contracts';
import { assertArchiveRootMetadataIdentity } from './root-codecs/root-identity';
import { assertArchiveRootObjectInventory } from './root-codecs/object-inventory';
import { parsePortableMediaMetadata, type PortableMediaMetadata } from './root-codecs/media';
import { parseLibraryLifecycle } from '../../../composition/persistence/library-lifecycle/parser';
import { assertArchiveFolderItems, collectArchiveFolderItems } from './folders';

export interface InspectedMediaHubBackupV6 {
  descriptors: ArchiveRootDescriptor[];
  folderItems?: ReadonlySet<string>;
  fingerprint: string;
  manifest: MediaHubBackupManifestV6;
  rootKeys: string[];
  linkedProjectKinds?: ReadonlyMap<string, 'image' | 'video-review'>;
  /** An editor launch rejects these projects before restoring anything from the archive. */
  unsupportedReviews?: ReadonlySet<string>;
  hasRampProjects?: true;
  thumbnailCount: number;
}

function countRootThumbnails(metadata: unknown): number {
  if (typeof metadata !== 'object' || metadata === null || Array.isArray(metadata)) return 0;
  const record = metadata as Record<string, unknown>;
  let count = record['thumbnail'] === undefined ? 0 : 1;
  if (Array.isArray(record['projectExports'])) {
    count += record['projectExports'].filter(
      (item) => typeof item === 'object' && item !== null && 'thumbnail' in item
    ).length;
  }
  if (Array.isArray(record['exportThumbnails'])) count += record['exportThumbnails'].length;
  return count;
}

function rootKey(descriptor: ArchiveRootDescriptor): string {
  if (descriptor.rootKind === 'media') {
    return `media:${descriptor.mediaSubtype}:${descriptor.rootId}`;
  }
  return `${descriptor.rootKind}:${descriptor.rootId}`;
}

function matchesCatalogProfile(
  descriptor: ArchiveRootDescriptor,
  catalog: MediaHubBackupManifestV6['catalogs'][number]
): boolean {
  if (descriptor.rootKind !== catalog.rootKind) return false;
  if (descriptor.rootKind === 'media') return descriptor.mediaSubtype === catalog.mediaSubtype;
  return catalog.mediaSubtype === undefined;
}

function assertMetadataPath(descriptor: ArchiveRootDescriptor): void {
  assertV6MetadataPath(
    descriptor.metadataPath,
    descriptor.rootKind,
    descriptor.rootId,
    descriptor.rootKind === 'media' ? descriptor.mediaSubtype : undefined
  );
}

function sameDescriptor(left: ArchiveRootDescriptor, right: ArchiveRootDescriptor): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function centralDirectoryIdentity(entries: readonly ArchiveEntryInfo[]) {
  return entries.map(({ compressedSize, crc32, path, size }) => ({
    compressedSize,
    crc32,
    path,
    size,
  }));
}

interface ArchiveSourceLink {
  original: Pick<
    PortableMediaMetadata['entry'],
    'kind' | 'mimeType' | 'size' | 'source' | 'recordingGroup'
  >;
  path: string;
  mediaId?: string;
}

interface InspectionAccumulator {
  reviewReader: RampFormat | undefined;
  folderItems: Set<string>;
  unsupportedReviews: Set<string>;
  hasRampProjects?: true;
  directObjects: Map<string, { mimeType: string; size: number }>;
  sharedIds: Set<string>;
  expandedBytes: number;
  catalogTexts: string[];
  declaredPaths: Set<string>;
  rootDescriptors: ArchiveRootDescriptor[];
  rootKeys: string[];
  canonicalRootKeys: Set<string>;
  librarySources: Map<
    string,
    ArchiveSourceLink & {
      restoresToLibrary: boolean;
      recordingGroup: PortableMediaMetadata['entry']['recordingGroup'];
      projectKind?: 'image' | 'video-review';
      reviewSources: ArchiveSourceLink[];
    }
  >;
  rootsByProfile: MediaHubBackupManifestV6['totals']['rootsByProfile'];
  thumbnailCount: number;
  totalBytes: number;
  totalObjects: number;
  totalRoots: number;
}

function createInspectionAccumulator(reviewReader?: RampFormat): InspectionAccumulator {
  return {
    reviewReader,
    folderItems: new Set(),
    unsupportedReviews: new Set(),
    directObjects: new Map(),
    sharedIds: new Set(),
    expandedBytes: 0,
    catalogTexts: [],
    canonicalRootKeys: new Set(),
    librarySources: new Map(),
    declaredPaths: new Set([MANIFEST_PATH]),
    rootDescriptors: [],
    rootKeys: [],
    rootsByProfile: {
      effectBundles: 0,
      libraryItems: 0,
      scenarioProjects: 0,
      videoProjects: 0,
    },
    thumbnailCount: 0,
    totalBytes: 0,
    totalObjects: 0,
    totalRoots: 0,
  };
}

function addProfileRoot(
  counts: InspectionAccumulator['rootsByProfile'],
  descriptor: ArchiveRootDescriptor
) {
  if (descriptor.rootKind === 'video-project') counts.videoProjects += 1;
  else if (descriptor.rootKind === 'scenario-project') counts.scenarioProjects += 1;
  else if (descriptor.rootKind === 'media' && descriptor.mediaSubtype === 'effect-bundle')
    counts.effectBundles += 1;
  else counts.libraryItems += 1;
}

async function inspectRoot(args: {
  manifest: MediaHubBackupManifestV6;
  catalog: MediaHubBackupManifestV6['catalogs'][number];
  descriptor: ArchiveRootDescriptor;
  reader: ArchiveReader;
  state: InspectionAccumulator;
}) {
  if (!matchesCatalogProfile(args.descriptor, args.catalog)) {
    throw new Error('Media backup catalog contains a root from another profile.');
  }
  assertMetadataPath(args.descriptor);
  const key = rootKey(args.descriptor);
  const canonicalKey = key.toLocaleLowerCase('en-US');
  if (args.state.canonicalRootKeys.has(canonicalKey)) {
    throw new Error('Media backup root identity is duplicated.');
  }
  if (args.state.declaredPaths.has(args.descriptor.metadataPath)) {
    throw new Error('Media backup root metadata path is duplicated.');
  }
  const metadataEntry = args.reader.entry(args.descriptor.metadataPath);
  if (!metadataEntry) {
    throw new Error(`Media backup root metadata is missing: ${args.descriptor.metadataPath}.`);
  }
  const admitted = parseBackupRootEnvelope(
    parseBoundedJson(await metadataEntry.text(MAX_ROOT_METADATA_BYTES), MAX_ROOT_METADATA_BYTES),
    args.manifest
  );
  const { envelope } = admitted;
  if (!sameDescriptor(envelope.descriptor, args.descriptor)) {
    throw new Error('Media backup catalog and root metadata descriptors do not match.');
  }
  const decoded =
    args.manifest.layout === MEDIA_HUB_BACKUP_PAYLOAD_LAYOUT ||
    isSharedBackupLayout(args.manifest.layout)
      ? await decodeBackupMetadata(args.reader, envelope, undefined, args.state.reviewReader)
      : { envelope, expandedBytes: 0 };
  args.state.expandedBytes += decoded.expandedBytes;
  assertBackupByteBudget(args.state.expandedBytes, MAX_EXPANDED_ARCHIVE_METADATA_BYTES, 'read');
  assertArchiveRootMetadataIdentity(
    args.descriptor,
    decoded.envelope.metadata,
    args.state.reviewReader
  );
  assertReviewProjectLayout(decoded.envelope.metadata, args.manifest.layout);
  assertCursorAttachmentLayout(decoded.envelope.metadata, args.manifest.layout);
  assertImageHistoryLayout(decoded.envelope.metadata, args.manifest.layout);
  assertLinkedLibraryLayout(decoded.envelope.metadata, args.manifest.layout);
  if (args.manifest.libraryFolders)
    collectArchiveFolderItems(
      args.state.folderItems,
      args.descriptor,
      decoded.envelope.metadata,
      args.state.reviewReader
    );
  if (
    isLinkedLibraryLayout(args.manifest.layout) &&
    args.descriptor.rootKind === 'media' &&
    args.descriptor.mediaSubtype === 'library-item'
  ) {
    const metadata = parsePortableMediaMetadata(decoded.envelope.metadata, {
      allowLibraryRelationships: true,
      reader: args.state.reviewReader,
    });
    const { kind, mimeType, size, source, recordingGroup } = metadata.entry;
    if (
      metadata.videoReview?.workspace.formatVersion === 6 ||
      metadata.videoReview?.workspace.formatVersion === 7
    )
      args.state.hasRampProjects = true;
    if (
      metadata.videoReview &&
      metadata.videoReview.workspace.formatVersion !== 5 &&
      metadata.videoReview.workspace.formatVersion !== 7
    )
      args.state.unsupportedReviews.add(args.descriptor.rootId);
    const lifecycle = parseLibraryLifecycle(metadata.entry.lifecycle, {
      storageClass: 'library',
      updatedAt: metadata.entry.updatedAt,
    });
    const original = decoded.envelope.objects.find(
      ({ objectId }) => objectId === metadata.originalObjectId
    );
    if (!original) throw new Error('Archive Library original object is unavailable.');
    if (metadata.videoReview?.primaryMediaId && !metadata.linkedSourceMediaId)
      throw new Error('Archived sequence has no Library original.');
    const paths = new Map(decoded.envelope.objects.map((object) => [object.objectId, object.path]));
    const reviewSources = (metadata.reviewSources ?? []).map((item) => {
      const path = paths.get(item.originalObjectId);
      if (!path || !item.libraryMediaId)
        throw new Error('Archived sequence source is unavailable.');
      return { path, mediaId: item.libraryMediaId, original: item.entry };
    });
    args.state.librarySources.set(args.descriptor.rootId, {
      original: { kind, mimeType, size, source, ...(recordingGroup ? { recordingGroup } : {}) },
      reviewSources,
      path: original.path,
      recordingGroup: metadata.recording?.entry.recordingGroup,
      restoresToLibrary:
        lifecycle != null &&
        (lifecycle.storageClass === 'library' || !!(metadata.workspace || metadata.videoReview)),
      ...(metadata.linkedSourceMediaId
        ? {
            mediaId: metadata.linkedSourceMediaId,
            projectKind: metadata.workspace ? 'image' : 'video-review',
          }
        : {}),
    });
  }
  if (isSharedBackupLayout(args.manifest.layout))
    await assertArchiveRootObjectInventory(
      decoded.envelope,
      args.reader,
      args.manifest.sharedObjects ?? [],
      args.state.reviewReader
    );
  for (const object of envelope.objects) {
    const objectEntry = args.reader.entry(object.path);
    if (!objectEntry) throw new Error(`Media backup object is missing: ${object.path}.`);
    if (objectEntry.size !== object.size) {
      throw new Error(`Media backup object size does not match: ${object.path}.`);
    }
  }
  for (const object of admitted.directObjects) {
    if (args.state.declaredPaths.has(object.path))
      throw new Error('Media backup object path is duplicated.');
    args.state.declaredPaths.add(object.path);
    args.state.directObjects.set(object.path, object);
  }
  for (const id of admitted.sharedIds) args.state.sharedIds.add(id);
  args.state.canonicalRootKeys.add(canonicalKey);
  args.state.declaredPaths.add(args.descriptor.metadataPath);
  args.state.rootDescriptors.push(args.descriptor);
  args.state.rootKeys.push(key);
  args.state.thumbnailCount += countRootThumbnails(decoded.envelope.metadata);
  args.state.totalBytes += args.descriptor.totalBytes;
  args.state.totalObjects += args.descriptor.objectCount;
  args.state.totalRoots += 1;
  addProfileRoot(args.state.rootsByProfile, args.descriptor);
}

async function inspectCatalog(args: {
  manifest: MediaHubBackupManifestV6;
  catalog: MediaHubBackupManifestV6['catalogs'][number];
  reader: ArchiveReader;
  state: InspectionAccumulator;
}) {
  if (args.state.declaredPaths.has(args.catalog.path)) {
    throw new Error('Media backup catalog path is duplicated.');
  }
  const catalogEntry = args.reader.entry(args.catalog.path);
  if (!catalogEntry) throw new Error(`Media backup catalog is missing: ${args.catalog.path}.`);
  const catalogText = await catalogEntry.text(MAX_CATALOG_SHARD_BYTES);
  const descriptors = parseCatalog(catalogText);
  args.state.catalogTexts.push(catalogText);
  args.state.declaredPaths.add(args.catalog.path);
  for (const descriptor of descriptors) {
    await inspectRoot({ ...args, descriptor });
  }
  const objectCount = descriptors.reduce((total, descriptor) => total + descriptor.objectCount, 0);
  const totalBytes = descriptors.reduce((total, descriptor) => total + descriptor.totalBytes, 0);
  if (
    descriptors.length !== args.catalog.rootCount ||
    objectCount !== args.catalog.objectCount ||
    totalBytes !== args.catalog.totalBytes
  ) {
    throw new Error('Media backup catalog totals do not match its roots.');
  }
}

function assertManifestTotals(manifest: MediaHubBackupManifestV6, state: InspectionAccumulator) {
  const profileMismatch = Object.entries(state.rootsByProfile).some(
    ([profile, count]) =>
      count !== manifest.totals.rootsByProfile[profile as keyof typeof state.rootsByProfile]
  );
  if (
    state.totalBytes !== manifest.totals.bytes ||
    state.totalObjects !== manifest.totals.objects ||
    state.totalRoots !== manifest.totals.roots ||
    profileMismatch
  ) {
    throw new Error('Media backup manifest totals do not match its catalogs.');
  }
}

function assertExactDeclaredEntries(reader: ArchiveReader, state: InspectionAccumulator) {
  const entries = reader.entries();
  const undeclared = entries.find((entry) => !state.declaredPaths.has(entry.path));
  if (undeclared) throw new Error(`Media backup contains an undeclared entry: ${undeclared.path}.`);
  if (state.declaredPaths.size !== entries.length) {
    throw new Error('Media backup declared entry set is incomplete.');
  }
}

async function inspectLinkedProjects(
  state: InspectionAccumulator,
  reader: ArchiveReader,
  verifiedObjects: readonly { path: string; sha256: string }[]
) {
  const projects = new Map<string, 'image' | 'video-review'>();
  const digests = new Map(verifiedObjects.map(({ path, sha256 }) => [path, sha256]));
  const digest = async (path: string) => {
    const existing = digests.get(path);
    if (existing !== undefined) return existing;
    const entry = reader.entry(path);
    if (!entry) throw new Error('Archive Library original object is unavailable.');
    const sha256 = await digestBackupObject(entry);
    digests.set(path, sha256);
    return sha256;
  };
  const checkLink = async (link: ArchiveSourceLink) => {
    if (!link.mediaId) throw new Error('Archived project source is unresolved.');
    const source = state.librarySources.get(link.mediaId);
    if (
      !source ||
      source.mediaId ||
      source.original.kind !== link.original.kind ||
      source.original.mimeType !== link.original.mimeType ||
      source.original.size !== link.original.size ||
      source.original.source.kind !== link.original.source.kind ||
      source.recordingGroup?.groupId !== link.original.recordingGroup?.groupId ||
      source.recordingGroup?.role !== link.original.recordingGroup?.role ||
      source.recordingGroup?.startedAt !== link.original.recordingGroup?.startedAt ||
      source.original.recordingGroup?.groupId !== link.original.recordingGroup?.groupId ||
      source.original.recordingGroup?.startedAt !== link.original.recordingGroup?.startedAt ||
      source.original.recordingGroup?.role !== link.original.recordingGroup?.role
    )
      throw new Error('Linked project has no matching archive original.');
    if (!source.restoresToLibrary)
      throw new Error('Archived project original must be saved in the Library.');
    if (source.path !== link.path && (await digest(source.path)) !== (await digest(link.path)))
      throw new Error('Linked project and its archive original have different original bytes.');
  };
  for (const [id, link] of state.librarySources) {
    if (!link.mediaId || !link.projectKind) continue;
    await checkLink(link);
    for (const source of link.reviewSources) await checkLink(source);
    projects.set(id, link.projectKind);
  }
  return projects;
}

export async function inspectMediaHubBackupV6(
  file: Blob,
  reviewReader?: RampFormat
): Promise<InspectedMediaHubBackupV6> {
  const reader = await openArchiveReader(file);
  try {
    const manifestEntry = reader.entry(MANIFEST_PATH);
    if (!manifestEntry) {
      if (reader.entry('manifest.json')) {
        throw new Error(
          'Unsupported media backup v6 layout. Create a new backup with this version.'
        );
      }
      throw new Error('Media backup manifest is missing.');
    }
    const manifestText = await manifestEntry.text(MAX_MEDIA_ARCHIVE_TEXT_ENTRY_BYTES);
    const manifest = parseManifestV6(parseBoundedJson(manifestText));
    const state = createInspectionAccumulator(
      isLinkedLibraryLayout(manifest.layout) ? reviewReader : undefined
    );
    for (const catalog of manifest.catalogs) {
      await inspectCatalog({ catalog, reader, state, manifest });
    }
    assertManifestTotals(manifest, state);
    assertArchiveFolderItems(manifest.libraryFolders, state.folderItems);
    assertExactDeclaredEntries(reader, state);
    for (const object of manifest.sharedObjects ?? []) {
      const anchor = state.directObjects.get(object.path);
      if (
        !state.sharedIds.has(object.id) ||
        !anchor ||
        anchor.size !== object.size ||
        anchor.mimeType.toLowerCase() !== object.mimeType
      )
        throw new Error('Media backup shared object is unused or has no matching direct anchor.');
    }
    await verifyBackupSharedObjects(reader, manifest.sharedObjects ?? []);
    const linkedProjectKinds = await inspectLinkedProjects(
      state,
      reader,
      manifest.sharedObjects ?? []
    );
    return {
      descriptors: state.rootDescriptors,
      ...(manifest.libraryFolders ? { folderItems: state.folderItems } : {}),
      fingerprint: await createArchiveFingerprint({
        catalogTexts: state.catalogTexts,
        entries: centralDirectoryIdentity(reader.entries()),
        manifestText,
      }),
      manifest,
      rootKeys: state.rootKeys,
      ...(linkedProjectKinds.size ? { linkedProjectKinds } : {}),
      ...(state.hasRampProjects ? { hasRampProjects: true as const } : {}),
      ...(state.unsupportedReviews.size ? { unsupportedReviews: state.unsupportedReviews } : {}),
      thumbnailCount: state.thumbnailCount,
    };
  } finally {
    await reader.close();
  }
}
