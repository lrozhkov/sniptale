import { imageHistoryJsonAssetIds } from '../../composition/persistence/image-workspaces/history-contracts';
import { openArchiveRootObjectSource } from '../media-hub-backup/v6/object-source';
import { MAX_EXPANDED_ROOT_METADATA_BYTES } from '../media-hub-backup/v6/contracts';
import type { AssetResidencyCopy } from '../../composition/persistence/assets/residency-records';
import {
  runWithPersistenceMutationTransition,
  type PersistenceMutationTransitionPermit,
} from '../../composition/persistence/infrastructure/mutation-barrier';
import {
  RemoteContentMismatch,
  readVerifiedRemoteObjectBlob,
  verifyRemoteObject as verifyRemote,
  writeVerifiedRemoteFile,
} from './remote-object-integrity';
import { runWithAssetResourceRead } from '../../composition/persistence/assets/resource-sessions';
import { releasePublishedOperationPins } from '../../composition/persistence/assets/operations';
import { initDB } from '../../composition/persistence/infrastructure/indexed-db/core';
import {
  SYNC_CAPTURE_STORE,
  SYNC_OUTBOX_STORE,
} from '../../composition/persistence/infrastructure/indexed-db/core.stores';
import type { SyncConnectionIdentity } from '../../composition/persistence/remote-connection/model';
import {
  discardPreparedAsset,
  collectPreparedAssetCleanupFailures,
  MissingAssetObjectError,
  AssetObjectSizeMismatchError,
  releaseAssetReadyProtection,
  settleAssetWritingMarkers,
  runWithDurableAssetOperation,
  readAssetFile,
} from '../../composition/persistence/assets';
import { parseSyncCaptureRecord } from '../../composition/persistence/sync-capture/guards';
import {
  commitPreparedOutgoingOperation,
  collectNativeOutgoingAssetRefs,
  loadNativeOutgoingRecoveryCopy,
  restoreNativeOutgoingAsset,
  loadNativeOutgoingCapture,
  loadPreparedOutgoingOperation,
  readOutgoingOperation,
  preparedOutgoingOperationKey,
  type PreparedOutgoingOperation,
} from '../../composition/persistence/sync-capture/outgoing';
import {
  commitOutgoingDispatchAttempt,
  commitCompletedOutgoingFile,
  loadCompletedOutgoingFiles,
  type OutgoingDispatchAttempt,
} from '../../composition/persistence/sync-capture/outgoing-attempts';
import { commitVerifiedOutgoingResult } from '../../composition/persistence/sync-capture/outgoing-results';
import { digestBackupObject } from '../media-hub-backup/v6/shared-objects';
import {
  captureAttemptProfile,
  MAX_CAPTURE_ROWS,
  type CapturedChange,
} from '../../composition/persistence/sync-capture/contracts';
import { stageRootObjects, type StagedArchiveObject } from '../media-hub-backup/v6/staging';
import { encodeCapturedPortableRoot } from './captured-root';
import { SyncCatalogError, type scanSyncCatalog } from './catalog';
import { syncCatalogRootKey, type CatalogAttempt } from './catalog-graph';
import { expandCatalogAttempt } from './catalog-archive';
import { assertCatalogAppend, type ScannedCatalog } from './catalog-history';
import {
  MAX_CATALOG_HISTORY_ENTRIES,
  MAX_CATALOG_ROOTS,
} from '../../composition/persistence/sync-catalog/limits';
import { SyncRemoteError, type SyncRemoteStore } from './remote-store';
import {
  createSyncAttempt,
  hashSyncText,
  parseSyncOperationText,
  isSyncObjectRemoteKey,
  syncOperationVersionForRoot,
} from './wire-record';

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('Invalid outgoing sync evidence.');
}
async function hashFile(blob: Blob, signal?: AbortSignal) {
  return digestBackupObject(
    {
      size: blob.size,
      pipeTo: (sink, abort) => blob.stream().pipeTo(sink, abort ? { signal: abort } : {}),
    },
    signal
  );
}

type PortableCapture = Awaited<ReturnType<typeof encodeCapturedPortableRoot>>;
type OutgoingObjects = PreparedOutgoingOperation['objects'];

function preparationDraft(
  capture: CapturedChange,
  portable: PortableCapture | null,
  objects: OutgoingObjects
) {
  const recordText = JSON.stringify({
    format: 'sniptale-sync-operation',
    version: syncOperationVersionForRoot(portable?.envelope ?? null, capture.rootKind),
    spaceId: capture.spaceId,
    operationId: capture.operationId,
    rootKind: capture.rootKind,
    rootId: capture.rootId,
    ...(portable?.reviewSourceMediaId ? { reviewSourceMediaId: portable.reviewSourceMediaId } : {}),
    kind:
      capture.change.kind === 'tombstone'
        ? 'delete'
        : capture.origin === 'local-restore'
          ? 'restore'
          : 'edit',
    parents: capture.basis,
    dependencies: (portable?.dependencies ?? []).map((item) => ({
      mediaId: item.mediaId,
      basis: item.basis,
    })),
    ...(portable?.rootDependencies?.length
      ? {
          rootDependencies: portable.rootDependencies.map(
            ({ rootKind, rootId, basis, childIds }) => ({ rootKind, rootId, basis, childIds })
          ),
        }
      : {}),
    envelope: portable?.envelope ?? null,
    objects: (portable?.envelope.objects ?? []).map(({ objectId }) => {
      const source =
        objects.find((item) => item.objectId === objectId) ??
        portable?.retainedObjects?.find((item) => item.objectId === objectId);
      check(source);
      return { objectId, sha256: source.sha256 };
    }),
  });
  return {
    version: 1,
    key: preparedOutgoingOperationKey(capture.spaceId, capture.operationId),
    createdAt: Date.now(),
    spaceId: capture.spaceId,
    connectionGeneration: capture.connectionGeneration,
    captureKey: capture.key,
    rootKey: capture.rootKey,
    generation: capture.generation,
    operationId: capture.operationId,
    recordText,
    recordSha256: hashSyncText(recordText),
    objects,
    ...(portable?.retainedObjects?.length
      ? {
          retainedObjects: portable.retainedObjects.map(({ objectId, remoteKey }) => ({
            objectId,
            remoteKey,
          })),
        }
      : {}),
  };
}

async function discardTransportCopies(
  staged: StagedArchiveObject[],
  cause: unknown
): Promise<never> {
  const failures = await collectPreparedAssetCleanupFailures(
    staged.map((object) => object.ref.assetId)
  );
  if (failures.length)
    throw new AggregateError([cause, ...failures], 'Sync preparation cleanup failed.');
  throw cause;
}

async function settleTransportCopies(
  staged: StagedArchiveObject[],
  accepted: PreparedOutgoingOperation
) {
  const kept = new Set(accepted.objects.map((object) => object.ref.assetId));
  const surplus = staged.filter((object) => !kept.has(object.ref.assetId));
  const results = await Promise.allSettled(
    surplus.map((object) => discardPreparedAsset(object.ref.assetId))
  );
  // Native prepared claims now own these bytes. Release only this preparation's writer leases.
  await releaseAssetReadyProtection(
    staged.filter((object) => kept.has(object.ref.assetId)).map((object) => object.ref.assetId)
  );
  await settleAssetWritingMarkers(
    staged.filter((object) => kept.has(object.ref.assetId)).map((object) => object.ref.assetId)
  );
  const failures = results.flatMap((result) =>
    result.status === 'rejected' ? [result.reason as unknown] : []
  );
  if (failures.length)
    throw new AggregateError(failures, 'Competing sync preparation cleanup failed.');
}

async function prepareNativeOutgoing(
  capture: CapturedChange,
  transitionPermit: PersistenceMutationTransitionPermit,
  deferredExports: ReadonlyMap<string, AssetResidencyCopy>,
  authorization?: SyncConnectionIdentity
): Promise<PreparedOutgoingOperation> {
  const portable =
    capture.change.kind === 'tombstone'
      ? null
      : await encodeCapturedPortableRoot(capture, deferredExports);
  const digests = new Map<string, string>();
  for (const object of portable?.objects ?? [])
    digests.set(
      object.ref.objectId,
      await digestBackupObject(await openArchiveRootObjectSource(object))
    );
  let staged: StagedArchiveObject[] = [];
  let accepted: PreparedOutgoingOperation;
  try {
    if (portable) {
      const sources = new Map(portable.objects.map((object) => [object.ref.objectId, object]));
      const unbound = portable.envelope.objects.filter(
        (object) => !portable.bindings.some((binding) => binding.objectId === object.objectId)
      );
      if (unbound.length)
        staged = await stageRootObjects({
          transitionPermit,
          objects: unbound,
          expectedSha256: new Map(
            unbound.map((object) => [object.objectId, digests.get(object.objectId)!])
          ),
          readObject: async (object) => {
            const source = sources.get(object.objectId);
            check(source);
            return openArchiveRootObjectSource(source);
          },
        });
    }
    const objects: OutgoingObjects = (portable?.objects ?? []).map((object) => {
      const ref =
        portable?.bindings.find((item) => item.objectId === object.ref.objectId)?.ref ??
        staged.find((item) => item.objectId === object.ref.objectId)?.ref;
      const sha256 = digests.get(object.ref.objectId);
      check(ref && sha256 && (ref.sha256 === null || ref.sha256 === sha256));
      return { objectId: object.ref.objectId, ref, sha256, filename: object.ref.filename };
    });
    const draft = preparationDraft(capture, portable, objects);
    if (
      capture.change.kind === 'video-project' &&
      capture.change.rows.exports.length > MAX_CAPTURE_ROWS
    ) {
      const operation = await parseSyncOperationText(draft.recordText);
      check(operation.version === 5);
    }
    accepted = portable?.retainedObjects?.length
      ? await commitPreparedOutgoingOperation(capture, draft, authorization)
      : await commitPreparedOutgoingOperation(capture, draft);
  } catch (error) {
    return discardTransportCopies(staged, error);
  }
  if (staged.length) await settleTransportCopies(staged, accepted);
  return accepted;
}

interface OutgoingResourceRecovery {
  remote: SyncRemoteStore;
  authorization?: SyncConnectionIdentity;
  signal: AbortSignal;
}

/** Exclude causal-only refs and outputs whose transport bytes are generated from local input. */
function bytePreservingAssetIds(capture: CapturedChange): ReadonlySet<string> {
  const change = capture.change;
  switch (change.kind) {
    case 'tombstone':
      return new Set();
    case 'media':
      return new Set(
        'webSnapshot' in change.rows
          ? [change.rows.screenshotRef.assetId]
          : [change.rows.ref.assetId]
      );
    case 'image':
      return new Set([
        ...(change.rows.originalRef ? [change.rows.originalRef.assetId] : []),
        ...(change.rows.workspace?.document.assets.map((asset) => asset.assetId) ?? []),
        ...(change.rows.workspace?.history?.values
          .filter((unit) => unit.kind === 'image')
          .map((unit) => unit.assetId) ?? []),
      ]);
    case 'video-review':
      return new Set([
        change.rows.source.ref.assetId,
        ...(change.rows.reviewSources ?? []).map((item) => item.ref.assetId),
        ...change.rows.assets.map((asset) => asset.assetId),
      ]);
    case 'video-project':
      return new Set([
        ...change.rows.assets.map((asset) => asset.assetId),
        ...change.rows.exports.map((entry) => entry.assetId),
      ]);
    case 'scenario-project':
      return new Set([
        ...change.rows.assets.map((asset) => asset.assetId),
        ...change.rows.documents.flatMap((document) =>
          document.document.assets.map((asset) => asset.assetId)
        ),
        ...change.rows.exports.flatMap((entry) => (entry.html ? [entry.html.assetId] : [])),
      ]);
  }
}

/** Privacy projection needs JSON locally. Fetch it before holding any publication lease. */
async function recoverImageHistoryMetadata(
  capture: CapturedChange,
  recovery?: OutgoingResourceRecovery
) {
  if (capture.change.kind !== 'image') return;
  const { rows } = capture.change;
  const history = rows.workspace?.history;
  if (!history) return;
  const ids = new Set(imageHistoryJsonAssetIds(history));
  const refs = new Map(rows.refs.map((ref) => [ref.assetId, ref]));
  const metadataRefs = [];
  let bytes = 0;
  for (const id of ids) {
    const ref = refs.get(id);
    check(
      ref &&
        ref.mimeType.split(';', 1)[0]!.trim().toLowerCase() === 'application/json' &&
        ref.size <= (history.version === 2 ? MAX_EXPANDED_ROOT_METADATA_BYTES : 64 * 1024 * 1024)
    );
    bytes += ref.size;
    check(bytes <= MAX_EXPANDED_ROOT_METADATA_BYTES);
    metadataRefs.push(ref);
  }
  for (const ref of metadataRefs) {
    recovery?.signal.throwIfAborted();
    try {
      await readAssetFile(ref, ref.assetId);
      continue;
    } catch (error) {
      recovery?.signal.throwIfAborted();
      if (
        !recovery ||
        !(
          error instanceof MissingAssetObjectError ||
          (error instanceof AssetObjectSizeMismatchError && error.actualSize === 0) ||
          (error instanceof DOMException && error.name === 'NotFoundError')
        )
      )
        throw error;
    }
    check(recovery);
    const copy = await loadNativeOutgoingRecoveryCopy({
      capture,
      ref,
      authorization: recovery.authorization,
    });
    const filename = copy.remote.key.split('/').at(-1);
    check(
      filename &&
        isSyncObjectRemoteKey(capture.spaceId, filename, copy.remote.key) &&
        (ref.sha256 === null || ref.sha256 === copy.remote.sha256)
    );
    const sourceBlob = await readVerifiedRemoteObjectBlob(
      recovery.remote,
      copy.remote.key,
      {
        size: ref.size,
        sha256: copy.remote.sha256,
        mimeType: ref.mimeType,
        maxBytes: history.version === 2 ? MAX_EXPANDED_ROOT_METADATA_BYTES : 64 * 1024 * 1024,
      },
      recovery.signal
    );
    const result = await restoreNativeOutgoingAsset({
      capture,
      copy,
      authorization: recovery.authorization,
      sourceBlob,
      signal: recovery.signal,
    });
    if (result === 'busy') throw new Error('Image history recovery is busy.');
  }
}

/** Select only exact native copies; publication never downloads an unchanged original. */
async function selectDeferredAssets(capture: CapturedChange, recovery?: OutgoingResourceRecovery) {
  const copies = new Map<string, AssetResidencyCopy>();
  const bytePreserving = bytePreservingAssetIds(capture);
  for (const ref of collectNativeOutgoingAssetRefs(capture)) {
    if (!bytePreserving.has(ref.assetId)) continue;
    recovery?.signal.throwIfAborted();
    try {
      const file = await readAssetFile(ref, ref.assetId);
      if (ref.sha256 !== null) check((await hashFile(file, recovery?.signal)) === ref.sha256);
      continue;
    } catch (error) {
      recovery?.signal.throwIfAborted();
      if (!(
        error instanceof MissingAssetObjectError ||
        (error instanceof AssetObjectSizeMismatchError && error.actualSize === 0) ||
        (error instanceof DOMException && error.name === 'NotFoundError')
      ))
        throw error;
    }
    const copy = await loadNativeOutgoingRecoveryCopy({
      capture,
      ref,
      authorization: recovery?.authorization,
    });
    const physicalFilename = copy.remote.key.split('/').at(-1);
    check(
      physicalFilename &&
        isSyncObjectRemoteKey(capture.spaceId, physicalFilename, copy.remote.key) &&
        (ref.sha256 === null || ref.sha256 === copy.remote.sha256)
    );
    copies.set(ref.assetId, copy);
  }
  return copies;
}

/** Freeze portable bytes once from authoritative native capture and reuse existing file refs. */
export async function prepareCapturedOutgoing(
  value: unknown,
  recovery?: OutgoingResourceRecovery
): Promise<PreparedOutgoingOperation> {
  const parsed = parseSyncCaptureRecord(structuredClone(value));
  check(parsed?.kind === 'sync-operation');
  const existing = await loadPreparedOutgoingOperation(parsed.spaceId, parsed.operationId);
  if (existing) {
    await parseSyncOperationText(existing.recordText);
    const accepted = await commitPreparedOutgoingOperation(parsed, existing);
    await settleAssetWritingMarkers(accepted.objects.map((object) => object.ref.assetId));
    return accepted;
  }
  check(parsed.phase === 'native');
  const capture = await loadNativeOutgoingCapture(parsed);
  await recoverImageHistoryMetadata(capture, recovery);
  return runWithPersistenceMutationTransition((transition) =>
    runWithAssetResourceRead(() =>
      runWithDurableAssetOperation(async () => {
        const deferredExports = await selectDeferredAssets(capture, recovery);
        return prepareNativeOutgoing(capture, transition, deferredExports, recovery?.authorization);
      })
    )
  );
}

function uploadSource(
  prepared: PreparedOutgoingOperation,
  source: { objectId: string; file: Blob; sha256: string }
) {
  return {
    operationId: prepared.operationId,
    preparedSha256: prepared.recordSha256,
    objectId: source.objectId,
    size: source.file.size,
    sha256: source.sha256,
  };
}

async function reserveAttempt(
  prepared: PreparedOutgoingOperation,
  remote: SyncRemoteStore,
  files: Awaited<ReturnType<typeof readDispatchSources>>,
  retained: Map<string, string>,
  capacity: Pick<ScannedCatalog, 'metadataBytes' | 'coverage'> | undefined,
  signal: AbortSignal
) {
  const admit = async (physical: Awaited<ReturnType<typeof createSyncAttempt>>) =>
    commitOutgoingDispatchAttempt(prepared, {
      version: 1,
      spaceId: prepared.spaceId,
      operationId: prepared.operationId,
      connectionGeneration: prepared.connectionGeneration,
      profileCreatedAt: prepared.profileCreatedAt,
      captureSha256: prepared.captureSha256,
      preparedSha256: prepared.recordSha256,
      ...physical,
    });
  const fresh = await createSyncAttempt(prepared.recordText, crypto.randomUUID());
  if (remote.resumeUploadKey) {
    for (const item of fresh.objects) {
      if (retained.has(item.objectId)) continue;
      const source = files.find((file) => file.objectId === item.objectId);
      check(source);
      item.remoteKey = await remote.resumeUploadKey(
        item.remoteKey,
        uploadSource(prepared, source),
        signal
      );
    }
  }
  const physical = await createSyncAttempt(
    prepared.recordText,
    fresh.attemptId,
    fresh.objects.map((item) => ({
      ...item,
      remoteKey: retained.get(item.objectId) ?? item.remoteKey,
    }))
  );
  const manifest = new Blob([physical.recordText], { type: 'application/json' });
  await assertCatalogAppend(capacity, physical);
  signal.throwIfAborted();
  const next = await admit(physical);
  check(next.created);
  const { attempt } = next;
  check(physical.recordKey === attempt.recordKey && physical.recordSha256 === attempt.recordSha256);
  return { attempt, manifest };
}

async function readDispatchSources(
  prepared: PreparedOutgoingOperation,
  spaceId: string,
  operationId: string,
  signal: AbortSignal
) {
  const operation = await parseSyncOperationText(prepared.recordText);
  check(operation.spaceId === spaceId && operation.operationId === operationId);
  const retained = prepared.retainedObjects ?? [];
  check(operation.objects.length === prepared.objects.length + retained.length);
  check(
    retained.every((binding) =>
      operation.objects.some((object) => object.objectId === binding.objectId)
    )
  );
  const files = [];
  for (const object of prepared.objects) {
    const expected = operation.envelope?.objects.find((item) => item.objectId === object.objectId);
    check(
      expected &&
        operation.objects.some(
          (item) => item.objectId === object.objectId && item.sha256 === object.sha256
        )
    );
    check(
      expected.size === object.ref.size &&
        expected.mimeType === object.ref.mimeType.split(';', 1)[0]!.trim().toLowerCase()
    );
    const file = await readAssetFile(object.ref, expected.filename);
    check(file.size === expected.size && (await hashFile(file, signal)) === object.sha256);
    files.push({ objectId: object.objectId, file, sha256: object.sha256, expected });
  }
  return files;
}

type ParsedPhysicalAttempt = Awaited<ReturnType<typeof createSyncAttempt>> & {
  operation: Awaited<ReturnType<typeof parseSyncOperationText>>;
};

async function canReuseRemoteFile(
  remote: SyncRemoteStore,
  key: string,
  size: number,
  sha256: string,
  signal: AbortSignal,
  checkReusedContents: boolean
) {
  try {
    if (checkReusedContents) await verifyRemote(remote, key, size, sha256, signal);
    else {
      const observed = await remote.stat(key, signal);
      if (!Number.isSafeInteger(observed.size) || observed.size < 0)
        throw new SyncRemoteError('invalid-response');
      if (observed.size !== size) return false;
    }
    return true;
  } catch (error) {
    signal.throwIfAborted();
    if (
      !(error instanceof RemoteContentMismatch) &&
      !(error instanceof SyncRemoteError && error.code === 'missing')
    )
      throw error;
    return false;
  }
}

type OutgoingCatalog = Awaited<ReturnType<typeof scanSyncCatalog>>;
type CatalogCandidate = {
  archived?: CatalogAttempt;
  operationId: string;
  operationText: string;
  recordKey: string;
  attemptId: string;
  objects: { objectId: string; remoteKey: string }[];
};

function snapshotCatalogCandidates(catalog: OutgoingCatalog | undefined, spaceId: string) {
  if (!catalog) return [];
  const excluded = new Set([
    ...catalog.pending,
    ...catalog.quarantined,
    ...catalog.invalidOperations,
  ]);
  const invalidKeys = new Set(catalog.invalid.map((item) => item.key));
  const candidates: CatalogCandidate[] = [];
  for (const [id, entry] of catalog.operations) {
    if (
      excluded.has(id) ||
      entry.operation.operationId !== id ||
      entry.operation.spaceId !== spaceId ||
      (!entry.compact && JSON.stringify(entry.operation) !== entry.operationText)
    )
      continue;
    for (const attempt of entry.attempts) {
      if (
        invalidKeys.has(attempt.recordKey) ||
        attempt.operationText !== entry.operationText ||
        (entry.compact
          ? !attempt.compact ||
            attempt.compact.operationSha256 !== entry.compact.operationSha256 ||
            JSON.stringify(attempt.operation) !== JSON.stringify(entry.operation)
          : attempt.compact || JSON.stringify(attempt.operation) !== entry.operationText)
      )
        continue;
      candidates.push({
        ...(entry.compact ? { archived: structuredClone(attempt) } : {}),
        operationId: id,
        operationText: entry.operationText,
        recordKey: attempt.recordKey,
        attemptId: attempt.attemptId,
        objects: attempt.objects.map(({ objectId, remoteKey }) => ({ objectId, remoteKey })),
      });
    }
  }
  return candidates;
}

async function* readCatalogCandidates(
  candidates: CatalogCandidate[],
  spaceId: string,
  required?: ReadonlySet<string>,
  signal?: AbortSignal
): AsyncGenerator<ParsedPhysicalAttempt> {
  for (const candidate of candidates) {
    signal?.throwIfAborted();
    if (
      candidate.archived &&
      required &&
      !candidate.archived.operation.objects.some((item) => required.has(item.sha256))
    )
      continue;
    try {
      // Keep at most one expanded historical operation while validating reuse.
      const text = candidate.archived
        ? (await expandCatalogAttempt(candidate.archived, spaceId)).operationText
        : candidate.operationText;
      const attempt = await createSyncAttempt(text, candidate.attemptId, candidate.objects);
      if (
        attempt.recordKey !== candidate.recordKey ||
        JSON.stringify(attempt.objects) !== JSON.stringify(candidate.objects)
      )
        continue;
      const operation = await parseSyncOperationText(text);
      if (operation.spaceId !== spaceId || operation.operationId !== candidate.operationId)
        continue;
      yield { ...attempt, operation };
    } catch {
      // A malformed catalog alternative cannot supply file references.
      continue;
    }
  }
}

type RetainedFileCandidate = {
  object: Pick<
    NonNullable<ParsedPhysicalAttempt['operation']['envelope']>['objects'][number],
    'objectId' | 'filename' | 'size' | 'mimeType'
  >;
  digest: ParsedPhysicalAttempt['operation']['objects'][number];
  binding: ParsedPhysicalAttempt['objects'][number];
};

async function readRetainedCandidates(
  spaceId: string,
  connectionGeneration: number,
  catalog: CatalogCandidate[],
  required: ReadonlySet<string>,
  signal: AbortSignal
) {
  const candidates: RetainedFileCandidate[] = [];
  for (const candidate of await loadCompletedOutgoingFiles(spaceId, connectionGeneration))
    candidates.push({
      object: {
        objectId: candidate.objectId,
        filename: candidate.filename,
        size: candidate.ref.size,
        mimeType: candidate.ref.mimeType.split(';', 1)[0]!.trim().toLowerCase(),
      },
      digest: { objectId: candidate.objectId, sha256: candidate.sha256 },
      binding: { objectId: candidate.objectId, remoteKey: candidate.remoteKey },
    });
  for await (const physical of readCatalogCandidates(catalog, spaceId, required, signal)) {
    for (const object of physical.operation.envelope?.objects ?? []) {
      const digest = physical.operation.objects.find((item) => item.objectId === object.objectId);
      const binding = physical.objects.find((item) => item.objectId === object.objectId);
      check(digest && binding);
      if (required.has(digest.sha256)) candidates.push({ object, digest, binding });
    }
  }
  return candidates;
}

async function selectRetainedFiles(
  preparedText: string,
  spaceId: string,
  connectionGeneration: number,
  files: Awaited<ReturnType<typeof readDispatchSources>>,
  remote: SyncRemoteStore,
  signal: AbortSignal,
  catalog: CatalogCandidate[],
  checkReusedContents: boolean,
  reservedKeys: ReadonlySet<string>
) {
  const candidates = await readRetainedCandidates(
    spaceId,
    connectionGeneration,
    catalog,
    new Set(files.map((item) => item.sha256)),
    signal
  );
  const defaultBindings = await createSyncAttempt(preparedText, crypto.randomUUID());
  const retained = new Map<string, string>();
  const checked = new Map<string, boolean>();
  for (const source of files) {
    for (const candidate of candidates) {
      signal.throwIfAborted();
      const { object, digest, binding } = candidate;
      if (
        reservedKeys.has(binding.remoteKey) ||
        digest.sha256 !== source.sha256 ||
        object.size !== source.expected.size ||
        object.mimeType !== source.expected.mimeType ||
        object.filename !== source.expected.filename
      )
        continue;
      try {
        await createSyncAttempt(
          preparedText,
          defaultBindings.attemptId,
          defaultBindings.objects.map((item) =>
            item.objectId === source.objectId ? { ...item, remoteKey: binding.remoteKey } : item
          )
        );
      } catch {
        continue;
      }
      const verificationKey = JSON.stringify([binding.remoteKey, object.size, digest.sha256]);
      let valid = checked.get(verificationKey);
      if (valid === undefined) {
        valid = await canReuseRemoteFile(
          remote,
          binding.remoteKey,
          object.size,
          digest.sha256,
          signal,
          checkReusedContents
        );
        checked.set(verificationKey, valid);
      }
      if (valid && ![...retained.values()].includes(binding.remoteKey)) {
        retained.set(source.objectId, binding.remoteKey);
        break;
      }
    }
  }
  return retained;
}

/** Publish independent references. Reuse does not attest current bytes or authorize release. */
export async function dispatchPreparedOutgoing(
  spaceId: string,
  operationId: string,
  remote: SyncRemoteStore,
  signal: AbortSignal,
  options: {
    catalog?: OutgoingCatalog;
    checkReusedContents?: boolean;
    admitAttempt?: (attempt: OutgoingDispatchAttempt) => Promise<void>;
    beforePublish?: () => Promise<void>;
  } = {}
) {
  signal.throwIfAborted();
  const catalog = snapshotCatalogCandidates(options.catalog, spaceId);
  if (catalog.length >= MAX_CATALOG_HISTORY_ENTRIES) throw new SyncCatalogError('metadata-limit');
  const capacity = options.catalog
    ? {
        metadataBytes: options.catalog.metadataBytes,
        ...(options.catalog.coverage
          ? { coverage: structuredClone(options.catalog.coverage) }
          : {}),
      }
    : undefined;
  const fullRoots =
    options.catalog && options.catalog.roots.size >= MAX_CATALOG_ROOTS
      ? new Set(options.catalog.roots.keys())
      : null;
  const checkReusedContents = options.checkReusedContents === true;
  const admitAttempt = options.admitAttempt;
  const prepared = await loadPreparedOutgoingOperation(spaceId, operationId);
  check(prepared);
  const files = await readDispatchSources(prepared, spaceId, operationId, signal);
  signal.throwIfAborted();
  const retained = await selectRetainedFiles(
    prepared.recordText,
    spaceId,
    prepared.connectionGeneration,
    files,
    remote,
    signal,
    catalog,
    checkReusedContents,
    new Set(prepared.retainedObjects?.map((item) => item.remoteKey))
  );
  if (prepared.retainedObjects !== undefined) {
    const operation = await parseSyncOperationText(prepared.recordText);
    const physical = await createSyncAttempt(prepared.recordText, crypto.randomUUID());
    await createSyncAttempt(
      prepared.recordText,
      physical.attemptId,
      physical.objects.map(
        (binding) =>
          prepared.retainedObjects?.find((item) => item.objectId === binding.objectId) ?? binding
      )
    );
    for (const binding of prepared.retainedObjects) {
      signal.throwIfAborted();
      const object = operation.envelope?.objects.find((item) => item.objectId === binding.objectId);
      const digest = operation.objects.find((item) => item.objectId === binding.objectId);
      check(object && digest && ![...retained.values()].includes(binding.remoteKey));
      if (
        !(await canReuseRemoteFile(
          remote,
          binding.remoteKey,
          object.size,
          digest.sha256,
          signal,
          checkReusedContents
        ))
      )
        throw new SyncRemoteError('missing');
      retained.set(binding.objectId, binding.remoteKey);
    }
  }
  signal.throwIfAborted();
  if (fullRoots) {
    const operation = await parseSyncOperationText(prepared.recordText);
    if (!fullRoots.has(syncCatalogRootKey(operation.rootKind, operation.rootId)))
      throw new SyncCatalogError('metadata-limit');
  }
  const { attempt, manifest } = await reserveAttempt(
    prepared,
    remote,
    files,
    retained,
    capacity,
    signal
  );
  await admitAttempt?.(attempt);
  for (const binding of attempt.objects) {
    signal.throwIfAborted();
    if (retained.get(binding.objectId) === binding.remoteKey) continue;
    const source = files.find((item) => item.objectId === binding.objectId);
    check(source);
    await writeVerifiedRemoteFile(
      remote,
      binding.remoteKey,
      source.file,
      signal,
      uploadSource(prepared, source)
    );
    signal.throwIfAborted();
    await commitCompletedOutgoingFile(prepared, attempt, binding.objectId);
  }
  signal.throwIfAborted();
  await options.beforePublish?.();
  signal.throwIfAborted();
  await remote.write(attempt.recordKey, manifest, signal);
  await verifyRemote(remote, attempt.recordKey, manifest.size, attempt.recordSha256, signal);
  signal.throwIfAborted();
  await commitVerifiedOutgoingResult(prepared, attempt);
  return attempt;
}

/** Observe exact ready logical publication without minting acknowledged dispatch evidence. */
export async function findObservedOutgoingPublication(
  prepared: PreparedOutgoingOperation,
  catalog: OutgoingCatalog | undefined
): Promise<(OutgoingDispatchAttempt & { recordText: string }) | null> {
  const candidates = snapshotCatalogCandidates(catalog, prepared.spaceId).filter(
    (item) =>
      item.operationId === prepared.operationId &&
      (item.archived?.compact
        ? item.archived.compact.operationSha256 === prepared.recordSha256
        : item.operationText === prepared.recordText)
  );
  let physical: ParsedPhysicalAttempt | undefined;
  for await (const alternative of readCatalogCandidates(candidates, prepared.spaceId)) {
    if (JSON.stringify(alternative.operation) === prepared.recordText) {
      physical = alternative;
      break;
    }
  }
  if (!physical) return null;
  return {
    version: 1,
    kind: 'dispatch-attempt',
    ...captureAttemptProfile(physical.operation.rootKind, physical.objects.length),
    key: JSON.stringify([
      'dispatch-attempt',
      prepared.spaceId,
      prepared.operationId,
      physical.attemptId,
    ]),
    createdAt: Date.now(),
    spaceId: prepared.spaceId,
    operationId: prepared.operationId,
    connectionGeneration: prepared.connectionGeneration,
    preparedSha256: prepared.recordSha256,
    profileCreatedAt: prepared.profileCreatedAt,
    captureSha256: prepared.captureSha256,
    attemptId: physical.attemptId,
    recordText: physical.recordText,
    recordSha256: physical.recordSha256,
    recordKey: physical.recordKey,
    objects: physical.objects,
  };
}

/** Verify current remote bytes before asking the native asset owner to retire compact pins. */
export async function releasePublishedOutgoing(
  spaceId: string,
  operationId: string,
  authorization: SyncConnectionIdentity,
  remote: SyncRemoteStore,
  signal: AbortSignal
) {
  signal.throwIfAborted();
  const db = await initDB();
  const tx = db.transaction([SYNC_CAPTURE_STORE, SYNC_OUTBOX_STORE], 'readonly');
  const operation = await readOutgoingOperation(tx, spaceId, operationId);
  await tx.done;
  check(operation?.phase === 'published');
  return releasePublishedOperationPins(
    operation,
    authorization,
    async (object) => {
      signal.throwIfAborted();
      await verifyRemote(remote, object.remoteKey, object.ref.size, object.sha256, signal);
      signal.throwIfAborted();
    },
    signal
  );
}
