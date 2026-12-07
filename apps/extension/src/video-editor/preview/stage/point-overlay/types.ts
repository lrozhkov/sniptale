import type React from 'react';

import type { VideoEditorPlacementMode } from '../../../contracts/placement';
import type { StagePoint } from '../../../interaction/placement-geometry';
import type { PreviewStageCanvasProps } from '../types';
export type { StagePoint };

export type PointPlacementParams = Pick<
  PreviewStageCanvasProps,
  | 'camera'
  | 'onUpdateActionEventDetails'
  | 'onUpdateMotionRegion'
  | 'onUpsertObjectTrackCorrectionAnchor'
  | 'project'
  | 'selectedMotionRegion'
> & {
  currentTime: PreviewStageCanvasProps['currentTime'];
};

export type PointOverlayParams = Pick<
  PreviewStageCanvasProps,
  | 'camera'
  | 'motionProject'
  | 'grid'
  | 'placementMode'
  | 'project'
  | 'selectedActionOccurrence'
  | 'selectedMotionRegion'
  | 'stageRef'
  | 'onGuideChange'
  | 'onClearPlacementMode'
  | 'onUpdateActionEventDetails'
  | 'onUpdateMotionRegion'
  | 'onUpsertObjectTrackCorrectionAnchor'
> & {
  currentTime: PreviewStageCanvasProps['currentTime'];
  /** Projected with the displayed frame by the mounted stage. */
  selectedActionPoint?: StagePoint | null;
};

export interface PointDragParams
  extends
    Pick<PointOverlayParams, 'camera' | 'grid' | 'onGuideChange' | 'project' | 'stageRef'>,
    PointPlacementParams {
  event: React.PointerEvent<HTMLButtonElement>;
  point: StagePoint;
  target: VideoEditorPlacementMode;
}
