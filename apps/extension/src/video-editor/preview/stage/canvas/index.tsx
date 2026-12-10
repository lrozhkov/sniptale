import type React from 'react';

import { PreviewStageFrame } from './layers';
import {
  createPreviewStageAnnotationTargetOverlay,
  createPreviewStageSelectionOverlay,
  PreviewStageRoot,
} from './root';
import type { PreviewStageCanvasProps } from '../types';
import { resolveActivePreviewClips } from '../runtime/index';
import { getPreviewStageSelection } from '../runtime/surface-state';

export function PreviewStageCanvas(params: PreviewStageCanvasProps) {
  const mode = params.mode ?? 'editor';
  return (
    <PreviewStageFrame>
      <PreviewStageRoot {...createPreviewStageRootProps(params, mode)} />
    </PreviewStageFrame>
  );
}

function createPreviewStageRootProps(
  params: PreviewStageCanvasProps,
  mode: PreviewStageCanvasProps['mode']
): React.ComponentProps<typeof PreviewStageRoot> {
  return {
    ...params,
    guides: params.guides ?? [],
    mode,
    onGuideChange: params.onGuideChange ?? (() => undefined),
    ...createPreviewStageCanvasOverlays(params, mode),
  };
}

function createPreviewStageCanvasOverlays(
  params: PreviewStageCanvasProps,
  mode: PreviewStageCanvasProps['mode']
) {
  if (mode === 'player' || params.cameraInteractionEnabled === false)
    return { selectionOverlay: null, targetOverlay: null };
  let selectionTime = params.currentTime;
  let selection = {
    selectedClip: params.selectedClip,
    selectedClipLocked: params.selectedClipLocked,
  };
  const select = (time: number) => {
    if (params.isPlaying && time !== selectionTime) {
      selectionTime = time;
      selection = getPreviewStageSelection({
        activeClips: resolveActivePreviewClips(params.project, time),
        project: params.project,
        selectedClipId: params.selectedClipId,
        selectedEffectInstanceId: params.selectedEffectInstanceId,
      });
    }
    return selection;
  };
  return {
    selectionOverlay: (camera: PreviewStageCanvasProps['camera'], time: number) =>
      createPreviewStageSelectionOverlay({
        onUpdateEffectInstance: params.onUpdateEffectInstance,
        onBeginEffectAnchorDrag: params.onBeginEffectAnchorDrag,
        onPreviewEffectAnchors: params.onPreviewEffectAnchors,
        onPreviewEffectControls: params.onPreviewEffectControls,
        selectedEffectInstanceId: params.selectedEffectInstanceId,
        currentTime: time,
        beginInteraction: params.beginInteraction,
        camera,
        mode,
        project: params.project,
        ...select(time),
        stageRef: params.stageRef,
      }),
    targetOverlay: (camera: PreviewStageCanvasProps['camera'], time: number) =>
      createPreviewStageAnnotationTargetOverlay({
        camera,
        mode,
        onUpdateAnnotationClipTemplate: params.onUpdateAnnotationClipTemplate,
        project: params.project,
        ...select(time),
        stageRef: params.stageRef,
      }),
  };
}
