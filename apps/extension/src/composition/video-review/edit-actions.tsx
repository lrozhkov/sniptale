import { ReviewMixExport } from './project-sound';
import { BackgroundExportPanels } from './desktop-export';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { VideoExportTimeHint } from '../../ui/video-export/time-estimate';
import type { VideoProjectExportTimeEstimate } from '../../features/video/project/types/export';
import {
  parseSavedRenderPreset,
  type PreviewComparison,
  type SavedRenderPreset,
} from './export-contract';
import { ReviewRenderOptions } from './render-options';
import {
  NumericRow,
  NumericValueField,
  SelectField,
  SegmentedRow,
} from '../../ui/compact-inspector-controls';
import { reviewSelectFieldClassName } from './controls';
import { ProductSelect } from '@sniptale/ui/product-form-controls';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  createReviewFragment,
  type ReviewFragmentSelection,
} from '../../features/video/review/fragment';
import type { ReviewEdit } from '../../features/video/review/types';
import type { ReviewMediaIndex } from '../../workflows/video-review/media-index';
import {
  MIN_SEQUENCE_RATE,
  MAX_SEQUENCE_RATE,
  REVIEW_SPEED_RATES,
  isReviewSpeedRate,
  type ReviewSpeedRate,
} from '../../features/video/review/speed';
import {
  Blend,
  Scissors,
  Download,
  ExternalLink,
  FileVideo,
  Film,
  AudioLines,
  Image,
  Gauge,
  MonitorPlay,
  Pin,
  PinOff,
  MousePointer2,
  X,
} from 'lucide-react';
import {
  formatNumber,
  getCurrentLocale,
  translate,
  type TranslationKey,
} from '../../platform/i18n';
import {
  resolveQuickEditEffectiveEdits,
  type QuickEditExportReason,
} from '../../features/video/review/advanced/effective';
import type { QuickEditCameraConflict } from '../../features/video/review/advanced/scene';
import { formatPreciseTime } from '../library-preview/time-format';
import {
  reviewIconButtonClassName,
  ReviewButton,
  ReviewToolGroup,
  reviewTextButtonClassName,
} from './controls';
import { ReviewMaterialExportPanel, useMaterialExportOptions } from './material-export';
import { InspectorDisclosureView } from '../../ui/compact-inspector-controls/disclosure';
import { useInspectorDisclosure } from '../inspector-disclosures/state';
import { ReviewInspectorSections, useAllInspectorSections } from './inspector-sections';
import { ReviewInspectorSectionNavigationVariantContext } from './inspector-section-navigation';
import type { ExportMode } from './export-contract';

export const REVIEW_EXPORT_REASON_LABEL: Record<
  QuickEditExportReason,
  Parameters<typeof translate>[0]
> = {
  'source-filters': 'videoEditor.sidebar.sourceFiltersTitle',
  'source-style': 'gallery.videoReview.overlayStyle',
  canvas: 'gallery.videoReview.canvas',
  'canvas-size': 'gallery.videoReview.exportBlockerCanvasSize',
  'key-animations': 'gallery.videoReview.keyDisplay',
  'click-animations': 'gallery.videoReview.clickAnimation',
  'window-header': 'gallery.videoReview.windowHeader',
  webcam: 'gallery.videoReview.webcam',
  watermark: 'gallery.videoReview.watermark',
  captions: 'gallery.videoReview.captions',
  'cursor-motion': 'gallery.videoReview.cursorMotionTrack',
  'annotation-effects': 'gallery.videoReview.annotationEffects',
  'privacy-disabled': 'gallery.videoReview.privacyDisabled',
  'caption-layout': 'gallery.videoReview.captionConflict',
  'font-unavailable': 'fonts.unavailable',
  'camera-follow': 'gallery.videoReview.cameraFollowConflict',
  presentation: 'gallery.videoReview.presentation',
  'precise-edits': 'gallery.videoReview.exportPreciseEdits',
  'freeze-frame': 'gallery.videoReview.freezeFrame',
  'cut-transition': 'gallery.videoReview.cutTransition',
  'source-transition': 'gallery.videoReview.transitionMode',
  'transition-frames': 'gallery.videoReview.cutTransitionFramesUnavailable',
  zoom: 'gallery.videoReview.exportBlockerZoom',
  background: 'gallery.videoReview.exportBlockerBackground',
  comments: 'gallery.videoReview.exportBlockerComments',
  voiceover: 'gallery.videoReview.exportBlockerVoiceover',
  music: 'gallery.videoReview.exportBlockerMusic',
  'action-audio': 'gallery.videoReview.actionAudio',
  'action-audio-limit': 'gallery.videoReview.actionAudioLimit',
  'action-audio-resource': 'gallery.videoReview.actionAudioResource',
  'original-audio': 'gallery.videoReview.exportBlockerOriginalAudio',
  'audio-encoder': 'gallery.videoReview.exportBlockerAudioEncoder',
  'video-encoder': 'gallery.videoReview.exportBlockerVideoEncoder',
  'asset-missing': 'gallery.videoReview.exportBlockerAssetMissing',
};

const plain = reviewIconButtonClassName;
const exportActionButtonClassName =
  `${reviewTextButtonClassName} !h-auto !min-h-8 !w-full min-w-0 justify-start py-1 ` +
  '!whitespace-normal !text-left !leading-tight';

export const REVIEW_CAMERA_REASON_LABEL: Record<
  QuickEditCameraConflict['reason'],
  Parameters<typeof translate>[0]
> = {
  dynamics: 'gallery.videoReview.cameraConflictDynamics',
  pose: 'gallery.videoReview.cameraConflictPose',
  raster: 'gallery.videoReview.cameraConflictRaster',
  viewport: 'gallery.videoReview.cameraConflictViewport',
  projection: 'gallery.videoReview.cameraConflictProjection',
  unproven: 'gallery.videoReview.cameraConflictUnproven',
};

/** The timeline owns the editing tools; a drag applies the current tool directly. */
export function ReviewTimelineTools(props: {
  mode: 'cut' | 'speed' | 'audio' | 'focus' | 'annotation' | null;
  sourceTools?: boolean;
  showPointer?: boolean;
  showTransition?: boolean;
  available: boolean;
  cutAvailable?: boolean;
  cutHint?: string | undefined;
  speedHint?: string | undefined;
  speedAvailable?: boolean;
  transitionAvailable?: boolean;
  transitionHint?: string | undefined;
  busy: boolean;
  rate: number;
  audio: 'speed' | 'mute';
  onPointer(): void;
  onToggle(kind: 'cut' | 'speed' | 'transition'): void;
  onRate(value: ReviewSpeedRate): void;
  onAudio(value: 'speed' | 'mute'): void;
}) {
  return (
    <>
      {props.showPointer !== false ? (
        <ReviewButton
          label={translate('gallery.videoReview.pointerTool')}
          aria-keyshortcuts="V"
          toolbarLabel={translate('gallery.videoReview.toolbarPointer')}
          aria-pressed={props.mode === null}
          className={plain}
          onClick={props.onPointer}
        >
          <MousePointer2 size={16} />
        </ReviewButton>
      ) : null}
      {props.sourceTools !== false ? (
        <>
          <ReviewButton
            trackTool
            label={translate('gallery.videoReview.cutMode')}
            toolbarLabel={translate('gallery.videoReview.toolbarCut')}
            toolbarPriority={7}
            title={props.cutHint ?? translate('gallery.videoReview.cutGesture')}
            aria-pressed={props.mode === 'cut'}
            className={plain}
            disabled={!props.available || props.busy || props.cutAvailable === false}
            onClick={() => props.onToggle('cut')}
          >
            <Scissors size={16} />
          </ReviewButton>
          {props.showTransition !== false ? (
            <ReviewButton
              trackTool
              label={translate('gallery.videoReview.transitionMode')}
              toolbarLabel={translate('gallery.videoReview.transitionMode')}
              title={props.transitionHint ?? translate('gallery.videoReview.transitionMode')}
              className={plain}
              disabled={!props.available || props.busy || props.transitionAvailable === false}
              onClick={() => props.onToggle('transition')}
            >
              <Blend size={16} aria-hidden />
            </ReviewButton>
          ) : null}
          <ReviewToolGroup
            active={props.mode === 'speed'}
            label={translate('gallery.videoReview.speedMode')}
          >
            <ReviewButton
              trackTool
              label={translate('gallery.videoReview.speedMode')}
              toolbarLabel={translate('gallery.videoReview.speedMode')}
              title={props.speedHint ?? translate('gallery.videoReview.speedMode')}
              aria-pressed={props.mode === 'speed'}
              className={plain}
              disabled={!props.available || props.busy || props.speedAvailable === false}
              onClick={() => props.onToggle('speed')}
            >
              <Gauge size={16} />
            </ReviewButton>
            {props.mode === 'speed' ? <ReviewSpeedOptions {...props} /> : null}
          </ReviewToolGroup>
        </>
      ) : null}
    </>
  );
}

function ClipRateField(props: {
  minimum?: number | undefined;
  onDraft?: ((rate: number | null) => void) | undefined;
  rate: number;
  label: string;
  busy: boolean;
  onCommit(value: number): void;
}) {
  const [draft, setDraft] = useState<number | null>(null);
  const minimum = props.minimum ?? MIN_SEQUENCE_RATE;
  const steps = [...REVIEW_SPEED_RATES, 1, minimum]
    .filter((step) => step >= minimum)
    .sort((a, b) => a - b);
  function preview(value: number | null) {
    setDraft(value);
    props.onDraft?.(value);
  }
  return (
    <NumericRow
      label={props.label}
      value={draft ?? props.rate}
      unit="x"
      disabled={props.busy}
      keepFocusOnDisable
      min={minimum}
      max={MAX_SEQUENCE_RATE}
      step={0.01}
      precision={4}
      getStepValue={(value, direction) =>
        direction < 0
          ? (steps.findLast((item) => item < value) ?? minimum)
          : (steps.find((item) => item > value) ?? MAX_SEQUENCE_RATE)
      }
      onPreviewValue={preview}
      onCancelValue={() => preview(null)}
      onCommitValue={(value) => {
        preview(null);
        // The inspector echoes pointer previews as rate. NumericRow already filters
        // gestures that end at their starting value.
        if (draft !== null || value !== props.rate) props.onCommit(value);
      }}
    />
  );
}

/** Compact speed choices shared by the timeline tool and selected-edit inspector. */
export function ReviewSpeedOptions(props: {
  minimum?: number | undefined;
  onDraft?: ((rate: number | null) => void) | undefined;
  layout?: 'toolbar' | 'inspector';
  rate: number;
  audio: 'speed' | 'mute';
  busy: boolean;
  onRate(value: ReviewSpeedRate): void;
  onAudio(value: 'speed' | 'mute'): void;
  rateLabel?: string;
  onExactRate?(value: number): void;
  onNormal?(): void;
  audioDisabled?: boolean;
  audioUnavailable?: boolean;
}) {
  const rates = props.onNormal
    ? [...new Set([...REVIEW_SPEED_RATES, 1, props.rate])].sort((a, b) => a - b)
    : REVIEW_SPEED_RATES.filter((rate) => (rate >= 0.5 && rate <= 8) || rate === props.rate);
  const rateOptions = rates.map((rate) => ({
    value: String(rate),
    label: `${rate < 0.25 && isReviewSpeedRate(rate) ? `1/${1 / rate}` : Number(rate.toFixed(4))}×`,
  }));
  const audioOptions = [
    { value: 'speed' as const, label: translate('gallery.videoReview.speedSound') },
    { value: 'mute' as const, label: translate('gallery.videoReview.muteSound') },
  ];
  const changeRate = (value: string) => {
    const rate = Number(value);
    if (rate === 1) props.onNormal?.();
    if (isReviewSpeedRate(rate)) props.onRate(rate);
  };
  if (props.layout === 'inspector')
    return (
      <div className="sniptale-parameter-stack">
        {props.onExactRate ? (
          <ClipRateField
            minimum={props.minimum}
            onDraft={props.onDraft}
            rate={props.rate}
            label={props.rateLabel ?? translate('gallery.videoReview.speedRate')}
            busy={props.busy}
            onCommit={props.onExactRate}
          />
        ) : (
          <SelectField
            label={props.rateLabel ?? translate('gallery.videoReview.speedRate')}
            className={reviewSelectFieldClassName}
            value={String(props.rate)}
            disabled={props.busy}
            options={rateOptions}
            onChange={changeRate}
          />
        )}
        {!props.audioUnavailable && (
          <SegmentedRow
            ariaLabel={translate('gallery.videoReview.speedAudio')}
            label={translate('gallery.videoReview.speedAudio')}
            value={props.audio}
            columns={2}
            options={audioOptions.map((option) => ({
              ...option,
              disabled: props.busy || !!props.audioDisabled,
            }))}
            onChange={props.onAudio}
          />
        )}
      </div>
    );
  return (
    <>
      <ProductSelect
        menuClassName="sniptale-parameter-menu sniptale-inspector-select-menu"
        aria-label={translate('gallery.videoReview.speedRate')}
        controlSize="sm"
        className={`${reviewTextButtonClassName} sniptale-inspector-select !min-w-0 !py-0 !font-normal`}
        containerClassName="!w-auto !min-w-0 shrink-0"
        menuWidth={112}
        value={String(props.rate)}
        disabled={props.busy}
        options={rateOptions}
        onChange={changeRate}
      />
      <ProductSelect<'speed' | 'mute'>
        menuClassName="sniptale-parameter-menu sniptale-inspector-select-menu"
        aria-label={translate('gallery.videoReview.speedAudio')}
        controlSize="sm"
        className={`${reviewTextButtonClassName} sniptale-inspector-select !min-w-0 !py-0 !font-normal`}
        containerClassName="!w-auto !min-w-0 shrink-0"
        menuWidth={180}
        value={props.audio}
        disabled={props.busy}
        onChange={props.onAudio}
        options={audioOptions}
      />
    </>
  );
}

/** Keep hold duration entry and scrub limits identical across clip and edit inspectors. */
export function ReviewFreezeDuration(props: {
  label?: string;
  inline?: boolean;
  duration: number;
  disabled: boolean;
  onChange(value: number): void;
}) {
  const [value, setValue] = useState(props.duration);
  useEffect(() => setValue(props.duration), [props.duration]);
  const field = {
    label: props.label ?? translate('gallery.videoReview.freezeDuration'),
    unit: 's' as const,
    value,
    min: 0.04,
    max: 600,
    step: 0.01,
    precision: 3,
    disabled: props.disabled,
    onPreviewValue: setValue,
    onCommitValue: props.onChange,
  };
  return props.inline ? (
    <NumericValueField density="compact" {...field} />
  ) : (
    <NumericRow appearance="plain" className="w-full" {...field} />
  );
}

type ReviewEditActionProps = {
  available: boolean;
  hasEdits: boolean;
  busy: boolean;
  phase: 'idle' | 'exporting' | 'publishing';
  progress: number;
  timeEstimate?: VideoProjectExportTimeEstimate | null;
  failed: boolean;
  failureDetail?: string | null | undefined;
  hasResult: boolean;
  retained?: { filename: string; download: () => void } | undefined;
  completion?: ReturnType<typeof import('./use-export').useReviewExport>['completion'];
  onOpenResult?: ((mediaId: string) => void) | undefined;
  settings?: ReactNode;
  progressInParent?: boolean;
  blockersInParent?: boolean;
  fragmentAction?: ReactNode;
  audioUnavailable?: boolean;
  advancedBlockers?: readonly QuickEditExportReason[] | null;
  cameraConflicts?: readonly QuickEditCameraConflict[];
  transitionConflict?: { resultTime: number; sourceStart: number; sourceEnd: number } | undefined;
  onExport(): void;
  onCancel(): void;
  onDownload(): void;
};

function ExportProgress(
  props: Pick<
    ReviewEditActionProps,
    | 'phase'
    | 'failed'
    | 'completion'
    | 'progress'
    | 'settings'
    | 'onCancel'
    | 'onOpenResult'
    | 'timeEstimate'
  >
) {
  const running = props.phase !== 'idle';
  const completion = !running && !props.failed ? props.completion : null;
  const displayedProgress = completion || props.phase === 'publishing' ? 100 : props.progress;

  return running || completion ? (
    <div
      className={`sticky top-0 z-10 space-y-1 bg-[var(--sniptale-color-surface-panel)] py-2
            ${props.settings ? 'border-b border-[var(--sniptale-color-border-soft)]' : ''}`}
      data-ui="gallery.videoReview.exportProgress"
    >
      <div className="flex items-center justify-between gap-2 text-xs" role="status">
        <span>
          {props.phase === 'publishing'
            ? translate('gallery.videoReview.publishing')
            : `${translate('gallery.videoReview.exporting')} ${displayedProgress}%`}
        </span>
        {completion ? (
          <span>{translate('gallery.videoReview.exportFinished')}</span>
        ) : props.phase === 'exporting' ? (
          <ReviewButton
            label={translate('gallery.videoReview.cancelExport')}
            leadingIcon={X}
            className={reviewTextButtonClassName}
            onClick={props.onCancel}
          />
        ) : null}
      </div>
      <div
        role="progressbar"
        aria-label={translate('gallery.videoReview.exporting')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={displayedProgress}
        className="h-1 overflow-hidden rounded-sm bg-[var(--sniptale-color-border-soft)]"
      >
        <div
          className="h-full bg-[var(--sniptale-color-accent)]"
          style={{ width: `${displayedProgress}%` }}
        />
      </div>
      {completion ? (
        <div className="space-y-1 text-xs" role="status">
          <p>
            {translate(
              completion.destination === 'gallery'
                ? 'gallery.videoReview.exportAdded'
                : 'gallery.videoReview.exportCompleted'
            )}
          </p>
          {completion.mediaId && props.onOpenResult ? (
            <ReviewButton
              label={translate('gallery.videoReview.openExportInLibrary')}
              leadingIcon={ExternalLink}
              className={`${reviewTextButtonClassName} !h-auto !min-h-0 !px-0 text-xs underline underline-offset-2`}
              onClick={() => props.onOpenResult?.(completion.mediaId!)}
            />
          ) : null}
        </div>
      ) : (
        <VideoExportTimeHint
          estimate={props.timeEstimate}
          active={props.phase === 'exporting'}
          finishing={props.progress >= 100}
        />
      )}
    </div>
  ) : null;
}

function RetainedExport({ retained }: Pick<ReviewEditActionProps, 'retained'>) {
  const labelId = useId();
  if (!retained) return null;
  return (
    <ReviewButton
      label={retained.filename}
      aria-describedby={labelId}
      leadingIcon={Download}
      className={exportActionButtonClassName}
      onClick={retained.download}
    >
      <span className="min-w-0 text-xs [overflow-wrap:anywhere]">
        <span id={labelId} className="text-[var(--sniptale-color-text-secondary)]">
          {translate('gallery.videoReview.lastSuccessfulExport')}
        </span>
        {' · '}
        <bdi>{retained.filename}</bdi>
      </span>
    </ReviewButton>
  );
}

function renderBlockers(
  blockers: readonly QuickEditExportReason[] | null | undefined,
  cameraConflicts?: readonly QuickEditCameraConflict[],
  transitionConflict?: { resultTime: number; sourceStart: number; sourceEnd: number },
  output?: ExportMode | null
) {
  return blockers?.length ? (
    <div role="status" className="space-y-1 text-xs" data-ui="gallery.videoReview.exportBlockers">
      {output && (
        <strong>{translate(exportKinds.find((kind) => kind.id === output)!.key)} · </strong>
      )}
      {translate('gallery.videoReview.exportAdvancedUnavailable')}{' '}
      {blockers
        .filter((reason) => reason !== 'camera-follow' || !cameraConflicts?.length)
        .map((blocker) => translate(REVIEW_EXPORT_REASON_LABEL[blocker]))
        .join(' · ')}
      {transitionConflict ? (
        <p>
          {translate('gallery.videoReview.cutTransitionConflictLocation')
            .replace('{time}', formatPreciseTime(transitionConflict.resultTime))
            .replace('{start}', formatPreciseTime(transitionConflict.sourceStart))
            .replace('{end}', formatPreciseTime(transitionConflict.sourceEnd))}
        </p>
      ) : null}
      {cameraConflicts?.map((conflict) => (
        <p key={`${conflict.regionId}:${conflict.time}:${conflict.reason}`}>
          {translate('gallery.videoReview.cameraConflictLocation')
            .replace('{start}', formatPreciseTime(conflict.interval.start))
            .replace('{end}', formatPreciseTime(conflict.interval.end))
            .replace('{time}', formatPreciseTime(conflict.time))}{' '}
          {translate(REVIEW_CAMERA_REASON_LABEL[conflict.reason])}
        </p>
      ))}
    </div>
  ) : null;
}

/** Export settings and destination actions share one inspector scroll body. */
export function ReviewEditActions(props: ReviewEditActionProps) {
  const running = props.phase !== 'idle';
  // A local loading failure may be retried explicitly; the writer revalidates before publication.
  const blocked = !!props.advancedBlockers?.some(
    (reason) => reason !== 'action-audio-resource' && reason !== 'font-unavailable'
  );
  const actionDivider = props.settings
    ? 'border-t border-[var(--sniptale-color-border-soft)] pt-2'
    : '';
  return (
    <div className="space-y-2">
      {!props.progressInParent && <ExportProgress {...props} />}
      {props.settings}
      <div
        data-ui="gallery.videoReview.exportActions"
        className={`grid grid-cols-1 gap-2 ${actionDivider}`}
      >
        <div className="review-export-destinations">
          <ProductActionButton
            compact
            aria-label={translate('gallery.videoReview.downloadVideo')}
            className="gap-2"
            disabled={
              running ||
              props.busy ||
              blocked ||
              (props.hasEdits && (!props.available || props.audioUnavailable))
            }
            onClick={props.onDownload}
          >
            <Download size={16} />
            <span>{translate('gallery.videoReview.downloadVideo')}</span>
          </ProductActionButton>
          <ProductActionButton
            compact
            tone="secondary"
            aria-label={translate('gallery.videoReview.exportVideo')}
            className="gap-2"
            disabled={
              !props.available || props.busy || running || props.audioUnavailable || blocked
            }
            onClick={props.onExport}
          >
            <FileVideo size={16} aria-hidden="true" />
            <span>{translate('gallery.videoReview.exportVideo')}</span>
          </ProductActionButton>
        </div>
        <RetainedExport retained={props.retained} />
        {props.fragmentAction}
      </div>
      {props.failed ? (
        <p role="alert" className="text-xs text-[var(--sniptale-color-danger)]">
          {props.failureDetail ?? translate('gallery.videoReview.exportFailed')}
        </p>
      ) : null}
      {props.audioUnavailable ? (
        <p role="status" className="text-xs">
          {translate('gallery.videoReview.speedAudioUnavailable')}
        </p>
      ) : null}
      {!props.blockersInParent &&
        renderBlockers(props.advancedBlockers, props.cameraConflicts, props.transitionConflict)}
    </div>
  );
}

/** A range-only fragment affordance; unavailable or fully removed intervals cannot be rendered. */
export function ReviewFragmentAction(props: {
  selection: Parameters<typeof createReviewFragment>[0]['selection'];
  mode?: 'download' | 'preview' | 'pin' | 'compare';
  snapToKeyframes?: boolean;
  showLabel?: boolean;
  persistent?: boolean;
  iconOnly?: boolean;
  index: ReviewMediaIndex | null;
  edits: readonly ReviewEdit[];
  busy: boolean;
  onDownload(
    selection: ReviewFragmentSelection,
    anchor?: HTMLButtonElement,
    displayRange?: { start: number; end: number }
  ): void;
}) {
  const { selection, index, edits } = props;
  const effectiveEdits = useMemo(
    () => (props.snapToKeyframes === true ? resolveQuickEditEffectiveEdits(edits, 'basic') : edits),
    [edits, props.snapToKeyframes]
  );
  const preview = props.mode === 'preview';
  const compare = props.mode === 'compare';
  const pin = props.mode === 'pin';
  const fragment = useMemo(
    () =>
      index
        ? createReviewFragment({
            selection,
            duration: index.duration,
            boundaries: index.boundaries,
            snapToKeyframes: props.snapToKeyframes !== false,
            edits: effectiveEdits,
          })
        : null,
    [selection, index, effectiveEdits, props.snapToKeyframes]
  );
  if (selection.kind !== 'range' && !props.persistent) return null;
  const audioUnavailable =
    !!index?.audioCodec &&
    !index.processedAudioCodec &&
    fragment?.edits.some((edit) => edit.kind === 'speed');
  const hint = translate(
    pin || compare
      ? 'gallery.videoReview.renderProfile.trialHint'
      : preview
        ? 'gallery.videoReview.quickPreviewSelectionHint'
        : props.snapToKeyframes === false
          ? 'gallery.videoReview.downloadExactSelectionHint'
          : 'gallery.videoReview.downloadSelectionHint'
  );
  const rangeLabel = fragment
    ? `${formatPreciseTime(fragment.start)} – ${formatPreciseTime(fragment.end)}`
    : '';
  const label = translate(
    pin
      ? 'gallery.videoReview.renderProfile.pin'
      : compare
        ? 'gallery.videoReview.renderProfile.compare'
        : preview
          ? 'gallery.videoReview.quickPreviewSelection'
          : props.showLabel
            ? 'gallery.videoReview.exportSelection'
            : 'gallery.videoReview.downloadSelection'
  );
  return (
    <ReviewButton
      label={label}
      toolbarLabel={
        props.showLabel || props.iconOnly
          ? undefined
          : translate('gallery.videoReview.toolbarFragment')
      }
      title={rangeLabel && !props.showLabel ? `${rangeLabel}. ${hint}` : hint}
      disabled={!fragment || props.busy || audioUnavailable}
      className={props.showLabel ? exportActionButtonClassName : plain}
      onClick={(event) => {
        if (selection.kind === 'range')
          props.onDownload(
            selection,
            event.currentTarget,
            fragment ? { start: fragment.start, end: fragment.end } : undefined
          );
      }}
    >
      {pin ? (
        <Pin size={16} aria-hidden="true" />
      ) : preview || compare ? (
        <MonitorPlay size={16} aria-hidden="true" />
      ) : (
        <Download size={16} />
      )}
      {props.showLabel ? (
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span>{label}</span>
          {rangeLabel && !pin && (
            <span className="text-[var(--sniptale-color-text-secondary)] tabular-nums">
              {rangeLabel}
            </span>
          )}
        </span>
      ) : null}
    </ReviewButton>
  );
}

/** Show only edited choices, always in pinned A to current B order. */
export function trialDescription([first, current]: PreviewComparison) {
  const qualities = {
    LOW: 'videoEditor.exportDialog.qualityLow',
    MEDIUM: 'videoEditor.exportDialog.qualityMedium',
    HIGH: 'videoEditor.exportDialog.qualityHigh',
    ULTRA: 'videoEditor.exportDialog.qualityUltra',
  } as const;
  const enhancements = {
    off: 'videoEditor.exportDialog.detailEnhancementOff',
    'bicubic-sharpen': 'videoEditor.exportDialog.detailEnhancementBicubic',
    'clark-x2': 'videoEditor.exportDialog.detailEnhancementClark',
  } as const;
  const codecs = { avc: 'H.264', hevc: 'H.265 / HEVC', vp8: 'VP8', vp9: 'VP9', av1: 'AV1' };
  const auto = translate('gallery.videoReview.sequenceAuto');
  const changes: string[] = [];
  function add<const T>(key: TranslationKey | null, left: T, right: T, show: (value: T) => string) {
    if (left === right) return;
    const values = `${show(left)} → ${show(right)}`;
    changes.push(key ? `${translate(key)} (${values})` : values);
  }
  const a = first.settings;
  const b = current.settings;
  add('gallery.videoReview.renderProfile.label', first.preset, current.preset, (preset) =>
    translate(`gallery.videoReview.renderProfile.${preset}`)
  );
  add('gallery.videoReview.renderProfile.target', first.targetBytes, current.targetBytes, (bytes) =>
    bytes ? formatNumber(bytes / 1024 ** 2, { maximumFractionDigits: 2 }, getCurrentLocale()) : '—'
  );
  add('videoEditor.exportDialog.formatLabel', a.format, b.format, (value) =>
    value === 'webm' ? 'WebM' : (value?.toUpperCase() ?? auto)
  );
  add('gallery.videoReview.exportCodec', a.codec, b.codec, (codec) =>
    codec ? codecs[codec] : auto
  );
  add(
    'videoEditor.exportDialog.resolutionLabel',
    a.resolution ?? 'SOURCE',
    b.resolution ?? 'SOURCE',
    (value) =>
      value === 'SOURCE' ? translate('gallery.videoReview.exportSceneSize') : value.toLowerCase()
  );
  add(null, a.frameRate, b.frameRate, (rate) =>
    rate
      ? translate('gallery.videoReview.renderProfile.fps').replace('{value}', String(rate))
      : translate('gallery.videoReview.exportSourceRate')
  );
  add('gallery.videoReview.exportQuality', a.quality, b.quality, (quality) =>
    quality ? translate(qualities[quality]) : auto
  );
  add(
    'videoEditor.exportDialog.detailEnhancementLabel',
    a.detailEnhancement ?? 'off',
    b.detailEnhancement ?? 'off',
    (mode) => translate(enhancements[mode])
  );
  return changes.length ? `A → B · ${changes.join(' · ')}` : null;
}

type CompareProfiles = (
  selection: ReviewFragmentSelection,
  anchor: HTMLButtonElement,
  displayRange: { start: number; end: number },
  profiles: PreviewComparison
) => void;

function ComparisonAction({
  exporter,
  fragment,
  busy,
  pinLocked,
  first,
  onPin,
  onCompare,
}: {
  exporter: Parameters<typeof ReviewRenderOptions>[0]['exporter'];
  fragment: { selection: ReviewFragmentSelection; edits: readonly ReviewEdit[] };
  busy: boolean;
  pinLocked: boolean;
  first: SavedRenderPreset | null;
  onPin(profile: SavedRenderPreset | null): void;
  onCompare: CompareProfiles;
}) {
  const group = useRef<HTMLDivElement>(null);
  const previous = useRef(first);
  useLayoutEffect(() => {
    if (previous.current === first) return;
    previous.current = first;
    // Pinning disables the trigger. Unpinning removes it. Follow the toggle in either case.
    group.current?.querySelector<HTMLButtonElement>('button:enabled')?.focus();
  }, [first]);
  const profile = exporter.profile;
  if (!profile) return null;
  const current = parseSavedRenderPreset({
    version: 1,
    preset: profile.preset,
    ...(profile.preset === 'size' ? { targetBytes: profile.targetBytes } : {}),
    settings: exporter.renderSettings,
  });
  const summary = first && current && trialDescription([first, current]);
  const unchanged = first && current && summary === null;
  return (
    <div ref={group} data-ui="gallery.videoReview.compareSettings" className="min-w-0 space-y-1">
      {first && (
        <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
          <span className="min-w-0">
            {summary ?? `A · ${translate(`gallery.videoReview.renderProfile.${first.preset}`)}`}
          </span>
          <ReviewButton
            label={translate('gallery.videoReview.renderProfile.unpin')}
            leadingIcon={PinOff}
            className={reviewTextButtonClassName}
            disabled={pinLocked}
            onClick={() => onPin(null)}
          />
        </div>
      )}
      <ReviewFragmentAction
        showLabel
        mode={first ? 'compare' : 'pin'}
        selection={fragment.selection}
        edits={fragment.edits}
        index={exporter.index}
        snapToKeyframes={false}
        busy={busy || !current || !!unchanged}
        onDownload={(selection, anchor, range) => {
          if (!current || !anchor || !range) return;
          if (!first) onPin(current);
          else onCompare(selection, anchor, range, [first, current]);
        }}
      />
      <p className="text-xs text-[var(--sniptale-color-text-secondary)]">
        {translate(
          unchanged
            ? 'gallery.videoReview.renderProfile.changeForB'
            : 'gallery.videoReview.renderProfile.trialHint'
        )}
      </p>
    </div>
  );
}

const exportKinds = [
  { id: 'video', key: 'gallery.videoReview.exportModeVideo', icon: FileVideo },
  { id: 'frame', key: 'gallery.videoReview.exportModeFrame', icon: Image },
  { id: 'audio', key: 'gallery.videoReview.exportModeAudio', icon: AudioLines },
  { id: 'animation', key: 'gallery.videoReview.exportModeAnimation', icon: Film },
] as const;

/** Closed groups do not observe the stage or sample an estimate. Values live above both views. */
function ExportGroup({
  id,
  label,
  children,
}: {
  id: ExportMode;
  label: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useInspectorDisclosure('export:' + id, id === 'video');
  return (
    <InspectorDisclosureView
      label={label}
      level="section"
      dataUi="gallery.videoReview.disclosure"
      bodyClassName="review-inspector-section-body"
      open={open}
      onOpenChange={setOpen}
    >
      {open && children}
    </InspectorDisclosureView>
  );
}

/** Choosing a tab does not transfer a prior attempt or its blockers to that tab. */
export function ReviewInspectorActions({
  exporter,
  advanced,
  hasEdits,
  busy,
  composerBusy,
  onExport,
  onOpenResult,
  toolKey,
  fragmentAction: suppliedFragmentAction,
  onCompare,
  fragment,
}: {
  exporter: Parameters<typeof ReviewRenderOptions>[0]['exporter'];
  advanced: boolean;
  hasEdits: boolean;
  busy: boolean;
  composerBusy: boolean;
  onExport(): void;
  onOpenResult: ((mediaId: string) => void) | undefined;
  toolKey: string;
  fragmentAction?: ReactNode;
  onCompare?: CompareProfiles;
  fragment?: { selection: ReviewFragmentSelection; edits: readonly ReviewEdit[] } | undefined;
}) {
  const all = useAllInspectorSections();
  const [exportMode, setExportMode] = useState<ExportMode>('video');
  const [attempt, setAttempt] = useState<ExportMode | null>(null);
  function selectOutput(mode: ExportMode) {
    setExportMode(mode);
    setAttempt(mode);
  }
  const options = useMaterialExportOptions(exporter, !!fragment);
  const [first, setFirst] = useState<SavedRenderPreset | null>(null);
  const canCompare = advanced && !!fragment && !!onCompare;
  useEffect(() => {
    if (!canCompare) setFirst(null);
  }, [canCompare]);
  const { dismissCompletion } = exporter;
  useEffect(() => () => dismissCompletion(), [dismissCompletion, toolKey]);
  const exportPlan = exporter.plan();
  const checkingCodecs = exporter.checkingCodecs;
  const materialSupported = typeof exporter.exportMaterial === 'function';
  const modeDisabled = busy || composerBusy || exporter.phase !== 'idle' || exporter.previewActive;
  const fragmentBusy =
    modeDisabled ||
    checkingCodecs ||
    (!!fragment && exporter.plan(fragment.selection).kind === 'unavailable');
  const downloadSelection: Parameters<typeof ReviewFragmentAction>[0]['onDownload'] =
    exporter.downloadSelection;
  const fragmentAction =
    suppliedFragmentAction ??
    (fragment ? (
      <>
        <ReviewFragmentAction
          showLabel
          selection={fragment.selection}
          edits={fragment.edits}
          index={exporter.index}
          snapToKeyframes={!advanced}
          busy={fragmentBusy}
          onDownload={(...args) => {
            selectOutput('video');
            downloadSelection(...args);
          }}
        />
        {advanced && onCompare && (
          <ComparisonAction
            exporter={exporter}
            fragment={fragment}
            busy={fragmentBusy}
            pinLocked={modeDisabled}
            first={first}
            onPin={setFirst}
            onCompare={onCompare}
          />
        )}
      </>
    ) : null);
  const mix = <ReviewMixExport selection={fragment?.selection} disabled={modeDisabled} />;
  const settings = advanced ? (
    <ReviewRenderOptions
      mix={mix}
      exporter={exporter}
      busy={
        busy ||
        composerBusy ||
        checkingCodecs ||
        exporter.phase !== 'idle' ||
        exporter.previewActive
      }
    />
  ) : null;
  const video = (
    <div className="min-w-0 space-y-2">
      {!advanced || !exporter.index || !exporter.renderSettings ? mix : null}
      <ReviewEditActions
        settings={settings}
        progressInParent
        blockersInParent={all && attempt === 'video' && !!exporter.blocked?.length}
        fragmentAction={fragmentAction}
        available={!!exporter.index && exporter.index.boundaries.length >= 2}
        hasEdits={hasEdits}
        busy={
          busy ||
          composerBusy ||
          checkingCodecs ||
          exporter.previewActive ||
          !!exporter.profile?.budgetTooSmall
        }
        phase={exporter.phase}
        progress={exporter.progress}
        timeEstimate={exporter.timeEstimate}
        failed={!all && attempt === 'video' && exporter.failed}
        failureDetail={exporter.failureDetail}
        hasResult={!!exporter.result}
        onOpenResult={onOpenResult}
        advancedBlockers={
          checkingCodecs
            ? null
            : exportPlan.kind === 'unavailable'
              ? exportPlan.reasons
              : attempt === 'video'
                ? exporter.blocked
                : null
        }
        cameraConflicts={attempt === 'video' ? exporter.cameraConflicts : []}
        transitionConflict={attempt === 'video' ? exporter.transitionConflict : undefined}
        onExport={() => {
          selectOutput('video');
          onExport();
        }}
        onCancel={exporter.cancel}
        onDownload={() => {
          selectOutput('video');
          void exporter.download();
        }}
      />

      {advanced && exporter.desktop ? (
        <BackgroundExportPanels
          workspace={exporter.desktop}
          settings={exporter.renderSettings}
          preset={exporter.profile?.preset}
          disabled={modeDisabled}
          onOpenResult={onOpenResult}
        />
      ) : null}
    </div>
  );
  const sections = exportKinds.map(({ id, icon, key }) => {
    const label = translate(key);
    const content =
      id === 'video' ? (
        video
      ) : (
        <ReviewMaterialExportPanel
          kind={id}
          options={options}
          active={attempt === id}
          parentReportsFailure={all}
          mix={
            id === 'audio' ? (
              <ReviewMixExport selection={fragment?.selection} disabled={modeDisabled} audioOnly />
            ) : null
          }
          exporter={exporter}
          busy={busy || composerBusy || checkingCodecs || exporter.previewActive}
          fragment={fragment}
          onExportMaterial={(material) => {
            selectOutput(id);
            void exporter.exportMaterial(material);
          }}
          renderBlockers={renderBlockers}
        />
      );
    return {
      id,
      label,
      icon,
      content,
      layout: 'workspace' as const,
      allContent: (
        <ExportGroup id={id} label={label}>
          {content}
        </ExportGroup>
      ),
    };
  });
  return (
    <div className="min-w-0 space-y-2">
      <ExportProgress
        phase={exporter.phase}
        failed={exporter.failed}
        completion={!attempt || attempt === 'video' ? exporter.completion : null}
        progress={exporter.progress}
        settings={settings}
        onCancel={exporter.cancel}
        onOpenResult={onOpenResult}
        timeEstimate={exporter.timeEstimate}
      />
      {(!attempt || all) && exporter.failed && (
        <p role="alert" className="text-xs text-[var(--sniptale-color-danger)]">
          {translate(
            exportKinds.find((kind) => kind.id === attempt)?.key ??
              'gallery.videoReview.lastExportAttempt'
          )}
          {' · '}
          {exporter.failureDetail ?? translate('gallery.videoReview.exportFailed')}
        </p>
      )}
      {((all && attempt) || (!attempt && exportPlan.kind !== 'unavailable')) &&
        renderBlockers(
          exporter.blocked,
          exporter.cameraConflicts,
          exporter.transitionConflict,
          attempt
        )}
      <RetainedExport retained={exporter.retained} />
      {materialSupported ? (
        <div data-ui="gallery.videoReview.exportMode">
          <ReviewInspectorSectionNavigationVariantContext value="track">
            <ReviewInspectorSections
              sections={sections}
              selection={{
                id: exportMode,
                disabled: modeDisabled,
                onChange: (value) => {
                  const target = exportKinds.find((item) => item.id === value);
                  if (!target || modeDisabled || target.id === exportMode) return;
                  dismissCompletion();
                  setExportMode(target.id);
                },
              }}
            />
          </ReviewInspectorSectionNavigationVariantContext>
        </div>
      ) : (
        video
      )}
    </div>
  );
}
