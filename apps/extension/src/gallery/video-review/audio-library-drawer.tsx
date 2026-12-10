import { useReviewPresetDrawerGrid } from '../../ui/preset-drawer/grid';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
} from 'react';
import {
  ArrowLeft,
  Check,
  Filter,
  FolderOpen,
  LoaderCircle,
  Music,
  Play,
  Square,
} from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { SegmentedSwitch } from '@sniptale/ui/segmented-switch';
import { SearchField } from '../../ui/compact-inspector-controls';
import { translate, useAppLocale } from '../../platform/i18n';
import { formatDurationLabel } from '../../composition/audio-recording/format';
import { useAudioLibraryState } from '../../composition/audio-library/state';
import type { AudioLibraryPickerProps } from '../../composition/audio-library/picker';
import { ReviewPresetDrawerOverlay } from './preset-drawer';
import '../../ui/preset-drawer/preset-drawer.css';

function activeElementFor(element: HTMLElement | null): Element | null {
  if (!element) return null;
  const root = element.getRootNode();
  return root instanceof ShadowRoot ? root.activeElement : element.ownerDocument.activeElement;
}

/** Callbacks retain ownership of playback, durable insertion, cancellation, and successful closure. */
interface ReviewAudioLibraryDrawerProps extends AudioLibraryPickerProps {
  nested?: boolean;
  restoreOnRemoval?: boolean;
  restoreFocus?: (() => HTMLElement | null) | undefined;
}

/** Gallery-contained audio library and file upload drawer sharing the inspector drawer host. */
export function ReviewAudioLibraryDrawer(props: ReviewAudioLibraryDrawerProps) {
  useAppLocale();
  return (
    <ReviewPresetDrawerOverlay
      nested={props.nested}
      restoreOnRemoval={props.restoreOnRemoval}
      onRelease={props.onClose}
      restoreFocus={props.restoreFocus ?? (() => props.anchor)}
    >
      {({ containerRef, markRestoreFocus, onBlur }) => (
        <ReviewAudioLibraryDrawerContent
          {...props}
          containerRef={containerRef}
          markRestoreFocus={markRestoreFocus}
          onBlur={onBlur}
        />
      )}
    </ReviewPresetDrawerOverlay>
  );
}

function ReviewAudioLibraryDrawerContent(
  props: ReviewAudioLibraryDrawerProps & {
    containerRef: (node: HTMLElement | null) => void;
    markRestoreFocus: () => void;
    onBlur: (event: FocusEvent<HTMLElement>) => void;
  }
) {
  const locale = useAppLocale();
  const titleId = useId();
  const viewsId = useId();
  const state = useAudioLibraryState();
  const searchInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const retryButton = useRef<HTMLButtonElement>(null);
  const pending = useRef(false);
  const mounted = useRef(true);
  const [draft, setDraft] = useState<string | null>(null);
  const [showViews, setShowViews] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [retryingAlert, setRetryingAlert] = useState<string | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useLayoutEffect(() => {
    searchInput.current?.focus({ preventScroll: true });
  }, []);

  const title = props.label ?? translate('gallery.videoReview.musicLibrary');
  const {
    scroll,
    tail,
    total,
    visible,
    hasMore,
    reset: resetList,
    navigate: navigateGrid,
  } = useReviewPresetDrawerGrid(
    state.visible,
    (item) => item.id,
    (item) => !!props.unavailable(item)
  );
  const selectedItem =
    state.status === 'ready'
      ? (state.visible.find((item) => item.id === draft && !props.unavailable(item)) ?? null)
      : null;
  const isBusy = busy !== null;
  const hasSelection = selectedItem !== null;
  const isAdding = isBusy && busy !== 'upload' && busy !== 'retry';

  const requestClose = () => {
    props.markRestoreFocus();
    props.onClose();
  };

  const run = async (id: string, action: () => Promise<void>, retryMessage?: string | null) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(id);
    setFailure(null);
    setRetryingAlert(id === 'retry' ? (retryMessage ?? null) : null);
    props.onStopPreview();
    try {
      await action();
      if (
        id === 'retry' &&
        mounted.current &&
        retryButton.current &&
        activeElementFor(retryButton.current) === retryButton.current
      ) {
        searchInput.current?.focus({ preventScroll: true });
      }
    } catch (cause) {
      if (mounted.current) {
        setFailure(
          props.describeSelectionError?.(cause) ?? translate('gallery.videoReview.musicFailed')
        );
      }
    } finally {
      pending.current = false;
      if (mounted.current) {
        setBusy(null);
        setRetryingAlert(null);
      }
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      event.stopPropagation();
      requestClose();
      return;
    }
    navigateGrid(event, searchInput.current, true);
  };

  const alertMessage = props.error || failure || (busy === 'retry' ? retryingAlert : null);
  let emptyMessage: string | null = null;
  switch (state.emptyReason) {
    case 'library':
      emptyMessage = translate('gallery.videoReview.musicLibraryEmpty');
      break;
    case 'search':
      emptyMessage = translate('gallery.videoReview.musicSearchEmpty');
      break;
    case 'view':
      emptyMessage = translate('gallery.videoReview.musicViewEmpty').replace(
        '{all}',
        translate('gallery.videoReview.musicAll')
      );
      break;
  }
  const uploadLabel = translate(
    busy === 'upload' ? 'gallery.videoReview.musicAdding' : 'gallery.videoReview.musicUpload'
  );
  const addLabel = translate(
    busy !== null && busy !== 'upload'
      ? 'gallery.videoReview.musicAdding'
      : 'gallery.videoReview.musicAdd'
  );

  const addSelectedButton = {
    disabled: !hasSelection,
    'aria-disabled': (hasSelection && isBusy) || undefined,
    'aria-busy': isAdding,
    onClick: () => {
      if (pending.current || isBusy || !selectedItem) return;
      void run(selectedItem.id, () => props.onSelect(selectedItem.id));
    },
  };

  return (
    <section
      ref={props.containerRef}
      className="review-preset-drawer review-audio-library-drawer"
      data-layout="list"
      data-audio=""
      data-audio-library-drawer=""
      aria-labelledby={titleId}
      data-ui="gallery.videoReview.presetDrawer"
      onKeyDown={onKeyDown}
      onBlur={props.onBlur}
    >
      <div className="review-audio-library-surface" data-ui="music.library.drawer">
        <header className="review-preset-header">
          <ContentToolbarButton
            type="button"
            tone="utility"
            size="compact"
            className="review-preset-apply"
            aria-label={translate('gallery.videoReview.musicAdd')}
            title={translate('gallery.videoReview.musicAdd')}
            {...addSelectedButton}
          >
            <ArrowLeft size={16} aria-hidden="true" />
          </ContentToolbarButton>
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="truncate text-sm font-semibold" data-popup-hint={title}>
              {title}
            </h2>
          </div>
          {state.status === 'ready' ? (
            <span className="review-preset-count" aria-live="polite">
              {hasMore
                ? translate('gallery.videoReview.presetDrawerCount')
                    .replace('{visible}', visible.length.toLocaleString(locale))
                    .replace('{total}', total.toLocaleString(locale))
                : total.toLocaleString(locale)}
            </span>
          ) : null}
        </header>

        <div className="review-preset-chrome">
          <div className="review-preset-tools">
            <SearchField
              label={translate('gallery.videoReview.musicSearch')}
              placeholder={translate('gallery.videoReview.musicSearch')}
              disableTextAssistance
              value={state.query}
              inputRef={searchInput}
              inputProps={{
                onCompositionStart: () => state.setComposing(true),
                onCompositionEnd: () => state.setComposing(false),
              }}
              onChange={(value) => {
                state.setQuery(value);
                resetList();
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === 'Enter') {
                  event.preventDefault();
                  state.applyQuery();
                }
              }}
            />
            {state.views.length > 0 ? (
              <button
                type="button"
                className="review-preset-tool"
                aria-label={translate('gallery.videoReview.musicFilter')}
                title={translate('gallery.videoReview.musicFilter')}
                aria-controls={viewsId}
                aria-expanded={showViews}
                data-filtered={state.viewId !== '' || undefined}
                onClick={() => setShowViews((open) => !open)}
              >
                <Filter size={15} aria-hidden="true" />
              </button>
            ) : null}
          </div>
          {state.views.length > 0 ? (
            <div id={viewsId} className="review-preset-categories" hidden={!showViews}>
              <SegmentedSwitch
                activeId={state.viewId}
                onChange={(value) => {
                  state.setViewId(value);
                  resetList();
                }}
                appearance="neutral"
                density="compact"
                wrap
                ariaLabel={translate('gallery.videoReview.musicFilter')}
                options={[
                  { id: '', label: translate('gallery.videoReview.musicAll') },
                  ...state.views.map((view) => ({ id: view.id, label: view.name })),
                ]}
              />
            </div>
          ) : null}
          {alertMessage ? (
            <div role="alert" className="review-audio-library-alert">
              <p>{alertMessage}</p>
              {props.onRetry ? (
                <ContentToolbarButton
                  ref={retryButton}
                  type="button"
                  tone="outline"
                  size="compact"
                  className="shrink-0"
                  aria-disabled={isBusy || undefined}
                  aria-busy={busy === 'retry'}
                  aria-label={translate('gallery.videoReview.musicRetry')}
                  onClick={() => {
                    if (pending.current || isBusy) return;
                    void run('retry', props.onRetry!, alertMessage);
                  }}
                >
                  {translate('gallery.videoReview.musicRetry')}
                </ContentToolbarButton>
              ) : null}
            </div>
          ) : null}
        </div>

        <div
          ref={scroll}
          className="review-preset-scroll"
          aria-busy={busy !== null || state.status === 'loading'}
          data-ui="music.library.list"
        >
          {state.status === 'loading' ? (
            <p className="review-audio-library-empty" role="status">
              {translate('gallery.videoReview.musicLoading')}
            </p>
          ) : null}
          {state.status === 'failed' ? (
            <div role="alert" className="review-audio-library-alert">
              <p>{translate('gallery.videoReview.musicListFailed')}</p>
              <ContentToolbarButton
                type="button"
                tone="outline"
                size="compact"
                className="shrink-0"
                onClick={(event) => {
                  if (activeElementFor(event.currentTarget) === event.currentTarget) {
                    searchInput.current?.focus({ preventScroll: true });
                  }
                  state.retry();
                }}
              >
                {translate('gallery.videoReview.musicRetry')}
              </ContentToolbarButton>
            </div>
          ) : null}
          {emptyMessage ? <p className="review-audio-library-empty">{emptyMessage}</p> : null}
          {state.status === 'ready' && visible.length > 0 ? (
            <div
              className="review-preset-grid"
              role="list"
              aria-label={translate('gallery.videoReview.musicAll')}
            >
              {visible.map((item) => {
                const reason = props.unavailable(item);
                const playing = props.playingId === item.id;
                const loading = props.loadingId === item.id;
                const selected = draft === item.id;
                const listenLabel = translate(
                  playing ? 'gallery.videoReview.musicStop' : 'gallery.videoReview.musicPlay'
                );
                const durationLabel = loading
                  ? translate('gallery.videoReview.musicLoading')
                  : item.duration !== null && Number.isFinite(item.duration)
                    ? formatDurationLabel(item.duration)
                    : translate('gallery.videoReview.musicDurationUnknown');
                return (
                  <div key={item.id} className="review-preset-item" role="listitem">
                    <button
                      type="button"
                      className="review-preset-card review-audio-library-card"
                      data-preset-value={item.id}
                      data-popup-hint={item.filename}
                      aria-pressed={selected}
                      disabled={!!reason}
                      aria-disabled={(!reason && isBusy) || undefined}
                      aria-busy={busy === item.id || undefined}
                      onClick={() => {
                        if (pending.current || isBusy || reason) return;
                        setDraft(item.id);
                      }}
                      onDoubleClick={() => {
                        if (pending.current || isBusy || reason) return;
                        void run(item.id, () => props.onSelect(item.id));
                      }}
                      onKeyDown={(event) => {
                        if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                        event.preventDefault();
                        if (pending.current || isBusy || reason) return;
                        void run(item.id, () => props.onSelect(item.id));
                      }}
                    >
                      <Music className="review-preset-audio-icon" size={16} aria-hidden="true" />
                      <span className="review-audio-library-card-copy">
                        <span className="review-preset-card-label" title={item.filename}>
                          {item.filename}
                        </span>
                        <span className="review-audio-library-card-meta">
                          <span>{durationLabel}</span>
                          {reason ? (
                            <span className="review-audio-library-card-reason"> · {reason}</span>
                          ) : null}
                        </span>
                      </span>
                      {selected ? (
                        <span className="review-preset-check">
                          <Check size={12} aria-hidden="true" />
                        </span>
                      ) : null}
                    </button>
                    <button
                      type="button"
                      className="review-preset-listen review-audio-library-listen"
                      aria-label={`${listenLabel}: ${item.filename}`}
                      title={`${listenLabel}: ${item.filename}`}
                      disabled={!!reason}
                      aria-disabled={(!reason && (loading || isBusy)) || undefined}
                      aria-busy={loading}
                      data-audio-preview={playing ? 'playing' : loading ? 'loading' : undefined}
                      onClick={() => {
                        if (loading || pending.current || isBusy || reason) return;
                        if (playing) {
                          props.onStopPreview();
                        } else {
                          setFailure(null);
                          void props.onPreview(item.id).catch(() => {
                            if (mounted.current) {
                              setFailure(translate('gallery.videoReview.musicFailed'));
                            }
                          });
                        }
                      }}
                    >
                      {loading ? (
                        <LoaderCircle
                          className="review-preset-audio-loading"
                          size={13}
                          aria-hidden="true"
                        />
                      ) : playing ? (
                        <Square size={12} aria-hidden="true" />
                      ) : (
                        <Play size={13} aria-hidden="true" />
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          ) : null}
          {hasMore ? <div ref={tail} className="review-preset-tail" aria-hidden="true" /> : null}
        </div>

        <footer className="review-preset-footer">
          <input
            ref={fileInput}
            type="file"
            accept="audio/*"
            className="hidden"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (!file || pending.current || isBusy) return;
              void run('upload', () => props.onUpload(file));
            }}
          />
          <button
            type="button"
            className="review-preset-audio-reference"
            aria-label={translate('gallery.videoReview.musicUpload')}
            title={translate('gallery.videoReview.musicUpload')}
            data-popup-hint={uploadLabel}
            aria-disabled={isBusy || undefined}
            aria-busy={busy === 'upload'}
            onClick={() => {
              if (pending.current || isBusy) return;
              fileInput.current?.click();
            }}
          >
            <FolderOpen size={14} aria-hidden="true" />
            <span className="review-preset-audio-reference-label">{uploadLabel}</span>
          </button>
          <button type="button" onClick={requestClose}>
            {translate('common.actions.cancel')}
          </button>
          <button type="button" className="review-preset-footer-apply" {...addSelectedButton}>
            {addLabel}
          </button>
        </footer>
      </div>
    </section>
  );
}
