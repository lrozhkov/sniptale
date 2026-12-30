import { ReviewIssue } from './feedback';
import { videoItemOwner } from '../../features/video/review/montage/links';
import { excludeLayerVisuals } from '../../features/video/review/montage/layer-content';
import { ReviewSequenceContext, useSequenceExecution, useSequenceValue } from './use-sequence';
import { monitorRegion, PreviewMonitorContext } from './preview-monitor';
import { liveLayout, useLiveTool } from './live-region-edit';
import { resolveReviewAnnotationTextTime } from '../../features/video/review/annotation-effects/timing';
import { prepareReviewCameraPlans } from '../../features/video/review/advanced/camera-plan-preparation';
import { resolveQuickEditFocusKeyPresentedTime } from '../../features/video/review/advanced/focus-keyframes';
import { projectReviewFocus } from '../../features/video/review/focus-edits';
import type { ReviewTimeSegment } from '../../features/video/review/timeline';
import type { ReviewCutPreviewBinding } from './cut-transition-preview';
import type { RefObject, ReactNode } from 'react';
import { useContext, useSyncExternalStore, useEffect, useMemo, useRef, useState } from 'react';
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
  ReviewAnnotation,
  ReviewRegion,
  ReviewSource,
} from '../../features/video/review/types';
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
  annotations: readonly ReviewAnnotation[];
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
  if (!picking || !binding || !clip) return input;
  const source = !mode.place;
  const annotationEditing = {
    ...binding,
    liveView: {
      source,
      locked: !mode.free,
      layout: liveLayout(input.source, input.canvas),
    },
  };
  if (!source) return { ...input, annotationEditing };

  const active = input.sourceStyles?.length
    ? resolveQuickEditSourceStyleSliceAtTime(input.sourceStyles, input.outputTime)
    : null;
  return {
    ...plainSource(input),
    annotationEditing,
    sourceFilters: active ? active.appearance.sourceFilters : input.sourceFilters,
  };
}

function plainSource(input: ReviewStageBindingProps): ReviewStageBindingProps {
  return {
    ...input,
    zoomRegions: [],
    zoomOverlay: undefined,
    background: { enabled: false },
    backgroundPending: false,
    sourceFilters: undefined,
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
/** Limit only paused presentation. Source picking uses the original video. */
function useGraphicsPreview(input: ReviewStageBindingProps) {
  const binding = input.annotationEditing;
  const scene = input.annotationEffects;
  const solo = binding?.editor.solo;
  const id = useSyncExternalStore(solo?.subscribe ?? idleSolo, solo?.read ?? noSolo)?.id;
  const paused = !input.preview?.playing && !input.preview?.preparingPlayback;
  const at = binding?.time;
  const styles = input.sourceStyles;
  const preview = useMemo(() => {
    if (!scene?.lane.enabled || !id || !paused || at === undefined) return null;
    const { lane } = scene;
    const parent = lane.textClips?.find((c) => c.id === id && c.enabled)?.parent?.id ?? id;
    const shape = lane.shapeClips?.find((c) => c.id === parent && c.enabled);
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
  }, [scene, id, paused, at, styles]);
  return preview
    ? { ...input, ...preview, annotationEditing: undefined, clickEditing: undefined }
    : input;
}

function useMonitorScene(input: ReviewStageBindingProps): ReviewStageBindingProps {
  const monitor = useContext(PreviewMonitorContext);
  const view = monitor?.view;
  const zoomRegions = useMemo(
    () =>
      view ? input.zoomRegions.filter((region) => monitorRegion(view, region)) : input.zoomRegions,
    [input.zoomRegions, view]
  );
  if (!monitor || !view) return input;
  const solo = view.trackId !== null;
  const scene = solo ? plainSource(input) : input;
  const editing = input.annotationEditing;
  const withoutCanvas = (
    lane: NonNullable<NonNullable<typeof editing>['editor']['previewLane']>
  ) => {
    if (!solo || !lane.canvasGraphics) return lane;
    return {
      ...lane,
      instances: lane.instances.filter((item) => item.graphicTrack !== null),
      ...(lane.textClips
        ? { textClips: lane.textClips.filter((item) => item.graphicTrack !== null) }
        : {}),
      ...(lane.shapeClips
        ? { shapeClips: lane.shapeClips.filter((item) => item.graphicTrack !== null) }
        : {}),
    };
  };
  const focus = input.zoomOverlay;
  const showFocus =
    focus &&
    monitorRegion(view, focus.region) &&
    (!solo ||
      !monitor.sequence ||
      videoItemOwner(monitor.sequence, 'focus', focus.region.id) === view.trackId);
  return {
    ...scene,
    cutPreview: input.cutPreview,
    sourceFilters: view.style ? input.sourceFilters : undefined,
    sourceStyles: view.style ? input.sourceStyles : undefined,
    windowHeader: view.style ? input.windowHeader : undefined,
    webcam: view.webcam ? input.webcam : undefined,
    watermark: view.watermark ? input.watermark : undefined,
    captions: view.captions ? input.captions : undefined,
    cursorAppearance: view.actions ? input.cursorAppearance : undefined,
    cursorMotions: view.actions ? input.cursorMotions : undefined,
    recordedCursor: view.actions ? input.recordedCursor : undefined,
    cursorPath: view.actions ? input.cursorPath : undefined,
    keyCues: view.actions ? input.keyCues : undefined,
    clickCues: view.actions ? input.clickCues : undefined,
    clickEditing: view.actions ? input.clickEditing : undefined,
    zoomRegions,
    annotationEffects:
      view.graphics && input.annotationEffects
        ? { ...input.annotationEffects, lane: withoutCanvas(input.annotationEffects.lane) }
        : undefined,
    annotationEditing:
      view.graphics && editing?.editor.previewLane
        ? {
            ...editing,
            editor: { ...editing.editor, previewLane: withoutCanvas(editing.editor.previewLane) },
          }
        : view.graphics
          ? editing
          : undefined,
    onAnnotationGeometry: !solo || view.graphics ? input.onAnnotationGeometry : undefined,
    zoomOverlay: showFocus ? focus : undefined,
    focusPicker: undefined,
    ...(solo ? { drawing: false, overlaysVisible: false } : {}),
  };
}

export function ReviewStageBinding(input: ReviewStageBindingProps) {
  const props = useGraphicsPreview(useLiveAreaView(useMonitorScene(input)));
  const execution = useSequenceExecution();
  const sequence =
    execution?.layerContext && !execution.layerContext.eventsOnly ? execution.sequence : undefined;
  const zoomRegions = useMemo(() => {
    if (!sequence) return props.zoomRegions;
    return excludeLayerVisuals({ zoomRegions: props.zoomRegions }, sequence).zoomRegions;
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
      selected &&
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
  return (
    <>
      {image.failed && (
        <ReviewIssue
          id="background"
          tone="error"
          actions={
            <ReviewButton label={translate('gallery.videoReview.retry')} onClick={image.retry} />
          }
        >
          {translate('gallery.videoReview.backgroundLoadFailed')}
        </ReviewIssue>
      )}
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
          sourceTime={props.time}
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
