import { VideoMotionOverlayZoomMode, VideoProjectTrackRole } from '../../project/types/index';
import type { VideoCompositionCameraState, VideoCompositionVisualLayer } from '../types';

export function cameraForSource(camera: VideoCompositionCameraState, clipId: string) {
  return camera.sourceCameras?.find((pose) => pose.sourceClipId === clipId) ?? camera;
}

export function cameraForLayer(
  camera: VideoCompositionCameraState,
  layer: VideoCompositionVisualLayer | undefined
) {
  if (!layer || !camera.sourceCameras) return camera;
  const owner =
    layer.kind === 'effect' || layer.kind === 'text' ? layer.sourceAttachment?.owner : undefined;
  return cameraForSource(camera, owner?.clipId ?? layer.clipId);
}

export function hasSpatialCamera(camera: VideoCompositionCameraState) {
  return !!camera.spatial || !!camera.sourceCameras?.some((pose) => pose.spatial);
}

export function shouldLockVisualLayerToViewport(
  layer: VideoCompositionVisualLayer,
  camera: VideoCompositionCameraState
): boolean {
  if (layer.kind === 'text' && layer.clip.titleSample) {
    return (
      !layer.sourceAttachment ||
      shouldLockVisualLayerToViewport(layer.sourceAttachment.owner, camera)
    );
  }
  if (layer.kind === 'effect') {
    if (layer.clip.attachment?.kind === 'viewport') return true;
    if (layer.sourceAttachment)
      return shouldLockVisualLayerToViewport(layer.sourceAttachment.owner, camera);
  }
  camera = cameraForLayer(camera, layer);
  if (camera.sourceClipId && layer.clipId !== camera.sourceClipId) return true;
  if (layer.effectViewportRaster) return true;
  if (layer.kind === 'video' && layer.trackRole === VideoProjectTrackRole.CAMERA) return true;
  if (
    (camera.overlayZoomMode ?? VideoMotionOverlayZoomMode.LOCK_OVERLAYS) !==
    VideoMotionOverlayZoomMode.LOCK_OVERLAYS
  ) {
    return false;
  }

  switch (layer.kind) {
    case 'text':
    case 'annotation':
    case 'effect':
    case 'shape':
      return true;
    case 'video':
    case 'image':
      return false;
  }
}

export function mapVisualLayerToViewportSpace(
  layer: VideoCompositionVisualLayer,
  _camera: VideoCompositionCameraState
): VideoCompositionVisualLayer {
  return layer;
}

export function partitionVisualLayersByViewportLock(
  layers: VideoCompositionVisualLayer[],
  camera: VideoCompositionCameraState
): {
  locked: VideoCompositionVisualLayer[];
  unlocked: VideoCompositionVisualLayer[];
} {
  const locked: VideoCompositionVisualLayer[] = [];
  const unlocked: VideoCompositionVisualLayer[] = [];

  for (const layer of layers) {
    if (shouldLockVisualLayerToViewport(layer, camera)) {
      locked.push(layer);
      continue;
    }

    unlocked.push(layer);
  }

  return { locked, unlocked };
}

export function segmentVisualLayersByViewportLock(
  layers: VideoCompositionVisualLayer[],
  camera: VideoCompositionCameraState
): Array<{
  isLocked: boolean;
  layers: VideoCompositionVisualLayer[];
}> {
  const segments: Array<{
    isLocked: boolean;
    layers: VideoCompositionVisualLayer[];
  }> = [];

  for (const layer of layers) {
    const isLocked = shouldLockVisualLayerToViewport(layer, camera);
    const currentSegment = segments[segments.length - 1];

    if (
      !currentSegment ||
      currentSegment.isLocked !== isLocked ||
      (!isLocked &&
        camera.sourceCameras &&
        cameraForLayer(camera, currentSegment.layers[0]) !== cameraForLayer(camera, layer))
    ) {
      segments.push({ isLocked, layers: [layer] });
      continue;
    }

    currentSegment.layers.push(layer);
  }

  return segments;
}
