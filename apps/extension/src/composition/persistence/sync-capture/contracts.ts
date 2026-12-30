import type { CaptureRootKind, SyncCheckpointInterval } from './checkpoint-contracts';
export {
  DEFAULT_SYNC_CHECKPOINT_INTERVAL,
  SYNC_CHECKPOINT_INTERVALS,
  type CaptureRootKind,
  type SyncCheckpointInterval,
  type SyncCheckpointReceipt,
} from './checkpoint-contracts';
import { MAX_MEDIA_ARCHIVE_ENTRIES } from '../../archive-transfer/contracts';
import { EDITOR_HISTORY_LIMITS } from '../../../features/editor-history/policy';
import type {
  ScenarioAssetEntry,
  ScenarioProjectEntry,
  ScenarioExportEntry,
  StoredScenarioStepEditorDocumentEntry,
} from '../scenario/contracts';
import type { StoredRecordingEntry, RecordingTelemetryEntry } from '../recordings/contracts';
import type { StoredImageWorkspaceEntry } from '../image-workspaces/contracts';
import type { AggregatePresentationEntry } from '../aggregate-presentations/contracts';
import type { AssetRef } from '../assets/contracts';
import type { VideoWorkspaceSnapshot } from '../review-workspaces/contracts';
import type { MediaThumbnailEntry } from '../media-library/contracts';
import type { MediaLibraryEntry } from '../media-library/contracts';
import type { StoredWebSnapshotRecord } from '../web-snapshots/contracts';
import type {
  StoredProjectAssetEntry,
  StoredProjectExportEntry,
  VideoProjectEntry,
} from '../projects/contracts';

/** One native writer snapshot; large retained versions remain immutable inline bytes until preparation. */
export interface CapturedScenarioRows {
  entry: Omit<ScenarioProjectEntry, 'history' | 'editingHistory'>;
  history?: { blob: Blob; sha256: string };
  assets: ScenarioAssetEntry[];
  documents: StoredScenarioStepEditorDocumentEntry[];
  exports: ScenarioExportEntry[];
  refs: AssetRef[];
  media: MediaLibraryEntry[];
  thumbnails: MediaThumbnailEntry[];
  presentation: AggregatePresentationEntry | null;
  mediaDependencies?: CapturedMediaDependency[];
}

export const SYNC_CAPTURE_PROFILE_KEY = 'profile';
export const MAX_CAPTURE_ROWS = 32;
export const MAX_CAPTURE_PROJECT_EXPORTS = MAX_CAPTURE_ROWS * MAX_CAPTURE_ROWS;
export const MAX_CAPTURE_METADATA_BYTES = 1024 * 1024;

/** The experiment admits only an explicitly enabled, local capture profile. */
export interface SyncCaptureProfile {
  version: 1;
  kind: 'profile';
  key: 'profile';
  createdAt: number;
  enabled: boolean;
  spaceId: string;
  connectionGeneration: number;
  /** Device-local checkpoint policy; legacy profiles use the five-minute default. */
  checkpointIntervalMs?: SyncCheckpointInterval;
}

/** Compact native work that has not yet acquired an immutable causal operation. */
export interface SyncPendingCheckpoint {
  version: 1;
  kind: 'pending-checkpoint';
  key: string;
  createdAt: number;
  spaceId: string;
  profileCreatedAt: number;
  connectionGeneration: number;
  rootKind: CaptureRootKind;
  rootId: string;
  rootKey: string;
  revision: string;
  dueAt: number;
  /** An explicit flush keeps its deadline when the automatic policy changes. */
  flushRequested?: true;
  /** Local display evidence for the failed initial attempt. A later save replaces this revision. */
  enrollmentFailure?: {
    reason: 'unsupported-root' | 'capture-failed';
    label: string;
  };
}

/** The exact root key does not grant publication or deletion authority. */
export function pendingCheckpointKey(rootKey: string): string {
  return JSON.stringify(['pending-checkpoint', rootKey]);
}

export type CaptureOrigin = 'local-edit' | 'local-restore';

/** Native accepted rows remain distinct from the portable backup representation. */
export interface CapturedVideoProjectRows {
  project: VideoProjectEntry;
  scenarioAssets?: ScenarioAssetEntry[];
  rootDependencies?: CapturedRootDependency[];
  sourceExports?: StoredProjectExportEntry[];
  recordings?: StoredRecordingEntry[];
  telemetry?: RecordingTelemetryEntry[];
  assets: StoredProjectAssetEntry[];
  exports: StoredProjectExportEntry[];
  media: Omit<MediaLibraryEntry, 'blob'>[];
  refs: AssetRef[];
  /** Private-source review state is part of the retained project graph. */
  reviews?: VideoWorkspaceSnapshot[];
  thumbnails?: MediaThumbnailEntry[];
  presentation?: AggregatePresentationEntry | null;
  /** Missing on legacy records, which have no admitted dependency evidence. */
  mediaDependencies?: CapturedMediaDependency[];
}

/** One immutable native screenshot aggregate, including inline source and presentation bytes. */
export interface CapturedImageRows {
  media: MediaLibraryEntry;
  savedIndependently?: boolean;
  projectAsset?: StoredProjectAssetEntry;
  originalRef?: AssetRef;
  workspace: StoredImageWorkspaceEntry | null;
  presentation: AggregatePresentationEntry | null;
  refs: AssetRef[];
}

export type CapturedMediaRows = { savedIndependently?: boolean } & (
  | { media: Omit<MediaLibraryEntry, 'blob'>; ref: AssetRef }
  | {
      media: Omit<MediaLibraryEntry, 'blob'>;
      projectExport: StoredProjectExportEntry;
      ref: AssetRef;
    }
  | {
      media: Omit<MediaLibraryEntry, 'blob'>;
      webSnapshot: StoredWebSnapshotRecord;
      ref: AssetRef;
      screenshotRef: AssetRef;
    }
  | {
      media: Omit<MediaLibraryEntry, 'blob'>;
      projectAsset: StoredProjectAssetEntry;
      ref: AssetRef;
    }
  | {
      media: Omit<MediaLibraryEntry, 'blob'>;
      recording: StoredRecordingEntry;
      ref: AssetRef;
      telemetry: RecordingTelemetryEntry | null;
    }
);

/** A review owns its authored state; its real Library original remains a separate dependency. */
export interface CapturedVideoReviewRows {
  review: VideoWorkspaceSnapshot;
  source: CapturedMediaRows;
  /** Other distinct originals in the baseline, active project and both sides of the cursor. */
  reviewSources?: CapturedMediaRows[];
  recordings?: StoredRecordingEntry[];
  projectExports?: StoredProjectExportEntry[];
  assets: StoredProjectAssetEntry[];
  refs: AssetRef[];
  media: Omit<MediaLibraryEntry, 'blob'>[];
  privateReviews: VideoWorkspaceSnapshot[];
  thumbnail?: MediaThumbnailEntry;
}

export interface CapturedMediaDependency {
  mediaId: string;
  generation: number;
  basis: string[];
}

/** Scenario prerequisites retain the exact authored children and their causal owner. */
export interface CausalRootDependency {
  rootKind: 'scenario-project';
  rootId: string;
  basis: string[];
  childIds: string[];
}

export interface CapturedRootDependency extends CausalRootDependency {
  generation: number;
}

/** A deleted native identity retains its generation and causal predecessor. */
export interface SyncCaptureRootState {
  version: 1;
  kind: 'root-state';
  key: string;
  createdAt: number;
  spaceId: string;
  rootKind: CaptureRootKind;
  rootId: string;
  rootKey: string;
  generation: number;
  basis: string[];
  /** Explicit logical graveyard; missing rows alone do not authorize restoration. */
  deleted?: true;
  /** Digest of the normalized native media snapshot, including its local immutable ref. */
  nativeDigest?: string;
  /** Last accepted local image revision survives deletion of its native rows. */
  nativeRevision?: number;
}

/** Stable enrollment, causal identity, fingerprint and display source survive payload replacement. */
export interface CaptureOperationHeader {
  version: 1;
  kind: 'sync-operation';
  profileCreatedAt: number;
  sourceSha256: string;
  source: {
    changeKind:
      | 'media'
      | 'image'
      | 'video-project'
      | 'video-review'
      | 'scenario-project'
      | 'tombstone';
    label: string;
  };
  key: string;
  createdAt: number;
  spaceId: string;
  connectionGeneration: number;
  rootKind: CaptureRootKind;
  rootId: string;
  rootKey: string;
  generation: number;
  operationId: string;
  basis: string[];
  origin: CaptureOrigin;
  publicationId: string | null;
}

/** Native source exists only until portable preparation is accepted. */
export interface CapturedChange extends CaptureOperationHeader {
  phase: 'native';
  change:
    | { kind: 'video-project'; rows: CapturedVideoProjectRows }
    | { kind: 'scenario-project'; rows: CapturedScenarioRows }
    | {
        kind: 'video-review';
        rows: CapturedVideoReviewRows;
        mediaDependencies: CapturedMediaDependency[];
      }
    | { kind: 'media'; rows: CapturedMediaRows }
    | { kind: 'image'; rows: CapturedImageRows; mediaDependencies?: CapturedMediaDependency[] }
    | { kind: 'tombstone' };
}

/** Immutable portable content and local file bindings. Physical keys belong to attempts. */
export interface PreparedCaptureOperation extends CaptureOperationHeader {
  phase: 'prepared';
  prepared: {
    recordText: string;
    recordSha256: string;
    /** Explicit same-space immutable references; these never authorize local byte release. */
    retainedObjects?: { objectId: string; remoteKey: string }[];
    objects: { objectId: string; ref: AssetRef; sha256: string; filename: string }[];
  };
}

/** Publication facts replace portable bytes while retaining explicit immutable local pins. */
export interface PublishedCaptureOperation extends CaptureOperationHeader {
  phase: 'published';
  publication: {
    kind: 'verified' | 'observed';
    acceptedAt: number;
    preparedSha256: string;
    attemptId: string;
    recordKey: string;
    recordSha256: string;
  };
  objects: {
    objectId: string;
    ref: AssetRef;
    sha256: string;
    filename: string;
    remoteKey: string;
    pinned: boolean;
  }[];
}

export type CaptureOperation =
  | CapturedChange
  | PreparedCaptureOperation
  | PublishedCaptureOperation;

/** The local receipt records one checked application and prevents an outgoing echo. */
export interface SyncCaptureAppliedOperation {
  version: 1;
  kind: 'applied-operation';
  key: string;
  createdAt: number;
  spaceId: string;
  rootKey: string;
  operationId: string;
  sourceDigest: string;
  generation: number;
}

export type SyncCaptureRecord =
  | SyncPendingCheckpoint
  | SyncCaptureProfile
  | SyncCaptureRootState
  | CaptureOperation
  | SyncCaptureAppliedOperation;

/** Tuple encoding prevents delimiter collisions in local native-store keys. */
export function captureRootKey(spaceId: string, kind: CaptureRootKind, rootId: string): string {
  return JSON.stringify([spaceId, kind, rootId]);
}

/** History files add object capacity without expanding material or metadata budgets. */
export function captureProfileBounds(rootKind: unknown) {
  return rootKind === 'scenario-project'
    ? {
        rows: MAX_MEDIA_ARCHIVE_ENTRIES,
        objects: MAX_MEDIA_ARCHIVE_ENTRIES,
        metadataBytes: 4 * 1024 * 1024,
      }
    : {
        rows: MAX_CAPTURE_ROWS,
        objects:
          MAX_CAPTURE_ROWS * 2 +
          (rootKind === 'video-project' ? EDITOR_HISTORY_LIMITS.maxActions : 0),
        metadataBytes: MAX_CAPTURE_METADATA_BYTES,
      };
}

/** Preserve legacy attempts unless the video project needs its full object budget. */
export function captureAttemptProfile(
  rootKind: unknown,
  objectCount: number
): { rootKind?: 'scenario-project' | 'video-project' } {
  if (
    rootKind === 'scenario-project' ||
    (rootKind === 'video-project' && objectCount > captureProfileBounds(undefined).objects)
  )
    return { rootKind };
  return {};
}
