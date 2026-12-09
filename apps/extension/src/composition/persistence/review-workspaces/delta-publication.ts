import { sha256 } from '@noble/hashes/sha2.js';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { EDITOR_HISTORY_LIMITS } from '../../../features/editor-history/policy';
import {
  mergeReviewAnnotationEffectSnapshots,
  parseReviewAnnotationEffectSchemaDescriptors,
  parseReviewAnnotationEffectSnapshots,
  ReviewAnnotationEffectUnavailableError,
  reviewAnnotationEffectMatchesSchemaDescriptor,
  reviewAnnotationTextWorkFitsSegments,
  type ReviewAnnotationEffectSchemaDescriptor,
} from '../../../features/video/review/annotation-effects/validation';
import type {
  ReviewAnnotationEffect,
  ReviewAnnotationEffectSnapshot,
} from '../../../features/video/review/annotation-effects/types';
import { loadQuickEditAdvancedState } from '../../../features/video/review/advanced/validation';
import {
  applyReviewOperation,
  CANONICAL_REVIEW_EDIT_FLAGS,
  createReviewAdvancedContentOperation,
  replayReviewHistory,
  reviewDocumentBaseline,
} from '../../../features/video/review/document';
import { buildReviewTimeMap } from '../../../features/video/review/timeline';
import type {
  ReviewDocument,
  ReviewOperation,
  ReviewSource,
} from '../../../features/video/review/types';
import {
  parseReviewDocumentBaseline,
  parseReviewOperation,
  parseReviewSource,
  reviewOperationEncodedBytes,
  sameReviewVideoContainer,
} from '../../../features/video/review/validation';
import { buildPhysicalDeleteOperation, completePhysicalDeleteOperation } from '../assets';
import { parseAssetOwner, parseAssetRef } from '../assets/guards';
import { enqueuePrivateSourceRetirement } from '../assets/private-source-retention';
import {
  initDB,
  MEDIA_LIBRARY_STORE,
  VIDEO_WORKSPACES_STORE,
  VIDEO_WORKSPACE_DRAFTS_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
} from '../infrastructure/indexed-db/core';
import {
  AGGREGATE_PRESENTATIONS_STORE,
  ASSET_OPERATIONS_STORE,
  ASSET_OWNERS_STORE,
  ASSET_REFS_STORE,
  IMAGE_WORKSPACES_STORE,
  PROJECT_ASSETS_STORE,
  PROJECT_EXPORTS_STORE,
  RECORDING_TELEMETRY_STORE,
  SCENARIO_ASSETS_STORE,
  STORE_NAME,
  SYNC_CAPTURE_STORE,
  SYNC_OUTBOX_STORE,
  THUMBNAILS_STORE,
  VIDEO_PROJECTS_STORE,
  VIDEO_REVIEW_IDENTITIES_STORE,
} from '../infrastructure/indexed-db/core.stores';
import { runWithIndexedDbMutation } from '../infrastructure/indexed-db/mutation';
import {
  runWithDurableAssetLifecycleLock,
  type DurableAssetLifecyclePermit,
} from '../infrastructure/mutation-barrier';
import { parseMediaLibraryEntry } from '../media-library/read-guards';
import { USAGE_INDEX_MARKER, usageReferenceKey } from '../media-library/usage-index-keys';
import { parseProjectAssetEntry, parseProjectExportEntry } from '../projects/read-guards';
import { parseRecordingEntry } from '../recordings/index.guards';
import {
  allocateVideoReviewRevision,
  captureVideoReviewInTransaction,
  deferEnrolledVideoReviewCheckpointInTransaction,
  readEnabledCaptureProfile,
} from '../sync-capture/capture';
import {
  captureCheckpointReceiptInTransaction,
  readCheckpointInTransaction,
} from '../sync-capture/checkpoints';
import {
  captureRootKey,
  type SyncCaptureProfile,
  type SyncCheckpointReceipt,
} from '../sync-capture/contracts';
import { readCaptureRootState } from '../sync-capture/guards';
import {
  collectReviewAssetReferences,
  hasAddedContentResourceBinding,
  pruneReviewAnnotationEffectSnapshots,
} from './asset-refs';
import {
  VideoWorkspaceError,
  type PublishVideoWorkspaceDeltaRequest,
  type VideoWorkspace,
  type VideoWorkspaceAtomicDeltaStep,
  type VideoWorkspaceDeltaAck,
  type VideoWorkspaceDeltaOperation,
  type VideoWorkspaceDraft,
  type VideoWorkspaceLastDeltaReceipt,
  type VideoWorkspaceProject,
  type VideoWorkspaceTyping,
} from './contracts';
import { moveReviewWorkspaceCursor, resolveReviewWorkspaceHistoryCursor } from './history-cursor';
import { compactVideoWorkspaceHistory, sameReviewWorkspaceValue } from './history-retention';
import { projectWorkspaceHistoryRowReferenceKeys } from './index-projection';
import {
  areNewReviewSourcesAvailable,
  promoteReviewPrimarySourceLifecycles,
  promoteReviewSourceLifecycles,
  readReviewReadySources,
  verifyReviewAnnotationEffectSources,
} from './new-reference-admission';
import {
  inspectVideoWorkspace,
  parseVideoWorkspace,
  parseVideoWorkspaceDraft,
  reviewOperationSupportsBaselineSchema,
} from './parser';
import { parseWorkspaceProject } from './project-metadata';
import {
  commitWorkspacePointDelta,
  readWorkspaceEffectSnapshots,
  readWorkspacePointHead,
  readWorkspacePointRow,
  readWorkspaceStorage,
  replaceWorkspaceStorage,
} from './storage';
import {
  WORKSPACE_CURRENT_DOCUMENT_ORDINAL,
  computeReviewDocumentDigest,
  computeWorkspaceHistoryBytes,
  isValidBaselineSchemaVersion,
  isValidCurrentDocumentDigest,
  isValidEffectSnapshotReferenceCounts,
  isValidHistoryOperationIds,
  isValidLastDeltaReceipt,
  isValidReferenceCounts,
  parseFormat6HeadTyping,
  parseWorkspaceUiState,
  workspaceStorageHead,
  type VideoWorkspaceHead,
  type VideoWorkspaceHistoryRow,
} from './storage-format';
import {
  parseVideoWorkspaceTypingChange,
  prepareVideoWorkspaceTyping,
  withoutVideoWorkspaceTyping,
} from './typing';

const DELTA_STORES = [
  RECORDING_TELEMETRY_STORE,
  SYNC_CAPTURE_STORE,
  SYNC_OUTBOX_STORE,
  MEDIA_LIBRARY_STORE,
  VIDEO_WORKSPACES_STORE,
  VIDEO_REVIEW_IDENTITIES_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
  VIDEO_WORKSPACE_DRAFTS_STORE,
  STORE_NAME,
  PROJECT_ASSETS_STORE,
  PROJECT_EXPORTS_STORE,
  VIDEO_PROJECTS_STORE,
  SCENARIO_ASSETS_STORE,
  IMAGE_WORKSPACES_STORE,
  AGGREGATE_PRESENTATIONS_STORE,
  THUMBNAILS_STORE,
  ASSET_OWNERS_STORE,
  ASSET_REFS_STORE,
  ASSET_OPERATIONS_STORE,
];

const MAX_NARROW_DELETE_SPAN = 64;
const MAX_NARROW_COMPACT_OPS = 16;

type Database = Awaited<ReturnType<typeof initDB>>;
function beginWriteTransaction(db: Database) {
  return db.transaction(DELTA_STORES, 'readwrite', { durability: 'strict' });
}
type WriteTx = ReturnType<typeof beginWriteTransaction>;
type ReviewReadySources = Awaited<ReturnType<typeof readReviewReadySources>>;

class NeedsResourceLockError extends Error {}
class NeedsFullFallbackError extends Error {
  constructor(public readonly reason: string) {
    super(reason);
  }
}

interface ParsedFormat6Head {
  aggregateId: string;
  generation?: string;
  sourceMediaId?: string;
  project: VideoWorkspaceProject;
  ui: VideoWorkspace['advanced']['ui'];
  source: ReviewSource;
  sourceAssetId: string;
  revision: number;
  cursor: number;
  historyStart: number;
  historyLength: number;
  historyBytes: number;
  historyOperationIds: string[];
  effectSchemas: ReviewAnnotationEffectSchemaDescriptor[];
  baselineSchemaVersion: number;
  currentDocumentDigest: string;
  referenceCounts: Record<string, number>;
  effectSnapshotReferenceCounts?: Record<string, number>;
  createdAt: number;
  updatedAt: number;
  typing?: VideoWorkspaceTyping;
  lastDelta?: VideoWorkspaceLastDeltaReceipt;
}

interface BaselineRowState {
  aggregateId: string;
  ordinal: 0;
  baseline: ReviewDocument;
  recoveryV1?: VideoWorkspace['advanced']['recoveryV1'];
  effectSnapshots?: VideoWorkspace['effectSnapshots'];
}

function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalStringify(v)}`).join(',')}}`;
}

function digestDeltaRequest(request: PublishVideoWorkspaceDeltaRequest): string {
  const bytes = sha256(
    new TextEncoder().encode(
      canonicalStringify({
        aggregateId: request.aggregateId,
        expectedRevision: request.expectedRevision,
        expectedSourceAssetId: request.expectedSourceAssetId,
        expectedDraftRevision: request.expectedDraftRevision,
        expectedGeneration: request.expectedGeneration ?? null,
        requestToken: request.requestToken,
        delta: request.delta,
      })
    )
  );
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function isArrayValue(value: unknown): boolean {
  return Array.isArray(value);
}

function normalizeDeltaSteps(
  delta: VideoWorkspaceDeltaOperation
): readonly VideoWorkspaceAtomicDeltaStep[] {
  if (delta.kind !== 'batch') return [delta];
  if (!isArrayValue(delta.steps) || delta.steps.length === 0)
    throw new VideoWorkspaceError('invalid');
  return delta.steps;
}

function deltaRequiresPrewriteResourceLock(
  steps: readonly VideoWorkspaceAtomicDeltaStep[]
): boolean {
  return steps.some((step) => step.kind === 'append' && step.effectSnapshots !== undefined);
}

async function hasVerifiedSyncSourceOwnership(
  tx: WriteTx,
  head: ParsedFormat6Head,
  sourceMediaId: string
): Promise<boolean> {
  const media = parseMediaLibraryEntry(
    await tx.objectStore(MEDIA_LIBRARY_STORE).get(sourceMediaId)
  );
  if (
    !media ||
    media.lifecycle?.storageClass !== 'library' ||
    (media.kind !== 'video' &&
      media.kind !== 'recording' &&
      !(media.kind === 'export' && media.source.kind === 'project-export'))
  ) {
    return false;
  }
  let ownerKind: 'recording' | 'project-export' | 'project-asset';
  let ownerId: string;
  let assetId: string;
  let size: number;
  let mimeType: string;
  if (media.source.kind === 'recording') {
    const entry = parseRecordingEntry(
      await tx.objectStore(STORE_NAME).get(media.source.recordingId)
    );
    if (!entry || entry.id !== media.source.recordingId) return false;
    ownerKind = 'recording';
    ownerId = entry.id;
    assetId = entry.assetId;
    size = entry.size;
    mimeType = entry.mimeType;
  } else if (media.source.kind === 'project-export') {
    const entry = parseProjectExportEntry(
      await tx.objectStore(PROJECT_EXPORTS_STORE).get(media.source.exportId)
    );
    if (!entry || entry.id !== media.source.exportId) return false;
    ownerKind = 'project-export';
    ownerId = entry.id;
    assetId = entry.assetId;
    size = entry.size;
    mimeType = entry.mimeType ?? 'video/webm';
  } else if (
    media.source.kind === 'project-asset' &&
    !media.recordingMetadata &&
    !media.recordingGroup
  ) {
    const entry = parseProjectAssetEntry(
      await tx.objectStore(PROJECT_ASSETS_STORE).get(media.source.projectAssetId)
    );
    if (!entry || entry.id !== media.source.projectAssetId) return false;
    ownerKind = 'project-asset';
    ownerId = entry.id;
    assetId = entry.assetId;
    size = entry.size;
    mimeType = entry.mimeType;
  } else {
    return false;
  }
  const ref = parseAssetRef(await tx.objectStore(ASSET_REFS_STORE).get(assetId));
  const owner = parseAssetOwner(
    await tx.objectStore(ASSET_OWNERS_STORE).get([ownerKind, ownerId, 'body'])
  );
  return (
    ref !== null &&
    owner !== null &&
    assetId === head.sourceAssetId &&
    ref.assetId === assetId &&
    ref.size === size &&
    ref.mimeType === mimeType &&
    owner.ownerKind === ownerKind &&
    owner.ownerId === ownerId &&
    owner.role === 'body' &&
    owner.assetId === assetId &&
    ref.mimeType.startsWith('video/') &&
    head.source.size === ref.size &&
    sameReviewVideoContainer(head.source.mimeType, ref.mimeType)
  );
}

async function canFastDeferVideoReviewSync(
  tx: WriteTx,
  profile: SyncCaptureProfile,
  head: ParsedFormat6Head,
  sourceMediaId: string,
  refsChanged: boolean
): Promise<boolean> {
  if (profile.checkpointIntervalMs === undefined || refsChanged) return false;
  const rootKey = captureRootKey(profile.spaceId, 'video-review', head.aggregateId);
  const rootState = await readCaptureRootState(tx, rootKey, () => {
    throw new Error('Invalid video review revision fence.');
  });
  if (rootState?.deleted) return false;
  const enrolled = rootState !== null && rootState.nativeRevision !== undefined;
  const pending = enrolled
    ? null
    : await readCheckpointInTransaction(
        tx,
        {
          spaceId: profile.spaceId,
          profileCreatedAt: profile.createdAt,
          connectionGeneration: profile.connectionGeneration,
        },
        { rootKind: 'video-review', rootId: head.aggregateId }
      );
  if (!enrolled && !pending) return false;
  return hasVerifiedSyncSourceOwnership(tx, head, sourceMediaId);
}

function collectRequestedEffectSnapshots(
  steps: readonly VideoWorkspaceAtomicDeltaStep[]
): ReviewAnnotationEffectSnapshot[] {
  let collected: ReviewAnnotationEffectSnapshot[] = [];
  for (const step of steps) {
    if (step.kind !== 'append' || step.effectSnapshots === undefined) continue;
    const parsed = parseReviewAnnotationEffectSnapshots(step.effectSnapshots);
    if (
      parsed === null ||
      !isRecord(step.operation) ||
      step.operation['target'] !== 'advancedContent'
    ) {
      throw new VideoWorkspaceError('invalid');
    }
    const merged = mergeReviewAnnotationEffectSnapshots(collected, parsed);
    if (merged === null) throw new VideoWorkspaceError('invalid');
    collected = merged;
  }
  return collected;
}

async function prepareDeltaReadySources(
  aggregateId: string,
  effectSnapshots: readonly ReviewAnnotationEffectSnapshot[]
): Promise<ReviewReadySources> {
  let prepared = await readReviewReadySources(aggregateId);
  if (!effectSnapshots.length) return prepared;
  const db = await initDB();
  const tx = db.transaction([VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE], 'readonly');
  let registry: ReviewAnnotationEffectSnapshot[] | null;
  try {
    const rawHead: unknown = await tx.objectStore(VIDEO_WORKSPACES_STORE).get(aggregateId);
    if (rawHead === undefined) {
      await tx.done;
      throw new VideoWorkspaceError('conflict');
    }
    registry = await readWorkspaceEffectSnapshots(tx, aggregateId, { allowMissingHead: false });
    await tx.done;
  } catch (error) {
    await tx.done.catch(() => undefined);
    throw error;
  }
  if (!registry) throw new VideoWorkspaceError('invalid');
  try {
    prepared = await verifyReviewAnnotationEffectSources(
      { effectSnapshots: registry },
      effectSnapshots,
      prepared
    );
  } catch (error) {
    if (
      error instanceof ReviewAnnotationEffectUnavailableError &&
      error.code === 'resource-unavailable'
    )
      throw new VideoWorkspaceError('missing-media');
    throw new VideoWorkspaceError('invalid');
  }
  return prepared;
}

function isStaleLegacyHead(raw: unknown, request: PublishVideoWorkspaceDeltaRequest): boolean {
  if (!isRecord(raw) || raw['aggregateId'] !== request.aggregateId) return false;
  const version = raw['formatVersion'];
  if (version !== 2 && version !== 3 && version !== 4 && version !== 5) return false;
  return (
    ('expectedGeneration' in request && raw['generation'] !== request.expectedGeneration) ||
    (typeof raw['revision'] === 'number' && raw['revision'] !== request.expectedRevision) ||
    (typeof raw['sourceAssetId'] === 'string' &&
      raw['sourceAssetId'] !== request.expectedSourceAssetId)
  );
}

function parseFormat6Head(raw: unknown, aggregateId: string): ParsedFormat6Head {
  if (raw === undefined) throw new VideoWorkspaceError('conflict');
  if (
    !isRecord(raw) ||
    raw['aggregateId'] !== aggregateId ||
    raw['formatVersion'] !== 6 ||
    'history' in raw ||
    'advanced' in raw ||
    'effectSnapshots' in raw ||
    'baseline' in raw ||
    'document' in raw
  ) {
    throw new VideoWorkspaceError('invalid');
  }
  const source = parseReviewSource(raw['source']);
  const project = parseWorkspaceProject(raw['project']);
  const ui = parseWorkspaceUiState(raw['ui']);
  const revision = raw['revision'];
  const cursor = raw['cursor'];
  const historyStart = raw['historyStart'];
  const historyLength = raw['historyLength'];
  const historyBytes = raw['historyBytes'];
  const historyOperationIds = raw['historyOperationIds'];
  const effectSchemas = parseReviewAnnotationEffectSchemaDescriptors(raw['effectSchemas']);
  const baselineSchemaVersion = raw['baselineSchemaVersion'];
  const currentDocumentDigest = raw['currentDocumentDigest'];
  const createdAt = raw['createdAt'];
  const updatedAt = raw['updatedAt'];
  const sourceAssetId = raw['sourceAssetId'];
  const generation = raw['generation'];
  const sourceMediaId = raw['sourceMediaId'];
  const refCounts = raw['referenceCounts'];
  const effectSnapshotRefCounts = raw['effectSnapshotReferenceCounts'];
  const lastDelta = raw['lastDelta'];
  if (
    !source ||
    !project ||
    !ui ||
    !effectSchemas ||
    typeof sourceAssetId !== 'string' ||
    !sourceAssetId ||
    sourceAssetId.length > 256 ||
    (generation !== undefined &&
      (typeof generation !== 'string' || !generation || generation.length > 256)) ||
    (sourceMediaId !== undefined &&
      (typeof sourceMediaId !== 'string' || !sourceMediaId || sourceMediaId.length > 256)) ||
    typeof revision !== 'number' ||
    !Number.isSafeInteger(revision) ||
    revision < 1 ||
    typeof historyStart !== 'number' ||
    !Number.isSafeInteger(historyStart) ||
    historyStart < 0 ||
    typeof historyLength !== 'number' ||
    !Number.isSafeInteger(historyLength) ||
    historyLength < 0 ||
    !Number.isSafeInteger(historyStart + historyLength) ||
    typeof cursor !== 'number' ||
    !Number.isSafeInteger(cursor) ||
    cursor < 0 ||
    cursor > historyLength ||
    typeof historyBytes !== 'number' ||
    !Number.isSafeInteger(historyBytes) ||
    historyBytes < 0 ||
    !isValidHistoryOperationIds(historyOperationIds, historyLength) ||
    !isValidBaselineSchemaVersion(baselineSchemaVersion) ||
    !isValidCurrentDocumentDigest(currentDocumentDigest) ||
    typeof createdAt !== 'number' ||
    !Number.isFinite(createdAt) ||
    createdAt < 0 ||
    typeof updatedAt !== 'number' ||
    !Number.isFinite(updatedAt) ||
    updatedAt < createdAt ||
    !isValidReferenceCounts(refCounts) ||
    (effectSnapshotRefCounts !== undefined &&
      !isValidEffectSnapshotReferenceCounts(effectSnapshotRefCounts, effectSchemas)) ||
    (lastDelta !== undefined &&
      !isValidLastDeltaReceipt(lastDelta, aggregateId, {
        revision,
        cursor,
        historyLength,
        historyStart,
        updatedAt,
      }))
  ) {
    throw new VideoWorkspaceError('invalid');
  }
  let typing: VideoWorkspaceTyping | undefined;
  if (raw['typing'] !== undefined) {
    const parsedTyping = parseFormat6HeadTyping(
      raw['typing'],
      cursor,
      historyLength,
      historyOperationIds
    );
    if (!parsedTyping) throw new VideoWorkspaceError('invalid');
    typing = parsedTyping;
  }
  return {
    aggregateId,
    ...(generation !== undefined ? { generation } : {}),
    ...(sourceMediaId !== undefined ? { sourceMediaId } : {}),
    project,
    ui,
    source,
    sourceAssetId,
    revision,
    cursor,
    historyStart,
    historyLength,
    historyBytes,
    historyOperationIds: [...historyOperationIds],
    effectSchemas,
    baselineSchemaVersion,
    currentDocumentDigest,
    referenceCounts: { ...refCounts },
    ...(effectSnapshotRefCounts !== undefined
      ? { effectSnapshotReferenceCounts: { ...effectSnapshotRefCounts } }
      : {}),
    createdAt,
    updatedAt,
    ...(typing !== undefined ? { typing } : {}),
    ...(lastDelta !== undefined ? { lastDelta } : {}),
  };
}

async function readSourceAssetId(tx: WriteTx, mediaId: string): Promise<string> {
  const media = parseMediaLibraryEntry(await tx.objectStore(MEDIA_LIBRARY_STORE).get(mediaId));
  if (!media || !media.mimeType.startsWith('video/'))
    throw new VideoWorkspaceError('missing-media');
  const source = media.source;
  const entry =
    source.kind === 'recording'
      ? parseRecordingEntry(await tx.objectStore(STORE_NAME).get(source.recordingId))
      : source.kind === 'project-asset'
        ? parseProjectAssetEntry(
            await tx.objectStore(PROJECT_ASSETS_STORE).get(source.projectAssetId)
          )
        : source.kind === 'project-export'
          ? parseProjectExportEntry(
              await tx.objectStore(PROJECT_EXPORTS_STORE).get(source.exportId)
            )
          : null;
  if (!entry) throw new VideoWorkspaceError('missing-media');
  return entry.assetId;
}

function validateCurrentDocumentRow(
  raw: unknown,
  aggregateId: string,
  duration: number,
  expectedDigest: string
): ReviewDocument {
  if (
    !isRecord(raw) ||
    raw['aggregateId'] !== aggregateId ||
    raw['ordinal'] !== WORKSPACE_CURRENT_DOCUMENT_ORDINAL ||
    !Object.keys(raw).every(
      (key) => key === 'aggregateId' || key === 'ordinal' || key === 'document'
    )
  ) {
    throw new VideoWorkspaceError('invalid');
  }
  if (computeReviewDocumentDigest(raw['document']) !== expectedDigest) {
    throw new VideoWorkspaceError('invalid');
  }
  const parsed = parseReviewDocumentBaseline(raw['document'], duration);
  if (!parsed || computeReviewDocumentDigest(parsed) !== expectedDigest) {
    throw new VideoWorkspaceError('invalid');
  }
  return parsed;
}

function validateBaselineRow(
  raw: unknown,
  aggregateId: string,
  duration: number,
  expectedBaselineSchemaVersion: number,
  effectSchemas: readonly ReviewAnnotationEffectSchemaDescriptor[],
  effectSchemaMap: ReadonlyMap<string, ReviewAnnotationEffectSchemaDescriptor>
): BaselineRowState {
  if (
    !isRecord(raw) ||
    raw['aggregateId'] !== aggregateId ||
    raw['ordinal'] !== 0 ||
    !('baseline' in raw) ||
    !Object.keys(raw).every(
      (key) =>
        key === 'aggregateId' ||
        key === 'ordinal' ||
        key === 'baseline' ||
        key === 'recoveryV1' ||
        key === 'effectSnapshots'
    )
  ) {
    throw new VideoWorkspaceError('invalid');
  }
  const rawBaseline = raw['baseline'];
  if (
    !isRecord(rawBaseline) ||
    !isRecord(rawBaseline['advancedContent']) ||
    rawBaseline['advancedContent']['schemaVersion'] !== expectedBaselineSchemaVersion
  ) {
    throw new VideoWorkspaceError('invalid');
  }
  const baseline = parseReviewDocumentBaseline(rawBaseline, duration);
  if (!baseline || baseline.advancedContent.schemaVersion !== expectedBaselineSchemaVersion)
    throw new VideoWorkspaceError('invalid');
  const recoveryV1 = raw['recoveryV1'];
  if (recoveryV1 !== undefined && typeof recoveryV1 !== 'string')
    throw new VideoWorkspaceError('invalid');
  const parsedEffectSnapshots =
    raw['effectSnapshots'] === undefined
      ? undefined
      : parseReviewAnnotationEffectSnapshots(raw['effectSnapshots']);
  if (parsedEffectSnapshots === null) throw new VideoWorkspaceError('invalid');
  const expectedSnapshotIds = effectSchemas.map((schema) => schema.snapshotId).sort();
  const actualSnapshotIds = (parsedEffectSnapshots ?? []).map((snapshot) => snapshot.id).sort();
  if (
    expectedSnapshotIds.length !== actualSnapshotIds.length ||
    expectedSnapshotIds.some((snapshotId, index) => snapshotId !== actualSnapshotIds[index])
  ) {
    throw new VideoWorkspaceError('invalid');
  }
  validateEffectInstances(
    baseline.advancedContent.annotationEffects?.instances,
    effectSchemaMap,
    duration
  );
  return {
    aggregateId,
    ordinal: 0,
    baseline,
    ...(recoveryV1 !== undefined ? { recoveryV1 } : {}),
    ...(parsedEffectSnapshots !== undefined ? { effectSnapshots: parsedEffectSnapshots } : {}),
  };
}

function validateOperationRow(
  raw: unknown,
  aggregateId: string,
  ordinal: number,
  duration: number
): ReviewOperation {
  if (
    !isRecord(raw) ||
    raw['aggregateId'] !== aggregateId ||
    raw['ordinal'] !== ordinal ||
    !('operation' in raw) ||
    'advanced' in raw ||
    'effectSnapshots' in raw ||
    'baseline' in raw ||
    'ui' in raw ||
    'document' in raw
  ) {
    throw new VideoWorkspaceError('invalid');
  }
  const operation = parseReviewOperation(raw['operation'], duration);
  if (!operation) throw new VideoWorkspaceError('invalid');
  return operation;
}

function adjustReferenceCounts(counts: Record<string, number>, row: unknown, delta: 1 | -1): void {
  const keys = projectWorkspaceHistoryRowReferenceKeys(row);
  for (const key of keys) {
    const next = (counts[key] ?? 0) + delta;
    if (next <= 0) delete counts[key];
    else counts[key] = next;
  }
}

function collectContentEffectSnapshotIds(content: unknown, target: Set<string>): void {
  if (!isRecord(content) || !isRecord(content['annotationEffects'])) return;
  const instances = content['annotationEffects']['instances'];
  if (!Array.isArray(instances)) return;
  for (const instance of instances) {
    if (isRecord(instance) && typeof instance['snapshotId'] === 'string') {
      target.add(instance['snapshotId']);
    }
  }
}

function collectRowEffectSnapshotIds(row: unknown): Set<string> {
  const ids = new Set<string>();
  if (!isRecord(row)) return ids;
  if (row['ordinal'] === 0 && isRecord(row['baseline'])) {
    collectContentEffectSnapshotIds(row['baseline']['advancedContent'], ids);
    return ids;
  }
  if ('operation' in row && isRecord(row['operation'])) {
    const target = row['operation']['target'];
    if (target === 'advancedContent' || target === 'timelineDeleteBatch') {
      collectContentEffectSnapshotIds(row['operation']['before'], ids);
      collectContentEffectSnapshotIds(row['operation']['after'], ids);
    }
  }
  return ids;
}

function adjustEffectSnapshotReferenceCounts(
  counts: Record<string, number> | undefined,
  row: unknown,
  delta: 1 | -1
): void {
  if (!counts) return;
  for (const snapshotId of collectRowEffectSnapshotIds(row)) {
    const next = (counts[snapshotId] ?? 0) + delta;
    if (next <= 0) delete counts[snapshotId];
    else counts[snapshotId] = next;
  }
}

function invertSimpleOperation(operation: ReviewOperation): ReviewOperation | null {
  switch (operation.target) {
    case 'annotation':
    case 'canvasComment':
    case 'advancedContent':
    case 'sourceAudio':
      return {
        ...operation,
        before: operation.after,
        after: operation.before,
      } as ReviewOperation;
    case 'edit':
    case 'editBatch':
    case 'timelineDeleteBatch':
      return null;
  }
}

function canonicalizeAppendOperation(raw: unknown, duration: number): ReviewOperation {
  const parsed = parseReviewOperation(raw, duration);
  if (!parsed) throw new VideoWorkspaceError('invalid');
  if (
    parsed.target === 'edit' ||
    parsed.target === 'editBatch' ||
    parsed.target === 'timelineDeleteBatch'
  ) {
    return { ...parsed, ...CANONICAL_REVIEW_EDIT_FLAGS };
  }
  return parsed;
}

function encodeAppendOperation(operation: ReviewOperation, duration: number): ReviewOperation {
  if (operation.target !== 'advancedContent') return operation;
  const compact = createReviewAdvancedContentOperation(operation);
  // Preserve immutable admission unless the encoded operation actually changes.
  if (compact?.target !== 'sourceAudio') return operation;
  const encoded = parseReviewOperation(compact, duration);
  if (!encoded) throw new VideoWorkspaceError('invalid');
  return encoded;
}

function validateEffectInstances(
  instances: readonly ReviewAnnotationEffect[] | undefined,
  effectSchemaMap: ReadonlyMap<string, ReviewAnnotationEffectSchemaDescriptor>,
  duration: number
): void {
  if (!instances?.length) return;
  for (const instance of instances) {
    const schema = effectSchemaMap.get(instance.snapshotId);
    if (
      !schema ||
      (instance.timeDomain !== 'result' && instance.end > duration) ||
      !reviewAnnotationEffectMatchesSchemaDescriptor(instance, schema)
    ) {
      throw new VideoWorkspaceError('invalid');
    }
  }
}

function operationReferencesEffectSnapshot(operation: ReviewOperation): boolean {
  if (operation.target !== 'advancedContent' && operation.target !== 'timelineDeleteBatch')
    return false;
  return (
    (operation.before.annotationEffects?.instances.length ?? 0) > 0 ||
    (operation.after.annotationEffects?.instances.length ?? 0) > 0
  );
}

function buildCompactAck(args: {
  aggregateId: string;
  revision: number;
  draftRevision: number | null;
  cursor: number;
  historyLength: number;
  historyStart: number;
  updatedAt: number;
  requestToken: string;
  typing?: VideoWorkspaceTyping;
  checkpointReceipt?: SyncCheckpointReceipt | null;
}): VideoWorkspaceDeltaAck {
  return {
    aggregateId: args.aggregateId,
    revision: args.revision,
    draftRevision: args.draftRevision,
    cursor: args.cursor,
    historyLength: args.historyLength,
    historyStart: args.historyStart,
    updatedAt: args.updatedAt,
    requestToken: args.requestToken,
    ...(args.typing !== undefined ? { typing: args.typing } : {}),
    ...(args.checkpointReceipt ? { checkpointReceipt: args.checkpointReceipt } : {}),
  };
}

function buildHeadUsageKeys(
  aggregateId: string,
  sourceMediaId: string | undefined,
  referenceCounts: Record<string, number>
): string[] {
  return [
    USAGE_INDEX_MARKER,
    usageReferenceKey('library-asset', sourceMediaId ?? aggregateId),
    ...Object.keys(referenceCounts).map((key) =>
      usageReferenceKey('project-asset', key.slice('project-asset:'.length))
    ),
  ];
}

function compactFallbackStep(workspace: VideoWorkspace): VideoWorkspace {
  if (
    workspace.history.length <= EDITOR_HISTORY_LIMITS.maxActions &&
    computeWorkspaceHistoryBytes(workspace.history) <= EDITOR_HISTORY_LIMITS.maxBytes - 1
  )
    return workspace;
  const parsed = parseVideoWorkspace(workspace);
  if (!parsed) throw new VideoWorkspaceError('invalid');
  return compactVideoWorkspaceHistory(parsed).workspace;
}

async function executeFullFallback(
  tx: WriteTx,
  request: PublishVideoWorkspaceDeltaRequest,
  requestDigest: string,
  steps: readonly VideoWorkspaceAtomicDeltaStep[],
  prepared: ReviewReadySources,
  physicalDelete: ReturnType<typeof buildPhysicalDeleteOperation>
): Promise<VideoWorkspaceDeltaAck> {
  const storage = await readWorkspaceStorage(tx, request.aggregateId);
  const inspected = inspectVideoWorkspace(storage.logical, 'retained');
  if (!inspected.workspace || !inspected.document)
    throw new VideoWorkspaceError('invalid', inspected.failure ?? undefined);
  let workspace: VideoWorkspace = inspected.workspace;
  let document: ReviewDocument = inspected.document;
  const rawDraft: unknown = await tx
    .objectStore(VIDEO_WORKSPACE_DRAFTS_STORE)
    .get(request.aggregateId);
  let draft: VideoWorkspaceDraft | null =
    rawDraft === undefined ? null : parseVideoWorkspaceDraft(rawDraft, workspace.source.duration);
  if (rawDraft !== undefined && (!draft || draft.aggregateId !== request.aggregateId))
    throw new VideoWorkspaceError('invalid');
  if (
    workspace.revision !== request.expectedRevision ||
    workspace.sourceAssetId !== request.expectedSourceAssetId ||
    ('expectedGeneration' in request && workspace.generation !== request.expectedGeneration) ||
    (draft?.revision ?? null) !== request.expectedDraftRevision
  )
    throw new VideoWorkspaceError('conflict');

  let changed = false;
  let draftDirty = false;
  const now = Math.max(Date.now(), workspace.updatedAt);

  for (const step of steps) {
    if (step.kind === 'append') {
      const op = canonicalizeAppendOperation(step.operation, workspace.source.duration);
      if (
        step.consumeDraftRevision !== undefined &&
        (!draft ||
          draft.revision !== step.consumeDraftRevision ||
          op.target !== 'annotation' ||
          !sameReviewWorkspaceValue(op.after, draft.annotation) ||
          !sameReviewWorkspaceValue(op.before, draft.before))
      )
        throw new VideoWorkspaceError('conflict');
      document = applyReviewOperation(document, op, workspace.source);
      const storedOp = encodeAppendOperation(op, workspace.source.duration);
      const parsedSnapshots =
        step.effectSnapshots === undefined
          ? undefined
          : parseReviewAnnotationEffectSnapshots(step.effectSnapshots);
      if (parsedSnapshots === null) throw new VideoWorkspaceError('invalid');
      if (parsedSnapshots?.length && prepared.resourceClaims === undefined)
        throw new VideoWorkspaceError('invalid');
      const mergedSnapshots =
        parsedSnapshots !== undefined
          ? mergeReviewAnnotationEffectSnapshots(workspace.effectSnapshots ?? [], parsedSnapshots)
          : undefined;
      if (mergedSnapshots === null) throw new VideoWorkspaceError('invalid');
      workspace = pruneReviewAnnotationEffectSnapshots(
        withoutVideoWorkspaceTyping({
          ...workspace,
          ...(mergedSnapshots ? { effectSnapshots: mergedSnapshots } : {}),
          history: [...workspace.history.slice(0, workspace.cursor), storedOp],
          cursor: workspace.cursor + 1,
        })
      );
      if (step.consumeDraftRevision !== undefined) {
        draft = null;
        draftDirty = true;
      }
      workspace = compactFallbackStep(workspace);
      changed = true;
    } else if (step.kind === 'ui') {
      const nextAdvanced = loadQuickEditAdvancedState({ ...workspace.advanced, ui: step.ui });
      if (!nextAdvanced) throw new VideoWorkspaceError('invalid');
      workspace = { ...workspace, advanced: nextAdvanced };
      changed = true;
    } else if (step.kind === 'typing') {
      const parsedChange = parseVideoWorkspaceTypingChange(step.change);
      if (!parsedChange) throw new VideoWorkspaceError('invalid');
      try {
        workspace = prepareVideoWorkspaceTyping(workspace, document, parsedChange);
      } catch {
        throw new VideoWorkspaceError('conflict');
      }
      document = { ...document, advancedContent: parsedChange.after };
      workspace = compactFallbackStep(workspace);
      changed = true;
    } else if (step.kind === 'cursor') {
      const resolvedCursor = resolveReviewWorkspaceHistoryCursor(workspace, step.direction);
      const clampedCursor = Math.max(0, Math.min(workspace.history.length, resolvedCursor));
      if (clampedCursor !== workspace.cursor) {
        workspace = moveReviewWorkspaceCursor(workspace, clampedCursor);
        document = replayReviewHistory(
          workspace.history,
          workspace.cursor,
          workspace.source,
          reviewDocumentBaseline(workspace)
        );
        workspace = compactFallbackStep(workspace);
        changed = true;
      } else if (typeof step.direction !== 'object' && workspace.typing !== undefined) {
        workspace = moveReviewWorkspaceCursor(workspace, clampedCursor);
        changed = true;
      }
    } else if (step.kind === 'draft') {
      if (step.annotation === null) {
        draft = null;
      } else {
        const nextDraft = parseVideoWorkspaceDraft(
          {
            aggregateId: request.aggregateId,
            revision: (draft?.revision ?? 0) + 1,
            annotation: step.annotation,
            before: step.before,
            updatedAt: now,
          },
          workspace.source.duration
        );
        if (!nextDraft) throw new VideoWorkspaceError('invalid');
        draft = nextDraft;
      }
      draftDirty = true;
      changed = true;
    }
  }

  const headStart =
    isRecord(storage.head) && typeof storage.head['historyStart'] === 'number'
      ? storage.head['historyStart']
      : 0;
  if (!changed) {
    return buildCompactAck({
      aggregateId: workspace.aggregateId,
      revision: workspace.revision,
      draftRevision: draft?.revision ?? null,
      cursor: workspace.cursor,
      historyLength: workspace.history.length,
      historyStart: headStart,
      updatedAt: workspace.updatedAt,
      requestToken: request.requestToken,
      ...(workspace.typing ? { typing: workspace.typing } : {}),
    });
  }

  const allocatedRevision = await allocateVideoReviewRevision(
    tx,
    workspace.aggregateId,
    workspace.revision + 1
  );
  const candidate = parseVideoWorkspace({
    ...workspace,
    revision: allocatedRevision,
    updatedAt: now,
  });
  if (!candidate) throw new VideoWorkspaceError('invalid');
  const compacted = compactVideoWorkspaceHistory(candidate);
  const next = compacted.workspace;
  const nextStart = 0;

  if (
    !(await areNewReviewSourcesAvailable(
      next,
      inspected.workspace,
      {
        assets: tx.objectStore(PROJECT_ASSETS_STORE),
        media: tx.objectStore(MEDIA_LIBRARY_STORE),
      },
      prepared
    ))
  )
    throw new VideoWorkspaceError('missing-media');
  await promoteReviewSourceLifecycles(
    next,
    {
      assets: tx.objectStore(PROJECT_ASSETS_STORE),
      media: tx.objectStore(MEDIA_LIBRARY_STORE),
      recordings: tx.objectStore(STORE_NAME),
    },
    prepared
  );
  const retainedRefs = collectReviewAssetReferences(next);
  await enqueuePrivateSourceRetirement(
    tx,
    [...collectReviewAssetReferences(inspected.workspace)]
      .filter((reference) => !retainedRefs.has(reference))
      .map((reference) => reference.slice('project-asset:'.length)),
    physicalDelete
  );

  if (draftDirty) {
    if (draft) await tx.objectStore(VIDEO_WORKSPACE_DRAFTS_STORE).put(draft);
    else await tx.objectStore(VIDEO_WORKSPACE_DRAFTS_STORE).delete(request.aggregateId);
  }
  const usageKeys = buildHeadUsageKeys(
    next.aggregateId,
    next.sourceMediaId,
    workspaceStorageHead(next, [], nextStart, document).referenceCounts ?? {}
  );
  const baseAck = buildCompactAck({
    aggregateId: next.aggregateId,
    revision: next.revision,
    draftRevision: draft?.revision ?? null,
    cursor: next.cursor,
    historyLength: next.history.length,
    historyStart: nextStart,
    updatedAt: next.updatedAt,
    requestToken: request.requestToken,
    ...(next.typing ? { typing: next.typing } : {}),
  });
  const baseLastDelta: VideoWorkspaceLastDeltaReceipt = {
    requestToken: request.requestToken,
    requestDigest,
    ack: baseAck,
  };
  await replaceWorkspaceStorage(tx, next, usageKeys, document, baseLastDelta);
  const checkpointReceipt = await captureCheckpointReceiptInTransaction(
    tx,
    { rootKind: 'video-review', rootId: request.aggregateId },
    () => captureVideoReviewInTransaction(tx, request.aggregateId)
  );
  if (!checkpointReceipt) return baseAck;
  const ack = buildCompactAck({
    aggregateId: next.aggregateId,
    revision: next.revision,
    draftRevision: draft?.revision ?? null,
    cursor: next.cursor,
    historyLength: next.history.length,
    historyStart: nextStart,
    updatedAt: next.updatedAt,
    requestToken: request.requestToken,
    ...(next.typing ? { typing: next.typing } : {}),
    checkpointReceipt,
  });
  const finalHead: VideoWorkspaceHead = {
    ...workspaceStorageHead(next, usageKeys, nextStart, document),
    lastDelta: { requestToken: request.requestToken, requestDigest, ack },
  };
  await tx.objectStore(VIDEO_WORKSPACES_STORE).put(finalHead);
  return ack;
}

/**
 * Narrow atomic Format 6 delta owner.
 * Validates fresh head + affected rows via point I/O, enforces CAS + token idempotency,
 * maintains exact physical accounting & reference counts, and falls back explicitly when required.
 */
export async function publishVideoWorkspaceDelta(
  request: PublishVideoWorkspaceDeltaRequest
): Promise<VideoWorkspaceDeltaAck> {
  if (
    !request.aggregateId ||
    request.aggregateId.length > 256 ||
    !request.requestToken ||
    request.requestToken.length > 256 ||
    !Number.isSafeInteger(request.expectedRevision) ||
    request.expectedRevision < 1 ||
    !request.expectedSourceAssetId
  ) {
    throw new VideoWorkspaceError('invalid');
  }
  const steps = normalizeDeltaSteps(request.delta);
  const requestedEffectSnapshots = collectRequestedEffectSnapshots(steps);
  const requestDigest = digestDeltaRequest(request);
  if (import.meta.env.MODE === 'test-e2e') {
    globalThis.performance?.mark?.('sniptale:video-review:deltaPublication:afterDigest');
  }

  const runAttempt = async (
    prepared: ReviewReadySources,
    hasResourceLock: boolean,
    lifecyclePermit?: DurableAssetLifecyclePermit
  ): Promise<VideoWorkspaceDeltaAck> => {
    const physicalDelete = buildPhysicalDeleteOperation([]);
    const ack = await runWithIndexedDbMutation(async (db) => {
      if (import.meta.env.MODE === 'test-e2e') {
        globalThis.performance?.mark?.(
          'sniptale:video-review:deltaPublication:mutationCallbackStart'
        );
      }
      const tx = beginWriteTransaction(db);
      try {
        const pointHandle = await readWorkspacePointHead(tx, request.aggregateId);
        if (isStaleLegacyHead(pointHandle.head, request)) throw new VideoWorkspaceError('conflict');
        const head = parseFormat6Head(pointHandle.head, request.aggregateId);
        const sourceMediaId = head.sourceMediaId ?? request.aggregateId;
        const currentSourceAssetId = await readSourceAssetId(tx, sourceMediaId);
        if (head.sourceAssetId !== currentSourceAssetId)
          throw new VideoWorkspaceError('changed-source');

        const rawDraft: unknown = await tx
          .objectStore(VIDEO_WORKSPACE_DRAFTS_STORE)
          .get(request.aggregateId);
        let draft: VideoWorkspaceDraft | null =
          rawDraft === undefined ? null : parseVideoWorkspaceDraft(rawDraft, head.source.duration);
        if (rawDraft !== undefined && (!draft || draft.aggregateId !== request.aggregateId))
          throw new VideoWorkspaceError('invalid');

        // Idempotent lost-ACK replay check BEFORE revision conflict refusal.
        if (head.lastDelta?.requestToken === request.requestToken) {
          if (
            head.lastDelta.requestDigest === requestDigest &&
            head.lastDelta.ack.revision === head.revision &&
            head.lastDelta.ack.draftRevision === (draft?.revision ?? null) &&
            head.sourceAssetId === request.expectedSourceAssetId &&
            (!('expectedGeneration' in request) ||
              head.generation === request.expectedGeneration) &&
            head.project.lifecycle.trashedAt === undefined
          ) {
            await tx.done;
            return structuredClone(head.lastDelta.ack);
          }
          throw new VideoWorkspaceError('conflict');
        }

        // CAS + identity + trash checks.
        if (
          head.revision !== request.expectedRevision ||
          head.sourceAssetId !== request.expectedSourceAssetId ||
          ('expectedGeneration' in request && head.generation !== request.expectedGeneration) ||
          head.project.lifecycle.trashedAt !== undefined ||
          (draft?.revision ?? null) !== request.expectedDraftRevision
        ) {
          throw new VideoWorkspaceError('conflict');
        }

        const media = parseMediaLibraryEntry(
          await tx.objectStore(MEDIA_LIBRARY_STORE).get(sourceMediaId)
        );
        if (!media || !media.mimeType.startsWith('video/'))
          throw new VideoWorkspaceError('missing-media');
        const promotePrimaryIfTemporary = async (): Promise<void> => {
          if (media.lifecycle?.storageClass !== 'temporary') return;
          await promoteReviewPrimarySourceLifecycles(
            sourceMediaId,
            {
              media: tx.objectStore(MEDIA_LIBRARY_STORE),
              recordings: tx.objectStore(STORE_NAME),
            },
            Date.now()
          );
        };

        // Working state for this narrow transaction.
        const initialMinOpOrdinal = head.historyStart + 1;
        const initialMaxOpOrdinal = head.historyStart + head.historyLength;
        const initialRefCounts = { ...head.referenceCounts };
        const refCounts = { ...head.referenceCounts };
        const effectSnapshotRefCounts =
          head.effectSnapshotReferenceCounts !== undefined
            ? { ...head.effectSnapshotReferenceCounts }
            : undefined;
        const historyOperationIds = [...head.historyOperationIds];
        const effectSchemaMap = new Map(
          head.effectSchemas.map((schema) => [schema.snapshotId, schema])
        );
        let baselineSchemaVersion = head.baselineSchemaVersion;
        let cursor = head.cursor;
        let historyStart = head.historyStart;
        let historyLength = head.historyLength;
        let historyBytes = head.historyBytes;
        let totalCompactedOps = 0;
        let ui: VideoWorkspace['advanced']['ui'] = head.ui;
        let typing: VideoWorkspaceTyping | undefined = head.typing;
        let currentDoc: ReviewDocument | null = null;
        let currentDocDirty = false;
        let baselineState: BaselineRowState | null = null;
        let baselineDirty = false;
        let draftDirty = false;
        let changed = false;
        let hasNewResourceBinding = false;
        const pendingPuts = new Map<number, VideoWorkspaceHistoryRow>();
        const deleteOrdinals: number[] = [];
        const deleteSet = new Set<number>();
        const now = Math.max(Date.now(), head.updatedAt);

        const loadCurrentDoc = async (): Promise<ReviewDocument> => {
          if (currentDoc) return currentDoc;
          const raw = await readWorkspacePointRow(
            tx,
            pointHandle,
            request.aggregateId,
            WORKSPACE_CURRENT_DOCUMENT_ORDINAL
          );
          const validated = validateCurrentDocumentRow(
            raw,
            request.aggregateId,
            head.source.duration,
            head.currentDocumentDigest
          );
          if (
            head.typing !== undefined &&
            !validated.advancedContent.text?.fragments.some(
              (fragment) => fragment.id === head.typing!.target.fragmentId
            )
          ) {
            throw new VideoWorkspaceError('invalid');
          }
          currentDoc = validated;
          return currentDoc;
        };

        const loadBaseline = async (): Promise<BaselineRowState> => {
          if (baselineState) return baselineState;
          const raw = await readWorkspacePointRow(tx, pointHandle, request.aggregateId, 0);
          const validated = validateBaselineRow(
            raw,
            request.aggregateId,
            head.source.duration,
            baselineSchemaVersion,
            head.effectSchemas,
            effectSchemaMap
          );
          baselineState = validated;
          return baselineState;
        };

        const assertTouchedOp = (ordinal: number, op: ReviewOperation): ReviewOperation => {
          if (
            historyOperationIds[ordinal - historyStart - 1] !== op.id ||
            !reviewOperationSupportsBaselineSchema(op, baselineSchemaVersion)
          )
            throw new VideoWorkspaceError('invalid');
          return op;
        };

        const loadOpAt = async (ordinal: number): Promise<ReviewOperation> => {
          const pending = pendingPuts.get(ordinal);
          if (pending && 'operation' in pending) return assertTouchedOp(ordinal, pending.operation);
          const raw = await readWorkspacePointRow(tx, pointHandle, request.aggregateId, ordinal);
          return assertTouchedOp(
            ordinal,
            validateOperationRow(raw, request.aggregateId, ordinal, head.source.duration)
          );
        };

        const markDeleteOrdinal = async (ordinal: number): Promise<ReviewOperation> => {
          const pending = pendingPuts.get(ordinal);
          let op: ReviewOperation;
          if (pending && 'operation' in pending) {
            op = assertTouchedOp(ordinal, pending.operation);
            adjustReferenceCounts(refCounts, pending, -1);
            adjustEffectSnapshotReferenceCounts(effectSnapshotRefCounts, pending, -1);
            historyBytes -= reviewOperationEncodedBytes(op) + 1;
            pendingPuts.delete(ordinal);
          } else {
            const raw = await readWorkspacePointRow(tx, pointHandle, request.aggregateId, ordinal);
            op = assertTouchedOp(
              ordinal,
              validateOperationRow(raw, request.aggregateId, ordinal, head.source.duration)
            );
            adjustReferenceCounts(refCounts, raw, -1);
            adjustEffectSnapshotReferenceCounts(
              effectSnapshotRefCounts,
              { aggregateId: request.aggregateId, ordinal, operation: op },
              -1
            );
            historyBytes -= reviewOperationEncodedBytes(op) + 1;
          }
          if (
            ordinal >= initialMinOpOrdinal &&
            ordinal <= initialMaxOpOrdinal &&
            !deleteSet.has(ordinal)
          ) {
            deleteSet.add(ordinal);
            deleteOrdinals.push(ordinal);
          }
          return op;
        };

        const truncateRedoSuffix = async (): Promise<void> => {
          const redoCount = historyLength - cursor;
          if (redoCount <= 0) return;
          if (redoCount > MAX_NARROW_DELETE_SPAN)
            throw new NeedsFullFallbackError('large-redo-branch');
          for (let ord = historyStart + cursor + 1; ord <= historyStart + historyLength; ord++) {
            const removedOp = await markDeleteOrdinal(ord);
            if (head.effectSchemas.length > 0 && operationReferencesEffectSnapshot(removedOp)) {
              throw new NeedsFullFallbackError('redo-effect-snapshot-prune');
            }
          }
          historyLength = cursor;
          historyOperationIds.length = cursor;
        };

        const putOpRow = (ordinal: number, operation: ReviewOperation): void => {
          const row: VideoWorkspaceHistoryRow = {
            aggregateId: request.aggregateId,
            ordinal,
            operation,
          };
          pendingPuts.set(ordinal, row);
          adjustReferenceCounts(refCounts, row, 1);
          adjustEffectSnapshotReferenceCounts(effectSnapshotRefCounts, row, 1);
          historyBytes += reviewOperationEncodedBytes(operation) + 1;
        };

        const compactNarrowPrefixIfNeeded = async (): Promise<void> => {
          if (
            historyLength <= EDITOR_HISTORY_LIMITS.maxActions &&
            historyBytes <= EDITOR_HISTORY_LIMITS.maxBytes - 1
          ) {
            return;
          }
          if (cursor !== historyLength) {
            throw new NeedsFullFallbackError('compaction-with-redo');
          }
          const base = await loadBaseline();
          const previousBaselineSchemaVersion = baselineSchemaVersion;
          let foldedBaseline = base.baseline;
          adjustReferenceCounts(refCounts, base, -1);
          adjustEffectSnapshotReferenceCounts(effectSnapshotRefCounts, base, -1);
          while (
            historyLength > EDITOR_HISTORY_LIMITS.maxActions ||
            historyBytes > EDITOR_HISTORY_LIMITS.maxBytes - 1
          ) {
            if (cursor <= 0 || totalCompactedOps >= MAX_NARROW_COMPACT_OPS) {
              throw new NeedsFullFallbackError('large-compaction');
            }
            const oldestOrdinal = historyStart + 1;
            const oldestOp = await markDeleteOrdinal(oldestOrdinal);
            try {
              foldedBaseline = applyReviewOperation(foldedBaseline, oldestOp, head.source);
            } catch {
              throw new VideoWorkspaceError('invalid');
            }
            baselineSchemaVersion = foldedBaseline.advancedContent.schemaVersion;
            historyOperationIds.shift();
            historyStart += 1;
            historyLength -= 1;
            cursor -= 1;
            totalCompactedOps += 1;
          }
          if (!isValidBaselineSchemaVersion(baselineSchemaVersion)) {
            throw new VideoWorkspaceError('invalid');
          }
          if (baselineSchemaVersion < previousBaselineSchemaVersion) {
            throw new NeedsFullFallbackError('baseline-schema-downgrade');
          }
          validateEffectInstances(
            foldedBaseline.advancedContent.annotationEffects?.instances,
            effectSchemaMap,
            head.source.duration
          );
          baselineState = { ...base, baseline: foldedBaseline };
          adjustReferenceCounts(refCounts, baselineState, 1);
          adjustEffectSnapshotReferenceCounts(effectSnapshotRefCounts, baselineState, 1);
          baselineDirty = true;
          if (typing && historyLength === 0) {
            typing = { ...typing, operationId: null };
          }
          if (head.effectSchemas.length > 0) {
            const provenIds = new Set<string>();
            collectContentEffectSnapshotIds(foldedBaseline.advancedContent, provenIds);
            if (currentDoc) {
              collectContentEffectSnapshotIds(currentDoc.advancedContent, provenIds);
            }
            const provenByLayerA = head.effectSchemas.every((schema) =>
              provenIds.has(schema.snapshotId)
            );
            if (!provenByLayerA) {
              const provenByLayerB =
                effectSnapshotRefCounts !== undefined &&
                head.effectSchemas.every(
                  (schema) => (effectSnapshotRefCounts[schema.snapshotId] ?? 0) > 0
                );
              if (!provenByLayerB) {
                throw new NeedsFullFallbackError('compaction-effect-snapshots');
              }
            }
          }
        };

        try {
          for (const step of steps) {
            if (step.kind === 'append') {
              if (step.effectSnapshots !== undefined)
                throw new NeedsFullFallbackError('effect-snapshots');
              const op = canonicalizeAppendOperation(step.operation, head.source.duration);
              if (!reviewOperationSupportsBaselineSchema(op, baselineSchemaVersion)) {
                throw new VideoWorkspaceError('invalid');
              }
              if (historyOperationIds.slice(0, cursor).includes(op.id)) {
                throw new VideoWorkspaceError('invalid');
              }
              if (
                step.consumeDraftRevision !== undefined &&
                (!draft ||
                  draft.revision !== step.consumeDraftRevision ||
                  op.target !== 'annotation' ||
                  !sameReviewWorkspaceValue(op.after, draft.annotation) ||
                  !sameReviewWorkspaceValue(op.before, draft.before))
              ) {
                throw new VideoWorkspaceError('conflict');
              }
              if (op.target === 'advancedContent' || op.target === 'timelineDeleteBatch') {
                validateEffectInstances(
                  op.before.annotationEffects?.instances,
                  effectSchemaMap,
                  head.source.duration
                );
                validateEffectInstances(
                  op.after.annotationEffects?.instances,
                  effectSchemaMap,
                  head.source.duration
                );
                if (hasAddedContentResourceBinding(op.before, op.after)) {
                  hasNewResourceBinding = true;
                }
              }
              const doc = await loadCurrentDoc();
              let nextDoc: ReviewDocument;
              try {
                nextDoc = applyReviewOperation(doc, op, head.source);
                const segments = buildReviewTimeMap(head.source.duration, nextDoc.edits);
                if (
                  nextDoc.advancedContent.annotationEffects?.textClips?.some(
                    (clip) => clip.visualAnchor
                  ) &&
                  !reviewAnnotationTextWorkFitsSegments(
                    nextDoc.advancedContent.annotationEffects.textClips,
                    segments
                  )
                ) {
                  throw new VideoWorkspaceError('invalid');
                }
                validateEffectInstances(
                  nextDoc.advancedContent.annotationEffects?.instances,
                  effectSchemaMap,
                  head.source.duration
                );
              } catch (error) {
                if (error instanceof VideoWorkspaceError) throw error;
                throw new VideoWorkspaceError('invalid');
              }
              const storedOp = encodeAppendOperation(op, head.source.duration);
              await truncateRedoSuffix();
              const nextOrdinal = historyStart + cursor + 1;
              putOpRow(nextOrdinal, storedOp);
              historyOperationIds.push(storedOp.id);
              cursor += 1;
              historyLength = cursor;
              typing = undefined;
              currentDoc = nextDoc;
              currentDocDirty = true;
              if (step.consumeDraftRevision !== undefined) {
                draft = null;
                draftDirty = true;
              }
              await compactNarrowPrefixIfNeeded();
              changed = true;
            } else if (step.kind === 'ui') {
              const nextUi = parseWorkspaceUiState(step.ui);
              if (!nextUi) throw new VideoWorkspaceError('invalid');
              ui = nextUi;
              changed = true;
            } else if (step.kind === 'typing') {
              const change = parseVideoWorkspaceTypingChange(step.change);
              if (!change) throw new VideoWorkspaceError('invalid');
              const doc = await loadCurrentDoc();
              if (!sameReviewWorkspaceValue(change.before, doc.advancedContent))
                throw new VideoWorkspaceError('conflict');
              if (
                change.continuation &&
                (!typing ||
                  typing.actionId !== change.actionId ||
                  !sameReviewWorkspaceValue(typing.target, change.target))
              )
                throw new VideoWorkspaceError('conflict');
              if (!change.continuation && typing?.actionId === change.actionId)
                throw new VideoWorkspaceError('conflict');

              if (change.continuation && typing?.operationId === null) {
                const base = await loadBaseline();
                adjustReferenceCounts(refCounts, base, -1);
                adjustEffectSnapshotReferenceCounts(effectSnapshotRefCounts, base, -1);
                baselineState = {
                  ...base,
                  baseline: { ...doc, advancedContent: change.after },
                };
                adjustReferenceCounts(refCounts, baselineState, 1);
                adjustEffectSnapshotReferenceCounts(effectSnapshotRefCounts, baselineState, 1);
                baselineDirty = true;
                currentDoc = { ...doc, advancedContent: change.after };
                currentDocDirty = true;
                typing = { ...typing, writeId: change.writeId };
              } else if (change.continuation) {
                if (
                  cursor !== historyLength ||
                  cursor <= 0 ||
                  historyOperationIds[cursor - 1] !== change.actionId
                )
                  throw new VideoWorkspaceError('conflict');
                const tailOrdinal = historyStart + cursor;
                const existingPending = pendingPuts.get(tailOrdinal);
                let tailOp: ReviewOperation;
                if (existingPending && 'operation' in existingPending) {
                  tailOp = assertTouchedOp(tailOrdinal, existingPending.operation);
                  adjustReferenceCounts(refCounts, existingPending, -1);
                  adjustEffectSnapshotReferenceCounts(effectSnapshotRefCounts, existingPending, -1);
                  historyBytes -= reviewOperationEncodedBytes(tailOp) + 1;
                } else {
                  const rawTail = await readWorkspacePointRow(
                    tx,
                    pointHandle,
                    request.aggregateId,
                    tailOrdinal
                  );
                  tailOp = assertTouchedOp(
                    tailOrdinal,
                    validateOperationRow(
                      rawTail,
                      request.aggregateId,
                      tailOrdinal,
                      head.source.duration
                    )
                  );
                  adjustReferenceCounts(refCounts, rawTail, -1);
                  adjustEffectSnapshotReferenceCounts(
                    effectSnapshotRefCounts,
                    { aggregateId: request.aggregateId, ordinal: tailOrdinal, operation: tailOp },
                    -1
                  );
                  historyBytes -= reviewOperationEncodedBytes(tailOp) + 1;
                }
                if (tailOp.id !== change.actionId || tailOp.target !== 'advancedContent')
                  throw new VideoWorkspaceError('conflict');
                const coalesced: ReviewOperation = {
                  id: change.actionId,
                  at: tailOp.at,
                  target: 'advancedContent',
                  before: tailOp.before,
                  after: change.after,
                };
                putOpRow(tailOrdinal, coalesced);
                currentDoc = { ...doc, advancedContent: change.after };
                currentDocDirty = true;
                typing = {
                  actionId: change.actionId,
                  target: change.target,
                  writeId: change.writeId,
                  operationId: change.actionId,
                };
              } else {
                if (historyOperationIds.slice(0, cursor).includes(change.actionId))
                  throw new VideoWorkspaceError('invalid');
                await truncateRedoSuffix();
                const op: ReviewOperation = {
                  id: change.actionId,
                  at: change.at,
                  target: 'advancedContent',
                  before: change.before,
                  after: change.after,
                };
                const nextOrdinal = historyStart + cursor + 1;
                putOpRow(nextOrdinal, op);
                historyOperationIds.push(op.id);
                cursor += 1;
                historyLength = cursor;
                currentDoc = { ...doc, advancedContent: change.after };
                currentDocDirty = true;
                typing = {
                  actionId: change.actionId,
                  target: change.target,
                  writeId: change.writeId,
                  operationId: change.actionId,
                };
              }
              await compactNarrowPrefixIfNeeded();
              changed = true;
            } else if (step.kind === 'cursor') {
              if (step.direction === 'undo') {
                if (cursor === 0) {
                  if (typing !== undefined) {
                    typing = undefined;
                    changed = true;
                  }
                  continue;
                }
                const doc = await loadCurrentDoc();
                const op = await loadOpAt(historyStart + cursor);
                const inverted = invertSimpleOperation(op);
                if (!inverted) throw new NeedsFullFallbackError('complex-undo');
                if (op.target === 'advancedContent') {
                  validateEffectInstances(
                    op.before.annotationEffects?.instances,
                    effectSchemaMap,
                    head.source.duration
                  );
                  validateEffectInstances(
                    op.after.annotationEffects?.instances,
                    effectSchemaMap,
                    head.source.duration
                  );
                }
                try {
                  currentDoc = applyReviewOperation(doc, inverted, head.source);
                  validateEffectInstances(
                    currentDoc.advancedContent.annotationEffects?.instances,
                    effectSchemaMap,
                    head.source.duration
                  );
                } catch {
                  throw new VideoWorkspaceError('invalid');
                }
                cursor -= 1;
                typing = undefined;
                currentDocDirty = true;
                changed = true;
              } else if (step.direction === 'redo') {
                if (cursor >= historyLength) {
                  if (typing !== undefined) {
                    typing = undefined;
                    changed = true;
                  }
                  continue;
                }
                const doc = await loadCurrentDoc();
                const op = await loadOpAt(historyStart + cursor + 1);
                if (op.target === 'advancedContent' || op.target === 'timelineDeleteBatch') {
                  validateEffectInstances(
                    op.before.annotationEffects?.instances,
                    effectSchemaMap,
                    head.source.duration
                  );
                  validateEffectInstances(
                    op.after.annotationEffects?.instances,
                    effectSchemaMap,
                    head.source.duration
                  );
                }
                try {
                  currentDoc = applyReviewOperation(doc, op, head.source);
                  validateEffectInstances(
                    currentDoc.advancedContent.annotationEffects?.instances,
                    effectSchemaMap,
                    head.source.duration
                  );
                } catch {
                  throw new VideoWorkspaceError('invalid');
                }
                cursor += 1;
                typing = undefined;
                currentDocDirty = true;
                changed = true;
              } else {
                throw new NeedsFullFallbackError('cursor-jump');
              }
            } else if (step.kind === 'draft') {
              if (step.annotation === null) {
                if (draft !== null) {
                  draft = null;
                  draftDirty = true;
                  changed = true;
                }
              } else {
                const nextDraft = parseVideoWorkspaceDraft(
                  {
                    aggregateId: request.aggregateId,
                    revision: (draft?.revision ?? 0) + 1,
                    annotation: step.annotation,
                    before: step.before,
                    updatedAt: now,
                  },
                  head.source.duration
                );
                if (!nextDraft) throw new VideoWorkspaceError('invalid');
                draft = nextDraft;
                draftDirty = true;
                changed = true;
              }
            }
          }

          // Narrow prefix compaction if limits are still exceeded after the batch.
          if (changed) {
            await compactNarrowPrefixIfNeeded();
          }

          if (changed) {
            const hasAddedRef = Object.keys(refCounts).some((key) => !(key in initialRefCounts));
            if (hasAddedRef || hasNewResourceBinding) {
              throw new NeedsFullFallbackError('new-resource-binding');
            }
          }
        } catch (error) {
          if (error instanceof NeedsFullFallbackError) {
            if (!hasResourceLock) throw new NeedsResourceLockError();
            await promotePrimaryIfTemporary();
            const fallbackAck = await executeFullFallback(
              tx,
              request,
              requestDigest,
              steps,
              prepared,
              physicalDelete
            );
            if (physicalDelete.assetIds.length || physicalDelete.privateSources?.length)
              await tx.objectStore(ASSET_OPERATIONS_STORE).put(physicalDelete);
            await tx.done;
            return fallbackAck;
          }
          throw error;
        }

        if (!changed) {
          await tx.done;
          return buildCompactAck({
            aggregateId: request.aggregateId,
            revision: head.revision,
            draftRevision: draft?.revision ?? null,
            cursor,
            historyLength,
            historyStart,
            updatedAt: head.updatedAt,
            requestToken: request.requestToken,
            ...(typing ? { typing } : {}),
          });
        }

        // Check if any resources were removed; new refs/bindings already routed through full admission.
        const removedRefs = Object.keys(initialRefCounts).filter((key) => !(key in refCounts));
        const refsChanged = removedRefs.length > 0;
        if (refsChanged && !hasResourceLock) {
          throw new NeedsResourceLockError();
        }
        await promotePrimaryIfTemporary();
        if (removedRefs.length > 0) {
          await enqueuePrivateSourceRetirement(
            tx,
            removedRefs.map((ref) => ref.slice('project-asset:'.length)),
            physicalDelete
          );
        }

        const nextRevision = await allocateVideoReviewRevision(
          tx,
          request.aggregateId,
          head.revision + 1
        );

        // Sync capture: fast-defer only when active enrolled/pending with verified source ownership.
        const captureProfile = await readEnabledCaptureProfile(tx);
        let checkpointReceipt: SyncCheckpointReceipt | null = null;
        let shouldFastDefer =
          captureProfile !== null &&
          (await canFastDeferVideoReviewSync(tx, captureProfile, head, sourceMediaId, refsChanged));
        if (shouldFastDefer) {
          let deferred = false;
          checkpointReceipt = await captureCheckpointReceiptInTransaction(
            tx,
            { rootKind: 'video-review', rootId: request.aggregateId },
            async () => {
              deferred = await deferEnrolledVideoReviewCheckpointInTransaction(
                tx,
                request.aggregateId
              );
            }
          );
          if (!deferred) shouldFastDefer = false;
        }

        const compactAck = buildCompactAck({
          aggregateId: request.aggregateId,
          revision: nextRevision,
          draftRevision: draft?.revision ?? null,
          cursor,
          historyLength,
          historyStart,
          updatedAt: now,
          requestToken: request.requestToken,
          ...(typing ? { typing } : {}),
          checkpointReceipt,
        });

        const putRows: VideoWorkspaceHistoryRow[] = [];
        if (currentDocDirty && currentDoc) {
          putRows.push({
            aggregateId: request.aggregateId,
            ordinal: WORKSPACE_CURRENT_DOCUMENT_ORDINAL,
            document: currentDoc,
          });
        }
        if (baselineDirty && baselineState) {
          putRows.push(baselineState);
        }
        for (const row of pendingPuts.values()) {
          putRows.push(row);
        }

        const nextCurrentDocumentDigest =
          currentDocDirty && currentDoc
            ? computeReviewDocumentDigest(currentDoc)
            : head.currentDocumentDigest;
        const nextHead: VideoWorkspaceHead = {
          aggregateId: request.aggregateId,
          ...(head.generation !== undefined ? { generation: head.generation } : {}),
          ...(head.sourceMediaId !== undefined ? { sourceMediaId: head.sourceMediaId } : {}),
          formatVersion: 6,
          project: head.project,
          ui,
          ...(typing !== undefined ? { typing } : {}),
          source: head.source,
          sourceAssetId: head.sourceAssetId,
          revision: nextRevision,
          cursor,
          historyStart,
          historyLength,
          historyBytes,
          historyOperationIds,
          effectSchemas: head.effectSchemas,
          baselineSchemaVersion,
          currentDocumentDigest: nextCurrentDocumentDigest,
          referenceCounts: refCounts,
          ...(effectSnapshotRefCounts !== undefined
            ? { effectSnapshotReferenceCounts: effectSnapshotRefCounts }
            : {}),
          lastDelta: {
            requestToken: request.requestToken,
            requestDigest,
            ack: compactAck,
          },
          usageReferenceKeys: buildHeadUsageKeys(
            request.aggregateId,
            head.sourceMediaId,
            refCounts
          ),
          createdAt: head.createdAt,
          updatedAt: now,
        };

        if (draftDirty) {
          if (draft) await tx.objectStore(VIDEO_WORKSPACE_DRAFTS_STORE).put(draft);
          else await tx.objectStore(VIDEO_WORKSPACE_DRAFTS_STORE).delete(request.aggregateId);
        }

        const finalDeleteOrdinals = deleteOrdinals.filter((ordinal) => !pendingPuts.has(ordinal));
        const committed = await commitWorkspacePointDelta(tx, pointHandle, {
          aggregateId: request.aggregateId,
          deleteOrdinals: finalDeleteOrdinals,
          putRows,
          head: nextHead,
        });
        if (!committed) throw new VideoWorkspaceError('invalid');

        // Full sync capture runs after rows & head are written when immediate or un-enrolled.
        let finalAck = compactAck;
        if (captureProfile !== null && !shouldFastDefer) {
          const postCommitReceipt = await captureCheckpointReceiptInTransaction(
            tx,
            { rootKind: 'video-review', rootId: request.aggregateId },
            () => captureVideoReviewInTransaction(tx, request.aggregateId)
          );
          if (postCommitReceipt) {
            finalAck = buildCompactAck({
              aggregateId: request.aggregateId,
              revision: nextRevision,
              draftRevision: draft?.revision ?? null,
              cursor,
              historyLength,
              historyStart,
              updatedAt: now,
              requestToken: request.requestToken,
              ...(typing ? { typing } : {}),
              checkpointReceipt: postCommitReceipt,
            });
            await tx.objectStore(VIDEO_WORKSPACES_STORE).put({
              ...nextHead,
              lastDelta: {
                requestToken: request.requestToken,
                requestDigest,
                ack: finalAck,
              },
            });
          }
        }

        if (physicalDelete.assetIds.length || physicalDelete.privateSources?.length)
          await tx.objectStore(ASSET_OPERATIONS_STORE).put(physicalDelete);

        await tx.done;
        return finalAck;
      } catch (error) {
        try {
          tx.abort();
        } catch {
          /* Transaction may already be inactive. */
        }
        await tx.done.catch(() => undefined);
        throw error;
      }
    });
    if (physicalDelete.assetIds.length || physicalDelete.privateSources?.length)
      await completePhysicalDeleteOperation(physicalDelete, lifecyclePermit).catch(() => undefined);
    return ack;
  };

  if (deltaRequiresPrewriteResourceLock(steps)) {
    return runWithDurableAssetLifecycleLock(async (permit) =>
      runAttempt(
        await prepareDeltaReadySources(request.aggregateId, requestedEffectSnapshots),
        true,
        permit
      )
    );
  }
  try {
    return await runAttempt({ assets: new Map(), libraryAudioClaims: [] }, false);
  } catch (error) {
    if (error instanceof NeedsResourceLockError) {
      return runWithDurableAssetLifecycleLock(async (permit) =>
        runAttempt(
          await prepareDeltaReadySources(request.aggregateId, requestedEffectSnapshots),
          true,
          permit
        )
      );
    }
    throw error;
  }
}
