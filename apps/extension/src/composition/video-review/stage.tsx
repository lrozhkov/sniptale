import { Hand, MousePointer2 } from 'lucide-react';
import { translate } from '../../platform/i18n';
import { PreviewGraphics } from './preview-graphics';
import { evaluateCursorMotion } from '../../features/video/project/cursor-motion';
import { visibleCursorPoint } from './cursor-visibility';
import { SequenceWindowPlane } from './sequence-window';
import {
  selectedSequenceGeometry,
  sequenceCursorPlane,
  sequenceClickPlanes,
  canvasCursorPlane,
} from './sequence-overlay';
import { PreviewMonitorContext } from './preview-monitor';
import { useSequenceExecution } from './use-sequence';
import { ReviewCursorMotionOverlay } from './cursor-motion-overlay';
import type {
  ReviewPreviewPresentationStatus,
  ReviewPreviewRendererStatus,
} from './preview-presentation-state';
import {
  reviewPresentedStageProjection,
  type ReviewPresentedGeometry,
} from '../../workflows/video-review/gpu-preview-geometry';
import { ReviewSceneVideo, ReviewRegionOverlay } from './stage-video';
import { ReviewCursorPathOverlay, reviewCursorPathSegment } from './cursor-path-overlay';
import type { ReviewAnnotationEditing } from './annotation-effects-overlay';
import {
  presentationMainColorOpacity,
  presentationMainColor,
  type PresentationSequencePlan,
} from '../../features/video/review/presentation-sequence';
import {
  useStagePresentation,
  ReviewStagePresentationFeedback,
  ReviewHeaderFailure,
} from './stage-presentation';
import type { QuickPreviewPreferences } from '../../features/video/preview/quick-preferences';
import { useViewportPanGesture } from '@sniptale/ui/viewport-pan';
import {
  type useReviewStageGeometry,
  reviewStageCommentGeometry,
  useReviewStageViewport,
  resolveReviewStageGeometry,
  resolveReviewClickRaster,
  type ReviewStageDisplayScale,
  type ReviewStageScene,
  type ReviewStageCommentGeometry,
} from './stage-geometry';
import { ReviewWatermarkOverlay } from './watermark-overlay';
import { ReviewKeyOverlay } from './key-animation-overlay';
import { ReviewStageBackground } from './background-blur-preview';
import {
  projectQuickEditPoint,
  quickEditPlaneProjection,
  quickEditProjectionCss,
  invertQuickEditProjection,
} from '../../features/video/composition/motion/spatial-geometry';
import { ReviewClickOverlay } from './click-animation-overlay';
import { ReviewClickPositionOverlay, type ReviewClickEditing } from './click-position-overlay';
import type { ReviewClickCue } from '../../features/video/review/click-animation';
import { ReviewMotionBlurPreview } from './motion-blur-preview';
import { ReviewBorderOverlay } from './border-overlay';
import { reviewSplitScreenAt } from '../../workflows/video-review/camera-split-screen';
import { quickEditWebcamFrameAt } from '../../features/video/review/advanced/webcam';
import {
  ReviewWebcamOverlay,
  type ReviewWebcamManualBinding,
  type ReviewWebcamStageBinding,
} from './webcam-overlay';
import { useReviewWindowHeader } from './use-window-header';
import {
  ReviewCutBlackout,
  type ReviewCutPreviewBinding,
  type ReviewCutPreviewRaster,
} from './cut-transition-preview';
import {
  ReviewStageFocusControl,
  ReviewStageFocusTargets,
  type ReviewStageFocus,
  type ReviewStageFocusPicker,
} from './stage-focus';
import { ReviewSpotlightOverlay } from './spotlight-overlay';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useSyncExternalStore,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  type ReactNode,
} from 'react';
import { projectVideoRegion } from '../../features/video/review/geometry';
import type {
  CanvasComment,
  ReviewAnnotation,
  ReviewRegion,
  ReviewSource,
} from '../../features/video/review/types';
import {
  type computeQuickEditSceneLayout,
  computeQuickEditSpatialWindow,
  computeQuickEditSceneSize,
  computeQuickEditSourceWindowTransform,
  computeQuickEditSceneCamera,
} from '../../features/video/review/advanced/scene';
import type {
  QuickEditBackgroundSettings,
  QuickEditCameraTransform,
} from '../../features/video/review/advanced/types';
import { ReviewCommentOverlay } from './comment-overlay';
import { useReviewDrawingPlane } from './stage-drawing';

/** Publication receipt emitted only after the stage front updates for the reported frame. */
export type ReviewPresentedFrameReceipt = {
  resultTime: number;
  generation?: number | undefined;
  currentScene?: boolean | undefined;
};

/** Scoped presentation status reported by the stage publication owner. */
export type ReviewPresentedStatus = {
  phase: ReviewPreviewPresentationStatus['phase'];
  generation?: number | undefined;
  currentScene?: boolean | undefined;
};

type ReviewStageCommentBinding = {
  items: readonly CanvasComment[];
  annotations: readonly ReviewAnnotation[];
  time: number;
  background: QuickEditBackgroundSettings;
  camera: QuickEditCameraTransform | null;
  selectedId: string | null;
  busy: boolean;
  onSelect(id: string): void;
  onMove(id: string, position: { x: number; y: number }): void;
  /** Reports the stage geometry for attachment switching; null hides overlays. */
  onGeometry?(geometry: ReviewStageCommentGeometry): void;
};

/** Presentation-only scale mode provided by fullscreen hosts without altering export geometry. */
const ReviewStageDisplayScaleContext = createContext<ReviewStageDisplayScale>('fit');

export const ReviewStageDisplayScaleProvider = ReviewStageDisplayScaleContext.Provider;

const STAGE_PAN_INTERACTIVE_SELECTOR = [
  'button',
  'input',
  'textarea',
  'select',
  '[role="button"]',
  '[data-focus-frame]',
  '[data-ui="gallery.videoReview.focusPick"]',
  '[data-ui="gallery.videoReview.zoomTarget"]',
].join(',');

type ReviewStageProps = {
  displayScale?: ReviewStageDisplayScale | undefined;
  previewOverlay?: ReactNode;
  cursorAppearance?: Parameters<typeof useStagePresentation>[0]['cursorAppearance'];
  cursorMotions?: Parameters<typeof useStagePresentation>[0]['cursorMotions'];
  recordedCursor?: Parameters<typeof useStagePresentation>[0]['recordedCursor'];
  cursorPath?: Omit<Parameters<typeof ReviewCursorPathOverlay>[0], 'width' | 'height'> | undefined;
  annotationEditing?: ReviewAnnotationEditing | undefined;
  onAnnotationGeometry?: ReviewAnnotationEditing['editor']['setGeometry'] | undefined;
  captions?: Parameters<typeof useStagePresentation>[0]['captions'];
  annotationEffects?: Parameters<typeof useStagePresentation>[0]['annotationEffects'];
  readAsset?: Parameters<typeof useStagePresentation>[0]['readAsset'];
  onCaptionSelect?: ((id: string) => void) | undefined;
  preview?:
    | {
        preferences: QuickPreviewPreferences;
        diagnostics?: NonNullable<
          Parameters<typeof useStagePresentation>[0]['preview']
        >['diagnostics'];
        playing: boolean;
        preparingPlayback?: boolean;
        registerVisualStart?: NonNullable<
          Parameters<typeof useStagePresentation>[0]['preview']
        >['registerVisualStart'];
        onPresentationActive?: (sourceIdentity: string, active: boolean) => void;
        onDecodedSurfaceOwnership?: NonNullable<
          Parameters<typeof useStagePresentation>[0]['preview']
        >['onDecodedSurfaceOwnership'];
        nativeVisualGated?:
          | { read(): boolean; subscribe(listener: () => void): () => void }
          | undefined;
        onPresentedTime?:
          | ((
              sourceIdentity: string,
              resultTime: number,
              receipt?: ReviewPresentedFrameReceipt
            ) => void)
          | undefined;
        onPresentationStatus?:
          | ((sourceIdentity: string, status: ReviewPresentedStatus) => void)
          | undefined;
        interacting?: boolean;
        sourceToResult(time: number): number | null;
        readPosition?: NonNullable<
          Parameters<typeof useStagePresentation>[0]['preview']
        >['readPosition'];
        seekRevision?: number | undefined;
        onRendererStatus?: ((status: ReviewPreviewRendererStatus | null) => void) | undefined;
        onRaster?: ((size: { width: number; height: number } | null) => void) | undefined;
        sourceFrameRate?: number | undefined;
        waitingReason?: string | undefined;
      }
    | undefined;
  outerFadePlan?: PresentationSequencePlan | undefined;
  watermark?:
    | (Omit<Parameters<typeof ReviewWatermarkOverlay>[0], 'output'> & {
        pending?: boolean | undefined;
      })
    | undefined;
  keyCues?: readonly import('../../features/video/review/key-animation').ReviewKeyCue[] | undefined;
  clickCues?: readonly ReviewClickCue[] | undefined;
  clickEditing?: ReviewClickEditing | undefined;
  webcam?: ReviewWebcamStageBinding | undefined;
  backgroundImageUrl?: string | undefined;
  backgroundPending?: boolean | undefined;
  cutPreview?: ReviewCutPreviewBinding | undefined;
  onCutRaster?: ((raster: ReviewCutPreviewRaster) => void) | undefined;
  url: string;
  source: ReviewSource;
  video: RefObject<HTMLVideoElement | null>;
  drawing: boolean;
  region: ReviewRegion | undefined;
  /** One scene: applied background and the camera at the represented frame. */
  scene?: ReviewStageScene;
  /** Selected focus controls; disabled during playback and export by the binding. */
  zoom?: ReviewStageFocus;
  focusPicker?: ReviewStageFocusPicker | undefined;
  sourceTime?: number;
  comments?: ReviewStageCommentBinding;
  onRegion(value: ReviewRegion): void;
  onReady(): void;
  onMediaReady?: Parameters<typeof ReviewSceneVideo>[0]['onMediaReady'];
  onTime(time: number): void;
  onPlaying(value: boolean): void;
  onEnded?: (() => void) | undefined;
  onError(): void;
};

/** Native artwork resources change with authored header geometry, not camera receipts. */
function useStageHeader(
  props: Pick<ReviewStageProps, 'source' | 'scene'>,
  sceneLayout: ReturnType<typeof useReviewStageGeometry>['sceneLayout']
) {
  // Match the SVG viewport to the fitted header allocation, including its rounded toolbar rows.
  // A source-rounded SVG in a differently shaped img box otherwise gains internal letterboxing.
  const headerDisplayHeight = sceneLayout
    ? Math.round(
        ((((sceneLayout.visibleVideoRect ?? sceneLayout.videoRect).y - sceneLayout.windowRect.y) *
          props.source.width) /
          (sceneLayout.visibleVideoRect ?? sceneLayout.videoRect).width) *
          1e6
      ) / 1e6
    : undefined;
  return useReviewWindowHeader(
    props.scene?.windowHeader,
    props.source.width,
    props.source.height,
    headerDisplayHeight
  );
}

function reviewStageProjections(
  props: Pick<ReviewStageProps, 'scene'>,
  sceneLayout: ReturnType<typeof useReviewStageGeometry>['sceneLayout'],
  presented: ReviewPresentedGeometry | null | undefined,
  output: { width: number; height: number }
) {
  const motion =
    sceneLayout && props.scene
      ? computeQuickEditSceneCamera(sceneLayout, props.scene.background)
      : { x: 0, y: 0, scale: 1, backgroundScale: 1 };
  const window = sceneLayout
    ? computeQuickEditSpatialWindow(sceneLayout, props.scene?.background ?? { enabled: false })
    : null;
  const projection =
    sceneLayout?.spatial && presented && output
      ? reviewPresentedStageProjection(presented, output)
      : sceneLayout?.spatial && window
        ? quickEditPlaneProjection(window, window, sceneLayout.spatial)
        : undefined;
  const windowProjection =
    sceneLayout?.spatial && presented && output
      ? reviewPresentedStageProjection(presented, output, 'window')
      : projection;
  return { motion, projection, windowProjection };
}

/** Pointer inversion and local drafts follow only the accepted overlay geometry. */
function useStageInteractionGeometry(
  props: Pick<ReviewStageProps, 'source' | 'scene' | 'drawing' | 'region' | 'onRegion' | 'video'>,
  geometry: Pick<ReturnType<typeof useReviewStageGeometry>, 'sceneLayout' | 'content'>,
  presented: ReviewPresentedGeometry | null | undefined,
  output: { width: number; height: number }
) {
  const { sceneLayout, content } = geometry;
  const { motion, projection, windowProjection } = reviewStageProjections(
    props,
    sceneLayout,
    presented,
    output
  );
  const plane = useReviewDrawingPlane({
    crop: sceneLayout?.sourceCrop,
    inverseProjection: projection
      ? (invertQuickEditProjection(projection) ?? undefined)
      : undefined,
    drawing: props.drawing,
    content,
    region: props.region,
    onRegion: props.onRegion,
    pause: () => props.video.current?.pause(),
  });
  const projected = plane.drag
    ? projectVideoRegion(plane.drag, content)
    : props.region
      ? projectVideoRegion(props.region, content)
      : null;
  return { motion, projection, windowProjection, plane, projected };
}

type StageGeometrySource = ReturnType<typeof createStageGeometrySource>;
type StageDrawingHandlers = ReturnType<typeof useReviewDrawingPlane>;

/** The publication owner already validates frames; this mounted source routes their UI consumers. */
function createStageGeometrySource(source: string) {
  let active = false;
  let current: {
    geometry: ReviewPresentedGeometry | null;
    sourceTime: number | undefined;
    resultTime: number | undefined;
  } | null = null;
  let structure: ReviewPresentedGeometry | null = null;
  let structureKey = '';
  const listeners = new Set<() => void>();
  const structuralListeners = new Set<() => void>();
  return {
    read: () => current,
    readStructure: () => structure,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    subscribeStructure(listener: () => void) {
      structuralListeners.add(listener);
      return () => {
        structuralListeners.delete(listener);
      };
    },
    activate() {
      active = true;
    },
    dispose() {
      active = false;
      current = null;
      structure = null;
      structureKey = '';
    },
    publish(
      geometry: ReviewPresentedGeometry | null,
      identity: string | undefined,
      sourceTime?: number,
      resultTime = geometry?.resultTime
    ) {
      if (!active || (identity !== undefined && identity !== source)) return false;
      if (
        current?.geometry === geometry &&
        current.sourceTime === sourceTime &&
        current.resultTime === resultTime
      )
        return true;
      current =
        geometry === null && sourceTime === undefined ? null : { geometry, sourceTime, resultTime };
      // Canonical aspect and authored frame shell can change while a prior front stays visible.
      const key = geometry
        ? JSON.stringify([
            geometry.logical,
            geometry.scene.background,
            geometry.scene.canvas,
            geometry.scene.windowHeader,
          ])
        : '';
      if (key !== structureKey) {
        structureKey = key;
        structure = geometry;
        for (const listener of structuralListeners) listener();
      }
      for (const listener of listeners) listener();
      return true;
    },
  };
}

function representedStageProps(props: ReviewStageProps, presented: ReviewPresentedGeometry | null) {
  return presented && props.scene
    ? {
        ...props,
        scene: {
          ...props.scene,
          ...presented.scene,
          canvas: presented.scene.canvas,
          windowHeader: presented.scene.windowHeader,
          camera: presented.camera,
          ...(props.scene.focus
            ? {
                focus: {
                  ...props.scene.focus,
                  regions: presented.scene.zoomRegions,
                  time: presented.resultTime,
                },
              }
            : {}),
        },
      }
    : props;
}

/** One stage binding: the applied scene, drawing plane, and overlay comment stack. */
export function ReviewStage(inputProps: ReviewStageProps) {
  const inheritedDisplayScale = useContext(ReviewStageDisplayScaleContext);
  const displayScale: ReviewStageDisplayScale = inputProps.displayScale ?? inheritedDisplayScale;
  const props =
    displayScale === 'original' && inputProps.displayScale !== 'original'
      ? { ...inputProps, displayScale }
      : inputProps;
  const host = useRef<HTMLDivElement>(null);
  const publication = useRef<HTMLDivElement>(null);
  const panEnabled = displayScale === 'original' && !props.drawing;
  const pan = useViewportPanGesture(host);
  const [hand, setHand] = useState(false);
  const handActive = hand && panEnabled && !!props.annotationEditing;
  const panLabel = translate(
    handActive ? 'gallery.videoReview.graphicSelect' : 'gallery.videoReview.graphicPan'
  );
  const finishPan = pan.finish;
  useEffect(() => {
    if (!panEnabled) finishPan();
    return finishPan;
  }, [panEnabled, finishPan]);
  useEffect(() => {
    if (displayScale !== 'original' && host.current) {
      host.current.scrollLeft = 0;
      host.current.scrollTop = 0;
    }
  }, [displayScale]);
  const geometrySource = useMemo(() => createStageGeometrySource(props.url), [props.url]);
  useLayoutEffect(() => {
    geometrySource.activate();
    return () => geometrySource.dispose();
  }, [geometrySource]);
  const presented = useSyncExternalStore(
    geometrySource.subscribeStructure,
    geometrySource.readStructure
  );
  const representedProps = representedStageProps(props, presented);
  const onPresentedTime = props.preview?.onPresentedTime;
  const receiveGeometry = useCallback(
    (geometry: ReviewPresentedGeometry | null, sourceTime?: number, sourceIdentity?: string) => {
      if (geometrySource.publish(geometry, sourceIdentity, sourceTime) && geometry)
        onPresentedTime?.(props.url, geometry.resultTime, {
          resultTime: geometry.resultTime,
          generation: geometry.generation,
          currentScene:
            geometry.generation === undefined || geometry.sceneGeneration === geometry.generation,
        });
    },
    [geometrySource, props.url, onPresentedTime]
  );
  const viewport = useReviewStageViewport(host);
  const drawingHandlers = useRef<StageDrawingHandlers | null>(null);
  const montage = useSequenceExecution();
  const reportInputs = useRef({ props, viewport, montage });
  const reportGeometry = useCallback(() => {
    const current = reportInputs.current;
    const accepted = geometrySource.read()?.geometry ?? null;
    const represented = representedStageProps(current.props, accepted);
    const geometry = resolveReviewStageGeometry(represented, current.viewport, accepted);
    const comments = reviewStageCommentGeometry(represented, geometry, accepted);
    if (comments) current.props.comments?.onGeometry?.(comments);
    (current.props.onAnnotationGeometry ?? current.props.annotationEditing?.editor.setGeometry)?.(
      selectedSequenceGeometry(
        current.montage,
        current.props.annotationEditing,
        geometry.annotationGeometry,
        geometry.size,
        accepted?.resultTime ?? current.props.annotationEditing?.time ?? 0
      )
    );
  }, [geometrySource]);
  useLayoutEffect(() => {
    reportInputs.current = { props, viewport, montage };
    reportGeometry();
  });
  useLayoutEffect(() => geometrySource.subscribe(reportGeometry), [geometrySource, reportGeometry]);

  const [cutRaster, setCutRaster] = useState<ReviewCutPreviewRaster>({
    active: false,
    frame: null,
  });
  const displayedGeometry = resolveReviewStageGeometry(representedProps, viewport, presented);
  const { size, watermarkOutput, sceneLayout, backgroundPaint, spotlight, overlayClip } =
    displayedGeometry;
  const requestedGeometry = presented
    ? resolveReviewStageGeometry(props, viewport)
    : displayedGeometry;
  const { presentation, beginInteraction } = useStagePresentation(
    props,
    publication,
    requestedGeometry.watermarkOutput,
    requestedGeometry.size,
    receiveGeometry
  );
  const onPresentationStatus = props.preview?.onPresentationStatus;
  const presentationPhase = presentation.active ? presentation.status?.phase : 'inactive';
  const presentationGeneration = presentation.active ? presentation.status?.generation : undefined;
  const presentationCurrentScene =
    presentation.active && presentation.status?.currentScene === true;
  useEffect(() => {
    if (!onPresentationStatus || presentationPhase !== 'failed' || !presentationCurrentScene)
      return;
    onPresentationStatus(props.url, {
      phase: 'failed',
      ...(presentationGeneration !== undefined ? { generation: presentationGeneration } : {}),
      currentScene: true,
    });
  }, [
    onPresentationStatus,
    props.url,
    presentationPhase,
    presentationGeneration,
    presentationCurrentScene,
  ]);
  const sourceToResult = props.preview?.sourceToResult;
  const readPosition = props.preview?.readPosition;
  const nativeVisualGated = useSyncExternalStore(
    props.preview?.nativeVisualGated?.subscribe ?? noNativeVisualGatedSubscription,
    props.preview?.nativeVisualGated?.read ?? noNativeVisualGatedSnapshot
  );
  const nativeComments = !presentation.active && (props.comments?.items.length ?? 0) > 0;
  useEffect(() => {
    const video = props.video.current;
    if (presentation.active || nativeVisualGated || !video || (!onPresentedTime && !nativeComments))
      return;
    let disposed = false;
    let frame: number | null = null;
    let paint: number | null = null;
    let epoch = 0;
    let seekTarget: number | null = null;
    const publishNative = (sourceTime: number) => {
      if (readPosition?.().source?.kind === 'freeze') return;
      if (nativeComments)
        geometrySource.publish(
          null,
          props.url,
          sourceTime,
          sourceToResult?.(sourceTime) ?? undefined
        );
    };
    const confirmNative = (sourceTime: number) => {
      if (readPosition?.().source?.kind === 'freeze') return;
      const resultTime = sourceToResult?.(sourceTime);
      if (resultTime !== null && resultTime !== undefined)
        onPresentedTime?.(props.url, resultTime, { resultTime, currentScene: true });
    };
    const cancel = () => {
      epoch++;
      if (frame !== null) video.cancelVideoFrameCallback(frame);
      if (paint !== null) cancelAnimationFrame(paint);
      frame = null;
      paint = null;
    };
    const observe = () => {
      if (frame !== null || typeof video.requestVideoFrameCallback !== 'function') return;
      const revision = epoch;
      frame = video.requestVideoFrameCallback((_now, metadata) => {
        if (disposed || revision !== epoch) return;
        frame = null;
        if (!video.seeking) {
          publishNative(
            Number.isFinite(metadata?.mediaTime) ? metadata.mediaTime : video.currentTime
          );
          if (seekTarget !== null && video.currentTime === seekTarget) {
            confirmNative(seekTarget);
            seekTarget = null;
          }
        }
        if (video.seeking || (nativeComments && props.preview?.playing)) observe();
      });
    };
    const seeking = () => {
      cancel();
      seekTarget = video.currentTime;
      observe();
    };
    const seeked = () => {
      if (typeof video.requestVideoFrameCallback === 'function') {
        observe();
        return;
      }
      const target = video.currentTime;
      const revision = epoch;
      paint = requestAnimationFrame(() => {
        paint = requestAnimationFrame(() => {
          paint = null;
          if (!disposed && revision === epoch && !video.seeking && video.currentTime === target) {
            publishNative(target);
            confirmNative(target);
          }
        });
      });
    };
    const nativeTime = () => {
      if (typeof video.requestVideoFrameCallback !== 'function' && !video.seeking)
        publishNative(video.currentTime);
    };
    video.addEventListener('seeking', seeking);
    video.addEventListener('seeked', seeked);
    video.addEventListener('loadeddata', seeked);
    if (nativeComments) {
      video.addEventListener('timeupdate', nativeTime);
      if (typeof video.requestVideoFrameCallback === 'function') observe();
      else nativeTime();
    }
    return () => {
      disposed = true;
      cancel();
      video.removeEventListener('seeking', seeking);
      video.removeEventListener('seeked', seeked);
      video.removeEventListener('loadeddata', seeked);
      video.removeEventListener('timeupdate', nativeTime);
    };
  }, [
    presentation.active,
    nativeVisualGated,
    props.video,
    props.url,
    props.preview?.playing,
    sourceToResult,
    readPosition,
    onPresentedTime,
    nativeComments,
    geometrySource,
  ]);
  const manual = presentation.active && presentation.status.actualRaster !== null;
  // The manual front owns local artwork. Retain the native base header for a handoff.
  const header = useStageHeader(manual ? props : representedProps, manual ? null : sceneLayout);
  const { motion, projection } = reviewStageProjections(
    representedProps,
    sceneLayout,
    presented,
    size
  );
  const getFrame = () => (cutRaster.active ? cutRaster.frame : props.video.current);
  const frame = (
    <ReviewStageFrame
      props={representedProps}
      geometry={{ sceneLayout, size, backgroundPaint, spotlight, overlayClip }}
      manual={manual}
      nativeGated={nativeVisualGated}
      header={header}
      motion={motion}
      projection={projection}
      projected={
        !manual && props.region ? projectVideoRegion(props.region, displayedGeometry.content) : null
      }
      publication={publication}
      onCutRaster={setCutRaster}
      getFrame={getFrame}
    />
  );
  const middlePan = useRef<{ id: number; x: number; y: number } | null>(null);
  const endPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (middlePan.current?.id === event.pointerId) middlePan.current = null;
    pan.end(event);
  };
  const handleHostPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!panEnabled) return;
    if (event.button === 1) {
      event.preventDefault();
      middlePan.current = {
        id: event.pointerId,
        x: event.clientX + event.currentTarget.scrollLeft,
        y: event.clientY + event.currentTarget.scrollTop,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    if (event.target instanceof Element && event.target.closest(STAGE_PAN_INTERACTIVE_SELECTOR))
      return;
    pan.start(event);
  };
  return (
    <div
      ref={host}
      data-ui="gallery.videoReview.workspaceSurface"
      data-display-scale={displayScale === 'original' ? 'original' : undefined}
      tabIndex={displayScale === 'original' ? 0 : undefined}
      style={{
        backgroundColor:
          'var(--sniptale-review-workspace-color, var(--sniptale-color-surface-canvas))',
      }}
      onPointerDownCapture={beginInteraction}
      onPointerDown={handleHostPointerDown}
      onPointerMove={
        panEnabled
          ? (event) => {
              const current = middlePan.current;
              if (current?.id === event.pointerId) {
                event.currentTarget.scrollLeft = current.x - event.clientX;
                event.currentTarget.scrollTop = current.y - event.clientY;
              } else pan.move(event);
            }
          : undefined
      }
      onPointerUp={panEnabled ? endPan : undefined}
      onPointerCancel={panEnabled ? endPan : undefined}
      onLostPointerCapture={panEnabled ? endPan : undefined}
      className={[
        'relative min-h-36 flex-1 rounded-[var(--sniptale-radius-sm)]',
        displayScale === 'original' ? 'overflow-auto' : 'overflow-hidden',
        'bg-[var(--sniptale-color-surface-canvas)]',
      ].join(' ')}
    >
      {panEnabled && props.annotationEditing && (
        <button
          type="button"
          className="sticky top-2 left-2 z-40 rounded bg-[var(--sniptale-color-media-label)]
            p-2 text-[var(--sniptale-color-media-ink)]"
          aria-label={panLabel}
          title={panLabel}
          onClick={() => setHand(!hand)}
        >
          {handActive ? <MousePointer2 size={16} /> : <Hand size={16} />}
        </button>
      )}
      <ReviewHeaderFailure failed={!manual && header.failed} retry={header.retry} />
      <div
        data-ui="gallery.videoReview.stage"
        className="absolute overflow-hidden bg-[var(--sniptale-color-media-base)]"
        style={{
          left: size.x,
          top: size.y,
          width: size.width,
          height: size.height,
          cursor: props.drawing
            ? 'crosshair'
            : panEnabled && (!props.annotationEditing || pan.dragging)
              ? pan.dragging
                ? 'grabbing'
                : 'grab'
              : 'default',
          touchAction: props.drawing ? 'none' : 'auto',
        }}
        onPointerDown={(event) => drawingHandlers.current?.onPointerDown(event)}
        onPointerMove={(event) => drawingHandlers.current?.onPointerMove(event)}
        onPointerUp={(event) => drawingHandlers.current?.onPointerUp(event)}
        onPointerCancel={() => drawingHandlers.current?.onPointerCancel()}
      >
        <ReviewStageGeometryLayers
          hand={handActive}
          props={props}
          source={geometrySource}
          viewport={viewport}
          manual={manual}
          nativeGated={nativeVisualGated}
          header={header}
          drawingHandlers={drawingHandlers}
          frame={frame}
          publication={publication}
          onCutRaster={setCutRaster}
          getFrame={getFrame}
          onCommentPreview={presentation.onCommentPreview}
          onClickPreview={presentation.onClickPreview}
          clickPreviews={presentation.clickPreviews}
          webcamManual={presentation.active ? presentation.webcamManual : undefined}
          beforeAnnotation={
            <>
              {props.webcam ? (
                <ReviewWebcamOverlay
                  binding={props.webcam}
                  main={props.video}
                  output={size}
                  manual={presentation.active ? presentation.webcamManual : undefined}
                  onPreviewPlacement={presentation.onWebcamPreview}
                />
              ) : null}
              {!manual ? (
                <ReviewKeyOverlay
                  cues={props.keyCues}
                  time={props.scene?.focus?.time ?? 0}
                  output={size}
                />
              ) : null}
              {props.watermark && (
                <ReviewWatermarkOverlay
                  {...reviewWatermarkOverlayProps(props.watermark)}
                  output={watermarkOutput}
                  manual={manual ? presentation.watermarkManual : undefined}
                />
              )}
              {!manual ? (
                <>
                  <ReviewCutBlackout binding={props.cutPreview} />
                  <ReviewStageOuterFade
                    plan={props.outerFadePlan}
                    time={props.scene?.focus?.time ?? 0}
                  />
                </>
              ) : null}
            </>
          }
          afterAnnotation={props.previewOverlay}
        />
      </div>
      <ReviewStagePresentationFeedback
        presentation={presentation}
        waitingReason={props.preview?.waitingReason}
        nativeWaiting={!manual && nativeVisualGated}
        showFrameRate={props.preview?.preferences.showFrameRate ?? false}
        captions={props.captions}
        onCaptionSelect={props.onCaptionSelect}
      />
    </div>
  );
}

/** Only accepted geometry, hit targets and reporting subscribe at the publication cadence. */
function ReviewStageGeometryLayers({
  hand,
  props,
  source,
  viewport,
  manual,
  nativeGated,
  header,
  drawingHandlers,
  frame,
  publication,
  onCutRaster,
  getFrame,
  onCommentPreview,
  onClickPreview,
  clickPreviews,
  webcamManual,
  beforeAnnotation,
  afterAnnotation,
}: {
  hand: boolean;
  props: ReviewStageProps;
  source: StageGeometrySource;
  viewport: { width: number; height: number };
  manual: boolean;
  nativeGated: boolean;
  header: ReturnType<typeof useReviewWindowHeader>;
  drawingHandlers: RefObject<StageDrawingHandlers | null>;
  frame: ReactNode;
  publication: RefObject<HTMLDivElement | null>;
  onCutRaster(value: ReviewCutPreviewRaster): void;
  getFrame(): CanvasImageSource | null;
  onCommentPreview: ReturnType<typeof useStagePresentation>['presentation']['onCommentPreview'];
  onClickPreview?:
    | ReturnType<typeof useStagePresentation>['presentation']['onClickPreview']
    | undefined;
  clickPreviews?:
    | ReturnType<typeof useStagePresentation>['presentation']['clickPreviews']
    | undefined;
  webcamManual: ReviewWebcamManualBinding | undefined;
  beforeAnnotation: ReactNode;
  afterAnnotation: ReactNode;
}) {
  const execution = useSequenceExecution();
  const monitor = useContext(PreviewMonitorContext);
  const showSequencePlane =
    !monitor?.view && execution && manual && !props.drawing && !props.preview?.playing;
  const visibleGeometry = !!(
    showSequencePlane ||
    props.drawing ||
    props.region ||
    props.zoom ||
    props.focusPicker ||
    props.cursorPath ||
    props.annotationEditing ||
    props.clickEditing ||
    props.comments?.items.length
  );
  const receipt = useSyncExternalStore(
    visibleGeometry ? source.subscribe : noStageGeometrySubscription,
    visibleGeometry ? source.read : noStageGeometrySnapshot
  );
  const presented = receipt?.geometry ?? null;
  const represented = representedStageProps(props, presented);
  const representedProps =
    props.comments && receipt?.sourceTime !== undefined
      ? {
          ...represented,
          comments: {
            ...props.comments,
            time: receipt.sourceTime,
            camera: presented?.camera ?? props.comments.camera,
          },
        }
      : represented;
  const geometry = resolveReviewStageGeometry(representedProps, viewport, presented);
  const {
    size,
    sceneLayout,
    zoomLayout,
    backgroundPaint,
    content,
    spotlight,
    borders,
    overlayClip,
  } = geometry;
  const annotationGeometry = geometry.annotationGeometry;
  const splitResultTime =
    presented?.resultTime ??
    receipt?.resultTime ??
    representedProps.scene?.focus?.time ??
    props.annotationEditing?.time ??
    props.webcam?.editor.time ??
    0;
  const splitSourceTime =
    receipt?.sourceTime ??
    props.webcam?.editor.sourceTime ??
    representedProps.sourceTime ??
    representedProps.comments?.time ??
    splitResultTime;
  const splitHasCamera = Boolean(
    props.webcam &&
    webcamManual?.ready &&
    quickEditWebcamFrameAt(
      props.webcam.settings,
      splitSourceTime,
      webcamManual.duration,
      splitResultTime
    )
  );
  const splitScreen = reviewSplitScreenAt(
    props.webcam?.settings,
    splitSourceTime,
    splitHasCamera,
    splitResultTime
  );
  const { motion, projection, windowProjection, plane, projected } = useStageInteractionGeometry(
    representedProps,
    { sceneLayout, content },
    presented,
    size
  );
  useLayoutEffect(() => {
    drawingHandlers.current = plane;
    return () => {
      if (drawingHandlers.current === plane) drawingHandlers.current = null;
    };
  }, [drawingHandlers, plane]);
  const motionId = props.cursorPath?.authoredMotion && props.cursorPath.path.segments[0]?.id;
  let cursorPlane =
    execution && motionId
      ? sequenceCursorPlane(execution, motionId, annotationGeometry, size, splitResultTime)
      : undefined;
  if (motionId && cursorPlane === undefined && annotationGeometry) {
    const active = evaluateCursorMotion(props.cursorMotions, splitSourceTime, splitResultTime);
    if (
      active &&
      active.motion.id.replace(/:slice:\d+$/, '') === motionId.replace(/:slice:\d+$/, '')
    ) {
      cursorPlane = canvasCursorPlane(annotationGeometry, size, active, active.motion.id);
    }
  }
  const cursorControls = stageCursorControls(props, sceneLayout, size, projection, cursorPlane);
  const clickEditing = props.clickEditing;
  const layers = (
    <div className="contents" inert={!!cursorControls}>
      {manual || !props.drawing ? (
        frame
      ) : (
        <ReviewStageFrame
          props={representedProps}
          geometry={{ sceneLayout, size, backgroundPaint, spotlight, overlayClip }}
          manual={manual}
          nativeGated={nativeGated}
          header={header}
          motion={motion}
          projection={projection}
          projected={projected}
          publication={publication}
          onCutRaster={onCutRaster}
          getFrame={getFrame}
        />
      )}
      {manual && projected && !sceneLayout?.spatial ? (
        <ReviewRegionOverlay
          drawing={props.drawing}
          projected={projected}
          offset={{ x: 0, y: 0 }}
        />
      ) : null}
      <ReviewStageContent
        manual={manual}
        headerImage={header.image}
        onCommentPreview={onCommentPreview}
        clickPreviews={clickPreviews}
        getFrame={getFrame}
        props={representedProps}
        geometry={{ size, sceneLayout, zoomLayout, borders, overlayClip }}
        projection={projection}
        windowProjection={windowProjection}
        projected={projected}
      />
      <ReviewStageComments
        comments={representedProps.comments}
        attachment="viewport"
        visualMode={manual ? 'handles' : undefined}
        onPreviewPosition={onCommentPreview}
        output={size}
        source={props.source}
        layout={sceneLayout}
      />
      {props.clickEditing &&
      !props.drawing &&
      !props.preview?.playing &&
      props.clickCues?.length ? (
        <ReviewClickPositionOverlay
          cues={props.clickCues}
          time={splitResultTime}
          output={size}
          video={sceneLayout?.videoTransform ?? content}
          sourceCrop={sceneLayout?.sourceCrop}
          windowClip={overlayClip?.rect}
          projection={projection}
          splitScreen={splitScreen}
          editing={props.clickEditing}
          onPreviewPosition={onClickPreview}
        />
      ) : null}
      {beforeAnnotation}
      {props.annotationEditing && annotationGeometry && (
        <PreviewGraphics
          activeHand={hand}
          binding={props.annotationEditing}
          geometry={annotationGeometry}
          size={size}
          splitScreen={splitScreen}
          time={splitResultTime}
        />
      )}
      {afterAnnotation}
      {clickEditing?.layerClicks?.length &&
      execution &&
      annotationGeometry &&
      !props.drawing &&
      !props.preview?.playing ? (
        <div className="pointer-events-none absolute inset-0 z-30">
          {sequenceClickPlanes(
            execution,
            annotationGeometry,
            size,
            splitResultTime,
            clickEditing.layerClicks
          ).map(({ owner, cues, video, projection, visibility, locked }) => (
            <ReviewClickPositionOverlay
              key={owner}
              cues={cues}
              time={splitResultTime}
              output={size}
              video={video}
              projection={projection}
              visibility={visibility}
              splitScreen={splitScreen}
              editing={locked ? { ...clickEditing, disabled: true } : clickEditing}
              onPreviewPosition={onClickPreview}
            />
          ))}
        </div>
      ) : null}
      {showSequencePlane && (
        <div
          className="pointer-events-none absolute inset-0 z-20"
          style={{
            transformOrigin: '0 0',
            transform: projection ? quickEditProjectionCss(projection) : undefined,
            clipPath: overlayClip
              ? 'inset(' +
                [
                  overlayClip.rect.y,
                  size.width - overlayClip.rect.x - overlayClip.rect.width,
                  size.height - overlayClip.rect.y - overlayClip.rect.height,
                  overlayClip.rect.x,
                ]
                  .map((distance) => distance + 'px')
                  .join(' ') +
                ' round ' +
                overlayClip.radius +
                'px)'
              : undefined,
          }}
        >
          <SequenceWindowPlane {...content} time={presented?.resultTime} />
        </div>
      )}
    </div>
  );
  return (
    <>
      {layers}
      {cursorControls && (
        <div className="pointer-events-none absolute inset-0 z-30">{cursorControls}</div>
      )}
    </>
  );
}

function stageCursorControls(
  { cursorPath, source }: ReviewStageProps,
  sceneLayout: ReturnType<typeof useReviewStageGeometry>['sceneLayout'],
  size: { width: number; height: number },
  projection: ReturnType<typeof useStageInteractionGeometry>['projection'],
  cursorPlane: ReturnType<typeof sequenceCursorPlane>
) {
  if (!sceneLayout || !cursorPath) return null;
  const video = sceneLayout.videoTransform;
  if (cursorPath.authoredMotion) {
    const segment = cursorPath.path.segments[0];
    if (!cursorPlane || !segment) return null;
    const { video, projection, visibility, owner } = cursorPlane;
    const editable = segment.keys.some((key) => {
      const point = projectQuickEditPoint(projection, {
        x: key.x * video.width,
        y: key.y * video.height,
      });
      return point && visibleCursorPoint(visibility, point);
    });
    if (!editable) return null;
    return (
      <ReviewCursorMotionOverlay
        {...cursorPath}
        output={size}
        key={JSON.stringify([owner, segment.id])}
        video={video}
        projection={projection}
        visibility={visibility}
      />
    );
  }
  const focus = reviewCursorPathSegment(cursorPath);
  if (projection || !focus || cursorPath.time < focus.start || cursorPath.time > focus.end)
    return null;
  return (
    <div
      className="pointer-events-none absolute"
      style={{
        left: video.x,
        top: video.y,
        width: video.width,
        height: video.height,
        clipPath: sceneLayout.sourceCrop
          ? `inset(${[
              sceneLayout.sourceCrop.y,
              1 - sceneLayout.sourceCrop.x - sceneLayout.sourceCrop.width,
              1 - sceneLayout.sourceCrop.y - sceneLayout.sourceCrop.height,
              sceneLayout.sourceCrop.x,
            ]
              .map((value) => `${value * 100}%`)
              .join(' ')})`
          : undefined,
      }}
    >
      <ReviewCursorPathOverlay
        {...cursorPath}
        width={source.width}
        height={source.height}
        displayWidth={video.width}
        bounds={{
          left: -video.x / video.width,
          top: -video.y / video.height,
          right: (size.width - video.x) / video.width,
          bottom: (size.height - video.y) / video.height,
        }}
      />
    </div>
  );
}

/** Native composition uses the same global envelope as the final manual fill. */
function ReviewStageOuterFade({
  plan,
  time,
}: {
  plan: PresentationSequencePlan | undefined;
  time: number;
}) {
  if (!plan) return null;
  return (
    <div
      data-ui="gallery.videoReview.outerFade"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-40"
      style={{
        backgroundColor: presentationMainColor(plan, time),
        opacity: presentationMainColorOpacity(plan, time),
      }}
    />
  );
}

/** Native and published base pixels share geometry before sharp content and editing overlays. */
function ReviewStageFrame({
  props,
  geometry,
  manual,
  nativeGated,
  header,
  motion,
  projection,
  projected,
  publication,
  onCutRaster,
  getFrame,
}: {
  props: ReviewStageProps;
  geometry: Pick<
    ReturnType<typeof useReviewStageGeometry>,
    'sceneLayout' | 'size' | 'backgroundPaint' | 'spotlight' | 'overlayClip'
  >;
  manual: boolean;
  nativeGated: boolean;
  header: ReturnType<typeof useReviewWindowHeader>;
  motion: ReturnType<typeof useStageInteractionGeometry>['motion'];
  projection: ReturnType<typeof useStageInteractionGeometry>['projection'];
  projected: ReturnType<typeof useStageInteractionGeometry>['projected'];
  publication: RefObject<HTMLDivElement | null>;
  onCutRaster(value: ReviewCutPreviewRaster): void;
  getFrame(): CanvasImageSource | null;
}) {
  const { sceneLayout, size, backgroundPaint, spotlight, overlayClip } = geometry;
  const hideNative = manual || nativeGated;
  return (
    <>
      {!hideNative ? (
        <ReviewStageBackground
          {...reviewBackgroundPlaneProps(props)}
          motion={motion}
          paint={backgroundPaint}
        />
      ) : null}
      <ReviewSceneVideo
        manual={hideNative}
        url={props.url}
        cutPreview={props.cutPreview}
        onCutRaster={onCutRaster}
        video={props.video}
        {...(props.scene ? { scene: props.scene } : {})}
        layout={sceneLayout}
        header={header}
        previewScale={size.width / Math.max(1, props.scene?.canvas?.width ?? props.source.width)}
        drawing={props.drawing}
        projected={projected}
        onReady={props.onReady}
        onMediaReady={props.onMediaReady}
        onTime={props.onTime}
        onPlaying={props.onPlaying}
        onEnded={props.onEnded}
        onError={props.onError}
      />
      {!hideNative ? (
        <ReviewStageNativeEffects
          props={props}
          geometry={{ sceneLayout, size, spotlight, overlayClip }}
          headerImage={header.image}
          projection={projection}
          getFrame={getFrame}
        />
      ) : null}
      <div
        ref={publication}
        data-ui="gallery.videoReview.manualPreview"
        className="pointer-events-none absolute inset-0"
        style={{ display: manual ? undefined : 'none' }}
      />
    </>
  );
}

/** Native-only optical effects consume the same frame and clip as the scene. */
function ReviewStageNativeEffects({
  props,
  geometry,
  headerImage,
  projection,
  getFrame,
}: {
  props: Pick<ReviewStageProps, 'drawing' | 'scene' | 'backgroundImageUrl' | 'source'>;
  geometry: Pick<
    ReturnType<typeof useReviewStageGeometry>,
    'sceneLayout' | 'size' | 'spotlight' | 'overlayClip'
  >;
  headerImage: ReturnType<typeof useReviewWindowHeader>['image'];
  projection: Parameters<typeof ReviewSpotlightOverlay>[0]['projection'];
  getFrame(): CanvasImageSource | null;
}) {
  const { sceneLayout, size, spotlight, overlayClip } = geometry;
  return (
    <>
      {(!props.drawing || sceneLayout?.spatial) && props.scene && sceneLayout ? (
        <ReviewMotionBlurPreview
          sourceFilters={props.scene.sourceFilters}
          sourceSize={props.source}
          scene={{ ...props.scene, source: props.source }}
          focus={props.scene.focus}
          camera={props.scene.camera}
          layout={sceneLayout}
          output={size}
          background={props.scene.background}
          imageUrl={props.backgroundImageUrl}
          headerImage={headerImage}
          sceneScale={size.width / Math.max(1, props.scene.canvas?.width ?? props.source.width)}
          getFrame={getFrame}
        />
      ) : null}
      <ReviewSpotlightOverlay
        projection={projection}
        output={size}
        frames={spotlight}
        clip={overlayClip}
      />
    </>
  );
}

/** Sharp content overlays and interaction targets share one projected plane. */
function ReviewStageContent({
  manual,
  headerImage,
  onCommentPreview,
  clickPreviews,
  getFrame,
  props,
  geometry,
  projection,
  windowProjection,
  projected,
}: {
  manual: boolean;
  headerImage: ReturnType<typeof useReviewWindowHeader>['image'];
  onCommentPreview: ReturnType<typeof useStagePresentation>['presentation']['onCommentPreview'];
  clickPreviews?:
    | ReturnType<typeof useStagePresentation>['presentation']['clickPreviews']
    | undefined;
  getFrame(): CanvasImageSource | null;
  props: ReviewStageProps;
  geometry: Pick<
    ReturnType<typeof useReviewStageGeometry>,
    'size' | 'sceneLayout' | 'zoomLayout' | 'borders' | 'overlayClip'
  >;
  projection:
    | import('../../features/video/composition/motion/spatial-geometry').QuickEditHomography
    | undefined;
  windowProjection: ReturnType<typeof useStageInteractionGeometry>['projection'];
  projected: ReturnType<typeof projectVideoRegion> | null;
}) {
  const { size, sceneLayout, zoomLayout, borders, overlayClip } = geometry;
  const effectiveClickCues =
    clickPreviews && Object.keys(clickPreviews).length > 0 && props.clickCues
      ? props.clickCues.map((cue) => {
          if (cue.gesture || !cue.id) return cue;
          const override = clickPreviews[cue.id];
          return override ? { ...cue, point: override } : cue;
        })
      : props.clickCues;
  const clickRaster =
    sceneLayout && props.scene && overlayClip
      ? resolveReviewClickRaster(sceneLayout, props.scene.background, overlayClip)
      : undefined;
  const spatialFocus =
    !!props.zoom && props.zoom.region.effect === '3d' && !!props.zoom.selectedKeyId;
  const windowFocus =
    !!props.zoom && !props.zoom.region.spotlight && !props.zoom.region.border && !spatialFocus;
  const focusLayout = spatialFocus ? (sceneLayout ?? zoomLayout) : zoomLayout;
  const focus =
    props.zoom && focusLayout ? (
      <ReviewStageFocusControl
        scene={props.scene ? { ...props.scene, source: props.source } : undefined}
        camera={props.scene?.camera}
        projection={windowFocus ? windowProjection : projection}
        key={`${props.zoom.region.id}:${props.zoom.selectedKeyId ?? ''}`}
        focus={props.zoom}
        behindTargets={!!props.focusPicker}
        layout={focusLayout}
        output={size}
      />
    ) : null;
  return (
    <>
      <div
        className="pointer-events-none absolute inset-0"
        style={
          projection
            ? { transformOrigin: '0 0', transform: quickEditProjectionCss(projection) }
            : undefined
        }
      >
        {sceneLayout?.spatial && projected ? (
          <ReviewRegionOverlay
            drawing={props.drawing}
            projected={projected}
            offset={{ x: 0, y: 0 }}
          />
        ) : null}
        {!manual ? <ReviewBorderOverlay output={size} frames={borders} clip={overlayClip} /> : null}
        {!manual ? (
          <ReviewClickOverlay
            getFrame={getFrame}
            cues={effectiveClickCues}
            time={props.scene?.focus?.time ?? 0}
            output={size}
            video={clickRaster?.video}
            sourceWidth={props.source.width}
            headerImage={headerImage}
            window={clickRaster?.window}
            clip={clickRaster?.clip}
            transform={clickRaster?.transform}
          />
        ) : null}
        <ReviewStageComments
          comments={props.comments}
          attachment="content"
          visualMode={manual ? 'handles' : undefined}
          onPreviewPosition={onCommentPreview}
          clip={projection || sceneLayout?.sourceCrop ? overlayClip : undefined}
          projection={projection}
          output={size}
          source={props.source}
          layout={sceneLayout}
        />
        {props.focusPicker && sceneLayout ? (
          <ReviewStageFocusTargets
            picker={props.focusPicker}
            clip={overlayClip}
            output={size}
            selectedId={props.zoom?.region.id}
            video={computeQuickEditSourceWindowTransform(sceneLayout)}
          />
        ) : null}
        {windowFocus || spatialFocus ? null : focus}
      </div>
      {windowFocus ? (
        <div
          className="pointer-events-none absolute inset-0"
          style={
            windowProjection
              ? { transformOrigin: '0 0', transform: quickEditProjectionCss(windowProjection) }
              : undefined
          }
        >
          {focus}
        </div>
      ) : null}
      {spatialFocus ? focus : null}
    </>
  );
}

/** Overlay comment stack using the shared scene geometry. */
function ReviewStageComments(props: {
  visualMode?: 'handles' | undefined;
  onPreviewPosition?: Parameters<typeof ReviewCommentOverlay>[0]['onPreviewPosition'];
  clip?: Parameters<typeof ReviewCommentOverlay>[0]['clip'];
  attachment: CanvasComment['attachment'];
  projection?:
    | import('../../features/video/composition/motion/spatial-geometry').QuickEditHomography
    | undefined;
  comments: ReviewStageCommentBinding | undefined;
  layout: ReturnType<typeof computeQuickEditSceneLayout> | null;
  output: { width: number; height: number };
  source: ReviewSource;
}) {
  if (!props.comments?.items.length) return null;
  return (
    <ReviewCommentOverlay
      visualMode={props.visualMode}
      onPreviewPosition={props.onPreviewPosition}
      clip={props.clip}
      projection={props.projection}
      layout={props.layout ?? undefined}
      comments={props.comments.items.filter((c) => c.attachment === props.attachment)}
      annotations={props.comments.annotations}
      output={props.output}
      source={props.source}
      background={props.comments.background}
      camera={props.comments.camera}
      time={props.comments.time}
      selectedId={props.comments.selectedId}
      busy={props.comments.busy}
      onSelect={props.comments.onSelect}
      onMove={props.comments.onMove}
    />
  );
}

function reviewWatermarkOverlayProps(watermark: NonNullable<ReviewStageProps['watermark']>) {
  const { pending: _pending, ...overlay } = watermark;
  return overlay;
}

function reviewBackgroundPlaneProps(props: ReviewStageProps) {
  return {
    background: props.scene?.background,
    sceneSize: props.scene
      ? computeQuickEditSceneSize({ ...props.scene, source: props.source })
      : props.source,
    imageUrl: props.backgroundImageUrl,
    currentTime: props.scene?.focus?.time ?? 0,
    playing: props.preview?.playing,
    getCurrentTime: () =>
      props.preview?.sourceToResult(props.video.current?.currentTime ?? 0) ??
      props.scene?.focus?.time ??
      0,
  };
}

const noStageGeometrySubscription = () => () => {};
const noStageGeometrySnapshot = () => null;
const noNativeVisualGatedSubscription = () => () => {};
const noNativeVisualGatedSnapshot = () => false;
