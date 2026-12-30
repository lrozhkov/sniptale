import { readCheckpointInTransaction } from './checkpoints';
import { createRecordingEventsStore } from '../recordings/recording-events/store';
import { stageRecordingEventsStream } from '../recordings/recording-events/snapshot';
import {
  publishStagedRecordingEventsInTransaction,
  linkRecordingEventsSnapshotInTransaction,
} from '../recordings/recording-events/publication';
import {
  recordingEventsStagingIdentity,
  retireJournalRecordingEventStages,
  retireJournalRecordingEventStagesInTransaction,
} from '../recordings/recording-events/staging';
import { retireRecordingEventSourcesInTransaction } from '../recordings/recording-events/retirement';
import { stageRecordingCursorTrajectoryStream } from '../recordings/cursor-trajectory/snapshot';
import { createRecordingCursorTrajectoryStore } from '../recordings/cursor-trajectory/store';
import {
  cursorTrajectoryStagingIdentity,
  retireJournalCursorTrajectoryStages,
  retireJournalCursorTrajectoryStagesInTransaction,
} from '../recordings/cursor-trajectory/staging';
import {
  publishStagedCursorTrajectoryInTransaction,
  linkCursorTrajectorySnapshotInTransaction,
} from '../recordings/cursor-trajectory/publication';
import { retireRecordingCursorTrajectoriesInTransaction } from '../recordings/cursor-trajectory/retirement';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  ROW_REFERENCE_INDEX,
  rowReferenceKey,
} from '../infrastructure/indexed-db/row-index-contract';
import { digestCapturedVideoReviewRows, freezeVideoReviewInTransaction } from './review-snapshot';
import { isCaptureReplicaPredecessor, readCaptureRootState } from './guards';
import { readAppliedCaptureReceipt } from './guards';
import {
  parseSyncConnectionIdentity,
  type SyncConnectionIdentity,
} from '../remote-connection/model';
import { checkSyncConnectionAdmission } from '../remote-connection/store';
import { putRecordingBackupRestore } from '../recordings/backup-restore';
import { putWebSnapshotBackupRestore } from '../web-snapshots/backup-restore';
import { createWebSnapshotThumbnailEntry } from '../web-snapshots/media-entry';
import {
  sanitizeWebSnapshotPackageProvenance,
  readWebSnapshotPackageScreenshotBytes,
} from '../../../features/web-snapshot/provenance';
import { validateRetainedWebSnapshotScreenshot } from '../../../features/web-snapshot/screenshot-validation';
import {
  buildPhysicalDeleteOperation,
  completePhysicalDeleteOperation,
  readAssetFile,
} from '../assets';
import { isImageCaptureSource } from './image-snapshot';
import { readCompatibleImageReplicaPredecessorInTransaction } from './freeze';
import type { IDBPTransaction } from 'idb';
import type { AssetRef } from '../assets/contracts';
import { parseMediaLibraryEntry } from '../media-library/read-guards';
import { initDB } from '../infrastructure/indexed-db/core';
import type { DurableAssetLifecyclePermit } from '../infrastructure/mutation-barrier';
import { assertStandaloneMediaSourceReplaceable } from '../projects/source-admission';
import { recordingHistoryBinding } from '../recordings/history-snapshot-ref';
import { releaseMediaSource } from '../media-library/delete-cascade.sources';
import { runWithIndexedDbMutation } from '../infrastructure/indexed-db/mutation';
import { abortIndexedDbMutation } from '../infrastructure/indexed-db/transaction';
import {
  STORE_NAME,
  RECORDING_TELEMETRY_STORE,
  RECORDING_CURSOR_TRAJECTORIES_STORE,
  RECORDING_CURSOR_BLOCKS_STORE,
  RECORDING_EVENTS_STORE,
  NATIVE_TRANSFER_SESSIONS_STORE,
  RECORDING_RECOVERY_SESSIONS_STORE,
  ASSET_OPERATIONS_STORE,
  ASSET_RESIDENCY_STORE,
  VIDEO_PROJECTS_STORE,
  SCENARIO_ASSETS_STORE,
  SYNC_CAPTURE_STORE,
  SYNC_CONNECTION_STORE,
  MEDIA_LIBRARY_STORE,
  PROJECT_ASSETS_STORE,
  PROJECT_EXPORTS_STORE,
  ASSET_REFS_STORE,
  ASSET_OWNERS_STORE,
  IMAGE_WORKSPACES_STORE,
  VIDEO_WORKSPACES_STORE,
  VIDEO_REVIEW_IDENTITIES_STORE,
  VIDEO_WORKSPACE_DRAFTS_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
  THUMBNAILS_STORE,
  AGGREGATE_PRESENTATIONS_STORE,
  WEB_SNAPSHOTS_STORE,
} from '../infrastructure/indexed-db/core.stores';
import { fenceVideoReviewIdentity } from '../review-workspaces/identity';
import {
  publishPreparedMediaSourceInTransaction,
  publishPreparedMediaProjectChildInTransaction,
  replicaOriginalClaim,
} from '../media-library/source-publication';
import { createAggregatePresentationKey } from '../aggregate-presentations/contracts';
import { parseAssetRef, parseAssetOwner } from '../assets/guards';
import {
  parseProjectAssetEntry,
  parseProjectExportEntry,
  withProjectExportMimeType,
} from '../projects/read-guards';
import { MediaAssetDeletionBlockedError } from '../media-library/deletion-errors';
import { readAssetResidencyCopyInTransaction } from '../assets/residency';
import { assetResidencyCopyId } from '../assets/residency-records';
import {
  captureRootKey,
  type CapturedMediaRows,
  type SyncCaptureRootState,
  type SyncCaptureAppliedOperation,
} from './contracts';
import { parseCapturedMediaRows, parseSyncCaptureRecord } from './guards';
import { digestCapturedMediaRows, freezeMediaInTransaction } from './freeze';

type ReadTransaction = IDBPTransaction<unknown, string[], 'readonly' | 'readwrite'>;
type ApplyTransaction = IDBPTransaction<unknown, string[], 'readwrite'>;

export interface ApplyPreparedMediaReplicaInput {
  rows: CapturedMediaRows;
  requiresSourceReplacement?: true;
  operationId: string;
  sourceDigest: string;
  authorization?: SyncConnectionIdentity;
  connectionGeneration: number;
  spaceId: string;
  profileCreatedAt: number;
  expectedBasis: readonly string[];
  expectedLocalGeneration: number;
}

class MediaReplicaConflictError extends Error {
  constructor(
    readonly code: 'invalid-input' | 'profile-changed' | 'source-changed' | 'receipt-conflict'
  ) {
    super(`Prepared media application refused: ${code}.`);
    this.name = 'MediaReplicaConflictError';
  }
}

function preparedInput(input: ApplyPreparedMediaReplicaInput): ApplyPreparedMediaReplicaInput {
  const rows = parseCapturedMediaRows(input.rows);
  if (
    (input.authorization !== undefined && !parseSyncConnectionIdentity(input.authorization)) ||
    !rows ||
    (input.requiresSourceReplacement !== undefined && input.requiresSourceReplacement !== true) ||
    !input.operationId ||
    input.operationId.length > 256 ||
    !/^[a-f0-9]{64}$/u.test(input.sourceDigest) ||
    !Number.isSafeInteger(input.connectionGeneration) ||
    input.connectionGeneration < 1 ||
    !Number.isSafeInteger(input.expectedLocalGeneration) ||
    input.expectedLocalGeneration < 0 ||
    !input.spaceId ||
    !isCaptureReplicaPredecessor(input) ||
    rows.media.lifecycle?.storageClass !== 'library' ||
    ('projectAsset' in rows && rows.projectAsset.originMediaId)
  )
    throw new MediaReplicaConflictError('invalid-input');
  // Old ready journals can precede the portable reader that filled in the WebM default.
  if ('projectExport' in rows) rows.projectExport = withProjectExportMimeType(rows.projectExport);
  return structuredClone({ ...input, rows });
}

interface ReplicaIdentity {
  rootKey: string;
  stateKey: string;
  receiptKey: string;
  spaceId: string;
}

async function readReceipt(
  tx: ReadTransaction,
  input: ApplyPreparedMediaReplicaInput,
  identity: ReplicaIdentity
): Promise<number | null> {
  return readAppliedCaptureReceipt(
    tx,
    { ...identity, operationId: input.operationId, sourceDigest: input.sourceDigest },
    () => {
      throw new MediaReplicaConflictError('receipt-conflict');
    }
  );
}

async function assertNoSourceSidecars(tx: ApplyTransaction, mediaId: string): Promise<void> {
  for (const store of [
    IMAGE_WORKSPACES_STORE,
    VIDEO_WORKSPACES_STORE,
    VIDEO_WORKSPACE_DRAFTS_STORE,
    THUMBNAILS_STORE,
  ]) {
    if ((await tx.objectStore(store).get(mediaId)) !== undefined)
      throw new MediaReplicaConflictError('source-changed');
  }
  for (const kind of ['image', 'video-project', 'scenario'] as const) {
    const key = createAggregatePresentationKey({ id: mediaId, kind });
    if ((await tx.objectStore(AGGREGATE_PRESENTATIONS_STORE).get(key)) !== undefined)
      throw new MediaReplicaConflictError('source-changed');
  }
  if (
    (
      await tx
        .objectStore(VIDEO_WORKSPACE_HISTORY_STORE)
        .index('aggregateId')
        .getAllKeys(mediaId, 1)
    ).length
  )
    throw new MediaReplicaConflictError('source-changed');
}

async function assertUnclaimedIdentity(
  tx: ApplyTransaction,
  rows: CapturedMediaRows,
  identity: ReplicaIdentity,
  hasGraveyard = false
): Promise<void> {
  const childRows: [string, string][] =
    'recording' in rows
      ? [[STORE_NAME, rows.recording.id]]
      : 'projectAsset' in rows
        ? [[PROJECT_ASSETS_STORE, rows.projectAsset.id]]
        : 'projectExport' in rows
          ? [[PROJECT_EXPORTS_STORE, rows.projectExport.id]]
          : 'webSnapshot' in rows
            ? [[WEB_SNAPSHOTS_STORE, rows.webSnapshot.id]]
            : [];
  const identities: [string, string][] = [
    [SYNC_CAPTURE_STORE, identity.stateKey],
    [MEDIA_LIBRARY_STORE, rows.media.id],
    ...childRows,
  ];
  for (const [store, key] of identities) {
    if (store === SYNC_CAPTURE_STORE && hasGraveyard) continue;
    if ((await tx.objectStore(store).get(key)) !== undefined)
      throw new MediaReplicaConflictError('source-changed');
  }
  const ownerKeys =
    'projectExport' in rows
      ? [['project-export', rows.projectExport.id, 'body']]
      : 'webSnapshot' in rows
        ? [
            ['web-snapshot', rows.webSnapshot.id, 'package'],
            ['web-snapshot', rows.webSnapshot.id, 'screenshot'],
          ]
        : rows.media.source.kind === 'stored-asset'
          ? [['media-library', rows.media.id, 'source']]
          : [];
  for (const key of ownerKeys)
    if ((await tx.objectStore(ASSET_OWNERS_STORE).get(key)) !== undefined)
      throw new MediaReplicaConflictError('source-changed');
  if ('recording' in rows) {
    if (
      (await tx.objectStore(ASSET_OWNERS_STORE).get(['recording', rows.recording.id, 'body'])) !==
      undefined
    )
      throw new MediaReplicaConflictError('source-changed');
    for (const store of [RECORDING_TELEMETRY_STORE, RECORDING_RECOVERY_SESSIONS_STORE])
      if ((await tx.objectStore(store).get(rows.recording.id)) !== undefined)
        throw new MediaReplicaConflictError('source-changed');
  }
  await assertNoPendingNativeCapture(tx, identity.rootKey);
}

async function assertAbsentSource(
  tx: ApplyTransaction,
  input: ApplyPreparedMediaReplicaInput,
  identity: ReplicaIdentity,
  hasGraveyard = false
): Promise<void> {
  await assertUnclaimedIdentity(tx, input.rows, identity, hasGraveyard);
  await assertNoSourceSidecars(tx, input.rows.media.id);
  const ref = input.rows.ref;
  const currentRef: unknown = await tx.objectStore(ASSET_REFS_STORE).get(ref.assetId);
  if (currentRef !== undefined && JSON.stringify(parseAssetRef(currentRef)) !== JSON.stringify(ref))
    throw new MediaReplicaConflictError('source-changed');
  if ('screenshotRef' in input.rows)
    await assertSnapshotScreenshotRef(tx, input.rows.screenshotRef);
}

async function readMediaPredecessorState(
  tx: ReadTransaction,
  input: Pick<ApplyPreparedMediaReplicaInput, 'expectedLocalGeneration' | 'expectedBasis'>,
  identity: Pick<ReplicaIdentity, 'stateKey' | 'spaceId' | 'rootKey'>
): Promise<SyncCaptureRootState> {
  const state = parseSyncCaptureRecord(
    await tx.objectStore(SYNC_CAPTURE_STORE).get(identity.stateKey)
  );
  if (
    !state ||
    state.kind !== 'root-state' ||
    state.key !== identity.stateKey ||
    state.spaceId !== identity.spaceId ||
    state.rootKey !== identity.rootKey ||
    state.rootKind !== 'media' ||
    captureRootKey(identity.spaceId, 'media', state.rootId) !== identity.rootKey ||
    state.generation !== input.expectedLocalGeneration ||
    JSON.stringify(state.basis) !== JSON.stringify(input.expectedBasis)
  )
    throw new MediaReplicaConflictError('source-changed');
  await assertNoPendingNativeCapture(tx, identity.rootKey);
  return state;
}

function recordingStreams(rows: Extract<CapturedMediaRows, { recording: unknown }>): string {
  const { recording, telemetry } = rows;
  return JSON.stringify([
    recordingHistoryBinding(
      recording.id,
      telemetry?.cursorTrajectory,
      telemetry?.cursorTrajectorySnapshot
    ),
    recordingHistoryBinding(
      recording.id,
      telemetry?.recordingEvents,
      telemetry?.recordingEventsSnapshot
    ),
  ]);
}

function originalCreatedAt(rows: CapturedMediaRows) {
  if ('recording' in rows) return rows.recording.createdAt;
  if ('projectAsset' in rows) return rows.projectAsset.createdAt;
  if ('projectExport' in rows) return rows.projectExport.createdAt;
  return rows.media.createdAt;
}

function sameOriginalLifetime(previous: CapturedMediaRows, input: ApplyPreparedMediaReplicaInput) {
  return (
    !input.requiresSourceReplacement &&
    previous.media.createdAt === input.rows.media.createdAt &&
    originalCreatedAt(previous) === originalCreatedAt(input.rows) &&
    (!('projectExport' in previous) ||
      ('projectExport' in input.rows &&
        JSON.stringify({
          ...withProjectExportMimeType(previous.projectExport),
          filename: input.rows.projectExport.filename,
        }) === JSON.stringify(input.rows.projectExport)))
  );
}

async function assertExistingSource(
  tx: ApplyTransaction,
  input: ApplyPreparedMediaReplicaInput,
  identity: ReplicaIdentity
): Promise<CapturedMediaRows | null> {
  const state = await readMediaPredecessorState(tx, input, identity);
  if (state.deleted === true) {
    await assertAbsentSource(tx, input, identity, true);
    return null;
  }
  const previous = await freezeMediaInTransaction(tx, input.rows.media.id, {
    allowIndependentReview: true,
  });
  if (
    state.nativeDigest !== digestCapturedMediaRows(previous) ||
    previous.media.source.kind !== input.rows.media.source.kind ||
    (previous.media.source.kind !== 'stored-asset' &&
      JSON.stringify(previous.media.source) !== JSON.stringify(input.rows.media.source))
  )
    throw new MediaReplicaConflictError('source-changed');
  const streamsChanged =
    'recording' in previous &&
    'recording' in input.rows &&
    recordingStreams(previous) !== recordingStreams(input.rows);
  if (
    !sameOriginalLifetime(previous, input) ||
    streamsChanged ||
    previous.ref.assetId !== input.rows.ref.assetId
  )
    await assertStandaloneMediaSourceReplaceable(previous.media, tx);
  const ref: unknown = await tx.objectStore(ASSET_REFS_STORE).get(input.rows.ref.assetId);
  if (ref !== undefined && JSON.stringify(parseAssetRef(ref)) !== JSON.stringify(input.rows.ref))
    throw new MediaReplicaConflictError('source-changed');
  if ('screenshotRef' in input.rows)
    await assertSnapshotScreenshotRef(tx, input.rows.screenshotRef);
  return previous;
}

/** Adopt only an un-enrolled child retained by project sync, with its exact native file identity. */
async function readUnenrolledProjectExport(
  tx: ReadTransaction,
  input: {
    spaceId: string;
    profileCreatedAt: number;
    connectionGeneration: number;
    authorization?: SyncConnectionIdentity;
    mediaId: string;
    exportSource?: { projectId: string; createdAt: number; sha256: string };
  }
): Promise<AssetRef | null> {
  if (!input.exportSource || !input.mediaId.startsWith('export:')) return null;
  const id = input.mediaId.slice('export:'.length);
  const raw: unknown = await tx.objectStore(PROJECT_EXPORTS_STORE).get(id);
  if (raw === undefined) return null;
  const entry = parseProjectExportEntry(raw);
  const ref = entry
    ? parseAssetRef(await tx.objectStore(ASSET_REFS_STORE).get(entry.assetId))
    : null;
  if (
    !entry ||
    entry.id !== id ||
    entry.projectId !== input.exportSource.projectId ||
    !ref ||
    entry.size !== ref.size ||
    withProjectExportMimeType(entry).mimeType !== ref.mimeType
  )
    throw new MediaReplicaConflictError('source-changed');
  // No standalone basis exists yet. The project already owns this export and any attached Review.
  if (entry.createdAt !== input.exportSource.createdAt)
    throw new MediaAssetDeletionBlockedError('source-unavailable');
  const rootKey = captureRootKey(input.spaceId, 'media', input.mediaId);
  if (
    (await tx.objectStore(SYNC_CAPTURE_STORE).get(JSON.stringify(['root-state', rootKey]))) !==
      undefined ||
    (await tx.objectStore(MEDIA_LIBRARY_STORE).get(input.mediaId)) !== undefined
  )
    throw new MediaReplicaConflictError('source-changed');
  for (const raw of await tx.objectStore(SYNC_CAPTURE_STORE).index('rootKey').getAll(rootKey)) {
    const capture = parseSyncCaptureRecord(raw);
    if (!capture || (capture.kind === 'sync-operation' && capture.phase !== 'published'))
      throw new MediaReplicaConflictError('source-changed');
  }
  const owner = parseAssetOwner(
    await tx.objectStore(ASSET_OWNERS_STORE).get(['project-export', id, 'body'])
  );
  const copy = await readAssetResidencyCopyInTransaction(
    tx,
    assetResidencyCopyId({ kind: 'opfs', ref })
  );
  const connection = await checkSyncConnectionAdmission(tx, input, input.authorization ?? null);
  if (
    !owner ||
    owner.assetId !== ref.assetId ||
    owner.ownerKind !== 'project-export' ||
    owner.ownerId !== id ||
    owner.role !== 'body' ||
    !copy ||
    copy.target.kind !== 'opfs' ||
    !connection ||
    JSON.stringify(copy.target.ref) !== JSON.stringify(ref) ||
    JSON.stringify(copy.remote.binding) !== JSON.stringify(connection.binding) ||
    copy.remote.sha256 !== input.exportSource.sha256
  )
    throw new MediaReplicaConflictError('source-changed');
  return ref;
}

/** Read a candidate immutable original. The native commit must repeat predecessor admission. */
export async function loadMediaReplicaPredecessorRef(input: {
  spaceId: string;
  profileCreatedAt: number;
  connectionGeneration: number;
  mediaId: string;
  authorization?: SyncConnectionIdentity;
  exportSource?: { projectId: string; createdAt: number; sha256: string };
  expectedLocalGeneration: number;
  expectedBasis: readonly string[];
}): Promise<AssetRef | null> {
  const db = await initDB();
  const tx = db.transaction(
    [
      SYNC_CAPTURE_STORE,
      SYNC_CONNECTION_STORE,
      ASSET_RESIDENCY_STORE,
      MEDIA_LIBRARY_STORE,
      PROJECT_ASSETS_STORE,
      PROJECT_EXPORTS_STORE,
      WEB_SNAPSHOTS_STORE,
      ASSET_OWNERS_STORE,
      STORE_NAME,
      RECORDING_TELEMETRY_STORE,
      ASSET_REFS_STORE,
      IMAGE_WORKSPACES_STORE,
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      THUMBNAILS_STORE,
      AGGREGATE_PRESENTATIONS_STORE,
    ],
    'readonly'
  );
  const profile = parseSyncCaptureRecord(await tx.objectStore(SYNC_CAPTURE_STORE).get('profile'));
  if (
    !profile ||
    profile.kind !== 'profile' ||
    !profile.enabled ||
    profile.spaceId !== input.spaceId ||
    profile.createdAt !== input.profileCreatedAt ||
    profile.connectionGeneration !== input.connectionGeneration
  )
    throw new MediaReplicaConflictError('profile-changed');
  if (
    !Number.isSafeInteger(input.expectedLocalGeneration) ||
    input.expectedLocalGeneration < 0 ||
    input.expectedBasis.length !== (input.expectedLocalGeneration === 0 ? 0 : 1)
  )
    throw new MediaReplicaConflictError('invalid-input');
  if (input.expectedLocalGeneration === 0) {
    const retained = await readUnenrolledProjectExport(tx, input);
    await tx.done;
    return retained;
  }
  const rootKey = captureRootKey(input.spaceId, 'media', input.mediaId);
  const state = await readMediaPredecessorState(tx, input, {
    rootKey,
    stateKey: JSON.stringify(['root-state', rootKey]),
    spaceId: input.spaceId,
  });
  if (state.deleted) {
    await tx.done;
    return null;
  }
  const media = parseMediaLibraryEntry(
    await tx.objectStore(MEDIA_LIBRARY_STORE).get(input.mediaId)
  );
  if (!media) throw new MediaReplicaConflictError('source-changed');
  if (isImageCaptureSource(media)) {
    const previous = await readCompatibleImageReplicaPredecessorInTransaction(
      tx,
      input.mediaId,
      state
    );
    if (state.nativeDigest !== previous.digest)
      throw new MediaReplicaConflictError('source-changed');
    await tx.done;
    return structuredClone(previous.rows.originalRef ?? null);
  }
  if (
    !['project-asset', 'project-export', 'stored-asset', 'recording', 'web-snapshot'].includes(
      media.source.kind
    )
  ) {
    await tx.done;
    return null;
  }
  const previous = await freezeMediaInTransaction(tx, input.mediaId, {
    allowIndependentReview: true,
  });
  if (state.nativeDigest !== digestCapturedMediaRows(previous))
    throw new MediaReplicaConflictError('source-changed');
  await tx.done;
  return structuredClone(previous.ref);
}

/** Find Review dependencies, including private attachments and retained sequence sources. */
async function exportReviewIds(tx: ApplyTransaction, mediaId: string): Promise<Set<string>> {
  const mediaKey = rowReferenceKey('media', mediaId);
  const keys = new Set([mediaKey]);
  const assets: unknown[] = await tx
    .objectStore(PROJECT_ASSETS_STORE)
    .index(ROW_REFERENCE_INDEX)
    .getAll(mediaKey);
  for (const raw of assets) {
    const asset = parseProjectAssetEntry(raw);
    if (asset?.originMediaId === mediaId) keys.add(rowReferenceKey('project-asset', asset.id));
  }
  const index = tx.objectStore(VIDEO_WORKSPACES_STORE).index(ROW_REFERENCE_INDEX);
  const ids = new Set<string>();
  for (const key of keys) {
    const heads: unknown[] = await index.getAll(key);
    for (const head of heads) {
      if (!isRecord(head) || typeof head['aggregateId'] !== 'string')
        throw new MediaReplicaConflictError('source-changed');
      const id = head['aggregateId'];
      ids.add(id);
      // A private Review can itself be attached to a parent. Sets terminate cycles.
      if (id.startsWith('project-asset:'))
        keys.add(rowReferenceKey('project-asset', id.slice('project-asset:'.length)));
    }
  }
  return ids;
}

/** Never turn an uncaptured local edit into an accepted Review by renaming its original. */
async function acceptedExportReviews(tx: ApplyTransaction, spaceId: string, mediaId: string) {
  const states: SyncCaptureRootState[] = [];
  for (const id of await exportReviewIds(tx, mediaId)) {
    const key = captureRootKey(spaceId, 'video-review', id);
    const state = await readCaptureRootState(tx, key, undefined);
    if (!state?.nativeDigest) continue;
    const frozen = await freezeVideoReviewInTransaction(tx, id);
    if (state.nativeDigest === digestCapturedVideoReviewRows(frozen)) states.push(state);
  }
  return states;
}

async function publishReplica(
  tx: ApplyTransaction,
  input: ApplyPreparedMediaReplicaInput,
  identity: ReplicaIdentity,
  previous: CapturedMediaRows | null
): Promise<void> {
  const stores = {
    media: tx.objectStore(MEDIA_LIBRARY_STORE),
    refs: tx.objectStore(ASSET_REFS_STORE),
    owners: tx.objectStore(ASSET_OWNERS_STORE),
    projectAssets: tx.objectStore(PROJECT_ASSETS_STORE),
    projectExports: tx.objectStore(PROJECT_EXPORTS_STORE),
  };
  const native =
    previous?.ref.assetId === input.rows.ref.assetId && sameOriginalLifetime(previous, input)
      ? parseMediaLibraryEntry(await stores.media.get(input.rows.media.id))
      : null;
  const { rows } = input;
  let reviews: SyncCaptureRootState[] = [];
  if (native && previous && 'projectExport' in previous && 'projectExport' in rows) {
    // The prepared input is a private copy. Review hashes the original WebM field presence.
    const { filename } = rows.projectExport;
    rows.projectExport = { ...previous.projectExport, filename };
    if (previous.projectExport.filename !== filename)
      reviews = await acceptedExportReviews(tx, identity.spaceId, rows.media.id);
  }
  const prepared = {
    media: {
      ...rows.media,
      ...replicaOriginalClaim(native, rows.savedIndependently),
    },
    original: { ref: rows.ref },
    ...('projectAsset' in rows ? { projectAsset: rows.projectAsset } : {}),
    ...('projectExport' in rows ? { projectExport: rows.projectExport } : {}),
  };
  const createdAt = Date.now();
  const state: SyncCaptureRootState = {
    version: 1,
    kind: 'root-state',
    key: identity.stateKey,
    createdAt,
    spaceId: identity.spaceId,
    rootKind: 'media',
    rootId: rows.media.id,
    rootKey: identity.rootKey,
    generation: input.expectedLocalGeneration + 1,
    basis: [input.operationId],
    nativeDigest: digestCapturedMediaRows(rows),
  };
  const receipt: SyncCaptureAppliedOperation = {
    version: 1,
    kind: 'applied-operation',
    key: identity.receiptKey,
    createdAt,
    spaceId: identity.spaceId,
    rootKey: identity.rootKey,
    operationId: input.operationId,
    sourceDigest: input.sourceDigest,
    generation: input.expectedLocalGeneration + 1,
  };
  if (!parseSyncCaptureRecord(state) || !parseSyncCaptureRecord(receipt))
    throw new MediaReplicaConflictError('invalid-input');
  const restoresOriginal = previous
    ? previous.media.lifecycle?.trashedAt !== undefined
    : input.expectedLocalGeneration > 0;
  if (
    restoresOriginal &&
    rows.media.mimeType.startsWith('video/') &&
    rows.media.lifecycle?.trashedAt === undefined
  )
    await fenceVideoReviewIdentity(tx, 'original', rows.media.id);
  await publishPreparedMediaSourceInTransaction(prepared, stores);
  await publishPreparedMediaProjectChildInTransaction(prepared, stores);
  for (const review of reviews) {
    const frozen = await freezeVideoReviewInTransaction(tx, review.rootId);
    const nativeDigest = digestCapturedVideoReviewRows(frozen);
    if (review.nativeDigest !== nativeDigest)
      await tx.objectStore(SYNC_CAPTURE_STORE).put({ ...review, nativeDigest });
  }
  if ('webSnapshot' in rows)
    await putWebSnapshotBackupRestore({
      record: rows.webSnapshot,
      packageRef: rows.ref,
      screenshotRef: rows.screenshotRef,
      refStore: stores.refs,
      ownerStore: stores.owners,
      snapshotStore: tx.objectStore(WEB_SNAPSHOTS_STORE),
    });
  if ('recording' in rows) {
    await putRecordingBackupRestore({
      entry: rows.recording,
      ref: rows.ref,
      ownerStore: stores.owners,
      refStore: stores.refs,
      recordingStore: tx.objectStore(STORE_NAME),
      telemetryStore: tx.objectStore(RECORDING_TELEMETRY_STORE),
      ...(rows.telemetry ? { telemetry: rows.telemetry } : {}),
    });
    if (!rows.telemetry) await tx.objectStore(RECORDING_TELEMETRY_STORE).delete(rows.recording.id);
  }
  await tx.objectStore(SYNC_CAPTURE_STORE).put(state);
  await tx.objectStore(SYNC_CAPTURE_STORE).add(receipt);
}

/** Admit a verified original against its exact native predecessor; retain staged bytes until commit. */
export async function applyPreparedMediaReplica(
  input: ApplyPreparedMediaReplicaInput,
  lifecyclePermit?: DurableAssetLifecyclePermit,
  journalId?: string
): Promise<{ status: 'applied' | 'duplicate'; generation: number }> {
  const candidate = preparedInput(input);
  const cursorSnapshot =
    'recording' in candidate.rows ? candidate.rows.telemetry?.cursorTrajectorySnapshot : undefined;
  const cursorDescriptor =
    'recording' in candidate.rows ? candidate.rows.telemetry?.cursorTrajectory : undefined;
  const eventsSnapshot =
    'recording' in candidate.rows ? candidate.rows.telemetry?.recordingEventsSnapshot : undefined;
  const eventsDescriptor =
    'recording' in candidate.rows ? candidate.rows.telemetry?.recordingEvents : undefined;
  if (eventsDescriptor?.totalBlocks && !eventsSnapshot)
    throw new MediaReplicaConflictError('invalid-input');
  if (cursorDescriptor?.totalBlocks && !cursorSnapshot)
    throw new MediaReplicaConflictError('invalid-input');
  if ('webSnapshot' in candidate.rows || cursorSnapshot || eventsSnapshot) {
    const db = await initDB();
    const tx = db.transaction([SYNC_CAPTURE_STORE], 'readonly');
    const profile = await readReplicaProfile(tx, candidate);
    const rootKey = captureRootKey(profile.spaceId, 'media', candidate.rows.media.id);
    const generation = await readReceipt(tx, candidate, {
      rootKey,
      spaceId: profile.spaceId,
      stateKey: JSON.stringify(['root-state', rootKey]),
      receiptKey: JSON.stringify(['applied-operation', profile.spaceId, candidate.operationId]),
    });
    await tx.done;
    if (generation !== null) {
      if (journalId && cursorSnapshot) await retireJournalCursorTrajectoryStages(journalId);
      if (journalId && eventsSnapshot) await retireJournalRecordingEventStages(journalId);
      return { status: 'duplicate', generation };
    }
    if (!profile.enabled || profile.connectionGeneration !== candidate.connectionGeneration)
      throw new MediaReplicaConflictError('profile-changed');
  }
  const cursorStage =
    cursorSnapshot && cursorDescriptor
      ? await (async () => {
          if (!journalId || !('recording' in candidate.rows))
            throw new MediaReplicaConflictError('invalid-input');
          const file = await readAssetFile(cursorSnapshot.ref, 'cursor.bin');
          if (file.size !== cursorSnapshot.ref.size || file.type !== cursorSnapshot.ref.mimeType)
            throw new MediaReplicaConflictError('invalid-input');
          const privateIdentity = cursorTrajectoryStagingIdentity(journalId, {
            recordingId: candidate.rows.recording.id,
            trajectoryId: cursorDescriptor.trajectoryId,
          });
          return stageRecordingCursorTrajectoryStream({
            store: createRecordingCursorTrajectoryStore({
              database: initDB,
              mintGeneration: () => crypto.randomUUID(),
            }),
            identity: {
              ...privateIdentity,
              recordingId: privateIdentity.recordingId + ':' + crypto.randomUUID(),
            },
            sourceIdentity: { ...cursorSnapshot, descriptor: cursorDescriptor },
            source: {
              size: file.size,
              pipeTo: (target, signal) => file.stream().pipeTo(target, signal ? { signal } : {}),
            },
            stagingJournalId: journalId,
          });
        })()
      : null;
  let eventsStage: Awaited<ReturnType<typeof stageRecordingEventsStream>> | null = null;
  try {
    if (eventsSnapshot && eventsDescriptor && 'recording' in candidate.rows) {
      if (!journalId) throw new MediaReplicaConflictError('invalid-input');
      const file = await readAssetFile(eventsSnapshot.ref, 'events.bin');
      if (file.size !== eventsSnapshot.ref.size || file.type !== eventsSnapshot.ref.mimeType)
        throw new MediaReplicaConflictError('invalid-input');
      const privateIdentity = recordingEventsStagingIdentity(journalId, {
        recordingId: candidate.rows.recording.id,
        eventStreamId: eventsDescriptor.eventStreamId,
      });
      eventsStage = await stageRecordingEventsStream({
        store: createRecordingEventsStore({
          database: initDB,
          mintGeneration: () => crypto.randomUUID(),
        }),
        identity: {
          ...privateIdentity,
          recordingId: `${privateIdentity.recordingId}:${crypto.randomUUID()}`,
        },
        sourceIdentity: { ...eventsSnapshot, descriptor: eventsDescriptor },
        source: {
          size: file.size,
          pipeTo: (sink, signal) => file.stream().pipeTo(sink, signal ? { signal } : {}),
        },
        stagingJournalId: journalId,
      });
    }
  } catch (error) {
    if (journalId && cursorSnapshot) await retireJournalCursorTrajectoryStages(journalId);
    if (journalId && eventsSnapshot) await retireJournalRecordingEventStages(journalId);
    throw error;
  }
  const thumbnail =
    'webSnapshot' in candidate.rows ? await prepareSnapshotThumbnail(candidate.rows) : null;
  const operation = buildPhysicalDeleteOperation([]);
  let result: { status: 'applied' | 'duplicate'; generation: number };
  try {
    result = await runWithIndexedDbMutation(async (db) => {
      const tx = db.transaction(
        [
          STORE_NAME,
          RECORDING_TELEMETRY_STORE,
          RECORDING_CURSOR_TRAJECTORIES_STORE,
          RECORDING_CURSOR_BLOCKS_STORE,
          RECORDING_EVENTS_STORE,
          NATIVE_TRANSFER_SESSIONS_STORE,
          RECORDING_RECOVERY_SESSIONS_STORE,
          ASSET_OPERATIONS_STORE,
          ASSET_RESIDENCY_STORE,
          VIDEO_PROJECTS_STORE,
          SCENARIO_ASSETS_STORE,
          SYNC_CAPTURE_STORE,
          SYNC_CONNECTION_STORE,
          MEDIA_LIBRARY_STORE,
          PROJECT_ASSETS_STORE,
          PROJECT_EXPORTS_STORE,
          ASSET_REFS_STORE,
          ASSET_OWNERS_STORE,
          IMAGE_WORKSPACES_STORE,
          VIDEO_WORKSPACES_STORE,
          VIDEO_REVIEW_IDENTITIES_STORE,
          VIDEO_WORKSPACE_DRAFTS_STORE,
          VIDEO_WORKSPACE_HISTORY_STORE,
          THUMBNAILS_STORE,
          AGGREGATE_PRESENTATIONS_STORE,
          WEB_SNAPSHOTS_STORE,
        ],
        'readwrite'
      );
      try {
        const profile = await readReplicaProfile(tx, candidate);
        const rootKey = captureRootKey(profile.spaceId, 'media', candidate.rows.media.id);
        const identity: ReplicaIdentity = {
          rootKey,
          spaceId: profile.spaceId,
          stateKey: JSON.stringify(['root-state', rootKey]),
          receiptKey: JSON.stringify(['applied-operation', profile.spaceId, candidate.operationId]),
        };
        const duplicate = await readReceipt(tx, candidate, identity);
        if (duplicate !== null) {
          if (journalId && eventsSnapshot)
            await retireJournalRecordingEventStagesInTransaction(tx, journalId);
          if (journalId && cursorSnapshot)
            await retireJournalCursorTrajectoryStagesInTransaction(tx, journalId);
          await tx.done;
          return { status: 'duplicate' as const, generation: duplicate };
        }
        if (candidate.authorization !== undefined)
          await checkSyncConnectionAdmission(tx, candidate, candidate.authorization);
        if (!profile.enabled || profile.connectionGeneration !== candidate.connectionGeneration)
          throw new MediaReplicaConflictError('profile-changed');
        if (
          await readCheckpointInTransaction(tx, candidate, {
            rootKind: 'media',
            rootId: candidate.rows.media.id,
          })
        )
          throw new MediaReplicaConflictError('source-changed');
        let previous: CapturedMediaRows | null = null;
        if (candidate.expectedLocalGeneration === 0) {
          const retained =
            'projectExport' in candidate.rows && candidate.rows.ref.sha256 !== null
              ? await readUnenrolledProjectExport(tx, {
                  ...candidate,
                  mediaId: candidate.rows.media.id,
                  exportSource: {
                    projectId: candidate.rows.projectExport.projectId,
                    createdAt: candidate.rows.projectExport.createdAt,
                    sha256: candidate.rows.ref.sha256,
                  },
                })
              : null;
          if (retained) {
            if (JSON.stringify(retained) !== JSON.stringify(candidate.rows.ref))
              throw new MediaReplicaConflictError('source-changed');
          } else await assertAbsentSource(tx, candidate, identity);
        } else {
          previous = await assertExistingSource(tx, candidate, identity);
          if (
            previous &&
            (previous.ref.assetId !== candidate.rows.ref.assetId ||
              ('screenshotRef' in previous &&
                'screenshotRef' in candidate.rows &&
                previous.screenshotRef.assetId !== candidate.rows.screenshotRef.assetId) ||
              ('recording' in previous &&
                'recording' in candidate.rows &&
                previous.telemetry?.cursorTrajectorySnapshot?.ref.assetId !==
                  candidate.rows.telemetry?.cursorTrajectorySnapshot?.ref.assetId) ||
              ('recording' in previous &&
                'recording' in candidate.rows &&
                previous.telemetry?.recordingEventsSnapshot?.ref.assetId !==
                  candidate.rows.telemetry?.recordingEventsSnapshot?.ref.assetId))
          )
            await releaseMediaSource(tx, previous.media, operation, {
              retainRecordingRecovery: true,
            });
        }
        await publishReplica(tx, candidate, identity, previous);
        if (cursorStage && cursorDescriptor && cursorSnapshot && 'recording' in candidate.rows) {
          await retireRecordingCursorTrajectoriesInTransaction(tx, candidate.rows.recording.id);
          const published = await publishStagedCursorTrajectoryInTransaction({
            tx,
            stagingWriter: cursorStage,
            recordingId: candidate.rows.recording.id,
            descriptor: cursorDescriptor,
            mintGeneration: () => crypto.randomUUID(),
          });
          await linkCursorTrajectorySnapshotInTransaction(
            tx,
            published,
            cursorSnapshot.ref.assetId
          );
        }
        if (eventsStage && eventsDescriptor && eventsSnapshot && 'recording' in candidate.rows) {
          await retireRecordingEventSourcesInTransaction(tx, candidate.rows.recording.id);
          const published = await publishStagedRecordingEventsInTransaction({
            tx,
            stagingWriter: eventsStage,
            recordingId: candidate.rows.recording.id,
            descriptor: eventsDescriptor,
            mintGeneration: () => crypto.randomUUID(),
          });
          await linkRecordingEventsSnapshotInTransaction(tx, published, eventsSnapshot.ref.assetId);
        }
        if (journalId && eventsSnapshot)
          await retireJournalRecordingEventStagesInTransaction(tx, journalId);
        if (journalId && cursorSnapshot)
          await retireJournalCursorTrajectoryStagesInTransaction(tx, journalId);
        if (thumbnail) await tx.objectStore(THUMBNAILS_STORE).put(thumbnail);
        if (operation.assetIds.length) await tx.objectStore(ASSET_OPERATIONS_STORE).put(operation);
        await tx.done;
        return { status: 'applied' as const, generation: candidate.expectedLocalGeneration + 1 };
      } catch (error) {
        return abortIndexedDbMutation(tx, error);
      }
    });
  } catch (error) {
    if (journalId && (cursorSnapshot || eventsSnapshot)) {
      try {
        if (cursorSnapshot) await retireJournalCursorTrajectoryStages(journalId);
        if (eventsSnapshot) await retireJournalRecordingEventStages(journalId);
      } catch (cleanup) {
        throw new AggregateError(
          [error, cleanup],
          'Replica cursor publication and cleanup failed.',
          { cause: cleanup }
        );
      }
    }
    throw error;
  }
  if (operation.assetIds.length) await completePhysicalDeleteOperation(operation, lifecyclePermit);
  return result;
}

async function assertSnapshotScreenshotRef(tx: ReadTransaction, ref: AssetRef): Promise<void> {
  const current: unknown = await tx.objectStore(ASSET_REFS_STORE).get(ref.assetId);
  if (current !== undefined && JSON.stringify(parseAssetRef(current)) !== JSON.stringify(ref))
    throw new MediaReplicaConflictError('source-changed');
}

async function prepareSnapshotThumbnail(
  rows: Extract<CapturedMediaRows, { webSnapshot: unknown }>
) {
  const file = await readAssetFile(rows.ref, rows.media.filename);
  const screenshot = await readAssetFile(rows.screenshotRef, `${rows.media.id}-screenshot`);
  if (
    file.size !== rows.ref.size ||
    file.type !== rows.ref.mimeType ||
    screenshot.size !== rows.screenshotRef.size ||
    screenshot.type !== rows.screenshotRef.mimeType
  )
    throw new MediaReplicaConflictError('invalid-input');
  const checked = await sanitizeWebSnapshotPackageProvenance(file, rows.webSnapshot.manifest, {
    includeSourceMetadata: true,
    requireManifestMatch: true,
  });
  if (checked.changed) throw new MediaReplicaConflictError('invalid-input');
  await validateRetainedWebSnapshotScreenshot({
    screenshotBlob: screenshot,
    packageBytes: await readWebSnapshotPackageScreenshotBytes(file, rows.webSnapshot.manifest),
  });
  return createWebSnapshotThumbnailEntry({
    assetId: rows.media.id,
    createdAt: rows.webSnapshot.createdAt,
    updatedAt: rows.webSnapshot.updatedAt,
    screenshotBlob: screenshot,
  });
}

async function assertNoPendingNativeCapture(tx: ReadTransaction, rootKey: string): Promise<void> {
  const records: unknown[] = await tx
    .objectStore(SYNC_CAPTURE_STORE)
    .index('rootKey')
    .getAll(rootKey);
  for (const raw of records) {
    const record = parseSyncCaptureRecord(raw);
    if (!record || (record.kind === 'sync-operation' && record.phase !== 'published'))
      throw new MediaReplicaConflictError('source-changed');
  }
}

async function readReplicaProfile(tx: ReadTransaction, input: ApplyPreparedMediaReplicaInput) {
  const profile = parseSyncCaptureRecord(await tx.objectStore(SYNC_CAPTURE_STORE).get('profile'));
  if (
    !profile ||
    profile.kind !== 'profile' ||
    profile.spaceId !== input.spaceId ||
    profile.createdAt !== input.profileCreatedAt
  )
    throw new MediaReplicaConflictError('profile-changed');
  return profile;
}
