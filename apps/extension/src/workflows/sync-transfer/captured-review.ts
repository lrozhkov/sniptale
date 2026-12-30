import { parseCapturedMediaRows } from '../../composition/persistence/sync-capture/media-snapshot';
import type { AssetResidencyCopy } from '../../composition/persistence/assets/residency-records';
import {
  matchesCapturedObjectBinding,
  loadCapturedInventory,
  createCapturedRootEnvelope,
  createCapturedAssetInventory,
} from './captured-inventory';
import { createArchivePathAllocator } from '../../composition/archive-transfer';
import type { AssetRef } from '../../composition/persistence/assets';
import type { MediaLibraryItem } from '../../composition/persistence/media-library/contracts';
import type { RampWorkspaceSnapshot } from '../../composition/persistence/review-workspaces/contracts';
import { readSpeedRamps } from '../../features/video/review/speed-ramp-storage';
import {
  isRampSnapshot,
  type VideoReviewBackupDatabase,
} from '../../composition/persistence/review-workspaces/backup-restore';
import {
  ASSET_REFS_STORE,
  IMAGE_WORKSPACES_STORE,
  AGGREGATE_PRESENTATIONS_STORE,
  MEDIA_LIBRARY_STORE,
  PROJECT_ASSETS_STORE,
  PROJECT_EXPORTS_STORE,
  WEB_SNAPSHOTS_STORE,
  RECORDING_TELEMETRY_STORE,
  STORE_NAME,
  THUMBNAILS_STORE,
  VIDEO_WORKSPACES_STORE,
  VIDEO_WORKSPACE_DRAFTS_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
} from '../../composition/persistence/infrastructure/indexed-db/core.stores';
import {
  parseCapturedVideoReviewRows,
  type CapturedVideoReviewRows,
} from '../../composition/persistence/sync-capture/review-snapshot';
import { parseRampSyncRoot } from './prepared-root';
import { buildMediaRootInventory } from '../media-hub-backup/v6/inventory/media';
import { createMediaHubBackupExportOptions } from '../media-hub-backup/v6/options';
import { parsePortableMediaMetadata } from '../media-hub-backup/v6/root-codecs/media';

/** Encodes one frozen review through the backup inventory without publishing its source again. */
export async function encodeCapturedVideoReviewRoot(
  value: CapturedVideoReviewRows,
  copies: ReadonlyMap<string, AssetResidencyCopy> = new Map()
) {
  const rows = parseCapturedVideoReviewRows(value);
  if (!rows) throw new Error('Invalid frozen video review.');
  const reader = isRampSnapshot(rows.review) ? readSpeedRamps : undefined;
  const originals = new Map((rows.reviewSources ?? []).map((item) => [item.media.id, item.ref]));
  const deferred = createCapturedAssetInventory(
    [rows.source.ref, ...originals.values(), ...rows.refs],
    copies
  );
  const aggregateId = rows.review.workspace.aggregateId;
  const sourceMediaId = rows.source.media.id;
  const item: MediaLibraryItem = { ...rows.source.media, hasThumbnail: false };
  const roots = await buildMediaRootInventory({
    db: detachedReviewDatabase(rows),
    items: [item],
    ...(aggregateId !== sourceMediaId
      ? { reviewWorkspaceHeads: [reader ? { aggregateId, sourceMediaId } : rows.review.workspace] }
      : {}),
    ...(reader ? { reader, includeLibraryRelationships: true } : {}),
    expectedReview: rows.review,
    options: createMediaHubBackupExportOptions({
      includeDrafts: false,
      includeSourceMetadata: true,
      includeTelemetry: true,
      includeWebSnapshots: false,
      scope: 'selected',
      selected: { mediaAssetIds: [aggregateId], videoProjectIds: [], scenarioProjectIds: [] },
    }),
    paths: createArchivePathAllocator(),
    deferredAssets: deferred.port,
  });
  if (roots.length !== 1 || roots[0]!.descriptor.rootId !== aggregateId)
    throw new Error('Frozen video review inventory differs from its root.');
  deferred.assertUsed();
  const { objects, metadata } = await loadCapturedInventory(roots[0]!);
  const envelope = createCapturedRootEnvelope(
    roots[0]!,
    { metadata, objects },
    deferred.descriptors()
  );
  const portable = reader
    ? (await parseRampSyncRoot(envelope, sourceMediaId, reader)).metadata
    : parsePortableMediaMetadata(metadata);
  if (!portable.videoReview)
    throw new Error('Frozen video review inventory is missing its review.');
  const refs = new Map(rows.refs.map((ref) => [ref.assetId, ref]));
  const assets = new Map(rows.assets.map((entry) => [entry.id, entry]));
  const bindings: { objectId: string; ref: AssetRef }[] = [];
  const bind = (objectId: string, ref: AssetRef | undefined) => {
    const object = objects.find((candidate) => candidate.ref.objectId === objectId);
    const retained = deferred.objects.get(objectId);
    if (!matchesCapturedObjectBinding(ref, object, retained))
      throw new Error('Captured video review object differs from its native reference.');
    bindings.push({ objectId, ref });
  };
  bind(portable.originalObjectId, rows.source.ref);
  for (const item of portable.reviewSources ?? [])
    bind(item.originalObjectId, originals.get(item.entry.id));
  for (const asset of portable.reviewAssets ?? [])
    bind(asset.objectId, refs.get(assets.get(asset.entry.id)?.assetId ?? ''));
  return {
    envelope,
    objects,
    bindings,
    reviewSourceMediaId: sourceMediaId,
    ...(deferred.objects.size ? { retainedObjects: deferred.retainedObjects() } : {}),
  };
}

interface FrozenReviewDatabase extends VideoReviewBackupDatabase {
  readonly frozenRampReview?: RampWorkspaceSnapshot;
  get(store: string, key: unknown): Promise<unknown>;
}

type FrozenMediaRows = Omit<CapturedVideoReviewRows, 'review' | 'thumbnail'> &
  Partial<Pick<CapturedVideoReviewRows, 'review' | 'thumbnail'>>;

/** Provides the backup inventory with frozen native rows and no live database access. */
export function frozenReviewDatabase(source: FrozenMediaRows): FrozenReviewDatabase {
  return detachedReviewDatabase(source);
}

function detachedReviewDatabase(source: FrozenMediaRows): FrozenReviewDatabase {
  const snapshot = structuredClone(source);
  const sourceMedia = snapshot.source.media;
  // Legacy source captures declare an original only; authored Image checkpoints use their own encoder.
  const absentImageMetadata =
    sourceMedia.source.kind === 'project-asset' &&
    (sourceMedia.kind === 'image' || sourceMedia.kind === 'screenshot') &&
    sourceMedia.workspaceRevision === 0 &&
    sourceMedia.imageContentState !== 'edited' &&
    parseCapturedMediaRows(snapshot.source) !== null;
  const aggregateId = snapshot.review?.workspace.aggregateId ?? snapshot.source.media.id;
  const originals = [snapshot.source, ...(snapshot.reviewSources ?? [])];
  const assets = [
    ...originals.flatMap((item) => ('projectAsset' in item ? [item.projectAsset] : [])),
    ...snapshot.assets,
  ];
  const recordings = [
    ...originals.flatMap((item) => ('recording' in item ? [item.recording] : [])),
    ...(snapshot.recordings ?? []),
  ];
  const exports = [
    ...originals.flatMap((item) => ('projectExport' in item ? [item.projectExport] : [])),
    ...(snapshot.projectExports ?? []),
  ];
  const webSnapshots = 'webSnapshot' in snapshot.source ? [snapshot.source.webSnapshot] : [];
  const telemetry = originals.flatMap((item) =>
    'recording' in item && item.telemetry ? [item.telemetry] : []
  );
  const media = [...originals.map((item) => item.media), ...snapshot.media];
  const refs = [
    ...originals.map((item) => item.ref),
    ...('screenshotRef' in snapshot.source ? [snapshot.source.screenshotRef] : []),
    ...snapshot.refs,
  ];
  const reviews = [...(snapshot.review ? [snapshot.review] : []), ...snapshot.privateReviews];
  const reviewIds = new Set([aggregateId, ...assets.map((asset) => `project-asset:${asset.id}`)]);
  const rows = new Map<string, unknown[]>([
    [MEDIA_LIBRARY_STORE, media],
    [PROJECT_ASSETS_STORE, assets],
    [PROJECT_EXPORTS_STORE, exports],
    [WEB_SNAPSHOTS_STORE, webSnapshots],
    [STORE_NAME, recordings],
    [RECORDING_TELEMETRY_STORE, telemetry],
    [ASSET_REFS_STORE, refs],
    [THUMBNAILS_STORE, snapshot.thumbnail ? [snapshot.thumbnail] : []],
    [VIDEO_WORKSPACES_STORE, reviews.map((review) => review.workspace)],
    [VIDEO_WORKSPACE_HISTORY_STORE, []],
    [
      VIDEO_WORKSPACE_DRAFTS_STORE,
      reviews.flatMap((review) => (review.draft ? [review.draft] : [])),
    ],
  ]);
  const allowedKeys = new Map<string, Set<string>>([
    [
      MEDIA_LIBRARY_STORE,
      new Set([
        ...media.map((entry) => entry.id),
        ...assets.map((asset) => `project-asset:${asset.id}`),
      ]),
    ],
    [PROJECT_ASSETS_STORE, new Set(assets.map((entry) => entry.id))],
    [PROJECT_EXPORTS_STORE, new Set(exports.map((entry) => entry.id))],
    [WEB_SNAPSHOTS_STORE, new Set(webSnapshots.map((entry) => entry.id))],
    [STORE_NAME, new Set(recordings.map((entry) => entry.id))],
    [RECORDING_TELEMETRY_STORE, new Set(recordings.map((entry) => entry.id))],
    [ASSET_REFS_STORE, new Set(refs.map((ref) => ref.assetId))],
    [THUMBNAILS_STORE, new Set([aggregateId])],
    [VIDEO_WORKSPACES_STORE, reviewIds],
    [VIDEO_WORKSPACE_HISTORY_STORE, reviewIds],
    [VIDEO_WORKSPACE_DRAFTS_STORE, reviewIds],
  ]);
  function checkedKey(store: string, key: unknown): string {
    if (typeof key !== 'string' || !allowedKeys.get(store)?.has(key))
      throw new Error(`Frozen video review key is unsupported for store: ${store}.`);
    return key;
  }
  async function get(store: string, key: unknown): Promise<unknown> {
    if (
      absentImageMetadata &&
      ((store === IMAGE_WORKSPACES_STORE && key === sourceMedia.id) ||
        (store === AGGREGATE_PRESENTATIONS_STORE &&
          Array.isArray(key) &&
          key.length === 2 &&
          key[0] === 'image' &&
          key[1] === sourceMedia.id))
    )
      return undefined;
    const accepted = checkedKey(store, key);
    const field =
      store === RECORDING_TELEMETRY_STORE
        ? 'recordingId'
        : store === ASSET_REFS_STORE || store === THUMBNAILS_STORE
          ? 'assetId'
          : store === VIDEO_WORKSPACES_STORE || store === VIDEO_WORKSPACE_DRAFTS_STORE
            ? 'aggregateId'
            : 'id';
    return structuredClone(
      rows
        .get(store)
        ?.find(
          (entry) =>
            typeof entry === 'object' && entry !== null && Reflect.get(entry, field) === accepted
        )
    );
  }
  const sidecars = new Set<string>([
    VIDEO_WORKSPACES_STORE,
    VIDEO_WORKSPACE_HISTORY_STORE,
    VIDEO_WORKSPACE_DRAFTS_STORE,
  ]);
  return {
    get,
    ...(snapshot.review && isRampSnapshot(snapshot.review)
      ? { frozenRampReview: snapshot.review }
      : snapshot.review?.workspace.formatVersion === 5
        ? { frozenReview: snapshot.review }
        : {}),
    transaction(stores, mode) {
      if (mode !== 'readonly' || !stores.length || stores.some((store) => !sidecars.has(store)))
        throw new Error('Frozen video review transaction is unsupported.');
      return {
        done: Promise.resolve(),
        objectStore(store) {
          if (!stores.includes(store))
            throw new Error('Frozen video review store is outside the transaction.');
          return {
            get: (key) => get(store, key),
            index(index) {
              if (store !== VIDEO_WORKSPACE_HISTORY_STORE || index !== 'aggregateId')
                throw new Error('Frozen video review index is unsupported.');
              return {
                getAll: async (key) => {
                  checkedKey(store, key);
                  return [];
                },
              };
            },
          };
        },
      };
    },
  };
}
