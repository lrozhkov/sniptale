import { ReviewButton } from './controls';
import type { useLoadedReview, useReviewSnapshot } from './use-session';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { ProductToast } from '@sniptale/ui/product-feedback/toast';
import { ArrowLeft, ChevronRight, CircleAlert, LoaderCircle, TriangleAlert, X } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { translate, type AppLocale } from '../../platform/i18n';
import type { ReviewTransportFailure } from './transport';
import {
  initialFeedback,
  reviewFeedbackState,
  type FeedbackEvent,
  type FeedbackState,
  type ReviewToastTone,
} from './feedback-state';
import './feedback.css';

/** Preserve the failing resource class when transport failures reach the preview curtain. */
export function reviewPlaybackFailureMessage(failure: ReviewTransportFailure) {
  return translate(
    failure.kind !== 'audio'
      ? 'gallery.videoReview.playbackFailed'
      : failure.reason === 'voice-limit'
        ? 'gallery.videoReview.actionAudioLimit'
        : failure.reason
          ? 'gallery.videoReview.actionAudioResource'
          : 'gallery.videoReview.audioPlaybackFailed'
  );
}

export function reviewErrorMessage(error: ReturnType<typeof useReviewSnapshot>['error']) {
  if (error === 'conflict') return translate('gallery.videoReview.conflict');
  if (error === 'changed-source') return translate('gallery.videoReview.sourceChanged');
  if (error === 'missing-media') return translate('gallery.videoReview.missingMedia');
  return translate('gallery.videoReview.saveFailed');
}

/** Load feedback distinguishes saved editing state from source acquisition. */
export function ReviewLoadStatus({
  failure,
  onBack,
  onRetry,
}: {
  failure: ReturnType<typeof useLoadedReview>['failed'];
  onBack(): void;
  onRetry(): void;
}) {
  const workspace = failure?.stage === 'workspace' || failure?.stage === 'session';
  return (
    <div
      data-ui="gallery.videoReview.opening"
      className="flex h-full min-h-0 items-center justify-center overflow-y-auto p-6"
    >
      <div className="my-auto flex w-full max-w-md flex-col items-center gap-5 text-center">
        {failure ? (
          <CircleAlert
            size={32}
            aria-hidden="true"
            className="text-[var(--sniptale-color-danger)]"
          />
        ) : (
          <LoaderCircle
            size={32}
            aria-hidden="true"
            className="motion-safe:animate-spin text-[var(--sniptale-color-text-muted)]"
          />
        )}
        <div className="space-y-2">
          <h1 className="text-lg font-semibold">{translate('gallery.videoReview.editorTitle')}</h1>
          <p
            role={failure ? 'alert' : 'status'}
            className="text-sm text-[var(--sniptale-color-text-secondary)]"
          >
            {translate(
              !failure
                ? 'gallery.videoReview.loading'
                : workspace
                  ? 'gallery.videoReview.workspaceLoadFailed'
                  : 'gallery.videoReview.loadFailed'
            )}
          </p>
        </div>
        {failure ? (
          <div className="flex flex-wrap items-center justify-center gap-3">
            <ReviewButton label={translate('gallery.videoReview.back')} onClick={onBack}>
              <ArrowLeft size={16} aria-hidden="true" />
              {translate('gallery.videoReview.back')}
            </ReviewButton>
            <ReviewButton label={translate('gallery.videoReview.retry')} onClick={onRetry} />
          </div>
        ) : null}
      </div>
    </div>
  );
}

const FOCUS_HIDDEN_SELECTOR = '[hidden],[aria-hidden="true"],[inert],fieldset:disabled';
const PREVIEW_FOCUSABLE_SELECTOR =
  'button:not(:disabled),summary,input:not(:disabled),[tabindex="0"]';

function isUsableFocusTarget(
  element: HTMLElement | null,
  notice: HTMLElement | null
): element is HTMLElement {
  if (!element || !element.isConnected || element === document.body || notice?.contains(element)) {
    return false;
  }
  if (element.closest(FOCUS_HIDDEN_SELECTOR)) return false;
  return !('disabled' in element && Boolean((element as HTMLButtonElement).disabled));
}

function findPreviewFallbackFocus(notice: HTMLElement): HTMLElement | null {
  const container =
    notice.closest<HTMLElement>('[data-ui="gallery.videoReview.previewFrame"]') ??
    notice.closest<HTMLElement>('[data-ui="gallery.videoReview.workspaceSurface"]') ??
    notice.parentElement;
  if (!container) return null;
  const control =
    Array.from(container.querySelectorAll<HTMLElement>(PREVIEW_FOCUSABLE_SELECTOR)).find((el) =>
      isUsableFocusTarget(el, notice)
    ) ?? null;
  if (control) return control;
  if (!container.hasAttribute('tabindex')) container.tabIndex = -1;
  return container;
}

const Events = createContext<Dispatch<FeedbackEvent> | null>(null);
const Display = createContext<{
  state: FeedbackState;
  target: HTMLDivElement | null;
  mount(target: HTMLDivElement | null): void;
  focusNext: { current: boolean };
  locale?: AppLocale | undefined;
} | null>(null);

/** Keep the notification lifetime inside one mounted editor, including fullscreen. */
export function ReviewFeedbackProvider({
  children,
  locale,
}: {
  children: ReactNode;
  locale?: AppLocale;
}) {
  const [state, dispatch] = useReducer(reviewFeedbackState, initialFeedback);
  const [target, mount] = useState<HTMLDivElement | null>(null);
  const focusNext = useRef(false);
  return (
    <Events value={dispatch}>
      <Display value={{ state, target, mount, locale, focusNext }}>{children}</Display>
    </Events>
  );
}

/** Emit once per user action, even for an identical repeated refusal. */
export function useReviewToast() {
  const dispatch = useContext(Events);
  return useCallback(
    (tone: ReviewToastTone, message: string) => {
      dispatch?.({ type: 'toast', tone, message });
    },
    [dispatch]
  );
}

export function ReviewFeedbackHost() {
  const display = useContext(Display);
  const dispatch = useContext(Events);
  const toast = display?.state.toast;
  const expire = useCallback(() => {
    if (toast) dispatch?.({ type: 'expire', revision: toast.revision });
  }, [dispatch, toast]);
  if (!display) return null;
  const { state, locale } = display;
  const first = state.issues[0];
  return (
    <>
      <div ref={display.mount} className="review-feedback-top">
        {!state.active && first && (
          <ContentToolbarButton
            tone="utility"
            size="compact"
            data-local-space-activation="true"
            aria-label={translate('gallery.videoReview.showIssues', locale)}
            title={translate('gallery.videoReview.showIssues', locale)}
            onClick={() => {
              display.focusNext.current = true;
              dispatch?.({ type: 'select', id: first.id });
            }}
          >
            {first.priority === 1 ? (
              <TriangleAlert
                size={16}
                aria-hidden
                className="text-[var(--sniptale-color-warning)]"
              />
            ) : (
              <CircleAlert size={16} aria-hidden className="text-[var(--sniptale-color-danger)]" />
            )}
            {new Set(state.issues.map((issue) => issue.id)).size}
          </ContentToolbarButton>
        )}
      </div>
      {toast && (
        <div data-ui="gallery.videoReview.feedback" className="review-feedback-bottom">
          <ProductToast
            key={toast.revision}
            tone={toast.tone}
            message={toast.message}
            duration={toast.tone === 'warning' ? 5000 : 3000}
            onClose={expire}
          />
        </div>
      )}
    </>
  );
}

type IssueProps = {
  id: string;
  tone: 'error' | 'warning';
  priority?: 'save';
  children: ReactNode;
  actions?: ReactNode;
  dataUi?: string;
  dismissUi?: string;
  onDismiss?: () => void;
};

/** The source keeps its own recovery commands and React context when placed over the preview. */
export function ReviewIssue(props: IssueProps) {
  const display = useContext(Display);
  const dispatch = useContext(Events);
  const source = useId();
  const { id, tone, priority } = props;
  useLayoutEffect(() => {
    if (!dispatch) return;
    dispatch({
      type: 'show',
      issue: { source, id, priority: priority === 'save' ? 3 : tone === 'error' ? 2 : 1 },
    });
    return () => dispatch({ type: 'resolve', source });
  }, [dispatch, id, priority, source, tone]);
  if (!display) return <IssuePanel {...props} />;
  const { state, target } = display;
  if (
    !target ||
    state.active !== id ||
    state.issues.find((item) => item.id === id)?.source !== source
  )
    return null;
  return createPortal(<IssuePanel {...props} />, target);
}

function IssuePanel(props: IssueProps) {
  const display = useContext(Display);
  const dispatch = useContext(Events);
  const ids = [...new Set(display?.state.issues.map((item) => item.id))];
  const index = ids.indexOf(props.id);
  const focusNext = display?.focusNext;
  const prior = useRef<HTMLElement | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && isUsableFocusTarget(active, panel.current))
      prior.current = active;
    if (focusNext?.current) {
      focusNext.current = false;
      panel.current
        ?.querySelector<HTMLButtonElement>('button:not(:disabled)')
        ?.focus({ preventScroll: true });
    }
  }, [focusNext]);
  const dismiss = () => {
    const notice = panel.current;
    if (notice?.contains(document.activeElement)) {
      const destination = isUsableFocusTarget(prior.current, notice)
        ? prior.current
        : findPreviewFallbackFocus(notice);
      destination?.focus({ preventScroll: true });
    }
    if (props.onDismiss) props.onDismiss();
    else dispatch?.({ type: 'collapse', id: props.id });
  };
  const Icon = props.tone === 'error' ? CircleAlert : TriangleAlert;
  const label = translate('gallery.videoReview.dismissFeedback', display?.locale);
  return (
    <div
      ref={panel}
      role={props.tone === 'error' ? 'alert' : 'status'}
      data-ui={props.dataUi ?? 'gallery.videoReview.issue'}
      data-tone={props.tone}
      data-review-issue={props.id}
      className="review-feedback-issue"
      onFocus={(event) => {
        const from = event.relatedTarget;
        if (from instanceof HTMLElement && isUsableFocusTarget(from, panel.current))
          prior.current = from;
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape') {
          event.preventDefault();
          dismiss();
        }
      }}
    >
      <Icon size={18} aria-hidden />
      <div className="review-feedback-content">
        <div className="review-feedback-message">{props.children}</div>
        {props.actions && <div className="review-feedback-actions">{props.actions}</div>}
      </div>
      {ids.length > 1 && (
        <ContentToolbarButton
          tone="utility"
          size="compact"
          data-local-space-activation="true"
          aria-label={translate('gallery.videoReview.nextIssue', display?.locale)}
          title={translate('gallery.videoReview.nextIssue', display?.locale)}
          onClick={() => {
            if (focusNext) focusNext.current = true;
            dispatch?.({ type: 'select', id: ids[(index + 1) % ids.length]! });
          }}
        >
          {index + 1}/{ids.length}
          <ChevronRight size={14} aria-hidden />
        </ContentToolbarButton>
      )}
      {(props.onDismiss || dispatch) && (
        <ContentToolbarButton
          {...(props.dismissUi && { dataUi: props.dismissUi })}
          data-local-space-activation="true"
          type="button"
          tone="utility"
          size="compact"
          aria-label={label}
          title={label}
          onClick={dismiss}
        >
          <X size={16} aria-hidden />
        </ContentToolbarButton>
      )}
    </div>
  );
}

export function ReviewHistoryIssue({ retry }: { retry: (() => void) | undefined }) {
  return (
    <ReviewIssue
      id="history"
      tone="error"
      dataUi="gallery.videoReview.previewNotices"
      actions={
        retry && <ReviewButton label={translate('gallery.videoReview.retry')} onClick={retry} />
      }
    >
      {translate('gallery.videoReview.recordingHistoryFailed')}
    </ReviewIssue>
  );
}
