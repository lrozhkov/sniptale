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
import { ArrowLeft, Check, FolderOpen, LoaderCircle, Music, Play, Square, X } from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { MediaSearchTools, useMediaBrowser } from './media-browser';
import './sequence-library.css';
import { SearchField } from '../../ui/compact-inspector-controls';
import { formatDateTime, translate, useAppLocale } from '../../platform/i18n';
import { formatDurationLabel } from '../audio-recording/format';
import { useAudioLibraryState } from '../audio-library/state';
import type { AudioLibraryPickerProps } from '../audio-library/picker';
import { ReviewButton } from './controls';
import { PresetDrawerHeaderActions, ReviewPresetDrawerOverlay } from './preset-drawer';
import '../../ui/preset-drawer/preset-drawer.css';

function activeElementFor(element: HTMLElement | null): Element | null {
  if (!element) return null;
  const root = element.getRootNode();
  return root instanceof ShadowRoot ? root.activeElement : element.ownerDocument.activeElement;
}

function formatMiniPlayerTime(seconds: number, total: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  if (total > 0 && total < 1) return safe.toFixed(2);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

type MiniPlayerPlayback = {
  available: boolean;
  currentTime: number;
  duration: number | null;
};

const UNAVAILABLE_PLAYBACK: MiniPlayerPlayback = {
  available: false,
  currentTime: 0,
  duration: null,
};

function readAudioPlayback(audio: HTMLAudioElement): MiniPlayerPlayback {
  return {
    available: true,
    currentTime:
      Number.isFinite(audio.currentTime) && audio.currentTime >= 0 ? audio.currentTime : 0,
    duration: Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : null,
  };
}

function AudioLibraryMiniPlayer(props: {
  trackId: string;
  filename: string;
  duration: number | null;
  playing: boolean;
  loading: boolean;
  busy: boolean;
  getPreviewAudio?: (() => HTMLAudioElement | null) | undefined;
  onToggle(): void;
  onClose(): void;
}) {
  const [playback, setPlayback] = useState<MiniPlayerPlayback>(UNAVAILABLE_PLAYBACK);

  const { getPreviewAudio, playing, trackId } = props;
  useEffect(() => {
    if (!playing) {
      setPlayback(UNAVAILABLE_PLAYBACK);
      return;
    }
    const audio = getPreviewAudio?.() ?? null;
    if (!audio) {
      setPlayback(UNAVAILABLE_PLAYBACK);
      return;
    }
    const sync = () => {
      const next = readAudioPlayback(audio);
      setPlayback((current) =>
        current.available &&
        current.currentTime === next.currentTime &&
        current.duration === next.duration
          ? current
          : next
      );
    };
    sync();
    audio.addEventListener('timeupdate', sync);
    audio.addEventListener('durationchange', sync);
    return () => {
      audio.removeEventListener('timeupdate', sync);
      audio.removeEventListener('durationchange', sync);
    };
  }, [trackId, playing, getPreviewAudio]);

  const fallbackTotal =
    props.duration !== null && Number.isFinite(props.duration) && props.duration > 0
      ? props.duration
      : 0;
  const total = playback.duration ?? fallbackTotal;
  const elapsed = total > 0 ? Math.min(total, playback.currentTime) : playback.currentTime;
  const progressPct = total > 0 ? Math.max(0, Math.min(100, (elapsed / total) * 100)) : 0;
  const timeText = props.loading
    ? translate('gallery.videoReview.musicLoading')
    : playback.available
      ? total > 0
        ? `${formatMiniPlayerTime(elapsed, total)} / ${formatMiniPlayerTime(total, total)}`
        : formatMiniPlayerTime(elapsed, 0)
      : null;
  const toggleLabel = translate(
    props.playing ? 'gallery.videoReview.musicStop' : 'gallery.videoReview.musicPlay'
  );

  return (
    <div
      role="group"
      aria-label={translate('gallery.videoReview.musicPlay')}
      data-ui="music.library.miniPlayer"
      className={
        'mx-2 mb-1.5 grid flex-none grid-cols-[auto_minmax(0,1fr)_auto] items-center ' +
        'gap-2 rounded-[var(--sniptale-editor-radius,6px)] ' +
        'bg-[var(--sniptale-color-field)] px-1.5 py-1.5'
      }
    >
      <ReviewButton
        label={toggleLabel}
        title={toggleLabel}
        className={
          '!h-[28px] !min-h-[28px] !w-[28px] !px-[0px] flex-none ' +
          '!text-[var(--sniptale-color-accent)] ' +
          'enabled:hover:!bg-[var(--sniptale-color-surface-hover)] ' +
          'enabled:hover:!text-[var(--sniptale-color-accent)]'
        }
        aria-disabled={props.loading || props.busy || undefined}
        aria-busy={props.loading}
        onClick={() => {
          if (props.loading || props.busy) return;
          props.onToggle();
        }}
      >
        {props.loading ? (
          <LoaderCircle className="review-preset-audio-loading" size={14} aria-hidden="true" />
        ) : props.playing ? (
          <Square size={12} aria-hidden="true" />
        ) : (
          <Play size={14} aria-hidden="true" />
        )}
      </ReviewButton>
      <div className="min-w-0 space-y-1.5">
        <div className="flex items-baseline justify-between gap-2 text-xs leading-4">
          <span className="truncate font-medium text-[var(--sniptale-color-text-primary)]">
            {props.filename}
          </span>
          {timeText ? (
            <span className="shrink-0 text-[11px] tabular-nums text-[var(--sniptale-color-text-secondary)]">
              {timeText}
            </span>
          ) : null}
        </div>
        {props.loading || playback.available ? (
          <div
            aria-hidden="true"
            className="h-[3px] w-full overflow-hidden rounded-full bg-[var(--sniptale-color-border-soft)]"
          >
            <div
              className={
                'h-full rounded-full bg-[var(--sniptale-color-accent)] transition-[width] ' +
                'duration-75 motion-reduce:transition-none'
              }
              style={{ width: `${props.loading ? 25 : progressPct}%` }}
            />
          </div>
        ) : null}
      </div>
      <ReviewButton
        label={translate('common.actions.close')}
        title={translate('common.actions.close')}
        className={
          '!h-[28px] !min-h-[28px] !w-[28px] !px-[0px] flex-none ' +
          '!text-[var(--sniptale-color-text-secondary)] ' +
          'enabled:hover:!bg-[var(--sniptale-color-surface-hover)] ' +
          'enabled:hover:!text-[var(--sniptale-color-text-primary)]'
        }
        onClick={props.onClose}
      >
        <X size={14} aria-hidden="true" />
      </ReviewButton>
    </div>
  );
}

/** Callbacks retain ownership of playback, durable insertion, cancellation, and successful closure. */
interface ReviewAudioLibraryDrawerProps extends AudioLibraryPickerProps {
  nested?: boolean;
  restoreOnRemoval?: boolean;
  restoreFocus?: (() => HTMLElement | null) | undefined;
  getPreviewAudio?: (() => HTMLAudioElement | null) | undefined;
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

  const state = useAudioLibraryState();
  const searchInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const retryButton = useRef<HTMLButtonElement>(null);
  const pending = useRef(false);
  const mounted = useRef(true);
  const [draft, setDraft] = useState<string | null>(null);
  const browser = useMediaBrowser(state.visible, (item) => item, true);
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
    browser.rows,
    (item) => item.id,
    (item) => !!props.unavailable(item)
  );
  const selectedItem =
    state.status === 'ready'
      ? (browser.rows.find((item) => item.id === draft && !props.unavailable(item)) ?? null)
      : null;
  const activePreviewId = props.playingId ?? props.loadingId;
  // Filtering changes the list, not the current audition.
  const activePreviewItem = activePreviewId
    ? state.items.find((item) => item.id === activePreviewId)
    : undefined;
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
    case null:
      break;
  }
  if (!emptyMessage && state.status === 'ready' && !browser.rows.length)
    emptyMessage = translate('gallery.app.facetNoMatches');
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
            aria-label={translate('gallery.videoReview.startBack')}
            title={translate('gallery.videoReview.startBack')}
            onClick={requestClose}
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
          <PresetDrawerHeaderActions />
        </header>

        <div className="review-preset-chrome">
          <MediaSearchTools
            controls={browser.controls}
            resetScroll={resetList}
            viewId={state.viewId}
            onViewChange={state.setViewId}
            options={[
              { value: '', label: translate('gallery.videoReview.musicAll') },
              ...state.views.map((view) => ({ value: view.id, label: view.name })),
            ]}
          >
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
          </MediaSearchTools>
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
                          <span>
                            {durationLabel} ·{' '}
                            {formatDateTime(item.createdAt, { dateStyle: 'short' }, locale)}
                          </span>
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
                    <ReviewButton
                      label={`${listenLabel}: ${item.filename}`}
                      title={`${listenLabel}: ${item.filename}`}
                      className={[
                        'review-preset-listen review-audio-library-listen !h-[28px] !min-h-[28px]',
                        '!px-[0px] [--sniptale-command-resting-translate:0_-50%]',
                        playing
                          ? '!bg-[var(--sniptale-color-accent-soft)] !text-[var(--sniptale-color-accent)]'
                          : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      data-audio-listen-id={item.id}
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
                    </ReviewButton>
                  </div>
                );
              })}
            </div>
          ) : null}
          {hasMore ? <div ref={tail} className="review-preset-tail" aria-hidden="true" /> : null}
        </div>

        {activePreviewItem ? (
          <AudioLibraryMiniPlayer
            trackId={activePreviewItem.id}
            filename={activePreviewItem.filename}
            duration={activePreviewItem.duration}
            playing={props.playingId === activePreviewItem.id}
            loading={props.loadingId === activePreviewItem.id}
            busy={isBusy}
            getPreviewAudio={props.getPreviewAudio}
            onToggle={() => {
              if (props.playingId === activePreviewItem.id) {
                props.onStopPreview();
              } else {
                setFailure(null);
                void props.onPreview(activePreviewItem.id).catch(() => {
                  if (mounted.current) {
                    setFailure(translate('gallery.videoReview.musicFailed'));
                  }
                });
              }
            }}
            onClose={() => {
              const targetId = activePreviewItem.id;
              props.onStopPreview();
              const origin = Array.from(
                scroll.current?.querySelectorAll<HTMLButtonElement>('[data-audio-listen-id]') ?? []
              ).find((button) => button.dataset['audioListenId'] === targetId);
              origin?.focus({ preventScroll: true });
            }}
          />
        ) : null}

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
          <ReviewButton
            label={translate('gallery.videoReview.musicUpload')}
            className="review-preset-audio-reference !h-auto [&_svg]:shrink-0"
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
          </ReviewButton>
          <ReviewButton label={translate('common.actions.cancel')} onClick={requestClose} />
          <ReviewButton
            primary
            label={addLabel}
            className="review-preset-footer-apply"
            {...addSelectedButton}
          />
        </footer>
      </div>
    </section>
  );
}
