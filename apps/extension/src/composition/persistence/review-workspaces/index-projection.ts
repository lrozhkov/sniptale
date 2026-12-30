import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  UNKNOWN_HISTORY_REFERENCES,
  ROW_REFERENCE_FIELD,
  rowReferenceKey,
  stripRowIndexMetadata,
  stripRowReferenceMetadata,
  withRowReferenceMetadata,
} from '../infrastructure/indexed-db/row-index-contract';
import { createQuickEditAdvancedState } from '../../../features/video/review/advanced/defaults';
import type {
  QuickEditAdvancedContent,
  QuickEditAdvancedState,
} from '../../../features/video/review/advanced/types';
import { collectSequenceReferences } from '../../../features/video/review/montage/references';
import {
  parseReviewSequence,
  parseSequenceOperation,
} from '../../../features/video/review/montage/parser';
import { collectReviewAssetReferences } from './asset-refs';
import type { ReviewDocument, ReviewOperation } from '../../../features/video/review/types';
import type { ReviewOperationLifetime } from '../../../features/video/review/validation';
import { isRampStorageVersion, type RampWorkspace, type VideoWorkspace } from './contracts';
import { readSpeedRamps } from '../../../features/video/review/speed-ramp-storage';
import { reviewWorkspaceUsageKeys } from '../media-library/usage-index-keys';
import { sameReviewWorkspaceValue } from './history-retention';
import {
  deepFreezeReviewWorkspaceValue as deepFreeze,
  getAdmittedVideoWorkspaceDocument,
  getAdmittedVideoWorkspaceSnapshot,
  inspectVideoWorkspace,
} from './parser';
import { parseReviewAnnotationEffectSchemaDescriptors } from '../../../features/video/review/annotation-effects/validation';
import {
  WORKSPACE_CURRENT_DOCUMENT_ORDINAL,
  WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL,
  isValidBaselineSchemaVersion,
  isValidCurrentDocumentDigest,
  isValidEffectSnapshotReferenceCounts,
  isValidHistoryOperationIds,
  isValidReferenceCounts,
  materializeAndInspectWorkspaceStorage,
  materializeWorkspaceStorage,
  parseFormat6HeadTyping,
  parseWorkspaceUiState,
  projectAssetRowKeys as projectAssetKeysFromRefs,
  workspaceStorageBaselineRow,
  workspaceStorageCurrentDocumentRow,
  workspaceStorageEffectSnapshotsRow,
  workspaceStorageHead,
  type VideoWorkspaceHead,
  type VideoWorkspaceHistoryRow,
} from './storage-format';

export const WORKSPACE_HEAD_STORE = 'video_workspaces';
export const WORKSPACE_HISTORY_STORE = 'video_workspace_history';
interface WorkspaceIndexCursor {
  readonly value: unknown;
  update?: ((value: unknown) => Promise<unknown>) | undefined;
  continue(): Promise<WorkspaceIndexCursor | null>;
}

/** The existing native transaction supplies only these scoped source capabilities. */
export interface WorkspaceIndexTransaction {
  objectStore(name: string): {
    get(key: IDBValidKey): Promise<unknown>;
    index(name: string): { getAll(key: IDBValidKey): Promise<unknown[]> };
    put?: ((value: unknown, key?: IDBValidKey) => Promise<IDBValidKey>) | undefined;
    add?: ((value: unknown, key?: IDBValidKey) => Promise<IDBValidKey>) | undefined;
    delete?: ((key: IDBValidKey | IDBKeyRange) => Promise<void>) | undefined;
    clear?: (() => Promise<void>) | undefined;
    openCursor(): Promise<WorkspaceIndexCursor | null>;
  };
}

export interface WorkspaceStorageDelta {
  readonly aggregateId: string;
  readonly deleteOrdinals: readonly number[];
  readonly putRows: readonly VideoWorkspaceHistoryRow[];
  readonly head: VideoWorkspaceHead;
  readonly admittedWorkspace?: VideoWorkspace | undefined;
}

interface WorkspaceIndexTransactionBinding {
  readonly mode: IDBTransactionMode;
  readonly afterPending: <T>(run: () => Promise<T>) => Promise<T>;
  readonly serialized: <T>(run: () => Promise<T>) => Promise<T>;
  readonly isAborted: () => boolean;
}

interface AdmittedWorkspaceRead {
  readonly txToken: symbol;
  readonly aggregateId: string;
  readonly version: string;
  readonly ordinals: ReadonlySet<number>;
  readonly rowsByOrdinal: ReadonlyMap<number, Record<string, unknown>>;
  readonly verifiedOperationsByOrdinal: ReadonlyMap<number, ReviewOperation> | null;
  readonly sourceDuration: number | null;
  readonly hasFullRawRows: boolean;
}

export interface AdmittedWorkspaceSnapshotRead {
  readonly storage: { head: unknown; rows: unknown[]; logical: unknown };
  readonly inspected: ReturnType<typeof inspectVideoWorkspace> | null;
}

export interface WorkspacePointDelta {
  readonly aggregateId: string;
  readonly deleteOrdinals: readonly number[];
  readonly putRows: readonly VideoWorkspaceHistoryRow[];
  readonly head: VideoWorkspaceHead;
}

export interface AdmittedWorkspacePointHead {
  readonly head: unknown;
}

interface AdmittedWorkspacePointFact {
  readonly txToken: symbol;
  readonly aggregateId: string;
  readonly version: string;
}

interface WorkspaceIndexAdmission {
  read(aggregateId: string): Promise<{ head: unknown; rows: unknown[]; logical: unknown }>;
  readAndInspect(
    aggregateId: string,
    operationLifetime: ReviewOperationLifetime,
    alignWith?: unknown
  ): Promise<AdmittedWorkspaceSnapshotRead>;
  commitDelta(storage: object, delta: WorkspaceStorageDelta): Promise<boolean>;
  readPointHead(aggregateId: string): Promise<AdmittedWorkspacePointHead>;
  readPointRow(handle: object, ordinal: number): Promise<unknown>;
  commitPointDelta(handle: object, delta: WorkspacePointDelta): Promise<boolean>;
}

const txAdmissions = new WeakMap<object, WorkspaceIndexAdmission>();
const admittedReads = new WeakMap<object, AdmittedWorkspaceRead>();
const admittedPointReads = new WeakMap<object, AdmittedWorkspacePointFact>();
const EMPTY_ADVANCED_STATE = createQuickEditAdvancedState();

function sameReferenceKeys(left: unknown, right: readonly string[]): boolean {
  return (
    Array.isArray(left) &&
    left.length === right.length &&
    right.every((key, index) => left[index] === key)
  );
}

function isReviewContentRecord(value: unknown): value is QuickEditAdvancedContent {
  return (
    isRecord(value) &&
    isRecord(value['audio']) &&
    Array.isArray(value['audio']['music']) &&
    Array.isArray(value['audio']['voiceover'])
  );
}

function isReviewBaselineRecord(value: unknown): value is ReviewDocument {
  return isRecord(value) && isReviewContentRecord(value['advancedContent']);
}

function isReviewAdvancedRecord(value: unknown): value is QuickEditAdvancedState {
  return isReviewContentRecord(value);
}

function isReviewEffectSnapshotsRecord(
  value: unknown
): value is NonNullable<VideoWorkspace['effectSnapshots']> {
  return (
    Array.isArray(value) &&
    value.every(
      (snapshot) =>
        isRecord(snapshot) &&
        Array.isArray(snapshot['assets']) &&
        snapshot['assets'].every((asset) => isRecord(asset) && typeof asset['assetId'] === 'string')
    )
  );
}

/** Projects per-row retention reference keys for a single physical history row. */
export function projectWorkspaceHistoryRowReferenceKeys(row: unknown): string[] {
  const stripped = stripRowReferenceMetadata(row);
  if (
    !isRecord(stripped) ||
    typeof stripped['aggregateId'] !== 'string' ||
    !stripped['aggregateId'] ||
    typeof stripped['ordinal'] !== 'number' ||
    !Number.isSafeInteger(stripped['ordinal']) ||
    stripped['ordinal'] < WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL
  ) {
    return [UNKNOWN_HISTORY_REFERENCES];
  }
  const ordinal = stripped['ordinal'];
  try {
    if (ordinal === WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL) {
      if (
        !Object.keys(stripped).every(
          (key) => key === 'aggregateId' || key === 'ordinal' || key === 'effectSnapshots'
        ) ||
        !isReviewEffectSnapshotsRecord(stripped['effectSnapshots'])
      ) {
        return [UNKNOWN_HISTORY_REFERENCES];
      }
      return projectAssetKeysFromRefs(
        collectReviewAssetReferences({
          advanced: EMPTY_ADVANCED_STATE,
          history: [],
          effectSnapshots: stripped['effectSnapshots'],
        })
      );
    }
    if (ordinal === WORKSPACE_CURRENT_DOCUMENT_ORDINAL) {
      if (
        !isRecord(stripped['document']) ||
        !Object.keys(stripped).every(
          (key) => key === 'aggregateId' || key === 'ordinal' || key === 'document'
        )
      ) {
        return [UNKNOWN_HISTORY_REFERENCES];
      }
      const sequence =
        'sequence' in stripped['document']
          ? parseReviewSequence(stripped['document']['sequence'])
          : undefined;
      if (sequence === null) return [UNKNOWN_HISTORY_REFERENCES];
      const content = stripped['document']['advancedContent'];
      if (!isReviewContentRecord(content)) {
        return [UNKNOWN_HISTORY_REFERENCES];
      }
      return projectAssetKeysFromRefs(
        collectReviewAssetReferences({
          advanced: EMPTY_ADVANCED_STATE,
          baseline: {
            annotations: [],
            edits: [],
            canvasComments: [],
            advancedContent: content,
            ...(sequence ? { sequence } : {}),
          },
          history: [],
        })
      );
    }
    if (ordinal === 0) {
      if ('operation' in stripped || 'document' in stripped) return [UNKNOWN_HISTORY_REFERENCES];
      const effectSnapshots = stripped['effectSnapshots'];
      if (effectSnapshots !== undefined && !isReviewEffectSnapshotsRecord(effectSnapshots)) {
        return [UNKNOWN_HISTORY_REFERENCES];
      }
      if ('baseline' in stripped) {
        if (!isReviewBaselineRecord(stripped['baseline']) || 'advanced' in stripped) {
          return [UNKNOWN_HISTORY_REFERENCES];
        }
        if (
          'sequence' in stripped['baseline'] &&
          !parseReviewSequence(stripped['baseline'].sequence)
        )
          return [UNKNOWN_HISTORY_REFERENCES];
        const recoveryV1 = stripped['recoveryV1'];
        if (recoveryV1 !== undefined && typeof recoveryV1 !== 'string') {
          return [UNKNOWN_HISTORY_REFERENCES];
        }
        return projectAssetKeysFromRefs(
          collectReviewAssetReferences({
            advanced:
              recoveryV1 === undefined
                ? EMPTY_ADVANCED_STATE
                : { ...EMPTY_ADVANCED_STATE, recoveryV1 },
            baseline: stripped['baseline'],
            history: [],
            ...(effectSnapshots !== undefined ? { effectSnapshots } : {}),
          })
        );
      }
      if ('advanced' in stripped) {
        if (!isReviewAdvancedRecord(stripped['advanced']) || 'ui' in stripped) {
          return [UNKNOWN_HISTORY_REFERENCES];
        }
        return projectAssetKeysFromRefs(
          collectReviewAssetReferences({
            advanced: stripped['advanced'],
            history: [],
            ...(effectSnapshots !== undefined ? { effectSnapshots } : {}),
          })
        );
      }
      return [UNKNOWN_HISTORY_REFERENCES];
    }
    if (
      !isRecord(stripped['operation']) ||
      'advanced' in stripped ||
      'effectSnapshots' in stripped ||
      'baseline' in stripped ||
      'ui' in stripped ||
      'document' in stripped
    ) {
      return [UNKNOWN_HISTORY_REFERENCES];
    }
    const operation = stripped['operation'];
    const target = operation['target'];
    if (target === 'sequence') {
      const parsed = parseSequenceOperation(operation);
      if (!parsed) return [UNKNOWN_HISTORY_REFERENCES];
      return projectAssetKeysFromRefs(
        collectReviewAssetReferences({
          advanced: EMPTY_ADVANCED_STATE,
          history: [parsed],
        })
      );
    }
    if (
      target === 'advancedContent' ||
      target === 'timelineDeleteBatch' ||
      target === 'timelineInsertBatch'
    ) {
      if (!isRecord(operation['before']) || !isRecord(operation['after'])) {
        return [UNKNOWN_HISTORY_REFERENCES];
      }
      return projectAssetKeysFromRefs(
        collectReviewAssetReferences({
          advanced: EMPTY_ADVANCED_STATE,
          history: [operation as unknown as ReviewOperation],
        })
      );
    }
    if (
      target === 'annotation' ||
      target === 'edit' ||
      target === 'editBatch' ||
      target === 'canvasComment' ||
      target === 'sourceAudio'
    ) {
      return [];
    }
    return [UNKNOWN_HISTORY_REFERENCES];
  } catch {
    return [UNKNOWN_HISTORY_REFERENCES];
  }
}

function collectAdmittedWorkspaceReadRows(
  aggregateId: string,
  rawHead: unknown,
  rawRows: readonly unknown[],
  strippedRows: readonly unknown[],
  skipRawRowOrdinals?: ReadonlyMap<number, unknown>
): { ordinals: Set<number>; rowsByOrdinal: Map<number, Record<string, unknown>> } | null {
  if (!isRecord(rawHead) || rawHead['aggregateId'] !== aggregateId) return null;
  if (isRampStorageVersion(rawHead['formatVersion'])) return null;
  const isFormat6 = rawHead['formatVersion'] === 6;
  const hasSeparateSnapshots = rawHead['formatVersion'] === 7 || rawHead['formatVersion'] === 8;
  if (hasSeparateSnapshots && typeof rawHead['hasEffectSnapshotsRow'] !== 'boolean') return null;
  const hasPerRowReferences = isFormat6 || hasSeparateSnapshots;
  const hasEffectSnapshotsRow = hasSeparateSnapshots && rawHead['hasEffectSnapshotsRow'] === true;
  const minOrdinal = hasEffectSnapshotsRow
    ? WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL
    : hasPerRowReferences
      ? WORKSPACE_CURRENT_DOCUMENT_ORDINAL
      : 0;
  const headKeys = rawHead[ROW_REFERENCE_FIELD];
  if (!Array.isArray(headKeys) || headKeys.includes(UNKNOWN_HISTORY_REFERENCES)) return null;
  if (rawRows.length !== strippedRows.length) return null;
  const ordinals = new Set<number>();
  const rowsByOrdinal = new Map<number, Record<string, unknown>>();
  for (let index = 0; index < rawRows.length; index++) {
    const row = rawRows[index];
    const stripped = strippedRows[index];
    if (
      !isRecord(row) ||
      !isRecord(stripped) ||
      row['aggregateId'] !== aggregateId ||
      typeof row['ordinal'] !== 'number' ||
      !Number.isSafeInteger(row['ordinal']) ||
      row['ordinal'] < minOrdinal ||
      ordinals.has(row['ordinal'])
    )
      return null;
    const rowKeys = row[ROW_REFERENCE_FIELD];
    if (
      !Array.isArray(rowKeys) ||
      (hasPerRowReferences ? rowKeys.includes(UNKNOWN_HISTORY_REFERENCES) : rowKeys.length > 0)
    )
      return null;
    const ordinal = row['ordinal'];
    ordinals.add(ordinal);
    if (!skipRawRowOrdinals?.has(ordinal)) rowsByOrdinal.set(ordinal, stripped);
  }
  if (
    !ordinals.has(0) ||
    !rowsByOrdinal.has(0) ||
    (hasPerRowReferences &&
      (!ordinals.has(WORKSPACE_CURRENT_DOCUMENT_ORDINAL) ||
        !rowsByOrdinal.has(WORKSPACE_CURRENT_DOCUMENT_ORDINAL))) ||
    (hasSeparateSnapshots &&
      (ordinals.has(WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL) !== hasEffectSnapshotsRow ||
        rowsByOrdinal.has(WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL) !== hasEffectSnapshotsRow))
  )
    return null;
  return { ordinals, rowsByOrdinal };
}

function createAdmittedWorkspaceRead(
  txToken: symbol,
  aggregateId: string,
  version: string,
  rawHead: unknown,
  rawRows: readonly unknown[],
  strippedRows: readonly unknown[]
): AdmittedWorkspaceRead | null {
  const collected = collectAdmittedWorkspaceReadRows(aggregateId, rawHead, rawRows, strippedRows);
  if (!collected) return null;
  return Object.freeze({
    txToken,
    aggregateId,
    version,
    ...collected,
    verifiedOperationsByOrdinal: null,
    sourceDuration: null,
    hasFullRawRows: true,
  });
}

function createAlignedAdmittedWorkspaceRead(
  txToken: symbol,
  aggregateId: string,
  version: string,
  rawHead: unknown,
  rawRows: readonly unknown[],
  strippedRows: readonly unknown[],
  verifiedOperationsByOrdinal: ReadonlyMap<number, ReviewOperation>,
  sourceDuration: number
): AdmittedWorkspaceRead | null {
  if (
    verifiedOperationsByOrdinal.has(0) ||
    verifiedOperationsByOrdinal.has(WORKSPACE_CURRENT_DOCUMENT_ORDINAL) ||
    verifiedOperationsByOrdinal.has(WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL)
  )
    return null;
  const collected = collectAdmittedWorkspaceReadRows(
    aggregateId,
    rawHead,
    rawRows,
    strippedRows,
    verifiedOperationsByOrdinal
  );
  if (!collected) return null;
  return Object.freeze({
    txToken,
    aggregateId,
    version,
    ...collected,
    verifiedOperationsByOrdinal,
    sourceDuration,
    hasFullRawRows: false,
  });
}

function deriveWorkspaceReferenceKeys(workspace: VideoWorkspace | RampWorkspace): string[] {
  const keys = new Set([rowReferenceKey('media', workspace.aggregateId)]);
  if (workspace.baseline?.sequence) {
    const changes = workspace.history.flatMap((op) =>
      op.target === 'sequence' ? [op.change] : []
    );
    const references = collectSequenceReferences(workspace.baseline.sequence, undefined, changes);
    for (const id of references.retained.media.keys()) keys.add(rowReferenceKey('media', id));
  } else {
    keys.add(rowReferenceKey('media', workspace.sourceMediaId ?? workspace.aggregateId));
  }
  for (const ref of collectReviewAssetReferences(workspace)) {
    if (ref.startsWith('project-asset:'))
      keys.add(rowReferenceKey('project-asset', ref.slice('project-asset:'.length)));
  }
  return [...keys];
}

function stripHeadSummaryFields(head: unknown): Record<string, unknown> | null {
  const cleaned = stripRowReferenceMetadata(head);
  if (!isRecord(cleaned)) return null;
  const { usageReferenceKeys: _ignored, lastDelta: _lastDelta, ...rest } = cleaned;
  return rest;
}

function physicalDeltaMatchesAdmittedWorkspace(
  head: VideoWorkspaceHead,
  fact: AdmittedWorkspaceRead,
  nextOrdinals: ReadonlySet<number>,
  putRowsByOrdinal: ReadonlyMap<number, VideoWorkspaceHistoryRow>,
  workspace: VideoWorkspace
): boolean {
  if (!isRecord(head) || head['aggregateId'] !== workspace.aggregateId) return false;
  const complete = workspace.baseline !== undefined;
  let historyStart = 0;
  if (complete) {
    const start = head['historyStart'];
    if (
      typeof start !== 'number' ||
      !Number.isSafeInteger(start) ||
      start < 0 ||
      !Number.isSafeInteger(start + workspace.history.length)
    )
      return false;
    historyStart = start;
  } else if ('historyStart' in head) {
    return false;
  }
  const admittedDocument = getAdmittedVideoWorkspaceDocument(workspace);
  const actualHead = stripHeadSummaryFields(head);
  const expectedHead = stripHeadSummaryFields(
    workspaceStorageHead(workspace, [], historyStart, admittedDocument ?? undefined)
  );
  if (!actualHead || !expectedHead || !sameReviewWorkspaceValue(actualHead, expectedHead))
    return false;
  const hasSeparateSnapshots = head['formatVersion'] === 7 || head['formatVersion'] === 8;
  const expectedEffectSnapshotsRow = hasSeparateSnapshots
    ? workspaceStorageEffectSnapshotsRow(workspace)
    : null;
  if (
    nextOrdinals.size !==
    workspace.history.length + (hasSeparateSnapshots ? (expectedEffectSnapshotsRow ? 3 : 2) : 1)
  )
    return false;
  if (hasSeparateSnapshots) {
    const currentRow =
      putRowsByOrdinal.get(WORKSPACE_CURRENT_DOCUMENT_ORDINAL) ??
      fact.rowsByOrdinal.get(WORKSPACE_CURRENT_DOCUMENT_ORDINAL);
    if (
      !currentRow ||
      !sameReviewWorkspaceValue(
        stripRowReferenceMetadata(currentRow),
        workspaceStorageCurrentDocumentRow(workspace, admittedDocument ?? undefined)
      )
    )
      return false;
    if (expectedEffectSnapshotsRow) {
      const effectSnapshotsRow =
        putRowsByOrdinal.get(WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL) ??
        fact.rowsByOrdinal.get(WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL);
      if (
        !effectSnapshotsRow ||
        !sameReviewWorkspaceValue(
          stripRowReferenceMetadata(effectSnapshotsRow),
          expectedEffectSnapshotsRow
        )
      )
        return false;
    } else if (nextOrdinals.has(WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL)) {
      return false;
    }
  } else if (
    nextOrdinals.has(WORKSPACE_CURRENT_DOCUMENT_ORDINAL) ||
    nextOrdinals.has(WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL)
  ) {
    return false;
  }
  const baselineRow = putRowsByOrdinal.get(0) ?? fact.rowsByOrdinal.get(0);
  if (
    !baselineRow ||
    !sameReviewWorkspaceValue(
      stripRowReferenceMetadata(baselineRow),
      workspaceStorageBaselineRow(workspace)
    )
  )
    return false;
  for (let index = 0; index < workspace.history.length; index++) {
    const ordinal = historyStart + index + 1;
    if (!nextOrdinals.has(ordinal)) return false;
    const putRow = putRowsByOrdinal.get(ordinal);
    if (putRow !== undefined) {
      if (
        !sameReviewWorkspaceValue(stripRowReferenceMetadata(putRow), {
          aggregateId: workspace.aggregateId,
          ordinal,
          operation: workspace.history[index],
        })
      )
        return false;
      continue;
    }
    const verifiedOperation = fact.verifiedOperationsByOrdinal?.get(ordinal);
    if (verifiedOperation !== undefined) {
      if (
        fact.sourceDuration !== workspace.source.duration ||
        !Object.is(verifiedOperation, workspace.history[index])
      )
        return false;
      continue;
    }
    const retainedRow = fact.rowsByOrdinal.get(ordinal);
    if (
      !retainedRow ||
      !sameReviewWorkspaceValue(stripRowReferenceMetadata(retainedRow), {
        aggregateId: workspace.aggregateId,
        ordinal,
        operation: workspace.history[index],
      })
    )
      return false;
  }
  return true;
}

/** Reads workspace storage through the confined transaction-scoped admission if present. */
export function readAdmittedWorkspaceStorage(
  tx: object,
  aggregateId: string
): Promise<{ head: unknown; rows: unknown[]; logical: unknown }> | null {
  const admission = txAdmissions.get(tx);
  return admission ? admission.read(aggregateId) : null;
}

/** Reads and inspects workspace storage inside the confined transaction-scoped admission. */
export function readAdmittedWorkspaceSnapshot(
  tx: object,
  aggregateId: string,
  operationLifetime: ReviewOperationLifetime,
  alignWith?: unknown
): Promise<AdmittedWorkspaceSnapshotRead> | null {
  const admission = txAdmissions.get(tx);
  return admission ? admission.readAndInspect(aggregateId, operationLifetime, alignWith) : null;
}

/** Commits a canonical delta directly when exact in-transaction read facts remain valid. */
export function commitAdmittedWorkspaceDelta(
  tx: object,
  storage: object,
  delta: WorkspaceStorageDelta
): Promise<boolean> | null {
  const admission = txAdmissions.get(tx);
  return admission ? admission.commitDelta(storage, delta) : null;
}

/** Point-reads only the Format 6 head inside the confined transaction-scoped authority. */
export function readAdmittedWorkspacePointHead(
  tx: object,
  aggregateId: string
): Promise<AdmittedWorkspacePointHead> | null {
  const admission = txAdmissions.get(tx);
  return admission ? admission.readPointHead(aggregateId) : null;
}

/** Point-reads one Format 6 history row bound to an active point-head handle. */
export function readAdmittedWorkspacePointRow(
  tx: object,
  handle: object,
  ordinal: number
): Promise<unknown> | null {
  const admission = txAdmissions.get(tx);
  return admission ? admission.readPointRow(handle, ordinal) : null;
}

/** Commits a narrow Format 6 point delta with exact per-row and head reference keys. */
export function commitAdmittedWorkspacePointDelta(
  tx: object,
  handle: object,
  delta: WorkspacePointDelta
): Promise<boolean> | null {
  const admission = txAdmissions.get(tx);
  return admission ? admission.commitPointDelta(handle, delta) : null;
}

function hasWorkspaceSummaries(head: unknown): head is Record<string, unknown> {
  return (
    isRecord(head) &&
    (head['formatVersion'] === 6 ||
      head['formatVersion'] === 7 ||
      head['formatVersion'] === 8 ||
      isRampStorageVersion(head['formatVersion']))
  );
}

function invalidateHeadSummaries(raw: unknown): unknown {
  if (!hasWorkspaceSummaries(raw)) return raw;
  const {
    hasEffectSnapshotsRow: _hasEffectSnapshotsRow,
    historyBytes: _bytes,
    historyOperationIds: _opIds,
    effectSchemas: _effectSchemas,
    baselineSchemaVersion: _baselineSchemaVersion,
    currentDocumentDigest: _currentDocumentDigest,
    referenceCounts: _refCounts,
    effectSnapshotReferenceCounts: _effectSnapshotReferenceCounts,
    lastDelta: _lastDelta,
    ...rest
  } = raw;
  return isRampStorageVersion(raw['formatVersion']) ? { ...rest, usageReferenceKeys: [] } : rest;
}

/** A ramp row has no independent authority. Derive both indexes from the complete verified set. */
function projectWorkspaceIndexes(raw: unknown, rows: readonly unknown[]) {
  const head = stripRowReferenceMetadata(raw);
  const history = rows.map(stripRowReferenceMetadata);
  if (isRecord(head) && isRampStorageVersion(head['formatVersion'])) {
    const { inspected } = materializeAndInspectWorkspaceStorage(head, history, readSpeedRamps);
    if (inspected?.workspace) {
      return {
        head: {
          ...head,
          usageReferenceKeys: reviewWorkspaceUsageKeys(inspected.workspace, inspected.document),
        },
        keys: deriveWorkspaceReferenceKeys(inspected.workspace),
      };
    }
  } else {
    const { logical, inspected } = materializeAndInspectWorkspaceStorage(
      head,
      history,
      'transient'
    );
    const { workspace } = inspected ?? inspectVideoWorkspace(logical, 'transient');
    if (workspace) return { head, keys: deriveWorkspaceReferenceKeys(workspace) };
  }
  return { head: invalidateHeadSummaries(head), keys: [UNKNOWN_HISTORY_REFERENCES] };
}

/** Scoped history admission uses the caller's native transaction, never an imported summary. */
export function projectWorkspaceReferenceKeys(head: unknown, rows: readonly unknown[]): string[] {
  return projectWorkspaceIndexes(head, rows).keys;
}

/** Head admission clears changed history and previously unadmitted rows from earlier transactions. */
export function createWorkspaceIndexMutation(tx: WorkspaceIndexTransaction) {
  const txToken = Symbol('workspace-index-tx');
  const pending = new Map<string, Set<number>>();
  const invalidated = new Set<string>();
  const aggregateVersions = new Map<string, number>();
  let globalVersion = 0;
  const versionFor = (aggregateId: string) =>
    `${globalVersion}:${aggregateVersions.get(aggregateId) ?? 0}`;
  const bumpAggregate = (aggregateId: string | undefined) => {
    if (typeof aggregateId === 'string') {
      aggregateVersions.set(aggregateId, (aggregateVersions.get(aggregateId) ?? 0) + 1);
    } else {
      globalVersion++;
    }
  };
  const history = () => tx.objectStore(WORKSPACE_HISTORY_STORE);
  const heads = () => tx.objectStore(WORKSPACE_HEAD_STORE);
  const write = (
    name: string,
    value: unknown,
    method: 'put' | 'add' = 'put',
    key?: IDBValidKey
  ): Promise<IDBValidKey> => {
    const store = tx.objectStore(name);
    const request = store[method];
    if (!request) throw new Error('Workspace index requires a writable transaction.');
    return request.call(store, value, key);
  };
  const remove = (name: string, key: IDBValidKey | IDBKeyRange) => {
    const store = tx.objectStore(name);
    if (!store.delete) throw new Error('Workspace index requires a writable transaction.');
    return store.delete(key);
  };
  const remember = (raw: unknown) => {
    if (
      !isRecord(raw) ||
      typeof raw['aggregateId'] !== 'string' ||
      typeof raw['ordinal'] !== 'number'
    )
      return;
    const ordinals = pending.get(raw['aggregateId']) ?? new Set<number>();
    ordinals.add(raw['ordinal']);
    pending.set(raw['aggregateId'], ordinals);
  };
  const invalidateHead = async (aggregateId: string) => {
    if (invalidated.has(aggregateId)) return;
    const head: unknown = await heads().get(aggregateId);
    if (head !== undefined)
      await write(
        WORKSPACE_HEAD_STORE,
        withRowReferenceMetadata(invalidateHeadSummaries(head), [UNKNOWN_HISTORY_REFERENCES])
      );
    invalidated.add(aggregateId);
  };
  return {
    bindTransaction(wrappedTx: object, binding: WorkspaceIndexTransactionBinding): void {
      const readStrippedWorkspaceSnapshot = async (aggregateId: string) => {
        if (binding.isAborted()) throw new Error('Workspace index transaction is aborted.');
        const version = versionFor(aggregateId);
        const [rawHead, rawRows] = await Promise.all([
          heads().get(aggregateId),
          history().index('aggregateId').getAll(aggregateId),
        ]);
        return {
          version,
          rawHead,
          rawRows,
          head: stripRowIndexMetadata(rawHead),
          rows: rawRows.map(stripRowIndexMetadata),
        };
      };
      const canCommitAdmittedDelta = (
        fact: { readonly txToken: symbol; readonly aggregateId: string; readonly version: string },
        aggregateId: string,
        head: unknown
      ): boolean =>
        fact.txToken === txToken &&
        fact.aggregateId === aggregateId &&
        fact.version === versionFor(aggregateId) &&
        !pending.has(aggregateId) &&
        !invalidated.has(aggregateId) &&
        isRecord(head) &&
        head['aggregateId'] === aggregateId;
      const isValidDeltaPutRow = (
        row: unknown,
        aggregateId: string,
        minOrdinal: number,
        checkSeparateBaselineRow: boolean,
        seenOrdinals: ReadonlyMap<number, unknown>
      ): boolean =>
        isRecord(row) &&
        row['aggregateId'] === aggregateId &&
        typeof row['ordinal'] === 'number' &&
        Number.isSafeInteger(row['ordinal']) &&
        row['ordinal'] >= minOrdinal &&
        !(
          checkSeparateBaselineRow &&
          row['ordinal'] === 0 &&
          ('ui' in row || 'effectSnapshots' in row)
        ) &&
        !seenOrdinals.has(row['ordinal']);
      txAdmissions.set(wrappedTx, {
        read: (aggregateId: string) =>
          binding.afterPending(async () => {
            const { version, rawHead, rawRows, head, rows } =
              await readStrippedWorkspaceSnapshot(aggregateId);
            let fact: AdmittedWorkspaceRead | null = null;
            if (
              binding.mode === 'readwrite' &&
              version === versionFor(aggregateId) &&
              !pending.has(aggregateId) &&
              !invalidated.has(aggregateId)
            ) {
              fact = createAdmittedWorkspaceRead(
                txToken,
                aggregateId,
                version,
                rawHead,
                rawRows,
                rows
              );
            }
            const result = { head, rows, logical: materializeWorkspaceStorage(head, rows) };
            if (fact) {
              deepFreeze(head);
              deepFreeze(rows);
              admittedReads.set(result, fact);
            }
            return result;
          }),
        readAndInspect: (
          aggregateId: string,
          operationLifetime: ReviewOperationLifetime,
          alignWith?: unknown
        ) =>
          binding.afterPending(async () => {
            const { version, rawHead, rawRows, head, rows } =
              await readStrippedWorkspaceSnapshot(aggregateId);
            const { logical, inspected: materializedInspection } =
              materializeAndInspectWorkspaceStorage(head, rows, operationLifetime, alignWith);
            // The legacy representation of physical 9/10 is opaque. Leave its complete
            // verification to the full snapshot reader, as for an unwrapped transaction.
            const inspected =
              materializedInspection ??
              (logical === undefined ||
              (isRecord(head) && isRampStorageVersion(head['formatVersion']))
                ? null
                : inspectVideoWorkspace(logical, operationLifetime, alignWith));
            let fact: AdmittedWorkspaceRead | null = null;
            if (
              binding.mode === 'readwrite' &&
              version === versionFor(aggregateId) &&
              !pending.has(aggregateId) &&
              !invalidated.has(aggregateId)
            ) {
              const historyStart =
                isRecord(head) &&
                (head['formatVersion'] === 5 ||
                  head['formatVersion'] === 6 ||
                  head['formatVersion'] === 7 ||
                  head['formatVersion'] === 8) &&
                typeof head['historyStart'] === 'number' &&
                Number.isSafeInteger(head['historyStart']) &&
                head['historyStart'] >= 0
                  ? head['historyStart']
                  : null;
              const admittedReference =
                operationLifetime === 'transient' &&
                historyStart !== null &&
                inspected?.workspace &&
                (inspected.workspace.formatVersion === 4 ||
                  inspected.workspace.formatVersion === 5) &&
                inspected.workspace.baseline !== undefined &&
                isRecord(head) &&
                head['historyLength'] === inspected.workspace.history.length
                  ? getAdmittedVideoWorkspaceSnapshot(alignWith)
                  : null;
              if (
                admittedReference &&
                admittedReference.formatVersion === inspected?.workspace?.formatVersion &&
                admittedReference.baseline !== undefined &&
                historyStart !== null &&
                inspected?.workspace &&
                admittedReference.source.duration === inspected.workspace.source.duration
              ) {
                const admittedOperations = new Set(admittedReference.history);
                const verifiedOperationsByOrdinal = new Map<number, ReviewOperation>();
                for (let index = 0; index < inspected.workspace.history.length; index++) {
                  const operation = inspected.workspace.history[index];
                  if (operation && admittedOperations.has(operation)) {
                    verifiedOperationsByOrdinal.set(historyStart + index + 1, operation);
                  }
                }
                fact =
                  verifiedOperationsByOrdinal.size > 0
                    ? createAlignedAdmittedWorkspaceRead(
                        txToken,
                        aggregateId,
                        version,
                        rawHead,
                        rawRows,
                        rows,
                        verifiedOperationsByOrdinal,
                        inspected.workspace.source.duration
                      )
                    : createAdmittedWorkspaceRead(
                        txToken,
                        aggregateId,
                        version,
                        rawHead,
                        rawRows,
                        rows
                      );
              } else {
                fact = createAdmittedWorkspaceRead(
                  txToken,
                  aggregateId,
                  version,
                  rawHead,
                  rawRows,
                  rows
                );
              }
            }
            const storage = { head, rows, logical };
            if (fact) {
              deepFreeze(head);
              if (fact.hasFullRawRows) {
                deepFreeze(rows);
              } else {
                for (const row of fact.rowsByOrdinal.values()) deepFreeze(row);
              }
              admittedReads.set(storage, fact);
            }
            return { storage, inspected };
          }),
        commitDelta: (storage: object, delta: WorkspaceStorageDelta) =>
          binding.serialized(async () => {
            if (binding.isAborted()) throw new Error('Workspace index transaction is aborted.');
            if (binding.mode !== 'readwrite') return false;
            const fact = admittedReads.get(storage);
            if (!fact || !canCommitAdmittedDelta(fact, delta.aggregateId, delta.head)) return false;
            const nextOrdinals = new Set<number>(fact.ordinals);
            const deletedOrdinals = new Set<number>();
            const hasSeparateSnapshots =
              delta.head['formatVersion'] === 7 || delta.head['formatVersion'] === 8;
            const allowDeleteEffectSnapshotsRow =
              hasSeparateSnapshots && delta.head['hasEffectSnapshotsRow'] === false;
            for (const ordinal of delta.deleteOrdinals) {
              if (
                !Number.isSafeInteger(ordinal) ||
                (ordinal <= 0 &&
                  !(
                    ordinal === WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL && allowDeleteEffectSnapshotsRow
                  ))
              )
                return false;
              deletedOrdinals.add(ordinal);
              nextOrdinals.delete(ordinal);
            }
            const minOrdinal = hasSeparateSnapshots
              ? delta.head['hasEffectSnapshotsRow'] === true
                ? WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL
                : WORKSPACE_CURRENT_DOCUMENT_ORDINAL
              : 0;
            const putRowsByOrdinal = new Map<number, VideoWorkspaceHistoryRow>();
            const putRowKeys = new Map<number, string[]>();
            for (const row of delta.putRows) {
              if (
                !isValidDeltaPutRow(
                  row,
                  delta.aggregateId,
                  minOrdinal,
                  hasSeparateSnapshots,
                  putRowsByOrdinal
                )
              )
                return false;
              if (hasSeparateSnapshots) {
                const rowKeys = projectWorkspaceHistoryRowReferenceKeys(row);
                if (rowKeys.includes(UNKNOWN_HISTORY_REFERENCES)) return false;
                putRowKeys.set(row['ordinal'], rowKeys);
              }
              putRowsByOrdinal.set(row['ordinal'], row);
              nextOrdinals.add(row['ordinal']);
            }
            const admittedNext = getAdmittedVideoWorkspaceSnapshot(delta.admittedWorkspace);
            const fastPathMatched =
              admittedNext !== null &&
              physicalDeltaMatchesAdmittedWorkspace(
                delta.head,
                fact,
                nextOrdinals,
                putRowsByOrdinal,
                admittedNext
              );
            let keys: string[];
            if (fastPathMatched && admittedNext) {
              keys = deriveWorkspaceReferenceKeys(admittedNext);
            } else if (fact.hasFullRawRows) {
              const nextRows: unknown[] = [];
              for (const ordinal of nextOrdinals) {
                const row = putRowsByOrdinal.get(ordinal) ?? fact.rowsByOrdinal.get(ordinal);
                if (!row) return false;
                nextRows.push(row);
              }
              keys = projectWorkspaceReferenceKeys(delta.head, nextRows);
            } else {
              return false;
            }
            if (keys.includes(UNKNOWN_HISTORY_REFERENCES)) return false;
            bumpAggregate(delta.aggregateId);
            for (const ordinal of deletedOrdinals) {
              if (!putRowsByOrdinal.has(ordinal) && fact.ordinals.has(ordinal))
                await remove(WORKSPACE_HISTORY_STORE, [delta.aggregateId, ordinal]);
            }
            for (const row of delta.putRows) {
              await write(
                WORKSPACE_HISTORY_STORE,
                withRowReferenceMetadata(
                  row,
                  hasSeparateSnapshots ? (putRowKeys.get(row.ordinal) ?? []) : []
                ),
                'put'
              );
            }
            await write(WORKSPACE_HEAD_STORE, withRowReferenceMetadata(delta.head, keys), 'put');
            return true;
          }),
        readPointHead: (aggregateId: string) =>
          binding.afterPending(async () => {
            if (binding.isAborted()) throw new Error('Workspace index transaction is aborted.');
            const version = versionFor(aggregateId);
            const rawHead = await heads().get(aggregateId);
            const head = stripRowIndexMetadata(rawHead);
            const result: AdmittedWorkspacePointHead = { head };
            if (
              binding.mode === 'readwrite' &&
              version === versionFor(aggregateId) &&
              !pending.has(aggregateId) &&
              !invalidated.has(aggregateId) &&
              isRecord(rawHead) &&
              rawHead['aggregateId'] === aggregateId &&
              rawHead['formatVersion'] === 7 &&
              Array.isArray(rawHead[ROW_REFERENCE_FIELD]) &&
              !rawHead[ROW_REFERENCE_FIELD].includes(UNKNOWN_HISTORY_REFERENCES)
            ) {
              admittedPointReads.set(result, Object.freeze({ txToken, aggregateId, version }));
            }
            return result;
          }),
        readPointRow: (handle: object, ordinal: number) =>
          binding.afterPending(async () => {
            if (binding.isAborted()) throw new Error('Workspace index transaction is aborted.');
            const fact = admittedPointReads.get(handle);
            if (
              !fact ||
              fact.txToken !== txToken ||
              fact.version !== versionFor(fact.aggregateId) ||
              !Number.isSafeInteger(ordinal) ||
              ordinal < WORKSPACE_CURRENT_DOCUMENT_ORDINAL
            )
              return undefined;
            const rawRow = await history().get([fact.aggregateId, ordinal]);
            if (rawRow === undefined) return undefined;
            if (
              !isRecord(rawRow) ||
              !Array.isArray(rawRow[ROW_REFERENCE_FIELD]) ||
              rawRow[ROW_REFERENCE_FIELD].includes(UNKNOWN_HISTORY_REFERENCES)
            )
              return null;
            return stripRowIndexMetadata(rawRow);
          }),
        commitPointDelta: (handle: object, delta: WorkspacePointDelta) =>
          binding.serialized(async () => {
            if (binding.isAborted()) throw new Error('Workspace index transaction is aborted.');
            if (binding.mode !== 'readwrite') return false;
            const fact = admittedPointReads.get(handle);
            const parsedEffectSchemas = isRecord(delta.head)
              ? parseReviewAnnotationEffectSchemaDescriptors(delta.head.effectSchemas)
              : null;
            if (
              !fact ||
              !canCommitAdmittedDelta(fact, delta.aggregateId, delta.head) ||
              delta.head['formatVersion'] !== 7 ||
              typeof delta.head.hasEffectSnapshotsRow !== 'boolean' ||
              !parseWorkspaceUiState(delta.head.ui) ||
              !isValidReferenceCounts(delta.head.referenceCounts) ||
              !isValidHistoryOperationIds(
                delta.head.historyOperationIds,
                delta.head.historyLength
              ) ||
              !parsedEffectSchemas ||
              (parsedEffectSchemas.length > 0 && !delta.head.hasEffectSnapshotsRow) ||
              (delta.head.effectSnapshotReferenceCounts !== undefined &&
                !isValidEffectSnapshotReferenceCounts(
                  delta.head.effectSnapshotReferenceCounts,
                  parsedEffectSchemas
                )) ||
              !isValidBaselineSchemaVersion(delta.head.baselineSchemaVersion) ||
              !isValidCurrentDocumentDigest(delta.head.currentDocumentDigest) ||
              (delta.head.typing !== undefined &&
                !parseFormat6HeadTyping(
                  delta.head.typing,
                  delta.head.cursor,
                  delta.head.historyLength,
                  delta.head.historyOperationIds
                ))
            )
              return false;
            const putRowKeys = new Map<number, string[]>();
            for (const row of delta.putRows) {
              if (
                !isValidDeltaPutRow(
                  row,
                  delta.aggregateId,
                  WORKSPACE_CURRENT_DOCUMENT_ORDINAL,
                  true,
                  putRowKeys
                )
              )
                return false;
              const rowKeys = projectWorkspaceHistoryRowReferenceKeys(row);
              if (rowKeys.includes(UNKNOWN_HISTORY_REFERENCES)) return false;
              putRowKeys.set(row['ordinal'], rowKeys);
            }
            for (const ordinal of delta.deleteOrdinals) {
              if (!Number.isSafeInteger(ordinal) || ordinal <= 0) return false;
            }
            const headKeys = new Set([
              rowReferenceKey('media', delta.head.aggregateId),
              rowReferenceKey('media', delta.head.sourceMediaId ?? delta.head.aggregateId),
              ...Object.keys(delta.head.referenceCounts),
            ]);
            bumpAggregate(delta.aggregateId);
            for (const ordinal of delta.deleteOrdinals) {
              await remove(WORKSPACE_HISTORY_STORE, [delta.aggregateId, ordinal]);
            }
            for (const row of delta.putRows) {
              await write(
                WORKSPACE_HISTORY_STORE,
                withRowReferenceMetadata(row, putRowKeys.get(row.ordinal) ?? []),
                'put'
              );
            }
            await write(
              WORKSPACE_HEAD_STORE,
              withRowReferenceMetadata(delta.head, [...headKeys]),
              'put'
            );
            return true;
          }),
      });
    },
    async put(
      store: string,
      raw: unknown,
      method: 'put' | 'add',
      key?: IDBValidKey
    ): Promise<IDBValidKey> {
      const id =
        isRecord(raw) && typeof raw['aggregateId'] === 'string' ? raw['aggregateId'] : undefined;
      bumpAggregate(id);
      if (store === WORKSPACE_HISTORY_STORE) {
        remember(raw);
        if (typeof id === 'string' && !invalidated.has(id)) {
          const existingHead: unknown = await heads().get(id);
          if (hasWorkspaceSummaries(existingHead)) await invalidateHead(id);
        }
        return write(
          WORKSPACE_HISTORY_STORE,
          withRowReferenceMetadata(raw, [UNKNOWN_HISTORY_REFERENCES]),
          method,
          key
        );
      }
      const rows: unknown[] =
        typeof id === 'string' ? await history().index('aggregateId').getAll(id) : [];
      const { head: storedHead, keys } = projectWorkspaceIndexes(raw, rows);
      const result = await write(
        WORKSPACE_HEAD_STORE,
        withRowReferenceMetadata(storedHead, keys),
        method,
        key
      );
      if (typeof id === 'string') {
        if (keys.includes(UNKNOWN_HISTORY_REFERENCES)) invalidated.add(id);
        else invalidated.delete(id);
      }
      if (!keys.includes(UNKNOWN_HISTORY_REFERENCES) && typeof id === 'string') {
        const hasPerRowReferences =
          isRecord(raw) &&
          (raw['formatVersion'] === 6 || raw['formatVersion'] === 7 || raw['formatVersion'] === 8);
        const changed = pending.get(id);
        for (const row of rows) {
          if (!isRecord(row) || typeof row['ordinal'] !== 'number') continue;
          const previousKeys = row[ROW_REFERENCE_FIELD];
          const unadmitted =
            Array.isArray(previousKeys) && previousKeys.includes(UNKNOWN_HISTORY_REFERENCES);
          const nextRowKeys = hasPerRowReferences
            ? projectWorkspaceHistoryRowReferenceKeys(row)
            : [];
          if (
            changed?.has(row['ordinal']) ||
            unadmitted ||
            !sameReferenceKeys(previousKeys, nextRowKeys)
          ) {
            await write(WORKSPACE_HISTORY_STORE, withRowReferenceMetadata(row, nextRowKeys));
          }
        }
        pending.delete(id);
      }
      return result;
    },
    async delete(store: string, key: IDBValidKey | IDBKeyRange): Promise<void> {
      // Range deletes are not used by this owner. Refuse rather than bypass history admission.
      if (store === WORKSPACE_HISTORY_STORE) {
        if (!Array.isArray(key) || typeof key[0] !== 'string')
          throw new Error('Workspace history deletion requires its aggregate identity.');
        bumpAggregate(key[0]);
        await invalidateHead(key[0]);
        await remove(WORKSPACE_HISTORY_STORE, key);
      } else {
        if (typeof key !== 'string')
          throw new Error('Workspace deletion requires its aggregate identity.');
        bumpAggregate(key);
        const rows: unknown[] = await history().index('aggregateId').getAll(key);
        for (const row of rows)
          await write(
            WORKSPACE_HISTORY_STORE,
            withRowReferenceMetadata(row, [UNKNOWN_HISTORY_REFERENCES])
          );
        await remove(WORKSPACE_HEAD_STORE, key);
      }
    },
    async clear(store: string): Promise<void> {
      // Full erasure is an explicit global operation, not candidate deletion admission.
      bumpAggregate(undefined);
      const other = store === WORKSPACE_HISTORY_STORE ? heads() : history();
      let cursor = await other.openCursor();
      while (cursor) {
        if (!cursor.update) throw new Error('Workspace index requires a writable transaction.');
        const target =
          store === WORKSPACE_HISTORY_STORE ? invalidateHeadSummaries(cursor.value) : cursor.value;
        await cursor.update(withRowReferenceMetadata(target, [UNKNOWN_HISTORY_REFERENCES]));
        cursor = await cursor.continue();
      }
      const source = tx.objectStore(store);
      if (!source.clear) throw new Error('Workspace index requires a writable transaction.');
      await source.clear();
    },
  };
}
