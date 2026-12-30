import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { RefreshCw, CircleDot, CircleHelp, Download, RotateCcw, Square } from 'lucide-react';
import type { PreviewRendererStatus } from '../../features/video/preview/preferences';
import { InspectorParameterRow } from '../../ui/compact-inspector-controls/layout';
import { useBackgroundPalette } from './background-paints';
import type { useReviewWorkspaceColor } from './workspace-color';
import {
  ColorField,
  ToggleField,
  SegmentedRow,
  SelectField,
} from '../../ui/compact-inspector-controls';
import { translate, useAppLocale } from '../../platform/i18n';
import {
  QUICK_PREVIEW_RASTER_PRESETS,
  QUICK_PREVIEW_FRAME_RATES,
  type QuickPreviewPreferences,
} from '../../features/video/preview/quick-preferences';
import type { useReviewPreviewPreferences } from './use-preview-preferences';
import {
  ReviewButton,
  ReviewDetails,
  reviewIconButtonClassName,
  reviewSelectFieldClassName,
  reviewTextButtonClassName,
} from './controls';
import {
  createReviewPreviewPerformance,
  type PreviewDiagnosticStatus,
  type PreviewPerformanceClockObservation,
  type ReviewPreviewPerformance,
} from './preview-performance';
import { downloadPreviewPerformanceArchive } from './preview-performance-archive';

/** Runtime supplies actual dimensions; this panel owns no rendering or persisted project state. */
type ReviewPreviewInspectorBinding = {
  workspaceColor?: ReturnType<typeof useReviewWorkspaceColor>;
  preferences: QuickPreviewPreferences;
  status: ReturnType<typeof useReviewPreviewPreferences>['status'];
  rendererStatus?: PreviewRendererStatus | null;
  actualRaster: { width: number; height: number } | null;
  diagnostics?: ReviewPreviewPerformance | undefined;
  readDiagnosticPosition?: (() => Parameters<ReviewPreviewPerformance['start']>[0]) | undefined;
  disabled?: boolean | undefined;
  onChange(patch: Partial<QuickPreviewPreferences>): void;
  onReset(): void;
  onRetry(): void;
};

/** Contextual disclosure for the preview-only notice without crowding controls. */
function PreviewScopeHelp({ disabled }: { disabled?: boolean | undefined }) {
  const id = useId();
  const [mode, setMode] = useState<'' | 'hover' | 'focus' | 'pin'>('');
  const open = Boolean(mode) && !disabled;
  return (
    <span
      className="inline-flex"
      data-ui="gallery.videoReview.previewHelp"
      onPointerLeave={() => setMode((current) => (current === 'hover' ? '' : current))}
    >
      <button
        type="button"
        disabled={disabled}
        aria-label={translate('gallery.videoReview.previewOnly')}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        className={[
          'group inline-flex size-6 items-center justify-center rounded-[var(--sniptale-editor-radius,6px)]',
          'outline-none disabled:cursor-default disabled:opacity-40',
        ].join(' ')}
        onPointerEnter={(event) => {
          if (event.pointerType !== 'touch') setMode((current) => current || 'hover');
        }}
        onFocus={(event) => {
          if (event.currentTarget.matches(':focus-visible')) setMode('focus');
        }}
        onBlur={() => setMode('')}
        onClick={() => setMode((current) => (current === 'pin' ? '' : 'pin'))}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && mode) {
            event.stopPropagation();
            event.preventDefault();
            setMode('');
          }
        }}
      >
        <CircleHelp
          size={15}
          aria-hidden="true"
          className={
            open
              ? 'shrink-0 text-[var(--sniptale-color-accent)]'
              : [
                  'shrink-0 text-[var(--sniptale-color-text-secondary)]',
                  'group-hover:text-[var(--sniptale-color-accent)]',
                  'group-focus-visible:text-[var(--sniptale-color-accent)]',
                ].join(' ')
          }
        />
      </button>
      {open ? (
        <span
          id={id}
          role="tooltip"
          className={[
            'absolute top-full left-0 z-20 mt-1 w-full max-w-[290px] whitespace-normal',
            'rounded-[var(--sniptale-editor-radius,6px)] border border-[var(--sniptale-color-border-soft)]',
            'bg-[var(--sniptale-color-surface-panel)] px-3 py-2 text-xs leading-4',
            'text-[var(--sniptale-color-text-primary)] shadow-[0_3px_14px_rgba(0,0,0,0.14)]',
          ].join(' ')}
        >
          {translate('gallery.videoReview.previewOnly')}
        </span>
      ) : null}
    </span>
  );
}

const previewCommand = reviewTextButtonClassName + ' review-inspector-parameter-command';
const diagnosticNotices = {
  recording: 'gallery.videoReview.previewDiagnosticActive',
  saving: 'gallery.videoReview.previewDiagnosticSaving',
  limit: 'gallery.videoReview.previewDiagnosticLimit',
  failed: 'gallery.videoReview.previewDiagnosticFailed',
} as const;

function PreviewRendererDetails(props: ReviewPreviewInspectorBinding) {
  const status = useSyncExternalStore<PreviewDiagnosticStatus>(
    props.diagnostics?.subscribe ?? (() => () => {}),
    props.diagnostics?.readStatus ?? (() => 'idle')
  );
  return (
    <>
      <ReviewDetails
        preferenceId="preview:renderer-diagnostics"
        label={translate('gallery.videoReview.previewRendererDiagnostics')}
      >
        <InspectorParameterRow
          className="relative"
          label={translate('editor.scene.previewRenderer')}
          labelAccessory={<PreviewScopeHelp disabled={props.disabled} />}
        >
          <SegmentedRow
            columns={2}
            ariaLabel={translate('editor.scene.previewRenderer')}
            value={props.preferences.renderer}
            options={[
              {
                value: 'gpu',
                label: translate('editor.scene.previewRendererGpu'),
                disabled: props.disabled === true,
              },
              {
                value: 'legacy',
                label: translate('editor.scene.previewRendererLegacy'),
                disabled: props.disabled === true,
              },
            ]}
            onChange={(renderer: QuickPreviewPreferences['renderer']) =>
              props.onChange({ renderer })
            }
          />
        </InspectorParameterRow>
        {props.diagnostics ? (
          <PreviewDiagnosticRecordingControl
            diagnostics={props.diagnostics}
            status={status}
            readPosition={props.readDiagnosticPosition}
            disabled={props.disabled}
          />
        ) : null}
        <ReviewButton
          label={translate('gallery.videoReview.previewReset')}
          className={previewCommand}
          disabled={props.disabled}
          onClick={props.onReset}
        >
          <RotateCcw size={15} aria-hidden="true" />
          <span>{translate('gallery.videoReview.previewReset')}</span>
        </ReviewButton>
      </ReviewDetails>
      {status !== 'idle' ? (
        <p
          role="status"
          className={
            status === 'saving'
              ? 'review-inspector-notice [details[open]+&]:hidden'
              : 'review-inspector-notice'
          }
        >
          {translate(diagnosticNotices[status])}
        </p>
      ) : null}
      {props.preferences.renderer === 'gpu' && props.rendererStatus?.fallback ? (
        <p role="status" className="review-inspector-notice">
          {translate(
            props.rendererStatus.fallback === 'device-failed'
              ? 'editor.scene.previewRendererFailed'
              : 'editor.scene.previewRendererUnavailable'
          )}
        </p>
      ) : null}
    </>
  );
}

/** Local workstation preferences remain independent of scene and export settings. */
export function ReviewPreviewInspector(props: ReviewPreviewInspectorBinding) {
  const palette = useBackgroundPalette();
  useAppLocale();
  const label = (
    key: 'previewResolution' | 'previewFrameRate' | 'previewPaused' | 'previewShowFrameRate'
  ) => translate(`gallery.videoReview.${key}`);
  return (
    <div className="sniptale-inspector-columns">
      <div className="sniptale-parameter-stack">
        <SelectField
          className={reviewSelectFieldClassName}
          label={label('previewResolution')}
          disabled={props.disabled}
          value={props.preferences.rasterPreset}
          options={QUICK_PREVIEW_RASTER_PRESETS.map((value) => ({
            value,
            label: value === 'current' ? translate('gallery.videoReview.previewCurrent') : value,
          }))}
          onChange={(rasterPreset: QuickPreviewPreferences['rasterPreset']) =>
            props.onChange({ rasterPreset })
          }
        />
        <InspectorParameterRow label={translate('gallery.videoReview.previewActualRaster')}>
          <output
            className="block w-full whitespace-nowrap text-right text-[13px] font-normal tabular-nums
            text-[var(--sniptale-color-text-primary)]"
            aria-label={translate('gallery.videoReview.previewActualRaster')}
          >
            {props.actualRaster
              ? `${props.actualRaster.width} × ${props.actualRaster.height}`
              : '—'}
          </output>
        </InspectorParameterRow>

        <div title={translate('gallery.videoReview.previewFrameRateLimit')}>
          <SelectField
            className={reviewSelectFieldClassName}
            label={label('previewFrameRate')}
            disabled={props.disabled}
            value={props.preferences.frameRate}
            options={QUICK_PREVIEW_FRAME_RATES.map((value) => ({
              value,
              label:
                value === 'current'
                  ? translate('gallery.videoReview.previewCurrent')
                  : `≤ ${value} FPS`,
            }))}
            onChange={(frameRate: QuickPreviewPreferences['frameRate']) =>
              props.onChange({ frameRate })
            }
          />
        </div>
        <SegmentedRow
          columns={2}
          label={label('previewPaused')}
          ariaLabel={label('previewPaused')}
          value={props.preferences.pausedQuality}
          options={[
            {
              value: 'same',
              label: translate('gallery.videoReview.previewPausedSame'),
              disabled: props.disabled === true,
            },
            {
              value: 'detailed',
              label: translate('gallery.videoReview.previewPausedDetailed'),
              disabled: props.disabled === true,
            },
          ]}
          onChange={(pausedQuality: QuickPreviewPreferences['pausedQuality']) =>
            props.onChange({ pausedQuality })
          }
        />
      </div>
      <div className="sniptale-parameter-stack">
        <div data-ui="gallery.videoReview.previewShowFrameRate">
          <ToggleField
            label={label('previewShowFrameRate')}
            value={props.preferences.showFrameRate}
            disabled={props.disabled}
            onChange={(showFrameRate) => props.onChange({ showFrameRate })}
          />
        </div>
        {props.workspaceColor?.value ? (
          <ColorField
            key={props.workspaceColor.theme}
            label={translate('gallery.videoReview.workspaceColor')}
            title={translate('gallery.videoReview.workspaceColor')}
            value={props.workspaceColor.value}
            disabled={props.disabled === true}
            palette={palette}
            paletteInPicker
            allowAlpha={false}
            allowTransparent={false}
            onChange={props.workspaceColor.change}
            onPreviewChange={props.workspaceColor.preview}
            onPreviewReset={props.workspaceColor.cancel}
            valueAccessory={
              props.workspaceColor.canReset ? (
                <ReviewButton
                  label={translate('gallery.videoReview.workspaceColorAutomatic')}
                  className={reviewIconButtonClassName}
                  disabled={props.disabled}
                  onClick={props.workspaceColor.reset}
                >
                  <RotateCcw size={15} aria-hidden="true" />
                </ReviewButton>
              ) : null
            }
          />
        ) : null}
        <PreviewRendererDetails {...props} />
        {props.status === 'session-only' ? (
          <div role="status" className="review-inspector-notice flex flex-col items-start gap-2">
            <span>{translate('gallery.videoReview.previewSessionOnly')}</span>
            <ReviewButton
              leadingIcon={RefreshCw}
              label={translate('gallery.videoReview.retry')}
              disabled={props.disabled}
              onClick={props.onRetry}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}

function PreviewDiagnosticRecordingControl({
  diagnostics,
  status,
  readPosition,
  disabled,
}: {
  diagnostics: ReviewPreviewPerformance;
  status: PreviewDiagnosticStatus;
  readPosition?: (() => Parameters<ReviewPreviewPerformance['start']>[0]) | undefined;
  disabled?: boolean | undefined;
}) {
  const recording = status === 'recording' || status === 'limit';
  const label = recording
    ? translate('gallery.videoReview.previewDiagnosticStop')
    : status === 'saving'
      ? translate('gallery.videoReview.previewDiagnosticSaving')
      : status === 'failed'
        ? translate('gallery.videoReview.previewDiagnosticRetry')
        : translate('gallery.videoReview.previewDiagnosticStart');
  const Icon = recording ? Square : status === 'idle' ? CircleDot : Download;
  return (
    <ReviewButton
      data-ui="gallery.videoReview.previewDiagnosticRecordingButton"
      label={label}
      title={
        recording
          ? translate('gallery.videoReview.previewDiagnosticStopHint')
          : status === 'idle'
            ? translate('gallery.videoReview.previewDiagnosticStartHint')
            : label
      }
      disabled={status === 'saving' || (disabled && !recording && status !== 'failed')}
      className={previewCommand}
      onClick={() => {
        if (recording) void diagnostics.stop();
        else if (status === 'failed') void diagnostics.retry();
        else diagnostics.start(readPosition?.());
      }}
    >
      <Icon size={15} aria-hidden="true" />
      <span>{label}</span>
    </ReviewButton>
  );
}

/** Joins the preview preference controls while preserving each preference owner's reset. */
function ReviewPreviewSettingsBinding(props: {
  workspaceColor: ReturnType<typeof useReviewWorkspaceColor>;
  preferences: ReturnType<typeof useReviewPreviewPreferences>;
  actualRaster: ReviewPreviewInspectorBinding['actualRaster'];
  rendererStatus: PreviewRendererStatus | null;
  diagnostics: ReviewPreviewPerformance;
  readDiagnosticPosition?: (() => Parameters<ReviewPreviewPerformance['start']>[0]) | undefined;
}) {
  return (
    <ReviewPreviewInspector
      workspaceColor={props.workspaceColor}
      preferences={props.preferences.preferences}
      status={props.preferences.status}
      actualRaster={props.actualRaster}
      rendererStatus={props.rendererStatus}
      diagnostics={props.diagnostics}
      readDiagnosticPosition={props.readDiagnosticPosition}
      onChange={props.preferences.change}
      onReset={() => {
        props.preferences.reset();
        props.workspaceColor.reset();
      }}
      onRetry={props.preferences.retry}
    />
  );
}

/** Owns the transient renderer reports shown by local preview preferences. */
export function useReviewPreviewInspector(props: {
  preferences: ReturnType<typeof useReviewPreviewPreferences>;
  rendererStatus: PreviewRendererStatus | null;
  workspaceColor: ReturnType<typeof useReviewWorkspaceColor>;
  readDiagnosticPosition?: (() => Parameters<ReviewPreviewPerformance['start']>[0]) | undefined;
  readDiagnosticClock?: (() => PreviewPerformanceClockObservation | undefined) | undefined;
}) {
  const { readDiagnosticClock, ...inspectorProps } = props;
  const [raster, setRaster] = useState<{ width: number; height: number } | null>(null);
  const readDiagnosticClockRef = useRef(readDiagnosticClock);
  readDiagnosticClockRef.current = readDiagnosticClock;
  const [diagnostics] = useState(() =>
    createReviewPreviewPerformance({
      save: downloadPreviewPerformanceArchive,
      readClock: () => readDiagnosticClockRef.current?.(),
    })
  );
  useEffect(() => {
    diagnostics.activate();
    return () => diagnostics.dispose();
  }, [diagnostics]);
  return {
    setRaster,
    raster,
    diagnostics,
    inspector: (
      <ReviewPreviewSettingsBinding
        {...inspectorProps}
        actualRaster={raster}
        diagnostics={diagnostics}
      />
    ),
  };
}
