import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { BarChart2, Check, CircleHelp } from 'lucide-react';
import type { PreviewRendererStatus } from '../../features/video/preview/preferences';
import { InspectorParameterRow } from '../../ui/compact-inspector-controls/layout';
import type { useReviewWorkspaceColor } from './workspace-color';
import { ColorField, SegmentedRow, SelectField } from '../../ui/compact-inspector-controls';
import { translate, useAppLocale } from '../../platform/i18n';
import {
  QUICK_PREVIEW_RASTER_PRESETS,
  QUICK_PREVIEW_FRAME_RATES,
  type QuickPreviewPreferences,
} from '../../features/video/preview/quick-preferences';
import type { useReviewPreviewPreferences } from './use-preview-preferences';
import { ReviewButton, reviewSelectFieldClassName, reviewTextButtonClassName } from './controls';
import {
  createReviewPreviewPerformance,
  type PreviewPerformanceClockObservation,
  type ReviewPreviewPerformance,
} from './preview-performance';
import { downloadPreviewPerformanceArchive } from './preview-performance-archive';

/** Runtime supplies actual dimensions; this panel owns no rendering or persisted project state. */
type ReviewPreviewInspectorBinding = {
  workspaceColor?: ReturnType<typeof useReviewWorkspaceColor>;
  projectFailed?: boolean;
  onProjectRetry?: () => void;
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
    <div
      className="relative px-2 py-0.5"
      data-ui="gallery.videoReview.previewHelp"
      onPointerLeave={() => setMode((current) => (current === 'hover' ? '' : current))}
    >
      <button
        type="button"
        disabled={disabled}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        className={[
          'group inline-flex h-7 items-center gap-1.5 rounded-[var(--sniptale-editor-radius,6px)]',
          'text-[13px] font-semibold leading-4 text-[var(--sniptale-color-text-primary)]',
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
        <span>{translate('editor.scene.previewRenderer')}</span>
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
            'absolute top-full left-2 z-20 mt-1 max-w-[min(calc(100%-16px),290px)]',
            'rounded-[var(--sniptale-editor-radius,6px)] border border-[var(--sniptale-color-border-soft)]',
            'bg-[var(--sniptale-color-surface-panel)] px-3 py-2 text-xs leading-4',
            'text-[var(--sniptale-color-text-primary)] shadow-[0_3px_14px_rgba(0,0,0,0.14)]',
          ].join(' ')}
        >
          {translate('gallery.videoReview.previewOnly')}
        </span>
      ) : null}
    </div>
  );
}

/** Local workstation preferences remain independent of scene and export settings. */
export function ReviewPreviewInspector(props: ReviewPreviewInspectorBinding) {
  useAppLocale();
  const label = (
    key: 'previewResolution' | 'previewFrameRate' | 'previewPaused' | 'previewShowFrameRate'
  ) => translate(`gallery.videoReview.${key}`);
  return (
    <div className="sniptale-inspector-columns">
      <div className="sniptale-parameter-stack">
        <PreviewScopeHelp disabled={props.disabled} />
        <SegmentedRow
          layout="stacked"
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
          onChange={(renderer: QuickPreviewPreferences['renderer']) => props.onChange({ renderer })}
        />
        {props.preferences.renderer === 'gpu' && props.rendererStatus?.fallback ? (
          <p role="status" className="review-inspector-notice">
            {translate(
              props.rendererStatus.fallback === 'device-failed'
                ? 'editor.scene.previewRendererFailed'
                : 'editor.scene.previewRendererUnavailable'
            )}
          </p>
        ) : null}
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
          layout="stacked"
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
        <ReviewButton
          data-ui="gallery.videoReview.previewShowFrameRate"
          label={label('previewShowFrameRate')}
          aria-pressed={props.preferences.showFrameRate}
          disabled={props.disabled}
          className={[
            'w-full !justify-start !border !border-solid !border-[var(--sniptale-color-border-soft)]',
            '!bg-[var(--sniptale-color-field)] text-left !text-[var(--sniptale-color-text-secondary)]',
            'enabled:hover:!border-[var(--sniptale-color-border-strong)]',
            'enabled:hover:!bg-[var(--sniptale-color-surface-hover)]',
            'aria-pressed:!text-[var(--sniptale-color-text-primary)]',
            '[&>.review-command-content]:w-full',
          ].join(' ')}
          onClick={() => props.onChange({ showFrameRate: !props.preferences.showFrameRate })}
        >
          <BarChart2
            size={15}
            aria-hidden="true"
            className={
              props.preferences.showFrameRate
                ? 'shrink-0 text-[var(--sniptale-color-accent)]'
                : 'shrink-0 text-[var(--sniptale-color-text-secondary)]'
            }
          />
          <span className="min-w-0 flex-1 truncate">{label('previewShowFrameRate')}</span>
          <Check
            size={15}
            aria-hidden="true"
            className={
              props.preferences.showFrameRate
                ? 'shrink-0 text-[var(--sniptale-color-accent)]'
                : 'invisible shrink-0'
            }
          />
        </ReviewButton>
        {props.diagnostics ? (
          <PreviewDiagnosticRecordingControl
            diagnostics={props.diagnostics}
            readPosition={props.readDiagnosticPosition}
            disabled={props.disabled}
          />
        ) : null}
        {props.workspaceColor?.value ? (
          <ColorField
            key={props.workspaceColor.theme}
            label={translate('gallery.videoReview.workspaceColor')}
            title={translate('gallery.videoReview.workspaceColor')}
            value={props.workspaceColor.value}
            disabled={props.disabled === true}
            paletteInPicker
            allowAlpha={false}
            allowTransparent={false}
            onChange={props.workspaceColor.change}
            onPreviewChange={props.workspaceColor.preview}
            onPreviewReset={props.workspaceColor.cancel}
          />
        ) : null}
        {props.projectFailed ? (
          <div role="alert" className="review-inspector-notice flex flex-col items-start gap-2">
            <span>{translate('gallery.videoReview.saveFailed')}</span>
            <ReviewButton
              label={translate('gallery.videoReview.retry')}
              onClick={() => props.onProjectRetry?.()}
            />
          </div>
        ) : null}
        <div
          className="flex flex-wrap items-center justify-end gap-2 pt-1"
          data-ui="gallery.videoReview.previewActions"
        >
          {props.workspaceColor ? (
            <ReviewButton
              label={translate('gallery.videoReview.workspaceColorAutomatic')}
              className={reviewTextButtonClassName}
              disabled={props.disabled}
              onClick={props.workspaceColor.reset}
            />
          ) : null}
          <ReviewButton
            label={translate('gallery.videoReview.previewReset')}
            className={reviewTextButtonClassName}
            disabled={props.disabled}
            onClick={props.onReset}
          />
        </div>
        {props.status === 'session-only' ? (
          <div role="status" className="review-inspector-notice flex flex-col items-start gap-2">
            <span>{translate('gallery.videoReview.previewSessionOnly')}</span>
            <ReviewButton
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
  readPosition,
  disabled,
}: {
  diagnostics: ReviewPreviewPerformance;
  readPosition?: (() => Parameters<ReviewPreviewPerformance['start']>[0]) | undefined;
  disabled?: boolean | undefined;
}) {
  const status = useSyncExternalStore(diagnostics.subscribe, diagnostics.readStatus);
  const recording = status === 'recording' || status === 'limit';
  const label = recording
    ? translate('gallery.videoReview.previewDiagnosticStop')
    : status === 'saving'
      ? translate('gallery.videoReview.previewDiagnosticSaving')
      : status === 'failed'
        ? translate('gallery.videoReview.previewDiagnosticRetry')
        : translate('gallery.videoReview.previewDiagnosticStart');
  return (
    <>
      <InspectorParameterRow label={translate('gallery.videoReview.previewDiagnosticRecording')}>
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
          className="w-full"
          onClick={() => {
            if (recording) void diagnostics.stop();
            else if (status === 'failed') void diagnostics.retry();
            else diagnostics.start(readPosition?.());
          }}
        />
      </InspectorParameterRow>
      {status === 'limit' || status === 'failed' ? (
        <p role="status" className="review-inspector-notice">
          {translate(
            status === 'limit'
              ? 'gallery.videoReview.previewDiagnosticLimit'
              : 'gallery.videoReview.previewDiagnosticFailed'
          )}
        </p>
      ) : null}
    </>
  );
}

/** Joins the preview preference controls while preserving each preference owner's reset. */
function ReviewPreviewSettingsBinding(props: {
  workspaceColor: ReturnType<typeof useReviewWorkspaceColor>;
  preferences: ReturnType<typeof useReviewPreviewPreferences>;
  projectFailed: boolean;
  retryProject(): Promise<unknown>;
  actualRaster: ReviewPreviewInspectorBinding['actualRaster'];
  rendererStatus: PreviewRendererStatus | null;
  diagnostics: ReviewPreviewPerformance;
  readDiagnosticPosition?: (() => Parameters<ReviewPreviewPerformance['start']>[0]) | undefined;
}) {
  return (
    <ReviewPreviewInspector
      workspaceColor={props.workspaceColor}
      projectFailed={props.projectFailed}
      onProjectRetry={() => {
        void props.retryProject().catch(() => undefined);
      }}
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
  projectFailed: boolean;
  retryProject(): Promise<unknown>;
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
