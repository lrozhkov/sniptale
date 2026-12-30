import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Copy,
  Film,
  GripVertical,
  Image as ImageIcon,
  LoaderCircle,
  Music,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { useContext, useMemo, useRef, useState } from 'react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { ProductModalBody, ProductModalHeader } from '@sniptale/ui/product-modal';
import { ProductSelect } from '@sniptale/ui/product-form-controls';
import type { ClipPlacement } from '../../features/video/review/montage/clips';
import type { ReviewSequence } from '../../features/video/review/montage/model';
import { translate } from '../../platform/i18n';
import { ToggleField } from '../../ui/compact-inspector-controls';
import { mediaDisplayName } from '../../ui/media-library-list';
import { formatPreciseTime } from '../library-preview/time-format';
import {
  MAX_STILL_BATCH_SECONDS,
  MIN_STILL_BATCH_SECONDS,
  planBatchPlacement,
  type BatchAudioLane,
  type BatchDuplicateResolution,
  type BatchEntry,
  type BatchPlacementPlan,
} from './batch-import';
import { conflictInfo } from './sequence-conflict';
import {
  LinkedScope,
  PlacementField,
  PlacementFootprint,
  placementSummary,
} from './sequence-operation';
import { useInsertPosition } from './sequence-placement';
import { previewSync, syncMessage } from './sequence-sync';
import { SequenceControlsContext } from './use-sequence-controls';

interface BatchTargetState {
  sequence: ReviewSequence;
  trackId: string;
  time: number;
  newTrack: boolean;
  camera?: boolean | undefined;
}

interface SequenceBatchPanelProps {
  inline: boolean;
  entries: readonly BatchEntry[];
  target: BatchTargetState;
  processing: boolean;
  committing: boolean;
  commitFailed: boolean;
  basicMode?: boolean | undefined;
  onChangeTarget(next: BatchTargetState): void;
  onMove(fromIndex: number, toIndex: number): void;
  onRemove(id: string): void;
  onDurationChange(id: string, duration: number): void;
  onAudioLaneChange(id: string, lane: BatchAudioLane): void;
  onResolveDuplicate(id: string, resolution: BatchDuplicateResolution): void;
  onRetry(id: string): void;
  onBack(): void;
  onClose(): void;
  onConfirm(plan: BatchPlacementPlan, time: number, mode: ClipPlacement): void;
}

function errorLabel(code: string | undefined): string {
  switch (code ?? '') {
    case 'unsupported':
      return translate('gallery.videoReview.batchErrorUnsupported');
    case 'storage':
      return translate('gallery.videoReview.batchErrorStorage');
    case 'audio-size':
      return translate('gallery.videoReview.musicTooLarge');
    case 'audio-duration':
      return translate('gallery.videoReview.musicTooLong');
    case 'audio-type':
    case 'audio-unavailable':
      return translate('gallery.videoReview.musicUnsupported');
    default:
      return translate('gallery.videoReview.mediaImportFailed');
  }
}

function MediaKindIcon({ kind }: { kind: BatchEntry['mediaKind'] }) {
  if (kind === 'image') return <ImageIcon size={14} aria-hidden className="shrink-0" />;
  if (kind === 'audio') return <Music size={14} aria-hidden className="shrink-0" />;
  if (kind === 'video') return <Film size={14} aria-hidden className="shrink-0" />;
  return (
    <AlertCircle size={14} aria-hidden className="shrink-0 text-[var(--sniptale-color-danger)]" />
  );
}

/** Compact multi-material batch preparation and placement preview panel. */
export function SequenceBatchPanel(props: SequenceBatchPanelProps) {
  const controls = useContext(SequenceControlsContext);
  const [mode, setMode] = useState<ClipPlacement>('shift');
  const [approved, setApproved] = useState<string>();
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const freshTrackId = useRef(crypto.randomUUID());

  const { target, entries, processing, committing } = props;
  const busy = processing || committing;
  const { sequence, trackId } = target;
  const hasVisual = entries.some(
    (entry) =>
      entry.status !== 'skipped' && (entry.mediaKind === 'video' || entry.mediaKind === 'image')
  );
  const hasAudio = entries.some(
    (entry) => entry.status !== 'skipped' && entry.mediaKind === 'audio'
  );
  const hasSavedOriginals = entries.some((entry) => entry.savedToLibrary);

  const estimatedVisualDuration = useMemo(
    () =>
      entries.reduce(
        (sum, entry) =>
          entry.status === 'ready' && entry.mediaKind !== 'audio'
            ? sum + Math.max(0, entry.duration)
            : sum,
        0
      ),
    [entries]
  );

  const requestedRange = useMemo(
    () => ({ start: 0, end: Math.max(estimatedVisualDuration, 0.1) }),
    [estimatedVisualDuration]
  );

  const position = useInsertPosition(
    sequence,
    trackId,
    target.time,
    requestedRange,
    false,
    committing,
    props.onBack
  );
  const time = position.time;
  const effectiveMode: ClipPlacement = target.newTrack ? 'free' : mode;
  const sessionState = controls?.resource.session.getSnapshot();
  const existingAudio = sessionState?.document.advancedContent?.audio;
  const lockedTracks = sessionState?.snapshot.workspace.advanced.ui.lockedTracks;

  const plan = useMemo(
    () =>
      planBatchPlacement({
        sequence,
        entries,
        trackId,
        newTrack: target.newTrack,
        ...(target.camera !== undefined ? { camera: target.camera } : {}),
        time,
        mode: effectiveMode,
        ...(controls?.focus.sync.length ? { sync: controls.focus.sync } : {}),
        ...(existingAudio
          ? { existingAudio: { music: existingAudio.music, voiceover: existingAudio.voiceover } }
          : {}),
      }),
    [
      sequence,
      entries,
      trackId,
      target.newTrack,
      target.camera,
      time,
      effectiveMode,
      controls?.focus.sync,
      existingAudio,
    ]
  );

  const syncBlocked =
    controls &&
    plan.visualPlan &&
    previewSync(controls, new Set([trackId]), [plan.visualPlan])?.blocked;

  const trackChoices = sequence.tracks.map((track, index) => ({
    value: track.id,
    disabled: track.locked,
    label:
      track.name ??
      translate('gallery.videoReview.sequenceTrack').replace('{number}', String(index + 1)),
  }));
  const newId = target.newTrack ? trackId : freshTrackId.current;

  const progressText = translate('gallery.videoReview.batchReadyProgress')
    .replace('{ready}', String(plan.counts.ready))
    .replace('{total}', String(plan.counts.total));

  const partialReady =
    plan.counts.ready > 0 && (plan.counts.error > 0 || plan.counts.duplicate > 0);
  const confirmLabel = plan.replacing
    ? translate('gallery.videoReview.batchOverwriteCount').replace(
        '{count}',
        String(plan.counts.ready)
      )
    : translate(
        partialReady
          ? 'gallery.videoReview.batchInsertReady'
          : 'gallery.videoReview.batchInsertCount'
      ).replace('{count}', String(plan.counts.ready));

  const lockedAudio = plan.audioItems.find(({ lane }) => lockedTracks?.[lane]);
  const musicOccupied = plan.audioConflicts.some(({ lane }) => lane === 'music');
  const overwriteScope = JSON.stringify([
    trackId,
    time,
    effectiveMode,
    plan.totalVisualDuration,
    plan.totalAudioDuration,
    plan.visualPlan?.occupied.map((item) => item.id),
    entries.map((item) => [item.id, item.status, item.duration, item.audioLane]),
    plan.audioConflicts,
  ]);
  const overwriteConfirmed = approved === overwriteScope;
  const canConfirm =
    !committing &&
    !props.basicMode &&
    plan.counts.pending === 0 &&
    plan.counts.ready > 0 &&
    !lockedAudio &&
    !musicOccupied &&
    !plan.conflict &&
    !syncBlocked &&
    (!plan.replacing || overwriteConfirmed);

  return (
    <>
      {!props.inline && (
        <ProductModalHeader
          compact
          title={translate('gallery.videoReview.batchTitle')}
          actions={
            <ProductActionButton
              tone="secondary"
              compact
              disabled={committing}
              onClick={props.onBack}
            >
              {translate('gallery.videoReview.startBack')}
            </ProductActionButton>
          }
        />
      )}
      <ProductModalBody
        compact
        className="review-insert-settings min-h-0 flex-1 overflow-y-auto text-sm"
      >
        <div
          className="flex items-center justify-between gap-2 text-xs"
          data-ui="gallery.videoReview.batchSummary"
          role="status"
          aria-live="polite"
        >
          <strong className="font-medium text-[var(--sniptale-color-text-primary)]">
            {progressText}
          </strong>
          {processing && (
            <span className="inline-flex items-center gap-1 text-[var(--sniptale-color-text-secondary)]">
              <LoaderCircle size={12} className="animate-spin" aria-hidden />
              {translate('common.states.loading')}
            </span>
          )}
        </div>

        {props.basicMode && (
          <p role="alert" className="review-inspector-notice text-xs">
            {translate('gallery.videoReview.batchBasicModeNotice')}
          </p>
        )}

        {position.marker}
        {plan.visualPlan && controls && (
          <PlacementFootprint plan={plan.visualPlan} controls={controls} />
        )}

        <ul
          className="m-0 flex list-none flex-col gap-1.5 p-0"
          role="list"
          aria-label={translate('gallery.videoReview.batchListLabel')}
          data-ui="gallery.videoReview.batchList"
        >
          {entries.map((entry, index) => (
            <li
              key={entry.id}
              role="listitem"
              draggable={!busy}
              data-batch-status={entry.status}
              data-batch-kind={entry.mediaKind}
              className="flex flex-col gap-1.5 rounded-[var(--sniptale-radius-sm)] border
                border-[var(--sniptale-color-border-soft)] bg-[var(--sniptale-color-field)] p-2 text-xs"
              onDragStart={(event) => {
                if (busy) return;
                setDragIndex(index);
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', entry.id);
              }}
              onDragOver={(event) => {
                if (dragIndex === null || dragIndex === index) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
              }}
              onDrop={(event) => {
                if (dragIndex === null) return;
                event.preventDefault();
                event.stopPropagation();
                if (dragIndex !== index) props.onMove(dragIndex, index);
                setDragIndex(null);
              }}
              onDragEnd={() => setDragIndex(null)}
            >
              <div className="flex items-center gap-1.5">
                <GripVertical
                  size={13}
                  aria-hidden
                  className="shrink-0 cursor-grab text-[var(--sniptale-color-text-secondary)]"
                />
                <MediaKindIcon kind={entry.mediaKind} />
                <span
                  className="min-w-0 flex-1 truncate font-medium text-[var(--sniptale-color-text-primary)]"
                  title={entry.filename}
                >
                  {mediaDisplayName(entry.filename)}
                </span>
                {entry.mediaKind === 'image' && entry.status !== 'skipped' ? (
                  <label
                    className="inline-flex items-center gap-1 tabular-nums
                    text-[var(--sniptale-color-text-secondary)]"
                  >
                    <span className="sr-only">
                      {translate('gallery.videoReview.batchImageDuration')}
                    </span>
                    <input
                      type="number"
                      min={MIN_STILL_BATCH_SECONDS}
                      max={MAX_STILL_BATCH_SECONDS}
                      step={0.5}
                      disabled={busy}
                      aria-label={
                        translate('gallery.videoReview.batchImageDuration') + ' · ' + entry.filename
                      }
                      className="w-14 rounded border border-[var(--sniptale-color-field-border)]
                        bg-[var(--sniptale-color-surface-panel)] px-1 py-0.5 text-right text-xs
                        text-[var(--sniptale-color-text-primary)]"
                      value={entry.duration}
                      onChange={(event) => {
                        const value = Number(event.currentTarget.value);
                        if (Number.isFinite(value)) props.onDurationChange(entry.id, value);
                      }}
                    />
                    <span>{translate('common.units.seconds')}</span>
                  </label>
                ) : entry.duration > 0 ? (
                  <span className="shrink-0 tabular-nums text-[var(--sniptale-color-text-secondary)]">
                    {formatPreciseTime(entry.duration)}
                  </span>
                ) : null}

                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    className="rounded p-1 text-[var(--sniptale-color-text-secondary)]
                      hover:bg-[var(--sniptale-color-surface-hover)] disabled:opacity-40"
                    aria-label={
                      translate('gallery.videoReview.batchMoveUp') + ' · ' + entry.filename
                    }
                    title={translate('gallery.videoReview.batchMoveUp')}
                    disabled={busy || index === 0}
                    onClick={() => props.onMove(index, index - 1)}
                  >
                    <ArrowUp size={12} aria-hidden />
                  </button>
                  <button
                    type="button"
                    className="rounded p-1 text-[var(--sniptale-color-text-secondary)]
                      hover:bg-[var(--sniptale-color-surface-hover)] disabled:opacity-40"
                    aria-label={
                      translate('gallery.videoReview.batchMoveDown') + ' · ' + entry.filename
                    }
                    title={translate('gallery.videoReview.batchMoveDown')}
                    disabled={busy || index === entries.length - 1}
                    onClick={() => props.onMove(index, index + 1)}
                  >
                    <ArrowDown size={12} aria-hidden />
                  </button>
                  <button
                    type="button"
                    className="rounded p-1 text-[var(--sniptale-color-text-secondary)]
                      hover:bg-[var(--sniptale-color-surface-hover)] disabled:opacity-40"
                    aria-label={
                      translate('gallery.videoReview.batchRemoveRow') + ' · ' + entry.filename
                    }
                    title={translate('gallery.videoReview.batchRemoveRow')}
                    disabled={busy}
                    onClick={() => props.onRemove(entry.id)}
                  >
                    <Trash2 size={12} aria-hidden />
                  </button>
                </div>
              </div>

              {entry.mediaKind === 'audio' && entry.status !== 'skipped' && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--sniptale-color-text-secondary)]">
                    {translate('gallery.videoReview.batchAudioTarget')}
                  </span>
                  <ProductSelect
                    controlSize="sm"
                    aria-label={
                      translate('gallery.videoReview.batchAudioTarget') + ' · ' + entry.filename
                    }
                    disabled={busy}
                    value={entry.audioLane}
                    options={[
                      { value: 'music', label: translate('gallery.videoReview.musicTrackName') },
                      {
                        value: 'voiceover',
                        label: translate('gallery.videoReview.audioVoiceover'),
                      },
                    ]}
                    onChange={(value) => {
                      if (value === 'music' || value === 'voiceover') {
                        props.onAudioLaneChange(entry.id, value);
                      }
                    }}
                  />
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-1.5">
                {entry.status === 'ready' && (
                  <span className="inline-flex items-center gap-1 text-[var(--sniptale-color-text-secondary)]">
                    <CheckCircle2 size={12} aria-hidden />
                    {translate('gallery.videoReview.batchStatusReady')}
                  </span>
                )}
                {entry.status === 'queued' && (
                  <span className="text-[var(--sniptale-color-text-secondary)]">
                    {translate('gallery.videoReview.batchStatusQueued')}
                  </span>
                )}
                {entry.status === 'processing' && (
                  <span className="inline-flex items-center gap-1 text-[var(--sniptale-color-text-secondary)]">
                    <LoaderCircle size={12} className="animate-spin" aria-hidden />
                    {translate('gallery.videoReview.batchStatusProcessing')}
                  </span>
                )}
                {entry.status === 'skipped' && (
                  <span className="text-[var(--sniptale-color-text-secondary)]">
                    {translate('gallery.videoReview.batchStatusSkipped')}
                  </span>
                )}
                {entry.status === 'duplicate' && (
                  <div className="flex w-full flex-col gap-1.5" role="alert">
                    <span className="inline-flex items-center gap-1 text-[var(--sniptale-color-text-primary)]">
                      <Copy size={12} aria-hidden />
                      {translate(
                        entry.duplicate?.inBatch
                          ? 'gallery.videoReview.batchDuplicateInBatch'
                          : 'gallery.videoReview.batchDuplicateInLibrary'
                      )}
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {entry.duplicate?.existingId ? (
                        <ProductActionButton
                          compact
                          tone="secondary"
                          disabled={busy}
                          onClick={() => props.onResolveDuplicate(entry.id, 'existing')}
                        >
                          {translate('gallery.videoReview.batchUseExisting')}
                        </ProductActionButton>
                      ) : null}
                      <ProductActionButton
                        compact
                        tone="secondary"
                        disabled={busy}
                        onClick={() => props.onResolveDuplicate(entry.id, 'copy')}
                      >
                        {translate('gallery.videoReview.batchAddCopy')}
                      </ProductActionButton>
                      <ProductActionButton
                        compact
                        tone="secondary"
                        disabled={busy}
                        onClick={() => props.onResolveDuplicate(entry.id, 'skip')}
                      >
                        {translate('gallery.videoReview.batchSkip')}
                      </ProductActionButton>
                    </div>
                  </div>
                )}
                {entry.status === 'error' && (
                  <div
                    className="flex w-full flex-wrap items-center justify-between gap-1.5"
                    role="alert"
                  >
                    <span className="text-[var(--sniptale-color-danger)]">
                      {errorLabel(entry.error)}
                    </span>
                    <div className="flex items-center gap-1">
                      <ProductActionButton
                        compact
                        tone="secondary"
                        disabled={busy}
                        onClick={() => props.onRetry(entry.id)}
                      >
                        <RotateCcw size={12} aria-hidden />
                        {translate('gallery.videoReview.batchRetryRow')}
                      </ProductActionButton>
                    </div>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>

        {(hasVisual || hasAudio) && (
          <div className="review-insert-pickers">
            {hasVisual && (
              <ProductSelect
                controlSize="sm"
                aria-label={translate('gallery.videoReview.sequenceDestination')}
                value={trackId}
                disabled={busy}
                options={[
                  ...trackChoices,
                  { value: newId, label: translate('gallery.videoReview.sequenceNewTrack') },
                ]}
                onChange={(id) => {
                  setMode('shift');
                  setApproved(undefined);
                  position.changeTrack();
                  props.onChangeTarget({
                    ...target,
                    trackId: id,
                    newTrack: id === newId,
                    camera: id === newId ? target.camera : undefined,
                  });
                }}
              />
            )}
            {position.select}
          </div>
        )}

        {hasVisual && !target.newTrack && (
          <PlacementField
            disabled={committing}
            value={mode}
            onChange={(nextMode) => {
              setMode(nextMode);
              setApproved(undefined);
            }}
          />
        )}

        {hasVisual && target.newTrack ? (
          <div className="review-insert-option">
            <ToggleField
              presentation="segments"
              label={translate('gallery.videoReview.presenterRole')}
              allowSwitchFallback={false}
              value={!!target.camera}
              disabled={committing}
              onChange={(camera) => props.onChangeTarget({ ...target, camera })}
            />
          </div>
        ) : null}

        <div className="review-insert-summary tabular-nums">
          <span>{translate('gallery.videoReview.insertWhere')}</span>
          <strong>{formatPreciseTime(time)}</strong>
          <span>{translate('gallery.app.facetTitle.duration')}</span>
          <strong>
            {formatPreciseTime(Math.max(plan.totalVisualDuration, plan.totalAudioDuration))}
          </strong>
        </div>

        {plan.replacing && (
          <label
            className="flex items-start gap-2 rounded border
            border-[var(--sniptale-color-border-soft)] p-2 text-xs"
          >
            <input
              type="checkbox"
              checked={overwriteConfirmed}
              disabled={committing}
              onChange={(event) =>
                setApproved(event.currentTarget.checked ? overwriteScope : undefined)
              }
            />
            <span>{translate('gallery.videoReview.batchConfirmOverwrite')}</span>
          </label>
        )}

        <div className="review-insert-notes">
          {lockedAudio ? (
            <p role="alert">
              {translate(
                lockedAudio.lane === 'music'
                  ? 'gallery.videoReview.musicTrackName'
                  : 'gallery.videoReview.audioVoiceover'
              )}
              {' · '}
              {translate('gallery.videoReview.trackEditBlocked')}
            </p>
          ) : musicOccupied ? (
            <p role="alert">{translate('gallery.videoReview.batchMusicOccupied')}</p>
          ) : syncBlocked && controls ? (
            <p role="alert">{syncMessage(controls, syncBlocked)}</p>
          ) : plan.conflict ? (
            <p role="alert">
              {plan.visualPlan && controls
                ? (() => {
                    const info = conflictInfo(controls, plan.visualPlan);
                    return [
                      info.title,
                      info.detail,
                      info.shift,
                      info.overwrite && translate('gallery.videoReview.placeOverwrite'),
                    ]
                      .filter(Boolean)
                      .join(' · ');
                  })()
                : translate('gallery.videoReview.sequenceInsertConflict')}
            </p>
          ) : (
            <>
              {plan.visualPlan && (
                <p aria-live="polite">
                  {placementSummary(plan.visualPlan)} · {formatPreciseTime(time)} –{' '}
                  {formatPreciseTime(time + plan.totalVisualDuration)}
                </p>
              )}
              {plan.visualPlan && (!!plan.visualPlan.occupied.length || plan.ripple) && (
                <LinkedScope
                  compact
                  heading={translate(
                    plan.ripple
                      ? 'gallery.videoReview.shiftLinks'
                      : 'gallery.videoReview.replaceLinks'
                  )}
                  ripple={plan.ripple ? { trackId, from: plan.visualPlan.at } : undefined}
                  clips={plan.ripple ? plan.visualPlan.shifted : plan.visualPlan.occupied}
                  range={{
                    start: time,
                    end: plan.ripple ? Infinity : time + plan.totalVisualDuration,
                  }}
                />
              )}
              {plan.audioConflicts.length > 0 && (
                <p role="status">
                  {translate('gallery.videoReview.batchAudioOverlapNotice').replace(
                    '{count}',
                    String(plan.audioConflicts.length)
                  )}
                </p>
              )}
              {plan.extension ? (
                <p>
                  {translate('gallery.videoReview.sequenceEnd').replace(
                    '{time}',
                    formatPreciseTime(plan.extension)
                  )}
                </p>
              ) : null}
            </>
          )}

          {hasSavedOriginals && (
            <p className="text-[var(--sniptale-color-text-secondary)]">
              {translate('gallery.videoReview.batchSavedOriginalsNotice')}
            </p>
          )}

          {props.commitFailed && (
            <p role="alert">{translate('gallery.videoReview.sequenceFailed')}</p>
          )}
        </div>

        <div className="review-insert-actions">
          <ProductActionButton
            compact
            tone="secondary"
            disabled={committing}
            onClick={props.onClose}
          >
            {translate('common.actions.cancel')}
          </ProductActionButton>
          <ProductActionButton
            compact
            data-ui="gallery.videoReview.batchConfirm"
            disabled={!canConfirm || busy}
            onClick={() => props.onConfirm(plan, time, effectiveMode)}
          >
            {confirmLabel}
          </ProductActionButton>
        </div>
      </ProductModalBody>
    </>
  );
}
