import { useMotionFocusDrag } from './motion-focus-drag';
import { PreviewCursorPathOverlay } from './cursor-path';
import type React from 'react';

import { translate } from '../../../../platform/i18n';
import { beginPointHandleDrag } from './drag';
import {
  canRenderSelectedPoint,
  getPlacementHint,
  getPointHandleStyle,
  getSelectedPoint,
  getSelectedPointTarget,
  POINT_HANDLE_CLASS_NAME,
  POINT_HINT_CLASS_NAME,
  resolvePointFromPointer,
  updateSelectedPoint,
} from './helpers';
import type { PointOverlayParams, StagePoint } from './types';

function PointHandle(props: {
  camera: PointOverlayParams['camera'];
  label: string;
  onPointerDown: (event: React.PointerEvent<HTMLButtonElement>) => void;
  point: StagePoint;
  project: PointOverlayParams['project'];
  stage: HTMLDivElement;
}) {
  return (
    <button
      type="button"
      aria-label={props.label}
      data-preview-stage-point-handle="true"
      className={POINT_HANDLE_CLASS_NAME}
      style={getPointHandleStyle(props.project, props.point, props.camera, props.stage)}
      onPointerDown={props.onPointerDown}
    />
  );
}

export function handleStagePointPlacement(
  event: React.PointerEvent<HTMLDivElement>,
  params: PointOverlayParams
): boolean {
  if (!params.placementMode) {
    return false;
  }

  const target = event.target;
  if (target instanceof HTMLElement && target.dataset['previewStagePointHandle'] === 'true') {
    return false;
  }

  const stage = params.stageRef.current;
  if (!stage) {
    params.onClearPlacementMode();
    return true;
  }

  const point = resolvePointFromPointer(
    event.clientX,
    event.clientY,
    stage,
    params.project,
    params.camera,
    params.placementMode.kind === 'action-point' && params.placementMode.clipId !== null
  );
  if (!point) {
    params.onClearPlacementMode();
    return true;
  }

  updateSelectedPoint(params, point);
  params.onClearPlacementMode();
  return true;
}

/** Placement instructions remain visible while their source geometry is out of frame. */
export function PreviewStagePlacementHint({
  placementMode,
}: Pick<PointOverlayParams, 'placementMode'>) {
  const hint = getPlacementHint(placementMode);
  return hint ? <div className={POINT_HINT_CLASS_NAME}>{hint}</div> : null;
}

export function PreviewStagePointOverlay(params: PointOverlayParams) {
  const motionDrag = useMotionFocusDrag(params);
  const point = motionDrag.point ?? getSelectedPoint(params);
  const pointTarget = getSelectedPointTarget(params);
  const stage = params.stageRef.current;
  if ((!canRenderSelectedPoint(params) || !stage) && !params.placementMode) {
    return <PreviewCursorPathOverlay {...params} />;
  }

  return (
    <>
      <PreviewCursorPathOverlay {...params} />
      <PreviewStagePlacementHint placementMode={params.placementMode} />
      {point && stage ? (
        <PointHandle
          camera={params.camera}
          label={translate('videoEditor.sidebar.selectPointOnStage')}
          point={point}
          project={params.project}
          stage={stage}
          onPointerDown={(event) => {
            if (!pointTarget) {
              return;
            }

            if (pointTarget.kind === 'motion-focus') {
              motionDrag.begin(event);
              return;
            }
            beginPointHandleDrag({ ...params, event, point, target: pointTarget });
          }}
        />
      ) : null}
    </>
  );
}
