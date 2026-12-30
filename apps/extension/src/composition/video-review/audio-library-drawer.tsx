import { EditorBackButton } from '@sniptale/ui/editor-chrome';
import { useReviewPresetDrawerGrid } from '../../ui/preset-drawer/grid';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type FocusEvent,
  type KeyboardEvent,
} from 'react';
import { Check, FolderOpen, LoaderCircle, Music, Play, Square, X } from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { MediaSearchTools, useMediaBrowser } from './media-browser';
import './sequence-library.css';
import { SearchField } from '../../ui/compact-inspector-controls';
import { formatDateTime, translate, useAppLocale } from '../../platform/i18n';
import { formatDurationLabel } from '../audio-recording/format';
import { useAudioLibraryState } from '../audio-library/state';
import { needsPickerPreparation } from '../library-preview/catalog';
import { PickerDirectories, PickerResultPath } from '../../ui/library-folders';
import type { AudioLibraryPickerProps } from '../audio-library/picker';
import { ReviewButton } from './controls';
import { PresetDrawerHeaderActions, ReviewPresetDrawerOverlay } from './preset-drawer';
import {
  clearInternalDrag,
  dispatchTimelineDrop,
  startInternalDrag,
  type BatchSourceInput,
} from './batch-import';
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
  lane?: 'music' | 'voiceover' | undefined;
  restoreOnRemoval?: boolean;
  restoreFocus?: (() => HTMLElement | null) | undefined;
  getPreviewAudio?: (() => HTMLAudioElement | null) | undefined;
  onSelectMultiple?: ((ids: string[]) => Promise<void>) | undefined;
  onUploadMultiple?: ((files: File[]) => Promise<void>) | undefined;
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
  const selectionId = useId();

  const state = useAudioLibraryState(props.nested ? 'video-voice' : 'video-audio');
  const searchInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const retryButton = useRef<HTMLButtonElement>(null);
  const pending = useRef(false);
  const mounted = useRef(true);

  const [selectedIds, setSelectedIds] = useState<readonly string[]>([]);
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
    (item) => !!item.remote?.conflict || !!props.unavailable(item)
  );
  const activeSelectedIds =
    state.status === 'ready'
      ? selectedIds.filter((id) => {
          const found = browser.rows.find((item) => item.id === id);
          return !!found && !found.remote?.conflict && !props.unavailable(found);
        })
      : [];
  const activePreviewId = props.playingId ?? props.loadingId;
  // Filtering changes the list, not the current audition.
  const activePreviewItem = activePreviewId
    ? state.items.find((item) => (item.folderItem?.id ?? item.id) === activePreviewId)
    : undefined;
  const isBusy = busy !== null;
  const hasSelection = activeSelectedIds.length > 0;
  const isAdding = isBusy && busy !== 'upload' && busy !== 'retry';

  const toAudioBatchItem = (item: (typeof visible)[number]): BatchSourceInput => ({
    kind: 'library',
    mediaId: item.id,
    ...(needsPickerPreparation(item) && { choice: item }),
    mediaKind: 'audio',
    filename: item.filename,
    duration: item.duration ?? null,
  });

  const handleUploadFiles = (files: File[]) => {
    if (!files.length || pending.current || isBusy) return;
    if (props.nested && files.length > 1) {
      setFailure(translate('gallery.videoReview.singleAudioOnly'));
      return;
    }
    if (files.length === 1) {
      void run('upload', () => props.onUpload(files[0]!));
      return;
    }
    if (props.onUploadMultiple) {
      void run('upload', () => props.onUploadMultiple!(files));
      return;
    }
    const dispatched = dispatchTimelineDrop({
      kind: 'files',
      files,
      audioLane: props.lane ?? 'music',
    });
    if (dispatched) {
      props.onClose();
      return;
    }
    void run('upload', async () => {
      for (const file of files) await props.onUpload(file);
    });
  };

  const stopMiniPlayer = () => {
    props.onStopPreview();
    const origin = Array.from(
      scroll.current?.querySelectorAll<HTMLButtonElement>('[data-audio-listen-id]') ?? []
    ).find(
      (button) => button.dataset['audioListenId'] === activePreviewItem?.id && !button.disabled
    );
    const target = origin ?? searchInput.current;
    target?.focus({ preventScroll: true });
  };

  const requestClose = () => {
    state.cancel();
    props.markRestoreFocus();
    props.onClose();
  };

  const run = async (id: string, action: () => Promise<void>, retryMessage?: string | null) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(id);
    setFailure(null);
    setRetryingAlert(id === 'retry' ? (retryMessage ?? null) : null);
    state.cancel();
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
  const partial = state.status === 'ready' && activeSelectedIds.length < selectedIds.length;
  const count = activeSelectedIds.length.toLocaleString(locale);
  const addLabel =
    busy !== null && busy !== 'upload'
      ? translate('gallery.videoReview.musicAdding')
      : partial
        ? translate('gallery.videoReview.musicAddPartial')
            .replace('{count}', count)
            .replace('{total}', selectedIds.length.toLocaleString(locale))
        : translate('gallery.videoReview.musicAdd');
  const selectionNotice = partial
    ? translate('gallery.videoReview.musicSelectionSkipped')
    : activeSelectedIds.length > 1
      ? translate('gallery.videoReview.batchSelectedCount').replace('{count}', count)
      : null;

  const addSelectedButton = {
    disabled: !hasSelection,
    'aria-disabled': (hasSelection && isBusy) || undefined,
    'aria-busy': isAdding,
    onClick: () => {
      if (pending.current || isBusy) return;
      if (activeSelectedIds.length > 1) {
        if (props.onSelectMultiple) {
          void run('multi-select', () =>
            state.withSelection(activeSelectedIds, props.onSelectMultiple!)
          );
          return;
        }
        const items = activeSelectedIds
          .map((id) => browser.rows.find((item) => item.id === id))
          .filter((item): item is NonNullable<typeof item> => !!item)
          .map(toAudioBatchItem);
        if (
          items.length > 0 &&
          dispatchTimelineDrop({ kind: 'inspector', items, audioLane: props.lane ?? 'music' })
        ) {
          props.onClose();
          return;
        }
        void run('multi-select', () =>
          state.withSelection(activeSelectedIds, async (ids) => {
            for (const id of ids) await props.onSelect(id);
          })
        );
        return;
      }
      const targetId = activeSelectedIds[0];
      if (!targetId) return;
      void run(targetId, () => state.withAudio(targetId, props.onSelect));
    },
  };

  const hasFilePayload = (event: DragEvent<HTMLElement>) =>
    event.dataTransfer.files.length > 0 || Array.from(event.dataTransfer.types).includes('Files');

  return (
    <section
      ref={props.containerRef}
      data-review-drop-scope=""
      className="review-preset-drawer review-audio-library-drawer"
      data-layout="list"
      data-audio=""
      data-audio-library-drawer=""
      aria-labelledby={titleId}
      data-ui="gallery.videoReview.presetDrawer"
      onKeyDown={onKeyDown}
      onBlur={props.onBlur}
      onDragOver={(event) => {
        if (!hasFilePayload(event)) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = isBusy ? 'none' : 'copy';
      }}
      onDrop={(event) => {
        if (!hasFilePayload(event)) return;
        event.preventDefault();
        event.stopPropagation();
        handleUploadFiles(Array.from(event.dataTransfer.files));
      }}
    >
      <div className="review-audio-library-surface" data-ui="music.library.drawer">
        <header className="review-preset-header">
          <EditorBackButton
            className="review-preset-back review-preset-apply"
            label={translate('gallery.videoReview.startBack')}
            onBack={requestClose}
          />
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
            viewId={state.folders.enabled ? '' : state.viewId}
            navigation={state.folders}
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
          {state.status === 'ready' && (
            <PickerDirectories navigation={state.folders} empty={!visible.length} />
          )}
          {emptyMessage && !state.folders.directories.length ? (
            <p className="review-audio-library-empty">{emptyMessage}</p>
          ) : null}
          {state.status === 'ready' && visible.length > 0 ? (
            <div
              className="review-preset-grid"
              role="list"
              aria-label={translate('gallery.videoReview.musicAll')}
            >
              {visible.map((item) => {
                const reason = item.remote?.conflict
                  ? translate('shared.libraryPicker.conflict')
                  : props.unavailable(item);
                const playing = props.playingId === (item.folderItem?.id ?? item.id);
                const loading = props.loadingId === (item.folderItem?.id ?? item.id);
                const selected = selectedIds.includes(item.id);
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
                      draggable={!props.nested && !reason && !isBusy}
                      className="review-preset-card review-audio-library-card"
                      data-preset-value={item.id}
                      data-popup-hint={reason ? item.filename + ' · ' + reason : item.filename}
                      aria-pressed={selected}
                      disabled={!!reason}
                      aria-disabled={(!reason && isBusy) || undefined}
                      aria-busy={busy === item.id || undefined}
                      onDragStart={(event) => {
                        if (props.nested || reason || isBusy) return;
                        const dragItems =
                          selectedIds.includes(item.id) && activeSelectedIds.length > 0
                            ? activeSelectedIds
                                .map((id) => browser.rows.find((row) => row.id === id))
                                .filter((row): row is NonNullable<typeof row> => !!row)
                                .map(toAudioBatchItem)
                            : [toAudioBatchItem(item)];
                        startInternalDrag({
                          kind: 'inspector-media',
                          items: dragItems,
                          label:
                            dragItems.length === 1
                              ? item.filename
                              : translate('gallery.videoReview.batchSelectedCount').replace(
                                  '{count}',
                                  String(dragItems.length)
                                ),
                        });
                        event.dataTransfer.effectAllowed = 'copy';
                        event.dataTransfer.setData('text/plain', item.filename);
                      }}
                      onDragEnd={() => clearInternalDrag()}
                      onClick={(event) => {
                        if (pending.current || isBusy || reason) return;
                        if (!props.nested && (event.ctrlKey || event.metaKey)) {
                          setSelectedIds((current) =>
                            current.includes(item.id)
                              ? current.filter((id) => id !== item.id)
                              : [...current, item.id]
                          );
                        } else setSelectedIds([item.id]);
                      }}
                      onDoubleClick={() => {
                        if (pending.current || isBusy || reason) return;
                        void run(item.id, () => state.withAudio(item.id, props.onSelect));
                      }}
                      onKeyDown={(event) => {
                        if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                        event.preventDefault();
                        if (pending.current || isBusy || reason) return;
                        void run(item.id, () => state.withAudio(item.id, props.onSelect));
                      }}
                    >
                      <Music className="review-preset-audio-icon" size={16} aria-hidden="true" />
                      <span className="review-audio-library-card-copy">
                        <span className="review-preset-card-label" title={item.filename}>
                          {item.filename}
                        </span>
                        <span className="review-audio-library-card-meta">
                          {reason ? (
                            <span className="review-audio-library-card-reason">{reason}</span>
                          ) : (
                            <>
                              {durationLabel}
                              {item.duration !== null && Number.isFinite(item.duration)
                                ? ' · ' +
                                  formatDateTime(item.createdAt, { dateStyle: 'short' }, locale)
                                : null}
                            </>
                          )}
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
                          void state.withAudio(item.id, props.onPreview).catch(() => {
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
                    <PickerResultPath item={item} navigation={state.folders} />
                  </div>
                );
              })}
            </div>
          ) : null}
          {hasMore ? <div ref={tail} className="review-preset-tail" aria-hidden="true" /> : null}
        </div>

        {activePreviewItem ? (
          <AudioLibraryMiniPlayer
            trackId={activePreviewItem.folderItem?.id ?? activePreviewItem.id}
            filename={activePreviewItem.filename}
            duration={activePreviewItem.duration}
            playing={props.playingId === activePreviewId}
            loading={props.loadingId === activePreviewId}
            busy={isBusy}
            getPreviewAudio={props.getPreviewAudio}
            onToggle={() => {
              if (props.playingId === activePreviewId) {
                stopMiniPlayer();
              } else {
                setFailure(null);
                void state.withAudio(activePreviewItem.id, props.onPreview).catch(() => {
                  if (mounted.current) {
                    setFailure(translate('gallery.videoReview.musicFailed'));
                  }
                });
              }
            }}
            onClose={stopMiniPlayer}
          />
        ) : null}

        {selectionNotice && (
          <div className="review-preset-notice flex items-center justify-between gap-2 text-xs">
            <span id={selectionId} role="status">
              {selectionNotice}
            </span>
            <ContentToolbarButton
              type="button"
              tone="outline"
              size="compact"
              className="shrink-0"
              disabled={isBusy}
              onClick={() => {
                setSelectedIds([]);
                searchInput.current?.focus({ preventScroll: true });
              }}
            >
              {translate('gallery.videoReview.batchClearSelection')}
            </ContentToolbarButton>
          </div>
        )}
        <footer className="review-preset-footer">
          <input
            ref={fileInput}
            type="file"
            accept="audio/*"
            multiple={!props.nested}
            className="hidden"
            onChange={(event) => {
              const files = Array.from(event.currentTarget.files ?? []);
              event.currentTarget.value = '';
              handleUploadFiles(files);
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
            aria-describedby={selectionNotice ? selectionId : undefined}
            className="review-preset-footer-apply"
            {...addSelectedButton}
          />
        </footer>
      </div>
    </section>
  );
}
