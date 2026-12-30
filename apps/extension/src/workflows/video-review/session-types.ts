import type { ClipSelection, ClipDestination } from '../../features/video/review/montage/clipboard';
import type {
  QuickEditAdvancedContent,
  QuickEditAdvancedState,
} from '../../features/video/review/advanced/types';
import type { ReviewTextTypingTarget } from '../../features/video/review/text-types';
import type { ReviewAnnotation, ReviewOperation } from '../../features/video/review/types';
import type { replayReviewHistory } from '../../features/video/review/document';
import type { VideoWorkspaceSnapshot } from '../../composition/persistence/review-workspaces/contracts';
import type { VideoWorkspaceTypingChange } from '../../composition/persistence/review-workspaces/typing';
import type { createVideoWorkspaceProject } from '../../composition/persistence/review-workspaces/store';
import type {
  renameVideoWorkspaceProject,
  setVideoWorkspaceCover,
} from '../../composition/persistence/review-workspaces/project-commands';
import type { SyncProductResult } from '../../contracts/messaging/contracts/runtime-message/sync-connection.types';
import type * as persistence from '../../composition/persistence/review-workspaces/store';
import type {
  ReviewSpeechPublicationChange,
  ReviewSpeechPublicationReceipt,
} from './speech-publication-state';

export type AutosaveKey = 'advanced' | 'content' | 'draft';

export type AutosaveCapture = {
  change:
    | { kind: 'advanced'; advanced: QuickEditAdvancedState }
    | {
        kind: 'content';
        videoTrackId?: string;
        content: QuickEditAdvancedContent;
        typing?: {
          actionId: string;
          target: ReviewTextTypingTarget;
          writeId: string;
          continuation: boolean;
        };
      }
    | { kind: 'draft'; annotation: ReviewAnnotation | null; before: ReviewAnnotation | null };
  acknowledge(receipt?: { checkpoint: string | null; version: string; rebased?: boolean }): void;
  fail(error: unknown): void;
};

export type ReviewEditorChange =
  | AutosaveCapture['change']
  | { kind: 'commit'; operation: ReviewOperation; consumeDraft: boolean }
  | { kind: 'history'; direction: import('../../features/video/review/types').ReviewHistoryMove };

/** A library selection identifies the material. The owning session resolves its immutable facts. */
export type ReviewLibraryInsert = Omit<
  Extract<
    import('../../features/video/review/montage/commands').SequenceCommand,
    { kind: 'insert' }
  >,
  'source'
> & { mediaId: string; expected: { id: string; duration: number }; mute: boolean };

export type ReviewLibraryBatch = {
  kind: 'insert-batch';
  items: ReviewLibraryInsert[];
  audio: { mediaId: string; lane: 'music' | 'voiceover'; time: number; duration: number }[];
};
export type ReviewClipboardCommand =
  | ({
      kind: 'copy-clips';
      token: string;
    } & ClipSelection)
  | ({
      kind: 'paste-clips';
      token: string;
    } & ClipDestination);

export type ReviewLibraryReplacement = Pick<ReviewLibraryInsert, 'mediaId' | 'expected'> & {
  kind: 'replace-source';
  sourceId: string;
};

/** The confirmation exposes material facts, without bytes or physical storage references. */
export type ReviewSequencePreview = {
  id: string;
  duration: number;
  width: number;
  height: number;
  hasAudio: boolean;
  role?: 'display' | 'camera' | 'microphone' | 'system';
  version?: string;
};

/** Admission checks remain with the originating session, including after asynchronous media reads. */
export type ReviewSequenceAdmission = {
  dryRun?: boolean;
  available?: () => boolean;
  signal?: AbortSignal;
  version?: string | undefined;
  bind?: import('./sequence-media').ReviewSequenceMedia['bind'];
  prepareInsert?: import('./sequence-media').ReviewSequenceMedia['prepareInsert'];
};

export type Failure = 'conflict' | 'changed-source' | 'missing-media' | 'invalid' | 'storage';

import type { acquireSyncCheckpointEdit } from '../../composition/persistence/sync-capture/checkpoint-publication';

export type ReviewSessionPersistence = Pick<
  typeof persistence,
  | 'saveVideoWorkspaceSnapshot'
  | 'commitVideoWorkspace'
  | 'moveVideoWorkspaceHistory'
  | 'readVideoWorkspace'
  | 'saveVideoWorkspaceAdvanced'
  | 'saveVideoWorkspaceDraft'
> & {
  onFirstSave?: (snapshot: VideoWorkspaceSnapshot) => void;
  acquireSyncCheckpointEdit?: typeof acquireSyncCheckpointEdit;
  wakeCheckpoints?: () => Promise<Extract<SyncProductResult, { kind: 'checkpoint-woken' }>>;
  readProjectCover?: (id: string) => Promise<Blob | undefined>;
  setVideoWorkspaceCover?: typeof setVideoWorkspaceCover;
  renameVideoWorkspaceProject?: typeof renameVideoWorkspaceProject;
  createVideoWorkspaceProject?: typeof createVideoWorkspaceProject;
} & Partial<
    Pick<
      typeof persistence,
      | 'saveVideoWorkspaceTyping'
      | 'commitVideoWorkspaceWithProjection'
      | 'saveVideoWorkspaceSnapshotWithProjection'
      | 'publishVideoWorkspaceDelta'
    >
  >;

export type ReviewCommittedMutation =
  | VideoWorkspaceSnapshot
  | Awaited<ReturnType<typeof persistence.commitVideoWorkspaceWithProjection>>
  | Awaited<ReturnType<typeof persistence.saveVideoWorkspaceSnapshotWithProjection>>;

export type ReviewSessionState = {
  snapshot: VideoWorkspaceSnapshot;
  document: ReturnType<typeof replayReviewHistory>;
  autosaveEnabled: boolean;
  /** Native publication is independent of local command admission. */
  saving?: boolean;
  dirty: boolean;
  pending: number;
  error: Failure | null;
};

export type ReviewSpeechReceiptState = {
  intent?: string;
  changes?: readonly ReviewSpeechPublicationChange[];
  operation?: Extract<ReviewOperation, { target: 'advancedContent' }>;
  baseRevision?: number;
};

export type ReviewFailedTranscript =
  | { key: string; receipt: ReviewSpeechPublicationReceipt }
  | undefined;

export type ReviewDurableAttempt =
  | { id: string; baseRevision: number; confirmedAbsentRevision?: number }
  | undefined;

export type ReviewTypingAttempt = {
  change: VideoWorkspaceTypingChange;
  baseRevision: number;
  attempted: boolean;
};
