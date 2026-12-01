import { imageWorkspaceAssetBindings } from '../image-workspaces/assets';
import { listAggregatePresentations } from '../aggregate-presentations';
import {
  listStoredImageWorkspaces,
  recoverAndListStoredImageWorkspaces,
} from '../image-workspaces';
import { getMediaThumbnail, listMediaLibrary } from '../media-library';
import { listVideoProjectEntries } from '../projects';
import {
  listCommittedScenarioTrashHeads,
  listScenarioAssets,
  listScenarioExportsByProject,
  listScenarioProjectEntries,
  readCommittedScenarioProjectEntry,
  type ScenarioTrashHead,
} from '../scenario/projects';
import { listStoredScenarioStepEditorDocuments } from '../scenario/editor-documents';
import { parseAssetOwner, parseAssetRef, type AssetOwner, type AssetRef } from '../assets';
import { ASSET_OWNERS_STORE, ASSET_REFS_STORE } from '../infrastructure/indexed-db/core';
import { runWithIndexedDbMutation } from '../infrastructure/indexed-db/mutation';

export interface LibraryStorageUsage {
  draftsBytes: number;
  libraryBytes: number;
  /** Logical bytes retained by trashed roots and exports, including shared assets once within Trash. */
  trashBytes: number;
  totalBytes: number;
}

type StorageClass = 'temporary' | 'library';
type LibraryUsageOptions = { recoverImageWorkspaces?: boolean; signal?: AbortSignal };
type ScenarioProjectEntry = Awaited<ReturnType<typeof listScenarioProjectEntries>>[number];
type ScenarioExportMap = Awaited<ReturnType<typeof listScenarioExportsByProject>>;

/** Existing callers recover image publications; read-only callers can suppress recovery. */
export function getLibraryStorageUsage(
  options: LibraryUsageOptions = {}
): Promise<LibraryStorageUsage> {
  return measureLibraryStorageUsage(options, false);
}

export async function getLibraryTrashStorageBytes(
  options: { signal?: AbortSignal } = {}
): Promise<number> {
  const { trashBytes } = await measureLibraryStorageUsage(
    { ...options, recoverImageWorkspaces: false },
    true
  );
  return trashBytes;
}

async function measureLibraryStorageUsage(
  options: LibraryUsageOptions,
  trashOnly: boolean
): Promise<LibraryStorageUsage> {
  options.signal?.throwIfAborted();
  let turnStarted = performance.now();
  const yieldIfNeeded = async () => {
    options.signal?.throwIfAborted();
    if (performance.now() - turnStarted < 8) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    options.signal?.throwIfAborted();
    turnStarted = performance.now();
  };
  const scenarioRead = trashOnly
    ? listCommittedScenarioTrashHeads().then((heads) => ({ kind: 'heads' as const, heads }))
    : listScenarioProjectEntries().then((entries) => ({ kind: 'entries' as const, entries }));
  const [
    allMedia,
    allVideoProjects,
    scenarioSource,
    imageWorkspaces,
    presentations,
    assetAuthority,
  ] = await Promise.all([
    listMediaLibrary({ includeProjectRetained: true }),
    listVideoProjectEntries(),
    scenarioRead,
    options.recoverImageWorkspaces === false
      ? listStoredImageWorkspaces()
      : recoverAndListStoredImageWorkspaces(),
    listAggregatePresentations(),
    loadAssetUsageAuthority(),
  ]);
  options.signal?.throwIfAborted();
  const usage: LibraryStorageUsage = {
    draftsBytes: 0,
    libraryBytes: 0,
    trashBytes: 0,
    totalBytes: 0,
  };
  const countedPhysicalAssetIds = new Set<string>();
  const countedTrashAssetIds = new Set<string>();
  const addBytes = (size: number, storageClass: StorageClass, trashed: boolean) => {
    const safeSize = Math.max(0, size);
    usage.totalBytes += safeSize;
    if (storageClass === 'temporary') usage.draftsBytes += safeSize;
    else usage.libraryBytes += safeSize;
    if (trashed) usage.trashBytes += safeSize;
  };
  const encoder = new TextEncoder();
  const jsonBytes = (value: unknown) => encoder.encode(JSON.stringify(value)).byteLength;
  const addPhysicalAsset = (assetId: string, storageClass: StorageClass, trashed: boolean) => {
    const size = assetAuthority.refsById.get(assetId)?.size ?? 0;
    if (trashed && !countedTrashAssetIds.has(assetId)) {
      countedTrashAssetIds.add(assetId);
      usage.trashBytes += Math.max(0, size);
    }
    if (countedPhysicalAssetIds.has(assetId)) return;
    countedPhysicalAssetIds.add(assetId);
    addBytes(size, storageClass, false);
  };
  const include = <T extends { lifecycle?: { trashedAt?: number } | undefined }>(rows: T[]) =>
    trashOnly ? rows.filter((row) => row.lifecycle?.trashedAt !== undefined) : rows;
  const media = include(allMedia);
  const videoProjects = include(allVideoProjects);
  const mediaById = new Map(media.map((entry) => [entry.id, entry]));
  const videoById = new Map(videoProjects.map((entry) => [entry.id, entry]));

  for (const entry of media) {
    await yieldIfNeeded();
    const storageClass = entry.lifecycle?.storageClass ?? 'library';
    const trashed = entry.lifecycle?.trashedAt !== undefined;
    if (!entry.source) addBytes(entry.size, storageClass, trashed);
    else {
      for (const assetId of resolveMediaPhysicalAssetIds(entry, assetAuthority)) {
        addPhysicalAsset(assetId, storageClass, trashed);
      }
      if (entry.source.kind === 'screenshot') addBytes(entry.size, storageClass, trashed);
    }
    if (entry.hasThumbnail) {
      const thumbnail = await getMediaThumbnail(entry.id);
      if (thumbnail) addBytes(thumbnail.blob.size, storageClass, trashed);
    }
  }
  for (const workspace of imageWorkspaces) {
    await yieldIfNeeded();
    const parent = mediaById.get(workspace.aggregateId);
    if (parent) {
      const storageClass = parent.lifecycle?.storageClass ?? 'library';
      const trashed = parent.lifecycle?.trashedAt !== undefined;
      addBytes(jsonBytes(workspace), storageClass, trashed);
      for (const assetId of new Set(
        imageWorkspaceAssetBindings(workspace).map((asset) => asset.assetId)
      )) {
        addPhysicalAsset(assetId, storageClass, trashed);
      }
    }
  }
  for (const entry of videoProjects) {
    await yieldIfNeeded();
    const storageClass = entry.lifecycle?.storageClass ?? 'library';
    const trashed = entry.lifecycle?.trashedAt !== undefined;
    addBytes(jsonBytes(entry.project), storageClass, trashed);
    const legacyThumbnail = await getMediaThumbnail(`video-project:${entry.id}`);
    if (legacyThumbnail) {
      addBytes(legacyThumbnail.blob.size, storageClass, trashed);
    }
  }
  options.signal?.throwIfAborted();
  const scenarioRows =
    scenarioSource.kind === 'heads' ? scenarioSource.heads : scenarioSource.entries;
  const scenarioIds = scenarioRows.map(({ id }) => id);
  const scenarioExports = await listScenarioExportsByProject(scenarioIds);
  options.signal?.throwIfAborted();
  const scenarioProjects =
    scenarioSource.kind === 'heads'
      ? await loadTrashRelevantScenarioEntries(
          scenarioSource.heads,
          scenarioExports,
          yieldIfNeeded,
          options.signal
        )
      : scenarioSource.entries;
  const scenarioById = new Map(scenarioProjects.map((entry) => [entry.id, entry]));
  for (const entry of include(scenarioProjects)) {
    await yieldIfNeeded();
    const storageClass = entry.lifecycle?.storageClass ?? 'library';
    const trashed = entry.lifecycle?.trashedAt !== undefined;
    addBytes(jsonBytes(entry.project), storageClass, trashed);
    const [assets, stepDocuments, legacyThumbnail] = await Promise.all([
      listScenarioAssets(entry.id),
      listStoredScenarioStepEditorDocuments(entry.id),
      getMediaThumbnail(`scenario:${entry.id}`),
    ]);
    options.signal?.throwIfAborted();
    for (const asset of assets) {
      addPhysicalAsset(asset.assetId, storageClass, trashed);
    }
    for (const stepDocument of stepDocuments) {
      await yieldIfNeeded();
      addBytes(jsonBytes(stepDocument), storageClass, trashed);
      for (const assetId of new Set(stepDocument.document.assets.map((asset) => asset.assetId))) {
        addPhysicalAsset(assetId, storageClass, trashed);
      }
    }
    if (legacyThumbnail) addBytes(legacyThumbnail.blob.size, storageClass, trashed);
  }
  // An export can be in Trash while its parent Scenario stays active.
  for (const [projectId, exports] of scenarioExports) {
    const project = scenarioById.get(projectId);
    if (!project) continue;
    const storageClass = project.lifecycle?.storageClass ?? 'library';
    for (const scenarioExport of exports) {
      const exportTrashed = scenarioExport.trashState?.trashedAt !== undefined;
      if (trashOnly && !exportTrashed) continue;
      await yieldIfNeeded();
      addBytes(scenarioExport.size, storageClass, exportTrashed);
      const exportThumbnail = await getMediaThumbnail(`scenario-export:${scenarioExport.id}`);
      options.signal?.throwIfAborted();
      if (exportThumbnail) addBytes(exportThumbnail.blob.size, storageClass, exportTrashed);
    }
  }
  for (const presentation of presentations) {
    await yieldIfNeeded();
    const root = resolvePresentationRoot(presentation, {
      mediaById,
      scenarioById,
      videoById,
    });
    if (!root || (trashOnly && root.lifecycle?.trashedAt === undefined)) continue;
    const storageClass = root.lifecycle?.storageClass ?? 'library';
    const trashed = root.lifecycle?.trashedAt !== undefined;
    addBytes(presentation.thumbnailBlob.size, storageClass, trashed);
    if (presentation.previewBlob) addBytes(presentation.previewBlob.size, storageClass, trashed);
  }
  options.signal?.throwIfAborted();
  return usage;
}

interface AssetUsageAuthority {
  ownersByDomainKey: Map<string, AssetOwner>;
  refsById: Map<string, AssetRef>;
}

async function loadAssetUsageAuthority(): Promise<AssetUsageAuthority> {
  const [rawRefs, rawOwners] = await runWithIndexedDbMutation(async (db) =>
    Promise.all([db.getAll(ASSET_REFS_STORE), db.getAll(ASSET_OWNERS_STORE)])
  );
  const refs = Array.isArray(rawRefs) ? rawRefs.map(parseAssetRef).filter(isPresent) : [];
  const owners = Array.isArray(rawOwners) ? rawOwners.map(parseAssetOwner).filter(isPresent) : [];
  return {
    ownersByDomainKey: new Map(
      owners.map((owner) => [ownerDomainKey(owner.ownerKind, owner.ownerId, owner.role), owner])
    ),
    refsById: new Map(refs.map((ref) => [ref.assetId, ref])),
  };
}

function resolveMediaPhysicalAssetIds(
  entry: Awaited<ReturnType<typeof listMediaLibrary>>[number],
  authority: AssetUsageAuthority
): string[] {
  if (entry.source.kind === 'web-snapshot') {
    return [
      authority.ownersByDomainKey.get(
        ownerDomainKey('web-snapshot', entry.source.snapshotId, 'package')
      ),
      authority.ownersByDomainKey.get(
        ownerDomainKey('web-snapshot', entry.source.snapshotId, 'screenshot')
      ),
    ].flatMap((owner) => (owner ? [owner.assetId] : []));
  }
  if (entry.source.kind === 'stored-asset') return [entry.source.assetId];
  const owner =
    entry.source.kind === 'recording'
      ? authority.ownersByDomainKey.get(
          ownerDomainKey('recording', entry.source.recordingId, 'body')
        )
      : entry.source.kind === 'project-export'
        ? authority.ownersByDomainKey.get(
            ownerDomainKey('project-export', entry.source.exportId, 'body')
          )
        : entry.source.kind === 'project-asset'
          ? authority.ownersByDomainKey.get(
              ownerDomainKey('project-asset', entry.source.projectAssetId, 'body')
            )
          : undefined;
  return owner ? [owner.assetId] : [];
}

function ownerDomainKey(ownerKind: string, ownerId: string, role: string): string {
  return `${ownerKind}\u0000${ownerId}\u0000${role}`;
}

function isPresent<T>(value: T | null): value is T {
  return value !== null;
}

function resolvePresentationRoot(
  presentation: Awaited<ReturnType<typeof listAggregatePresentations>>[number],
  roots: {
    mediaById: Map<string, Awaited<ReturnType<typeof listMediaLibrary>>[number]>;
    scenarioById: Map<string, Awaited<ReturnType<typeof listScenarioProjectEntries>>[number]>;
    videoById: Map<string, Awaited<ReturnType<typeof listVideoProjectEntries>>[number]>;
  }
):
  | Awaited<ReturnType<typeof listMediaLibrary>>[number]
  | Awaited<ReturnType<typeof listScenarioProjectEntries>>[number]
  | Awaited<ReturnType<typeof listVideoProjectEntries>>[number]
  | undefined {
  const root =
    presentation.aggregateKind === 'image'
      ? roots.mediaById.get(presentation.aggregateId)
      : presentation.aggregateKind === 'scenario'
        ? roots.scenarioById.get(presentation.aggregateId)
        : roots.videoById.get(presentation.aggregateId);
  return root;
}

async function loadTrashRelevantScenarioEntries(
  scenarioHeads: readonly ScenarioTrashHead[],
  scenarioExports: ScenarioExportMap,
  yieldIfNeeded: () => Promise<void>,
  signal?: AbortSignal
): Promise<ScenarioProjectEntry[]> {
  const scenarioProjects: ScenarioProjectEntry[] = [];
  for (const head of scenarioHeads) {
    const headTrashed = head.lifecycle?.trashedAt !== undefined;
    const hasTrashedExport =
      scenarioExports
        .get(head.id)
        ?.some((scenarioExport) => scenarioExport.trashState?.trashedAt !== undefined) ?? false;
    if (!headTrashed && !hasTrashedExport) continue;
    await yieldIfNeeded();
    signal?.throwIfAborted();
    const entry = await readCommittedScenarioProjectEntry(head.id);
    signal?.throwIfAborted();
    if (entry) scenarioProjects.push(entry);
  }
  return scenarioProjects;
}
