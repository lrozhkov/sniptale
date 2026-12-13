import { usePreviewLayerMenu } from './layer-menu';
import type { GpuPreviewFramePresenter } from '../../../../features/video/composition/canvas/preview-presentation';
import { PreviewEffectHandles } from './effect-handles';
import { useVideoEditorClipSelectionPort } from '../../../runtime/controller/store';
import React from 'react';
import { usePreviewCanvasInteractionFocus } from './interaction-focus';
import { CanvasInsertPreviewOverlay } from '@sniptale/ui/canvas-tools';
import { PreviewStageAnnotationTargetOverlay } from '../annotation-target-overlay/index';
import { usePreviewStageImageBank } from '../media/video-bank';
import { usePreviewStageCanvasScene } from '../scene/index';
import { PreviewStageSelectionOverlay } from './selection-overlay';
import {
  type PreviewStageInsertPreviewFrame,
  type PreviewStageInsertSessionParams,
  usePreviewStageInsertSession,
} from './insert-session';
import { PreviewStageGridOverlay, PreviewStageGuideOverlay } from './grid-overlay';
import { getCompositionRectStageStyle, mapPreviewEffectPoint } from './geometry';
import type { PreviewStageCanvasProps } from '../types';
import { PreviewStageCanvasLayer, PreviewStageOverlayLayer } from './layers';
import type { PreviewStageRootProps, PreviewStageRootSurfaceProps } from './types';
import { createPreviewPresentationSession } from '../../../../features/video/composition/canvas/preview-presentation';
import { getPreviewStageSelection } from '../runtime/surface-state';
import { isActiveVisualPreviewClip } from '../runtime/index';
import { canRenderSelectedPoint } from '../point-overlay/helpers';
import { PreviewStagePlacementHint } from '../point-overlay';
import { selectedMotionFocusArea } from '../area-overlay';
import { editableStageFocusRegion, resolveStageFocusTarget } from '../area-overlay/focus';
import { resolveMotionSourceWindow } from '../../../../features/video/composition/motion/source-window';
import { prepareVideoActionOccurrencePoint } from '../../../../features/video/composition/action-occurrence-geometry';
import { prepareCursorFocusKeyPlacement } from '../../../../features/video/composition/timeline/frame/cursor';

export function PreviewStageRootSurface(params: PreviewStageRootSurfaceProps) {
  const canvasInteractionActive = usePreviewCanvasInteractionFocus(params.stageRef);
  const layers = usePreviewLayerMenu(params);
  const cameraReady = params.cameraInteractionEnabled !== false;
  const gridProps = params.grid ? { grid: params.grid } : {};
  const onGuideChange = params.onGuideChange ?? (() => undefined);
  const { insertPointerHandlers, insertPreviewFrame } = usePreviewStageInsertSession(
    createPreviewStageInsertSessionParams(params)
  );

  return (
    <>
      <div
        onContextMenu={layers.onContextMenu}
        ref={params.stageRef as React.RefObject<HTMLDivElement>}
        data-ui="video.preview.stage.root"
        data-canvas-interaction-active={canvasInteractionActive}
        className={[
          'relative m-auto shrink-0 overflow-hidden bg-[color:var(--sniptale-color-surface-panel)]',
          params.activeInsertKind && cameraReady ? 'cursor-crosshair' : 'cursor-default',
        ].join(' ')}
        style={params.stageSizeStyle}
        onPointerDownCapture={cameraReady ? insertPointerHandlers.onPointerDownCapture : undefined}
        onPointerDown={cameraReady ? insertPointerHandlers.onPointerDown : undefined}
        onKeyDown={cameraReady ? insertPointerHandlers.onKeyDown : undefined}
        onPointerMove={insertPointerHandlers.onPointerMove}
        onPointerUp={insertPointerHandlers.onPointerUp}
        onPointerCancel={insertPointerHandlers.cancel}
        tabIndex={0}
      >
        <PreviewStageRootMediaLayer params={params} />
        <PreviewStageRootOverlayLayer
          canvasInteractionActive={canvasInteractionActive}
          gridProps={gridProps}
          onGuideChange={onGuideChange}
          params={params}
        />
        {cameraReady ? (
          <PreviewStageGuideOverlay guides={params.guides ?? []} project={params.project} />
        ) : null}
        <PreviewStageInsertPreviewOverlay
          camera={params.camera}
          frame={cameraReady ? insertPreviewFrame : null}
          project={params.project}
          stageRef={params.stageRef}
        />
      </div>
      {layers.content}
    </>
  );
}

function createPreviewStageInsertSessionParams(
  params: PreviewStageRootSurfaceProps
): PreviewStageInsertSessionParams {
  return {
    activeInsertKind: params.cameraInteractionEnabled === false ? null : params.activeInsertKind,
    camera: params.camera,
    ...(params.cameraAccess ? { cameraAccess: params.cameraAccess } : {}),
    fallbackPointerParams: createPreviewStageInsertFallbackPointerParams(params),
    onAddShapeOverlay: params.onAddShapeOverlay,
    onAddTextOverlay: params.onAddTextOverlay,
    onClearActiveInsertKind: params.onClearActiveInsertKind,
    onSelectClip: params.onSelectClip,
    onUpdateClipTransform: params.onUpdateClipTransform,
    project: params.project,
    stageRef: params.stageRef,
  };
}

function createPreviewStageInsertFallbackPointerParams(
  params: PreviewStageRootSurfaceProps
): PreviewStageInsertSessionParams['fallbackPointerParams'] {
  return {
    activeClips: params.activeClips,
    beginInteraction: params.beginInteraction,
    camera: params.camera,
    currentTime: params.currentTime,
    mode: params.mode,
    onClearPlacementMode: params.onClearPlacementMode,
    onSelectClip: params.onSelectClip,
    onUpdateActionEventDetails: params.onUpdateActionEventDetails,
    onUpdateMotionRegion: params.onUpdateMotionRegion,
    placementMode: params.placementMode,
    project: params.project,
    selectedActionOccurrence: params.selectedActionOccurrence,
    selectedMotionRegion: params.selectedMotionRegion,
    stageRef: params.stageRef,
    ...(params.grid ? { grid: params.grid } : {}),
    ...(params.guides ? { guides: params.guides } : {}),
    ...(params.onUpsertObjectTrackCorrectionAnchor
      ? { onUpsertObjectTrackCorrectionAnchor: params.onUpsertObjectTrackCorrectionAnchor }
      : {}),
  };
}

function PreviewStageRootMediaLayer(props: { params: PreviewStageRootSurfaceProps }) {
  const { params } = props;
  return (
    <PreviewStageCanvasLayer
      activeClips={params.activeClips}
      audioBankClips={params.audioBankClips}
      audioRefs={params.audioRefs}
      assetUrls={params.assetUrls}
      canvasRef={params.canvasRef}
      gpuHostRef={params.gpuHostRef}
      currentTime={params.currentTime}
      isPlaying={params.isPlaying}
      project={params.project}
      videoBankClips={params.videoBankClips}
      videoRefs={params.videoRefs}
    />
  );
}

const noCameraSubscription = () => () => undefined;
const readNoCamera = () => null;

function useAcceptedCameraFrame(
  access: PreviewStageCanvasProps['cameraAccess'],
  enabled: boolean,
  visibleAt: (
    time: number,
    camera: PreviewStageCanvasProps['camera'],
    facts?: PreviewStageCanvasProps['project']
  ) => boolean,
  camera: PreviewStageCanvasProps['camera'],
  time: number
) {
  const subscribe = enabled && access ? access.subscribe : noCameraSubscription;
  const read = () => {
    const receipt = access?.read();
    return receipt && !visibleAt(receipt.time, receipt.camera, receipt.facts)
      ? 'hidden'
      : (receipt ?? null);
  };
  const snapshot = enabled && access ? read : readNoCamera;
  const accepted = React.useSyncExternalStore(subscribe, snapshot, snapshot);
  return accepted === 'hidden'
    ? null
    : (accepted ?? (!enabled ? access?.read() : null) ?? { camera, time, facts: undefined });
}

function PreviewStageRootOverlayLayer(props: {
  canvasInteractionActive: boolean;
  gridProps: Pick<PreviewStageRootSurfaceProps, 'grid'> | Record<string, never>;
  onGuideChange: NonNullable<PreviewStageRootSurfaceProps['onGuideChange']>;
  params: PreviewStageRootSurfaceProps;
}) {
  const { gridProps, onGuideChange, params } = props;
  const cursorKeyId = useVideoEditorClipSelectionPort((port) =>
    port.selection.kind === 'cursor-segment' ? port.selection.sampleId : null
  );
  const { project, selectedClipId, selectedEffectInstanceId } = params;
  const selectedClip = React.useMemo(() => {
    if (!props.canvasInteractionActive || (!selectedClipId && !selectedEffectInstanceId))
      return null;
    const { selectedClip: clip } = getPreviewStageSelection({
      project,
      activeClips: project.clips,
      selectedClipId,
      selectedEffectInstanceId,
    });
    return clip && project.tracks.some((track) => track.id === clip.trackId && track.visible)
      ? clip
      : null;
  }, [props.canvasInteractionActive, project, selectedClipId, selectedEffectInstanceId]);
  const region = params.selectedMotionRegion;
  // Selection geometry uses the facts of the accepted front, never a second archive read.
  const describe = (facts = project) => {
    const cursorPlacement = cursorKeyId ? prepareCursorFocusKeyPlacement(facts, cursorKeyId) : null;
    const actionPoint = params.selectedActionOccurrence
      ? prepareVideoActionOccurrencePoint(facts, params.selectedActionOccurrence)
      : null;
    const view = { ...params, project: facts };
    const focusHandle = region?.border || region?.spotlight ? editableStageFocusRegion(view) : null;
    const manualHandle =
      region &&
      !region.border &&
      !region.spotlight &&
      (selectedMotionFocusArea(region) || canRenderSelectedPoint(view));
    return { cursorPlacement, actionPoint, focusHandle, manualHandle };
  };
  let description: ReturnType<typeof describe> | undefined;
  let described: typeof project | undefined;
  const forFacts = (facts = project) => {
    if (!description || described !== facts) {
      description = describe(facts);
      described = facts;
    }
    return description;
  };
  const initial = forFacts();
  const archivedCursor =
    cursorKeyId &&
    project.cursorTrack?.sourceObservations?.some(({ trajectory }) => trajectory?.totalBlocks);
  const archivedAction =
    !region &&
    params.selectedActionOccurrence &&
    project.actionFeedback?.some(({ events }) => events?.totalBlocks);
  const accepted = useAcceptedCameraFrame(
    params.cameraAccess,
    params.isPlaying &&
      params.mode === 'editor' &&
      params.cameraInteractionEnabled !== false &&
      Boolean(
        initial.cursorPlacement ||
        archivedCursor ||
        (!region && initial.actionPoint) ||
        archivedAction ||
        initial.focusHandle ||
        initial.manualHandle ||
        selectedClip
      ),
    (time, camera, facts = project) => {
      const { cursorPlacement, actionPoint, focusHandle, manualHandle } = forFacts(facts);
      return (
        !!cursorPlacement?.(time) ||
        (!region && !!actionPoint?.(time, camera)) ||
        (!!focusHandle && !!region && !!resolveStageFocusTarget(facts, region, time)) ||
        (!!manualHandle &&
          (region?.sourceBinding?.coordinateSpace !== 'source-window' ||
            !!resolveMotionSourceWindow(facts, region, time))) ||
        (!!selectedClip &&
          isActiveVisualPreviewClip(facts, selectedClip, time) &&
          !!mapPreviewEffectPoint(facts, selectedClip, camera, time, selectedClip.transform))
      );
    },
    params.camera,
    params.currentTime
  );
  // The next picture can still be pending while the pointer owns an accepted mask.
  // Keep that gesture mounted only for its original document, playhead and selection.
  const [capture, setCapture] = React.useState<{
    project: typeof project;
    time: number;
    regionId: string;
  } | null>(null);
  const previewMotion: typeof params.onPreviewMotion = params.onPreviewMotion
    ? (draft) => {
        if (draft?.kind === 'focus') {
          setCapture(
            (previous) =>
              previous ?? {
                project: draft.project,
                time: params.currentTime,
                regionId: draft.regionId,
              }
          );
        } else setCapture(null);
        params.onPreviewMotion?.(draft);
      }
    : undefined;
  const movingFocus =
    capture &&
    !params.isPlaying &&
    capture.project === params.motionProject &&
    capture.regionId === region?.id &&
    capture.time === params.currentTime &&
    !!initial.focusHandle;
  if (!accepted || (params.cameraInteractionEnabled === false && !movingFocus))
    return (
      <>
        <PreviewStageGridOverlay project={params.project} {...gridProps} />
        {params.mode === 'editor' && params.cameraInteractionEnabled !== false ? (
          <PreviewStagePlacementHint placementMode={params.placementMode} />
        ) : null}
      </>
    );
  const { camera, time, facts = project } = accepted;
  const { actionPoint } = forFacts(facts);
  return (
    <>
      <PreviewStageGridOverlay project={params.project} {...gridProps} />
      <PreviewStageOverlayLayer
        camera={camera}
        currentTime={time}
        mode={params.mode}
        onClearPlacementMode={params.onClearPlacementMode}
        onUpdateAnnotationClipTemplate={params.onUpdateAnnotationClipTemplate}
        onUpdateActionEventDetails={params.onUpdateActionEventDetails}
        onUpdateMotionRegion={params.onUpdateMotionRegion}
        motionProject={params.motionProject}
        onPreviewMotion={previewMotion}
        onUpsertObjectTrackCorrectionAnchor={params.onUpsertObjectTrackCorrectionAnchor}
        placementMode={params.placementMode}
        project={facts}
        onGuideChange={onGuideChange}
        selectionOverlay={
          props.canvasInteractionActive ? params.selectionOverlay?.(camera, time) : null
        }
        selectedActionOccurrence={params.selectedActionOccurrence}
        selectedActionPoint={actionPoint?.(time, camera) ?? null}
        targetOverlay={props.canvasInteractionActive ? params.targetOverlay?.(camera, time) : null}
        selectedMotionRegion={params.selectedMotionRegion}
        stageRef={params.stageRef}
        {...gridProps}
      />
    </>
  );
}

function PreviewStageInsertPreviewOverlay(params: {
  camera: PreviewStageCanvasProps['camera'];
  frame: PreviewStageInsertPreviewFrame | null;
  project: PreviewStageCanvasProps['project'];
  stageRef: PreviewStageCanvasProps['stageRef'];
}) {
  const stage = params.stageRef.current;
  if (!stage || !params.frame || params.frame.width < 2 || params.frame.height < 2) {
    return null;
  }

  return (
    <CanvasInsertPreviewOverlay
      dataUi="video-editor.preview.insert-preview"
      frame={params.frame}
      style={getCompositionRectStageStyle(params.project, params.frame, params.camera, true, stage)}
    />
  );
}

export function PreviewStageRoot(params: PreviewStageRootProps) {
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const gpuHostRef = React.useRef<HTMLDivElement | null>(null);
  const framePresenterRef = React.useRef<GpuPreviewFramePresenter | null>(null);
  React.useLayoutEffect(() => {
    const presenter = createPreviewPresentationSession({
      fallback: () => canvasRef.current,
      host: () => gpuHostRef.current,
      maximumPendingFrames: 4,
    });
    framePresenterRef.current = presenter;
    presenter.mount();
    return () => {
      framePresenterRef.current = null;
      presenter.dispose();
    };
  }, []);
  const { images: imageBank, prepareImages } = usePreviewStageImageBank(
    params.project,
    params.activeClips,
    params.assetUrls,
    !params.sourceRuntime?.selected
  );

  usePreviewStageCanvasScene({
    activeClips: params.activeClips,
    assetUrls: params.assetUrls,
    canvasRef,
    framePresenterRef,
    onCameraPresented: params.onCameraPresented,
    registerPlaybackRequest: params.registerPlaybackRequest,
    readAudioOutputDelay: params.readAudioOutputDelay,
    renderGenerationRef: params.renderGenerationRef,
    currentTime: params.currentTime,
    effectRuntimeFeedback: params.effectRuntimeFeedback,
    imageBank,
    prepareImages,
    ...(params.sourceRuntime ? { sourceRuntime: params.sourceRuntime } : {}),
    isPlaying: params.isPlaying,
    previewInteractionActive: params.previewInteractionActive,
    previewRasterSize: params.previewRasterSize,
    previewRenderer: params.previewRenderer ?? 'gpu',
    project: params.project,
    effectPreparationProject: params.effectPreparationProject,
    transformInteraction: params.transformInteraction,
    renderGeneration: params.renderGenerationRef?.current ?? 0,
    stageRef: params.stageRef,
    videoRefs: params.videoRefs,
  });

  return <PreviewStageRootSurface {...params} canvasRef={canvasRef} gpuHostRef={gpuHostRef} />;
}

export function createPreviewStageSelectionOverlay(
  params: Pick<
    PreviewStageCanvasProps,
    | 'onUpdateEffectInstance'
    | 'onBeginEffectAnchorDrag'
    | 'onPreviewEffectAnchors'
    | 'onPreviewEffectControls'
    | 'selectedEffectInstanceId'
    | 'currentTime'
    | 'beginInteraction'
    | 'camera'
    | 'mode'
    | 'project'
    | 'selectedClip'
    | 'selectedClipLocked'
    | 'stageRef'
  >
): React.ReactNode {
  if (params.mode === 'player') {
    return null;
  }

  return (
    <>
      <PreviewStageSelectionOverlay
        currentTime={params.currentTime}
        beginInteraction={params.beginInteraction}
        camera={params.camera}
        project={params.project}
        selectedClip={params.selectedClip}
        selectedClipLocked={params.selectedClipLocked}
        stageRef={params.stageRef}
      />
      <PreviewEffectHandles {...params} />
    </>
  );
}

export function createPreviewStageAnnotationTargetOverlay(
  params: Pick<
    PreviewStageCanvasProps,
    | 'camera'
    | 'mode'
    | 'onUpdateAnnotationClipTemplate'
    | 'project'
    | 'selectedClip'
    | 'selectedClipLocked'
    | 'stageRef'
  >
): React.ReactNode {
  if (
    params.mode === 'player' ||
    params.selectedClipLocked ||
    params.selectedClip?.type !== 'ANNOTATION'
  ) {
    return null;
  }

  return (
    <PreviewStageAnnotationTargetOverlay
      camera={params.camera}
      onUpdateAnnotationClipTemplate={params.onUpdateAnnotationClipTemplate}
      project={params.project}
      selectedClip={params.selectedClip}
      selectedClipLocked={params.selectedClipLocked}
      stageRef={params.stageRef}
    />
  );
}
