import { parseRecordingRecoverySource, type RecordingRecoverySource } from './recovery/publication';
import { parseRecordingMetadata } from '../../../features/media-hub/recording-metadata';
import type { VideoPostRecordResult } from '@sniptale/runtime-contracts/video/types/types';
import type { LibraryStorageClass } from '../library-lifecycle/contracts';
import { createLibraryLifecycle } from '../library-lifecycle/contracts';
import {
  assertAssetWriteAdmission,
  discardPreparedAsset,
  createAssetPublicationJournal,
  publishReadyJournalWithRetry,
  releaseAssetReadyProtection,
  writeBlobToAsset,
  type PreparedAssetObject,
} from '../assets';
import type { StoredRecordingEntry } from './contracts';
import {
  parseRecordingGroupMember,
  type RecordingGroupMember,
} from '../../../features/media-hub/recording-groups';
import {
  publishDesktopRecording,
  publishRecordingAssetJournal,
  type DesktopRecordingPublication,
  RECORDING_ASSET_PUBLICATION_DOMAIN,
  recoverRecordingAssetPublications,
  type RecordingPublicationPayload,
} from './asset-publication';
import { initDB, STORE_NAME } from '../infrastructure/indexed-db/core';
import { parseRecordingEntry } from './index.guards';

export interface SaveRecordingBatchInput {
  /** Live confirmation only. A Desktop result must never become a replayable journal. */
  desktopPublication?: DesktopRecordingPublication;
  recoverySource?: RecordingRecoverySource;
  blob?: Blob;
  createdAt?: number;
  filename: string;
  id: string;
  mimeType?: string;
  preparedAsset?: PreparedAssetObject;
  recordingGroup?: RecordingGroupMember;
  storageClass?: LibraryStorageClass;
  mediaMetadata?: StoredRecordingEntry['mediaMetadata'];
  recordingMetadata?: StoredRecordingEntry['recordingMetadata'];
}

function validateInputs(inputs: readonly SaveRecordingBatchInput[]): void {
  const ids = new Set<string>();
  for (const input of inputs) {
    if (input.id.trim().length === 0) throw new Error('Recording ID must not be empty.');
    if (input.filename.trim().length === 0)
      throw new Error('Recording filename must not be empty.');
    if (ids.has(input.id)) throw new Error(`Duplicate recording ID in batch: ${input.id}.`);
    if ((input.blob ? 1 : 0) + (input.preparedAsset ? 1 : 0) !== 1) {
      throw new Error('Recording input must provide exactly one binary source.');
    }
    if (
      input.recordingGroup !== undefined &&
      parseRecordingGroupMember(input.recordingGroup) === null
    ) {
      throw new Error('Recording group member metadata is invalid.');
    }
    if (
      input.mediaMetadata !== undefined &&
      (input.mediaMetadata.kind !== 'video' ||
        !Number.isFinite(input.mediaMetadata.width) ||
        !Number.isFinite(input.mediaMetadata.height) ||
        !Number.isFinite(input.mediaMetadata.duration) ||
        input.mediaMetadata.width <= 0 ||
        input.mediaMetadata.height <= 0 ||
        input.mediaMetadata.duration < 0)
    ) {
      throw new Error('Recording media metadata is invalid.');
    }
    if (input.recordingMetadata !== undefined && !parseRecordingMetadata(input.recordingMetadata)) {
      throw new Error('Recording acquisition metadata is invalid.');
    }
    if (input.recoverySource !== undefined && !parseRecordingRecoverySource(input.recoverySource))
      throw new Error('Invalid recording recovery source.');
    ids.add(input.id);
  }
}

async function writeInputsToAssets(
  inputs: readonly SaveRecordingBatchInput[]
): Promise<Array<{ input: SaveRecordingBatchInput; prepared: PreparedAssetObject }>> {
  const blobBytes = inputs.reduce((total, input) => total + (input.blob?.size ?? 0), 0);
  const prepared: Array<{ input: SaveRecordingBatchInput; prepared: PreparedAssetObject }> = [];
  try {
    if (blobBytes > 0) await assertAssetWriteAdmission(blobBytes);
    for (const input of inputs) {
      prepared.push({
        input,
        prepared:
          input.preparedAsset ??
          (await writeBlobToAsset(input.blob!, {
            mimeType: input.mimeType || input.blob!.type || 'video/webm',
          })),
      });
    }
    return prepared;
  } catch (error) {
    const stagedIds = new Set([
      ...prepared.map(({ prepared: asset }) => asset.ref.assetId),
      ...inputs.flatMap((input) => (input.preparedAsset ? [input.preparedAsset.ref.assetId] : [])),
    ]);
    await Promise.all([...stagedIds].map((assetId) => discardPreparedAsset(assetId)));
    throw error;
  }
}

function createEntries(
  preparedInputs: Array<{ input: SaveRecordingBatchInput; prepared: PreparedAssetObject }>
): StoredRecordingEntry[] {
  const defaultCreatedAt = Date.now();
  return preparedInputs.map(({ input, prepared }) => {
    const createdAt = input.createdAt ?? defaultCreatedAt;
    return {
      assetId: prepared.ref.assetId,
      createdAt,
      filename: input.filename,
      id: input.id,
      lifecycle: createLibraryLifecycle(input.storageClass ?? 'library', createdAt),
      mimeType: prepared.ref.mimeType,
      ...(input.recordingGroup ? { recordingGroup: input.recordingGroup } : {}),
      ...(input.mediaMetadata ? { mediaMetadata: input.mediaMetadata } : {}),
      ...(input.recordingMetadata
        ? { recordingMetadata: parseRecordingMetadata(input.recordingMetadata)! }
        : {}),
      size: prepared.ref.size,
    };
  });
}

async function saveRecordingEntries(
  inputs: readonly SaveRecordingBatchInput[],
  completion: VideoPostRecordResult | null
): Promise<StoredRecordingEntry[]> {
  validateInputs(inputs);
  if (inputs.length === 0) return [];
  const desktop = inputs.find((input) => input.desktopPublication !== undefined);
  if (desktop) {
    if (
      inputs.length !== 1 ||
      !desktop.desktopPublication ||
      !desktop.preparedAsset ||
      desktop.recoverySource ||
      completion
    )
      throw new Error('Invalid Desktop recording batch.');
    const entries = createEntries([{ input: desktop, prepared: desktop.preparedAsset }]);
    await publishDesktopRecording(
      entries[0]!,
      desktop.preparedAsset.ref,
      desktop.desktopPublication
    );
    return entries;
  }
  if (completion && !inputs.some((input) => input.id === completion.primaryRecordingId)) {
    throw new Error('The primary completed recording is not present in the media batch.');
  }
  // A prepared staging asset already owns a persistence-transition lease through publication.
  // Re-entering transition recovery here can deadlock behind an exclusive recovery queued by a
  // restarted MV3 worker, because that recovery is itself waiting for this asset lease to release.
  if (!inputs.some((input) => input.preparedAsset !== undefined)) {
    await recoverRecordingAssetPublications();
    await initDB();
  }
  // Prepared assets already hold transition leases. Let publication own admission
  // and release them on failure rather than rejecting outside its cleanup scope.
  const expectedAssetIds: Record<string, string | null> = {};
  try {
    const db = inputs.some((input) => input.blob !== undefined) ? await initDB() : null;
    for (const input of inputs) {
      if (input.preparedAsset) {
        expectedAssetIds[input.id] = null;
        continue;
      }
      const raw: unknown = await db!.get(STORE_NAME, input.id);
      const previous = parseRecordingEntry(raw);
      if (raw !== undefined && (!previous || previous.id !== input.id))
        throw new Error('Invalid existing recording source.');
      expectedAssetIds[input.id] = input.recoverySource ? null : (previous?.assetId ?? null);
    }
  } catch (error) {
    await Promise.all(
      inputs.flatMap((input) =>
        input.preparedAsset ? [discardPreparedAsset(input.preparedAsset.ref.assetId)] : []
      )
    );
    throw error;
  }
  const preparedInputs = await writeInputsToAssets(inputs);
  const entries = createEntries(preparedInputs);
  let journalCreated = false;
  try {
    const recoverySources: Record<string, RecordingRecoverySource> = {};
    for (const input of inputs)
      if (input.recoverySource) recoverySources[input.id] = input.recoverySource;
    const payload: RecordingPublicationPayload = {
      completion,
      entries,
      expectedAssetIds,
      ...(Object.keys(recoverySources).length ? { recoverySources } : {}),
    };
    const journal = await createAssetPublicationJournal({
      assetRefs: preparedInputs.map(({ prepared }) => prepared.ref),
      domain: RECORDING_ASSET_PUBLICATION_DOMAIN,
      payload,
    });
    journalCreated = true;
    await publishReadyJournalWithRetry(journal, publishRecordingAssetJournal);
    await releaseAssetReadyProtection(
      preparedInputs
        .filter(({ input }) => input.blob !== undefined)
        .map(({ prepared }) => prepared.ref.assetId)
    );
    return entries;
  } catch (error) {
    if (!journalCreated) {
      await Promise.all(
        preparedInputs.map(({ prepared }) => discardPreparedAsset(prepared.ref.assetId))
      );
    }
    throw error;
  }
}

export function saveRecordingsBatch(
  inputs: readonly SaveRecordingBatchInput[]
): Promise<StoredRecordingEntry[]> {
  return saveRecordingEntries(inputs, null);
}

export function saveRecordingsBatchWithCompletion(
  inputs: readonly SaveRecordingBatchInput[],
  completion: VideoPostRecordResult
): Promise<StoredRecordingEntry[]> {
  return saveRecordingEntries(inputs, completion);
}
