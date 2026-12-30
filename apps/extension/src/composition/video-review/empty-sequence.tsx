import { ArrowLeft, Save, X } from 'lucide-react';
import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { isSequenceVideo, parseReviewSource } from '../../features/video/review/source-identity';
import { firstSequenceVideo } from '../../workflows/video-review/sequence-media';
import { sequenceDuration } from '../../features/video/review/montage/clock';
import { SaveBeforeClosing } from './project-controls';
import { ReviewUnavailableSources } from './project-sources';
import { translate } from '../../platform/i18n';
import { ReviewButton, reviewIconButtonClassName } from './controls';
import { reviewErrorMessage, ReviewFeedbackHost, ReviewIssue } from './feedback';
import { prepareReviewCheckpointExit } from './inspector-binding';
import { reviewDocumentCommand, reviewKeyboardTarget, reviewOwnsKeys } from './keyboard-context';
import { ReviewSequenceInsertButton } from './sequence-controls';
import { ReviewSequenceCursor } from './use-sequence';
import { ReviewHistoryControls } from './timeline-chrome';
import { useReviewSnapshot, type LoadedReview, type WorkspaceOnlyReview } from './use-session';

type Workspace = LoadedReview | WorkspaceOnlyReview;
interface Navigation {
  onBack(): void;
  onClose(): void;
}
interface Props extends Navigation {
  resource: Workspace;
  children(resource: LoadedReview): ReactNode;
}

/** The loaded editor owns its subscriptions. Only an empty/nonempty transition changes its host. */
export function ReviewSequenceWorkspace({
  resource,
  ...props
}: Omit<Props, 'resource'> & { resource: Workspace | null }) {
  const session = resource?.session;
  const position = useMemo(() => ({ current: 0, session }), [session]);
  if (!resource) return null;
  return (
    <ReviewSequenceCursor.Provider value={position}>
      <SequenceContent resource={resource} {...props} />
    </ReviewSequenceCursor.Provider>
  );
}

function SequenceContent({ resource, children, ...navigation }: Props) {
  const view = () => {
    const { sequence, advancedContent } = resource.session.getSnapshot().document;
    if (!sequence) return 'original';
    if (!sequence.sources.some(isSequenceVideo))
      return sequenceDuration(sequence, advancedContent.audio) > 0 ? 'canvas' : 'empty';
    if (!('file' in resource)) return 'restore';
    const material = resource.sequenceSource;
    return !material ||
      !resource.sequenceMedia ||
      sequence.sources.some((item) => item.id === material.id && item.assetId === material.assetId)
      ? 'original'
      : 'restore';
  };
  const mode = useSyncExternalStore(resource.session.subscribe, view, view);
  const position = useContext(ReviewSequenceCursor);
  useEffect(() => {
    if (mode === 'empty' && position) position.current = 0;
  }, [mode, position]);
  const workspace = useMemo(() => {
    if (!('file' in resource)) return resource;
    const {
      snapshot,
      filename,
      session,
      sequenceMedia,
      video,
      editing,
      review,
      acquireAnnotation,
      upload,
    } = resource;
    return (
      sequenceMedia && {
        // A replacement file belongs to the same opening, including before the first Save.
        ...(resource.original && { original: resource.original }),
        snapshot,
        filename,
        session,
        sequenceMedia,
        ...(video && { video }),
        ...(editing && { editing }),
        ...(review && { review }),
        ...(acquireAnnotation && { acquireAnnotation }),
        ...(upload && { upload }),
      }
    );
  }, [resource]);
  const canvas = useMemo<LoadedReview | undefined>(() => {
    if (mode !== 'canvas' || !workspace) return;
    const snapshot = workspace.session.getSnapshot().snapshot;
    return {
      ...workspace,
      source: snapshot.workspace.source,
      telemetry: null,
      url: '',
      file: { url: '', name: workspace.filename, size: 0, type: '', index: null },
    };
  }, [mode, workspace]);
  if (mode === 'original' && 'file' in resource) return children(resource);
  if (canvas) return children(canvas);
  if (mode === 'empty' || !workspace) return <EmptyProject resource={resource} {...navigation} />;
  return (
    <RestoreMaterial resource={workspace} {...navigation}>
      {children}
    </RestoreMaterial>
  );
}

/** Acquire a playable original when the mounted file no longer belongs to the sequence. */
function RestoreMaterial({
  resource,
  children,
  ...navigation
}: Omit<Props, 'resource'> & { resource: WorkspaceOnlyReview }) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    owner: WorkspaceOnlyReview;
    attempt: number;
    sourceId: string;
    loaded: LoadedReview | null;
    missing?: boolean;
  }>();
  const current = result?.owner === resource && result.attempt === attempt ? result : null;
  const { session } = resource;
  const selection = () => {
    const sequence = session.getSnapshot().document.sequence;
    const active = current?.loaded?.sequenceSource;
    if (
      current &&
      active &&
      sequence?.sources.some((item) => item.id === active.id && item.assetId === active.assetId)
    )
      return current.sourceId;
    return (
      sequence &&
      JSON.stringify(
        sequence.sources.filter(isSequenceVideo).map((source) => [source.id, source.assetId])
      )
    );
  };
  const sourceId = useSyncExternalStore(session.subscribe, selection, selection);
  useEffect(() => {
    const sequence = session.getSnapshot().document.sequence;
    if (!sourceId || !sequence) return;
    const controller = new AbortController();
    const { signal } = controller;
    const restore = async () => {
      // The URL must remain leased until this editor unmounts, even if later edits remove its clip.
      const view = resource.sequenceMedia.bind(sequence, signal);
      const material = await firstSequenceVideo(sequence, view, signal);
      if (!material) return null;
      const { source, file, url, history } = material;
      const { telemetry, historyProject } = await history(signal);
      signal.throwIfAborted();
      const facts = parseReviewSource(source);
      if (!facts) throw new RangeError('invalid-source');
      return {
        ...resource,
        source: facts,
        sequenceSource: source,
        file,
        url,
        telemetry,
        ...(historyProject ? { historyProject } : {}),
      };
    };
    void restore().then(
      (loaded) => {
        if (!signal.aborted)
          setResult({ owner: resource, sourceId, attempt, loaded, missing: loaded === null });
      },
      () => {
        if (!signal.aborted) setResult({ owner: resource, sourceId, attempt, loaded: null });
      }
    );
    return () => controller.abort();
  }, [resource, session, sourceId, attempt]);

  if (current?.loaded && current.sourceId === sourceId) return children(current.loaded);
  return (
    <EmptyProject
      {...navigation}
      resource={resource}
      restoration={
        current?.sourceId === sourceId ? (current?.missing ? 'missing' : 'failed') : 'loading'
      }
      retry={() => setAttempt((value) => value + 1)}
    />
  );
}

/** The session, including history, remains live even when there are no bytes or preview to mount. */
function EmptyProject({
  resource,
  onBack,
  onClose,
  restoration,
  retry,
}: Navigation & {
  resource: Workspace;
  restoration?: 'loading' | 'failed' | 'missing';
  retry?(): void;
}) {
  const { session } = resource;
  const {
    snapshot,
    document: current,
    pending,
    saving,
    error,
    dirty,
    autosaveEnabled,
  } = useReviewSnapshot(session);
  const { workspace } = snapshot;
  const owner = useRef<Workspace | null>(null);
  const running = useRef(false);
  const [exit, setExit] = useState<{ owner: Workspace; save: () => void }>();
  const [acting, setActing] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    owner.current = resource;
    running.current = false;
    setExit(undefined);
    setActing(false);
    setFailure(null);
    panel.current?.focus({ preventScroll: true });
    return () => {
      owner.current = null;
    };
  }, [resource]);
  const busy = acting || pending > 0;
  const isCurrent = () => owner.current === resource;
  const run = async (command: () => Promise<unknown>) => {
    if (busy || running.current) return;
    running.current = true;
    setActing(true);
    setFailure(null);
    try {
      await command();
    } catch {
      // The session already presents a storage or conflict issue with its recovery actions.
      if (isCurrent() && !session.getSnapshot().error) setFailure(reviewErrorMessage(null));
    } finally {
      if (isCurrent()) {
        running.current = false;
        setActing(false);
      }
    }
  };
  const move = (direction: 'undo' | 'redo') => {
    if (direction === 'undo' ? !workspace.cursor : workspace.cursor >= workspace.history.length)
      return;
    return run(async () => {
      await session.drainAutosave();
      if (isCurrent()) await session.history(direction);
    });
  };
  const leave = (done: () => void, confirmed = false) =>
    run(async () => {
      await session.flush();
      if (!isCurrent()) return;
      const latest = session.getSnapshot();
      if (latest.dirty && !latest.autosaveEnabled && !confirmed) {
        setExit({
          owner: resource,
          save: () => {
            if (isCurrent() && session.getSnapshot().snapshot === latest.snapshot)
              void leave(done, true);
          },
        });
        return;
      }
      if (latest.dirty) await session.saveBuffered();
      if (!isCurrent()) return;
      const canLeave = await prepareReviewCheckpointExit(session, isCurrent);
      if (canLeave()) done();
    });
  // History can leave focus on the dialog itself after the last clip disappears.
  useEffect(() => {
    const editor = panel.current?.closest('[data-ui="gallery.videoReview.dialog"]');
    if (!editor || exit) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const command = reviewDocumentCommand(event);
      if (!command) return;
      const target = reviewKeyboardTarget(event, true);
      if (!target || !editor.contains(target) || reviewOwnsKeys(target, true)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      if (command === 'save') {
        if (dirty) void run(session.saveBuffered);
      } else void move(command);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });
  const title = workspace.project?.name ?? resource.filename;
  return (
    <section
      ref={panel}
      data-ui="gallery.videoReview.empty"
      aria-label={title}
      tabIndex={-1}
      className="flex h-full min-h-0 flex-col select-none outline-none"
    >
      <header className="flex shrink-0 items-center gap-2 border-b border-[var(--sniptale-color-border-soft)] p-3">
        {onBack !== onClose && (
          <ReviewButton
            chrome
            className={reviewIconButtonClassName}
            disabled={busy}
            label={translate('gallery.videoReview.back')}
            onClick={() => leave(onBack)}
          >
            <ArrowLeft size={16} aria-hidden="true" />
          </ReviewButton>
        )}
        <h1
          title={title}
          className="min-w-0 flex-1 truncate text-sm text-[var(--sniptale-color-text-secondary)]"
        >
          {title}
        </h1>
        <ReviewHistoryControls
          busy={busy}
          cursor={workspace.cursor}
          length={workspace.history.length}
          onHistory={move}
          autosave={{
            enabled: autosaveEnabled,
            error,
            errorMessage: error ? reviewErrorMessage(error) : null,
            dirty,
            saving: !!saving,
            busy,
            onChange: session.setAutosaveEnabled,
            onRetry: () => void run(session.saveBuffered),
            onReload: () => run(session.reload),
          }}
        />
        <ReviewButton
          chrome
          className={reviewIconButtonClassName}
          disabled={busy || !dirty}
          label={translate('gallery.videoReview.save')}
          onClick={() => run(session.saveBuffered)}
        >
          <Save size={16} aria-hidden="true" />
        </ReviewButton>
        <ReviewButton
          chrome
          className={reviewIconButtonClassName}
          disabled={busy}
          label={translate('common.actions.close')}
          onClick={() => leave(onClose)}
        >
          <X size={16} aria-hidden="true" />
        </ReviewButton>
      </header>
      {exit?.owner === resource && (
        <SaveBeforeClosing
          cancel={() => setExit(undefined)}
          save={() => {
            setExit(undefined);
            exit.save();
          }}
        />
      )}
      {failure && (
        <ReviewIssue id="empty" tone="error" priority="save" onDismiss={() => setFailure(null)}>
          {failure}
        </ReviewIssue>
      )}
      <div className="@container/player relative flex min-h-0 flex-1 overflow-y-auto p-6">
        <ReviewFeedbackHost />
        <div className="m-auto flex flex-col items-center gap-4 py-4">
          {current.sequence &&
            current.sequence.sources.length > 0 &&
            (!restoration || restoration === 'missing') && (
              <ReviewUnavailableSources
                resource={resource}
                sequence={current.sequence}
                blocked={busy}
              />
            )}
          {restoration ? (
            <>
              {restoration !== 'missing' && (
                <p role={restoration === 'failed' ? 'alert' : 'status'} className="text-sm">
                  {translate(
                    restoration === 'failed'
                      ? 'gallery.videoReview.loadFailed'
                      : 'gallery.videoReview.loading'
                  )}
                </p>
              )}
              {restoration !== 'loading' && (
                <ReviewButton
                  label={translate('gallery.videoReview.retry')}
                  disabled={busy}
                  onClick={retry}
                />
              )}
            </>
          ) : null}
          {restoration !== 'loading' && (
            <ReviewSequenceInsertButton resource={resource} disabled={busy} />
          )}
        </div>
      </div>
    </section>
  );
}
