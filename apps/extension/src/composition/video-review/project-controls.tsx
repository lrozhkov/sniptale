import { ReviewIssue } from './feedback';
import { useStandaloneNavigationBlock } from './standalone-navigation';
import { createSyncProductClient } from '../../platform/runtime-messaging/sync-product-client';
import { ReviewConfirmation } from './review-dialog';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ProductInput } from '@sniptale/ui/product-form-controls';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { NativeDrawer } from '@sniptale/ui/product-modal/native-drawer';
import {
  ProductModalBody,
  ProductModalFooter,
  ProductModalHeader,
} from '@sniptale/ui/product-modal';
import { selectReviewOriginal } from '../../workflows/video-review/local-session';
import {
  createDuplicateProjectAttemptTracker,
  duplicateProjectFailure,
  duplicateReviewProject,
} from '../../workflows/video-review/duplicate-project';
import { failureCode } from '../../workflows/video-review/session-durable-access';
import type { ReviewSequence } from '../../features/video/review/montage/model';
import { ReviewOriginalChoices } from './project-sources';
import { isSequenceVideo } from '../../features/video/review/source-identity';
import { translate } from '../../platform/i18n';
import type { useReviewEditorState } from './use-editor-state';

type EditorState = ReturnType<typeof useReviewEditorState>;
type ProjectCommandState = Pick<EditorState, 'canStart' | 'setBusy' | 'beforeAction' | 'run'> & {
  session: Pick<
    EditorState['session'],
    'rename' | 'saveBuffered' | 'getCheckpointExitReceipt' | 'getSnapshot'
  >;
};

/** Shared exit choice for both empty and playable projects in manual save mode. */
export function SaveBeforeClosing({ cancel, save }: { cancel(): void; save(): void }) {
  return (
    <ReviewConfirmation title={translate('gallery.videoReview.saveBeforeClosing')} cancel={cancel}>
      <ProductModalBody compact>
        <p className="text-sm text-[var(--sniptale-color-text-secondary)]">
          {translate('gallery.videoReview.saveBeforeClosingMessage')}
        </p>
      </ProductModalBody>
      <ProductModalFooter compact>
        <ProductActionButton compact tone="secondary" onClick={cancel}>
          {translate('gallery.videoReview.resetCancel')}
        </ProductActionButton>
        <ProductActionButton compact tone="primary" onClick={save}>
          {translate('gallery.videoReview.saveAndClose')}
        </ProductActionButton>
      </ProductModalFooter>
    </ReviewConfirmation>
  );
}

type DuplicateProjectOptions = {
  onOpenCopy: (aggregateId: string, name: string) => Promise<void> | void;
  onConnectedDuplicate?: (() => Promise<void>) | undefined;
  duplicateProject?: typeof duplicateReviewProject | undefined;
};

type DuplicateProjectNotice =
  | { kind: 'error'; message: string; retryable: boolean }
  | { kind: 'open-failed'; aggregateId: string; name: string };

/** Project metadata commands retain one receipt and use the mounted session writer. */
export function useReviewProjectCommands(
  state: ProjectCommandState,
  flush: () => Promise<void>,
  onCreated: ((aggregateId: string, sourceMediaId: string, sourceId?: string) => void) | undefined,
  duplicate?: DuplicateProjectOptions
) {
  const [choice, setChoice] = useState<
    { session: ProjectCommandState['session'] } & (
      | { kind: 'source'; sequence: ReviewSequence; anchor: HTMLElement | null }
      | { kind: 'exit'; save: () => void }
    )
  >();
  const [duplicating, setDuplicating] = useState(false);
  const [duplicateNotice, setDuplicateNotice] = useState<{
    session: ProjectCommandState['session'];
    value: DuplicateProjectNotice;
  }>();
  const duplicatingRef = useRef(false);
  const duplicateAttempt = useRef(createDuplicateProjectAttemptTracker());
  const active = useRef(true);
  const latest = useRef({ state, onCreated, duplicate });
  latest.current = { state, onCreated, duplicate };
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const start = (sourceId?: string) =>
    void state.run(async () => {
      await flush();
      const session = state.session;
      const isCurrent = () =>
        active.current &&
        latest.current.state.session === session &&
        Boolean(latest.current.onCreated);
      if (!isCurrent()) return;
      await session.saveBuffered();
      const before = session.getSnapshot();
      const canContinue = () => {
        if (!isCurrent()) return false;
        const current = session.getSnapshot();
        return (
          !current.dirty &&
          !current.pending &&
          !current.error &&
          current.snapshot === before.snapshot
        );
      };
      if (!canContinue()) return;
      const retainedReceipt = session.getCheckpointExitReceipt();
      if (retainedReceipt) {
        try {
          await createSyncProductClient().requestCheckpointExit(retainedReceipt);
        } catch {
          /* Do not replace the selected receipt after a missed advisory request. */
        }
        if (!canContinue()) return;
      }
      if (!canContinue()) return;
      const workspace = before.snapshot.workspace;
      const sequence = before.document.sequence;
      const original = sequence ? selectReviewOriginal(sequence, sourceId) : null;
      const sourceMediaId = original
        ? original.mediaId
        : (workspace.sourceMediaId ?? workspace.aggregateId);
      if (!sourceMediaId) throw new RangeError('missing-source');
      const kind = sourceMediaId.split(':', 1)[0];
      await latest.current.onCreated?.(
        `${kind}:quick-project:${crypto.randomUUID()}`,
        sourceMediaId,
        ...(original ? [original.id] : [])
      );
    });
  const openDuplicatedCopy = async (
    session: ProjectCommandState['session'],
    aggregateId: string,
    name: string
  ) => {
    const handler = latest.current.duplicate?.onOpenCopy;
    if (!handler) return;
    try {
      await handler(aggregateId, name);
      if (active.current && latest.current.state.session === session) {
        setDuplicateNotice(undefined);
      }
    } catch {
      if (active.current && latest.current.state.session === session) {
        setDuplicateNotice({
          session,
          value: { kind: 'open-failed', aggregateId, name },
        });
      }
    }
  };
  const startDuplicate = () => {
    if (duplicatingRef.current || !latest.current.duplicate) return;
    duplicatingRef.current = true;
    setDuplicating(true);
    setDuplicateNotice(undefined);
    const session = state.session;
    const isCurrent = () =>
      active.current &&
      latest.current.state.session === session &&
      Boolean(latest.current.duplicate);
    void (async () => {
      try {
        await flush();
        if (!isCurrent()) return;
        await session.saveBuffered();
        if (!isCurrent()) return;
        const before = session.getSnapshot();
        if (before.dirty || before.pending || before.error || before.snapshot.draft !== null) {
          setDuplicateNotice({
            session,
            value: {
              kind: 'error',
              message: translate('gallery.videoReview.projectDuplicateSaveRequired'),
              retryable: true,
            },
          });
          return;
        }
        const connectedDuplicate = latest.current.duplicate?.onConnectedDuplicate;
        if (connectedDuplicate) {
          await connectedDuplicate();
          return;
        }
        const workspace = before.snapshot.workspace;
        const carrier =
          before.document.sequence?.sources.find(isSequenceVideo) ??
          before.document.sequence?.sources[0];
        const sourceMediaId = carrier?.mediaId ?? workspace.sourceMediaId ?? workspace.aggregateId;
        const newProjectId = duplicateAttempt.current.acquire(
          workspace.aggregateId,
          workspace.revision,
          sourceMediaId
        );
        const executeDuplicate =
          latest.current.duplicate?.duplicateProject ?? duplicateReviewProject;
        const created = await executeDuplicate({
          aggregateId: workspace.aggregateId,
          expectedRevision: workspace.revision,
          expectedSourceAssetId: workspace.sourceAssetId,
          expectedGeneration: workspace.generation,
          newProjectId,
          sourceMediaId,
          copyLabel: translate('gallery.videoReview.projectCopySuffix'),
        });
        duplicateAttempt.current.clear();
        if (!isCurrent()) return;
        const retainedReceipt = session.getCheckpointExitReceipt();
        if (retainedReceipt) {
          try {
            await createSyncProductClient().requestCheckpointExit(retainedReceipt);
          } catch {
            /* Do not cancel opening the created copy after an advisory exit failure. */
          }
          if (!isCurrent()) return;
        }
        await openDuplicatedCopy(session, created.aggregateId, created.name);
      } catch (error) {
        if (!isCurrent()) return;
        const { messageKey, clearAttempt } = duplicateProjectFailure(failureCode(error));
        const message = translate(messageKey);
        if (clearAttempt) duplicateAttempt.current.clear();
        setDuplicateNotice({
          session,
          value: { kind: 'error', message, retryable: true },
        });
      } finally {
        duplicatingRef.current = false;
        if (active.current) setDuplicating(false);
      }
    })();
  };
  const activeDuplicateNotice =
    duplicateNotice && duplicateNotice.session === state.session
      ? duplicateNotice.value
      : undefined;
  return {
    newProject: onCreated
      ? () =>
          state.beforeAction(() => {
            const { session } = state;
            const sequence = session.getSnapshot().document.sequence;
            const videos = sequence?.sources.filter(isSequenceVideo);
            if (!sequence || videos?.length === 1) return start(videos?.[0]?.id);
            setChoice({
              kind: 'source',
              session,
              sequence,
              anchor: document.activeElement instanceof HTMLElement ? document.activeElement : null,
            });
          })
      : undefined,
    duplicateProject: duplicate ? () => state.beforeAction(() => startDuplicate()) : undefined,
    duplicating,
    duplicateNotice: activeDuplicateNotice ? (
      <ReviewIssue
        id="duplicate"
        tone={activeDuplicateNotice.kind === 'open-failed' ? 'warning' : 'error'}
        dataUi="gallery.videoReview.duplicateNotice"
        onDismiss={() => setDuplicateNotice(undefined)}
        actions={
          activeDuplicateNotice.kind === 'open-failed' ? (
            <ProductActionButton
              compact
              tone="primary"
              type="button"
              data-ui="gallery.videoReview.openDuplicateAgain"
              onClick={() =>
                void openDuplicatedCopy(
                  state.session,
                  activeDuplicateNotice.aggregateId,
                  activeDuplicateNotice.name
                )
              }
            >
              {translate('gallery.videoReview.projectCopyOpenAgain')}
            </ProductActionButton>
          ) : activeDuplicateNotice.retryable ? (
            <ProductActionButton
              compact
              tone="secondary"
              type="button"
              data-ui="gallery.videoReview.retryDuplicate"
              disabled={duplicating}
              onClick={() => startDuplicate()}
            >
              {translate('gallery.videoReview.retry')}
            </ProductActionButton>
          ) : null
        }
      >
        <span className="min-w-0 flex-1">
          {activeDuplicateNotice.kind === 'open-failed'
            ? [
                activeDuplicateNotice.name,
                translate('gallery.videoReview.projectCopyOpenFailed'),
              ].join(' · ')
            : activeDuplicateNotice.message}
        </span>
      </ReviewIssue>
    ) : null,
    confirmExit: (save: () => void) => setChoice({ kind: 'exit', session: state.session, save }),
    exitPrompt:
      choice?.kind === 'exit' && choice.session === state.session ? (
        <SaveBeforeClosing
          cancel={() => setChoice(undefined)}
          save={() => {
            setChoice(undefined);
            choice.save();
          }}
        />
      ) : null,
    sourcePicker:
      choice?.kind === 'source' && choice.session === state.session && onCreated ? (
        <NativeDrawer
          anchor={choice.anchor}
          dataUi="gallery.videoReview.sourcePicker"
          title={translate('videoEditor.app.newProjectAction')}
          containKeys
          onClose={() => setChoice(undefined)}
        >
          <ProductModalHeader
            title={translate('videoEditor.app.newProjectAction')}
            closeTitle={translate('common.actions.close')}
            onClose={() => setChoice(undefined)}
          />
          <ProductModalBody>
            <ReviewOriginalChoices
              sources={choice.sequence.sources.filter(isSequenceVideo)}
              onSelect={(id) => {
                setChoice(undefined);
                if (choice.sequence === state.session.getSnapshot().document.sequence) start(id);
              }}
            />
          </ProductModalBody>
        </NativeDrawer>
      ) : null,
    rename: async (name: string) => {
      if (!state.canStart()) throw new Error('Review is busy.');
      state.setBusy(true);
      try {
        await flush();
        await state.session.rename(name);
      } finally {
        state.setBusy(false);
      }
    },
  };
}

/** The header owns its rename draft; a refused save retains it for explicit retry. */
export function ReviewProjectTitle({
  name,
  busy,
  onRename,
}: {
  name: string;
  busy: boolean;
  onRename(name: string): Promise<void>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const submitting = useRef(false);
  useStandaloneNavigationBlock(draft !== null && (pending || failed || draft !== name));
  const title = useRef<HTMLButtonElement>(null);
  const focusInput = useCallback((node: HTMLInputElement | null) => {
    if (node) {
      node.focus();
      node.select();
    }
  }, []);
  const cancel = (restoreFocus: boolean) => {
    setDraft(null);
    setFailed(false);
    if (restoreFocus) requestAnimationFrame(() => title.current?.focus());
  };
  const accept = async (restoreFocus: boolean) => {
    if (submitting.current || draft === null) return;
    const value = draft.trim();
    if (!value || value === name) {
      cancel(restoreFocus);
      return;
    }
    submitting.current = true;
    setPending(true);
    try {
      await onRename(value);
      cancel(restoreFocus);
    } catch {
      setFailed(true);
    } finally {
      submitting.current = false;
      setPending(false);
    }
  };
  if (draft === null)
    return (
      <button
        ref={title}
        type="button"
        className="review-project-title w-full truncate text-left"
        title={name}
        disabled={busy}
        onClick={() => {
          setDraft(name);
          setFailed(false);
        }}
      >
        {name}
      </button>
    );
  return (
    <span className="flex min-w-0 flex-col gap-1">
      <ProductInput
        ref={focusInput}
        className="review-project-title w-full min-w-0"
        aria-label={translate('videoEditor.app.projectNameLabel')}
        aria-invalid={failed}
        invalid={failed}
        aria-describedby={failed ? 'review-project-rename-error' : undefined}
        value={draft}
        maxLength={256}
        readOnly={pending}
        onChange={(event) => {
          setDraft(event.currentTarget.value);
          setFailed(false);
        }}
        onBlur={() => {
          if (!failed) void accept(false);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape' && !pending) {
            event.preventDefault();
            event.stopPropagation();
            cancel(true);
          }
          if (event.key === 'Enter') {
            event.preventDefault();
            event.stopPropagation();
            void accept(true);
          }
        }}
      />
      {failed ? (
        <span
          id="review-project-rename-error"
          role="alert"
          className="whitespace-normal text-xs font-normal text-[var(--sniptale-color-danger)]"
        >
          {translate('gallery.videoReview.saveFailed')}
        </span>
      ) : null}
    </span>
  );
}
