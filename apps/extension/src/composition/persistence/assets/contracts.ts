import type { PhysicalDeleteIdbIssue } from '../../../contracts/diagnostics';

export interface AssetRef {
  assetId: string;
  createdAt: number;
  location: { kind: 'opfs'; objectKey: string };
  mimeType: string;
  sha256: string | null;
  size: number;
}

export interface AssetOwner {
  assetId: string;
  ownerKind: string;
  ownerId: string;
  role: string;
}

export type AssetOperationStatus = 'aborted' | 'committed' | 'pending';
export type ArchiveRestoreStrategy = 'replace' | 'skip' | 'duplicate';

export interface AssetOperationCompensation {
  assetId: string;
  journalId: string;
  nextMediaId: string;
  nextOwnerId: string;
  nextProjectAssetId?: string;
  nextProjectExportId?: string;
  nextWebSnapshotId?: string;
  ownerKind?: string;
  ownerRole?: string;
  previousRecords: Record<string, unknown>;
}

export interface AssetOperation {
  operationId: string;
  kind: 'backup-restore';
  status: AssetOperationStatus;
  createdAt: number;
  updatedAt: number;
  compensations: AssetOperationCompensation[];
  obsoleteAssetIds: string[];
}

type PhysicalDeleteOperationStatus = 'pending' | 'deferred';

export type PhysicalDeleteRefusalReason =
  | 'access-denied'
  | 'invalid-target'
  | 'modification-refused';

export interface PhysicalDeleteRefusal {
  reason: PhysicalDeleteRefusalReason;
  recordedAt: number;
}

export interface PhysicalDeleteAssetOperation {
  operationId: string;
  kind: 'physical-delete';
  status: PhysicalDeleteOperationStatus;
  createdAt: number;
  updatedAt: number;
  assetIds: string[];
  /** Sanitized local terminal refusal metadata when automatic replay isolated this intent. */
  refusal?: PhysicalDeleteRefusal;
  /** Causal detached private sources; logical release precedes physical deletion. */
  privateSources?: { projectAssetId: string; expectedAssetId: string }[];
  /** Exact immutable vector binding to retire after all readers and owners release it. */
  vectorDefinitions?: { definitionId: string; expectedAssetId: string; incarnation: string }[];
}

export interface ArchiveRestoreSession {
  operationId: string;
  kind: 'archive-restore-session';
  status: 'pending' | 'completed' | 'aborted';
  createdAt: number;
  updatedAt: number;
  archiveFingerprint: string;
  strategy: ArchiveRestoreStrategy;
  committedRoots: string[];
  /** Durable portable-root to local-root identity mapping for cross-root references. */
  rootIdMap: Record<string, string>;
  /** Durable portable-child to local-child identity mapping published with its owning root. */
  childIdMap: Record<string, string>;
  /** Roots whose portable identity collided with an existing local graph. */
  conflictedRoots: string[];
  skippedRoots: string[];
  currentRoot: string | null;
}

/** Durable ownership and custody evidence for a complete or indexed retention read. */
export interface AssetRetentionSnapshot {
  authorityValid: boolean;
  authorityIssue?: PhysicalDeleteIdbIssue;
  archiveSessions: ArchiveRestoreSession[];
  embeddedBinaryMetadata: string[];
  expectedOwnerAssets: Map<string, string>;
  expectedOwners: AssetOwner[];
  owners: AssetOwner[];
  operationIds: Set<string>;
  deferredPhysicalDeleteAssetIds?: ReadonlySet<string>;
  protectedRollbackAssetIds: Set<string>;
  protectedSyncCaptureAssetIds: Set<string>;
  publishedProjectAssetIds: Set<string>;
  refs: AssetRef[];
}

export interface PreparedAssetObject {
  ref: AssetRef;
}

export interface AssetObjectWriter {
  readonly assetId: string;
  abort(): Promise<void>;
  append(chunk: Blob): Promise<void>;
  finalize(): Promise<PreparedAssetObject>;
}

/** Positioned staging writes allow muxers to finalize headers without buffering the movie. */
export interface SeekableAssetObjectWriter extends AssetObjectWriter {
  writeAt(position: number, chunk: Blob): Promise<void>;
}

export interface AssetReadyJournal<TPayload = unknown> {
  assetRefs: AssetRef[];
  createdAt: number;
  domain: string;
  journalId: string;
  operationId?: string;
  payload: TPayload;
}

export interface AssetPublicationAdapter {
  domain: string;
  /** Advisory notification after a standalone replay batch publishes this domain. */
  onRecovered?: () => void;
  publish(
    journal: AssetReadyJournal,
    lifecyclePermit?: import('../infrastructure/mutation-barrier').DurableAssetLifecyclePermit,
    transitionPermit?: import('../infrastructure/mutation-barrier').PersistenceMutationTransitionPermit
  ): Promise<void | 'defer' | 'discarded'>;
}
