import { z } from 'zod';
import {
  localPreparationSchema,
  sizeMp4Profile,
  sizeProbeSchema,
  managedMp4Profile,
  isolatedRenderProfile,
  prepareRenderSchema,
  renderReceiptSchema,
} from '@sniptale/runtime-contracts/video/render-jobs';
import { createRecordingMediaId } from '../../../features/media-hub/media-id';
import { sameReviewValue } from '../../../features/video/review/history-value';
import { sameReviewVideoContainer } from '../../../features/video/review/source-identity';
import {
  discardPreparedAsset,
  parseAssetOwner,
  parseAssetRef,
  readAssetFile,
  releaseAssetReadyProtection,
  settleAssetWritingMarkers,
  type AssetRef,
  type PreparedAssetObject,
} from '../assets';
import { isAssetObjectName } from '../assets/guards';
import { hashResidencyBlob } from '../assets/opfs-residency';
import { runWithAssetResourceRead } from '../assets/resource-sessions';
import {
  ASSET_OWNERS_STORE,
  ASSET_REFS_STORE,
  initDB,
  MEDIA_LIBRARY_STORE,
  RECORDING_TELEMETRY_STORE,
  STATE_MANAGER_STORE,
  STORE_NAME,
  VIDEO_REVIEW_IDENTITIES_STORE,
  VIDEO_WORKSPACES_STORE,
  VIDEO_WORKSPACE_DRAFTS_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
  type IndexedDbWriteTransaction,
} from '../infrastructure/indexed-db/core';
import { runWithIndexedDbMutation } from '../infrastructure/indexed-db/mutation';
import {
  abortIndexedDbMutation,
  readUntilIndexedDbTransactionEnds,
} from '../infrastructure/indexed-db/transaction';
import { browserStorage } from '../infrastructure/browser-storage';
import {
  runWithDurableAssetLifecycleLock,
  runWithAtomicPersistenceMutationPermit,
} from '../infrastructure/mutation-barrier';
import { parseMediaLibraryEntry } from '../media-library/read-guards';
import { readVideoReviewIdentity } from '../review-workspaces/identity';
import { matchesSequenceMedia } from '../review-workspaces/sequence-sources';
import {
  inspectStoredWorkspace,
  readWorkspaceStorageWithInspection,
} from '../review-workspaces/storage';
import { RECORDING_ASSET_OWNER_KIND, RECORDING_ASSET_ROLE } from './asset-publication';
import type { SaveRecordingBatchInput } from './batch';
import { parseRecordingEntry } from './index.guards';
import { createStrictRecordingTransaction } from './recovery/transaction';

const renderPublication = {
  policyStateId: 'native-render-job',
  consent: {
    policyStateId: 'native-render-consent',
    desktop: 'sniptale.nativeApp.renderGeneration',
    server: 'sniptale.renderServer.renderGeneration',
  },
} as const;

const domain = renderPublication.policyStateId;
type Slot = 'pending' | 'server';
function slotFor(job: { prepare: DesktopJob['prepare'] }): Slot {
  const { profileId } = job.prepare.plan;
  return profileId === isolatedRenderProfile.id ||
    profileId === managedMp4Profile.id ||
    profileId === sizeMp4Profile.id
    ? 'server'
    : 'pending';
}
const maxBytes = 16 * 1024 * 1024;
const identity = z.string().min(1).max(256);
const assetId = identity.refine(isAssetObjectName);
const uuid = z.uuidv4().lowercase();

const claim = z.strictObject({
  consentGeneration: uuid,
  owner: z.string().min(1).max(1024),
  prepare: prepareRenderSchema,
  bitrate: sizeProbeSchema.shape.bitrate.exactOptional(),
  aggregateId: identity,
  mediaId: identity,
  sourceAssetId: assetId,
  outputId: uuid,
});

const changes = z.strictObject({
  stage: z.enum([
    'preparing',
    'running',
    'ready',
    'published',
    'acknowledged',
    'cancelled',
    'expired',
    'failed',
  ]),
  jobId: uuid.exactOptional(),
  sequence: z.int().min(-1),
  progress: z.int().min(0).max(1000),
  receipt: renderReceiptSchema.exactOptional(),
  expiresAt: z.int().positive().exactOptional(),
});
const patchSchema = changes.partial();
const jobSchema = z.strictObject({
  ...claim.shape,
  ...changes.shape,
  originalGeneration: z.string().min(1).max(200).nullable(),
  projectRestore: uuid.nullable(),
  createdAt: z.int().nonnegative(),
  outputAssetId: assetId.exactOptional(),
});

/** One durable Desktop operation. Transport credentials never enter this record. */
export type DesktopJob = z.infer<typeof jobSchema>;
type DesktopClaim = z.infer<typeof claim>;
type DesktopUpdate = Partial<Pick<DesktopJob, keyof typeof changes.shape>>;
type Database = Awaited<ReturnType<typeof initDB>>;
type Transaction = ReturnType<Database['transaction']>;
type SaveBatch = (inputs: readonly SaveRecordingBatchInput[]) => Promise<void>;

function requireCurrent(condition: unknown): asserts condition {
  if (!condition) throw new Error('stale');
}

function validJob(job: DesktopJob) {
  const { snapshot, plan } = job.prepare;
  const { stage, receipt } = job;
  const server = slotFor(job) === 'server';
  if (
    (plan.profileId === sizeMp4Profile.id) !== (job.bitrate !== undefined) ||
    (server ? !localPreparationSchema.safeParse(job.prepare).success : plan.profileId !== 'avc-mf')
  )
    return false;
  const webm = plan.profileId === isolatedRenderProfile.id;
  const saved = stage === 'published' || stage === 'acknowledged';
  if (
    snapshot.resources.length !== 1 ||
    snapshot.resources[0]!.bytes + snapshot.recipe.bytes > maxBytes ||
    createRecordingMediaId(job.outputId) === job.mediaId ||
    saved !== !!job.outputAssetId ||
    job.sourceAssetId === job.outputAssetId ||
    ((stage === 'ready' || saved) && (!receipt || job.progress !== 1000 || job.sequence < 0)) ||
    ((stage === 'running' || receipt || job.sequence >= 0) && !job.jobId)
  )
    return false;
  return (
    !receipt ||
    (receipt.bytes <= maxBytes &&
      receipt.width === plan.width &&
      receipt.height === plan.height &&
      receipt.durationUs === plan.durationUs &&
      receipt.container === (webm ? 'webm' : 'mp4') &&
      receipt.video === (webm ? 'vp9' : 'avc') &&
      receipt.audio === (webm ? 'opus' : 'aac') &&
      receipt.videoReencoded &&
      receipt.audioReencoded === (!server || webm))
  );
}

const recordSchema = z.strictObject({
  domain: z.literal(domain),
  key: z.enum(['pending', 'server']),
  updatedAtEpochMs: z.int().nonnegative(),
  version: z.literal(1),
  value: jobSchema.refine(validJob),
});

const outputStores = [
  STATE_MANAGER_STORE,
  VIDEO_REVIEW_IDENTITIES_STORE,
  MEDIA_LIBRARY_STORE,
  STORE_NAME,
  ASSET_REFS_STORE,
  ASSET_OWNERS_STORE,
];
const sourceStores = [
  ...outputStores,
  RECORDING_TELEMETRY_STORE,
  VIDEO_WORKSPACES_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
  VIDEO_WORKSPACE_DRAFTS_STORE,
];

function parseJob(raw: unknown, key: Slot): DesktopJob | null {
  if (raw === undefined) return null;
  const record = recordSchema.safeParse(raw);
  requireCurrent(record.success && record.data.key === key && slotFor(record.data.value) === key);
  return record.data.value;
}

async function currentJob(
  tx: Transaction,
  expected?: DesktopJob,
  key: Slot = expected ? slotFor(expected) : 'pending'
) {
  const job = parseJob(await tx.objectStore(STATE_MANAGER_STORE).get([domain, key]), key);
  if (expected) requireCurrent(job && sameReviewValue(job, expected));
  return job;
}

async function putJob(tx: IndexedDbWriteTransaction, value: DesktopJob) {
  const row = recordSchema.safeParse({
    domain,
    key: slotFor(value),
    version: 1,
    updatedAtEpochMs: Date.now(),
    value,
  });
  requireCurrent(row.success);
  await tx.objectStore(STATE_MANAGER_STORE).put(row.data);
  return row.data.value;
}

function abortOnWithdrawal(tx: IndexedDbWriteTransaction, signal: AbortSignal) {
  signal.throwIfAborted();
  const abort = () => {
    try {
      tx.abort();
    } catch {
      // A completed transaction already has a durable disposition.
    }
  };
  signal.addEventListener('abort', abort, { once: true });
  const detach = () => signal.removeEventListener('abort', abort);
  void tx.done.then(detach, detach);
}

function mutateJob<T>(
  stores: string[],
  signal: AbortSignal | undefined,
  mutate: (tx: IndexedDbWriteTransaction) => Promise<T>
): Promise<T> {
  return runWithIndexedDbMutation(async (db) => {
    const tx = createStrictRecordingTransaction(db, stores);
    try {
      if (signal) abortOnWithdrawal(tx, signal);
      const result = await mutate(tx);
      await tx.done;
      return result;
    } catch (error) {
      return abortIndexedDbMutation(tx, error);
    }
  });
}

function consentKey(server: boolean) {
  return server ? renderPublication.consent.server : renderPublication.consent.desktop;
}

/** An independent local generation invalidates a claim even if IndexedDB deletion fails. */
export function beginDesktopConsent(signal: AbortSignal, server = false) {
  const generationKey = consentKey(server);
  return runWithAtomicPersistenceMutationPermit(async (permit) => {
    signal.throwIfAborted();
    const generation = crypto.randomUUID();
    await browserStorage.local.set({ [generationKey]: generation }, permit);
    signal.throwIfAborted();
    return generation;
  });
}

export function invalidateDesktopConsent(server = false) {
  const generationKey = consentKey(server);
  return runWithAtomicPersistenceMutationPermit((permit) =>
    browserStorage.local.remove(generationKey, permit)
  );
}

export async function hasDesktopConsent(job: DesktopJob): Promise<boolean> {
  const generationKey = consentKey(slotFor(job) === 'server');
  const data = await browserStorage.local.get(generationKey);
  return data[generationKey] === job.consentGeneration;
}

/** Read-only recovery is also available before an editor is open. */
export async function readDesktopJob(server = false): Promise<DesktopJob | null> {
  const key = server ? 'server' : 'pending';
  const db = await initDB();
  return parseJob(await db.get(STATE_MANAGER_STORE, [domain, key]), key);
}

async function readRecording(
  tx: Transaction,
  mediaId: string,
  expectedAssetId: string,
  expected: { bytes: number; sha256: string },
  mimeType: 'video/webm' | 'video/mp4' = 'video/mp4'
) {
  const media = parseMediaLibraryEntry(await tx.objectStore(MEDIA_LIBRARY_STORE).get(mediaId));
  requireCurrent(
    media &&
      media.id === mediaId &&
      media.source.kind === 'recording' &&
      createRecordingMediaId(media.source.recordingId) === mediaId &&
      media.lifecycle?.trashedAt === undefined &&
      media.size === expected.bytes &&
      sameReviewVideoContainer(media.mimeType, mimeType)
  );
  const id = media.source.recordingId;
  const recording = parseRecordingEntry(await tx.objectStore(STORE_NAME).get(id));
  const owner = parseAssetOwner(
    await tx
      .objectStore(ASSET_OWNERS_STORE)
      .get([RECORDING_ASSET_OWNER_KIND, id, RECORDING_ASSET_ROLE])
  );
  const ref = parseAssetRef(await tx.objectStore(ASSET_REFS_STORE).get(expectedAssetId));
  requireCurrent(
    recording &&
      recording.id === id &&
      recording.lifecycle?.trashedAt === undefined &&
      recording.createdAt === media.createdAt &&
      recording.assetId === expectedAssetId &&
      recording.size === expected.bytes &&
      sameReviewVideoContainer(recording.mimeType, mimeType) &&
      owner?.assetId === expectedAssetId &&
      owner.ownerId === id &&
      owner.ownerKind === RECORDING_ASSET_OWNER_KIND &&
      owner.role === RECORDING_ASSET_ROLE &&
      ref?.assetId === expectedAssetId &&
      ref.size === expected.bytes &&
      sameReviewVideoContainer(ref.mimeType, mimeType) &&
      (ref.sha256 === null || ref.sha256 === expected.sha256)
  );
  return { media, recording, ref };
}

async function readSource(tx: Transaction, job: DesktopJob, purpose: 'start' | 'publish') {
  const { snapshot } = job.prepare;
  requireCurrent(
    (await readVideoReviewIdentity(tx, 'original', job.mediaId)) === job.originalGeneration &&
      (await readVideoReviewIdentity(tx, 'restored-project', job.aggregateId)) ===
        job.projectRestore
  );
  const { storage, inspected } = await readWorkspaceStorageWithInspection(
    tx,
    job.aggregateId,
    'retained'
  );
  const { workspace, document } = inspected ?? inspectStoredWorkspace(storage);
  const source = document?.sequence?.sources[0];
  const { media, recording, ref } = await readRecording(
    tx,
    job.mediaId,
    job.sourceAssetId,
    snapshot.resources[0]!
  );
  requireCurrent(
    workspace &&
      workspace.aggregateId === job.aggregateId &&
      workspace.generation === snapshot.generation &&
      workspace.revision >= snapshot.revision &&
      workspace.sourceAssetId === job.sourceAssetId &&
      (workspace.sourceMediaId ?? workspace.aggregateId) === job.mediaId &&
      (workspace.formatVersion === 5 || (purpose === 'publish' && workspace.formatVersion === 7)) &&
      workspace.project &&
      workspace.project.lifecycle.trashedAt === undefined &&
      !media.recordingGroup &&
      !recording.recordingGroup &&
      !media.recordingMetadata &&
      !recording.recordingMetadata &&
      (await tx.objectStore(RECORDING_TELEMETRY_STORE).get(recording.id)) === undefined
  );
  // Desktop renders the accepted snapshot. Later edits must not replace it or block delivery.
  if (purpose === 'start') {
    requireCurrent(
      workspace.revision === snapshot.revision &&
        (await tx.objectStore(VIDEO_WORKSPACE_DRAFTS_STORE).get(job.aggregateId)) === undefined &&
        document?.sequence?.sources.length === 1 &&
        source &&
        matchesSequenceMedia(source, media, ref)
    );
  }
  return ref;
}

/** Competing writers share only an exact retransmission of the accepted request. */
export async function claimDesktopJob(
  input: DesktopClaim,
  signal: AbortSignal
): Promise<DesktopJob> {
  const request = claim.parse(input);
  return mutateJob(sourceStores, signal, async (tx) => {
    const existing = await currentJob(tx, undefined, slotFor(request));
    if (existing) {
      requireCurrent(sameReviewValue(z.object(claim.shape).parse(existing), request));
      if (!existing.outputAssetId) await readSource(tx, existing, 'start');
      return existing;
    }
    const job = jobSchema.refine(validJob).parse({
      ...request,
      originalGeneration: await readVideoReviewIdentity(tx, 'original', request.mediaId),
      projectRestore: await readVideoReviewIdentity(tx, 'restored-project', request.aggregateId),
      createdAt: Date.now(),
      sequence: -1,
      progress: 0,
      stage: 'preparing',
    });
    await readSource(tx, job, 'start');
    return putJob(tx, job);
  });
}

async function currentSource(job: DesktopJob, signal: AbortSignal, purpose: 'start' | 'publish') {
  signal.throwIfAborted();
  const db = await initDB();
  const tx = db.transaction(sourceStores, 'readonly');
  return readUntilIndexedDbTransactionEnds(tx, async () => {
    await currentJob(tx, job);
    return readSource(tx, job, purpose);
  });
}

/** Re-admit both lifetimes before resuming the immutable upload. */
export async function checkDesktopSource(job: DesktopJob, signal: AbortSignal): Promise<void> {
  await currentSource(job, signal, 'start');
  signal.throwIfAborted();
}

/** Compare the whole previous record so a delayed callback cannot adopt another claim. */
export async function updateDesktopJob(
  job: DesktopJob,
  patch: DesktopUpdate,
  signal: AbortSignal
): Promise<DesktopJob> {
  const next = jobSchema.parse({ ...job, ...patchSchema.parse(patch) });
  if (next.stage === 'failed' || next.stage === 'cancelled' || next.stage === 'expired') {
    next.progress = Math.max(job.progress, next.progress);
  }
  requireCurrent(
    next.stage !== 'published' &&
      (next.stage === 'acknowledged' ? job.stage === 'published' : !job.outputAssetId) &&
      next.sequence >= job.sequence &&
      next.progress >= job.progress &&
      (!job.jobId || next.jobId === job.jobId) &&
      (!job.receipt || sameReviewValue(job.receipt, next.receipt))
  );
  return mutateJob([STATE_MANAGER_STORE], signal, async (tx) => {
    await currentJob(tx, job);
    return putJob(tx, next);
  });
}

/** A withdrawal without an expected record also erases an unreadable pending claim. */
export async function revokeDesktopJob(job?: DesktopJob, server = false): Promise<void> {
  const key = job ? slotFor(job) : server ? 'server' : 'pending';
  await mutateJob([STATE_MANAGER_STORE], undefined, async (tx) => {
    if (job) await currentJob(tx, job);
    await tx.objectStore(STATE_MANAGER_STORE).delete([domain, key]);
  });
}

async function verifyFile(
  ref: AssetRef,
  expected: { bytes: number; sha256: string },
  signal: AbortSignal
) {
  signal.throwIfAborted();
  requireCurrent(ref.size === expected.bytes && ref.size <= maxBytes);
  const file = await readAssetFile(
    ref,
    ref.mimeType === 'video/webm' ? 'render.webm' : 'render.mp4'
  );
  const hash = await hashResidencyBlob(file, () => signal.throwIfAborted());
  if (file.size !== expected.bytes || hash !== expected.sha256) throw new Error('integrity');
}

async function saveResult(
  job: DesktopJob,
  prepared: PreparedAssetObject,
  signal: AbortSignal,
  save: SaveBatch
): Promise<DesktopJob> {
  const receipt = job.receipt;
  const ref = parseAssetRef(prepared.ref);
  requireCurrent(
    job.stage === 'ready' &&
      receipt &&
      ref &&
      ref.mimeType === 'video/' + receipt.container &&
      (ref.sha256 === null || ref.sha256 === receipt.sha256) &&
      isAssetObjectName(ref.assetId) &&
      ref.assetId !== job.sourceAssetId
  );
  const source = await currentSource(job, signal, 'publish');
  await verifyFile(source, job.prepare.snapshot.resources[0]!, signal);
  await verifyFile(ref, receipt, signal);
  const output = { ...ref, sha256: receipt.sha256 };
  const published: DesktopJob = { ...job, outputAssetId: output.assetId, stage: 'published' };
  await runWithDurableAssetLifecycleLock(async () => {
    signal.throwIfAborted();
    await save([
      {
        id: job.outputId,
        createdAt: job.createdAt,
        filename: 'Sniptale-' + job.outputId + '.' + receipt.container,
        preparedAsset: { ref: output },
        mediaMetadata: {
          kind: 'video',
          width: receipt.width,
          height: receipt.height,
          duration: receipt.durationUs / 1_000_000,
        },
        desktopPublication: {
          publicationId: job.prepare.key,
          provider: slotFor(job) === 'server' ? 'server' : 'desktop',
          ...(slotFor(job) === 'server' && receipt.container === 'mp4'
            ? { mp4: true as const }
            : {}),
          async markPublished(tx, entry, asset) {
            abortOnWithdrawal(tx, signal);
            requireCurrent(
              entry.id === job.outputId &&
                entry.createdAt === job.createdAt &&
                sameReviewValue(asset, output)
            );
            await currentJob(tx, job);
            requireCurrent(sameReviewValue(await readSource(tx, job, 'publish'), source));
            const id = createRecordingMediaId(job.outputId);
            requireCurrent((await readVideoReviewIdentity(tx, 'original', id)) === null);
            await putJob(tx, published);
          },
        },
      },
    ]);
  });
  return published;
}

async function releaseStaging(id: string, published: boolean) {
  try {
    if (!published) {
      // A notification or the caller can fail after commit. Never discard an adopted object.
      const db = await initDB();
      published = await runWithDurableAssetLifecycleLock(async () => {
        if ((await db.get(ASSET_REFS_STORE, id)) !== undefined) return true;
        await discardPreparedAsset(id);
        return false;
      });
    }
  } finally {
    // When storage is unavailable, the writing marker lets normal recovery settle ownership.
    await releaseAssetReadyProtection([id]);
  }
  if (published) await settleAssetWritingMarkers([id]);
}

/** Revalidate the staged delivery and own its cleanup, including post-commit failures. */
export async function publishDesktopResult(
  job: DesktopJob,
  prepared: PreparedAssetObject,
  signal: AbortSignal,
  save: SaveBatch
): Promise<DesktopJob> {
  const id = prepared.ref.assetId;
  let published = false;
  try {
    const result = await runWithAssetResourceRead(() => saveResult(job, prepared, signal, save));
    published = true;
    return result;
  } finally {
    await releaseStaging(id, published);
  }
}

async function readPublished<T>(
  db: Database,
  job: DesktopJob,
  accepted: (ref: AssetRef) => T
): Promise<T> {
  const tx = db.transaction(outputStores, 'readonly');
  return readUntilIndexedDbTransactionEnds(tx, async () => {
    await currentJob(tx, job);
    requireCurrent(job.receipt && job.outputAssetId);
    const id = createRecordingMediaId(job.outputId);
    const { media, recording, ref } = await readRecording(
      tx,
      id,
      job.outputAssetId,
      job.receipt,
      job.receipt.container === 'webm' ? 'video/webm' : 'video/mp4'
    );
    requireCurrent(
      recording.createdAt === job.createdAt &&
        recording.lifecycle?.storageClass === 'library' &&
        media.lifecycle?.storageClass === 'library' &&
        media.savedIndependently !== false &&
        media.kind === 'video' &&
        ref.sha256 === job.receipt.sha256 &&
        (await readVideoReviewIdentity(tx, 'original', id)) === null
    );
    return accepted(ref);
  });
}

/** Hand off one ACK or RELEASE while the final read still excludes deletion and replacement. */
export async function dispatchPublishedCommand<T>(
  job: DesktopJob,
  signal: AbortSignal,
  send: () => Promise<T>
): Promise<T> {
  const { response } = await runWithAssetResourceRead(async () => {
    signal.throwIfAborted();
    requireCurrent((job.stage === 'published' || job.stage === 'acknowledged') && job.receipt);
    const db = await initDB();
    const file = await readPublished(db, job, (ref) => ref);
    await verifyFile(file, job.receipt, signal);
    return readPublished(db, job, (ref) => {
      requireCurrent(sameReviewValue(ref, file));
      signal.throwIfAborted();
      const response = send();
      // Observe an early rejection but do not retain the read transaction for a host reply.
      void response.catch(() => undefined);
      return { response };
    });
  });
  return response;
}
