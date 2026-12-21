import { reviewFocusTrack } from '../../features/video/review/advanced/focus-layout';
import { type ReviewOriginal } from '../../workflows/video-review/original-source';
import { resolveGalleryPreviewRollout } from './preview-rollout';
import type {
  DecodedGpuSurfaceOwnership,
  ReviewPreviewRendererStatus,
} from './preview-presentation-state';
import type { ReviewWatermarkEditingAvailability } from './watermark-overlay';
import type { ReviewPreviewPerformance } from './preview-performance';
import { useReviewZoomPreview, type useReviewZoomEditor } from './zoom-editor';
import {
  startTransition,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { reviewAnnotationDisplayRegion } from './use-editor-state';
import type { ReviewPlaybackPresentationClock } from './playback-presentation-clock';
import type { createReviewTimeMap } from '../../features/video/review/timeline';
import type { QuickEditAdvancedState } from '../../features/video/review/advanced/types';
import type { CursorFocusPath } from '../../features/video/project/cursor-focus-path/types';
import type { CursorFocusTimelineKey } from '../../features/video/project/cursor-focus-path/timeline';
import type {
  ReviewAnnotation,
  ReviewSelection,
  ReviewTransitionSettings,
} from '../../features/video/review/types';
import type { ReviewBeforeAction } from './note-transitions';
import type { ReviewTransportPosition, ReviewTransportVisualStart } from './transport';
import type { QuickPreviewPreferences } from '../../features/video/preview/quick-preferences';
import { translate } from '../../platform/i18n';
import { ReviewButton } from './controls';
import { ReviewFeedback } from './feedback';
import { ReviewPreviewFrame } from './preview-frame';
import { ReviewStageBinding } from './stage-binding';
import { reviewStagePickRegions } from './stage-focus';
import { resolveReviewFocusSampleTime } from './keyframe-markers';
import { resolveEditableFocusTarget } from './focus-keyframe-panel';

type StageProps = Parameters<typeof ReviewStageBinding>[0];
type ZoomCommands = Pick<
  ReturnType<typeof useReviewZoomEditor>,
  'selected' | 'previewRegion' | 'preview' | 'previewChanges' | 'change' | 'setSelection'
> &
  Partial<
    Pick<
      ReturnType<typeof useReviewZoomEditor>,
      'revision' | 'changeAtRevision' | 'spatialTool' | 'spatialAxis'
    >
  >;

/** Composition data changes independently of selection, transport status and inspector navigation. */
type ReviewPreviewScene = Pick<
  StageProps,
  | 'source'
  | 'canvas'
  | 'sourceFilters'
  | 'sourceStyles'
  | 'windowHeader'
  | 'background'
  | 'zoomRegions'
  | 'annotations'
  | 'overlaysVisible'
  | 'cursorAppearance'
  | 'cursorMotions'
  | 'recordedCursor'
  | 'annotationEffects'
  | 'captions'
  | 'keyCues'
  | 'clickCues'
  | 'outerFadePlan'
> & {
  layerClicks?: NonNullable<StageProps['clickEditing']>['layerClicks'];
  edits: NonNullable<StageProps['cutPreview']>['edits'];
  watermark: NonNullable<StageProps['watermark']>['settings'];
  webcam: NonNullable<StageProps['webcam']>['settings'] | undefined;
  zoomApplied: boolean;
  zoomTrackVisible: boolean;
};

/** One source/request identity; live position comes from the existing transport authority. */
interface ReviewPreviewRequest {
  file: ReviewOriginal;
  sourceIdentity: string;
  video: StageProps['video'];
  clock: ReviewPlaybackPresentationClock;
  readPosition(): ReviewTransportPosition;
  readTimeMap?: (() => import('./transport').ReviewTransportTimeMapSnapshot) | undefined;
  registerVisualStart?: ((prepare: ReviewTransportVisualStart) => () => void) | undefined;
  onDecodedSurfaceOwnership?:
    | ((owner: object, state: DecodedGpuSurfaceOwnership | null) => void)
    | undefined;
  nativeVisualGated?: { read(): boolean; subscribe(listener: () => void): () => void } | undefined;
  timeMap: ReturnType<typeof createReviewTimeMap>;
  resultDuration: number;
  seekRevision: number;
  sourceFrameRate?: number | undefined;
  renderedRange?: NonNullable<StageProps['cutPreview']>['renderedRange'];
  sourceToResult(time: number): number | null;
}

/** Editor handles and drafts never become input to the immutable frame plan. */
interface ReviewPreviewOverlays {
  advanced: boolean;
  selection?: ReviewSelection | undefined;
  region: StageProps['region'];
  hoveredAnnotation?:
    | {
        read(): ReviewAnnotation | null;
        subscribe(listener: () => void): () => void;
      }
    | undefined;
  selectedAnnotation?: ReviewAnnotation | null | undefined;
  annotation?: ReviewAnnotation | undefined;
  zoom: ZoomCommands;
  authoredZoom: QuickEditAdvancedState['zoom'];
  cursorPath?: CursorFocusPath | undefined;
  cursorFocusKeys?: readonly CursorFocusTimelineKey[] | undefined;
  cursorMotion?: { overlay?: StageProps['cursorPath'] } | undefined;
  cursorMotionEnabled: boolean;
  cursorFollow: boolean;
  annotationEditingEnabled: boolean;
  mouseTrackLocked?: boolean | undefined;
  annotationEditor?: NonNullable<StageProps['annotationEditing']>['editor'] | undefined;
  annotationSnapshots: NonNullable<StageProps['annotationEditing']>['snapshots'];
  webcamEditor: NonNullable<StageProps['webcam']>['editor'];
  watermark: Omit<NonNullable<StageProps['watermark']>, 'settings' | 'output' | 'editable'> & {
    pending: boolean;
  };
}

/** Readiness and feedback are discrete UI facts; they contain no decoded resources or document. */
interface ReviewPreviewStatus {
  busy: boolean;
  playing: boolean;
  recovering: boolean;
  preparingPlayback: boolean;
  exporting: boolean;
  message: string | null;
  originalFeedback: Parameters<typeof ReviewFeedback>[0]['originalFeedback'];
  history?:
    | {
        failed: boolean;
        initialLoading: boolean;
        incomplete: boolean;
        retry(): void;
      }
    | undefined;
  webcam: { failed: boolean; pending: boolean; retry(): void };
  backgroundPending: boolean;
}

/** Commands retain admission and document mutation in the editor's existing owners. */
interface ReviewPreviewCommands {
  beforeAction: ReviewBeforeAction;
  play(): void | Promise<void>;
  seek(time: number, snap?: boolean): void;
  seekResult?: ((time: number) => void) | undefined;
  select(value: ReviewSelection): void;
  dismissFeedback(): void;
  readAsset: NonNullable<StageProps['readAsset']>;
  onCaptionSelect(id: string): void;
  onRegion: StageProps['onRegion'];
  onReady(): void;
  onMediaReady?: StageProps['onMediaReady'];
  onTime(): void;
  onPlaying(playing: boolean): void;
  onEnded(): void;
  onError(): void;
  onAssetsReady(): void;
  setCursorPath?: ((path: CursorFocusPath) => void) | undefined;
  selectCursorKey?: ((id: string | undefined, time: number) => void) | undefined;
  selectClick?: ((id: string) => void) | undefined;
  moveClick?: ((id: string, point: { x: number; y: number }) => void) | undefined;
}

export interface ReviewPreviewInputs {
  scene: ReviewPreviewScene;
  request: ReviewPreviewRequest;
  overlays: ReviewPreviewOverlays;
  status: ReviewPreviewStatus;
  commands: ReviewPreviewCommands;
}

type PreviewProps = ReviewPreviewInputs & {
  moveNotice?: { message: string } | null;
  dismissMoveNotice?: () => void;
  sceneActive: boolean;
  watermarkEditingAvailability?: ReviewWatermarkEditingAvailability | undefined;
  annotationMagnetEnabled?: boolean | undefined;
  previewOverlay?: ReactNode;
  cutTransitionPreview?:
    | {
        read(): { editId: string; transition: ReviewTransitionSettings } | null;
        subscribe(listener: () => void): () => void;
      }
    | undefined;
  previewPreferences?: QuickPreviewPreferences | undefined;
  previewDiagnostics?: ReviewPreviewPerformance | undefined;
  onPreviewRendererStatus?: ((status: ReviewPreviewRendererStatus | null) => void) | undefined;
  onPresentedTime?:
    | ((
        identity: string,
        resultTime: number,
        receipt?: import('./stage').ReviewPresentedFrameReceipt
      ) => void)
    | undefined;
  onPresentationStatus?:
    | ((identity: string, status: import('./stage').ReviewPresentedStatus) => void)
    | undefined;
  onPreviewRaster?: ((size: { width: number; height: number } | null) => void) | undefined;
  onOpenPreviewSettings?: ((trigger: HTMLButtonElement) => void) | undefined;
};
type Sample = { sourceTime: number; resultTime: number };
type SurfaceProps = PreviewProps & { sample: Sample };

/** Authored requests and paused controls receive one discrete transport snapshot per parent update. */
export function ReviewPreviewBinding(props: PreviewProps) {
  const previous = useRef<{ source: string; sample: Sample } | null>(null);
  const position = props.request.readPosition();
  const retained =
    previous.current?.source === props.request.sourceIdentity ? previous.current.sample : null;
  const sample: Sample = {
    sourceTime: position.source?.sourceTime ?? position.media?.time ?? retained?.sourceTime ?? 0,
    resultTime: position.resultTime ?? retained?.resultTime ?? 0,
  };
  useLayoutEffect(() => {
    previous.current = { source: props.request.sourceIdentity, sample };
  });
  return <ReviewPreviewContent {...props} sample={sample} />;
}

function ReviewPreviewContent(props: SurfaceProps) {
  const { request, overlays: suppliedOverlays, status, commands } = props;
  const observedZoom = useReviewZoomPreview(suppliedOverlays.zoom);
  const zoom = {
    ...observedZoom,
    previewRegion: (region: Parameters<typeof observedZoom.previewRegion>[0]) => {
      const following =
        region.effect !== '3d' &&
        !region.border &&
        !region.spotlight &&
        (region.followCursor ?? suppliedOverlays.cursorFollow);
      return observedZoom.previewing && following ? region : observedZoom.previewRegion(region);
    },
  };
  const overlays = { ...suppliedOverlays, zoom };
  const current = { ...props, overlays };
  return (
    <main
      aria-busy={status.recovering || status.preparingPlayback}
      className="flex min-h-0 min-w-0 flex-col overflow-hidden p-3"
    >
      <ReviewPreviewFrame
        onOpenPreviewSettings={props.onOpenPreviewSettings}
        time={props.sample.resultTime}
        clock={request.clock}
        readPosition={request.readPosition}
        duration={request.resultDuration}
        playing={status.playing}
        disabled={status.busy || status.recovering || status.exporting}
        onPlay={() => commands.beforeAction(commands.play)}
        onSeek={(value) =>
          commands.beforeAction(() => {
            if (commands.seekResult) {
              commands.select({ kind: 'none' });
              commands.seekResult(value);
              return;
            }
            const source = request.timeMap.timelineToSource(value);
            if (source !== null) {
              commands.select({ kind: 'none' });
              commands.seek(source, false);
            }
          })
        }
      >
        {(fullscreen) => (
          <>
            <ReviewPreviewStage
              {...current}
              fullscreen={fullscreen}
              focusInteracting={zoom.previewing}
            />
            {props.moveNotice && props.dismissMoveNotice && (
              <div
                className="pointer-events-none absolute inset-x-3 bottom-3 z-[42] mx-auto
                max-h-full w-fit max-w-[min(calc(100%_-_1.5rem),32rem)]
                overflow-auto rounded-[var(--sniptale-radius-sm)]"
              >
                <ReviewFeedback
                  message={props.moveNotice.message}
                  originalFeedback={null}
                  onDismiss={props.dismissMoveNotice}
                />
              </div>
            )}
            <div
              data-ui="gallery.videoReview.previewNoticeStack"
              className="pointer-events-none absolute inset-x-0 top-0 z-40 flex max-h-full flex-col
                overflow-y-auto"
            >
              {status.history?.failed || status.webcam.failed ? (
                <div
                  data-ui="gallery.videoReview.previewNotices"
                  className="pointer-events-auto flex shrink-0 flex-col gap-2 border-b
                    border-[var(--sniptale-color-border-soft)]
                    bg-[var(--sniptale-color-surface-panel-glass)] p-3 text-sm
                    text-[var(--sniptale-color-text-primary)] shadow-[var(--sniptale-shadow-sm)]
                    backdrop-blur-[var(--sniptale-glass-blur)]"
                >
                  {status.history?.failed ? (
                    <div role="alert" className="flex items-center gap-3">
                      <span className="min-w-0 flex-1">
                        {translate('gallery.videoReview.recordingHistoryFailed')}
                      </span>
                      <ReviewButton
                        label={translate('gallery.videoReview.retry')}
                        onClick={status.history.retry}
                      />
                    </div>
                  ) : null}
                  {status.webcam.failed ? (
                    <div role="alert" className="flex items-center gap-3">
                      <span className="min-w-0 flex-1">
                        {translate('gallery.videoReview.webcamFailed')}
                      </span>
                      <ReviewButton
                        label={translate('gallery.videoReview.retry')}
                        onClick={status.webcam.retry}
                      />
                    </div>
                  ) : null}
                </div>
              ) : null}
              <ReviewFeedback
                message={status.message}
                originalFeedback={status.originalFeedback}
                onDismiss={commands.dismissFeedback}
              />
            </div>
          </>
        )}
      </ReviewPreviewFrame>
    </main>
  );
}

const readEmptyHoveredAnnotation = () => null;
const subscribeEmptyHoveredAnnotation = () => () => {};

function ReviewPreviewStage(
  props: SurfaceProps & { fullscreen: boolean; focusInteracting: boolean }
) {
  const { scene, request, overlays, status, commands, sample } = props;
  const hoveredAnnotation = useSyncExternalStore(
    overlays.hoveredAnnotation?.subscribe ?? subscribeEmptyHoveredAnnotation,
    overlays.hoveredAnnotation?.read ?? readEmptyHoveredAnnotation
  );
  const cutTransitionPreview = useSyncExternalStore(
    props.cutTransitionPreview?.subscribe ?? subscribeEmptyHoveredAnnotation,
    props.cutTransitionPreview?.read ?? readEmptyHoveredAnnotation
  );
  const cutEdits = useMemo(() => {
    if (
      !overlays.advanced ||
      !cutTransitionPreview ||
      overlays.selection?.kind !== 'edit' ||
      overlays.selection.id !== cutTransitionPreview.editId
    )
      return scene.edits;
    let changed = false;
    const next = scene.edits.map((edit) => {
      if (edit.kind !== 'cut' || edit.id !== cutTransitionPreview.editId || !edit.transition)
        return edit;
      changed = true;
      return { ...edit, transition: cutTransitionPreview.transition };
    });
    return changed ? next : scene.edits;
  }, [scene.edits, overlays.advanced, overlays.selection, cutTransitionPreview]);
  const stageTime = request.timeMap.timelineToSource(sample.resultTime) ?? sample.sourceTime;
  const region = overlays.hoveredAnnotation
    ? reviewAnnotationDisplayRegion(
        stageTime,
        overlays.annotation ?? null,
        hoveredAnnotation,
        overlays.selectedAnnotation ?? null,
        scene.annotations
      )
    : overlays.region;
  const sceneAvailable = !status.playing && !status.exporting && !overlays.annotation;
  const sceneEditable = sceneAvailable && !status.busy;
  return (
    <ReviewStageBinding
      previewOverlay={props.previewOverlay}
      captions={scene.captions}
      onCaptionSelect={commands.onCaptionSelect}
      cursorAppearance={scene.cursorAppearance}
      cursorMotions={scene.cursorMotions}
      recordedCursor={scene.recordedCursor}
      cursorPath={
        sceneEditable &&
        overlays.advanced &&
        overlays.cursorMotionEnabled &&
        overlays.selection?.kind === 'cursor-motion'
          ? overlays.cursorMotion?.overlay
          : cursorPathOverlay(props, sceneEditable)
      }
      annotationEffects={scene.annotationEffects}
      onAnnotationGeometry={overlays.annotationEditor?.setGeometry}
      annotationEditing={
        overlays.annotationEditor &&
        overlays.annotationEditingEnabled &&
        sceneAvailable &&
        scene.overlaysVisible
          ? {
              magnetEnabled: props.annotationMagnetEnabled ?? false,
              editor: overlays.annotationEditor,
              selectedId:
                overlays.selection?.kind === 'annotation-effect' ? overlays.selection.id : null,
              snapshots: overlays.annotationSnapshots,
              segments: request.timeMap.getSegments(),
              time: sample.resultTime,
              busy: status.busy,
              beforeAction: commands.beforeAction,
              onSelect: (id) => commands.select({ kind: 'annotation-effect', id }),
            }
          : undefined
      }
      readAsset={commands.readAsset}
      outerFadePlan={scene.outerFadePlan}
      preview={
        props.previewPreferences
          ? {
              preferences: props.previewPreferences,
              diagnostics: props.previewDiagnostics,
              playing: status.playing,
              preparingPlayback: status.preparingPlayback && !status.playing,
              onDecodedSurfaceOwnership: request.onDecodedSurfaceOwnership,
              registerVisualStart: request.registerVisualStart,
              nativeVisualGated: request.nativeVisualGated,
              onPresentedTime: props.onPresentedTime,
              onPresentationStatus: props.onPresentationStatus,
              interacting: props.focusInteracting,
              sourceToResult: request.sourceToResult,
              readPosition: request.readPosition,
              seekRevision: request.seekRevision,
              onRaster: props.onPreviewRaster,
              onRendererStatus: props.onPreviewRendererStatus,
              sourceFrameRate: request.sourceFrameRate,
              waitingReason:
                [
                  status.preparingPlayback ? translate('gallery.videoReview.audioPreparing') : null,
                  status.history?.initialLoading
                    ? translate('gallery.videoReview.recordingHistoryLoading')
                    : null,
                  status.webcam.pending ? translate('gallery.videoReview.webcamLoading') : null,
                  status.recovering || status.backgroundPending
                    ? translate('gallery.videoReview.previewLoading')
                    : null,
                ]
                  .filter(Boolean)
                  .join('\n') || undefined,
            }
          : undefined
      }
      watermark={
        overlays.advanced
          ? {
              ...overlays.watermark,
              settings: scene.watermark,
              editable: props.sceneActive && sceneEditable && !overlays.watermark.pending,
              editingAvailability: props.watermarkEditingAvailability,
            }
          : undefined
      }
      keyCues={scene.keyCues}
      clickCues={scene.clickCues}
      clickEditing={
        sceneEditable &&
        scene.overlaysVisible &&
        (scene.clickCues?.length || scene.layerClicks?.length) &&
        commands.selectClick &&
        commands.moveClick
          ? {
              layerClicks: scene.layerClicks,
              selectedId:
                overlays.selection?.kind === 'telemetry' && overlays.selection.ref.kind === 'action'
                  ? overlays.selection.ref.id
                  : null,
              disabled: Boolean(overlays.mouseTrackLocked),
              magnetEnabled: props.annotationMagnetEnabled ?? false,
              beforeAction: commands.beforeAction,
              onSelect: commands.selectClick,
              onMove: commands.moveClick,
            }
          : undefined
      }
      webcam={
        scene.webcam && !status.webcam.pending
          ? {
              settings: scene.webcam,
              editor: overlays.webcamEditor,
              onResourceReady: commands.onAssetsReady,
              disabled: !sceneEditable,
            }
          : undefined
      }
      cutPreview={{
        readTimeMap: request.readTimeMap,
        file: request.file,
        duration: scene.source.duration,
        edits: cutEdits,
        time: sample.resultTime,
        renderedRange: request.renderedRange,
      }}
      backgroundPending={status.backgroundPending}
      url={request.sourceIdentity}
      source={scene.source}
      canvas={scene.canvas}
      sourceFilters={scene.sourceFilters}
      sourceStyles={scene.sourceStyles}
      windowHeader={scene.windowHeader}
      video={request.video}
      drawing={!!overlays.annotation && !status.playing && !status.busy}
      region={region}
      zoomRegions={scene.zoomRegions}
      background={scene.background}
      outputTime={sample.resultTime}
      zoomOverlay={focusOverlay(props)}
      selectedFocusKeyId={
        overlays.selection?.kind === 'zoom' ? overlays.selection.keyId : undefined
      }
      focusTimeMap={request.timeMap.getSegments()}
      focusPicker={fullscreenFocus(props, props.fullscreen && sceneEditable)}
      annotations={scene.annotations}
      overlaysVisible={scene.overlaysVisible}
      time={stageTime}
      busy={status.busy}
      onRegion={commands.onRegion}
      onReady={commands.onReady}
      onMediaReady={commands.onMediaReady}
      onTime={() => startTransition(commands.onTime)}
      onPlaying={commands.onPlaying}
      onEnded={commands.onEnded}
      onError={commands.onError}
    />
  );
}

function focusOverlay({ scene, request, overlays, status, commands }: SurfaceProps) {
  const region = overlays.zoom.selected(overlays.authoredZoom);
  if (
    region &&
    !(reviewFocusTrack(region) === 'zoom'
      ? scene.zoomTrackVisible
      : overlays.annotationEditingEnabled)
  )
    return undefined;
  if (!region || status.busy || status.playing || status.exporting) return undefined;
  const selectedKeyId = overlays.selection?.kind === 'zoom' ? overlays.selection.keyId : undefined;
  const segments = request.timeMap.getSegments();
  const target = resolveEditableFocusTarget(region, selectedKeyId, segments);
  const previewTarget = resolveEditableFocusTarget(
    overlays.zoom.previewRegion(region),
    selectedKeyId,
    segments
  );
  const areaOrigin =
    resolveGalleryPreviewRollout().preparedScene &&
    (target.editableRegion.border || target.editableRegion.spotlight?.effect === 'magnify')
      ? 'stage-area'
      : undefined;
  const followCursor =
    !region.border &&
    !region.spotlight &&
    region.effect !== '3d' &&
    (region.followCursor ?? overlays.cursorFollow);
  const baseRevision = overlays.zoom.revision?.(region);
  const gestureRevision =
    baseRevision === undefined
      ? undefined
      : selectedKeyId
        ? `${baseRevision}::key:${selectedKeyId}`
        : baseRevision;
  const staleSelectedKey = Boolean(selectedKeyId) && !target.selectedKey;
  return {
    region: previewTarget.editableRegion,
    selectedKeyId,
    unreachable: target.unreachable || target.requiresKeySelection || staleSelectedKey,
    followCursor,
    spatialTool: overlays.zoom.spatialTool,
    spatialAxis: overlays.zoom.spatialAxis,
    revision: gestureRevision,
    onPreview: (patch: Parameters<typeof overlays.zoom.preview>[1]) => {
      if (patch === null) {
        overlays.zoom.preview(region.id, null);
        return;
      }
      const adapted = target.toRegionPatch(patch);
      if (adapted) overlays.zoom.preview(region.id, adapted, areaOrigin);
    },
    onChange: (patch: Parameters<typeof overlays.zoom.change>[1]) => {
      const adapted = target.toRegionPatch(patch);
      if (adapted) overlays.zoom.change(region.id, adapted);
    },
    onCommit: (revision: string, patch: Parameters<typeof overlays.zoom.change>[1]) => {
      if (gestureRevision !== undefined && revision !== gestureRevision) return;
      const adapted = target.toRegionPatch(patch);
      if (!adapted) return;
      if (overlays.zoom.changeAtRevision && baseRevision !== undefined)
        overlays.zoom.changeAtRevision(region.id, baseRevision, adapted);
      else overlays.zoom.change(region.id, adapted);
    },
    onInteract: () => {
      if (target.unreachable) return;
      const sampleTime = resolveReviewFocusSampleTime(region, selectedKeyId, segments);
      if (commands.seekResult) {
        commands.seekResult(sampleTime);
        return;
      }
      const time = request.timeMap.timelineToSource(sampleTime);
      if (time !== null) commands.seek(time, false);
    },
  };
}

function fullscreenFocus(
  { scene, request, overlays, commands, sample }: SurfaceProps,
  enabled: boolean
) {
  if (!enabled || (!scene.zoomApplied && !overlays.annotationEditingEnabled)) return undefined;
  return {
    regions: reviewStagePickRegions(
      overlays.authoredZoom.regions.filter((region) =>
        reviewFocusTrack(region) === 'zoom' ? scene.zoomApplied : overlays.annotationEditingEnabled
      ),
      request.timeMap.getSegments(),
      sample.resultTime
    ),
    onSelect: (id: string) => {
      const region = overlays.authoredZoom.regions.find((item) => item.id === id);
      if (!region) return;
      overlays.zoom.setSelection(id);
      const midpoint = (region.start + region.end) / 2;
      const time = request.timeMap.timelineToSource(midpoint);
      if (time === null) return;
      if (commands.seekResult) commands.seekResult(midpoint);
      else commands.seek(time, false);
    },
  };
}

function cursorPathOverlay({ scene, overlays, commands, sample }: SurfaceProps, editable: boolean) {
  return commands.setCursorPath &&
    overlays.cursorPath &&
    editable &&
    overlays.selection?.kind === 'cursor-focus' &&
    overlays.advanced &&
    scene.overlaysVisible
    ? {
        path: overlays.cursorPath,
        time: sample.sourceTime,
        recordedKey: overlays.cursorFocusKeys?.find(
          (key) => overlays.selection?.kind === 'cursor-focus' && key.id === overlays.selection.id
        ),
        selectedKeyId: overlays.selection.id,
        ...(commands.selectCursorKey ? { onSelect: commands.selectCursorKey } : {}),
        onChange: commands.setCursorPath,
        onSeek: (time: number) => commands.seek(time, false),
      }
    : undefined;
}
