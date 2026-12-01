import { imageWorkspaceAssetBindings } from '../image-workspaces/assets';
import {
  getAggregatePresentation,
  listAggregatePresentations,
  type AggregatePresentationEntry,
  type AggregateRef,
} from '../aggregate-presentations';
import {
  listStoredImageWorkspaces,
  recoverAndListStoredImageWorkspaces,
  type StoredImageWorkspaceEntry,
} from '../image-workspaces';
import { readStoredImageWorkspace } from '../image-workspaces/read';
import { getMediaThumbnail, listMediaLibrary, listTrashedMediaLibrary } from '../media-library';
import { listTrashedVideoProjectEntries, listVideoProjectEntries } from '../projects';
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
import { ASSET_OWNERS_STORE, ASSET_REFS_STORE, initDB } from '../infrastructure/indexed-db/core';
import { runWithIndexedDbMutation } from '../infrastructure/indexed-db/mutation';
import { readUntilIndexedDbTransactionEnds } from '../infrastructure/indexed-db/transaction';
import { runWithPersistenceMutationPermit } from '../infrastructure/mutation-barrier';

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
  const mediaRead = trashOnly
    ? listTrashedMediaLibrary({
        includeProjectRetained: true,
        ...(options.signal ? { signal: options.signal } : {}),
      })
    : listMediaLibrary({ includeProjectRetained: true });
  const videoProjectRead = trashOnly
    ? listTrashedVideoProjectEntries(options.signal ? { signal: options.signal } : {})
    : listVideoProjectEntries();
  const scenarioRead = trashOnly
    ? listCommittedScenarioTrashHeads().then((heads) => ({ kind: 'heads' as const, heads }))
    : listScenarioProjectEntries().then((entries) => ({ kind: 'entries' as const, entries }));
  const [
    allMedia,
    allVideoProjects,
    scenarioSource,
    fullImageWorkspaces,
    fullPresentations,
    assetAuthority,
  ] = await Promise.all([
    mediaRead,
    videoProjectRead,
    scenarioRead,
    trashOnly
      ? Promise.resolve<StoredImageWorkspaceEntry[] | null>(null)
      : options.recoverImageWorkspaces === false
        ? listStoredImageWorkspaces()
        : recoverAndListStoredImageWorkspaces(),
    trashOnly
      ? Promise.resolve<AggregatePresentationEntry[] | null>(null)
      : listAggregatePresentations(),
    trashOnly ? Promise.resolve(null) : loadAssetUsageAuthority(),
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
  const pendingTrashAssetIds = new Set<string>();
  const pendingTrashOwnerKeys = new Map<string, AssetOwnerLookupKey>();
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
    if (!assetAuthority) {
      if (trashed) pendingTrashAssetIds.add(assetId);
      return;
    }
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
      if (assetAuthority) {
        for (const assetId of resolveMediaPhysicalAssetIds(entry, assetAuthority)) {
          addPhysicalAsset(assetId, storageClass, trashed);
        }
      } else if (trashed) {
        const { assetIds, ownerKeys } = getMediaPhysicalAssetLinks(entry);
        for (const assetId of assetIds) pendingTrashAssetIds.add(assetId);
        for (const key of ownerKeys) {
          pendingTrashOwnerKeys.set(ownerDomainKey(key[0], key[1], key[2]), key);
        }
      }
      if (entry.source.kind === 'screenshot') addBytes(entry.size, storageClass, trashed);
    }
    if (entry.hasThumbnail) {
      const thumbnail = await getMediaThumbnail(entry.id);
      options.signal?.throwIfAborted();
      if (thumbnail) addBytes(thumbnail.blob.size, storageClass, trashed);
    }
  }
  const imageWorkspaces =
    fullImageWorkspaces ??
    (await loadTargetedImageWorkspaces([...mediaById.keys()], options.signal));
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
    options.signal?.throwIfAborted();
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
  const includedScenarioProjects = include(scenarioProjects);
  for (const entry of includedScenarioProjects) {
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
  const presentations =
    fullPresentations ??
    (await loadTargetedAggregatePresentations(
      collectTrashPresentationRefs({
        mediaIds: mediaById.keys(),
        videoIds: videoById.keys(),
        scenarioIds: new Set(includedScenarioProjects.map((entry) => entry.id)),
      }),
      options.signal
    ));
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
  if (trashOnly) {
    usage.trashBytes += await measureTargetedPhysicalAssetBytes(
      pendingTrashOwnerKeys.values(),
      pendingTrashAssetIds,
      options.signal
    );
    options.signal?.throwIfAborted();
  }
  return usage;
}

const MAX_CONCURRENT_TRASH_ASSET_READS = 16;
const MAX_CONCURRENT_TRASH_DERIVED_READS = 8;

type AssetOwnerLookupKey = [ownerKind: string, ownerId: string, role: string];

interface MediaPhysicalAssetLinks {
  assetIds: string[];
  ownerKeys: AssetOwnerLookupKey[];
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

async function measureTargetedPhysicalAssetBytes(
  ownerKeys: Iterable<AssetOwnerLookupKey>,
  assetIds: Iterable<string>,
  signal?: AbortSignal
): Promise<number> {
  signal?.throwIfAborted();
  const uniqueOwnerKeys = Array.from(ownerKeys);
  const resolvedAssetIds = new Set<string>(assetIds);
  if (uniqueOwnerKeys.length === 0 && resolvedAssetIds.size === 0) return 0;

  const db = await initDB();
  signal?.throwIfAborted();
  return runWithPersistenceMutationPermit(async () => {
    signal?.throwIfAborted();
    const transaction = db.transaction([ASSET_OWNERS_STORE, ASSET_REFS_STORE], 'readonly');
    const bytes = await readUntilIndexedDbTransactionEnds(transaction, async () => {
      const ownerStore = transaction.objectStore(ASSET_OWNERS_STORE);
      await visitReadBatches(
        uniqueOwnerKeys,
        (key) => ownerStore.get(key),
        (value) => {
          const owner = parseAssetOwner(value);
          if (owner) resolvedAssetIds.add(owner.assetId);
        },
        signal,
        MAX_CONCURRENT_TRASH_ASSET_READS
      );

      let totalBytes = 0;
      const refStore = transaction.objectStore(ASSET_REFS_STORE);
      await visitReadBatches(
        [...resolvedAssetIds],
        (assetId) => refStore.get(assetId),
        (value) => {
          const ref = parseAssetRef(value);
          if (ref) totalBytes += ref.size;
        },
        signal,
        MAX_CONCURRENT_TRASH_ASSET_READS
      );
      return totalBytes;
    });
    signal?.throwIfAborted();
    return bytes;
  });
}

async function loadTargetedImageWorkspaces(
  aggregateIds: readonly string[],
  signal?: AbortSignal
): Promise<StoredImageWorkspaceEntry[]> {
  signal?.throwIfAborted();
  if (aggregateIds.length === 0) return [];
  const workspaces: StoredImageWorkspaceEntry[] = [];
  await visitReadBatches(
    aggregateIds,
    (aggregateId) =>
      readStoredImageWorkspace(aggregateId, {
        reportInvalid: false,
        ...(signal ? { signal } : {}),
      }),
    (workspace, aggregateId) => {
      if (workspace && workspace.aggregateId === aggregateId) {
        workspaces.push(workspace);
      }
    },
    signal,
    MAX_CONCURRENT_TRASH_DERIVED_READS
  );
  return workspaces;
}

function collectTrashPresentationRefs(roots: {
  mediaIds: Iterable<string>;
  videoIds: Iterable<string>;
  scenarioIds: Iterable<string>;
}): AggregateRef[] {
  const refs: AggregateRef[] = [];
  for (const id of roots.mediaIds) refs.push({ kind: 'image', id });
  for (const id of roots.videoIds) refs.push({ kind: 'video-project', id });
  for (const id of roots.scenarioIds) refs.push({ kind: 'scenario', id });
  return refs;
}

async function loadTargetedAggregatePresentations(
  refs: readonly AggregateRef[],
  signal?: AbortSignal
): Promise<AggregatePresentationEntry[]> {
  signal?.throwIfAborted();
  if (refs.length === 0) return [];
  const presentations: AggregatePresentationEntry[] = [];
  await visitReadBatches(
    refs,
    (ref) => (signal ? getAggregatePresentation(ref, { signal }) : getAggregatePresentation(ref)),
    (presentation, ref) => {
      if (
        presentation &&
        presentation.aggregateKind === ref.kind &&
        presentation.aggregateId === ref.id
      ) {
        presentations.push(presentation);
      }
    },
    signal,
    MAX_CONCURRENT_TRASH_DERIVED_READS
  );
  return presentations;
}

async function visitReadBatches<Key, Value>(
  keys: readonly Key[],
  read: (key: Key) => Promise<Value>,
  visit: (value: Value, key: Key) => void,
  signal: AbortSignal | undefined,
  batchSize: number
): Promise<void> {
  for (let offset = 0; offset < keys.length; offset += batchSize) {
    signal?.throwIfAborted();
    const batch = keys.slice(offset, offset + batchSize);
    const rows = await Promise.all(batch.map(read));
    signal?.throwIfAborted();
    rows.forEach((row, index) => {
      const key = batch[index];
      if (key !== undefined) visit(row, key);
    });
  }
}

function getMediaPhysicalAssetLinks(
  entry: Awaited<ReturnType<typeof listMediaLibrary>>[number]
): MediaPhysicalAssetLinks {
  if (!entry.source) return { assetIds: [], ownerKeys: [] };
  if (entry.source.kind === 'stored-asset') {
    return { assetIds: [entry.source.assetId], ownerKeys: [] };
  }
  if (entry.source.kind === 'web-snapshot') {
    return {
      assetIds: [],
      ownerKeys: [
        ['web-snapshot', entry.source.snapshotId, 'package'],
        ['web-snapshot', entry.source.snapshotId, 'screenshot'],
      ],
    };
  }
  if (entry.source.kind === 'recording') {
    return { assetIds: [], ownerKeys: [['recording', entry.source.recordingId, 'body']] };
  }
  if (entry.source.kind === 'project-export') {
    return { assetIds: [], ownerKeys: [['project-export', entry.source.exportId, 'body']] };
  }
  if (entry.source.kind === 'project-asset') {
    return { assetIds: [], ownerKeys: [['project-asset', entry.source.projectAssetId, 'body']] };
  }
  return { assetIds: [], ownerKeys: [] };
}

function resolveMediaPhysicalAssetIds(
  entry: Awaited<ReturnType<typeof listMediaLibrary>>[number],
  authority: AssetUsageAuthority
): string[] {
  const { assetIds, ownerKeys } = getMediaPhysicalAssetLinks(entry);
  const resolved = [...assetIds];
  for (const [ownerKind, ownerId, role] of ownerKeys) {
    const owner = authority.ownersByDomainKey.get(ownerDomainKey(ownerKind, ownerId, role));
    if (owner) resolved.push(owner.assetId);
  }
  return resolved;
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
