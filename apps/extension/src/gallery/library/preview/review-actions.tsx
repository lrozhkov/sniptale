import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowUpRight, CopyPlus } from 'lucide-react';
import { IrisVideoEditor } from '../../../ui/application-icons';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { translate } from '../../../platform/i18n';
import { openGalleryPage, openVideoEditorPage } from '../../../platform/navigation/extension-pages';
import {
  createDuplicateProjectAttemptTracker,
  duplicateProjectFailure,
  duplicateReviewProject,
} from '../../../workflows/video-review/duplicate-project';
import { failureCode } from '../../../workflows/video-review/session-durable-access';
import type { GalleryQuickEditProjectItem } from '../items/types';
import { canOpenReviewTab } from '../review-target';

/** Keep the tab action beside its destination, including when a name wraps. */
export function ReviewActionPair(props: {
  children: ReactNode;
  openTab?: (() => Promise<void>) | undefined;
  pending: boolean;
  name?: string | undefined;
  primary?: boolean;
  library?: boolean;
}) {
  if (!props.openTab || !canOpenReviewTab()) return props.children;
  const title = translate('gallery.preview.reviewNewTab');
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_32px] items-center gap-1">
      {props.children}
      <ProductActionButton
        compact
        tone="secondary"
        type="button"
        title={title}
        aria-label={props.name ? title + ' · ' + props.name : title}
        data-ui={props.library ? 'gallery.libraryPage.newTab' : 'gallery.videoReview.newTab'}
        data-command-surface={props.primary ? 'field' : undefined}
        className={
          props.primary
            ? 'h-8 w-8 shrink-0 !p-0'
            : 'h-8 w-8 shrink-0 !p-0 text-[var(--sniptale-color-text-secondary)] ' +
              'hover:text-[var(--sniptale-color-text-primary)]'
        }
        disabled={props.pending}
        onClick={() => void props.openTab?.()}
      >
        <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
      </ProductActionButton>
    </div>
  );
}

export function ReviewProjectActions({
  id,
  name,
  detail,
  create = false,
  onOpen,
}: {
  id: string;
  name?: string;
  detail?: string | undefined;
  create?: boolean;
  onOpen: (projectId: string) => void;
}) {
  const primary = !name && !create;
  const { openTab, status } = useReviewTab(id, create);
  return (
    <>
      <ReviewActionPair
        openTab={openTab}
        pending={status === 'pending'}
        name={name}
        primary={primary}
      >
        <ProductActionButton
          compact
          tone={primary ? 'primary' : 'secondary'}
          type="button"
          className={name ? 'gallery-preview-related' : 'gallery-preview-action'}
          data-ui={
            create
              ? 'gallery.videoReview.newFromOriginal'
              : name
                ? 'gallery.videoReview.related'
                : 'gallery.videoReview.enter'
          }
          disabled={status === 'pending'}
          aria-busy={status === 'pending'}
          title={name}
          onClick={() => onOpen(id)}
        >
          <IrisVideoEditor className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className={name ? 'min-w-0 flex-1' : 'min-w-0'}>
            <span className="block truncate">
              {name ??
                translate(
                  create ? 'videoEditor.app.newProjectAction' : 'gallery.preview.openReview'
                )}
            </span>
            {detail && (
              <span className="block text-xs text-[var(--sniptale-color-text-secondary)]">
                {detail}
              </span>
            )}
          </span>
        </ProductActionButton>
      </ReviewActionPair>
      {status === 'failed' ? (
        <p role="alert" className="px-1 text-xs text-[var(--sniptale-color-danger)]">
          {translate('gallery.preview.reviewTabFailed')}
        </p>
      ) : null}
    </>
  );
}

function useReviewTab(id: string, create: boolean) {
  const opening = useRef(false);
  const [status, setStatus] = useState<'idle' | 'pending' | 'failed'>('idle');
  async function openTab() {
    if (opening.current) return;
    opening.current = true;
    setStatus('pending');
    try {
      await openVideoEditorPage(create ? { kind: 'media', id } : { kind: 'workspace', id });
      setStatus('idle');
    } catch {
      setStatus('failed');
    } finally {
      opening.current = false;
    }
  }
  return { openTab, status };
}

export function ReviewTabShortcut({ id }: { id: string }) {
  const { openTab, status } = useReviewTab(id, false);
  if (!canOpenReviewTab()) return null;
  const label = translate('gallery.preview.reviewNewTab');
  return (
    <div className="relative flex">
      <ProductActionButton
        type="button"
        compact
        tone="secondary"
        data-ui="gallery.videoReview.newTab"
        aria-label={label}
        title={label}
        aria-busy={status === 'pending'}
        aria-disabled={status === 'pending'}
        data-command-surface="field"
        className="size-8 shrink-0 shadow-sm"
        onClick={(event) => {
          event.stopPropagation();
          void openTab();
        }}
      >
        <ArrowUpRight size={16} className="shrink-0" aria-hidden="true" />
      </ProductActionButton>
      {status === 'failed' && (
        <span
          role="alert"
          className="absolute right-0 top-full z-10 mt-1 w-40 rounded p-1 text-xs
          bg-[var(--sniptale-color-surface-panel)] text-[var(--sniptale-color-danger)]"
        >
          {translate('gallery.preview.reviewTabFailed')}
        </span>
      )}
    </div>
  );
}

async function hasActiveEditorLock(): Promise<boolean> {
  try {
    const query = navigator.locks?.query;
    if (typeof query !== 'function') return false;
    const state = await query.call(navigator.locks);
    return (
      state.held?.some(
        (lock) =>
          typeof lock.name === 'string' &&
          (lock.name.includes('asset-resource') || lock.name.includes('review'))
      ) ?? false
    );
  } catch {
    return false;
  }
}

function duplicateUnavailableMessage(
  reason: NonNullable<GalleryQuickEditProjectItem['unavailableReason']>
): string {
  if (reason === 'unsupported-version') {
    return translate('gallery.videoReview.projectDuplicateUnsupported');
  }
  if (reason === 'missing-source' || reason === 'changed-source') {
    return translate('gallery.videoReview.projectDuplicateSourceUnavailable');
  }
  return translate('gallery.videoReview.projectDuplicateInvalid');
}

/** Secondary gallery inspector action for creating an independent copy of a saved video project. */
export function ReviewProjectDuplicateAction({
  item,
  onOpen,
}: {
  item: GalleryQuickEditProjectItem;
  onOpen?: ((projectId: string) => void | Promise<void>) | undefined;
}) {
  const [status, setStatus] = useState<'idle' | 'pending' | 'created' | 'error'>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [created, setCreated] = useState<{
    aggregateId: string;
    name: string;
    savedVersionNote: boolean;
    openFailed: boolean;
  } | null>(null);
  const [activeEditorDetected, setActiveEditorDetected] = useState(false);
  const pendingRef = useRef(false);
  const mountedRef = useRef(true);
  const attemptRef = useRef(createDuplicateProjectAttemptTracker());
  const readLatestOnRetryRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    void hasActiveEditorLock().then((active) => {
      if (mountedRef.current) setActiveEditorDetected(active);
    });
    return () => {
      mountedRef.current = false;
    };
  }, [item.entityId]);

  useEffect(() => {
    attemptRef.current.clear();
    readLatestOnRetryRef.current = false;
    setStatus('idle');
    setErrorMessage(null);
    setCreated(null);
  }, [item.entityId, item.project.generation]);

  const unavailableReason = item.unavailableReason;
  if (unavailableReason) {
    return (
      <div className="space-y-1">
        <ProductActionButton
          compact
          tone="secondary"
          type="button"
          className="gallery-preview-action"
          data-ui="gallery.videoReview.duplicateProject"
          disabled
        >
          <CopyPlus className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{translate('gallery.videoReview.projectDuplicateAction')}</span>
        </ProductActionButton>
        <p
          data-ui="gallery.videoReview.duplicateUnavailableReason"
          className="px-2 text-xs text-[var(--sniptale-color-text-secondary)]"
        >
          {duplicateUnavailableMessage(unavailableReason)}
        </p>
      </div>
    );
  }

  const openCopy = async (aggregateId: string) => {
    try {
      if (onOpen) {
        await onOpen(aggregateId);
      } else {
        await openGalleryPage({ mediaId: aggregateId });
      }
      if (mountedRef.current) {
        setCreated((current) =>
          current && current.aggregateId === aggregateId
            ? { ...current, openFailed: false }
            : current
        );
      }
    } catch {
      if (mountedRef.current) {
        setCreated((current) =>
          current && current.aggregateId === aggregateId
            ? { ...current, openFailed: true }
            : current
        );
      }
    }
  };

  const handleDuplicate = async () => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setStatus('pending');
    setErrorMessage(null);
    try {
      const editorActive = await hasActiveEditorLock();
      const useLatestVersion = readLatestOnRetryRef.current;
      const sourceMediaId = item.project.sourceMediaId ?? item.entityId;
      const revision = useLatestVersion ? undefined : item.project.revision;
      const result = await duplicateReviewProject({
        aggregateId: item.entityId,
        expectedGeneration: item.project.generation,
        expectedRevision: revision,
        newProjectId: attemptRef.current.acquire(item.entityId, revision, sourceMediaId),
        sourceMediaId,
        copyLabel: translate('gallery.videoReview.projectCopySuffix'),
      });
      attemptRef.current.clear();
      readLatestOnRetryRef.current = false;
      if (!mountedRef.current) return;
      window.dispatchEvent(
        new CustomEvent('sniptale-select-project', {
          detail: {
            id: `quick-edit-project:${result.aggregateId}`,
            aggregateId: result.aggregateId,
          },
        })
      );
      setCreated({
        aggregateId: result.aggregateId,
        name: result.name,
        savedVersionNote: editorActive || activeEditorDetected,
        openFailed: false,
      });
      setStatus('created');
    } catch (error) {
      if (!mountedRef.current) return;
      const code = failureCode(error);
      const { messageKey, clearAttempt } = duplicateProjectFailure(code);
      const message = translate(messageKey);
      if (clearAttempt) {
        attemptRef.current.clear();
        readLatestOnRetryRef.current = code === 'conflict';
      }
      setErrorMessage(message);
      setStatus('error');
    } finally {
      pendingRef.current = false;
    }
  };

  return (
    <div className="space-y-1.5">
      <ProductActionButton
        compact
        tone="secondary"
        type="button"
        className="gallery-preview-action"
        data-ui="gallery.videoReview.duplicateProject"
        disabled={status === 'pending'}
        aria-busy={status === 'pending'}
        onClick={() => void handleDuplicate()}
      >
        <CopyPlus className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{translate('gallery.videoReview.projectDuplicateAction')}</span>
      </ProductActionButton>
      {activeEditorDetected && status === 'idle' ? (
        <p
          data-ui="gallery.videoReview.duplicateSavedVersionNote"
          className="px-2 text-xs text-[var(--sniptale-color-text-secondary)]"
        >
          {translate('gallery.videoReview.projectCopySavedVersionNote')}
        </p>
      ) : null}
      {status === 'created' && created ? (
        <div
          role="status"
          data-ui="gallery.videoReview.duplicateResult"
          className="space-y-1.5 rounded-[6px] border border-[var(--sniptale-color-border-soft)]
            bg-[var(--sniptale-color-field)] px-2.5 py-2 text-xs"
        >
          <p className="font-medium text-[var(--sniptale-color-text-primary)]">
            {translate('gallery.videoReview.projectCopyCreated')} · {created.name}
          </p>
          {created.savedVersionNote ? (
            <p className="text-[var(--sniptale-color-text-secondary)]">
              {translate('gallery.videoReview.projectCopySavedVersionNote')}
            </p>
          ) : null}
          {created.openFailed ? (
            <p role="alert" className="text-[var(--sniptale-color-danger)]">
              {translate('gallery.videoReview.projectCopyOpenFailed')}
            </p>
          ) : null}
          <ProductActionButton
            compact
            tone="secondary"
            type="button"
            data-ui="gallery.videoReview.openDuplicate"
            onClick={() => void openCopy(created.aggregateId)}
          >
            {translate(
              created.openFailed
                ? 'gallery.videoReview.projectCopyOpenAgain'
                : 'gallery.videoReview.projectCopyOpen'
            )}
          </ProductActionButton>
        </div>
      ) : null}
      {status === 'error' && errorMessage ? (
        <div
          role="alert"
          data-ui="gallery.videoReview.duplicateError"
          className="space-y-1.5 px-2 text-xs text-[var(--sniptale-color-danger)]"
        >
          <p>{errorMessage}</p>
          <ProductActionButton
            compact
            tone="secondary"
            type="button"
            data-ui="gallery.videoReview.retryDuplicate"
            onClick={() => void handleDuplicate()}
          >
            {translate('gallery.videoReview.retry')}
          </ProductActionButton>
        </div>
      ) : null}
    </div>
  );
}
