import {
  isRampWorkspace,
  isSequenceWorkspace,
  rampProjectArgs,
} from '../../composition/persistence/review-workspaces/contracts';
import { readSpeedRamps } from '../../features/video/review/speed-ramp-storage';
import { rebaseReviewContent } from './content-merge';
import type { SyncCheckpointReceipt } from '../../composition/persistence/sync-capture/contracts';
import { parseSyncCheckpointReceipt } from '../../composition/persistence/sync-capture/guards';
import { VideoWorkspaceError } from '../../composition/persistence/review-workspaces/store';
import {
  lockedReviewChange,
  ReviewTrackLocked,
  withReviewTrackEnabled,
  withReviewTrackOutputVisible,
} from '../../features/video/review/advanced/track-controls';
import type {
  QuickEditAdvancedState,
  ReviewTimelineTrack,
} from '../../features/video/review/advanced/types';
import { reviewSessionPersistence } from './session-durable-access';
import { createReviewAutosaveCaptures } from './session-autosave-captures';
import type {
  AutosaveKey,
  AutosaveCapture,
  ReviewEditorChange,
  ReviewLibraryInsert,
  ReviewLibraryBatch,
  ReviewClipboardCommand,
  ReviewLibraryReplacement,
  ReviewSequenceAdmission,
  ReviewSequencePreview,
  Failure,
  ReviewSessionPersistence,
  ReviewSessionState,
  ReviewSpeechReceiptState,
  ReviewFailedTranscript,
  ReviewDurableAttempt,
  ReviewTypingAttempt,
  ReviewCommittedMutation,
} from './session-types';
import {
  failureCode,
  commitReviewWorkspace,
  saveReviewWorkspaceSnapshot,
  createReviewAnnotationPublication,
  reviewPublicationReceiptAccepted,
  reviewWriteIdentity,
  projectReviewWorkspace,
  captureReviewSpeechPublicationChanges,
  reviewDurableWorkspaceAccess,
  reviewSnapshotSaveRequest,
  saveExplicitReviewBuffer,
  resolveReviewDeltaPublisher,
} from './session-durable-access';
import { createAutosaveCoordinator, type AutosavePolicy } from '@sniptale/platform/data/autosave';
import { EDITOR_AUTOSAVE_POLICY } from '../../features/autosave/policy';
import {
  createReviewAnnotationResourceRetention,
  type ReviewPreparedAnnotationResource,
} from './annotation-resources';
import type {
  ReviewAnnotationEffect,
  ReviewAnnotationEffectSnapshot,
} from '../../features/video/review/annotation-effects/types';
import type { QuickEditAdvancedContent } from '../../features/video/review/advanced/types';
import {
  loadQuickEditAdvancedContentState,
  loadQuickEditAdvancedState,
} from '../../features/video/review/advanced/validation';
import type { ReviewSpeechTarget } from '../../contracts/ai/audio';
import { parseReviewOriginalSpeechTranscript } from '../../features/video/review/original-speech';
import { collectReviewAssetReferences } from '../../composition/persistence/review-workspaces/asset-refs';
import { parseReviewSpeechTranscript } from '../../features/video/review/speech-validation';
import type { ReviewSpeechTranscript } from '../../features/video/review/speech-transcript';
import {
  applyLocalReviewChange,
  ReviewResetRefusal,
  selectReviewOriginal,
  type LocalReviewChange,
} from './local-session';
import {
  changeClipTiming,
  type ClipTimingCommand,
} from '../../features/video/review/montage/clip-timing';
import { batchOperation, withBatchAudio } from './sequence-batch';
import {
  captureClips,
  pasteClips,
  type ClipSnapshot,
} from '../../features/video/review/montage/clipboard';
import type { SequenceCommand } from '../../features/video/review/montage/commands';
import { clipDuplicate } from '../../features/video/review/montage/occurrences';
import {
  linkSequenceContent,
  replaySequenceContent,
} from '../../features/video/review/montage/links';
import {
  differenceOfSequence,
  planSequenceEdit,
} from '../../features/video/review/montage/history';
import {
  prepareReviewSpeechPublication,
  rebaseReviewPublicationBuffer,
  reviewSpeechPublicationBasis,
  type ReviewPublicationFields,
  type ReviewSpeechPublicationChange,
  type ReviewSpeechPublicationReceipt,
} from './speech-publication-state';

import {
  parseVideoWorkspaceTypingChange,
  type VideoWorkspaceTypingChange,
} from '../../composition/persistence/review-workspaces/typing';
import { sameReviewWorkspaceValue } from '../../composition/persistence/review-workspaces/history-retention';
import {
  advanceAdmittedVideoWorkspaceMetadata,
  cloneAdmittedVideoWorkspace,
  getAdmittedVideoWorkspaceDocument,
  workspaceOperationDuration,
} from '../../composition/persistence/review-workspaces/parser';
import type {
  PublishVideoWorkspaceDeltaRequest,
  VideoWorkspace,
  VideoWorkspaceAtomicDeltaStep,
  VideoWorkspaceDeltaAck,
  VideoWorkspaceDeltaOperation,
  VideoWorkspaceDraft,
  VideoWorkspaceSnapshot,
  VideoWorkspaceOpening,
  VideoWorkspaceProjectCreationAcknowledgement,
  VideoWorkspaceStorageFormatVersion,
} from '../../composition/persistence/review-workspaces/contracts';
import type {
  ReviewAnnotation,
  ReviewHistoryMove,
  ReviewOperation,
} from '../../features/video/review/types';
import {
  createReviewAdvancedContentOperation,
  applyReviewOperation,
  replayReviewHistory,
  reviewDocumentBaseline,
} from '../../features/video/review/document';
import { reconcileReviewJobs, type ReviewLedger } from '../../features/video/review/jobs';
import { reviewLedgerSchema } from '../../features/video/review/ledger';
import { getAdmittedReviewOperation } from '../../features/video/review/validation';

type PendingDeltaLogEntry =
  | { version: number; kind: 'append'; operation: ReviewOperation; consumeDraft: boolean }
  | { version: number; kind: 'ui'; ui: QuickEditAdvancedState['ui'] }
  | { version: number; kind: 'typing'; change: VideoWorkspaceTypingChange }
  | { version: number; kind: 'cursor'; direction: ReviewHistoryMove; mutated: boolean }
  | {
      version: number;
      kind: 'draft';
      annotation: ReviewAnnotation | null;
      before: ReviewAnnotation | null;
    };

type BufferDeltaAttempt = {
  request: PublishVideoWorkspaceDeltaRequest;
  expectedResultDraftRevision: number | null;
  expectRevisionAdvance: boolean;
};

type BufferCapture = { version: number; snapshot: VideoWorkspaceSnapshot };
type BufferAttempt = {
  capture: BufferCapture;
  basis: VideoWorkspaceSnapshot;
  tentative?: true;
  delta?: BufferDeltaAttempt;
};

function sameBufferPublication(saved: VideoWorkspaceSnapshot, captured: VideoWorkspaceSnapshot) {
  const a = saved.workspace;
  const b = captured.workspace;
  if (
    a.aggregateId !== b.aggregateId ||
    isSequenceWorkspace(a) !== isSequenceWorkspace(b) ||
    isRampWorkspace(a) !== isRampWorkspace(b) ||
    a.sourceAssetId !== b.sourceAssetId ||
    a.sourceMediaId !== b.sourceMediaId ||
    a.generation !== b.generation ||
    a.createdAt !== b.createdAt ||
    a.project?.name !== b.project?.name ||
    a.cursor !== b.cursor ||
    !sameReviewWorkspaceValue(a.source, b.source) ||
    !sameReviewWorkspaceValue(
      a.history.map((value) => value.id),
      b.history.map((value) => value.id)
    ) ||
    !sameReviewWorkspaceValue(a.advanced.ui, b.advanced.ui) ||
    !sameReviewWorkspaceValue(a.advanced.recoveryV1, b.advanced.recoveryV1) ||
    !sameReviewWorkspaceValue(a.typing, b.typing) ||
    !sameReviewWorkspaceValue(a.effectSnapshots, b.effectSnapshots) ||
    !sameReviewWorkspaceValue(
      saved.draft?.annotation ?? null,
      captured.draft?.annotation ?? null
    ) ||
    !sameReviewWorkspaceValue(saved.draft?.before ?? null, captured.draft?.before ?? null)
  )
    return false;
  let left = replayReviewHistory([], 0, a.source, reviewDocumentBaseline(a));
  let right = replayReviewHistory([], 0, b.source, reviewDocumentBaseline(b));
  for (let index = 0; index <= a.history.length; index++) {
    if (!sameReviewWorkspaceValue(left, right)) return false;
    if (index < a.history.length) {
      left = applyReviewOperation(left, a.history[index]!, a.source);
      right = applyReviewOperation(right, b.history[index]!, b.source);
    }
  }
  return true;
}

/** Owns local history admission and serializes its independent durable publication. */
export function createVideoReviewSession(
  initial: VideoWorkspaceSnapshot,
  deps: ReviewSessionPersistence = reviewSessionPersistence,
  original?: VideoWorkspaceOpening['original'],
  initialCover?: Promise<Blob | undefined>
) {
  return new VideoReviewSession(initial, deps, original, initialCover).api();
}

class AnnotationTargetRefusal extends Error {}

/** One owner for the editor buffer, durable receipts, ordered writes and resource lifetime. */
class VideoReviewSession {
  private state: ReviewSessionState;
  private bufferVersion = 0;
  private pendingBuffer: BufferAttempt | undefined;
  private storageFormatVersion: VideoWorkspaceStorageFormatVersion | undefined;
  private pendingDeltaLog: PendingDeltaLogEntry[] = [];
  private fullSnapshotOnlyVersion = 0;
  private readonly publication: ReturnType<typeof createAutosaveCoordinator<'buffer', number>>;
  private durable: VideoWorkspaceSnapshot;
  private checkpointExit:
    | {
        receipt: SyncCheckpointReceipt;
        sourceAssetId: string;
        source: string;
        createdAt: number;
        workspaceRevision: number;
        draftRevision: number | null;
      }
    | undefined;
  private failedHistory = false;
  private failedProjectCommand: 'rename' | 'cover' | 'create' | undefined;
  private failedSpeechSave: string | undefined;
  private disposed = false;
  private checkpointAdmission:
    | ReturnType<typeof reviewSessionPersistence.acquireSyncCheckpointEdit>
    | undefined;
  private checkpointCleanup: Promise<void> = Promise.resolve();
  private checkpointWrote = false;
  private checkpointCommitted = false;
  private readonly checkpointActions = new Set<object>();
  private disposal: Promise<void> | undefined;
  private failedTranscript: ReviewFailedTranscript;
  private failedDurableAttempt: ReviewDurableAttempt;
  private readonly annotationResources: ReturnType<typeof createReviewAnnotationResourceRetention>;
  private readonly coordinator: ReturnType<
    typeof createAutosaveCoordinator<AutosaveKey, AutosaveCapture>
  >;
  private readonly speechReceipts = new WeakMap<
    ReviewSpeechPublicationReceipt,
    ReviewSpeechReceiptState
  >();
  private readonly listeners = new Set<() => void>();
  private readonly captures = createReviewAutosaveCaptures();
  private readonly typingAttempts = new WeakMap<AutosaveCapture, ReviewTypingAttempt>();
  private readonly autosave: ReturnType<typeof createAutosaveCoordinator<'window', null>>;
  private autosaveDrainDepth = 0;
  private activeDrain: { promise: Promise<void> } | undefined;
  private readonly immediateKeys = new Set<AutosaveKey>();
  private readonly failedAutosaveKeys = new Set<AutosaveKey>();

  constructor(
    private readonly initial: VideoWorkspaceSnapshot,
    private readonly deps: ReviewSessionPersistence,
    private original: VideoWorkspaceOpening['original'],
    private initialCover?: Promise<Blob | undefined>
  ) {
    if (this.original?.sequenceSource) this.original = structuredClone(this.original);
    this.storageFormatVersion = this.original
      ? undefined
      : this.readStorageFormatVersion(this.initial);
    this.initial = this.consumeCheckpointAcknowledgement(this.initial);
    const clonedWorkspace = cloneAdmittedVideoWorkspace(this.initial.workspace);
    const snapshot: VideoWorkspaceSnapshot = clonedWorkspace
      ? { workspace: clonedWorkspace, draft: structuredClone(this.initial.draft) }
      : structuredClone(this.initial);
    if (!clonedWorkspace) {
      const { history, source, formatVersion } = this.initial.workspace;
      for (const [index, operation] of history.entries()) {
        const admitted = getAdmittedReviewOperation(
          operation,
          workspaceOperationDuration(formatVersion, source.duration, operation)
        );
        if (admitted) snapshot.workspace.history[index] = admitted;
      }
    }
    this.state = {
      snapshot,
      document:
        (clonedWorkspace ? getAdmittedVideoWorkspaceDocument(clonedWorkspace) : null) ??
        projectReviewWorkspace(this.initial),
      autosaveEnabled: true,
      saving: false,
      dirty: false,
      pending: 0,
      error: null as Failure | null,
    };
    const durableWorkspace = cloneAdmittedVideoWorkspace(this.initial.workspace);
    this.durable = durableWorkspace
      ? { workspace: durableWorkspace, draft: structuredClone(this.initial.draft) }
      : structuredClone(this.initial);
    this.annotationResources = createReviewAnnotationResourceRetention({
      readDurableReferences: async () => {
        const saved = await this.deps.readVideoWorkspace(this.initial.workspace.aggregateId);
        return saved ? collectReviewAssetReferences(saved.workspace) : new Set<string>();
      },
    });
    this.coordinator = createAutosaveCoordinator<AutosaveKey, AutosaveCapture>({
      now: () => Date.now(),
      schedule: (callback, delay) => {
        const timer = setTimeout(callback, delay);
        return () => clearTimeout(timer);
      },
      capture: (key) => this.captures.capture(key),
      commit: (captured, key) => this.commitAutosaveCapture(captured, key),
      classifyFailure: (error) => (failureCode(error) === 'storage' ? 'retry' : 'stop'),
    });
    this.publication = createAutosaveCoordinator<'buffer', number>({
      now: () => Date.now(),
      schedule: (callback, delay) => {
        const timer = setTimeout(callback, delay);
        return () => clearTimeout(timer);
      },
      capture: () => this.bufferVersion,
      commit: async () => {
        await this.publishBuffer(false);
      },
      classifyFailure: (error) => (failureCode(error) === 'storage' ? 'retry' : 'stop'),
    });
    this.autosave = createAutosaveCoordinator<'window', null>({
      now: () => Date.now(),
      schedule: (callback, delay) => {
        const timer = setTimeout(callback, delay);
        return () => clearTimeout(timer);
      },
      capture: () => null,
      commit: async () => {
        await this.runScheduledAutosave().catch(() => undefined);
      },
      classifyFailure: () => 'retry',
    });
  }

  api() {
    return {
      getSnapshot: () => this.captures.snapshot(this.state),
      hasPendingOriginal: () => this.original !== undefined,
      getCheckpointExitReceipt: this.getCheckpointExitReceipt.bind(this),
      stageAutosave: this.stageAutosave.bind(this),
      beginCheckpointEdit: this.beginCheckpointEdit.bind(this),
      drainAutosave: this.drainAutosave.bind(this),
      flushAutosave: this.flushAutosave.bind(this),
      cancelAutosave: this.cancelAutosave.bind(this),
      ...reviewDurableWorkspaceAccess(
        this.initial.workspace.aggregateId,
        this.deps.readVideoWorkspace,
        projectReviewWorkspace
      ),
      setAutosaveEnabled: this.setAutosaveEnabled.bind(this),
      subscribe: this.subscribe.bind(this),
      saveAdvanced: this.saveAdvanced.bind(this),
      setTrackControl: this.setTrackControl.bind(this),
      setTrackControls: this.setTrackControls.bind(this),
      saveDraft: this.saveDraft.bind(this),
      commit: this.commit.bind(this),
      commitSequence: this.commitSequence.bind(this),
      previewSequenceInsert: this.previewSequenceInsert.bind(this),
      applyCommand: this.applyCommand.bind(this),
      applyEditorChange: this.applyEditorChange.bind(this),
      changeReview: this.changeReview.bind(this),
      applyAnnotationEffect: this.applyAnnotationEffect.bind(this),
      ownsAnnotationResource: this.annotationResources.has,
      readAnnotationResource: this.readAnnotationResource.bind(this),
      createSpeechPublicationReceipt: this.createSpeechPublicationReceipt.bind(this),
      recoverSpeechPublication: this.recoverSpeechPublication.bind(this),
      publishSpeechTranscripts: this.publishSpeechTranscripts.bind(this),
      saveSpeechTranscript: this.saveSpeechTranscript.bind(this),
      recoverDurableOperation: this.recoverDurableOperation.bind(this),
      commitDurable: this.commitDurable.bind(this),
      saveBuffered: () => this.enqueue(() => this.saveBufferExplicitly()),
      rename: (name: string) => this.updateProject(name),
      setProjectCover: (cover: Blob) => this.updateProject(cover),
      readProjectCover: async () =>
        this.original
          ? await this.initialCover
          : (this.deps.readProjectCover ?? reviewSessionPersistence.readProjectCover)(
              this.state.snapshot.workspace.aggregateId
            ),
      createProject: this.createProject.bind(this),
      reset: this.reset.bind(this),
      history: this.history.bind(this),
      reload: this.reload.bind(this),
      flush: this.flush.bind(this),
      dispose: this.dispose.bind(this),
    };
  }

  private readStorageFormatVersion(
    snapshot: VideoWorkspaceSnapshot | null | undefined
  ): VideoWorkspaceStorageFormatVersion | undefined {
    const version = snapshot?.storageFormatVersion;
    return version === 2 ||
      version === 3 ||
      version === 4 ||
      version === 5 ||
      version === 6 ||
      version === 7 ||
      version === 8 ||
      version === 9 ||
      version === 10
      ? version
      : undefined;
  }

  private stripTransientMetadata(snapshot: VideoWorkspaceSnapshot): VideoWorkspaceSnapshot {
    if (
      !Object.hasOwn(snapshot, 'checkpointReceipt') &&
      !Object.hasOwn(snapshot, 'storageFormatVersion')
    )
      return snapshot;
    const {
      checkpointReceipt: _receipt,
      storageFormatVersion: _storageFormatVersion,
      ...canonical
    } = snapshot;
    return canonical;
  }

  private consumeCheckpointAcknowledgement(
    acknowledged: VideoWorkspaceSnapshot,
    rawReceipt: unknown = acknowledged.checkpointReceipt
  ): VideoWorkspaceSnapshot {
    const snapshot = this.stripTransientMetadata(acknowledged);
    const receipt = parseSyncCheckpointReceipt(rawReceipt);
    this.checkpointExit = undefined;
    if (
      !this.disposed &&
      receipt?.rootKind === 'video-review' &&
      receipt.rootId === this.initial.workspace.aggregateId &&
      receipt.rootId === snapshot.workspace.aggregateId
    ) {
      this.checkpointExit = {
        receipt,
        sourceAssetId: snapshot.workspace.sourceAssetId,
        source: JSON.stringify(snapshot.workspace.source),
        createdAt: snapshot.workspace.createdAt,
        workspaceRevision: snapshot.workspace.revision,
        draftRevision: snapshot.draft?.revision ?? null,
      };
    }
    return snapshot;
  }

  /** Returns the current clean native ACK receipt without reading or changing persistence. */
  private getCheckpointExitReceipt(): SyncCheckpointReceipt | null {
    const selected = this.checkpointExit;
    if (
      !selected ||
      this.disposed ||
      this.state.error ||
      this.state.dirty ||
      this.state.pending ||
      this.captures.hasPending() ||
      this.checkpointActions.size
    )
      return null;
    const { workspace, draft } = this.durable;
    if (
      selected.receipt.rootId !== workspace.aggregateId ||
      selected.sourceAssetId !== workspace.sourceAssetId ||
      selected.source !== JSON.stringify(workspace.source) ||
      selected.createdAt !== workspace.createdAt ||
      selected.workspaceRevision !== workspace.revision ||
      selected.draftRevision !== (draft?.revision ?? null)
    )
      return null;
    return { ...selected.receipt };
  }

  /** The session owns native admission; field owners report only their local action lifetime. */
  private beginCheckpointEdit() {
    if (this.disposed) return () => undefined;
    const action = {};
    this.checkpointActions.add(action);
    return () => {
      this.checkpointActions.delete(action);
      this.releaseCheckpointIfIdle();
    };
  }

  private acquireCheckpointAdmission() {
    if (!this.checkpointAdmission) {
      const admission = (
        this.deps.acquireSyncCheckpointEdit ?? reviewSessionPersistence.acquireSyncCheckpointEdit
      )();
      this.checkpointAdmission = admission;
      void admission.catch(() => {
        if (this.checkpointAdmission === admission) this.checkpointAdmission = undefined;
      });
    }
    return this.checkpointAdmission;
  }

  private releaseCheckpointIfIdle(force = false) {
    if (
      !force &&
      (this.state.pending ||
        this.checkpointActions.size ||
        this.captures.hasPending() ||
        (this.state.dirty && (this.state.autosaveEnabled || this.checkpointWrote)))
    )
      return;
    const admission = this.checkpointAdmission;
    if (!admission) return;
    this.checkpointAdmission = undefined;
    const committed = this.checkpointCommitted;
    this.checkpointCommitted = false;
    this.checkpointWrote = false;
    this.checkpointCleanup = this.checkpointCleanup
      .then(async () => {
        const lease = await admission;
        await lease.release();
        if (committed) void this.deps.wakeCheckpoints?.().catch(() => undefined);
      })
      .catch(() => undefined);
  }

  private emit() {
    this.captures.snapshot(this.state);
    for (const listener of this.listeners) listener();
  }

  private prepareTyping(
    content: QuickEditAdvancedContent,
    typing: NonNullable<Extract<AutosaveCapture['change'], { kind: 'content' }>['typing']>
  ) {
    const change = parseVideoWorkspaceTypingChange(
      {
        ...typing,
        at: Date.now(),
        before: this.state.document.advancedContent,
        after: content,
      },
      isRampWorkspace(this.state.snapshot.workspace) ? readSpeedRamps : undefined
    );
    if (!change) throw new Error('Invalid typing capture.');
    return change;
  }

  private prepareContentOperation(
    content: QuickEditAdvancedContent,
    videoTrackId?: string
  ): ReviewOperation | null {
    const { sequence, advancedContent: before } = this.state.document;
    if (sequence) {
      // Capture the ownership change with the content. Replay needs no editor focus.
      const linked = linkSequenceContent(sequence, before, content, videoTrackId);
      // A normal content operation already reconstructs the default anchor.
      // Only a different binding needs a combined operation in history.
      if (
        linked !== sequence &&
        !sameReviewWorkspaceValue(linked, replaySequenceContent(sequence, before, content))
      )
        return {
          id: crypto.randomUUID(),
          at: Date.now(),
          target: 'sequence',
          action: 'target',
          change: differenceOfSequence(sequence, linked),
          content: { before, after: content },
        };
    }
    return createReviewAdvancedContentOperation({
      id: crypto.randomUUID(),
      at: Date.now(),
      before: this.state.document.advancedContent,
      after: content,
    });
  }

  private async commitTypingCapture(
    captured: AutosaveCapture,
    content: QuickEditAdvancedContent,
    typing: NonNullable<Extract<AutosaveCapture['change'], { kind: 'content' }>['typing']>
  ) {
    let attempt = this.typingAttempts.get(captured);
    if (!attempt) {
      const change = this.prepareTyping(content, typing);
      attempt = { change, baseRevision: this.state.snapshot.workspace.revision, attempted: false };
      this.typingAttempts.set(captured, attempt);
    }
    if (attempt.attempted) return;
    await this.execute(
      async () => this.state.snapshot,
      { kind: 'typing', change: attempt.change },
      undefined,
      false
    );
    attempt.attempted = true;
  }

  private scheduleAutosave(policy: AutosavePolicy = EDITOR_AUTOSAVE_POLICY) {
    if (!this.disposed) this.autosave.request('window', policy);
  }

  private async drainAllStagedCaptures() {
    while (this.activeDrain) {
      await this.activeDrain.promise;
      if (!this.captures.hasPending()) return;
    }
    const drain = {
      promise: (async () => {
        this.autosaveDrainDepth++;
        try {
          this.immediateKeys.clear();
          await this.coordinator.flushCaptured();
          while (!this.disposed && this.immediateKeys.size) {
            const next = [...this.immediateKeys];
            this.immediateKeys.clear();
            await this.coordinator.flushCaptured(next);
          }
        } finally {
          this.autosaveDrainDepth--;
        }
      })(),
    };
    this.activeDrain = drain;
    try {
      await drain.promise;
    } finally {
      if (this.activeDrain === drain) this.activeDrain = undefined;
    }
  }

  private async runScheduledAutosave() {
    if (this.disposed) return;
    await this.drainAllStagedCaptures();
    if (this.disposed || !this.state.dirty || !this.state.autosaveEnabled) return;
    this.requestBufferPublication({ delay: 0 });
  }

  private async drainAutosaveCaptures(keys: Iterable<AutosaveKey> | undefined, durable: boolean) {
    const beforeVersion = this.bufferVersion;
    if (keys === undefined) await this.drainAllStagedCaptures();
    else await this.coordinator.flushCaptured(keys);
    if (!this.captures.hasPending() && (!this.state.dirty || !this.state.autosaveEnabled)) {
      this.autosave.cancel('window');
      return;
    }
    if (
      this.bufferVersion !== beforeVersion &&
      this.state.dirty &&
      this.state.autosaveEnabled &&
      !this.disposed
    ) {
      if (durable) {
        if (!this.captures.hasPending()) this.autosave.cancel('window');
        this.requestBufferPublication({ delay: 0 });
      } else {
        this.scheduleAutosave(EDITOR_AUTOSAVE_POLICY);
      }
    }
  }

  /** Drains staged UI captures into the local buffer without starting durable publication. */
  private drainAutosave(keys?: Iterable<AutosaveKey>) {
    return this.drainAutosaveCaptures(keys, false);
  }

  private flushAutosave(keys?: Iterable<AutosaveKey>) {
    return this.drainAutosaveCaptures(keys, true);
  }

  private requestBufferPublication(policy: AutosavePolicy = EDITOR_AUTOSAVE_POLICY) {
    if (this.state.autosaveEnabled && !this.disposed) this.publication.request('buffer', policy);
  }

  private acceptLocalSnapshot(snapshot: VideoWorkspaceSnapshot, schedulePublication = true) {
    this.bufferVersion++;
    const dirty =
      !this.original ||
      (!!this.pendingBuffer && !this.pendingBuffer.tentative) ||
      snapshot.workspace.history.length > 0 ||
      (isSequenceWorkspace(snapshot.workspace) &&
        !sameReviewWorkspaceValue(snapshot.workspace.baseline, this.initial.workspace.baseline)) ||
      snapshot.draft !== null;
    this.state = {
      ...this.state,
      snapshot,
      document:
        getAdmittedVideoWorkspaceDocument(snapshot.workspace) ?? projectReviewWorkspace(snapshot),
      dirty,
    };
    if (dirty) {
      if (schedulePublication) {
        if (this.state.autosaveEnabled && !this.disposed)
          this.scheduleAutosave(EDITOR_AUTOSAVE_POLICY);
        else this.publication.cancel('buffer');
      }
    } else {
      this.publication.cancel('buffer');
      if (!this.captures.hasPending()) this.autosave.cancel('window');
    }
    return snapshot;
  }

  private retainedBufferReferences() {
    const references = new Set(collectReviewAssetReferences(this.state.snapshot.workspace));
    if (this.pendingBuffer)
      for (const reference of collectReviewAssetReferences(
        this.pendingBuffer.capture.snapshot.workspace
      ))
        references.add(reference);
    return references;
  }

  private clearPendingDeltaLog() {
    this.pendingDeltaLog = [];
    this.fullSnapshotOnlyVersion = 0;
  }

  private markFullSnapshotOnly(version = this.bufferVersion) {
    this.fullSnapshotOnlyVersion = Math.max(this.fullSnapshotOnlyVersion, version);
    this.pendingDeltaLog = [];
  }

  private trimPendingDeltaLog(acknowledgedVersion: number) {
    if (this.fullSnapshotOnlyVersion <= acknowledgedVersion) this.fullSnapshotOnlyVersion = 0;
    if (this.pendingDeltaLog.length)
      this.pendingDeltaLog = this.pendingDeltaLog.filter(
        (entry) => entry.version > acknowledgedVersion
      );
  }

  private recordLocalChange(
    version: number,
    prev: VideoWorkspaceSnapshot,
    next: VideoWorkspaceSnapshot,
    local: LocalReviewChange
  ) {
    if (local.kind === 'reset' || next.workspace.formatVersion >= 5) {
      this.markFullSnapshotOnly(version);
      return;
    }
    if (local.kind === 'commit') {
      if (local.effectSnapshots?.length) {
        this.markFullSnapshotOnly(version);
        return;
      }
      const operation =
        next.workspace.cursor > 0
          ? next.workspace.history[next.workspace.cursor - 1]!
          : local.operation;
      this.pendingDeltaLog.push({
        version,
        kind: 'append',
        operation,
        consumeDraft: local.consumeDraft,
      });
      return;
    }
    if (local.kind === 'advanced') {
      if (
        !sameReviewWorkspaceValue(
          prev.workspace.advanced.recoveryV1,
          next.workspace.advanced.recoveryV1
        )
      ) {
        this.markFullSnapshotOnly(version);
        return;
      }
      this.pendingDeltaLog.push({ version, kind: 'ui', ui: next.workspace.advanced.ui });
      return;
    }
    if (local.kind === 'typing') {
      this.pendingDeltaLog.push({ version, kind: 'typing', change: local.change });
      return;
    }
    if (local.kind === 'draft') {
      this.pendingDeltaLog.push({
        version,
        kind: 'draft',
        annotation: next.draft?.annotation ?? null,
        before: next.draft?.before ?? null,
      });
      return;
    }
    const mutated =
      next.workspace.cursor !== prev.workspace.cursor || prev.workspace.typing !== undefined;
    this.pendingDeltaLog.push({ version, kind: 'cursor', direction: local.direction, mutated });
  }

  private buildBufferDeltaAttempt(
    basis: VideoWorkspaceSnapshot,
    captureVersion: number
  ): BufferDeltaAttempt | undefined {
    if (
      this.storageFormatVersion !== 7 ||
      basis.workspace.formatVersion >= 5 ||
      this.original ||
      this.fullSnapshotOnlyVersion > 0 ||
      !resolveReviewDeltaPublisher(this.deps)
    )
      return undefined;
    const entries = this.pendingDeltaLog.filter((entry) => entry.version <= captureVersion);
    if (!entries.length) return undefined;
    let simulatedDraftRevision: number | null = basis.draft?.revision ?? null;
    let expectRevisionAdvance = false;
    const steps: VideoWorkspaceAtomicDeltaStep[] = [];
    for (const entry of entries) {
      if (entry.kind === 'append') {
        if (entry.consumeDraft) {
          if (simulatedDraftRevision === null) return undefined;
          steps.push({
            kind: 'append',
            operation: entry.operation,
            consumeDraftRevision: simulatedDraftRevision,
          });
          simulatedDraftRevision = null;
        } else {
          steps.push({ kind: 'append', operation: entry.operation });
        }
        expectRevisionAdvance = true;
      } else if (entry.kind === 'draft') {
        if (entry.annotation !== null || simulatedDraftRevision !== null)
          expectRevisionAdvance = true;
        steps.push({ kind: 'draft', annotation: entry.annotation, before: entry.before });
        simulatedDraftRevision =
          entry.annotation === null ? null : (simulatedDraftRevision ?? 0) + 1;
      } else if (entry.kind === 'ui') {
        steps.push({ kind: 'ui', ui: entry.ui });
        expectRevisionAdvance = true;
      } else if (entry.kind === 'typing') {
        steps.push({ kind: 'typing', change: entry.change });
        expectRevisionAdvance = true;
      } else {
        steps.push({ kind: 'cursor', direction: entry.direction });
        if (entry.mutated) expectRevisionAdvance = true;
      }
    }
    const delta: VideoWorkspaceDeltaOperation =
      steps.length === 1 ? steps[0]! : { kind: 'batch', steps };
    return {
      request: {
        aggregateId: basis.workspace.aggregateId,
        expectedRevision: basis.workspace.revision,
        expectedSourceAssetId: basis.workspace.sourceAssetId,
        expectedDraftRevision: basis.draft?.revision ?? null,
        expectedGeneration: basis.workspace.generation,
        requestToken: crypto.randomUUID(),
        delta,
      },
      expectedResultDraftRevision: simulatedDraftRevision,
      expectRevisionAdvance,
    };
  }

  private replayDeltaLogEntries(
    base: VideoWorkspaceSnapshot,
    entries: readonly PendingDeltaLogEntry[]
  ): VideoWorkspaceSnapshot {
    let current = base;
    for (const entry of entries) {
      if (entry.kind === 'append') {
        current = applyLocalReviewChange(current, {
          kind: 'commit',
          operation: entry.operation,
          consumeDraft: entry.consumeDraft,
        });
      } else if (entry.kind === 'ui') {
        current = applyLocalReviewChange(current, {
          kind: 'advanced',
          advanced: { ...current.workspace.advanced, ui: entry.ui },
        });
      } else if (entry.kind === 'typing') {
        current = applyLocalReviewChange(current, { kind: 'typing', change: entry.change });
      } else if (entry.kind === 'draft') {
        current = applyLocalReviewChange(current, {
          kind: 'draft',
          annotation: entry.annotation,
          before: entry.before,
        });
      } else {
        current = applyLocalReviewChange(current, { kind: 'history', direction: entry.direction });
      }
    }
    return current;
  }

  private acknowledgedDocument(
    candidate: ReviewSessionState['document'],
    preserveIfUnchanged: boolean
  ) {
    return preserveIfUnchanged && sameReviewWorkspaceValue(candidate, this.state.document)
      ? this.state.document
      : candidate;
  }

  private async reconcileCompactedDeltaAck(attempt: BufferAttempt, ack: VideoWorkspaceDeltaAck) {
    const read = await this.deps.readVideoWorkspace(attempt.basis.workspace.aggregateId);
    if (
      !read ||
      read.workspace.aggregateId !== attempt.basis.workspace.aggregateId ||
      read.workspace.sourceAssetId !== attempt.basis.workspace.sourceAssetId ||
      read.workspace.generation !== attempt.basis.workspace.generation ||
      read.workspace.createdAt !== attempt.basis.workspace.createdAt ||
      !sameReviewWorkspaceValue(read.workspace.source, attempt.basis.workspace.source) ||
      read.workspace.revision < ack.revision ||
      (read.workspace.revision === ack.revision &&
        (read.workspace.cursor !== ack.cursor ||
          read.workspace.history.length !== ack.historyLength ||
          (read.draft?.revision ?? null) !== ack.draftRevision ||
          !sameReviewWorkspaceValue(read.workspace.typing, ack.typing)))
    )
      throw new VideoWorkspaceError('conflict');
    this.storageFormatVersion = this.readStorageFormatVersion(read);
    const canonical = this.consumeCheckpointAcknowledgement(
      read,
      ack.checkpointReceipt ?? read.checkpointReceipt
    );
    this.noteAcknowledgedWrite(canonical, attempt.basis.workspace.revision);
    this.durable = canonical;
    if (this.pendingBuffer === attempt) this.pendingBuffer = undefined;
    const hadFullOnlyAfter = this.fullSnapshotOnlyVersion > attempt.capture.version;
    this.trimPendingDeltaLog(attempt.capture.version);
    if (this.disposed) return;
    const current = this.bufferVersion === attempt.capture.version;
    const preserveUnchanged = !attempt.tentative && canonical.workspace.revision === ack.revision;
    if (current) {
      const nextDocument =
        getAdmittedVideoWorkspaceDocument(canonical.workspace) ?? projectReviewWorkspace(canonical);
      this.state = {
        ...this.state,
        snapshot: canonical,
        document: this.acknowledgedDocument(nextDocument, preserveUnchanged),
        dirty: false,
        error: this.state.error === 'storage' ? null : this.state.error,
      };
      return;
    }
    if (!hadFullOnlyAfter && this.pendingDeltaLog.length > 0) {
      const replayed = this.replayDeltaLogEntries(canonical, this.pendingDeltaLog);
      const nextDocument =
        getAdmittedVideoWorkspaceDocument(replayed.workspace) ?? projectReviewWorkspace(replayed);
      this.state = {
        ...this.state,
        snapshot: replayed,
        document: this.acknowledgedDocument(nextDocument, preserveUnchanged),
        dirty: true,
        error: this.state.error === 'storage' ? null : this.state.error,
      };
      return;
    }
    this.markFullSnapshotOnly(this.bufferVersion);
    this.state = {
      ...this.state,
      snapshot: {
        ...this.state.snapshot,
        workspace: {
          ...this.state.snapshot.workspace,
          revision: canonical.workspace.revision,
          updatedAt: canonical.workspace.updatedAt,
        },
      },
      dirty: true,
      error: this.state.error === 'storage' ? null : this.state.error,
    };
  }

  private async acknowledgeDeltaBuffer(attempt: BufferAttempt, ack: VideoWorkspaceDeltaAck) {
    const delta = attempt.delta!;
    const validRevision = delta.expectRevisionAdvance
      ? Number.isSafeInteger(ack.revision) && ack.revision > attempt.basis.workspace.revision
      : Number.isSafeInteger(ack.revision) && ack.revision >= attempt.basis.workspace.revision;
    if (
      ack.requestToken !== delta.request.requestToken ||
      ack.aggregateId !== attempt.basis.workspace.aggregateId ||
      !validRevision ||
      !Number.isFinite(ack.updatedAt) ||
      ack.updatedAt < attempt.basis.workspace.updatedAt ||
      !Number.isSafeInteger(ack.historyStart) ||
      ack.historyStart < 0 ||
      !Number.isSafeInteger(ack.historyLength) ||
      ack.historyLength < 0 ||
      !Number.isSafeInteger(ack.cursor) ||
      ack.cursor < 0 ||
      ack.cursor > ack.historyLength ||
      ack.draftRevision !== delta.expectedResultDraftRevision ||
      (ack.draftRevision !== null &&
        (!Number.isSafeInteger(ack.draftRevision) || ack.draftRevision < 1))
    )
      throw new VideoWorkspaceError('conflict');

    const captured = attempt.capture.snapshot;
    const historyMatched =
      ack.cursor === captured.workspace.cursor &&
      ack.historyLength === captured.workspace.history.length &&
      sameReviewWorkspaceValue(ack.typing, captured.workspace.typing);
    if (!historyMatched) {
      await this.reconcileCompactedDeltaAck(attempt, ack);
      return;
    }

    const ackedDraft: VideoWorkspaceDraft | null =
      captured.draft && ack.draftRevision !== null
        ? { ...captured.draft, revision: ack.draftRevision, updatedAt: ack.updatedAt }
        : null;
    const { typing: _capturedTyping, ...baseWorkspace } = captured.workspace;
    const ackedWorkspace: VideoWorkspace = advanceAdmittedVideoWorkspaceMetadata(
      captured.workspace,
      ack.revision,
      ack.updatedAt
    ) ?? {
      ...baseWorkspace,
      revision: ack.revision,
      cursor: ack.cursor,
      updatedAt: ack.updatedAt,
      ...(ack.typing !== undefined ? { typing: ack.typing } : {}),
    };
    const ackedSnapshot: VideoWorkspaceSnapshot = {
      workspace: ackedWorkspace,
      draft: ackedDraft,
    };
    this.consumeCheckpointAcknowledgement(ackedSnapshot, ack.checkpointReceipt);
    this.noteAcknowledgedWrite(ackedSnapshot, attempt.basis.workspace.revision);
    this.durable = ackedSnapshot;
    if (this.pendingBuffer === attempt) this.pendingBuffer = undefined;
    this.trimPendingDeltaLog(attempt.capture.version);
    if (this.disposed) return;
    const current = this.bufferVersion === attempt.capture.version;
    if (current) {
      this.state = {
        ...this.state,
        snapshot: ackedSnapshot,
        dirty: false,
        error: this.state.error === 'storage' ? null : this.state.error,
      };
      return;
    }
    const nextDraft =
      this.state.snapshot.draft === captured.draft ? ackedDraft : this.state.snapshot.draft;
    const nextWorkspace = advanceAdmittedVideoWorkspaceMetadata(
      this.state.snapshot.workspace,
      ack.revision,
      ack.updatedAt
    ) ?? {
      ...this.state.snapshot.workspace,
      revision: ack.revision,
      updatedAt: ack.updatedAt,
    };
    this.state = {
      ...this.state,
      snapshot: {
        workspace: nextWorkspace,
        draft: nextDraft,
      },
      dirty: true,
      error: this.state.error === 'storage' ? null : this.state.error,
    };
  }

  private acknowledgeBuffer(attempt: BufferAttempt, committed: ReviewCommittedMutation) {
    const returned = 'snapshot' in committed ? committed.snapshot : committed;
    const rawReceipt =
      'snapshot' in committed
        ? (committed.checkpointReceipt ?? returned.checkpointReceipt)
        : returned.checkpointReceipt;
    if (
      returned.workspace.aggregateId !== attempt.basis.workspace.aggregateId ||
      isSequenceWorkspace(returned.workspace) !== isSequenceWorkspace(attempt.basis.workspace) ||
      isRampWorkspace(returned.workspace) !== isRampWorkspace(attempt.capture.snapshot.workspace) ||
      returned.workspace.sourceAssetId !== attempt.basis.workspace.sourceAssetId ||
      returned.workspace.generation !== attempt.basis.workspace.generation ||
      returned.workspace.createdAt !== attempt.basis.workspace.createdAt ||
      !sameReviewWorkspaceValue(returned.workspace.source, attempt.basis.workspace.source) ||
      returned.workspace.revision <= attempt.basis.workspace.revision
    )
      throw new VideoWorkspaceError('conflict');
    this.storageFormatVersion = this.readStorageFormatVersion(returned);
    const snapshot = this.consumeCheckpointAcknowledgement(returned, rawReceipt);
    this.noteAcknowledgedWrite(snapshot, attempt.basis.workspace.revision);
    this.durable = snapshot;
    if (this.original) {
      this.original = undefined;
      this.initialCover = undefined;
      this.deps.onFirstSave?.(snapshot);
    }
    if (this.pendingBuffer === attempt) this.pendingBuffer = undefined;
    this.trimPendingDeltaLog(attempt.capture.version);
    if (this.disposed) return;
    const current = this.bufferVersion === attempt.capture.version;
    const nextDocument = current
      ? 'snapshot' in committed
        ? committed.document
        : (getAdmittedVideoWorkspaceDocument(snapshot.workspace) ??
          projectReviewWorkspace(snapshot))
      : this.state.document;
    this.state = {
      ...this.state,
      snapshot: current
        ? snapshot
        : {
            ...this.state.snapshot,
            workspace: {
              ...this.state.snapshot.workspace,
              revision: snapshot.workspace.revision,
            },
          },
      document: current
        ? this.acknowledgedDocument(
            nextDocument,
            !attempt.tentative &&
              snapshot.workspace.revision === attempt.basis.workspace.revision + 1
          )
        : this.state.document,
      dirty: !current,
      error: this.state.error === 'storage' ? null : this.state.error,
    };
  }

  private acknowledgeRetainedBuffer(attempt: BufferAttempt, saved: VideoWorkspaceSnapshot) {
    if (
      saved.workspace.revision !== attempt.basis.workspace.revision + 1 ||
      !sameBufferPublication(saved, attempt.capture.snapshot)
    )
      throw new VideoWorkspaceError('conflict');
    this.acknowledgeBuffer(attempt, saved);
  }

  private forgetTentativeBuffer() {
    this.pendingBuffer = undefined;
    this.state = { ...this.state, error: null };
    this.coordinator.resume();
  }

  private async settleBufferAttempt(attempt: BufferAttempt, retry: boolean, chosenCover?: Blob) {
    if (attempt.delta) {
      const publishDelta = resolveReviewDeltaPublisher(this.deps);
      if (!publishDelta) throw new VideoWorkspaceError('conflict');
      const ack = await publishDelta(attempt.delta.request);
      await this.acknowledgeDeltaBuffer(attempt, ack);
      return;
    }
    if (retry) {
      const read = await this.deps.readVideoWorkspace(attempt.basis.workspace.aggregateId);
      if (attempt.tentative && this.pendingBuffer !== attempt) return;
      if (!read && attempt.tentative) {
        // The attachment owner may have cancelled its uncommitted bytes.
        this.forgetTentativeBuffer();
        return;
      }
      if (!read && !this.original) throw new VideoWorkspaceError('conflict');
      if (
        read &&
        (isSequenceWorkspace(read.workspace) !== isSequenceWorkspace(attempt.basis.workspace) ||
          read.workspace.sourceAssetId !== attempt.basis.workspace.sourceAssetId ||
          read.workspace.generation !== attempt.basis.workspace.generation ||
          read.workspace.createdAt !== attempt.basis.workspace.createdAt ||
          !sameReviewWorkspaceValue(read.workspace.source, attempt.basis.workspace.source))
      )
        throw new VideoWorkspaceError('conflict');
      if (read && read.workspace.revision !== attempt.basis.workspace.revision) {
        this.acknowledgeRetainedBuffer(attempt, read);
        return;
      }
    }
    const cover = this.original ? (chosenCover ?? (await this.initialCover)) : undefined;
    const acknowledged = await saveReviewWorkspaceSnapshot(this.deps, {
      ...(cover ? { initialCover: cover, explicitCover: !!chosenCover } : {}),
      ...reviewSnapshotSaveRequest(attempt.basis, attempt.capture.snapshot),
      ...(this.original ? { original: this.original } : {}),
    });
    this.acknowledgeBuffer(attempt, acknowledged);
  }

  private async publishBuffer(explicit: boolean, chosenCover?: Blob) {
    if (!this.state.dirty && !this.pendingBuffer) return this.state.snapshot;
    if (import.meta.env.MODE === 'test-e2e') {
      globalThis.performance?.mark?.('sniptale:video-review:publishBuffer:start');
    }
    this.state = { ...this.state, saving: true };
    this.emit();
    if (import.meta.env.MODE === 'test-e2e') {
      globalThis.performance?.mark?.('sniptale:video-review:publishBuffer:afterSavingEmit');
    }
    try {
      await this.acquireCheckpointAdmission();
      if (import.meta.env.MODE === 'test-e2e') {
        globalThis.performance?.mark?.(
          'sniptale:video-review:publishBuffer:afterCheckpointAdmission'
        );
      }
      this.checkpointWrote = true;
      const previous = this.pendingBuffer;
      if (previous) await this.settleBufferAttempt(previous, true);
      if (this.state.dirty && (explicit || (this.state.autosaveEnabled && !this.disposed))) {
        const capture = { version: this.bufferVersion, snapshot: this.state.snapshot };
        const delta = this.buildBufferDeltaAttempt(this.durable, capture.version);
        if (import.meta.env.MODE === 'test-e2e') {
          globalThis.performance?.mark?.('sniptale:video-review:publishBuffer:afterBuildDelta');
        }
        const attempt: BufferAttempt = {
          capture,
          basis: this.durable,
          ...(delta ? { delta } : {}),
        };
        this.pendingBuffer = attempt;
        await this.settleBufferAttempt(attempt, false, chosenCover);
      }
      if (this.annotationResources.hasPending())
        await this.annotationResources.reconcile(
          this.retainedBufferReferences(),
          !this.state.dirty
        );
      if (!this.state.dirty && !this.captures.hasPending()) this.autosave.cancel('window');
      return this.state.snapshot;
    } catch (error) {
      this.state = {
        ...this.state,
        error: failureCode(error),
        dirty: this.state.dirty || !this.pendingBuffer?.tentative,
      };
      if (this.state.error !== 'storage') this.coordinator.suspend(error);
      throw error;
    } finally {
      this.state = { ...this.state, saving: false };
      this.emit();
      this.releaseCheckpointIfIdle();
      if (import.meta.env.MODE === 'test-e2e') {
        globalThis.performance?.mark?.('sniptale:video-review:publishBuffer:end');
      }
    }
  }

  private async persistBuffer() {
    return this.publishBuffer(true);
  }

  private saveBufferExplicitly() {
    return this.pendingBuffer?.tentative
      ? this.persistBuffer()
      : saveExplicitReviewBuffer(this.state, this.persistBuffer.bind(this));
  }

  private async reconcileTentativeBuffer() {
    const attempt = this.pendingBuffer;
    if (attempt?.tentative) await this.settleBufferAttempt(attempt, true);
  }

  private firstBufferFor(operation: ReviewOperation): BufferAttempt | undefined {
    const attempt = this.pendingBuffer;
    if (
      this.original &&
      attempt?.capture.snapshot.workspace.history.some((entry) =>
        sameReviewWorkspaceValue(entry, operation)
      )
    )
      return attempt;
    return undefined;
  }

  private async publishFirstDurableOperation(operation: ReviewOperation) {
    const capture = {
      version: this.bufferVersion,
      snapshot: applyLocalReviewChange(this.state.snapshot, {
        kind: 'commit',
        operation,
        consumeDraft: false,
      }),
    };
    // Explicit attachments remain invisible until the writer accepts their resources.
    const attempt: BufferAttempt = { capture, basis: this.durable, tentative: true };
    this.pendingBuffer = attempt;
    await this.settleBufferAttempt(attempt, false);
    this.failedDurableAttempt = undefined;
    return this.state.snapshot;
  }

  /** Check the mounted editor again after all earlier changes and before local admission. */
  /** The note operation and its ledger share one buffer version and one publication. */
  private async changeReview(
    update: (
      ledger: ReviewLedger,
      document: ReviewSessionState['document']
    ) => ReviewOperation | undefined
  ) {
    await this.enqueueLocal(async () => {
      if (this.state.error && this.state.error !== 'storage') throw new Error('save-required');
      const { document, snapshot } = this.state;
      const ledger = structuredClone(
        snapshot.workspace.advanced.ui.review ?? { clock: 0, jobs: [] }
      );
      reconcileReviewJobs(ledger, document, document, snapshot.workspace.source.duration);
      const operation = update(ledger, document);
      if (operation) {
        return this.acceptLocalChange(
          { kind: 'commit', operation, consumeDraft: false },
          false,
          true,
          false,
          ledger
        );
      }
      const { workspace } = snapshot;
      const ui = { ...workspace.advanced.ui, review: reviewLedgerSchema.parse(ledger) };
      const next = {
        ...snapshot,
        workspace: { ...workspace, advanced: { ...workspace.advanced, ui } },
      };
      this.bufferVersion++;
      this.state = { ...this.state, snapshot: next, dirty: true };
      if (workspace.formatVersion < 5)
        this.pendingDeltaLog.push({ version: this.bufferVersion, kind: 'ui', ui });
      return next;
    });
    return this.enqueue(() => this.saveBufferExplicitly());
  }

  /** Admit a completed UI gesture in the same queue as local commands and agent batches. */
  private applyEditorChange(
    change: ReviewEditorChange,
    available: () => boolean,
    basis?: ReviewSessionState
  ) {
    const captured = structuredClone(change);
    return this.enqueueLocal(async () => {
      if (!available() || this.disposed) throw new Error('stale');
      if (this.captures.hasPending() || this.state.error) throw new Error('busy');
      let local: LocalReviewChange;
      if (captured.kind === 'content') {
        const parsed = loadQuickEditAdvancedContentState(captured.content, readSpeedRamps);
        if (!parsed) throw new Error('invalid');
        const content = basis ? rebaseReviewContent(basis, parsed, this.state) : parsed;
        if (captured.typing) {
          local = { kind: 'typing', change: this.prepareTyping(content, captured.typing) };
        } else {
          const operation = this.prepareContentOperation(content, captured.videoTrackId);
          if (!operation) return this.state.snapshot;
          local = { kind: 'commit', operation, consumeDraft: false };
        }
      } else if (captured.kind === 'advanced') {
        local = { kind: 'advanced', advanced: this.prepareAdvancedUi(captured.advanced) };
      } else local = captured;
      const retained = collectReviewAssetReferences(this.state.snapshot.workspace);
      return this.acceptLocalChange(local, true, false, false, undefined, retained);
    });
  }

  private applyCommand(
    basis: ReviewSessionState['document'],
    available: () => boolean,
    change:
      | { kind: 'commit'; operation: ReviewOperation; consumeDraft: false }
      | { kind: 'history'; direction: 'undo' | 'redo' },
    dryRun = false,
    contentBase?: ReviewSessionState,
    inheritedFontCues?: ReadonlySet<string>
  ) {
    const captured = structuredClone(change);
    const inherited = contentBase && inheritedFontCues ? new Set(inheritedFontCues) : undefined;
    return this.enqueueLocal(async () => {
      if (this.disposed) throw Error('stale');
      if (
        contentBase &&
        captured.kind === 'commit' &&
        captured.operation.target === 'advancedContent'
      ) {
        captured.operation.after = rebaseReviewContent(
          contentBase,
          captured.operation.after,
          this.state,
          inherited
        );
        captured.operation.before = this.state.document.advancedContent;
      } else if (this.state.document !== basis) throw new Error('stale');
      if (
        this.captures.hasPending() ||
        this.state.snapshot.draft ||
        this.state.error ||
        !available()
      )
        throw new Error('busy');
      return this.acceptLocalChange(captured, true, true, dryRun);
    });
  }

  private checkTrackLocks(candidate: VideoWorkspaceSnapshot) {
    const ui = this.state.snapshot.workspace.advanced.ui;
    if (
      !ui.lockedTracks &&
      !this.state.document.advancedContent.annotationEffects?.canvasGraphics?.locked
    )
      return;
    const after =
      getAdmittedVideoWorkspaceDocument(candidate.workspace) ?? projectReviewWorkspace(candidate);
    const before = this.state.document;
    if (!ui.lockedTracks) {
      const blocked = lockedReviewChange(ui, before.advancedContent, after.advancedContent);
      if (blocked) throw new ReviewTrackLocked(blocked);
      return;
    }
    if (ui.lockedTracks.style) {
      const styles = (doc: typeof before) =>
        doc.sequence?.tracks
          .filter((track) => track.styles.length || track.styleHidden)
          .map(({ id, styles, styleHidden }) => ({ id, styles, styleHidden }))
          .sort((a, b) => a.id.localeCompare(b.id));
      if (
        !sameReviewWorkspaceValue(styles(before), styles(after)) ||
        !sameReviewWorkspaceValue(
          before.advancedContent.sourceStyles,
          after.advancedContent.sourceStyles
        )
      )
        throw new ReviewTrackLocked('style');
    }
    if (ui.lockedTracks.composition) {
      const placement = (doc: typeof before) =>
        doc.sequence?.tracks.map(({ id, position, positions }) => ({ id, position, positions }));
      if (
        !sameReviewWorkspaceValue(before.sequence?.composition, after.sequence?.composition) ||
        !sameReviewWorkspaceValue(placement(before), placement(after))
      )
        throw new ReviewTrackLocked('composition');
    }
    if (
      ui.lockedTracks.source &&
      (!sameReviewWorkspaceValue(before.edits, after.edits) ||
        !sameReviewWorkspaceValue(before.sequence?.tracks, after.sequence?.tracks))
    )
      throw new ReviewTrackLocked('source');
    for (const lane of ['voiceover', 'music'] as const) {
      if (
        ui.lockedTracks[lane] &&
        !sameReviewWorkspaceValue(
          before.sequence?.sounds.filter((sound) => sound.lane === lane),
          after.sequence?.sounds.filter((sound) => sound.lane === lane)
        )
      )
        throw new ReviewTrackLocked(lane);
    }
    const blocked = lockedReviewChange(ui, before.advancedContent, after.advancedContent);
    if (blocked) throw new ReviewTrackLocked(blocked);
  }

  private async acceptLocalChange(
    local: LocalReviewChange,
    schedulePublication: boolean,
    requireUndo = false,
    dryRun = false,
    review?: ReviewLedger,
    retained?: ReadonlySet<string>
  ) {
    const previous = this.state.snapshot;
    let next = applyLocalReviewChange(previous, local);
    if (next === previous) return next;
    this.checkTrackLocks(next);
    if (retained) {
      for (const id of collectReviewAssetReferences(next.workspace))
        if (!retained.has(id)) throw new Error('asset-required');
    }
    if (
      requireUndo &&
      local.kind === 'commit' &&
      next.workspace.history[next.workspace.cursor - 1]?.id !== local.operation.id
    )
      throw new Error('history-limit');
    if (dryRun) return previous;
    const existing = previous.workspace.advanced.ui.review;
    let changed = false;
    if (review || (existing && local.kind !== 'draft' && local.kind !== 'advanced')) {
      const ledger = review ?? structuredClone(existing!);
      const document =
        getAdmittedVideoWorkspaceDocument(next.workspace) ?? projectReviewWorkspace(next);
      reconcileReviewJobs(ledger, this.state.document, document, next.workspace.source.duration);
      changed = !sameReviewWorkspaceValue(ledger, existing);
      if (changed) {
        const { workspace } = next;
        const ui = { ...workspace.advanced.ui, review: reviewLedgerSchema.parse(ledger) };
        next = { ...next, workspace: { ...workspace, advanced: { ...workspace.advanced, ui } } };
      }
    }
    const snapshot = this.acceptLocalSnapshot(next, schedulePublication);
    this.recordLocalChange(this.bufferVersion, previous, snapshot, local);
    if (changed && snapshot.workspace.formatVersion < 5)
      this.pendingDeltaLog.push({
        version: this.bufferVersion,
        kind: 'ui',
        ui: snapshot.workspace.advanced.ui,
      });
    if (this.annotationResources.hasPending())
      await this.annotationResources.reconcile(this.retainedBufferReferences(), false);
    return snapshot;
  }

  private async transition(
    action: () => Promise<ReviewCommittedMutation>,
    local?: LocalReviewChange,
    speechSaveKey?: string,
    schedulePublication = true
  ) {
    try {
      if (this.disposed) throw new Error('Review session is closed.');
      await this.acquireCheckpointAdmission();
      if (this.disposed) throw new Error('Review session is closed.');
      if (local?.kind === 'advanced')
        local = { ...local, advanced: this.prepareAdvancedUi(local.advanced) };
      if (local) {
        await this.reconcileTentativeBuffer();
        if (this.state.error && this.state.error !== 'storage')
          throw new VideoWorkspaceError(this.state.error);
        return await this.acceptLocalChange(local, schedulePublication);
      }
      this.checkpointWrote = true;
      const committed = await action();
      const returned = 'snapshot' in committed ? committed.snapshot : committed;
      const snapshot = this.stripTransientMetadata(returned);
      if (this.state.dirty && (snapshot === this.state.snapshot || !this.state.autosaveEnabled))
        return snapshot;
      this.durable = snapshot;
      this.clearPendingDeltaLog();
      this.failedSpeechSave = undefined;
      this.state = {
        ...this.state,
        snapshot,
        document:
          'snapshot' in committed
            ? committed.document
            : snapshot === this.state.snapshot
              ? this.state.document
              : (getAdmittedVideoWorkspaceDocument(snapshot.workspace) ??
                projectReviewWorkspace(snapshot)),
        dirty: false,
        error: null,
      };
      try {
        if (this.annotationResources.hasPending())
          await this.annotationResources.reconcile(
            collectReviewAssetReferences(snapshot.workspace),
            true
          );
      } catch (error) {
        this.state = { ...this.state, dirty: true };
        throw error;
      }
      return snapshot;
    } catch (error) {
      if (error instanceof ReviewTrackLocked || error instanceof ReviewResetRefusal) throw error;
      if (error instanceof AnnotationTargetRefusal) throw error.cause;
      this.failedHistory = local?.kind === 'history';
      if (!speechSaveKey || !this.state.error || this.failedSpeechSave === speechSaveKey)
        this.failedSpeechSave = speechSaveKey;
      this.state = { ...this.state, error: failureCode(error) };
      if (this.state.error !== 'storage') this.coordinator.suspend(error);
      throw error;
    } finally {
      this.state = { ...this.state, pending: this.state.pending - 1 };
      this.emit();
      this.releaseCheckpointIfIdle();
    }
  }

  private execute(
    action: () => Promise<ReviewCommittedMutation>,
    local?: LocalReviewChange,
    speechSaveKey?: string,
    schedulePublication = true
  ) {
    this.state = { ...this.state, pending: this.state.pending + 1 };
    this.emit();
    return local
      ? this.transition(action, local, speechSaveKey, schedulePublication)
      : this.publication.runOrdered(() =>
          this.transition(action, local, speechSaveKey, schedulePublication)
        );
  }

  private enqueueLocal(action: () => Promise<VideoWorkspaceSnapshot>) {
    return this.enqueue(action, undefined, undefined, true);
  }

  private enqueue(
    action: () => Promise<ReviewCommittedMutation>,
    local?: LocalReviewChange,
    speechSaveKey?: string,
    localAction = false
  ): Promise<VideoWorkspaceSnapshot> {
    if (this.disposed) return Promise.reject(new Error('Review session is closed.'));
    this.state = { ...this.state, pending: this.state.pending + 1 };
    this.emit();
    return this.coordinator.runOrdered(async () => {
      if (!localAction)
        return local
          ? this.transition(action, local, speechSaveKey)
          : this.publication.runOrdered(() => this.transition(action, local, speechSaveKey));
      try {
        await this.acquireCheckpointAdmission();
        if (this.disposed) throw new Error('Review session is closed.');
        await this.reconcileTentativeBuffer();
        const committed = await action();
        return 'snapshot' in committed ? committed.snapshot : committed;
      } finally {
        this.state = { ...this.state, pending: this.state.pending - 1 };
        this.emit();
        this.releaseCheckpointIfIdle();
      }
    });
  }

  private createSpeechPublicationReceipt(): ReviewSpeechPublicationReceipt {
    if (this.disposed) throw new Error('Review session is closed.');
    const receipt = Object.freeze({ id: crypto.randomUUID(), at: Date.now() });
    this.speechReceipts.set(receipt, {});
    return receipt;
  }

  private noteCheckpointCommitted(snapshot: VideoWorkspaceSnapshot) {
    if (
      snapshot.workspace.revision !== this.durable.workspace.revision ||
      snapshot.draft?.revision !== this.durable.draft?.revision
    )
      this.checkpointCommitted = true;
  }

  private noteAcknowledgedWrite(snapshot: VideoWorkspaceSnapshot, expectedRevision: number) {
    this.noteCheckpointCommitted(snapshot);
    const attempt = this.failedDurableAttempt;
    if (!attempt || snapshot.workspace.sourceAssetId !== this.durable.workspace.sourceAssetId)
      return;
    if (snapshot.workspace.history.some((entry) => entry.id === attempt.id)) {
      this.failedDurableAttempt = undefined;
    } else if (
      expectedRevision === attempt.baseRevision ||
      expectedRevision === attempt.confirmedAbsentRevision
    ) {
      // A successful CAS from the attempted revision proves that the earlier publication did not commit.
      attempt.confirmedAbsentRevision = snapshot.workspace.revision;
    }
  }

  private async recoverPublication(
    operation: ReviewOperation,
    baseRevision: number,
    fields: ReviewPublicationFields
  ): Promise<VideoWorkspaceSnapshot | null> {
    this.checkpointExit = undefined;
    const read = await this.deps.readVideoWorkspace(this.initial.workspace.aggregateId);
    const canonical = read ? this.stripTransientMetadata(read) : null;
    const first = this.firstBufferFor(operation);
    if (first) {
      if (!read) {
        if (first.tentative) this.forgetTentativeBuffer();
        return null;
      }
      this.acknowledgeRetainedBuffer(first, read);
      return this.state.snapshot;
    }
    if (!canonical) throw new Error('Review session is unavailable.');
    if (
      !reviewPublicationReceiptAccepted(
        canonical,
        this.durable,
        operation,
        baseRevision,
        this.failedDurableAttempt
      )
    )
      return null;
    if (JSON.stringify(canonical) === JSON.stringify(this.durable)) return this.state.snapshot;
    const snapshot = this.state.dirty
      ? rebaseReviewPublicationBuffer(this.durable, this.state.snapshot, canonical, fields)
      : canonical;
    this.storageFormatVersion = this.readStorageFormatVersion(read);
    this.noteCheckpointCommitted(canonical);
    this.durable = canonical;
    if (this.state.dirty) this.markFullSnapshotOnly(this.bufferVersion);
    else this.clearPendingDeltaLog();
    this.failedSpeechSave = undefined;
    this.state = {
      ...this.state,
      snapshot,
      document: projectReviewWorkspace(snapshot),
      error: null,
    };
    this.coordinator.resume();
    if (this.failedDurableAttempt?.id === operation.id) this.failedDurableAttempt = undefined;
    if (this.state.dirty && this.state.autosaveEnabled) return this.persistBuffer();
    return snapshot;
  }

  private async publishSpeechTranscripts(
    changes: readonly ReviewSpeechPublicationChange[],
    receipt: ReviewSpeechPublicationReceipt
  ) {
    const owned = this.speechReceipts.get(receipt);
    if (!owned) throw new Error('Invalid speech publication receipt.');
    const captured = captureReviewSpeechPublicationChanges(changes);
    const intent = JSON.stringify(captured);
    if (owned.intent && owned.intent !== intent)
      throw new Error('Speech publication receipt changed.');
    owned.intent = intent;
    owned.changes = captured;
    if (!owned.operation) await this.drainAllStagedCaptures();
    return this.enqueue(
      async () => {
        if (this.state.error && this.failedSpeechSave !== receipt.id && !owned.operation)
          throw new Error(`Review ${this.state.error}.`);
        if (owned.operation && owned.baseRevision !== undefined) {
          const recovered = await this.recoverPublication(owned.operation, owned.baseRevision, {
            kind: 'speech',
            targets: captured.map((change) => change.target),
          });
          if (recovered) return recovered;
        }
        // Admission uses the current queue state; a target changed while waiting cannot be overwritten.
        prepareReviewSpeechPublication(this.state.snapshot, this.state.document, captured, receipt);
        await this.persistBuffer();
        const operation = prepareReviewSpeechPublication(
          this.state.snapshot,
          this.state.document,
          captured,
          receipt
        );
        if (!operation) return this.state.snapshot;
        this.checkOperationLocks(operation);
        owned.operation = operation;
        owned.baseRevision = this.state.snapshot.workspace.revision;
        this.failedDurableAttempt = { id: operation.id, baseRevision: owned.baseRevision };
        if (this.original) return this.publishFirstDurableOperation(operation);
        const raw = await this.deps.commitVideoWorkspace({
          ...reviewWriteIdentity(this.state.snapshot),
          expectedGeneration: this.state.snapshot.workspace.generation,
          operation,
        });
        this.storageFormatVersion = this.readStorageFormatVersion(raw);
        const snapshot = this.consumeCheckpointAcknowledgement(raw);
        this.noteCheckpointCommitted(snapshot);
        this.failedDurableAttempt = undefined;
        return snapshot;
      },
      undefined,
      receipt.id
    );
  }

  private async commitAutosaveCapture(captured: AutosaveCapture, key: AutosaveKey) {
    try {
      await this.reconcileTentativeBuffer();
      const change = captured.change;
      if (change.kind === 'content') {
        const content = loadQuickEditAdvancedContentState(change.content, readSpeedRamps);
        if (!content) throw new Error('Advanced content is invalid.');
        if (change.typing) {
          await this.commitTypingCapture(captured, content, change.typing);
          this.failedAutosaveKeys.delete(key);
          this.captures.acknowledge(captured);
          this.emit();
          this.releaseCheckpointIfIdle();
          return;
        }
        const operation = this.prepareContentOperation(content, change.videoTrackId);
        if (operation) {
          await this.execute(
            () =>
              commitReviewWorkspace(this.deps, {
                ...reviewWriteIdentity(this.state.snapshot),
                expectedGeneration: this.state.snapshot.workspace.generation,
                operation,
              }),
            {
              kind: 'commit',
              operation,
              consumeDraft: false,
            },
            undefined,
            false
          );
        }
      } else if (change.kind === 'advanced') {
        await this.execute(
          () =>
            this.deps.saveVideoWorkspaceAdvanced({
              ...reviewWriteIdentity(this.state.snapshot),
              advanced: this.prepareAdvancedUi(change.advanced),
            }),
          change,
          undefined,
          false
        );
      } else {
        await this.execute(
          () =>
            this.deps.saveVideoWorkspaceDraft({
              ...reviewWriteIdentity(this.state.snapshot),
              annotation: change.annotation,
              before: change.before,
              expectedDraftRevision: this.state.snapshot.draft?.revision ?? null,
            }),
          change,
          undefined,
          false
        );
      }
    } catch (error) {
      if (failureCode(error) === 'storage') this.failedAutosaveKeys.add(key);
      captured.fail(error);
      throw error;
    }
    this.failedAutosaveKeys.delete(key);
    this.captures.acknowledge(captured);
    this.emit();
    this.releaseCheckpointIfIdle();
  }

  /** Registers a lazy buffer capture; scheduling and admission belong to this session. */
  private stageAutosave(key: AutosaveKey, capture: () => AutosaveCapture, policy: AutosavePolicy) {
    if (this.disposed) return;
    this.captures.register(key, capture);
    if (this.failedAutosaveKeys.delete(key)) this.coordinator.cancel(key);
    this.coordinator.request(key, { delay: Infinity });
    if (policy.delay <= 0) {
      if (this.autosaveDrainDepth > 0) this.immediateKeys.add(key);
      else {
        this.immediateKeys.delete(key);
        this.scheduleAutosave(EDITOR_AUTOSAVE_POLICY);
      }
    } else {
      this.immediateKeys.delete(key);
      this.scheduleAutosave(policy);
    }
    this.emit();
  }

  private cancelAutosave(key: AutosaveKey) {
    this.immediateKeys.delete(key);
    this.failedAutosaveKeys.delete(key);
    this.coordinator.cancel(key);
    this.captures.cancel(key);
    if (!this.captures.hasPending() && (!this.state.dirty || !this.state.autosaveEnabled))
      this.autosave.cancel('window');
    this.emit();
    this.releaseCheckpointIfIdle();
  }

  private setAutosaveEnabled(enabled: boolean) {
    if (this.disposed) return;
    this.state = { ...this.state, autosaveEnabled: enabled };
    this.emit();
    if (enabled) {
      if (this.state.dirty) this.scheduleAutosave(EDITOR_AUTOSAVE_POLICY);
    } else {
      this.publication.cancel('buffer');
      if (!this.captures.hasPending()) this.autosave.cancel('window');
    }
  }

  private subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Callers drain accepted field captures before enqueueing a lane control transition. */
  private setTrackControl(
    track: ReviewTimelineTrack | 'audio',
    control: { enabled: boolean } | { locked: boolean } | { outputVisible: boolean }
  ) {
    return this.setTrackControls([[track, 'enabled' in control ? control.enabled : control]]);
  }

  private setTrackControls(
    changes: readonly (readonly [
      ReviewTimelineTrack | 'audio',
      boolean | { locked: boolean } | { outputVisible: boolean },
    ])[],
    available?: () => boolean
  ) {
    return this.enqueueLocal(async () => {
      if (
        available &&
        (this.disposed ||
          this.captures.hasPending() ||
          this.state.snapshot.draft ||
          this.state.error ||
          !available())
      )
        throw new Error('stale');
      let next = this.state.snapshot;
      let advanced = { ...next.workspace.advanced, ...this.state.document.advancedContent };
      const initialUi = advanced.ui;
      const initialAdvanced = advanced;
      for (const [track, control] of changes) {
        if (track === 'canvasGraphics') throw Error('invalid-track');
        if (typeof control === 'boolean') {
          if (track === 'style' || track === 'composition') throw Error('invalid-track');
          if (track !== 'source') advanced = withReviewTrackEnabled(advanced, track, control);
          continue;
        }
        if ('outputVisible' in control) {
          if (track === 'audio' || track === 'style' || track === 'composition')
            throw Error('invalid-track');
          advanced = withReviewTrackOutputVisible(advanced, track, control.outputVisible);
          continue;
        }
        if (track === 'audio' || track === 'actions') throw Error('invalid-track');
        const locks = { ...advanced.ui.lockedTracks };
        if (control.locked) locks[track] = true;
        else delete locks[track];
        advanced = { ...advanced, ui: { ...advanced.ui, lockedTracks: locks } };
      }
      if (advanced === initialAdvanced) return next;
      if (initialUi.lockedTracks) {
        const blocked = lockedReviewChange(
          initialUi,
          this.state.document.advancedContent,
          advanced,
          advanced.ui
        );
        if (blocked) throw new ReviewTrackLocked(blocked);
      }
      const { ui: _ui, recoveryV1: _recovery, ...content } = advanced;
      const operation = createReviewAdvancedContentOperation({
        id: crypto.randomUUID(),
        at: Date.now(),
        before: this.state.document.advancedContent,
        after: content,
      });
      if (!operation && advanced.ui === initialUi) return next;
      let canonicalOp: ReviewOperation | undefined;
      if (operation) {
        next = applyLocalReviewChange(next, { kind: 'commit', operation, consumeDraft: false });
        canonicalOp =
          next.workspace.cursor > 0
            ? next.workspace.history[next.workspace.cursor - 1]!
            : operation;
      }
      if (advanced.ui !== initialUi) {
        next = {
          ...next,
          workspace: {
            ...next.workspace,
            advanced: { ...next.workspace.advanced, ui: advanced.ui },
          },
        };
      }

      const accepted = this.acceptLocalSnapshot(next);
      if (accepted.workspace.formatVersion >= 5) {
        this.markFullSnapshotOnly();
        return accepted;
      }
      if (canonicalOp)
        this.pendingDeltaLog.push({
          version: this.bufferVersion,
          kind: 'append',
          operation: canonicalOp,
          consumeDraft: false,
        });
      if (advanced.ui !== initialUi)
        this.pendingDeltaLog.push({
          version: this.bufferVersion,
          kind: 'ui',
          ui: accepted.workspace.advanced.ui,
        });
      return accepted;
    });
  }

  /** Delayed chrome captures cannot overwrite lane controls owned by ordered session commands. */
  private prepareAdvancedUi(raw: unknown) {
    const advanced = loadQuickEditAdvancedState(raw, undefined, readSpeedRamps);
    if (!advanced) throw new VideoWorkspaceError('invalid');
    const current = this.state.snapshot.workspace.advanced.ui;
    const {
      lockedTracks: _capturedLocks,
      independentGraphics: _capturedGraphics,
      outputVisibility: _capturedOutputVisibility,
      review: _capturedReview,
      ...ui
    } = advanced.ui;
    const firstEntry =
      current.mode === 'basic' && ui.mode === 'advanced' && !current.advancedTracksInitialized;
    return {
      ...advanced,
      ui: {
        ...ui,
        ...(current.review ? { review: current.review } : {}),
        ...(current.independentGraphics
          ? { independentGraphics: current.independentGraphics }
          : {}),
        ...(current.lockedTracks ? { lockedTracks: current.lockedTracks } : {}),
        ...(current.outputVisibility ? { outputVisibility: current.outputVisibility } : {}),
        tracks: firstEntry ? advanced.ui.tracks : current.tracks,
      },
    };
  }

  private saveAdvanced(advanced: unknown) {
    const captured = structuredClone(advanced);
    return this.enqueue(
      () =>
        this.deps.saveVideoWorkspaceAdvanced({
          ...reviewWriteIdentity(this.state.snapshot),
          advanced: this.prepareAdvancedUi(captured),
        }),
      { kind: 'advanced', advanced: captured }
    );
  }

  private saveDraft(annotation: ReviewAnnotation | null, before: ReviewAnnotation | null) {
    const captured = structuredClone({ annotation, before });
    return this.enqueue(
      () =>
        this.deps.saveVideoWorkspaceDraft({
          ...reviewWriteIdentity(this.state.snapshot),
          ...captured,
          expectedDraftRevision: this.state.snapshot.draft?.revision ?? null,
        }),
      { kind: 'draft', ...captured }
    );
  }

  private async resolveSequenceInsert(mediaId: string, admission: ReviewSequenceAdmission) {
    if (!admission.prepareInsert) throw new Error('missing-media');
    const source = await admission.prepareInsert(
      mediaId,
      admission.signal ?? new AbortController().signal
    );
    admission.signal?.throwIfAborted();
    if (this.disposed || (admission.available && !admission.available())) throw new Error('stale');
    if (source.mediaId !== mediaId) throw new Error('changed-source');
    return source;
  }

  private async previewSequenceInsert(
    mediaId: string,
    admission: ReviewSequenceAdmission
  ): Promise<ReviewSequencePreview> {
    const basis = this.state.document.sequence;
    if (!basis || !isSequenceWorkspace(this.state.snapshot.workspace)) throw new Error('invalid');
    if (this.disposed || (admission.available && !admission.available())) throw new Error('stale');
    const source = await this.resolveSequenceInsert(mediaId, admission);
    if (!sameReviewWorkspaceValue(basis, this.state.document.sequence)) throw new Error('stale');
    return {
      id: source.id,
      duration: source.duration,
      hasAudio: source.hasAudio,
      width: source.width,
      height: source.height,
      ...(source.recording ? { role: source.recording.role } : {}),
    };
  }

  private clipboard: { token: string; snapshot: ClipSnapshot } | undefined;

  /** One gesture, one difference, one history entry. Redo never generates fresh identities. */
  private async commitSequence(
    command:
      | SequenceCommand
      | ClipTimingCommand
      | ReviewLibraryInsert
      | ReviewLibraryReplacement
      | ReviewLibraryBatch
      | ReviewClipboardCommand,
    admission: ReviewSequenceAdmission = {}
  ) {
    const input = structuredClone(command);
    const basis = this.state.document.sequence;
    if (!basis || !isSequenceWorkspace(this.state.snapshot.workspace)) throw new Error('invalid');
    const check = () => {
      admission.signal?.throwIfAborted();
      if (this.disposed || (admission.available && !admission.available()))
        throw new Error('stale');
    };
    check();
    const timingBasis = this.state.document.advancedContent;
    const verify = () => {
      check();
      if (
        !sameReviewWorkspaceValue(basis, this.state.document.sequence) ||
        !sameReviewWorkspaceValue(timingBasis, this.state.document.advancedContent)
      )
        throw Error('stale');
      if (this.captures.hasPending() || this.state.snapshot.draft || this.state.error)
        throw Error('busy');
    };
    if (input.kind === 'copy-clips') {
      verify();
      const snapshot = captureClips(basis, timingBasis, input);
      if (!admission.dryRun) this.clipboard = { token: input.token, snapshot };
      return this.state.snapshot;
    }
    const signal = admission.signal ?? new AbortController().signal;
    if (input.kind === 'paste-clips') {
      const data = this.clipboard;
      if (!data || data.token !== input.token) throw Error('stale');
      if (!admission.bind) throw Error('missing-media');
      const view = admission.bind({ sources: data.snapshot.sources }, signal);
      try {
        for (const source of data.snapshot.sources) await view.read(source.id, signal);
      } finally {
        view.release();
      }
      return this.enqueueLocal(async () => {
        verify();
        if (data !== this.clipboard) throw Error('stale');
        const result = pasteClips(
          basis,
          timingBasis,
          data.snapshot,
          input,
          () => crypto.randomUUID(),
          this.state.snapshot.workspace.advanced.ui.lockedTracks
        );
        return this.acceptLocalChange(
          {
            kind: 'commit',
            consumeDraft: false,
            operation: {
              id: crypto.randomUUID(),
              at: Date.now(),
              target: 'sequence',
              action: 'duplicate',
              ...result,
            },
          },
          true,
          false,
          admission.dryRun
        );
      });
    }
    if (input.kind === 'insert-batch') {
      if (admission.dryRun && input.audio.length) throw Error('dry-run-unavailable');
      const items = [];
      for (const item of input.items) {
        const source = await this.resolveSequenceInsert(item.mediaId, admission);
        items.push({ ...item, source });
      }
      const prepared = items;
      const plan = (audio: Parameters<typeof batchOperation>[3]) => {
        verify();
        return batchOperation(
          basis,
          timingBasis,
          prepared,
          audio,
          this.state.snapshot.workspace.advanced.ui.lockedTracks
        );
      };
      if (!input.audio.length)
        return this.enqueueLocal(async () => {
          const operation = plan([]);
          return this.acceptLocalChange(
            { kind: 'commit', consumeDraft: false, operation },
            true,
            false,
            admission.dryRun
          );
        });
      if (this.state.snapshot.workspace.advanced.ui.mode !== 'advanced') throw Error('invalid');
      return withBatchAudio(
        input.audio,
        this.state.snapshot.workspace.aggregateId,
        signal,
        verify,
        this.api().hasRetainedVoiceoverClip,
        (audio) => this.commitDurable(plan(audio), verify)
      );
    }
    let captured: SequenceCommand | ClipTimingCommand;
    if ('mediaId' in input) {
      const { mediaId, expected, ...insert } = input;
      const source = await this.resolveSequenceInsert(mediaId, admission);
      if (source.id !== expected.id || source.duration !== expected.duration)
        throw new Error('changed-source');
      captured = { ...insert, source };
    } else captured = input;
    return this.enqueueLocal(async () => {
      check();
      if (!sameReviewWorkspaceValue(basis, this.state.document.sequence)) throw new Error('stale');
      if (this.captures.hasPending() || this.state.snapshot.draft || this.state.error)
        throw new Error('busy');
      const locks = this.state.snapshot.workspace.advanced.ui.lockedTracks;
      if (
        captured.kind === 'replace-source' &&
        locks?.originalAudio &&
        captured.source.hasAudio &&
        basis.tracks.some((track) =>
          track.clips.some((clip) => clip.sourceId === captured.sourceId && !clip.audio?.detached)
        )
      )
        throw new ReviewTrackLocked('originalAudio');
      if (captured.kind === 'clip-timing') {
        if (!sameReviewWorkspaceValue(timingBasis, this.state.document.advancedContent))
          throw new Error('stale');
        const result = changeClipTiming(basis, timingBasis, captured, locks, () =>
          crypto.randomUUID()
        );
        if (result.content && sameReviewWorkspaceValue(basis, result.sequence))
          return this.acceptLocalChange(
            {
              kind: 'commit',
              consumeDraft: false,
              operation: {
                target: 'advancedContent',
                id: crypto.randomUUID(),
                at: Date.now(),
                ...result.content,
              },
            },
            true,
            false,
            admission.dryRun
          );
        return this.acceptLocalChange(
          {
            kind: 'commit',
            consumeDraft: false,
            operation: {
              target: 'sequence',
              action: 'target',
              id: crypto.randomUUID(),
              at: Date.now(),
              change: differenceOfSequence(basis, result.sequence),
              ...(result.content && { content: result.content }),
            },
          },
          true,
          false,
          admission.dryRun
        );
      }
      if (captured.kind === 'target') {
        const lane = captured.family === 'focus' ? 'zoom' : 'annotationEffects';
        if (locks?.[lane]) throw new ReviewTrackLocked(lane);
      }
      if (
        locks?.originalAudio &&
        ['clip-audio', 'detach', 'gain', 'remove-gain', 'track-audio'].includes(captured.kind)
      )
        throw new ReviewTrackLocked('originalAudio');
      const locked = new Set((['voiceover', 'music'] as const).filter((lane) => locks?.[lane]));
      const planned = planSequenceEdit(
        basis,
        captured,
        () => crypto.randomUUID(),
        locked,
        this.state.document.advancedContent,
        locks,
        readSpeedRamps
      );
      if (!planned) return this.state.snapshot;
      const change =
        captured.kind === 'duplicate'
          ? clipDuplicate(
              basis,
              planned.after,
              this.state.document.advancedContent,
              captured.group ?? [captured.clipId],
              () => crypto.randomUUID(),
              locks,
              planned.independent
            )
          : { change: planned.change, ...(planned.content && { content: planned.content }) };
      return this.acceptLocalChange(
        {
          kind: 'commit',
          consumeDraft: false,
          operation: {
            id: crypto.randomUUID(),
            at: Date.now(),
            target: 'sequence',
            action: captured.kind,
            ...change,
          },
        },
        true,
        false,
        admission.dryRun
      );
    });
  }

  private commit(operation: ReviewOperation, consumeDraft = false) {
    const captured = structuredClone(operation);
    return this.enqueue(
      () => {
        if (consumeDraft && !this.state.snapshot.draft)
          throw new Error('Review draft is unavailable.');
        return commitReviewWorkspace(this.deps, {
          ...reviewWriteIdentity(this.state.snapshot),
          expectedGeneration: this.state.snapshot.workspace.generation,
          operation: captured,
          ...(consumeDraft ? { consumeDraftRevision: this.state.snapshot.draft!.revision } : {}),
        });
      },
      { kind: 'commit', operation: captured, consumeDraft }
    );
  }

  /** Transfers leases only after atomic local admission; a failed Save retains authored content and retry. */
  private applyAnnotationEffect(args: {
    expectedSourceAssetId: string;
    snapshot: ReviewAnnotationEffectSnapshot;
    instance: ReviewAnnotationEffect;
    assertCurrentTarget?(): void;
    resources: readonly ReviewPreparedAnnotationResource[];
    signal?: AbortSignal;
  }) {
    const captured = structuredClone({
      snapshot: args.snapshot,
      instance: args.instance,
      expectedSourceAssetId: args.expectedSourceAssetId,
    });
    const resources = [...args.resources];
    const signal = args.signal;
    return this.enqueue(async () => {
      await this.reconcileTentativeBuffer();
      try {
        signal?.throwIfAborted();
        args.assertCurrentTarget?.();
        if (captured.expectedSourceAssetId !== this.state.snapshot.workspace.sourceAssetId)
          throw new Error('Annotation source changed.');
      } catch (cause) {
        throw new AnnotationTargetRefusal('Annotation target no longer available.', { cause });
      }
      const operation = createReviewAnnotationPublication(
        this.state.document.advancedContent,
        captured.instance
      );
      const snapshot = applyLocalReviewChange(this.state.snapshot, {
        kind: 'commit',
        operation,
        consumeDraft: false,
        effectSnapshots: [captured.snapshot],
      });
      this.checkTrackLocks(snapshot);
      this.annotationResources.admit(
        resources,
        new Set(captured.snapshot.assets.map((asset) => asset.assetId))
      );
      this.bufferVersion++;
      this.markFullSnapshotOnly(this.bufferVersion);
      this.state = {
        ...this.state,
        snapshot,
        document:
          getAdmittedVideoWorkspaceDocument(snapshot.workspace) ?? projectReviewWorkspace(snapshot),
        dirty: true,
      };
      if (this.state.autosaveEnabled) return this.persistBuffer();
      if (this.annotationResources.hasPending())
        await this.annotationResources.reconcile(
          collectReviewAssetReferences(snapshot.workspace),
          false
        );
      return snapshot;
    });
  }

  /** Local preview/export reads use only admitted leases; publication uses the canonical reader. */
  private async readAnnotationResource(reference: string, signal: AbortSignal) {
    signal.throwIfAborted();
    return this.disposed ? null : this.annotationResources.read(reference, signal);
  }

  /** Resolves a pending resource attachment; only proven absence may release its attempted metadata. */
  private async recoverSpeechPublication(
    receipt: ReviewSpeechPublicationReceipt,
    options?: { discardUncommittedAttempt: true }
  ) {
    const owned = this.speechReceipts.get(receipt);
    if (!owned) throw new Error('Invalid speech publication receipt.');
    if (this.disposed) throw new Error('Review session is closed.');
    this.state = { ...this.state, pending: this.state.pending + 1 };
    this.emit();
    try {
      return await this.coordinator.runOrdered(() =>
        this.publication.runOrdered(async () => {
          await this.acquireCheckpointAdmission();
          if (this.disposed) throw new Error('Review session is closed.');
          const accepted =
            owned.operation && owned.baseRevision !== undefined
              ? await this.recoverPublication(owned.operation, owned.baseRevision, {
                  kind: 'speech',
                  targets: owned.changes!.map((change) => change.target),
                })
              : null;
          if (!accepted && options?.discardUncommittedAttempt) {
            delete owned.operation;
            delete owned.baseRevision;
            delete owned.intent;
            delete owned.changes;
          }
          if (
            !accepted &&
            !options &&
            this.failedSpeechSave === receipt.id &&
            this.state.error === 'storage'
          ) {
            this.state = { ...this.state, error: null };
            this.failedSpeechSave = undefined;
            this.coordinator.resume();
          }
          return accepted !== null;
        })
      );
    } finally {
      this.state = { ...this.state, pending: this.state.pending - 1 };
      this.emit();
      this.releaseCheckpointIfIdle();
    }
  }

  /** Builds speech history at queue execution time; jobs use a stable receipt for explicit retry. */
  private async saveSpeechTranscript(
    target: ReviewSpeechTarget,
    expectedAssetId: string,
    transcript: ReviewSpeechTranscript
  ) {
    const captured =
      target.kind === 'original'
        ? parseReviewOriginalSpeechTranscript(structuredClone(transcript))
        : parseReviewSpeechTranscript(structuredClone(transcript));
    if (!captured) throw new Error('Invalid speech transcript.');
    const basis = reviewSpeechPublicationBasis(this.state.snapshot, this.state.document, target);
    if (basis.expectedAssetId !== expectedAssetId) throw new Error('Speech target changed.');
    const key = JSON.stringify([target, expectedAssetId, captured]);
    const receipt =
      this.failedTranscript?.key === key
        ? this.failedTranscript.receipt
        : this.createSpeechPublicationReceipt();
    const previous = this.speechReceipts.get(receipt)?.changes;
    const changes = previous ?? [{ target, ...basis, expectedAssetId, transcript: captured }];
    this.failedTranscript = { key, receipt };
    await this.publishSpeechTranscripts(changes, receipt);
    if (this.failedTranscript?.receipt === receipt) this.failedTranscript = undefined;
    return this.state.snapshot;
  }

  /** Recovery acknowledges the exact accepted operation while preserving unrelated authored drafts. */
  private async recoverDurableOperation(
    operation: ReviewOperation,
    baseRevision: number,
    fields: ReviewPublicationFields
  ) {
    let recovered = false;
    await this.enqueue(async () => {
      const snapshot = await this.recoverPublication(operation, baseRevision, fields);
      recovered = snapshot !== null;
      return snapshot ?? this.state.snapshot;
    });
    return recovered;
  }

  private checkOperationLocks(operation: ReviewOperation) {
    if (this.state.snapshot.workspace.advanced.ui.lockedTracks)
      this.checkTrackLocks(
        applyLocalReviewChange(this.state.snapshot, {
          kind: 'commit',
          operation,
          consumeDraft: false,
        })
      );
  }

  /** Explicit Save persists buffered edits and this operation even with autosave disabled. */
  private commitDurable(operation: ReviewOperation, onAttempt?: (revision: number) => void) {
    const captured = structuredClone(operation);
    return this.enqueue(async () => {
      const previous = this.firstBufferFor(captured);
      if (!previous) this.checkOperationLocks(captured);
      if (previous) {
        const saved = await this.persistBuffer();
        if (!previous.tentative || !this.original) return saved;
      }
      await this.persistBuffer();
      onAttempt?.(this.state.snapshot.workspace.revision);
      const baseRevision = this.state.snapshot.workspace.revision;
      this.failedDurableAttempt = { id: captured.id, baseRevision };
      if (this.original) return this.publishFirstDurableOperation(captured);
      const raw = await this.deps.commitVideoWorkspace({
        ...reviewWriteIdentity(this.state.snapshot),
        expectedGeneration: this.state.snapshot.workspace.generation,
        operation: captured,
      });
      this.storageFormatVersion = this.readStorageFormatVersion(raw);
      const snapshot = this.consumeCheckpointAcknowledgement(raw);
      this.noteCheckpointCommitted(snapshot);
      this.failedDurableAttempt = undefined;
      return snapshot;
    });
  }

  /** Clears authored content atomically while preserving source identity and UI preferences. */
  private reset(sourceId?: string) {
    const change: LocalReviewChange = {
      kind: 'reset',
      ...(sourceId === undefined ? {} : { sourceId }),
    };
    return this.enqueue(async () => {
      await this.reconcileTentativeBuffer();
      if (!this.state.autosaveEnabled || (this.original && !this.pendingBuffer)) {
        const reset = applyLocalReviewChange(this.state.snapshot, change);
        this.checkTrackLocks(reset);
        const accepted = this.acceptLocalSnapshot(reset);
        this.markFullSnapshotOnly(this.bufferVersion);
        return accepted;
      }
      if (this.pendingBuffer) await this.settleBufferAttempt(this.pendingBuffer, true);
      const next = applyLocalReviewChange(this.state.snapshot, change);
      this.checkTrackLocks(next);
      const committed = await saveReviewWorkspaceSnapshot(
        this.deps,
        reviewSnapshotSaveRequest(this.durable, next)
      );
      const returned = 'snapshot' in committed ? committed.snapshot : committed;
      const rawReceipt =
        'snapshot' in committed
          ? (committed.checkpointReceipt ?? returned.checkpointReceipt)
          : returned.checkpointReceipt;
      this.storageFormatVersion = this.readStorageFormatVersion(returned);
      const snapshot = this.consumeCheckpointAcknowledgement(returned, rawReceipt);
      this.noteAcknowledgedWrite(snapshot, this.durable.workspace.revision);
      this.bufferVersion++;
      this.clearPendingDeltaLog();
      this.publication.cancel('buffer');
      if (!this.captures.hasPending()) this.autosave.cancel('window');
      return 'snapshot' in committed ? { snapshot, document: committed.document } : snapshot;
    });
  }

  private history(direction: ReviewHistoryMove) {
    return this.enqueue(
      () =>
        this.deps.moveVideoWorkspaceHistory({
          ...reviewWriteIdentity(this.state.snapshot),
          direction,
        }),
      {
        kind: 'history',
        direction,
      }
    );
  }

  private resumeProjectStorageFailure() {
    if (this.failedProjectCommand && this.state.error === 'storage') {
      this.state = { ...this.state, error: null };
      this.coordinator.resume();
      this.emit();
    }
  }

  /** Saves every captured field before opening the new project. */
  private async createProject(commandId: string, sourceId?: string) {
    await this.drainAllStagedCaptures();
    let created: VideoWorkspaceProjectCreationAcknowledgement | undefined;
    await this.enqueue(async () => {
      this.failedProjectCommand = undefined;
      const { sequence } = this.state.document;
      if (!sequence && sourceId !== undefined) throw new ReviewResetRefusal('missing-source');
      const selected = sequence ? selectReviewOriginal(sequence, sourceId) : undefined;
      if (selected && !selected.mediaId) throw new ReviewResetRefusal('missing-source');
      await this.saveBufferExplicitly();
      const current = this.state.snapshot.workspace;
      const sourceMediaId = selected?.mediaId ?? current.sourceMediaId ?? current.aggregateId;
      const newProjectId = `${sourceMediaId.split(':', 1)[0]}:quick-project:${commandId}`;
      try {
        created = await (
          this.deps.createVideoWorkspaceProject ??
          reviewSessionPersistence.createVideoWorkspaceProject
        )({
          aggregateId: current.aggregateId,
          expectedRevision: current.revision,
          expectedSourceAssetId: current.sourceAssetId,
          expectedGeneration: current.generation,
          ...(selected ? { sequenceSourceId: selected.id } : {}),
          newProjectId,
          coverSourceId: sourceMediaId,
        });
        const acknowledged = created;
        const sameProject =
          acknowledged.workspace.aggregateId === newProjectId &&
          acknowledged.workspace.sourceMediaId === sourceMediaId &&
          acknowledged.workspace.sourceAssetId === (selected?.assetId ?? current.sourceAssetId) &&
          isSequenceWorkspace(acknowledged.workspace) === !!selected;
        if (selected && !sameProject) throw new VideoWorkspaceError('conflict');
        const acceptsRoles = !this.disposed && sameProject;
        const newProject = parseSyncCheckpointReceipt(acknowledged.newProjectCheckpointReceipt);
        const retained = parseSyncCheckpointReceipt(acknowledged.retainedEditorCheckpointReceipt);
        const newProjectCheckpointReceipt =
          acceptsRoles &&
          newProject?.rootKind === 'video-review' &&
          newProject.rootId === newProjectId
            ? newProject
            : null;
        const retainedEditorCheckpointReceipt =
          acceptsRoles &&
          retained?.rootKind === 'video-review' &&
          retained.rootId === current.aggregateId &&
          retained.rootId === this.initial.workspace.aggregateId
            ? retained
            : null;
        const generic = parseSyncCheckpointReceipt(acknowledged.checkpointReceipt);
        created = {
          workspace: acknowledged.workspace,
          draft: acknowledged.draft,
          ...(newProjectCheckpointReceipt ? { newProjectCheckpointReceipt } : {}),
          ...(retainedEditorCheckpointReceipt ? { retainedEditorCheckpointReceipt } : {}),
        };
        this.checkpointExit = undefined;
        if (
          newProjectCheckpointReceipt ||
          retainedEditorCheckpointReceipt ||
          (acceptsRoles &&
            generic?.rootKind === 'video-review' &&
            generic.rootId === current.aggregateId)
        )
          this.checkpointCommitted = true;
        this.failedProjectCommand = undefined;
      } catch (error) {
        this.failedProjectCommand = 'create';
        throw error;
      }
      // The opening owner replaces this mounted session after successful publication.
      return this.state.snapshot;
    }).catch((error: unknown) => {
      this.resumeProjectStorageFailure();
      throw error;
    });
    if (!created) throw new VideoWorkspaceError('conflict');
    return created;
  }

  /** Metadata uses the same serialized writer and CAS as content, outside Undo history. */
  private async updateProject(change: string | Blob) {
    const name = typeof change === 'string' ? change : undefined;
    const retry = this.failedProjectCommand === 'rename' && name !== undefined;
    await this.drainAllStagedCaptures();
    return this.enqueue(async () => {
      this.failedProjectCommand = undefined;
      if (typeof change !== 'string' && this.original && !this.pendingBuffer) {
        const { dirty } = this.state;
        const version = this.bufferVersion;
        this.state = { ...this.state, dirty: true };
        try {
          return await this.publishBuffer(true, change);
        } catch (error) {
          // A cover-only first write is not a replayable content edit. Keep any
          // buffered edits, including ones accepted while the write was pending.
          if (this.original) {
            this.pendingBuffer = undefined;
            if (version === this.bufferVersion) this.state = { ...this.state, dirty };
            this.failedProjectCommand = 'cover';
          }
          throw error;
        }
      }
      await this.saveBufferExplicitly();
      const current = this.state.snapshot.workspace;
      if (this.original && current.project && name !== undefined) {
        const trimmed = name.trim();
        if (!trimmed || trimmed.length > 256) throw new VideoWorkspaceError('invalid');
        const accepted = this.acceptLocalSnapshot({
          ...this.state.snapshot,
          workspace: { ...current, project: { ...current.project, name: trimmed } },
        });
        this.markFullSnapshotOnly(this.bufferVersion);
        return accepted;
      }
      try {
        if (retry) {
          this.checkpointExit = undefined;
          const read = await this.deps.readVideoWorkspace(current.aggregateId);
          const accepted = read ? this.stripTransientMetadata(read) : null;
          if (
            accepted?.workspace.project?.name === name.trim() &&
            isSequenceWorkspace(accepted.workspace) === isSequenceWorkspace(current) &&
            accepted.workspace.generation === current.generation &&
            accepted.workspace.sourceAssetId === current.sourceAssetId &&
            accepted.workspace.createdAt === current.createdAt &&
            accepted.workspace.revision === current.revision + 1
          ) {
            this.storageFormatVersion = this.readStorageFormatVersion(read);
            this.noteCheckpointCommitted(accepted);
            this.failedProjectCommand = undefined;
            return accepted;
          }
        }
        const guard = rampProjectArgs(current);
        if (typeof change === 'string') {
          await (
            this.deps.renameVideoWorkspaceProject ??
            reviewSessionPersistence.renameVideoWorkspaceProject
          )(current.aggregateId, current.revision, change, ...guard);
        } else {
          await (
            this.deps.setVideoWorkspaceCover ?? reviewSessionPersistence.setVideoWorkspaceCover
          )(current.aggregateId, current.revision, change, ...guard);
        }
        this.checkpointExit = undefined;
        const read = await this.deps.readVideoWorkspace(current.aggregateId);
        const saved = read ? this.stripTransientMetadata(read) : null;
        if (
          !saved ||
          isSequenceWorkspace(saved.workspace) !== isSequenceWorkspace(current) ||
          saved.workspace.generation !== current.generation
        )
          throw new VideoWorkspaceError('conflict');
        this.storageFormatVersion = this.readStorageFormatVersion(read);
        this.noteCheckpointCommitted(saved);
        this.failedProjectCommand = undefined;
        return saved;
      } catch (error) {
        this.failedProjectCommand = typeof change === 'string' ? 'rename' : 'cover';
        throw error;
      }
    }).catch((error: unknown) => {
      this.resumeProjectStorageFailure();
      throw error;
    });
  }

  private reload() {
    this.checkpointExit = undefined;
    this.autosave.cancel('window');
    this.immediateKeys.clear();
    this.failedAutosaveKeys.clear();
    this.publication.cancel('buffer');
    for (const key of this.captures.keys()) this.coordinator.cancel(key);
    this.captures.invalidate();
    return this.enqueue(async () => {
      this.checkpointExit = undefined;
      const read = await this.deps.readVideoWorkspace(this.initial.workspace.aggregateId);
      if (!read) throw new Error('Review session is unavailable.');
      if (isSequenceWorkspace(read.workspace) !== isSequenceWorkspace(this.initial.workspace))
        throw new VideoWorkspaceError('conflict');
      if (this.original) {
        if (!this.pendingBuffer) throw new VideoWorkspaceError('conflict');
        this.acknowledgeRetainedBuffer(this.pendingBuffer, read);
      }
      const snapshot = this.stripTransientMetadata(read);
      this.storageFormatVersion = this.readStorageFormatVersion(read);
      this.autosave.cancel('window');
      this.immediateKeys.clear();
      this.failedAutosaveKeys.clear();
      this.captures.clear();
      this.checkpointActions.clear();
      this.state = { ...this.state, dirty: false };
      this.bufferVersion++;
      this.pendingBuffer = undefined;
      this.clearPendingDeltaLog();
      this.publication.resume();
      this.failedDurableAttempt = undefined;
      this.failedTranscript = undefined;
      this.coordinator.resume();
      return snapshot;
    });
  }

  private async flush(options?: { retryHistory: true }) {
    if (this.disposed) return;
    const hadPending = this.state.pending > 0;
    this.autosave.cancel('window');
    await this.drainAllStagedCaptures();
    await this.coordinator.runOrdered(async () => undefined);
    if ((this.state.dirty || this.pendingBuffer) && this.state.autosaveEnabled && !this.disposed)
      this.requestBufferPublication({ delay: 0 });
    await this.publication.flushCaptured();
    await this.publication.runOrdered(async () => undefined);
    // Only a completed history failure may be retried; pending/content failures stay strict.
    if (this.state.error && !(options?.retryHistory && this.failedHistory && !hadPending))
      throw new Error(`Review ${this.state.error}.`);
  }

  /** Only the mounted source owner disposes the session; beforeunload cancellation leaves it alive. */
  private dispose(): Promise<void> {
    this.clipboard = undefined;
    if (this.disposal) return this.disposal;
    this.disposed = true;
    this.autosave.cancel('window');
    this.immediateKeys.clear();
    this.failedAutosaveKeys.clear();
    this.publication.cancel('buffer');
    this.checkpointExit = undefined;
    this.checkpointActions.clear();
    this.failedDurableAttempt = undefined;
    this.failedTranscript = undefined;
    for (const key of this.captures.keys()) this.coordinator.cancel(key);
    this.captures.clear();
    this.disposal = this.coordinator
      .runOrdered(() => this.publication.runOrdered(() => this.annotationResources.dispose()))
      .finally(async () => {
        this.autosave.dispose();
        this.coordinator.dispose();
        this.publication.dispose();
        this.releaseCheckpointIfIdle(true);
        await this.checkpointCleanup;
      });
    return this.disposal;
  }
}
