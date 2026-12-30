import { readSpeedRamps, type RampFormat } from '../../../features/video/review/speed-ramp-storage';
import type { SyncCheckpointReceipt } from '../sync-capture/checkpoint-contracts';
import type {
  ReviewAnnotation,
  ReviewHistoryMove,
  ReviewOperation,
  ReviewSource,
  ReviewDocument,
} from '../../../features/video/review/types';
import type {
  QuickEditAdvancedContent,
  QuickEditAdvancedState,
} from '../../../features/video/review/advanced/types';
import type { ReviewHistoryError } from '../../../features/video/review/document';
import type { LibraryLifecycle } from '../library-lifecycle/contracts';
import type { ReviewTextTypingTarget } from '../../../features/video/review/text-types';
import type { ReviewAnnotationEffectSnapshot } from '../../../features/video/review/annotation-effects/types';

/** Safe parser location and invariant codes; no retained document values. */
export type VideoWorkspaceDiagnostic = {
  check:
    | 'workspace-envelope'
    | 'project-metadata'
    | 'source-metadata'
    | 'history-operation'
    | 'history-replay'
    | 'advanced-state'
    | 'effect-snapshots'
    | 'timeline'
    | 'workspace-identity'
    | 'draft';
  reason: 'invalid' | 'duplicate-operation' | ReviewHistoryError['reason'];
  differences?: string[];
  operationIndex?: number | undefined;
  target?: ReviewOperation['target'] | undefined;
  cursor?: number | undefined;
  historyLength?: number | undefined;
};

/** An immutable write capture belongs to one page-issued field-edit action. */
export interface VideoWorkspaceTypingChange {
  actionId: string;
  target: ReviewTextTypingTarget;
  writeId: string;
  continuation: boolean;
  before: QuickEditAdvancedContent;
  after: QuickEditAdvancedContent;
  at: number;
}

/** Recoverable failure codes; never include user text in the error. */
export class VideoWorkspaceError extends Error {
  constructor(
    public readonly code: 'invalid' | 'conflict' | 'missing-media' | 'changed-source',
    public readonly diagnostic?: VideoWorkspaceDiagnostic
  ) {
    super(`Video workspace ${code}.`);
    this.name = 'VideoWorkspaceError';
  }
}

/** One bounded active field group; writeId acknowledges only its latest immutable capture. */
export interface VideoWorkspaceTyping {
  actionId: string;
  target: ReviewTextTypingTarget;
  operationId: string | null;
  writeId: string;
}

/** Project metadata stays outside content Undo/Redo history. */
export interface VideoWorkspaceProject {
  name: string;
  lifecycle: LibraryLifecycle & { storageClass: 'library'; savedAt: number };
}

/** Durable review history. Format 5 identifies sources per clip in the replayed document. */
export interface VideoWorkspace {
  aggregateId: string;
  /** Identifies this local lifetime. Older workspaces can omit it. */
  generation?: string;
  /** Independent projects retain their source separately from their workspace identity. */
  sourceMediaId?: string;
  formatVersion: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  /** Formats 3 through 7 require permanent project metadata. */
  project?: VideoWorkspaceProject;
  /** Formats 2 and 4 through 7 retain the complete document immediately before the first remaining operation. */
  baseline?: ReviewDocument;
  typing?: VideoWorkspaceTyping;
  source: ReviewSource;
  sourceAssetId: string;
  /** Immutable visual sources; history contains only snapshot identities and authored instances. */
  effectSnapshots?: import('../../../features/video/review/annotation-effects/types').ReviewAnnotationEffectSnapshot[];
  revision: number;
  history: ReviewOperation[];
  cursor: number;
  advanced: QuickEditAdvancedState;
  createdAt: number;
  updatedAt: number;
}

/** The version travels with the complete baseline, including history retained only for Redo. */
export type RampWorkspace = VideoWorkspace & { formatVersion: 6 | 7 };

export function isRampWorkspace(workspace: VideoWorkspace): workspace is RampWorkspace {
  return workspace.formatVersion === 6 || workspace.formatVersion === 7;
}

export function isSequenceWorkspace(workspace: Pick<VideoWorkspace, 'formatVersion'>) {
  return workspace.formatVersion === 5 || workspace.formatVersion === 7;
}

/** Internal opening. Only the original handle can compare against the observed transaction. */
export interface RampWorkspaceOpening {
  readonly workspace: VideoWorkspace | RampWorkspace;
  readonly draft: VideoWorkspaceDraft | null;
}

/** A detached full copy has no writer receipt or admitted physical format. */
export interface RampWorkspaceSnapshot {
  workspace: RampWorkspace;
  draft: VideoWorkspaceDraft | null;
}

/** Recovery text is separate from history, including the value the user started editing. */
export interface VideoWorkspaceDraft {
  aggregateId: string;
  revision: number;
  annotation: ReviewAnnotation;
  before: ReviewAnnotation | null;
  updatedAt: number;
}

/** Only a version discriminator. Full read admission still requires all rows and their digests. */
export function isRampStorageVersion(version: unknown): version is 9 | 10 {
  return version === 9 || version === 10;
}

/** Physical IndexedDB storage format version observed from admitted reads or writer ACKs. */
export type VideoWorkspaceStorageFormatVersion = 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;

export interface VideoWorkspaceSnapshot {
  /** Transient acknowledgement metadata; never part of durable review content. */
  readonly checkpointReceipt?: SyncCheckpointReceipt;
  /**
   * Transient physical storage format from a fresh admitted read or full writer ACK.
   * Non-enumerable for legacy equality/spread/portable compatibility; never tx authority.
   */
  readonly storageFormatVersion?: VideoWorkspaceStorageFormatVersion;
  workspace: VideoWorkspace;
  draft: VideoWorkspaceDraft | null;
}

/** Attaches transient non-enumerable physical storage format metadata to a snapshot. */
export function withVideoWorkspaceStorageFormat<T extends VideoWorkspaceSnapshot>(
  snapshot: T,
  storageFormatVersion?: VideoWorkspaceStorageFormatVersion
): T {
  if (storageFormatVersion === undefined) return snapshot;
  Object.defineProperty(snapshot, 'storageFormatVersion', {
    value: storageFormatVersion,
    enumerable: false,
    configurable: true,
    writable: false,
  });
  return snapshot;
}

export interface VideoReviewOriginalIdentity {
  mediaId: string;
  createdAt: number;
  generation: string | null;
  /** Initial sequence source observed at open, for first-write admission only. */
  sequenceSource?: import('../../../features/video/review/montage/model').SequenceSource;
}

/** Source identity observed before the first accepted editor write. */
export interface VideoWorkspaceOpening {
  snapshot: VideoWorkspaceSnapshot;
  original?: VideoReviewOriginalIdentity;
}

/** Transient checkpoint receipts from one freshly committed project creation. */
export interface VideoWorkspaceProjectCreationAcknowledgement extends VideoWorkspaceSnapshot {
  readonly newProjectCheckpointReceipt?: SyncCheckpointReceipt;
  readonly retainedEditorCheckpointReceipt?: SyncCheckpointReceipt;
}

/** Single atomic narrow delta step for Format 7 workspaces. */
export type VideoWorkspaceAtomicDeltaStep =
  | {
      kind: 'append';
      operation: ReviewOperation;
      consumeDraftRevision?: number;
      effectSnapshots?: readonly ReviewAnnotationEffectSnapshot[];
    }
  | { kind: 'ui'; ui: QuickEditAdvancedState['ui'] }
  | { kind: 'typing'; change: VideoWorkspaceTypingChange }
  | { kind: 'cursor'; direction: ReviewHistoryMove }
  | { kind: 'draft'; annotation: ReviewAnnotation | null; before: ReviewAnnotation | null };

/** Narrow Format 7 delta operation, including an atomic multi-step batch variant. */
export type VideoWorkspaceDeltaOperation =
  | VideoWorkspaceAtomicDeltaStep
  | { kind: 'batch'; steps: readonly VideoWorkspaceAtomicDeltaStep[] };

/** CAS-guarded, idempotent narrow delta publication request. */
export interface PublishVideoWorkspaceDeltaRequest {
  aggregateId: string;
  expectedRevision: number;
  expectedSourceAssetId: string;
  expectedDraftRevision: number | null;
  expectedGeneration?: string | undefined;
  requestToken: string;
  delta: VideoWorkspaceDeltaOperation;
}

/** Compact durable acknowledgement containing no user document or history payload. */
export interface VideoWorkspaceDeltaAck {
  readonly aggregateId: string;
  readonly revision: number;
  readonly draftRevision: number | null;
  readonly cursor: number;
  readonly historyLength: number;
  readonly historyStart: number;
  readonly updatedAt: number;
  readonly requestToken: string;
  readonly typing?: VideoWorkspaceTyping;
  readonly checkpointReceipt?: SyncCheckpointReceipt;
}

/** Persisted idempotency receipt on a Format 7 head, bound to exact request digest. */
export interface VideoWorkspaceLastDeltaReceipt {
  readonly requestToken: string;
  readonly requestDigest: string;
  readonly ack: VideoWorkspaceDeltaAck;
}

/** CAS-guarded, idempotent request to create an independent copy of a saved project. */
export interface DuplicateVideoWorkspaceProjectRequest {
  aggregateId: string;
  newProjectId: string;
  expectedRevision?: number | undefined;
  expectedSourceAssetId?: string | undefined;
  /** When present on the request object, must match the stored generation (including legacy undefined). */
  expectedGeneration?: string | undefined;
  name?: string | undefined;
  copyLabel?: string | undefined;
  initialCover?: Blob | undefined;
}

/** Destination settings are independent of the source opening and its concurrency checks. */
export type VideoWorkspaceCopyOptions = Pick<
  DuplicateVideoWorkspaceProjectRequest,
  'newProjectId' | 'name' | 'copyLabel' | 'initialCover'
>;

/** One in-process attempt retains its copy identity across rollback and lost acknowledgement. */
export interface PreparedRampWorkspaceCopy {
  readonly newProjectId: string;
  commit(): Promise<RampWorkspaceSnapshot>;
}

/** Only a version-aware command can bind a project action to the observed local lifetime. */
export interface RampProjectGuard {
  readonly reader: RampFormat;
  readonly expectedGeneration: string | undefined;
}

export function rampProjectTarget(project: { generation?: string; hasRampFormat?: true }): {
  ramp?: RampProjectGuard;
} {
  return project.hasRampFormat
    ? { ramp: { reader: readSpeedRamps, expectedGeneration: project.generation } }
    : {};
}

/** Leave legacy command signatures intact for clients which have no versioned project. */
export function rampProjectArgs(
  project: VideoWorkspace | { generation?: string; hasRampFormat?: true }
): [] | [RampProjectGuard] {
  const enabled = 'formatVersion' in project ? isRampWorkspace(project) : project.hasRampFormat;
  return enabled ? [{ reader: readSpeedRamps, expectedGeneration: project.generation }] : [];
}
