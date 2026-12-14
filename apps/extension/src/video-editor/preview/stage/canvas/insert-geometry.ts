import {
  CANVAS_TOOL_MIN_DRAW_SIZE,
  clampCanvasFrameToBounds,
  createBoundedCanvasDragFrame,
  createCanvasFrameAtPoint,
  createCanvasFrameFromPoints,
  type CanvasFrame,
  type CanvasPoint,
} from '@sniptale/runtime-contracts/canvas-interactions';
import type { VideoProjectClip } from '../../../../features/video/project/types/index';
import type { PreviewStageCanvasProps } from '../types';

function getPreviewInsertedClipSize(project: PreviewStageCanvasProps['project']) {
  return {
    height: Math.round(project.height * 0.2),
    width: Math.round(project.width * 0.48),
  };
}

export function createVideoPreviewClickInsertTransform(args: {
  point: CanvasPoint;
  project: PreviewStageCanvasProps['project'];
}): Partial<VideoProjectClip['transform']> {
  return createCanvasFrameAtPoint({
    anchor: 'center',
    bounds: getProjectBounds(args.project),
    point: args.point,
    round: true,
    size: getPreviewInsertedClipSize(args.project),
  });
}

export function createVideoPreviewDragInsertTransform(args: {
  current: CanvasPoint;
  origin: CanvasPoint;
  project: PreviewStageCanvasProps['project'];
}): Partial<VideoProjectClip['transform']> {
  const frame = createCanvasFrameFromPoints(args.origin, args.current);
  if (frame.width < CANVAS_TOOL_MIN_DRAW_SIZE && frame.height < CANVAS_TOOL_MIN_DRAW_SIZE) {
    return createVideoPreviewClickInsertTransform({
      point: args.origin,
      project: args.project,
    });
  }

  return createBoundedCanvasDragFrame({
    bounds: getProjectBounds(args.project),
    fallbackSize: getPreviewInsertedClipSize(args.project),
    frame,
    minSize: CANVAS_TOOL_MIN_DRAW_SIZE,
    origin: args.origin,
    round: true,
  });
}

export function normalizeVideoPreviewInsertFrame(args: {
  frame: CanvasFrame;
  project: PreviewStageCanvasProps['project'];
}): CanvasFrame {
  return clampCanvasFrameToBounds({
    bounds: getProjectBounds(args.project),
    frame: args.frame,
    round: true,
  });
}
function getProjectBounds(project: PreviewStageCanvasProps['project']) {
  return {
    height: project.height,
    width: project.width,
  };
}
