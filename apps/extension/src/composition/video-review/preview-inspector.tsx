import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { PreviewRendererStatus } from '../../features/video/preview/preferences';
import { InspectorParameterRow } from '../../ui/compact-inspector-controls/layout';
import type { useReviewWorkspaceColor } from './workspace-color';
import { ColorField, SelectField, ToggleField } from '../../ui/compact-inspector-controls';
import { translate, useAppLocale } from '../../platform/i18n';
import {
  QUICK_PREVIEW_RASTER_PRESETS,
  QUICK_PREVIEW_FRAME_RATES,
  type QuickPreviewPreferences,
} from '../../features/video/preview/quick-preferences';
import type { useReviewPreviewPreferences } from './use-preview-preferences';
import { ReviewButton, reviewSelectFieldClassName } from './controls';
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

/** Local workstation preferences remain independent of scene and export settings. */
export function ReviewPreviewInspector(props: ReviewPreviewInspectorBinding) {
  useAppLocale();
  const label = (
    key: 'previewResolution' | 'previewFrameRate' | 'previewPaused' | 'previewShowFrameRate'
  ) => translate(`gallery.videoReview.${key}`);
  return (
    <div className="min-w-0 sniptale-parameter-stack">
      <p className="px-2 text-xs leading-4 text-[var(--sniptale-color-text-muted)]">
        {translate('gallery.videoReview.previewOnly')}
      </p>
      <SelectField
        className={reviewSelectFieldClassName}
        label={translate('editor.scene.previewRenderer')}
        disabled={props.disabled}
        value={props.preferences.renderer}
        options={[
          { value: 'gpu', label: translate('editor.scene.previewRendererGpu') },
          { value: 'legacy', label: translate('editor.scene.previewRendererLegacy') },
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
          {props.actualRaster ? `${props.actualRaster.width} × ${props.actualRaster.height}` : '—'}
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
      <SelectField
        className={reviewSelectFieldClassName}
        label={label('previewPaused')}
        disabled={props.disabled}
        value={props.preferences.pausedQuality}
        options={[
          { value: 'same', label: translate('gallery.videoReview.previewPausedSame') },
          { value: 'detailed', label: translate('gallery.videoReview.previewPausedDetailed') },
        ]}
        onChange={(pausedQuality: QuickPreviewPreferences['pausedQuality']) =>
          props.onChange({ pausedQuality })
        }
      />
      <ToggleField
        presentation="segments"
        label={label('previewShowFrameRate')}
        disabled={props.disabled}
        value={props.preferences.showFrameRate}
        onChange={(showFrameRate) => props.onChange({ showFrameRate })}
      />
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
        <div role="alert" className="space-y-1 text-xs">
          <span>{translate('gallery.videoReview.saveFailed')}</span>
          <ReviewButton
            label={translate('gallery.videoReview.retry')}
            onClick={() => props.onProjectRetry?.()}
          />
        </div>
      ) : null}
      <div className="review-recognition-commands" data-ui="gallery.videoReview.previewActions">
        {props.workspaceColor ? (
          <ReviewButton
            label={translate('gallery.videoReview.workspaceColorAutomatic')}
            disabled={props.disabled}
            onClick={props.workspaceColor.reset}
          />
        ) : null}
        <ReviewButton
          label={translate('gallery.videoReview.previewReset')}
          disabled={props.disabled}
          onClick={props.onReset}
        />
      </div>
      {props.status === 'session-only' ? (
        <div role="status" className="space-y-1 text-xs text-[var(--sniptale-color-text-muted)]">
          <span>{translate('gallery.videoReview.previewSessionOnly')}</span>
          <ReviewButton
            label={translate('gallery.videoReview.retry')}
            disabled={props.disabled}
            onClick={props.onRetry}
          />
        </div>
      ) : null}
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
