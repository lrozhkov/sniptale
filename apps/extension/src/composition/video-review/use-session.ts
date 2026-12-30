import { isSequenceWorkspace } from '../../composition/persistence/review-workspaces/contracts';
import { prepareInitialCover } from '../../workflows/video-review/session-durable-access';
import type { ReviewTextVoicePreview } from '../../workflows/video-review/text-voice';
import type {
  ReviewRecognitionJob,
  ReviewRecognitionProposal,
} from '../../workflows/video-review/recognition';
import { sameReviewValue } from '../../features/video/review/history-value';
import { equalAdvancedContentValue } from '../../features/video/review/document';
import { type ReviewOriginal } from '../../workflows/video-review/original-source';
import { useRecoveryLifecycle } from './use-recovery-lifecycle';
import { EDITOR_AUTOSAVE_POLICY } from '../../features/autosave/policy';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react';
import { createLogger } from '@sniptale/platform/observability/logger';
import {
  loadVideoReviewSource,
  loadVideoReviewSequenceOpening,
  refreshVideoReviewRecordingHistory,
  toVideoReviewLoadError,
  type VideoReviewLoadError,
} from '../../workflows/video-review/source';
import {
  createReviewSequenceMedia,
  type ReviewSequenceMedia,
} from '../../workflows/video-review/sequence-media';
import { subscribeToMediaHubEvents } from '../../features/media-hub/events';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import type { ReviewAnnotation } from '../../features/video/review/types';
import {
  acquireAssetResourceSession,
  type AssetResourceSession,
} from '../persistence/assets/resource-sessions';

import { ensureNativeEditingRootAvailable } from '../../workflows/sync-transfer/editing-admission';
import { retainedSequenceSources } from '../persistence/review-workspaces/sequence-sources';

const logger = createLogger({ namespace: 'gallery:video-review' });

export type RemoteTake = Pick<
  ReviewTextVoicePreview,
  'clipId' | 'textSnapshot' | 'duration' | 'url'
> & {
  remote: true;
  direct?: boolean;
  expiresAt?: number;
  pending?: boolean;
  accepted: boolean;
  filename?: string;
  library?: boolean;
};

export type RecognitionView = {
  remote: true;
  job: Pick<ReviewRecognitionJob, 'id' | 'relatedIds' | 'target' | 'occurrenceId'>;
  document: ReviewRecognitionProposal['document'];
  receipt: boolean;
  accepted: boolean;
} | null;

type Session = ReturnType<typeof createVideoReviewSession> & {
  voice?: {
    recognition(
      input: unknown,
      signal: AbortSignal,
      progress: (value: number, total: number) => void
    ): Promise<RecognitionView>;
    cancel(): boolean | void;
    discard(ids: string[]): Promise<unknown>;
    run(
      input: Record<string, unknown> | null,
      signal: AbortSignal,
      ids: readonly string[],
      remember: (take: RemoteTake) => void,
      progress: (value: number) => void,
      file?: File,
      direct?: boolean
    ): Promise<void>;
  };
  uploadAudio?: (input: import('./music-import').AudioAction) => Promise<number>;
};
export type LoadedReview = Omit<Awaited<ReturnType<typeof loadVideoReviewSource>>, 'file'> & {
  file: ReviewOriginal;
  sequenceMedia?: ReviewSequenceMedia;
  video?: import('./export-contract').VideoClient;
  review?: import('./review-agent').ReviewControls;
  upload?: (
    action: import('./project-images').ImageAction | import('./project-images').PresentationAction
  ) => Promise<void>;
  acquireAnnotation?: typeof import('../../workflows/video-review/annotation-acquisition').applyReviewAnnotationCatalogDocument;
  editing?: (active: boolean) => void;
  url: string;
  session: Session;
};

export type WorkspaceOnlyReview = Pick<
  LoadedReview,
  | 'original'
  | 'snapshot'
  | 'filename'
  | 'session'
  | 'video'
  | 'editing'
  | 'review'
  | 'acquireAnnotation'
  | 'upload'
> & {
  sequenceMedia: ReviewSequenceMedia;
};

/** Owns the source URL and rejects late loads from a previously opened video. */
export function useLoadedReview(
  aggregateId: string,
  sourceMediaId?: string,
  connected?: LoadedReview | WorkspaceOnlyReview,
  requireExisting = false,
  mode?: 'sequence'
) {
  const [resource, setResource] = useState<LoadedReview | null>(null);
  const [workspaceOnly, setWorkspaceOnly] = useState<WorkspaceOnlyReview | null>(null);
  const [failed, setFailed] = useState<VideoReviewLoadError | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (connected) return;
    const controller = new AbortController();
    let url: string | null = null;
    let ownedSession: Session | null = null;
    let sequenceMedia: ReviewSequenceMedia | undefined;
    let reader: AssetResourceSession | null = null;
    let releasing: Promise<void> | null = null;
    let loadedReview: Awaited<ReturnType<typeof loadVideoReviewSource>> | null = null;
    let pendingHistory = false;
    let refreshing: Promise<void> | null = null;
    const refreshHistory = () => {
      if (refreshing || !loadedReview?.recordingHistorySource || controller.signal.aborted) return;
      const identity = loadedReview.recordingHistorySource;
      const loaded = loadedReview;
      refreshing = (async () => {
        while (pendingHistory && !controller.signal.aborted) {
          pendingHistory = false;
          try {
            const history = await refreshVideoReviewRecordingHistory(
              identity,
              loaded.source,
              controller.signal
            );
            if (controller.signal.aborted || !history.telemetry) continue;
            setResource((current) =>
              current?.session === ownedSession
                ? {
                    ...current,
                    telemetry: history.telemetry,
                    ...(history.historyProject ? { historyProject: history.historyProject } : {}),
                  }
                : current
            );
          } catch {
            if (!controller.signal.aborted) logger.warn('video-review-history-refresh-failed');
          }
        }
      })().finally(() => {
        refreshing = null;
      });
    };
    // Subscribe before reading metadata so publication during opening is also observed.
    const unsubscribe = subscribeToMediaHubEvents((event) => {
      if (event.type !== 'library-changed' || event.reason === 'delete') return;
      const identity = loadedReview?.recordingHistorySource;
      if (
        loadedReview &&
        (!identity || !event.assetIds.includes(`recording:${identity.recordingId}`))
      )
        return;
      pendingHistory = true;
      refreshHistory();
    });
    setResource(null);
    setWorkspaceOnly(null);
    setFailed(null);
    let loadedSource = false;
    const loading = (async () => {
      reader = await acquireAssetResourceSession();
      if (controller.signal.aborted) return null;
      // An explicit workspace must be verified before sync can fall back to a same-ID original.
      if (requireExisting && !sourceMediaId)
        return mode === 'sequence'
          ? loadVideoReviewSequenceOpening(aggregateId, controller.signal, undefined, true)
          : loadVideoReviewSource(aggregateId, controller.signal, undefined, true);
      await ensureNativeEditingRootAvailable(
        sourceMediaId
          ? { rootKind: 'media', rootId: sourceMediaId }
          : { rootKind: 'video-review', rootId: aggregateId }
      );
      if (controller.signal.aborted) return null;
      if (mode === 'sequence')
        return loadVideoReviewSequenceOpening(aggregateId, controller.signal, sourceMediaId);
      if (sourceMediaId)
        return loadVideoReviewSource(aggregateId, controller.signal, sourceMediaId);
      return loadVideoReviewSource(aggregateId, controller.signal);
    })();
    const release = (): Promise<void> => {
      releasing ??= (async () => {
        // Native media preparation can outlive cancellation of the view.
        await loading.catch(() => undefined);
        await refreshing;
        try {
          await ownedSession?.dispose();
        } finally {
          try {
            await sequenceMedia?.dispose();
          } finally {
            if (url) URL.revokeObjectURL(url);
            await reader?.release();
            reader = null;
          }
        }
      })();
      return releasing;
    };
    void loading
      .then((loaded) => {
        if (!loaded || controller.signal.aborted) return;
        loadedSource = true;
        if ('workspaceOnly' in loaded) {
          ownedSession = createVideoReviewSession(loaded.snapshot);
          sequenceMedia = createReviewSequenceMedia({
            signal: controller.signal,
            retained: retainedSequenceSources(loaded.snapshot.workspace),
          });
          setWorkspaceOnly({
            snapshot: loaded.snapshot,
            filename: loaded.filename,
            session: ownedSession,
            sequenceMedia,
          });
          return;
        }
        const session = createVideoReviewSession(
          loaded.snapshot,
          undefined,
          loaded.original,
          loaded.original
            ? prepareInitialCover(loaded.original.mediaId, loaded.file, controller.signal)
            : undefined
        );
        ownedSession = session;
        url = URL.createObjectURL(loaded.file);
        if (loaded.sequenceSource)
          sequenceMedia = createReviewSequenceMedia({
            initial: { source: loaded.sequenceSource, file: loaded.file, url },
            signal: controller.signal,
            retained: retainedSequenceSources(loaded.snapshot.workspace),
          });
        setResource({ ...loaded, url, session, ...(sequenceMedia ? { sequenceMedia } : {}) });
        loadedReview = loaded;
        refreshHistory();
      })
      .catch((error: unknown) => {
        void release().catch(() => logger.warn('video-review-resource-cleanup-deferred'));
        if (controller.signal.aborted) return;
        const failure = toVideoReviewLoadError(error, loadedSource ? 'session' : 'source');
        logger.error('video-review-open-failed', {
          stage: failure.stage,
          reason: failure.reason,
          ...(failure.diagnostic ? { validation: failure.diagnostic } : {}),
        });
        setFailed(failure);
      });
    return () => {
      controller.abort();
      unsubscribe();
      void release().catch(() => logger.warn('video-review-resource-cleanup-deferred'));
    };
  }, [aggregateId, attempt, sourceMediaId, connected, requireExisting, mode]);
  return {
    resource: connected ? ('file' in connected ? connected : null) : resource,
    workspaceOnly: connected ? ('file' in connected ? null : connected) : workspaceOnly,
    failed,
    retry: () => setAttempt((value) => value + 1),
  };
}

type ReviewSessionSnapshot = ReturnType<Session['getSnapshot']>;

function useStabilizedReviewSnapshot<TSnapshot extends Pick<ReviewSessionSnapshot, 'document'>>(
  session: Session,
  snapshot: TSnapshot
): TSnapshot {
  const previousEdits = useRef<{
    session: Session;
    key: string;
    edits: TSnapshot['document']['edits'];
  } | null>(null);
  const edits = useMemo(() => {
    const key = JSON.stringify(snapshot.document.edits);
    if (previousEdits.current?.session === session && previousEdits.current.key === key)
      return previousEdits.current.edits;
    previousEdits.current = { session, key, edits: snapshot.document.edits };
    return snapshot.document.edits;
  }, [session, snapshot.document.edits]);
  // A content-only save must not rebuild every timeline map or restart recording-history readers.
  const view = useMemo<TSnapshot>(
    () =>
      edits === snapshot.document.edits
        ? snapshot
        : {
            ...snapshot,
            document: { ...snapshot.document, edits },
          },
    [snapshot, edits]
  );
  useEffect(() => {
    const protect = (event: BeforeUnloadEvent) => {
      if (!session.getSnapshot().dirty) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', protect);
    return () => window.removeEventListener('beforeunload', protect);
  }, [session]);
  return view;
}

/** React view of the serialized workflow snapshot. */
export function useReviewSnapshot(session: Session) {
  const snapshot = useSyncExternalStore(
    session.subscribe,
    session.getSnapshot,
    session.getSnapshot
  );
  return useStabilizedReviewSnapshot(session, snapshot);
}

/** Root editor projection excluding transient pending/saving status transitions. */
export type ReviewEditorSnapshot = Omit<ReviewSessionSnapshot, 'pending' | 'saving'>;

/** Save-status projection subscribed independently by toolbar and inspector feedback chrome. */
export type ReviewSessionSaveStatus = Pick<
  ReviewSessionSnapshot,
  'autosaveEnabled' | 'dirty' | 'error' | 'pending'
> & {
  saving: boolean;
};

// Only skip an ordinary acknowledgement of the exact montage already on screen.
// Compaction, normalization, drafts and recovery must still refresh the editor.
function unchangedMontageSave(before: ReviewEditorSnapshot, after: ReviewEditorSnapshot) {
  const a = before.snapshot.workspace;
  const b = after.snapshot.workspace;
  return (
    before.dirty &&
    !after.dirty &&
    !before.error &&
    !after.error &&
    before.autosaveEnabled === after.autosaveEnabled &&
    before.document === after.document &&
    !before.snapshot.draft &&
    !after.snapshot.draft &&
    isSequenceWorkspace(a) &&
    b.revision === a.revision + 1 &&
    sameReviewValue({ ...a, revision: b.revision, updatedAt: b.updatedAt }, b)
  );
}

/** Root editor subscription that ignores pending-only and saving-only session emits. */
export function useReviewEditorSnapshot(
  session: Session,
  visualOnly = false
): ReviewEditorSnapshot {
  const cached = useRef<{
    session: Session;
    projected: ReviewEditorSnapshot;
    signal: ReviewEditorSnapshot;
  } | null>(null);
  const getSnapshot = useCallback((): ReviewEditorSnapshot => {
    const current = session.getSnapshot();
    const previous = cached.current;
    if (
      previous &&
      previous.session === session &&
      Object.is(previous.projected.snapshot, current.snapshot) &&
      Object.is(previous.projected.document, current.document) &&
      Object.is(previous.projected.autosaveEnabled, current.autosaveEnabled) &&
      Object.is(previous.projected.dirty, current.dirty) &&
      Object.is(previous.projected.error, current.error)
    ) {
      return previous.signal;
    }
    const projected: ReviewEditorSnapshot = {
      snapshot: current.snapshot,
      document: current.document,
      autosaveEnabled: current.autosaveEnabled,
      dirty: current.dirty,
      error: current.error,
    };
    const signal =
      visualOnly &&
      previous?.session === session &&
      unchangedMontageSave(previous.projected, projected)
        ? previous.signal
        : projected;
    cached.current = { session, projected, signal };
    return signal;
  }, [session, visualOnly]);
  const snapshot = useSyncExternalStore(session.subscribe, getSnapshot, getSnapshot);
  // An unrelated render still needs the latest revision, even if the visual signal was stable.
  return useStabilizedReviewSnapshot(session, cached.current?.projected ?? snapshot);
}

/** Independent reactive save-status subscription for toolbar and inspector feedback chrome. */
export function useReviewSessionSaveStatus(session: Session): ReviewSessionSaveStatus {
  const cached = useRef<{
    session: Session;
    status: ReviewSessionSaveStatus;
  } | null>(null);
  const getSnapshot = useCallback((): ReviewSessionSaveStatus => {
    const current = session.getSnapshot();
    const saving = current.saving === true;
    const previous = cached.current;
    if (
      previous &&
      previous.session === session &&
      Object.is(previous.status.autosaveEnabled, current.autosaveEnabled) &&
      Object.is(previous.status.dirty, current.dirty) &&
      Object.is(previous.status.error, current.error) &&
      Object.is(previous.status.pending, current.pending) &&
      Object.is(previous.status.saving, saving)
    ) {
      return previous.status;
    }
    const status: ReviewSessionSaveStatus = {
      autosaveEnabled: current.autosaveEnabled,
      dirty: current.dirty,
      error: current.error,
      pending: current.pending,
      saving,
    };
    cached.current = { session, status };
    return status;
  }, [session]);
  return useSyncExternalStore(session.subscribe, getSnapshot, getSnapshot);
}

function useComposerUnloadProtection(latest: RefObject<{ dirty: boolean }>) {
  useEffect(() => {
    const protect = (event: BeforeUnloadEvent) => {
      if (!latest.current.dirty) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', protect);
    return () => window.removeEventListener('beforeunload', protect);
  }, [latest]);
}

/** Coalesces field recovery without making typing into document-history operations. */
export function useReviewComposer(session: Session, connected = false) {
  const initial = session.getSnapshot().snapshot.draft;
  const observedDraft = useRef(initial);
  const [{ annotation, before, dirty, saving }, setField] = useState({
    annotation: initial?.annotation ?? (null as ReviewAnnotation | null),
    before: initial?.before ?? (null as ReviewAnnotation | null),
    dirty: false,
    saving: false,
  });
  const latest = useRef({ annotation, before, dirty: false, version: 0 });
  useComposerUnloadProtection(latest);
  const mounted = useRef(true);
  const committing = useRef<Promise<void> | null>(null);
  const checkpointEdit = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      checkpointEdit.current?.();
      checkpointEdit.current = null;
    },
    [session]
  );
  const [finishing, setFinishing] = useState(false);
  const [switchRefusal, setSwitchRefusal] = useState(false);
  const [focusVersion, setFocusVersion] = useState(0);
  const syncDraft = useCallback(
    (acknowledged = false) => {
      if (!connected || !mounted.current || latest.current.dirty || committing.current) return;
      const draft = session.getSnapshot().snapshot.draft;
      if (!acknowledged && observedDraft.current === draft) return;
      observedDraft.current = draft;
      const next = {
        annotation: draft?.annotation ?? null,
        before: draft?.before ?? null,
        dirty: false,
      };
      latest.current = { ...next, version: latest.current.version + 1 };
      setField({ ...next, saving: false });
      setSwitchRefusal(false);
    },
    [connected, session]
  );
  useEffect(() => {
    if (!connected) return;
    const stop = session.subscribe(() => syncDraft());
    syncDraft();
    return stop;
  }, [connected, session, syncDraft]);
  const markSwitchRefused = useCallback(() => {
    setSwitchRefusal(true);
    setFocusVersion((value) => value + 1);
  }, []);
  const flush = useCallback(async (): Promise<void> => {
    while (latest.current.dirty) await session.flushAutosave(['draft']);
  }, [session]);
  const drainLocal = useCallback(async (): Promise<void> => {
    while (latest.current.dirty) await session.drainAutosave(['draft']);
  }, [session]);
  const flushLifecycle = useCallback(async (): Promise<void> => {
    while (latest.current.dirty || session.getSnapshot().dirty) {
      const beforeVersion = latest.current.version;
      const beforeSnapshot = session.getSnapshot().snapshot;
      await session.flush();
      const after = session.getSnapshot();
      if (
        latest.current.version === beforeVersion &&
        (!after.dirty || after.snapshot === beforeSnapshot)
      )
        break;
    }
  }, [session]);
  const change = useCallback(
    (value: ReviewAnnotation | null, previous = latest.current.before) => {
      if (committing.current) return;
      setSwitchRefusal(false);
      checkpointEdit.current ??= session.beginCheckpointEdit();
      latest.current = {
        annotation: value,
        before: previous,
        dirty: true,
        version: latest.current.version + 1,
      };
      setField((field) => ({ ...field, annotation: value, before: previous, dirty: true }));
      session.stageAutosave(
        'draft',
        () => {
          const captured = { ...latest.current };
          if (mounted.current) setField((field) => ({ ...field, saving: true }));
          return {
            change: { kind: 'draft', annotation: captured.annotation, before: captured.before },
            acknowledge: () => {
              if (latest.current.version === captured.version) {
                // A reconnect can publish another writer's draft before our earlier receipt.
                if (connected && committing.current) {
                  const draft = session.getSnapshot().snapshot.draft;
                  if (
                    !equalAdvancedContentValue(draft?.annotation ?? null, captured.annotation) ||
                    !equalAdvancedContentValue(draft?.before ?? null, captured.before)
                  )
                    throw Error('conflict');
                }
                latest.current.dirty = false;
                syncDraft(true);
              }
              if (mounted.current)
                setField((field) => ({ ...field, dirty: latest.current.dirty, saving: false }));
            },
            fail: () => {
              if (mounted.current) setField((field) => ({ ...field, saving: false }));
            },
          };
        },
        EDITOR_AUTOSAVE_POLICY
      );
    },
    [connected, session, syncDraft]
  );
  useRecoveryLifecycle(flushLifecycle, mounted);
  const clearLocal = () => {
    session.cancelAutosave('draft');
    checkpointEdit.current?.();
    checkpointEdit.current = null;
    setSwitchRefusal(false);
    latest.current = {
      annotation: null,
      before: null,
      dirty: false,
      version: latest.current.version + 1,
    };
    setField((field) => ({ ...field, annotation: null, before: null, dirty: false }));
  };
  const commitField = (action: () => Promise<void>): Promise<void> => {
    if (committing.current) return committing.current;
    setFinishing(true);
    const task = action();
    committing.current = task;
    void task
      .finally(() => {
        committing.current = null;
        if (mounted.current) {
          syncDraft();
          setFinishing(false);
        }
      })
      .catch(() => undefined);
    return task;
  };
  const completion = createComposerCompletion({
    session,
    flush: drainLocal,
    getCurrent: () => latest.current,
    commitField,
    clearLocal,
    acceptAnnotation: (accepted) => {
      latest.current = { ...latest.current, before: accepted };
      setField((field) => ({ ...field, before: accepted }));
    },
  });
  return {
    annotation,
    before,
    dirty,
    saving,
    finishing,
    switchRefusal,
    focusVersion,
    markSwitchRefused,
    getCurrent: () => latest.current,
    change,
    flush,
    endCheckpointEditAfterFlush: () => {
      if (!mounted.current || latest.current.dirty || committing.current) return false;
      checkpointEdit.current?.();
      checkpointEdit.current = null;
      return true;
    },
    ...completion,
    reload: () =>
      commitField(async () => {
        session.cancelAutosave('draft');
        await session.reload();
        checkpointEdit.current?.();
        checkpointEdit.current = null;
        setSwitchRefusal(false);
        const draft = session.getSnapshot().snapshot.draft;
        latest.current = {
          annotation: draft?.annotation ?? null,
          before: draft?.before ?? null,
          dirty: false,
          version: latest.current.version + 1,
        };
        setField((field) => ({
          ...field,
          annotation: latest.current.annotation,
          before: latest.current.before,
          dirty: false,
        }));
      }),
  };
}

/** Completion creates one annotation history step; recovery scheduling stays in the field owner. */
function createComposerCompletion(args: {
  session: Session;
  flush(): Promise<void>;
  getCurrent(): { annotation: ReviewAnnotation | null; before: ReviewAnnotation | null };
  commitField(action: () => Promise<void>): Promise<void>;
  clearLocal(): void;
  acceptAnnotation(annotation: ReviewAnnotation): void;
}) {
  const save = (options?: { durable: true }) =>
    args.commitField(async () => {
      await args.flush();
      const captured = args.getCurrent();
      if (!captured.annotation) return;
      if (JSON.stringify(captured.annotation) === JSON.stringify(captured.before))
        await args.session.saveDraft(null, null);
      else {
        await args.session.commit(
          {
            id: crypto.randomUUID(),
            at: Date.now(),
            target: 'annotation',
            before: captured.before,
            after: captured.annotation,
          },
          true
        );
        // A failed durable exit leaves this field attached to the accepted local note.
        args.acceptAnnotation(captured.annotation);
      }
      if (options?.durable) await args.session.flush();
      args.clearLocal();
    });
  const discard = (options?: { durable: true }) =>
    args.commitField(async () => {
      await args.flush();
      await args.session.saveDraft(null, null);
      if (options?.durable) await args.session.flush();
      args.clearLocal();
    });
  return {
    save,
    discard,
    finishNew: (options?: { durable: true }) => {
      const current = args.getCurrent();
      if (!current.annotation || current.before) return Promise.resolve();
      return current.annotation.text.trim() ? save(options) : discard(options);
    },
    finishForSwitch: (options?: { durable: true }): Promise<'completed' | 'empty-existing'> => {
      const current = args.getCurrent();
      if (!current.annotation) return Promise.resolve('completed');
      if (!current.before) {
        return (current.annotation.text.trim() ? save(options) : discard(options)).then(
          () => 'completed'
        );
      }
      if (!current.annotation.text.trim()) return Promise.resolve('empty-existing');
      if (JSON.stringify(current.annotation) === JSON.stringify(current.before)) {
        return discard(options).then(() => 'completed');
      }
      return save(options).then(() => 'completed');
    },
  };
}

/** Browser visibility/unmount flushes share the same serialized recovery transaction. */
