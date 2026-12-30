import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  matchesCapturedObjectBinding,
  loadCapturedInventory,
  createCapturedAssetInventory,
} from './captured-inventory';
import type { AssetResidencyCopy } from '../../composition/persistence/assets/residency-records';
import type { InventoryDatabase } from '../media-hub-backup/v6/inventory/helpers';
import type { VideoReviewBackupDatabase } from '../../composition/persistence/review-workspaces/backup-restore';
import {
  STORE_NAME,
  RECORDING_TELEMETRY_STORE,
  AGGREGATE_PRESENTATIONS_STORE,
  ASSET_REFS_STORE,
  ASSET_OWNERS_STORE,
  MEDIA_LIBRARY_STORE,
  PROJECT_ASSETS_STORE,
  PROJECT_EXPORTS_STORE,
  THUMBNAILS_STORE,
  VIDEO_PROJECTS_STORE,
  VIDEO_WORKSPACES_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
  VIDEO_WORKSPACE_DRAFTS_STORE,
} from '../../composition/persistence/infrastructure/indexed-db/core.stores';
import { createArchivePathAllocator } from '../../composition/archive-transfer';
import type { AssetRef } from '../../composition/persistence/assets';
import {
  MAX_CAPTURE_ROWS,
  type CapturedVideoProjectRows,
} from '../../composition/persistence/sync-capture/contracts';
import { createProjectExportParts } from '../../composition/persistence/sync-capture/project-export-parts';
import { parseCapturedVideoProjectRows } from '../../composition/persistence/sync-capture/guards';
import { collectCapturedProjectScenarioDependencies } from '../../composition/persistence/sync-capture/project-snapshot';
import { parseRootEnvelope } from '../media-hub-backup/v6/codec';
import { buildVideoProjectRootInventory } from '../media-hub-backup/v6/inventory/video-projects';
import { createMediaHubBackupExportOptions } from '../media-hub-backup/v6/options';
import { parsePortableVideoProjectMetadata } from '../media-hub-backup/v6/root-codecs/projects';
import { portableVideoProjectHistoryPointers } from '../media-hub-backup/v6/root-codecs/video-project-history';
import {
  VIDEO_PROJECT_HISTORY_OWNER_KIND,
  videoProjectHistoryAssetBindings,
  videoProjectHistoryChangeRefs,
} from '../../composition/persistence/projects/history-contracts';

/** Feed the accepted project graph to the existing backup inventory without live reads. */
export async function encodeCapturedProjectRoot(
  value: CapturedVideoProjectRows,
  deferredExports: ReadonlyMap<string, AssetResidencyCopy> = new Map()
) {
  const parsed = parseCapturedVideoProjectRows(value);
  if (!parsed || !parsed.mediaDependencies)
    throw new Error('Invalid frozen project source or dependency evidence.');
  if (
    collectCapturedProjectScenarioDependencies(parsed).size > 0 &&
    !parsed.rootDependencies?.length
  )
    throw new Error('Frozen Scenario source has no admitted causal evidence.');
  const dependencies = structuredClone(parsed.mediaDependencies);
  const rows = structuredClone(parsed);
  const refs = new Map(rows.refs.map((ref) => [ref.assetId, ref]));
  const deferred = createCapturedAssetInventory(rows.refs, deferredExports);
  const deferredObjects = deferred.objects;
  const roots = await buildVideoProjectRootInventory({
    db: createFrozenSnapshotDatabase(rows),
    options: createMediaHubBackupExportOptions({
      includeDrafts: false,
      includeSourceMetadata: true,
      includeTelemetry: true,
      includeWebSnapshots: false,
    }),
    paths: createArchivePathAllocator(),
    deferredAssets: deferred.port,
  });
  if (roots.length !== 1 || roots[0]!.descriptor.rootId !== rows.project.id)
    throw new Error('Frozen project inventory differs from its root.');
  deferred.assertUsed();
  const { objects, metadata } = await loadCapturedInventory(roots[0]!);
  const portable = parsePortableVideoProjectMetadata(metadata);
  const assets = new Map(rows.assets.map((entry) => [entry.id, entry]));
  const exports = new Map(rows.exports.map((entry) => [entry.id, entry]));
  if (
    !isRecord(metadata) ||
    !Array.isArray(metadata['projectExports']) ||
    portable.projectExports.length !== exports.size ||
    new Set(portable.projectExports.map((item) => item.entry.id)).size !== exports.size
  )
    throw new Error('Frozen export inventory differs from its project.');
  const objectById = new Map(objects.map((object) => [object.ref.objectId, object]));
  const objectRefs = [...objects.map((object) => object.ref), ...deferred.descriptors()].sort(
    (a, b) => a.objectId.localeCompare(b.objectId)
  );
  const bindings: { objectId: string; ref: AssetRef }[] = [];
  const bind = (objectId: string, assetId: string | undefined) => {
    const ref = assetId ? refs.get(assetId) : undefined;
    const object = objectById.get(objectId);
    const retained = deferredObjects.get(objectId);
    if (!matchesCapturedObjectBinding(ref, object, retained))
      throw new Error('Captured project object differs from its native reference.');
    bindings.push({ objectId, ref });
  };
  for (const asset of portable.projectAssets)
    bind(asset.objectId, assets.get(asset.entry.id)?.assetId);
  for (const entry of portable.projectExports)
    bind(entry.objectId, exports.get(entry.entry.id)?.assetId);
  if (portable.history && rows.project.history) {
    const pointers = portableVideoProjectHistoryPointers(portable.history);
    for (const [index, change] of videoProjectHistoryChangeRefs(rows.project.history).entries()) {
      const objectId = pointers[index]!.objectId;
      if (!bindings.some((binding) => binding.objectId === objectId))
        bind(objectId, change.assetId);
    }
  }
  const envelope = parseRootEnvelope({
    descriptor: { ...roots[0]!.descriptor, metadataPath: 'Metadata/sync-root.json' },
    metadata:
      exports.size > MAX_CAPTURE_ROWS
        ? {
            ...metadata,
            projectExports: createProjectExportParts(rows.project.id, metadata['projectExports']),
          }
        : metadata,
    objects: objectRefs,
  });
  return {
    envelope,
    objects,
    dependencies,
    bindings,
    ...(deferredObjects.size ? { retainedObjects: deferred.retainedObjects() } : {}),
    ...(parsed.rootDependencies?.length
      ? { rootDependencies: structuredClone(parsed.rootDependencies) }
      : {}),
  };
}

interface FrozenSnapshotDatabase extends InventoryDatabase, VideoReviewBackupDatabase {}

/** Supplies the existing backup inventory with one captured source and no live database. */
export function createFrozenSnapshotDatabase(
  source: CapturedVideoProjectRows
): FrozenSnapshotDatabase {
  const snapshot = structuredClone(source);
  const projectId = snapshot.project.id;
  const assetMediaIds = snapshot.assets.map((asset) => `project-asset:${asset.id}`);
  const exportMediaIds = snapshot.exports.map((entry) => `export:${entry.id}`);
  const reviewIds = new Set([...assetMediaIds, ...exportMediaIds]);
  // The admitted frozen graph proves these bindings; never consult a later live owner row.
  const owners = videoProjectHistoryAssetBindings(snapshot.project.history).map((binding) => ({
    ...binding,
    ownerKind: VIDEO_PROJECT_HISTORY_OWNER_KIND,
    ownerId: projectId,
  }));
  const rows = new Map<string, unknown[]>([
    [VIDEO_PROJECTS_STORE, [snapshot.project]],
    [STORE_NAME, snapshot.recordings ?? []],
    [RECORDING_TELEMETRY_STORE, snapshot.telemetry ?? []],
    [PROJECT_ASSETS_STORE, snapshot.assets],
    [PROJECT_EXPORTS_STORE, [...snapshot.exports, ...(snapshot.sourceExports ?? [])]],
    [MEDIA_LIBRARY_STORE, snapshot.media],
    [ASSET_REFS_STORE, snapshot.refs],
    [ASSET_OWNERS_STORE, owners],
    [THUMBNAILS_STORE, snapshot.thumbnails ?? []],
    [AGGREGATE_PRESENTATIONS_STORE, snapshot.presentation ? [snapshot.presentation] : []],
    [VIDEO_WORKSPACES_STORE, (snapshot.reviews ?? []).map((review) => review.workspace)],
    [VIDEO_WORKSPACE_HISTORY_STORE, []],
    [
      VIDEO_WORKSPACE_DRAFTS_STORE,
      (snapshot.reviews ?? []).flatMap((review) => (review.draft ? [review.draft] : [])),
    ],
  ]);
  const allowedKeys = new Map<string, Set<string>>([
    [VIDEO_PROJECTS_STORE, new Set([projectId])],
    [STORE_NAME, new Set((snapshot.recordings ?? []).map((entry) => entry.id))],
    [
      RECORDING_TELEMETRY_STORE,
      new Set((snapshot.telemetry ?? []).map((entry) => entry.recordingId)),
    ],
    [PROJECT_ASSETS_STORE, new Set(snapshot.assets.map((entry) => entry.id))],
    [
      PROJECT_EXPORTS_STORE,
      new Set([...snapshot.exports, ...(snapshot.sourceExports ?? [])].map((entry) => entry.id)),
    ],
    [MEDIA_LIBRARY_STORE, new Set([...snapshot.media.map((entry) => entry.id), ...reviewIds])],
    [ASSET_REFS_STORE, new Set(snapshot.refs.map((entry) => entry.assetId))],
    [
      ASSET_OWNERS_STORE,
      new Set(owners.map((entry) => JSON.stringify([entry.ownerKind, entry.ownerId, entry.role]))),
    ],
    [THUMBNAILS_STORE, new Set([`video-project:${projectId}`, ...exportMediaIds])],
    [AGGREGATE_PRESENTATIONS_STORE, new Set([JSON.stringify(['video-project', projectId])])],
    [VIDEO_WORKSPACES_STORE, reviewIds],
    [VIDEO_WORKSPACE_HISTORY_STORE, reviewIds],
    [VIDEO_WORKSPACE_DRAFTS_STORE, reviewIds],
  ]);
  function readRows(store: string): unknown[] {
    const selected = rows.get(store);
    if (!selected) throw new Error(`Frozen snapshot store is unsupported: ${store}.`);
    return structuredClone(selected);
  }
  function checkedKey(store: string, key: unknown): string {
    const encoded =
      store === AGGREGATE_PRESENTATIONS_STORE &&
      Array.isArray(key) &&
      key.length === 2 &&
      key[0] === 'video-project' &&
      typeof key[1] === 'string'
        ? JSON.stringify(key)
        : store === ASSET_OWNERS_STORE &&
            Array.isArray(key) &&
            key.length === 3 &&
            key.every((part) => typeof part === 'string')
          ? JSON.stringify(key)
          : typeof key === 'string'
            ? key
            : null;
    if (encoded === null || !allowedKeys.get(store)?.has(encoded))
      throw new Error(`Frozen snapshot key is unsupported for store: ${store}.`);
    return encoded;
  }
  async function get(store: string, key: unknown): Promise<unknown> {
    const selected = readRows(store);
    const accepted = checkedKey(store, key);
    return selected.find((entry) => {
      if (typeof entry !== 'object' || entry === null) return false;
      if (store === ASSET_OWNERS_STORE)
        return (
          JSON.stringify([
            Reflect.get(entry, 'ownerKind'),
            Reflect.get(entry, 'ownerId'),
            Reflect.get(entry, 'role'),
          ]) === accepted
        );
      if (store === AGGREGATE_PRESENTATIONS_STORE)
        return (
          JSON.stringify([
            Reflect.get(entry, 'aggregateKind'),
            Reflect.get(entry, 'aggregateId'),
          ]) === accepted
        );
      const key =
        store === RECORDING_TELEMETRY_STORE
          ? 'recordingId'
          : store === ASSET_REFS_STORE || store === THUMBNAILS_STORE
            ? 'assetId'
            : store === VIDEO_WORKSPACES_STORE || store === VIDEO_WORKSPACE_DRAFTS_STORE
              ? 'aggregateId'
              : 'id';
      return Reflect.get(entry, key) === accepted;
    });
  }
  async function getAllFromIndex(store: string, index: string, key: unknown): Promise<unknown[]> {
    const selected = readRows(store);
    if (store === PROJECT_EXPORTS_STORE && index === 'projectId' && key === projectId)
      return selected.filter(
        (entry) =>
          typeof entry === 'object' && entry !== null && Reflect.get(entry, 'projectId') === key
      );
    if (store === VIDEO_WORKSPACE_HISTORY_STORE && index === 'aggregateId') {
      checkedKey(store, key);
      return [];
    }
    throw new Error(`Frozen snapshot index is unsupported: ${store}.${index}.`);
  }
  const sidecars = new Set<string>([
    VIDEO_WORKSPACES_STORE,
    VIDEO_WORKSPACE_HISTORY_STORE,
    VIDEO_WORKSPACE_DRAFTS_STORE,
  ]);
  return {
    get,
    getAll: async (store) => readRows(store),
    getAllFromIndex,
    transaction(stores, mode) {
      if (mode !== 'readonly' || !stores.length || stores.some((store) => !sidecars.has(store)))
        throw new Error('Frozen snapshot transaction is unsupported.');
      return {
        done: Promise.resolve(),
        objectStore(store) {
          if (!stores.includes(store))
            throw new Error('Frozen snapshot store is outside the transaction.');
          return {
            get: (key) => get(store, key),
            index: (index) => ({ getAll: (key) => getAllFromIndex(store, index, key) }),
          };
        },
      };
    },
  };
}
