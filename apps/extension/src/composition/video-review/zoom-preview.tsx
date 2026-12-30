import { RefreshCw } from 'lucide-react';
import { perspectiveFields, perspectiveScale } from '@sniptale/runtime-contracts/video/spatial';
import { defaultVirtualCamera } from '../../features/video/project/motion/virtual-camera';
import { hasCursorComposition } from '../../features/video/project/motion/spatial';
import { ReviewPreviewRendererContext } from './use-preview-preferences';
import { zoomPreviewGpuProjection, type ZoomPreviewGpuInput } from './zoom-preview-gpu';
import {
  quickEditMotionBlurCameras,
  sameQuickEditCamera,
} from '../../features/video/review/advanced/motion-blur';
import {
  quickEditPlaneProjection,
  quickEditProjectionCss,
} from '../../features/video/composition/motion/spatial-geometry';
import {
  DEFAULT_CAMERA_DEPTH as DEFAULT_QUICK_EDIT_DEPTH,
  DEFAULT_CAMERA_PERSPECTIVE as DEFAULT_QUICK_EDIT_PERSPECTIVE,
  interpolateCameraSpatial as interpolateQuickEditSpatial,
} from '../../features/video/project/motion/spatial';
import {
  ReviewSpatialToolbar,
  ReviewSpatialControls,
  ReviewSpatialToolContext,
} from './spatial-controls';
import type { SpatialTool, SpatialAxis } from './spatial-gesture';
import { ReviewMotionBlurPreview } from './motion-blur-preview';
import { ReviewSpotlightOverlay } from './spotlight-overlay';
import { ReviewBorderOverlay } from './border-overlay';
import { evaluateQuickEditSpotlightsAtTime } from '../../features/video/review/advanced/focus';
import { evaluateQuickEditBordersAtTime } from '../../features/video/review/advanced/border';
import type { SceneSpotlightLayer } from '../../features/video/composition/draw/spotlight';
import { useReviewWindowHeader } from './use-window-header';
import { ZoomPreviewCanvas } from './zoom-preview-canvas';
import { ReviewSpotlightPreview } from './spotlight-preview';
import {
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
  type SetStateAction,
} from 'react';
import { PreviewLoadingOverlay } from './preview-loading-overlay';
import {
  usePreparedZoomCamera,
  type PreparedZoomCamera,
  type ZoomPreviewProps,
} from './zoom-preview-camera';
import { useReviewBackgroundImage } from './use-review-background';
import { translate } from '../../platform/i18n';
import type {
  QuickEditBackgroundSettings,
  QuickEditZoomRegion,
} from '../../features/video/review/advanced/types';
import {
  computeQuickEditSceneCamera,
  evaluateQuickEditCameraAtTime,
  computeQuickEditSpatialWindow,
  computeQuickEditSourceWindowTransform,
  computeQuickEditSceneLayout,
  quickEditCropCamera,
  computeQuickEditSceneSize,
} from '../../features/video/review/advanced/scene';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { SegmentedRow } from '../../ui/compact-inspector-controls';
import { ReviewButton } from './controls';
import { previewBackgroundPaint } from './zoom-preview-paint';
import { useZoomPreviewFrame } from './use-zoom-preview-source';

/** Bounded canvas size; scene geometry scales padding into these output pixels. */
const PREVIEW_WIDTH_PX = 480;
function PreviewCameraFollowStatus(props: {
  cameraConflicts: PreparedZoomCamera['admission']['cameraConflicts'];
  followPlan: PreparedZoomCamera['admission']['followPlan'];
  nominalScale: number;
}) {
  const { cameraConflicts, followPlan, nominalScale } = props;
  return cameraConflicts.length ? (
    <p role="status" className="text-xs text-[var(--sniptale-color-text-secondary)]">
      {translate('videoEditor.app.exportCameraConflict')}
    </p>
  ) : followPlan?.status === 'ready' && followPlan.targetScale < nominalScale ? (
    <p role="status" className="text-xs">
      {translate('videoEditor.sidebar.cameraExpansionApplied')}
    </p>
  ) : null;
}

function resolvePreviewInteraction(
  props: ZoomPreviewProps,
  status: ReturnType<typeof useZoomPreviewFrame>['status']
) {
  const automatic3d =
    props.region.effect === '3d' && hasCursorComposition(props.region.cursorComposition);
  const baseInteractive =
    !props.disabled && !props.playback && status === 'ready' && !props.cursorFollowing;
  const spatialAdmitted =
    baseInteractive && props.spatialEdit?.enabled !== false && !props.spatialEdit?.region.dormant;
  return {
    positionInteractive: baseInteractive && !automatic3d,
    spatialInteractive: spatialAdmitted && !automatic3d,
    spatialToolsInteractive: spatialAdmitted && (!automatic3d || Boolean(props.selectedKeyId)),
  };
}

const EMPTY_ADMISSION: PreparedZoomCamera['admission'] = {
  followPlan: null,
  cameraConflicts: [],
};

type ZoomPreviewSurfaceState = {
  status: ReturnType<typeof useZoomPreviewFrame>['status'];
  imageFailed: boolean;
  positionInteractive: boolean;
  spatialToolsInteractive: boolean;
};

const INITIAL_SURFACE_STATE: ZoomPreviewSurfaceState = {
  status: 'loading',
  imageFailed: false,
  positionInteractive: false,
  spatialToolsInteractive: false,
};

/**
 * Selected-region framing preview: the real source frame at the region midpoint, the
 * scene layout the export applies (background padding plus fitted video), and the zoom
 * footprint through one interactive canvas.
 */
export function ReviewZoomPreview(props: ZoomPreviewProps) {
  const prepared = usePreparedZoomCamera(props);
  const activeSnapshot = prepared.value?.snapshot;
  const activeProps: ZoomPreviewProps = activeSnapshot
    ? {
        ...activeSnapshot,
        disabled: props.disabled || prepared.pending,
        ...(props.selectedKeyId === undefined ? {} : { selectedKeyId: props.selectedKeyId }),
        ...(props.cursorFollowing === undefined ? {} : { cursorFollowing: props.cursorFollowing }),
        onChange: props.onChange,
        onPreview: props.onPreview,
        onInteract: props.onInteract,
        ...(props.spatialEdit ? { spatialEdit: props.spatialEdit } : {}),
      }
    : props;
  const controls = usePreviewToolSelection(activeProps);
  const output = useZoomPreviewOutput(activeProps);
  const bounds = useRef<HTMLDivElement>(null);
  const retrySurface = useRef<() => void>(() => {});
  const [surface, setSurface] = useState<ZoomPreviewSurfaceState>(INITIAL_SURFACE_STATE);
  useLayoutEffect(() => {
    if (!prepared.value) {
      setSurface(INITIAL_SURFACE_STATE);
      retrySurface.current = () => {};
    }
  }, [prepared.value]);
  const previewStatus =
    props.media?.failed || prepared.failed
      ? 'failed'
      : prepared.value && !props.media?.pending
        ? surface.status
        : 'loading';
  const imageFailed = prepared.value ? surface.imageFailed : false;
  const positionInteractive = prepared.value ? surface.positionInteractive : false;
  const spatialToolsInteractive = prepared.value ? surface.spatialToolsInteractive : false;
  const is3dUnavailable = activeProps.region.effect === '3d' && previewStatus === 'unavailable';
  const schematicInteractive =
    is3dUnavailable &&
    !activeProps.disabled &&
    !activeProps.playback &&
    !activeProps.cursorFollowing &&
    !(hasCursorComposition(activeProps.region.cursorComposition) && !activeProps.selectedKeyId) &&
    activeProps.spatialEdit?.enabled !== false &&
    !activeProps.spatialEdit?.region.dormant &&
    Boolean(activeProps.spatialEdit);
  return (
    <section
      data-ui="gallery.videoReview.zoomPreview"
      data-view={prepared.value ? controls.view : undefined}
      data-status={previewStatus}
      data-playing={prepared.value ? !!activeProps.playback : undefined}
      aria-label={translate('gallery.videoReview.zoomPreview')}
      className="space-y-2"
    >
      {prepared.value || !prepared.failed ? (
        is3dUnavailable && (!activeProps.spatialEdit || activeProps.cursorFollowing) ? (
          <PreviewCameraFollowStatus
            {...(prepared.value?.admission ?? EMPTY_ADMISSION)}
            nominalScale={activeProps.region.transform.scale}
          />
        ) : (
          <ZoomPreviewNavigation
            region={activeProps.region}
            selectedKeyId={activeProps.selectedKeyId}
            cursorFollowing={activeProps.cursorFollowing}
            edit={activeProps.spatialEdit}
            controls={controls}
            interactive={is3dUnavailable ? schematicInteractive : spatialToolsInteractive}
            admission={prepared.value?.admission ?? EMPTY_ADMISSION}
          />
        )
      ) : null}
      {is3dUnavailable ? (
        <SpatialTiltSchematic
          region={activeProps.region}
          edit={activeProps.spatialEdit}
          axis={controls.axis}
          interactive={schematicInteractive}
          onPreview={activeProps.onPreview}
        />
      ) : null}
      <div
        ref={bounds}
        hidden={is3dUnavailable}
        {...previewInteractionHandlers(
          positionInteractive && controls.tool === 'position',
          activeProps.sourceTime,
          props.onInteract
        )}
        className="relative min-w-0 overflow-hidden rounded-[var(--sniptale-radius-sm)]"
        style={{
          background: controls.overlay
            ? previewBackgroundPaint(
                activeProps.background,
                activeProps.focus?.time ?? (activeProps.region.start + activeProps.region.end) / 2
              )
            : '#000000',
          ...(prepared.value ? undefined : { aspectRatio: `${output.width} / ${output.height}` }),
        }}
      >
        {prepared.value ? (
          <PreparedZoomPreview
            {...activeProps}
            controls={controls}
            bounds={bounds}
            preparationFailed={prepared.failed}
            prepared={prepared.value}
            retryRef={retrySurface}
            onSurfaceState={setSurface}
          />
        ) : null}
        <PreviewLoadingOverlay
          active={previewStatus === 'loading'}
          label={translate('gallery.videoReview.zoomPreviewLoading')}
        />
      </div>
      <ZoomPreviewFeedback
        status={previewStatus}
        imageFailed={imageFailed}
        hideUnavailableNotice={is3dUnavailable}
        onRetry={() => {
          if (props.media?.failed) {
            props.media.retry();
            return;
          }
          retrySurface.current();
          prepared.retry();
        }}
      />
    </section>
  );
}

function clampTiltAngle(value: number, axis: 'rotateX' | 'rotateY'): number {
  const limits = perspectiveFields[axis];
  return Math.min(limits.max, Math.max(limits.min, value));
}

/** Compact interactive 3D tilt schematic used when no source frame is available. */
function SpatialTiltSchematic(props: {
  region: QuickEditZoomRegion;
  edit: ZoomPreviewProps['spatialEdit'];
  axis: SpatialAxis;
  interactive: boolean;
  onPreview: ZoomPreviewProps['onPreview'];
}) {
  const committed =
    props.edit?.region.perspective ?? props.region.perspective ?? DEFAULT_QUICK_EDIT_PERSPECTIVE;
  const shown = props.region.perspective ?? committed;
  const [draft, setDraft] = useState<{ rotateX: number; rotateY: number } | null>(null);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    baseX: number;
    baseY: number;
    nextX: number;
    nextY: number;
    moved: boolean;
  } | null>(null);

  const { onPreview } = props;
  const cancelDrag = useCallback(() => {
    if (!dragRef.current) return;
    dragRef.current = null;
    setDraft(null);
    onPreview?.(null);
  }, [onPreview]);

  const cancelCurrentDrag = useEffectEvent(cancelDrag);
  const dragging = draft !== null;
  useEffect(() => {
    if (!dragging) return;
    if (!props.interactive) {
      cancelCurrentDrag();
      return;
    }
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape' && dragRef.current) {
        event.preventDefault();
        event.stopPropagation();
        cancelCurrentDrag();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [dragging, props.interactive]);

  const rotateX = draft?.rotateX ?? shown.rotateX;
  const rotateY = draft?.rotateY ?? shown.rotateY;
  const rotateZ = shown.rotateZ;
  const strengthPercent =
    (shown.strength ?? DEFAULT_QUICK_EDIT_PERSPECTIVE.strength) * 100 * perspectiveScale;
  const fov = shown.camera?.fov ?? defaultVirtualCamera().fov;
  const fovScale = Math.min(
    1.25,
    Math.max(0.5, Math.tan((53.1 * Math.PI) / 360) / Math.tan((fov * Math.PI) / 360))
  );
  const label = translate('gallery.videoReview.spatialDragTilt');

  const handlePointerDown = (event: PointerEvent<SVGSVGElement>) => {
    if (!props.interactive || event.button !== 0) return;
    dragRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      baseX: committed.rotateX,
      baseY: committed.rotateY,
      nextX: committed.rotateX,
      nextY: committed.rotateY,
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const nextX =
      props.axis === 'y'
        ? drag.baseX
        : clampTiltAngle(Math.round(drag.baseX + (drag.startY - event.clientY)), 'rotateX');
    const nextY =
      props.axis === 'x'
        ? drag.baseY
        : clampTiltAngle(Math.round(drag.baseY + (event.clientX - drag.startX)), 'rotateY');
    if (nextX === drag.nextX && nextY === drag.nextY) return;
    drag.nextX = nextX;
    drag.nextY = nextY;
    drag.moved = true;
    setDraft({ rotateX: nextX, rotateY: nextY });
    props.onPreview?.({
      perspective: { ...committed, enabled: true, rotateX: nextX, rotateY: nextY },
    });
  };

  const handlePointerUp = (event: PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setDraft(null);
    props.onPreview?.(null);
    if (drag.moved && props.edit) {
      props.edit.onCommit(props.edit.revision, {
        perspective: { ...committed, enabled: true, rotateX: drag.nextX, rotateY: drag.nextY },
      });
    }
  };

  const handleKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if (!props.interactive || !props.edit) return;
    const step = event.shiftKey ? 5 : 1;
    let nextX = committed.rotateX;
    let nextY = committed.rotateY;
    if (event.key === 'ArrowUp' && props.axis !== 'y') {
      nextX = clampTiltAngle(committed.rotateX + step, 'rotateX');
    } else if (event.key === 'ArrowDown' && props.axis !== 'y') {
      nextX = clampTiltAngle(committed.rotateX - step, 'rotateX');
    } else if (event.key === 'ArrowRight' && props.axis !== 'x') {
      nextY = clampTiltAngle(committed.rotateY + step, 'rotateY');
    } else if (event.key === 'ArrowLeft' && props.axis !== 'x') {
      nextY = clampTiltAngle(committed.rotateY - step, 'rotateY');
    } else {
      return;
    }
    event.preventDefault();
    if (nextX !== committed.rotateX || nextY !== committed.rotateY) {
      props.edit.onCommit(props.edit.revision, {
        perspective: { ...committed, enabled: true, rotateX: nextX, rotateY: nextY },
      });
    }
  };

  return (
    <svg
      className="review-spatial-schematic"
      viewBox="0 0 184 72"
      data-ui="gallery.videoReview.spatialTiltSchematic"
      data-drag={props.interactive ? 'tilt' : undefined}
      role={props.interactive ? 'application' : undefined}
      tabIndex={props.interactive ? 0 : undefined}
      aria-label={props.interactive ? label : undefined}
      aria-hidden={props.interactive ? undefined : true}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={cancelDrag}
      onLostPointerCapture={cancelDrag}
      onKeyDown={handleKeyDown}
    >
      {props.interactive ? <title>{label}</title> : null}
      <g
        style={{
          transformOrigin: 'center',
          transform: [
            `perspective(${6300 / Math.max(1, strengthPercent)}px)`,
            `scale(${fovScale})`,
            `rotateZ(${rotateZ}deg)`,
            `rotateX(${rotateX}deg)`,
            `rotateY(${rotateY}deg)`,
          ].join(' '),
        }}
      >
        <rect
          x="48"
          y="12"
          width="88"
          height="48"
          rx="3"
          fill="var(--review-spatial-schematic-fill)"
          stroke="currentColor"
          strokeWidth="2"
        />
        <path d="M48 36H136M92 12V60" stroke="currentColor" strokeDasharray="3 3" />
      </g>
    </svg>
  );
}

function PreparedZoomPreview(
  props: ZoomPreviewProps & {
    controls: ReturnType<typeof usePreviewToolSelection>;
    bounds: RefObject<HTMLDivElement | null>;
    prepared: PreparedZoomCamera;
    preparationFailed: boolean;
    retryRef: RefObject<() => void>;
    onSurfaceState: Dispatch<SetStateAction<ZoomPreviewSurfaceState>>;
  }
) {
  const { loadFrame, region, sourceTime, controls, bounds, retryRef, onSurfaceState } = props;
  const backend = useContext(ReviewPreviewRendererContext);
  const [gpuActive, setGpuActive] = useState(
    () => backend === 'gpu' && typeof navigator !== 'undefined' && !!navigator.gpu
  );
  const [lastPresented, setPresented] = useState<ZoomPreviewGpuInput | null>(null);
  const presented = lastPresented?.region?.id === region.id ? lastPresented : null;
  const image = useReviewBackgroundImage(props.background);
  const header = useReviewWindowHeader(props.windowHeader, props.source.width, props.source.height);
  const { tool, overlay, view } = controls;
  const { frame, status, retry } = useZoomPreviewFrame(loadFrame, sourceTime);
  const playback = props.playback;
  const camera = props.prepared.camera;
  const { output, layout, previewScale, cornerRadius } = useZoomPreviewGeometry(props, camera);
  const paintSource = playback?.source
    ? JSON.stringify([
        playback.source.url,
        playback.source.seekRevision,
        playback.source.segmentStart,
      ])
    : (playback?.video ?? frame?.image ?? null);
  const [paintAttempt, setPaintAttempt] = useState(0);
  const paintIdentity = useMemo(
    () => ({
      regionId: region.id,
      source: paintSource,
      paintAttempt,
      view,
      width: output.width,
      height: output.height,
    }),
    [region.id, paintSource, paintAttempt, view, output.width, output.height]
  );
  const [painted, setPainted] = useState<{
    identity: typeof paintIdentity;
    ready: boolean;
    failed: boolean;
  } | null>(null);
  const onPaintReady = useCallback(
    (ready: boolean, failed = false) =>
      setPainted((previous) =>
        previous?.identity === paintIdentity &&
        previous.ready === ready &&
        previous.failed === failed
          ? previous
          : { identity: paintIdentity, ready, failed }
      ),
    [paintIdentity]
  );
  const ready = painted?.identity === paintIdentity && painted.ready;
  const paintFailed = painted?.identity === paintIdentity && painted.failed;
  const previewStatus =
    paintFailed || props.preparationFailed || (!playback && status === 'failed')
      ? 'failed'
      : !playback && status === 'unavailable'
        ? 'unavailable'
        : !ready
          ? 'loading'
          : playback
            ? 'ready'
            : status;
  const admittedInteraction = resolvePreviewInteraction(props, status);
  const positionInteractive = admittedInteraction.positionInteractive && ready;
  const spatialInteractive = admittedInteraction.spatialInteractive && ready;
  const imageFailed = image.failed || header.failed;
  useLayoutEffect(() => {
    retryRef.current = () => {
      if (paintFailed) {
        setPaintAttempt((attempt) => attempt + 1);
        return;
      }
      image.retry();
      header.retry();
      retry();
    };
  }, [retryRef, image, header, retry, paintFailed]);
  useLayoutEffect(() => {
    onSurfaceState((previous) =>
      previous.status === previewStatus &&
      previous.imageFailed === imageFailed &&
      previous.positionInteractive === positionInteractive &&
      previous.spatialToolsInteractive === admittedInteraction.spatialToolsInteractive
        ? previous
        : {
            status: previewStatus,
            imageFailed,
            positionInteractive,
            spatialToolsInteractive: admittedInteraction.spatialToolsInteractive,
          }
    );
  }, [
    onSurfaceState,
    previewStatus,
    imageFailed,
    positionInteractive,
    admittedInteraction.spatialToolsInteractive,
  ]);
  const background = props.background;
  const resultOverlays = resolveZoomResultOverlays({
    region,
    focus: props.focus,
    background,
    output,
    layout,
    scale: previewScale * camera.scale,
    cornerRadius,
    view,
    overlay,
    playing: !!playback,
  });
  const evaluated = props.focus
    ? evaluateQuickEditCameraAtTime(props.focus.regions, props.focus.time, props)
    : null;
  const exposures =
    props.focus && evaluated && sameQuickEditCamera(camera, evaluated)
      ? quickEditMotionBlurCameras(props.focus.regions, props.focus.time, props)
      : undefined;
  const authoringRevision = JSON.stringify([
    region.id,
    region.start,
    region.end,
    region.transform,
    region.effect,
    region.spatialMotion,
    region.perspective,
    region.depthOfField,
    region.cursorComposition,
    region.motionBlur,
    region.spotlight,
    region.border,
    region.keys,
    props.spatialEdit?.revision,
    props.sourceFilters,
  ]);
  const authoredCenter = (patch: { centerX: number; centerY: number; scale?: number }) => {
    const mapped = quickEditCropCamera({ ...camera, ...patch }, props, true);
    return { ...patch, centerX: mapped.centerX, centerY: mapped.centerY };
  };
  const surface = {
    sourceFilters: props.sourceFilters,
    sourceSize: props.source,
    currentTime: props.focus?.time ?? (props.region.start + props.region.end) / 2,
    background,
    headerImage: header.image,
    imageUrl: image.url,
    cornerRadius,
    camera,
    disabled: !positionInteractive || tool !== 'position',
    live: !!playback,
    liveSource: playback?.source,
    auxiliary: {
      scene: {
        source: props.source,
        canvas: props.canvas,
        background,
        windowHeader: props.windowHeader,
      },
      focus: props.focus,
    },
    frame: playback ? { image: playback.video, ...props.source } : frame,
    layout,
    output,
    onPreview: props.onPreview,
    lensFrames: resultOverlays?.spotlights.filter((frame) => frame.lens),
    spotlightFrames: resultOverlays?.spotlights,
    borderFrames: resultOverlays?.borders,
    exposures,
    authoringRevision,
    onBackend: setGpuActive,
    onPaintReady,
    onPresented: setPresented,
    region,
  };
  const focusBounds = useMemo(
    () => ({ current: controls.focusTarget ?? null }),
    [controls.focusTarget]
  );
  const resultLayers = (
    <ZoomPreviewResultLayers
      scene={props}
      view={view}
      overlay={overlay}
      camera={camera}
      geometry={{ output, layout, previewScale, cornerRadius }}
      imageUrl={image.url}
      headerImage={header.image}
      frame={frame}
      presented={presented}
      result={resultOverlays}
      gpuActive={gpuActive}
    />
  );
  const editor = (activeTool: SpatialTool, target: RefObject<HTMLDivElement | null>) =>
    !overlay && props.spatialEdit && activeTool !== 'position' ? (
      <ZoomSpatialEditor
        edit={props.spatialEdit}
        region={presented?.view === view ? (presented.region ?? region) : region}
        selectedKeyId={props.selectedKeyId}
        camera={presented?.view === view ? presented.camera : camera}
        layout={presented?.view === view ? presented.layout : layout}
        background={presented?.view === view ? presented.background : background}
        output={output}
        sourceTime={sourceTime}
        controls={{ ...controls, tool: activeTool }}
        bounds={target}
        enabled={spatialInteractive}
        onPreview={props.onPreview}
        onInteract={props.onInteract}
      />
    ) : null;
  return (
    <>
      {overlay ? (
        <ReviewSpotlightPreview
          {...surface}
          presented={presented}
          key={`${region.id}:${props.selectedKeyId ?? ''}:${paintAttempt}`}
          region={region}
          focus={props.focus}
          view="area"
          scale={previewScale}
          onChange={props.onChange}
        />
      ) : (
        <ZoomPreviewCanvas
          {...surface}
          key={`${region.id}:${props.selectedKeyId ?? ''}:${paintAttempt}`}
          previewScale={previewScale}
          view={view}
          mirror={
            controls.focusTarget && region.effect === '3d' && previewStatus === 'ready'
              ? {
                  target: controls.focusTarget,
                  children: (
                    <>
                      {resultLayers}
                      {region.depthOfField?.enabled ? editor('focus', focusBounds) : null}
                    </>
                  ),
                }
              : undefined
          }
          onCenter={(patch) => props.onChange(authoredCenter(patch))}
          onPreview={(patch) => props.onPreview?.(patch ? authoredCenter(patch) : null)}
        />
      )}
      {resultLayers}
      {editor(tool, bounds)}
    </>
  );
}

/** Result decoration owns blur and composed masks separately from interactive canvas gestures. */
function ZoomPreviewResultLayers(props: {
  scene: ZoomPreviewProps;
  view: 'area' | 'result';
  overlay: boolean;
  camera: PreparedZoomCamera['camera'];
  geometry: ReturnType<typeof useZoomPreviewGeometry>;
  imageUrl: ReturnType<typeof useReviewBackgroundImage>['url'];
  headerImage: ReturnType<typeof useReviewWindowHeader>['image'];
  frame: ReturnType<typeof useZoomPreviewFrame>['frame'];
  presented: ZoomPreviewGpuInput | null;
  result: ReturnType<typeof resolveZoomResultOverlays> | null;
  gpuActive: boolean;
}) {
  const { scene, view, overlay, camera, geometry, imageUrl, headerImage, frame, result } = props;
  const playback = scene.playback;
  if (props.gpuActive) return null;
  const accepted = playback ? props.presented : null;
  const sourceFrame = playback ? accepted?.frame : frame;
  const auxiliary = accepted?.auxiliary;
  const shownResult = playback
    ? accepted
      ? resolveZoomResultOverlays({
          view: accepted.view,
          overlay,
          playing: true,
          region: accepted.region ?? scene.region,
          focus: auxiliary?.focus,
          background: accepted.background,
          output: accepted.output,
          layout: accepted.layout,
          scale: (accepted.previewScale ?? 1) * accepted.camera.scale,
          cornerRadius: accepted.cornerRadius,
        })
      : null
    : result;
  return (
    <>
      {!overlay && (view === 'result' || playback) ? (
        <ReviewMotionBlurPreview
          sourceFilters={accepted ? accepted.sourceFilters : scene.sourceFilters}
          sourceSize={accepted?.sourceSize ?? scene.source}
          scene={auxiliary?.scene ?? scene}
          hasSpatialBase={view === 'result'}
          focus={playback ? auxiliary?.focus : scene.focus}
          camera={accepted?.camera ?? camera}
          layout={accepted?.layout ?? geometry.layout}
          output={accepted?.output ?? geometry.output}
          background={accepted?.background ?? scene.background}
          imageUrl={accepted ? accepted.imageUrl : imageUrl}
          headerImage={accepted ? accepted.headerImage : headerImage}
          sceneScale={accepted?.previewScale ?? geometry.previewScale}
          getFrame={() => sourceFrame?.image ?? null}
        />
      ) : null}
      {shownResult ? <ZoomResultOverlays value={shownResult} /> : null}
    </>
  );
}

/** Tool navigation follows accepted availability without changing the canvas lifecycle. */
function ZoomPreviewNavigation(props: {
  region: QuickEditZoomRegion;
  selectedKeyId?: string | undefined;
  cursorFollowing: ZoomPreviewProps['cursorFollowing'];
  edit: ZoomPreviewProps['spatialEdit'];
  controls: ReturnType<typeof usePreviewToolSelection>;
  interactive: boolean;
  admission: PreparedZoomCamera['admission'];
}) {
  const { overlay } = props.controls;
  return (
    <>
      <PreviewCameraFollowStatus {...props.admission} nominalScale={props.region.transform.scale} />
      {overlay || !props.edit || props.cursorFollowing ? (
        <ZoomPreviewMode controls={props.controls} />
      ) : null}
      {!overlay && props.edit && !props.cursorFollowing ? (
        <ZoomPreviewTools
          controls={props.controls}
          edit={props.edit}
          selectedKeyId={props.selectedKeyId}
          interactive={props.interactive}
        />
      ) : null}
    </>
  );
}

/** Compose tool navigation and reset admission without changing the canvas lifecycle. */
function ZoomPreviewTools({
  controls,
  edit,
  selectedKeyId,
  interactive,
}: {
  controls: ReturnType<typeof usePreviewToolSelection>;
  edit: NonNullable<ZoomPreviewProps['spatialEdit']>;
  selectedKeyId?: string | undefined;
  interactive: boolean;
}) {
  if (
    !selectedKeyId &&
    edit.region.effect === '3d' &&
    hasCursorComposition(edit.region.cursorComposition)
  )
    return null;
  if (controls.fixedKeyedZoomArea && controls.resetTarget === null) return null;
  return (
    <ReviewSpatialToolbar
      effect={edit.region.effect}
      tool={controls.tool}
      axis={controls.axis}
      disabled={!interactive}
      contextual={controls.contextualToolbar}
      separateFocus={controls.focusTarget !== undefined}
      onTool={controls.setTool}
      onAxis={controls.setAxis}
      onReset={() => resetPreviewTool(edit, controls.tool, interactive)}
      resetTarget={controls.resetTarget}
    >
      <ZoomPreviewContext controls={controls} edit={edit} disabled={!interactive} />
    </ReviewSpatialToolbar>
  );
}

/** Owns temporary tool/view choices without changing the authored target or transport. */
function usePreviewToolSelection(props: ZoomPreviewProps) {
  const defaults = {
    regionId: props.region.id,
    zoomView: 'area' as 'area' | 'result',
    followView: 'result' as 'area' | 'result',
    localTool: 'position' as SpatialTool,
    axis: 'both' as SpatialAxis,
  };
  const [navigation, setNavigation] = useState(defaults);
  // Reset disposable navigation before committing a new region, while retaining its DOM.
  if (navigation.regionId !== props.region.id) setNavigation(defaults);
  const { zoomView, followView, localTool, axis: localAxis } = navigation;
  const setZoomView = (zoomView: 'area' | 'result') =>
    setNavigation((current) => ({ ...current, zoomView }));
  const setFollowView = (followView: 'area' | 'result') =>
    setNavigation((current) => ({ ...current, followView }));
  const setLocalTool = (localTool: SpatialTool) =>
    setNavigation((current) => ({ ...current, localTool }));
  const setLocalAxis = (axis: SpatialAxis) => setNavigation((current) => ({ ...current, axis }));
  const shared = useContext(ReviewSpatialToolContext);
  const selectedTool = shared?.tool ?? localTool;
  const setTool = shared?.onTool ?? setLocalTool;
  const axis = props.spatialEdit?.axis ?? localAxis;
  const setAxis = props.spatialEdit?.onAxis ?? setLocalAxis;
  const { region } = props;
  const overlay = !!(region.spotlight || region.border);
  const fixedKeyedZoomArea = Boolean(props.selectedKeyId) && !overlay && region.effect !== '3d';
  const unavailable = !props.spatialEdit || overlay || props.cursorFollowing;
  const tool: SpatialTool = unavailable
    ? 'position'
    : region.effect === '3d'
      ? selectedTool === 'position' ||
        (selectedTool === 'focus' && shared?.focusTarget !== undefined)
        ? 'tilt'
        : selectedTool
      : 'position';
  const view =
    region.effect === '3d' && hasCursorComposition(region.cursorComposition)
      ? 'result'
      : overlay || fixedKeyedZoomArea
        ? 'area'
        : props.cursorFollowing
          ? followView
          : tool === 'position'
            ? zoomView
            : 'result';
  return {
    tool,
    axis,
    overlay,
    fixedKeyedZoomArea,
    view,
    setTool,
    setAxis,
    setView: props.cursorFollowing ? setFollowView : setZoomView,
    resetTarget: shared?.resetTarget,
    contextualToolbar: shared?.contextualToolbar,
    focusTarget: shared?.focusTarget,
  };
}

/** Binds the authored edit to its rendered plane and cancels capture when the scene changes. */
function ZoomSpatialEditor(props: {
  edit: NonNullable<ZoomPreviewProps['spatialEdit']>;
  region: QuickEditZoomRegion;
  selectedKeyId?: string | undefined;
  camera: QuickEditZoomRegion['transform'];
  layout: ReturnType<typeof computeQuickEditSceneLayout>;
  background: QuickEditBackgroundSettings;
  output: { width: number; height: number };
  sourceTime: number | null;
  controls: ReturnType<typeof usePreviewToolSelection>;
  bounds: RefObject<HTMLDivElement | null>;
  enabled: boolean;
  onPreview: ZoomPreviewProps['onPreview'];
  onInteract: ZoomPreviewProps['onInteract'];
}) {
  const { edit, region, camera, layout, background, output, sourceTime } = props;
  const geometry = resolveSpatialControlGeometry(region, camera, layout, background);
  const sceneKey = JSON.stringify([
    region.id,
    props.selectedKeyId ?? null,
    sourceTime,
    output,
    layout.windowRect,
    background.enabled,
    background.zoomBehavior,
  ]);
  return (
    <ReviewSpatialControls
      key={sceneKey}
      region={edit.region}
      renderedRegion={region}
      revision={edit.revision}
      tool={props.controls.tool}
      axis={props.controls.axis}
      geometry={geometry}
      output={output}
      bounds={props.bounds}
      enabled={props.enabled}
      onPreview={(patch) => props.onPreview?.(patch)}
      onCommit={edit.onCommit}
      onInteract={() => {
        if (sourceTime !== null) props.onInteract?.(sourceTime);
      }}
    />
  );
}

/** The controls project from the same decorated source plane as the renderer. */
export function resolveSpatialControlGeometry(
  region: QuickEditZoomRegion,
  camera: QuickEditZoomRegion['transform'],
  layout: ReturnType<typeof computeQuickEditSceneLayout>,
  background: QuickEditBackgroundSettings
) {
  const spatial =
    camera.spatial ??
    interpolateQuickEditSpatial(
      null,
      {
        ...region,
        perspective: DEFAULT_QUICK_EDIT_PERSPECTIVE,
        depthOfField: DEFAULT_QUICK_EDIT_DEPTH,
      },
      1
    );
  return {
    plane: layout.windowRect,
    projection: camera.spatial
      ? zoomPreviewGpuProjection({ view: 'result', camera, layout, background }).windowProjection
      : quickEditPlaneProjection(
          layout.windowRect,
          computeQuickEditSpatialWindow(layout, background),
          spatial
        ),
    rotation: spatial.rotation,
    focus: region.depthOfField ?? DEFAULT_QUICK_EDIT_DEPTH,
  };
}

/** Reset touches only the selected tool's authored parameters. */
function resetPreviewTool(
  edit: ZoomPreviewProps['spatialEdit'],
  tool: SpatialTool,
  interactive: boolean
) {
  if (!edit || !interactive) return;
  const perspective = edit.region.perspective;
  if (tool === 'position') {
    const { transform } = createQuickEditZoomRegion({ id: edit.region.id, at: edit.region.start });
    edit.onCommit(edit.revision, transform);
  } else if (tool === 'tilt' && perspective)
    edit.onCommit(edit.revision, {
      perspective: {
        ...perspective,
        rotateX: 0,
        rotateY: 0,
        strength: DEFAULT_QUICK_EDIT_PERSPECTIVE.strength,
      },
    });
  else if (tool === 'rotation' && perspective)
    edit.onCommit(edit.revision, { perspective: { ...perspective, rotateZ: 0 } });
  else if (tool === 'focus' && edit.region.depthOfField)
    edit.onCommit(edit.revision, { depthOfField: { ...DEFAULT_QUICK_EDIT_DEPTH } });
}

/** One reserved row keeps the canvas stationary as the editing tool changes. */
function ZoomPreviewContext(props: {
  controls: ReturnType<typeof usePreviewToolSelection>;
  edit: NonNullable<ZoomPreviewProps['spatialEdit']>;
  disabled: boolean;
}) {
  const { controls, edit, disabled } = props;
  if (controls.tool === 'position')
    return <ZoomPreviewMode controls={controls} disabled={disabled} />;
  if (controls.tool !== 'focus') return null;
  if (controls.contextualToolbar && edit.region.effect === '3d') return null;
  const depth = edit.region.depthOfField ?? DEFAULT_QUICK_EDIT_DEPTH;
  return (
    <SegmentedRow<'off' | 'area' | 'depth'>
      label={translate('gallery.videoReview.depthMode')}
      ariaLabel={translate('gallery.videoReview.depthMode')}
      value={depth.enabled ? depth.mode : 'off'}
      options={[
        { value: 'off', label: translate('gallery.videoReview.depthModeOff'), disabled },
        { value: 'area', label: translate('gallery.videoReview.depthModeArea'), disabled },
        { value: 'depth', label: translate('gallery.videoReview.depthModeDepth'), disabled },
      ]}
      onChange={(mode) =>
        edit.onCommit(edit.revision, {
          depthOfField: {
            ...depth,
            enabled: mode !== 'off',
            mode: mode === 'off' ? depth.mode : mode,
          },
        })
      }
    />
  );
}

/** Both manual and cursor previews use the same named field above the canvas. */
function ZoomPreviewMode({
  controls,
  disabled = false,
}: {
  controls: ReturnType<typeof usePreviewToolSelection>;
  disabled?: boolean;
}) {
  if (controls.fixedKeyedZoomArea || controls.overlay || controls.tool !== 'position') return null;
  const label = translate('gallery.videoReview.previewSection');
  return (
    <div data-ui="gallery.videoReview.previewMode" className="min-w-0 sniptale-parameter-stack">
      <SegmentedRow<'area' | 'result'>
        columns={2}
        label={label}
        ariaLabel={label}
        value={controls.view}
        options={[
          { value: 'area', label: translate('gallery.videoReview.zoomPreviewArea'), disabled },
          { value: 'result', label: translate('gallery.videoReview.zoomPreviewResult'), disabled },
        ]}
        onChange={controls.setView}
      />
    </div>
  );
}

/** Results composite all sampled masks before source-attached strokes in the same window. */
function resolveZoomResultOverlays(props: {
  view: 'area' | 'result';
  overlay: boolean;
  playing: boolean;
  region: QuickEditZoomRegion;
  focus: ZoomPreviewProps['focus'];
  background: QuickEditBackgroundSettings;
  output: { width: number; height: number };
  layout: ReturnType<typeof computeQuickEditSceneLayout>;
  scale: number;
  cornerRadius: number;
}): {
  output: { width: number; height: number };
  spotlights: SceneSpotlightLayer[];
  borders: ReturnType<typeof evaluateQuickEditBordersAtTime>;
  clip: { rect: { x: number; y: number; width: number; height: number }; radius: number };
  projection: ReturnType<typeof quickEditPlaneProjection> | undefined;
} | null {
  if (props.overlay || (props.view !== 'result' && !props.playing)) return null;
  const sample = {
    regions: props.focus?.regions ?? [props.region],
    time: props.focus?.time ?? (props.region.start + props.region.end) / 2,
    output: props.output,
    video: computeQuickEditSourceWindowTransform(props.layout),
    scale: props.scale,
  };
  const motion = computeQuickEditSceneCamera(props.layout, props.background);
  const clip = {
    rect: motion.windowClip,
    radius: props.cornerRadius * (motion.windowClip.width / props.layout.windowRect.width),
  };
  const window = computeQuickEditSpatialWindow(props.layout, props.background);
  const projection = props.layout.spatial
    ? quickEditPlaneProjection(window, window, props.layout.spatial)
    : undefined;
  return {
    output: props.output,
    spotlights: evaluateQuickEditSpotlightsAtTime(sample).map((frame) => ({
      ...frame,
      clip,
      ...(projection ? { projection } : {}),
    })),
    borders: evaluateQuickEditBordersAtTime(sample),
    clip,
    projection,
  };
}

function ZoomResultOverlays(props: {
  value: NonNullable<ReturnType<typeof resolveZoomResultOverlays>>;
}) {
  const { spotlights, borders, clip, projection, output } = props.value;
  return (
    <>
      <ReviewSpotlightOverlay
        projection={projection}
        output={output}
        frames={spotlights.filter((frame) => frame.dim > 0 || frame.blur > 0)}
        clip={clip}
      />
      <div
        className="pointer-events-none absolute inset-0"
        style={
          projection
            ? { transformOrigin: '0 0', transform: quickEditProjectionCss(projection) }
            : undefined
        }
      >
        <ReviewBorderOverlay output={output} frames={borders} clip={clip} />
      </div>
    </>
  );
}

/** Only active framing gestures synchronize transport; loading, Tab and cancel do not seek. */
function previewInteractionHandlers(
  ready: boolean,
  time: number | null,
  onInteract: ((time: number) => void) | undefined
) {
  const seek = () => {
    if (ready && time !== null) onInteract?.(time);
  };
  return {
    onPointerDownCapture: (event: React.PointerEvent) => {
      if (event.button === 0) seek();
    },
    onKeyDownCapture: (event: React.KeyboardEvent) => {
      if (event.key.startsWith('Arrow')) seek();
    },
  };
}

/** Frame and background loading feedback stays independent of camera geometry and gestures. */
function ZoomPreviewFeedback(props: {
  status: ReturnType<typeof useZoomPreviewFrame>['status'];
  imageFailed: boolean;
  hideUnavailableNotice?: boolean | undefined;
  onRetry(): void;
}) {
  return (
    <>
      {props.status === 'unavailable' ? (
        <p
          role="status"
          className={
            props.hideUnavailableNotice
              ? 'sr-only'
              : 'text-xs text-[var(--sniptale-color-text-muted)]'
          }
        >
          {translate('gallery.videoReview.zoomPreviewUnavailable')}
        </p>
      ) : null}
      {props.status === 'failed' || props.imageFailed ? (
        <p
          role="alert"
          className="flex items-center gap-2 text-xs text-[var(--sniptale-color-danger)]"
        >
          <span>{translate('gallery.videoReview.zoomPreviewFailed')}</span>
          <ReviewButton
            leadingIcon={RefreshCw}
            label={translate('gallery.videoReview.retry')}
            className="!h-6 !min-h-6 !px-1.5 text-xs"
            onClick={props.onRetry}
          />
        </p>
      ) : null}
    </>
  );
}

function useZoomPreviewOutput({
  source,
  canvas,
  background,
  windowHeader,
}: Parameters<typeof computeQuickEditSceneSize>[0]) {
  return useMemo(() => {
    const size = computeQuickEditSceneSize({ source, canvas, background, windowHeader });
    const width = Math.max(1, Math.min(PREVIEW_WIDTH_PX, Math.round(size.width) || 1));
    const height = Math.max(1, Math.round((width * (size.height || 1)) / Math.max(1, size.width)));
    return { width, height };
  }, [source, canvas, background, windowHeader]);
}

/** Memoizes the inspector viewport and source/window projection as one consistent scene. */
function useZoomPreviewGeometry(
  { source, canvas, background, windowHeader }: Parameters<typeof computeQuickEditSceneSize>[0],
  camera: QuickEditZoomRegion['transform']
) {
  const output = useZoomPreviewOutput({ source, canvas, background, windowHeader });
  return useMemo(() => {
    const previewScale = output.width / Math.max(1, canvas?.width ?? source.width);
    return {
      output,
      previewScale,
      cornerRadius: background.enabled ? background.layout.cornerRadius * previewScale : 0,
      layout: computeQuickEditSceneLayout({
        source,
        canvas,
        background,
        windowHeader,
        output,
        camera,
      }),
    };
  }, [source, canvas, background, windowHeader, camera, output]);
}
