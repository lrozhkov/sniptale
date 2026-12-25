import { GuideVideoActionNavigation, GuideVideoActionOverlay } from './video-action-navigation';
import type { GuideVideoAction } from '@sniptale/runtime-contracts/scenario/types/guide';
import { GUIDE_LIMITS } from '@sniptale/runtime-contracts/scenario/types/guide';
import { Film, Keyboard, MousePointer2, X } from 'lucide-react';
import { guideVideoActionAt } from './runtime/video-actions';
import { LibraryMediaPlayer } from '../../composition/library-preview/player';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { GuideVoiceField } from './voice-field';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import type { Translate } from '../../platform/i18n';
import { useVideoFrames, type VideoResourcesProps } from './video-frame-state';
import './video-frame-resources.css';

function formatFrameTime(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds >= 0 ? seconds : 0;
  const minutes = Math.floor(safe / 60);
  const remainder = (safe % 60).toFixed(2).padStart(5, '0');
  return `${minutes}:${remainder}`;
}

/** Reuses library playback; the scenario-owned footer remains inside its fullscreen root. */
export function GuideVideoFrameResources(props: VideoResourcesProps) {
  const { t, onPendingChange } = props;
  const state = useVideoFrames(props);
  useLayoutEffect(() => {
    if (!state.pending) return;
    onPendingChange?.(true);
    return () => onPendingChange?.(false);
  }, [state.pending, onPendingChange]);
  useLayoutEffect(() => {
    if (!state.pending) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || document.fullscreenElement) return;
      event.stopPropagation();
      event.preventDefault();
      state.cancel();
    };
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, [state]);
  const [hoveredAction, setHoveredAction] = useState<GuideVideoAction | null>(null);
  const feedback = <VideoFrameFeedback state={state} t={t} disabled={props.disabled} />;
  const selectedTimes = state.multiEnabled ? state.selected.map((item) => item.timeSeconds) : [];
  return (
    <div className="guide-video-preview">
      {state.source ? (
        <LibraryMediaPlayer
          transportLocked={state.pending}
          key={state.source.url}
          videoRef={state.video}
          src={state.source.url}
          filename={state.source.filename}
          onReadyChange={state.onReadyChange}
          footer={
            <VideoStepComposer key={props.mediaId} state={state} {...props}>
              {feedback}
            </VideoStepComposer>
          }
          renderTimeline={(playback) => (
            <GuideVideoActionNavigation
              playback={playback}
              actions={state.source?.actions ?? []}
              onHover={setHoveredAction}
              {...(state.multiEnabled
                ? {
                    selectedTimes,
                    onToggleTime: (time: number) => state.toggleTime(time, false),
                    onSelectAllActions: state.selectActionTimes,
                    selectionDisabled: props.disabled || state.pending,
                  }
                : {})}
              t={t}
            />
          )}
          renderOverlay={(playback) => (
            <GuideVideoActionOverlay
              playback={playback}
              action={
                guideVideoActionAt(hoveredAction ? [hoveredAction] : [], playback.media.time) ??
                guideVideoActionAt(state.source?.actions ?? [], playback.media.time)
              }
            />
          )}
        >
          <span role="status">{t('scenario.editor.loading')}</span>
        </LibraryMediaPlayer>
      ) : (
        <>
          <p>{t('scenario.editor.guideChooseVideoHint')}</p>
          {feedback}
        </>
      )}
    </div>
  );
}

type FrameState = ReturnType<typeof useVideoFrames>;

/** One draft can be captured with a frame, accumulated as a batch, or submitted as an asset-free Guide step. */
function VideoStepComposer(
  props: VideoResourcesProps & { state: FrameState; children: ReactNode }
) {
  const { state, t } = props;
  const [draftMode, setMode] = useState<'frame' | 'text' | null>(null);
  const [textResult, setTextResult] = useState<'added' | 'failed' | null>(null);
  const active = useRef(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const locked = props.disabled || state.pending;
  const metadata =
    !props.target || props.target.kind === 'steps' || props.target.kind === 'tour-slides';
  const textAllowed =
    Boolean(props.onAddTextStep) && (!props.target || props.target.kind === 'steps');
  const hasBatch = state.multiEnabled && state.selected.length > 0;
  useLayoutEffect(() => {
    if (!hasBatch) return;
    active.current = false;
    trigger.current = null;
    setMode(null);
  }, [hasBatch]);
  const mode = metadata && !hasBatch && (draftMode !== 'text' || textAllowed) ? draftMode : null;
  const close = () => {
    active.current = false;
    setMode(null);
    trigger.current?.focus({ preventScroll: true });
  };
  const open = (next: 'frame' | 'text', button: HTMLButtonElement) => {
    trigger.current = button;
    active.current = true;
    setTextResult(null);
    setMode(next);
  };
  const submit = () => {
    if (!active.current || locked) return;
    if (mode === 'frame') {
      void state.submit(close);
      return;
    }
    if (!textAllowed) return;
    active.current = false;
    const accepted = props.onAddTextStep?.(state.title, state.description);
    setTextResult(accepted ? 'added' : 'failed');
    if (accepted) close();
    else active.current = true;
  };
  return (
    <div className="guide-video-composer">
      <div className="guide-video-composer-actions">
        {hasBatch && (
          <ProductActionButton
            compact
            tone="primary"
            disabled={locked || !state.ready || state.overLimit}
            onClick={() => void state.submitBatch()}
          >
            {t('scenario.editor.guideVideoInsertSelected').replace(
              '{count}',
              String(state.selected.length)
            )}
          </ProductActionButton>
        )}
        <ProductActionButton
          compact
          tone={hasBatch ? 'secondary' : 'primary'}
          disabled={locked || !state.ready}
          onClick={() => void state.submit(mode === 'frame' ? close : undefined)}
        >
          {t(
            props.target && props.target.kind !== 'steps'
              ? 'scenario.editor.guideUseVideoFrame'
              : 'scenario.editor.guideVideoFrameStep'
          )}
        </ProductActionButton>
        {state.multiEnabled && (
          <ProductActionButton
            compact
            tone="toggle"
            active={Boolean(state.currentSelected)}
            aria-pressed={Boolean(state.currentSelected)}
            disabled={locked || !state.ready}
            onClick={state.toggleCurrentFrame}
          >
            {t(
              state.currentSelected
                ? 'scenario.editor.guideVideoDeselectFrame'
                : 'scenario.editor.guideVideoSelectFrame'
            )}
          </ProductActionButton>
        )}
        {hasBatch && (
          <ProductActionButton
            compact
            tone="secondary"
            disabled={locked}
            onClick={state.clearSelected}
          >
            {t('scenario.editor.guideVideoClearSelected')}
          </ProductActionButton>
        )}
        {metadata && !hasBatch && (
          <ProductActionButton
            compact
            tone="secondary"
            disabled={locked}
            onClick={(event) => open('frame', event.currentTarget)}
          >
            {t('scenario.editor.guideVideoEditDetails')}
          </ProductActionButton>
        )}
        {textAllowed && !hasBatch && (
          <ProductActionButton
            compact
            tone="secondary"
            disabled={locked}
            onClick={(event) => open('text', event.currentTarget)}
          >
            {t('scenario.editor.guideVideoTextStep')}
          </ProductActionButton>
        )}
      </div>
      {hasBatch && <VideoSelectedFramesStrip state={state} t={t} locked={locked} />}
      {mode && (
        <VideoStepForm
          state={state}
          t={t}
          disabled={locked}
          tour={props.target?.kind === 'tour-slides'}
          mode={mode}
          onSubmit={submit}
          onClose={close}
        >
          {textResult === 'failed' && (
            <p role="alert">{t('scenario.editor.guideVideoTextFailed')}</p>
          )}
          {props.children}
        </VideoStepForm>
      )}
      {!mode && textResult === 'added' && (
        <p role="status">{t('scenario.editor.guideVideoTextAdded')}</p>
      )}
      {!mode && props.children}
    </div>
  );
}

/** Ordered horizontal strip of selected frames; stays bounded vertically for 640x410 previews. */
function VideoSelectedFramesStrip({
  state,
  t,
  locked,
}: {
  state: FrameState;
  t: Translate;
  locked: boolean;
}) {
  const actions = state.source?.actions ?? [];
  return (
    <div className="guide-video-selection-strip">
      <div className="guide-video-selection-header">
        <span className="guide-video-selection-count tabular-nums">
          {t('scenario.editor.guideVideoSelectedCount')
            .replace('{count}', String(state.selected.length))
            .replace('{limit}', String(state.multiLimit))}
        </span>
      </div>
      <ol
        className="guide-video-selection-list"
        aria-label={t('scenario.editor.guideVideoSelectedList')}
      >
        {state.selected.map((item, index) => {
          const action = guideVideoActionAt(actions, item.timeSeconds);
          const timeText = formatFrameTime(item.timeSeconds);
          const isCurrent = item.id === state.currentSelected?.id;
          const actionLabel = action
            ? action.label ||
              t(
                action.kind === 'KEY'
                  ? 'scenario.editor.guideVideoKey'
                  : 'scenario.editor.guideVideoClick'
              )
            : null;
          const jumpLabel = t('scenario.editor.guideVideoSeekFrame').replace('{time}', timeText);
          const removeLabel = t('scenario.editor.guideVideoRemoveSelectedFrame').replace(
            '{time}',
            timeText
          );
          return (
            <li
              key={item.id}
              className="guide-video-selection-item"
              data-current={isCurrent ? 'true' : undefined}
            >
              <button
                type="button"
                className="guide-video-selection-jump"
                aria-current={isCurrent ? 'true' : undefined}
                aria-label={actionLabel ? `${jumpLabel} · ${actionLabel}` : jumpLabel}
                title={actionLabel ? `${timeText} · ${actionLabel}` : timeText}
                disabled={locked || !state.ready}
                onClick={() => state.seekToFrame(item.timeSeconds)}
              >
                <span className="guide-video-selection-index tabular-nums">{index + 1}</span>
                {item.thumbnailUrl ? (
                  <img
                    className="guide-video-selection-thumb"
                    src={item.thumbnailUrl}
                    alt=""
                    draggable={false}
                  />
                ) : (
                  <span className="guide-video-selection-thumb-placeholder" aria-hidden="true">
                    {action ? (
                      action.kind === 'KEY' ? (
                        <Keyboard size={12} />
                      ) : (
                        <MousePointer2 size={12} />
                      )
                    ) : (
                      <Film size={12} />
                    )}
                  </span>
                )}
                <span className="guide-video-selection-meta">
                  <span className="guide-video-selection-time tabular-nums">{timeText}</span>
                  {actionLabel && (
                    <span className="guide-video-selection-action">{actionLabel}</span>
                  )}
                </span>
              </button>
              <button
                type="button"
                className="guide-video-selection-remove"
                aria-label={removeLabel}
                title={removeLabel}
                disabled={locked}
                onClick={() => state.removeFrame(item.id)}
              >
                <X size={12} aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Owns the bounded form, its fields, keyboard dismissal and reachable feedback. */
function VideoStepForm({
  state,
  t,
  disabled,
  tour,
  mode,
  onSubmit,
  onClose,
  children,
}: {
  state: FrameState;
  t: Translate;
  disabled: boolean;
  tour: boolean;
  mode: 'frame' | 'text';
  onSubmit: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const form = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    form.current?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true });
  }, [mode]);
  return (
    <form
      ref={form}
      className="guide-video-composer-form"
      aria-label={t(
        mode === 'text'
          ? 'scenario.editor.guideVideoTextStep'
          : 'scenario.editor.guideVideoEditDetails'
      )}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        if (state.pending) state.cancel();
        onClose();
      }}
    >
      <div className="guide-video-field">
        <span>{t('scenario.editor.guideStepTitle')}</span>
        <GuideVoiceField
          aria-label={t('scenario.editor.guideStepTitle')}
          formControl
          singleLine
          clearable
          value={state.title}
          maxLength={GUIDE_LIMITS.maxLabelLength}
          disabled={disabled}
          onValueChange={state.writeTitle}
        />
      </div>
      <div className="guide-video-field">
        <span>{t('scenario.editor.guideAddText')}</span>
        <GuideVoiceField
          aria-label={t('scenario.editor.guideAddText')}
          formControl
          clearable
          value={state.description}
          rows={2}
          maxLength={tour ? 4000 : GUIDE_LIMITS.maxTextLength}
          disabled={disabled}
          onValueChange={state.writeDescription}
        />
      </div>
      <div className="guide-video-composer-actions">
        <ProductActionButton
          type="submit"
          compact
          tone="primary"
          disabled={disabled || (mode === 'frame' && !state.ready)}
        >
          {t(mode === 'text' ? 'common.actions.save' : 'scenario.editor.guideUseVideoFrame')}
        </ProductActionButton>
        {!state.pending && (
          <ProductActionButton compact tone="secondary" onClick={onClose}>
            {t('common.actions.cancel')}
          </ProductActionButton>
        )}
      </div>
      {children}
    </form>
  );
}

function VideoFrameFeedback({
  state,
  t,
  disabled,
}: {
  state: FrameState;
  t: Translate;
  disabled: boolean;
}) {
  return (
    <>
      {state.loading && <p role="status">{t('scenario.editor.loading')}</p>}
      {(state.limitReached || state.overLimit) && (
        <p role="alert">
          {t('scenario.editor.guideVideoBatchLimit').replace('{limit}', String(state.multiLimit))}
        </p>
      )}
      {state.pending && (
        <p role="status" className="guide-video-feedback-row">
          <span className="tabular-nums">
            {state.lastOperation === 'batch' && state.batchProgress
              ? t('scenario.editor.guideVideoBatchPending')
                  .replace('{completed}', String(state.batchProgress.completed))
                  .replace('{total}', String(state.batchProgress.total))
              : t('scenario.editor.guideVideoFramePending')}
          </span>
          <ProductActionButton compact tone="secondary" onClick={state.cancel}>
            {t('common.actions.cancel')}
          </ProductActionButton>
        </p>
      )}
      {state.failed && (
        <p role="alert" className="guide-video-feedback-row">
          <span>
            {state.lastOperation === 'batch' && state.source
              ? t('scenario.editor.guideVideoBatchFailed')
              : t('scenario.editor.guideVideoFrameFailed')}
          </span>
          {!state.source && (
            <ProductActionButton compact tone="secondary" disabled={disabled} onClick={state.retry}>
              {t('common.actions.retry')}
            </ProductActionButton>
          )}
        </p>
      )}
      {state.applied && (
        <p role="status">
          {state.lastOperation === 'batch'
            ? t('scenario.editor.guideVideoBatchAdded')
            : t('scenario.editor.guideVideoFrameAdded')}
        </p>
      )}
    </>
  );
}
