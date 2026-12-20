import { excludeLayerVisuals } from '../../features/video/review/montage/layer-content';
import { ReviewSequenceContext, useSequenceExecution, useSequenceValue } from './use-sequence';
import { liveLayout, useLiveTool } from './live-region-edit';
import {
  reviewGraphicsAt,
  reviewRegionMasked,
} from '../../features/video/composition/draw/annotation-graphics';
import { resolveReviewAnnotationTextTime } from '../../features/video/review/annotation-effects/timing';
import { prepareReviewCameraPlans } from '../../features/video/review/advanced/camera-plan-preparation';
import { resolveQuickEditFocusKeyPresentedTime } from '../../features/video/review/advanced/focus-keyframes';
import { projectReviewFocus } from '../../features/video/review/focus-edits';
import type { ReviewTimeSegment } from '../../features/video/review/timeline';
import type { ReviewCutPreviewBinding } from './cut-transition-preview';
import type { RefObject, ReactNode } from 'react';
import {
  useSyncExternalStore,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  createReviewPreviewPresentation,
  createReviewPresentationPaintClock,
} from '../../workflows/video/preview-presentation';
import { evaluateQuickEditCameraAtTime } from '../../features/video/review/advanced/scene';
import {
  isQuickEditSourceStyleFamilyInherited,
  resolveQuickEditSourceStyleSliceAtTime,
  type QuickEditSourceStyleSlice,
} from '../../features/video/review/advanced/source-style';
import type {
  QuickEditBackgroundSettings,
  QuickEditCameraTransform,
} from '../../features/video/review/advanced/types';
import type { QuickEditZoomRegion } from '../../features/video/review/advanced/types';
import type {
  CanvasComment,
  ReviewAnnotation,
  ReviewRegion,
  ReviewSource,
} from '../../features/video/review/types';
import type { useCanvasComments } from './use-canvas-comments';
import { ReviewStage } from './stage';
import type { ReviewStageFocus, ReviewStageFocusPicker } from './stage-focus';
import { useReviewBackgroundImage } from './use-review-background';
import { ReviewButton } from './controls';
import { translate } from '../../platform/i18n';
import type { ReviewWebcamStageBinding } from './webcam-overlay';

/**
 * One stage binding: the applied scene (background plus the camera at the represented
 * frame), the selected focus handle, and the overlay stack. Effective regions already
 * exclude disabled lanes. The paused framing midpoint shows the full selected target.
 */
type ReviewStageBindingProps = {
  previewOverlay?: ReactNode;
  cursorAppearance?: Parameters<typeof ReviewStage>[0]['cursorAppearance'];
  cursorMotions?: Parameters<typeof ReviewStage>[0]['cursorMotions'];
  recordedCursor?: Parameters<typeof ReviewStage>[0]['recordedCursor'];
  cursorPath?: Parameters<typeof ReviewStage>[0]['cursorPath'];
  captions?: Parameters<typeof ReviewStage>[0]['captions'];
  annotationEffects?: Parameters<typeof ReviewStage>[0]['annotationEffects'];
  annotationEditing?: Parameters<typeof ReviewStage>[0]['annotationEditing'];
  onAnnotationGeometry?: Parameters<typeof ReviewStage>[0]['onAnnotationGeometry'];
  readAsset?: Parameters<typeof ReviewStage>[0]['readAsset'];
  onCaptionSelect?: Parameters<typeof ReviewStage>[0]['onCaptionSelect'];
  outerFadePlan?: Parameters<typeof ReviewStage>[0]['outerFadePlan'] | undefined;
  preview?: Parameters<typeof ReviewStage>[0]['preview'] | undefined;
  watermark?: Parameters<typeof ReviewStage>[0]['watermark'] | undefined;
  keyCues?: readonly import('../../features/video/review/key-animation').ReviewKeyCue[] | undefined;
  clickCues?:
    | readonly import('../../features/video/review/click-animation').ReviewClickCue[]
    | undefined;
  clickEditing?: Parameters<typeof ReviewStage>[0]['clickEditing'];
  webcam?: ReviewWebcamStageBinding | undefined;
  backgroundPending?: boolean;
  cutPreview?: ReviewCutPreviewBinding | undefined;
  url: string;
  source: ReviewSource;
  canvas?: { width: number; height: number } | undefined;
  sourceFilters?: import('../../features/video/review/advanced/types').QuickEditAdvancedState['sourceFilters'];
  sourceStyles?: readonly QuickEditSourceStyleSlice[] | undefined;
  windowHeader?:
    | import('../../features/video/review/advanced/types').QuickEditWindowHeader
    | undefined;
  video: RefObject<HTMLVideoElement | null>;
  drawing: boolean;
  region: ReviewRegion | undefined;
  zoomRegions: readonly QuickEditZoomRegion[];
  background: QuickEditBackgroundSettings;
  outputTime: number;
  zoomOverlay: ReviewStageFocus | undefined;
  selectedFocusKeyId?: string | undefined;
  focusPicker?: ReviewStageFocusPicker | undefined;
  focusTimeMap?: readonly ReviewTimeSegment[] | undefined;
  comments: readonly CanvasComment[];
  annotations: readonly ReviewAnnotation[];
  canvasComments: Pick<
    ReturnType<typeof useCanvasComments>,
    'setGeometry' | 'selectedId' | 'onSelect' | 'onPatch'
  >;
  /** Editor-only overlay display; false hides the stack without touching data. */
  overlaysVisible: boolean;
  time: number;
  busy: boolean;
  onRegion(value: ReviewRegion): void;
  onReady(): void;
  onMediaReady?: Parameters<typeof ReviewStage>[0]['onMediaReady'];
  onTime(value: number): void;
  onPlaying(value: boolean): void;
  onEnded?: (() => void) | undefined;
  onError(): void;
};
/** Adapt a selected framing draft to the display camera and stable playback topology. */
function useReviewStageCamera(
  props: Pick<
    ReviewStageBindingProps,
    | 'url'
    | 'onError'
    | 'zoomOverlay'
    | 'selectedFocusKeyId'
    | 'focusTimeMap'
    | 'outputTime'
    | 'preview'
    | 'zoomRegions'
    | 'source'
    | 'canvas'
    | 'background'
    | 'windowHeader'
    | 'sourceStyles'
  >
) {
  const selected = props.zoomOverlay?.region;
  const projected = useMemo(
    () => (selected ? projectReviewFocus([selected], props.focusTimeMap) : []),
    [selected, props.focusTimeMap]
  );
  const projectedRegionIds = projected.map(({ id }) => id);
  const hasKeys = Boolean(selected?.keys?.length);
  const selectedKey = props.selectedFocusKeyId
    ? selected?.keys?.find((key) => key.id === props.selectedFocusKeyId)
    : undefined;
  const keyPresentedTime =
    selected && selectedKey
      ? resolveQuickEditFocusKeyPresentedTime(selected, selectedKey.at, props.focusTimeMap)
      : null;
  const framingTargetTime = hasKeys
    ? keyPresentedTime
    : projected.length > 0
      ? (projected[0]!.start + projected.at(-1)!.end) / 2
      : null;
  const framing =
    framingTargetTime !== null &&
    !(hasKeys && props.preview?.playing) &&
    Math.abs(props.outputTime - framingTargetTime) < 0.05;
  const manualCamera =
    framing &&
    !props.preview?.playing &&
    selected &&
    selected.effect !== '3d' &&
    !selected.border &&
    !selected.spotlight &&
    !selected.followCursor &&
    projected.every(
      (target) =>
        props.zoomRegions.find((region) => region.id === target.id)?.cursorFocus?.path.mode !==
        'follow'
    )
      ? selectedKey?.family === 'zoom'
        ? selectedKey.transform
        : selected.keys?.length
          ? undefined
          : selected.transform
      : undefined;
  const regions = useMemo(
    () =>
      projected.length === 0 ||
      !props.zoomRegions.some((region) => projected.some((target) => target.id === region.id))
        ? props.zoomRegions
        : props.zoomRegions.map((region) => {
            const target = projected.find((item) => item.id === region.id);
            if (!target) return region;
            // Resolved links belong to the complete scene, not the isolated selected projection.
            // A framing draft changes the displayed pose, not neighboring playback trajectories.
            const updated = {
              ...region,
              ...target,
              ...(manualCamera ? { transform: region.transform } : {}),
            };
            if (!framing) return updated;
            const pausedKeyFraming = !props.preview?.playing && Boolean(selectedKey);
            return {
              ...updated,
              ...(pausedKeyFraming && selectedKey ? { keys: [selectedKey] } : {}),
              enter: { type: 'none' as const, duration: 0 },
              exit: { type: 'none' as const, duration: 0 },
              ...(pausedKeyFraming && target.phaseClock
                ? {
                    phaseClock: {
                      ...target.phaseClock,
                      enter: { type: 'none' as const, duration: 0 },
                      exit: { type: 'none' as const, duration: 0 },
                    },
                  }
                : {}),
              ...(target.spatialClock
                ? {
                    spatialClock: {
                      ...target.spatialClock,
                      enter: { type: 'none' as const, duration: 0 },
                      exit: { type: 'none' as const, duration: 0 },
                    },
                  }
                : {}),
              ...(target.borderClock
                ? {
                    borderClock: {
                      ...target.borderClock,
                      enter: { type: 'none' as const, duration: 0 },
                      exit: { type: 'none' as const, duration: 0 },
                    },
                  }
                : {}),
            };
          }),
    [projected, props.zoomRegions, manualCamera, framing, props.preview?.playing, selectedKey]
  );
  const activeSlice = props.sourceStyles?.length
    ? resolveQuickEditSourceStyleSliceAtTime(props.sourceStyles, props.outputTime)
    : null;
  const resolvedBackground = activeSlice ? activeSlice.appearance.background : props.background;
  const resolvedWindowHeader = activeSlice
    ? activeSlice.appearance.windowHeader
    : props.windowHeader;
  const hasCustomBackground = (slice: QuickEditSourceStyleSlice) =>
    !isQuickEditSourceStyleFamilyInherited(slice.style, 'background');
  const verifyBackgroundRaster =
    (activeSlice !== null && hasCustomBackground(activeSlice)) ||
    (resolvedBackground.enabled &&
      resolvedBackground.type === 'image' &&
      (props.sourceStyles?.some(
        (slice) =>
          hasCustomBackground(slice) &&
          slice.appearance.background.enabled &&
          slice.appearance.background.type === 'image' &&
          slice.appearance.background.assetId === resolvedBackground.assetId
      ) ??
        false));
  const cameraScene = useMemo(() => {
    const input = {
      source: props.source,
      canvas: props.canvas,
      background: resolvedBackground,
      windowHeader: resolvedWindowHeader,
    };
    return input;
  }, [props.source, props.canvas, resolvedBackground, resolvedWindowHeader]);
  const request = useMemo(
    () => ({ regions, input: cameraScene, verifyBackgroundRaster }),
    [regions, cameraScene, verifyBackgroundRaster]
  );
  const needsPlan = regions.some((region) => region.cursorFocus?.path.mode === 'follow');
  const [completed, setCompleted] = useState<{ owner: object; request: typeof request } | null>(
    null
  );
  const reportError = useRef(props.onError);
  reportError.current = props.onError;
  const lifetime = useMemo(
    () => ({ url: props.url, width: props.source.width, height: props.source.height }),
    [props.url, props.source.width, props.source.height]
  );
  const schedulerRef = useRef<ReturnType<
    typeof createReviewPreviewPresentation<typeof request, typeof request, null, typeof request>
  > | null>(null);
  useEffect(() => {
    const identity = lifetime;
    const lease = <T,>(value: T) => ({ value, release() {} });
    const scheduler = createReviewPreviewPresentation<
      typeof request,
      typeof request,
      null,
      typeof request
    >({
      ...createReviewPresentationPaintClock(),
      now: () => performance.now(),
      sampleTime: () => 0,
      prepare: async ({ scene }, signal) => {
        signal.throwIfAborted();
        prepareReviewCameraPlans(scene.regions, scene.input);
        signal.throwIfAborted();
        return lease(scene);
      },
      capture: () => lease(null),
      render: (prepared) => lease(prepared),
      publish: (value) => setCompleted({ owner: identity, request: value }),
      onError: () => reportError.current(),
    });
    schedulerRef.current = scheduler;
    return () => {
      schedulerRef.current = null;
      scheduler.dispose();
    };
  }, [lifetime]);
  useEffect(() => {
    schedulerRef.current?.update({
      scene: request,
      generation: 'stage-camera',
      visible: needsPlan,
      playing: false,
      interacting: false,
      frameRate: null,
      detailedPaused: false,
      pausedTime: 0,
    });
  }, [lifetime, request, needsPlan]);
  const ready = !needsPlan || (completed?.owner === lifetime && completed.request === request);
  const lastCamera = useRef<{ owner: object; camera: QuickEditCameraTransform } | null>(null);
  // Evaluate the complete composition with the draft pose, without preparing new playback plans.
  const displayedRegions = manualCamera
    ? regions.map((region) =>
        projected.some((target) => target.id === region.id)
          ? { ...region, transform: manualCamera }
          : region
      )
    : regions;
  const camera: QuickEditCameraTransform = !ready
    ? lastCamera.current?.owner === lifetime
      ? lastCamera.current.camera
      : { scale: 1, centerX: 0.5, centerY: 0.5 }
    : displayedRegions.length
      ? evaluateQuickEditCameraAtTime(displayedRegions, props.outputTime, cameraScene)
      : { scale: 1, centerX: 0.5, centerY: 0.5 };
  if (ready) lastCamera.current = { owner: lifetime, camera };
  const retained = !ready && completed?.owner === lifetime ? completed.request : request;
  return {
    camera,
    framing,
    selectedKey,
    regions: retained.regions,
    projectedRegionIds,
    sceneInput: retained.input,
    verifyBackgroundRaster: retained.verifyBackgroundRaster,
  };
}

/** Use the existing paused presentation and its source clock for picking pixels. */
function useLiveAreaView(input: ReviewStageBindingProps): ReviewStageBindingProps {
  const binding = input.annotationEditing;
  const lane = binding?.editor.previewLane;
  const id = binding?.selectedId;
  const clip = id && lane?.enabled ? lane.shapeClips?.find((c) => c.id === id) : undefined;
  const tool = binding?.editor.liveTool;
  const mode = useLiveTool(tool, clip?.id);
  const picking = !!(
    binding &&
    lane &&
    clip?.enabled &&
    clip.sourceX !== undefined &&
    !input.preview?.playing &&
    !input.preview?.preparingPlayback &&
    resolveReviewAnnotationTextTime(clip, binding.time, binding.segments)
  );
  const blocked = !!(
    picking &&
    binding &&
    lane &&
    reviewRegionMasked(
      reviewGraphicsAt(lane, binding.time, binding.segments),
      input.zoomRegions,
      binding.time,
      lane,
      binding.segments
    )
  );
  useLayoutEffect(() => {
    if (clip && picking && mode.blocked !== blocked) tool?.update(clip.id, { blocked });
  }, [tool, clip, picking, mode.blocked, blocked]);
  if (!picking || !binding || !clip) return input;
  const source = !blocked && !mode.place;
  const annotationEditing = {
    ...binding,
    liveView: {
      source,
      blocked,
      locked: !mode.free,
      layout: liveLayout(input.source, input.canvas),
    },
  };
  if (!source) return { ...input, annotationEditing };

  const active = input.sourceStyles?.length
    ? resolveQuickEditSourceStyleSliceAtTime(input.sourceStyles, input.outputTime)
    : null;
  return {
    ...input,
    annotationEditing,
    zoomRegions: [],
    zoomOverlay: undefined,
    background: { enabled: false },
    backgroundPending: false,
    sourceFilters: active ? active.appearance.sourceFilters : input.sourceFilters,
    sourceStyles: undefined,
    windowHeader: undefined,
    captions: undefined,
    annotationEffects: undefined,
    webcam: undefined,
    watermark: undefined,
    outerFadePlan: undefined,
    cursorAppearance: undefined,
    cursorMotions: undefined,
    recordedCursor: undefined,
    cursorPath: undefined,
    keyCues: undefined,
    clickCues: undefined,
    clickEditing: undefined,
    comments: [],
    annotations: [],
    region: undefined,
    cutPreview: undefined,
  };
}

// A constant color keeps the recording behind a removed cover out of the solo view.
const soloMatte: ReviewStageBindingProps['sourceFilters'] = {
  version: 1,
  filters: [
    {
      id: 'graphics-solo',
      kind: 'color',
      enabled: true,
      intensity: 1,
      parameters: {
        brightness: 0.6,
        contrast: 0,
        exposure: 0,
        saturation: 1,
        temperature: 0,
        tint: 0,
      },
    },
  ],
};
const idleSolo = () => () => {};
const noSolo = () => null;
/** Limit only paused presentation. Source picking and mask admission use the complete scene. */
function useGraphicsPreview(input: ReviewStageBindingProps) {
  const binding = input.annotationEditing;
  const scene = input.annotationEffects;
  const solo = binding?.editor.solo;
  const id = useSyncExternalStore(solo?.subscribe ?? idleSolo, solo?.read ?? noSolo)?.id;
  const paused = !input.preview?.playing && !input.preview?.preparingPlayback;
  const regions = input.zoomRegions;
  const at = binding?.time;
  const styles = input.sourceStyles;
  const preview = useMemo(() => {
    if (!scene?.lane.enabled || !id || !paused || at === undefined) return null;
    const { lane, segments } = scene;
    const parent = lane.textClips?.find((c) => c.id === id && c.enabled)?.parent?.id ?? id;
    const shape = lane.shapeClips?.find((c) => c.id === parent && c.enabled);
    if (
      shape?.sourceX !== undefined &&
      reviewRegionMasked(reviewGraphicsAt(lane, at, segments), regions, at, lane, segments)
    )
      return null;
    const instances = lane.instances.filter((c) => c.enabled && c.id === id);
    const textClips = (lane.textClips ?? []).filter(
      (c) => c.enabled && (c.id === id || (shape && c.parent?.id === parent))
    );
    if (!shape && !instances.length && !textClips.length) return null;
    return {
      annotationEffects: {
        ...scene,
        lane: { enabled: true, instances, textClips, shapeClips: shape ? [shape] : [] },
      },
      ...(shape?.sourceX === undefined
        ? {
            sourceFilters: soloMatte,
            sourceStyles: styles?.map((slice) => ({
              ...slice,
              appearance: { ...slice.appearance, sourceFilters: soloMatte },
            })),
          }
        : {}),
    };
  }, [scene, id, paused, at, regions, styles]);
  return preview
    ? { ...input, ...preview, annotationEditing: undefined, clickEditing: undefined }
    : input;
}

export function ReviewStageBinding(input: ReviewStageBindingProps) {
  const props = useGraphicsPreview(useLiveAreaView(input));
  const execution = useSequenceExecution();
  const sequence =
    execution?.layerContext && !execution.layerContext.eventsOnly ? execution.sequence : undefined;
  const zoomRegions = useMemo(() => {
    if (!sequence) return props.zoomRegions;
    const canvas = excludeLayerVisuals({ zoomRegions: props.zoomRegions }, sequence).zoomRegions;
    if (canvas === props.zoomRegions) return canvas;
    const retained = new Set(canvas);
    return props.zoomRegions.filter((region) => region.effect !== '3d' || retained.has(region));
  }, [sequence, props.zoomRegions]);
  const {
    camera,
    regions,
    projectedRegionIds,
    sceneInput,
    verifyBackgroundRaster,
    framing,
    selectedKey,
  } = useReviewStageCamera({ ...props, zoomRegions });
  const selected = props.zoomOverlay?.region;
  // Only the paused layer consumes the edit. Keep the projection and its media leases intact.
  const draft = useSequenceValue<QuickEditZoomRegion | undefined>(
    sequence &&
      selected?.effect === '3d' &&
      !props.zoomOverlay?.unreachable &&
      !props.preview?.playing &&
      !props.preview?.preparingPlayback &&
      !excludeLayerVisuals({ zoomRegions: [selected] }, sequence).zoomRegions.length
      ? framing
        ? {
            ...selected,
            ...(selectedKey ? { keys: [selectedKey] } : {}),
            enter: { type: 'none', duration: 0 },
            exit: { type: 'none', duration: 0 },
          }
        : selected
      : undefined
  );
  const previewExecution = useMemo(
    () =>
      draft && execution?.layerContext
        ? { ...execution, layerContext: { ...execution.layerContext, focusPreview: draft } }
        : execution,
    [execution, draft]
  );
  const image = useReviewBackgroundImage(sceneInput.background, props.backgroundPending, {
    verifyRaster: verifyBackgroundRaster,
  });
  const geometryRef = useRef<{
    output: { width: number; height: number };
    projection?:
      | import('../../features/video/composition/motion/spatial-geometry').QuickEditHomography
      | undefined;
    videoTransform: { x: number; y: number; width: number; height: number } | null;
  } | null>(null);
  const onGeometry = useCallback(
    (geometry: {
      output: { width: number; height: number };
      projection?:
        | import('../../features/video/composition/motion/spatial-geometry').QuickEditHomography
        | undefined;
      videoTransform: { x: number; y: number; width: number; height: number } | null;
    }) => {
      const previous = geometryRef.current;
      if (
        previous &&
        JSON.stringify(previous.projection) === JSON.stringify(geometry.projection) &&
        previous.output.width === geometry.output.width &&
        previous.output.height === geometry.output.height &&
        previous.videoTransform?.x === geometry.videoTransform?.x &&
        previous.videoTransform?.y === geometry.videoTransform?.y &&
        previous.videoTransform?.width === geometry.videoTransform?.width &&
        previous.videoTransform?.height === geometry.videoTransform?.height
      )
        return;
      geometryRef.current = geometry;
      props.canvasComments.setGeometry(geometry);
    },
    [props.canvasComments]
  );
  return (
    <>
      {image.failed ? (
        <div role="alert" className="flex items-center gap-2 text-sm">
          <span>{translate('gallery.videoReview.backgroundLoadFailed')}</span>
          <ReviewButton label={translate('gallery.videoReview.retry')} onClick={image.retry} />
        </div>
      ) : null}
      <ReviewSequenceContext.Provider value={previewExecution}>
        <ReviewStage
          captions={props.captions}
          annotationEffects={props.annotationEffects}
          annotationEditing={props.annotationEditing}
          onAnnotationGeometry={props.onAnnotationGeometry}
          readAsset={props.readAsset}
          onCaptionSelect={props.onCaptionSelect}
          previewOverlay={props.previewOverlay}
          outerFadePlan={props.outerFadePlan}
          preview={props.preview}
          watermark={props.watermark}
          keyCues={props.keyCues}
          clickCues={props.clickCues}
          clickEditing={props.clickEditing}
          webcam={props.webcam}
          focusPicker={props.focusPicker}
          cursorPath={props.cursorPath}
          cursorAppearance={props.cursorAppearance}
          cursorMotions={props.cursorMotions}
          recordedCursor={props.recordedCursor}
          backgroundImageUrl={image.url}
          backgroundPending={props.backgroundPending}
          cutPreview={props.cutPreview}
          url={props.url}
          source={props.source}
          video={props.video}
          drawing={props.drawing}
          region={props.region}
          scene={{
            sourceFilters: props.sourceFilters,
            ...(props.sourceStyles?.length ? { sourceStyles: props.sourceStyles } : {}),
            background: props.background,
            camera,
            canvas: sceneInput.canvas,
            windowHeader: props.windowHeader,
            focus: { regions, time: props.outputTime },
          }}
          {...(props.zoomOverlay ? { zoom: { ...props.zoomOverlay, projectedRegionIds } } : {})}
          comments={{
            items: props.overlaysVisible ? props.comments : [],
            annotations: props.annotations,
            time: props.time,
            background: props.background,
            camera: zoomRegions.length ? camera : null,
            selectedId: props.canvasComments.selectedId,
            busy: props.busy,
            onSelect: props.canvasComments.onSelect,
            onGeometry,
            onMove: (id, position) => {
              const comment = props.comments.find((item) => item.id === id);
              if (comment) void props.canvasComments.onPatch(comment, { position });
            },
          }}
          onRegion={props.onRegion}
          onReady={props.onReady}
          onMediaReady={props.onMediaReady}
          onTime={props.onTime}
          onPlaying={props.onPlaying}
          onEnded={props.onEnded}
          onError={props.onError}
        />
      </ReviewSequenceContext.Provider>
    </>
  );
}
