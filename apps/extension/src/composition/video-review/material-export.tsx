import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { Check, Download, RefreshCw } from 'lucide-react';
import { VideoResolutionPreset } from '@sniptale/runtime-contracts/video/types/types';
import { translate } from '../../platform/i18n';
import { NumericRow, SegmentedRow, SelectField } from '../../ui/compact-inspector-controls';
import { formatPreciseTime } from '../library-preview/time-format';
import {
  createReviewFragment,
  type ReviewFragmentSelection,
} from '../../features/video/review/fragment';
import type { ReviewEdit } from '../../features/video/review/types';
import type { QuickEditExportReason } from '../../features/video/review/advanced/effective';
import type { QuickEditCameraConflict } from '../../features/video/review/advanced/scene';
import { ReviewPlaybackPresentationClockContext } from './playback-presentation-clock';
import { ReviewButton, reviewSelectFieldClassName } from './controls';
import {
  MATERIAL_ANIMATION_FPS_OPTIONS,
  MATERIAL_ANIMATION_MAX_DURATION_SECONDS,
  MATERIAL_ANIMATION_RESOLUTIONS,
  type MaterialAnimationFormat,
  type MaterialAnimationFps,
  type MaterialAnimationResolution,
  type MaterialExportKind,
  type MaterialExportRequest,
} from './export-contract';

/** Sample the published preview without handles. Export always renders the full composition. */
function FrameThumbnail() {
  const thumb = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = thumb.current;
    const stage = canvas
      ?.closest('[data-ui="gallery.videoReview.dialog"]')
      ?.querySelector('[data-ui="gallery.videoReview.stage"]');
    const output = stage?.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.manualPreview"]'
    );
    if (!canvas || !output || !stage) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const native = stage.querySelector('video');
    function paint() {
      if (!canvas || !ctx || !output) return;
      const ready = output.querySelector('video');
      const frame =
        output.style.display === 'none'
          ? native
          : ready?.style.opacity === '1'
            ? ready
            : output.querySelector<HTMLCanvasElement>('canvas[data-preview-front="true"]');
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (!frame) return;
      const w = frame instanceof HTMLVideoElement ? frame.videoWidth : frame.width;
      const h = frame instanceof HTMLVideoElement ? frame.videoHeight : frame.height;
      if (!w || !h) return;
      const scale = Math.min(canvas.width / w, canvas.height / h);
      ctx.drawImage(
        frame,
        (canvas.width - w * scale) / 2,
        (canvas.height - h * scale) / 2,
        w * scale,
        h * scale
      );
    }
    const observer = new MutationObserver(paint);
    observer.observe(output, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-preview-front', 'style'],
    });
    stage.addEventListener('seeked', paint, true);
    stage.addEventListener('timeupdate', paint, true);
    paint();
    return () => {
      observer.disconnect();
      stage.removeEventListener('seeked', paint, true);
      stage.removeEventListener('timeupdate', paint, true);
    };
  }, []);
  return (
    <canvas
      aria-hidden="true"
      ref={thumb}
      width={192}
      height={108}
      className="w-24 shrink-0 rounded-[var(--sniptale-radius-sm)] bg-[var(--sniptale-color-surface-canvas)]"
    />
  );
}

function RangeSummary({ start, end }: { start: number; end: number }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-1 tabular-nums">
      <span className="text-[var(--sniptale-color-text-secondary)]">
        {formatPreciseTime(start)} – {formatPreciseTime(end)}
      </span>
      <span>{formatPreciseTime(end - start)}</span>
    </div>
  );
}

type Exporter = ReturnType<typeof import('./use-export').useReviewExport>;

type FrameTimingLoader = NonNullable<Exporter['materialSummary']['loadFrameMain']>;
type FrameMain = Awaited<ReturnType<FrameTimingLoader>>;

function useFrameTiming(load: FrameTimingLoader | undefined) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    load: FrameTimingLoader;
    attempt: number;
    main: FrameMain | null;
  }>();
  useEffect(() => {
    if (!load) return;
    const controller = new AbortController();
    const publish = (main: FrameMain | null) => {
      if (!controller.signal.aborted) setResult({ load, attempt, main });
    };
    void load(controller.signal).then(publish, () => publish(null));
    return () => controller.abort();
  }, [load, attempt]);
  const current = load && result?.load === load && result.attempt === attempt ? result : null;
  return {
    main: current?.main ?? undefined,
    pending: !!load && !current,
    failed: current?.main === null,
    retry: () => setAttempt((value) => value + 1),
  };
}

function useLivePlayheadResultTime(
  exporter: Exporter,
  active: boolean,
  explicitPlayheadTime?: number
) {
  const clock = useContext(ReviewPlaybackPresentationClockContext);
  const { materialSummary } = exporter;
  const { main, pending, failed, retry } = useFrameTiming(
    active ? materialSummary?.loadFrameMain : undefined
  );
  const readTime = useCallback(() => {
    if (!active) return 0;
    const source = explicitPlayheadTime ?? clock?.read() ?? 0;
    const result = explicitPlayheadTime ?? clock?.readResult?.() ?? null;
    const time = materialSummary
      ? materialSummary.resolvePlayheadResultTime(source, result, main)
      : Math.max(0, result ?? source);
    return time !== null && (pending || failed) ? undefined : time;
  }, [active, clock, explicitPlayheadTime, materialSummary, main, pending, failed]);
  const subscribe = useCallback(
    (listener: () => void) =>
      active && clock && explicitPlayheadTime === undefined ? clock.subscribe(listener) : () => {},
    [active, clock, explicitPlayheadTime]
  );
  const time = useSyncExternalStore(subscribe, readTime, readTime);
  return { time, readTime, failed, retry };
}

/** Keep choices for all outputs while their tabs and disclosures mount independently. */
export function useMaterialExportOptions(exporter: Exporter, hasFragment: boolean) {
  const summary = exporter.materialSummary;
  const resultDuration = summary?.resultDuration ?? exporter.index?.duration ?? 0;
  const mainResultDuration = summary?.mainResultDuration ?? resultDuration;
  const [frameResolution, setFrameResolution] = useState<VideoResolutionPreset>(
    VideoResolutionPreset.SOURCE
  );

  const [audioScope, setAudioScope] = useState<'full' | 'selection'>(
    hasFragment ? 'selection' : 'full'
  );
  useEffect(() => {
    if (!hasFragment && audioScope === 'selection') setAudioScope('full');
  }, [hasFragment, audioScope]);

  const [animationFormat, setAnimationFormat] = useState<MaterialAnimationFormat>('gif');
  const [animationFps, setAnimationFps] = useState<MaterialAnimationFps>(15);
  const [animationResolution, setAnimationResolution] = useState<MaterialAnimationResolution>(
    VideoResolutionPreset.P720
  );
  const [customStart, setCustomStart] = useState<number>(0);
  const [customEnd, setCustomEnd] = useState<number>(() =>
    Math.min(5, Math.max(0, mainResultDuration))
  );
  useEffect(() => {
    if (mainResultDuration <= 0) {
      setCustomStart(0);
      setCustomEnd(0);
      return;
    }
    setCustomStart((prev) => Math.min(Math.max(0, prev), Math.max(0, mainResultDuration - 0.1)));
    setCustomEnd((prev) => {
      return Math.min(mainResultDuration, prev <= 0 ? 5 : prev);
    });
  }, [mainResultDuration]);

  return {
    resultDuration,
    mainResultDuration,
    frameResolution,
    setFrameResolution,
    audioScope,
    setAudioScope,
    animationFormat,
    setAnimationFormat,
    animationFps,
    setAnimationFps,
    animationResolution,
    setAnimationResolution,
    customStart,
    setCustomStart,
    customEnd,
    setCustomEnd,
  };
}

/** Inspector surface for Frame (PNG), Audio (WAV 48 kHz), and Animation (GIF/WebP) exports. */
export function ReviewMaterialExportPanel(props: {
  kind: MaterialExportKind;
  exporter: Exporter;
  options: ReturnType<typeof useMaterialExportOptions>;
  active: boolean;
  parentReportsFailure?: boolean;
  mix?: ReactNode;
  busy: boolean;
  fragment?: { selection: ReviewFragmentSelection; edits: readonly ReviewEdit[] } | undefined;
  playheadTime?: number | undefined;
  onExportMaterial(material: MaterialExportRequest): void;
  renderBlockers?: (
    blockers: readonly QuickEditExportReason[] | null | undefined,
    cameraConflicts?: readonly QuickEditCameraConflict[],
    transitionConflict?: { resultTime: number; sourceStart: number; sourceEnd: number }
  ) => ReactNode;
}) {
  const { kind, exporter, busy, fragment, active, options } = props;
  const running = exporter.phase !== 'idle';
  const completion = active && !running && !exporter.failed ? exporter.completion : null;
  const summary = exporter.materialSummary;
  const {
    time: playheadTime,
    readTime,
    failed: frameTimingFailed,
    retry: retryFrameTiming,
  } = useLivePlayheadResultTime(exporter, kind === 'frame', props.playheadTime);
  const frameReady = typeof playheadTime === 'number';
  const {
    resultDuration,
    mainResultDuration,
    frameResolution,
    audioScope,
    animationFormat,
    animationFps,
    animationResolution,
    customStart,
    customEnd,
  } = options;
  const resolvedFragment = useMemo(() => {
    if (!fragment || !exporter.index) return null;
    return createReviewFragment({
      selection: fragment.selection,
      duration: exporter.index.duration,
      boundaries: exporter.index.boundaries,
      snapToKeyframes: false,
      edits: fragment.edits,
    });
  }, [fragment, exporter.index]);

  const frameDims = summary?.resolveFrameDimensions(frameResolution) ?? null;
  const animationDims = summary?.resolveAnimationDimensions(animationResolution) ?? null;

  const audioRange =
    audioScope === 'selection'
      ? resolvedFragment
        ? resolvedFragment.result
        : null
      : resultDuration > 0
        ? { start: 0, end: resultDuration }
        : null;
  const audioHasSources =
    (audioScope === 'selection' ? summary?.hasMainAudioSources : summary?.hasAudioSources) ??
    !!exporter.index?.audioCodec;
  const audioEmptySelection = audioScope === 'selection' && !!fragment && !resolvedFragment;
  const audioNeedsSelection = audioScope === 'selection' && !fragment;
  const audioDisabled =
    !exporter.index ||
    busy ||
    running ||
    !audioHasSources ||
    !audioRange ||
    audioRange.end <= audioRange.start;

  const animationRange = fragment
    ? (resolvedFragment?.result ?? null)
    : customEnd > customStart
      ? { start: customStart, end: customEnd }
      : null;
  const animationDuration = animationRange ? animationRange.end - animationRange.start : 0;
  const animationEmpty = !animationRange || animationDuration <= 0;
  const animationTooLong = animationDuration > MATERIAL_ANIMATION_MAX_DURATION_SECONDS + 1e-6;
  const animationDisabled =
    !exporter.index ||
    busy ||
    running ||
    animationEmpty ||
    animationTooLong ||
    (animationDims !== null && !animationDims.supported);

  const frameDisabled =
    !frameReady ||
    !exporter.index ||
    busy ||
    running ||
    resultDuration <= 0 ||
    (frameDims !== null && !frameDims.supported);

  const downloadLabel = translate(
    kind === 'frame'
      ? 'gallery.videoReview.exportFrameDownload'
      : kind === 'audio'
        ? 'gallery.videoReview.exportAudioDownload'
        : animationFormat === 'gif'
          ? 'gallery.videoReview.exportAnimationDownload'
          : 'gallery.videoReview.exportWebpDownload'
  );
  function download() {
    if (kind === 'frame') {
      const time = readTime();
      if (typeof time !== 'number') return;
      props.onExportMaterial({ kind, time, resolution: frameResolution });
    } else if (kind === 'audio')
      props.onExportMaterial({
        kind,
        scope: audioScope,
        ...(audioScope === 'selection' && fragment ? { selection: fragment.selection } : {}),
      });
    else
      props.onExportMaterial({
        kind,
        format: animationFormat,
        fps: animationFps,
        resolution: animationResolution,
        ...(fragment
          ? { selection: fragment.selection }
          : animationRange
            ? { resultRange: animationRange }
            : {}),
      });
  }
  return (
    <div className="space-y-2 text-xs" data-ui={`gallery.videoReview.materialExport.${kind}`}>
      {kind === 'frame' ? (
        <div className="review-inspector-columns">
          <div className="flex items-center gap-3 py-1">
            <FrameThumbnail />
            <div className="min-w-0 flex-1 space-y-1 tabular-nums">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <span className="text-[var(--sniptale-color-text-secondary)]">
                  {translate('gallery.videoReview.exportFramePosition')}
                </span>
                <span data-ui="gallery.videoReview.framePosition">
                  {frameReady ? formatPreciseTime(playheadTime) : '—'}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-1 font-medium">
                <span>PNG</span>
                {frameDims && (
                  <span data-ui="gallery.videoReview.frameDimensions">
                    {frameDims.width} × {frameDims.height}
                  </span>
                )}
              </div>
            </div>
          </div>
          <div className="sniptale-parameter-stack self-center">
            <SelectField
              className={reviewSelectFieldClassName}
              label={translate('videoEditor.exportDialog.resolutionLabel')}
              disabled={busy || running}
              value={frameResolution}
              options={Object.values(VideoResolutionPreset).map((value) => ({
                value,
                label:
                  value === VideoResolutionPreset.SOURCE
                    ? translate('gallery.videoReview.exportSceneSize')
                    : value.toLowerCase(),
              }))}
              onChange={options.setFrameResolution}
            />
            {playheadTime === null ? (
              <p role="status">{translate('gallery.videoReview.exportFrameExcluded')}</p>
            ) : frameTimingFailed ? (
              <>
                <p role="status">{translate('gallery.videoReview.exportFrameTimingFailed')}</p>
                <ReviewButton
                  leadingIcon={RefreshCw}
                  label={translate('gallery.videoReview.retry')}
                  onClick={retryFrameTiming}
                />
              </>
            ) : !frameReady ? (
              <p role="status">{translate('gallery.videoReview.indexing')}</p>
            ) : exporter.index && resultDuration <= 0 ? (
              <p role="status">{translate('gallery.videoReview.exportRangeEmpty')}</p>
            ) : frameDims &&
              !frameDims.supported &&
              !(active && exporter.blocked?.includes('canvas-size')) ? (
              <p role="status">{translate('gallery.videoReview.exportBlockerCanvasSize')}</p>
            ) : null}
          </div>
        </div>
      ) : null}

      {kind === 'audio' ? (
        <div className="review-inspector-columns">
          <div className="sniptale-parameter-stack">
            <SegmentedRow<'full' | 'selection'>
              ariaLabel={translate('gallery.videoReview.exportAudioScope')}
              label={translate('gallery.videoReview.exportAudioScope')}
              value={audioScope}
              columns={2}
              options={[
                {
                  value: 'full',
                  label: translate('gallery.videoReview.exportAudioScopeFull'),
                  disabled: busy || running,
                },
                {
                  value: 'selection',
                  label: translate('gallery.videoReview.exportAudioScopeSelection'),
                  ...(!fragment && {
                    description: translate('gallery.videoReview.exportRangeRequired'),
                  }),
                  disabled: busy || running || !fragment,
                },
              ]}
              onChange={options.setAudioScope}
            />
            {audioRange ? <RangeSummary {...audioRange} /> : null}
            <p className="text-[var(--sniptale-color-text-secondary)]">
              {translate('gallery.videoReview.exportAudioFormatNote')}
            </p>
            {!audioHasSources ? (
              <p role="status">{translate('gallery.videoReview.exportAudioNoSources')}</p>
            ) : audioNeedsSelection ? (
              <p role="status">{translate('gallery.videoReview.exportRangeRequired')}</p>
            ) : audioEmptySelection ? (
              <p role="status">{translate('gallery.videoReview.exportRangeEmpty')}</p>
            ) : null}
          </div>
          {props.mix}
        </div>
      ) : null}

      {kind === 'animation' ? (
        <div className="review-inspector-columns">
          <div className="sniptale-parameter-stack">
            <SegmentedRow<MaterialAnimationFormat>
              ariaLabel={translate('gallery.videoReview.exportAnimationFormat')}
              label={translate('gallery.videoReview.exportAnimationFormat')}
              value={animationFormat}
              columns={2}
              options={[
                { value: 'gif', label: 'GIF', disabled: busy || running },
                {
                  value: 'webp',
                  label: translate('gallery.videoReview.exportWebpFormat'),
                  disabled: busy || running,
                },
              ]}
              onChange={(format) => {
                if (active) exporter.dismissCompletion();
                options.setAnimationFormat(format);
              }}
            />
            <SelectField<MaterialAnimationResolution>
              className={reviewSelectFieldClassName}
              label={translate('gallery.videoReview.exportAnimationResolution')}
              disabled={busy || running}
              value={animationResolution}
              options={MATERIAL_ANIMATION_RESOLUTIONS.map((value) => ({
                value,
                label: value.toLowerCase(),
              }))}
              onChange={options.setAnimationResolution}
            />
            <SegmentedRow<string>
              ariaLabel={translate('gallery.videoReview.exportAnimationFps')}
              label={translate('gallery.videoReview.exportAnimationFps')}
              value={String(animationFps)}
              columns={3}
              options={MATERIAL_ANIMATION_FPS_OPTIONS.map((fps) => ({
                value: String(fps),
                label: `${fps} fps`,
                disabled: busy || running,
              }))}
              onChange={(value) => {
                const parsed = Number(value);
                if (parsed === 10 || parsed === 15 || parsed === 20)
                  options.setAnimationFps(parsed);
              }}
            />
            {animationDims ? (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--sniptale-color-text-secondary)]">
                  {translate('gallery.videoReview.exportFrameSize')}
                </span>
                <span className="tabular-nums" data-ui="gallery.videoReview.animationDimensions">
                  {animationDims.width} × {animationDims.height}
                </span>
              </div>
            ) : null}
          </div>
          <div className="sniptale-parameter-stack">
            {fragment ? (
              animationRange ? (
                <RangeSummary {...animationRange} />
              ) : null
            ) : (
              <>
                <NumericRow
                  appearance="plain"
                  className="w-full"
                  label={translate('gallery.videoReview.exportRangeStart')}
                  value={customStart}
                  unit="s"
                  min={0}
                  max={Math.max(0, mainResultDuration)}
                  step={0.1}
                  precision={2}
                  disabled={busy || running || mainResultDuration <= 0}
                  onPreviewValue={options.setCustomStart}
                  onCommitValue={(value) => {
                    const clamped = Math.max(0, Math.min(value, mainResultDuration));
                    options.setCustomStart(clamped);
                    if (customEnd <= clamped) {
                      options.setCustomEnd(Math.min(mainResultDuration, clamped + 1));
                    }
                  }}
                />
                <NumericRow
                  appearance="plain"
                  className="w-full"
                  label={translate('gallery.videoReview.exportRangeEnd')}
                  value={customEnd}
                  unit="s"
                  min={0}
                  max={Math.max(0, mainResultDuration)}
                  step={0.1}
                  precision={2}
                  disabled={busy || running || mainResultDuration <= 0}
                  onPreviewValue={options.setCustomEnd}
                  onCommitValue={(value) => {
                    options.setCustomEnd(Math.max(0, Math.min(value, mainResultDuration)));
                  }}
                />
                <div className="flex min-h-8 items-center justify-between gap-2">
                  <span className="text-[var(--sniptale-color-text-secondary)]">
                    {translate('gallery.videoReview.exportRangeDuration')}
                  </span>
                  <span className="tabular-nums">{formatPreciseTime(animationDuration)}</span>
                </div>
              </>
            )}
            <div className="flex items-center justify-between gap-2 text-[var(--sniptale-color-text-secondary)]">
              <span>{translate('gallery.videoReview.exportAnimationNoAudio')}</span>
              <span>{translate('gallery.videoReview.exportAnimationLimits')}</span>
            </div>
            {animationEmpty ? (
              <p role="status">
                {translate(
                  !fragment && mainResultDuration > 0
                    ? 'gallery.videoReview.presentationTrimInvalid'
                    : 'gallery.videoReview.exportRangeEmpty'
                )}
              </p>
            ) : animationTooLong ? (
              <p role="status">{translate('gallery.videoReview.exportAnimationTooLong')}</p>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2 border-t border-[var(--sniptale-color-border-soft)] pt-2">
        <ProductActionButton
          compact
          aria-label={downloadLabel}
          className="max-w-full gap-2"
          disabled={
            kind === 'frame' ? frameDisabled : kind === 'audio' ? audioDisabled : animationDisabled
          }
          onClick={download}
        >
          <Download size={15} aria-hidden="true" />
          {downloadLabel}
        </ProductActionButton>
        {completion ? (
          <div
            role="status"
            className="flex items-center justify-center gap-1 text-[var(--sniptale-color-text-secondary)]"
          >
            <Check size={14} aria-hidden="true" />
            {translate('gallery.videoReview.exportCompleted')}
          </div>
        ) : null}
      </div>
      {active && exporter.failed && !props.parentReportsFailure ? (
        <p role="alert" className="text-xs text-[var(--sniptale-color-danger)]">
          {exporter.failureDetail ?? translate('gallery.videoReview.exportFailed')}
        </p>
      ) : null}

      {active &&
        !props.parentReportsFailure &&
        props.renderBlockers?.(
          exporter.blocked,
          exporter.cameraConflicts,
          exporter.transitionConflict
        )}
    </div>
  );
}
