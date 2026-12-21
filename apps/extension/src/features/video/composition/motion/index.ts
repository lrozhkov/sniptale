import { sampleSpatialFocusKeys, sampleZoomFocusKeys } from '../../project/motion/focus-keyframes';
import { cameraSpatialMotionPose } from '../../project/motion/spatial';
import {
  resolveActiveSpatialMotionRegions,
  resolveMotionConnectionSource,
  resolveMotionConnectionEdges,
} from '../../project/motion';
import { projectCursorSpatialSettings, projectCursorSpatial } from './cursor-orientation';
import { resolveVideoCompositionActions } from '../timeline/frame/actions';
import { resolveCursorSample } from '../timeline/frame/cursor';
import { applySourceWindowCameraMode } from './source-window';
import { resolveManualMotionFocusPoint, resolveMotionTargetScale } from './focus-target';
import { resolveSourceWindowCamera, resolveMotionSourceWindow } from './source-window';
import { projectMotionSourcePhases } from '../../project/motion/source-binding';
import { resolveMotionSourcePlayback } from '../../project/motion/source-playback';
import { evaluateMotionSpatial, motionCameraProjection } from './spatial';
import { invertQuickEditProjection, projectQuickEditPoint } from './spatial-geometry';
import { cameraTransitionProgress } from '../../project/motion/transitions';
import { motionTransitionSettings } from '../../project/motion/timing';
import { regionMotionBlurAmount } from './blur';
import { motionBlurPhaseSetting } from '../../project/motion/blur';
import { resolveActiveMotionRegion, resolveConnectingMotionRegions } from './camera-interval';
import type { CameraOutputViewport } from '../../project/export/output-dimensions';
import {
  resolveProjectFollowingCamera,
  resolveProjectCameraEdges,
  resolveProjectWindowCameraEndpoint,
  resolveProjectWindowCameraLink,
} from './project-follow';
import { evaluateWindowCameraLinkFit } from './window-camera-geometry';
import {
  resolveMotionOverlayZoomMode,
  resolveMotionConnectionVideo,
} from '../../project/motion/index';
import { getMotionAnimationTime, motionKeyPhase } from '../../project/motion/timing';
import {
  VideoMotionFocusMode,
  type VideoProject,
  type VideoProjectCursorSample,
  type VideoProjectMotionRegion,
} from '../../project/types/index';
import { isVideoProjectUtilityLaneVisible } from '../../project/utility-lanes';
import { createDefaultCameraState } from './defaults';
import {
  applyTemporalEasing,
  motionConnectionProgress,
  lerpNumber,
  lerpPoint,
  rectCorners,
} from './math';

import { resolveCameraViewportFrame } from './viewport';
import type { VideoCompositionActionState, VideoCompositionCameraState } from '../types';

export { applyTemporalEasing };

function resolveMotionProgress(
  project: VideoProject,
  region: VideoProjectMotionRegion,
  currentTime: number,
  connectedIn: boolean,
  connectedOut: boolean
): number {
  const localTime = getMotionAnimationTime(region, currentTime - region.startTime, project);
  const animationDuration = region.animation?.duration ?? region.duration;
  const enter = motionTransitionSettings(region, 'enter');
  const exit = motionTransitionSettings(region, 'exit');
  const zoomInDuration = Math.min(enter.duration, animationDuration);
  if (!connectedIn && zoomInDuration > 0 && localTime < zoomInDuration) {
    return enter.explicit
      ? cameraTransitionProgress(localTime / zoomInDuration, enter.type)
      : applyTemporalEasing(localTime / zoomInDuration, region.easing);
  }

  const zoomOutStart = Math.max(0, animationDuration - exit.duration);
  if (!connectedOut && exit.duration > 0 && localTime > zoomOutStart) {
    const progress = (localTime - zoomOutStart) / exit.duration;
    return (
      1 -
      (exit.explicit
        ? cameraTransitionProgress(progress, exit.type)
        : applyTemporalEasing(progress, region.easing))
    );
  }

  return 1;
}

function resolveMotionFocusPoint(
  project: VideoProject,
  region: VideoProjectMotionRegion,
  _cursorSample: VideoProjectCursorSample | null,
  currentTime: number,
  output?: CameraOutputViewport
) {
  return region.focusMode === VideoMotionFocusMode.CURSOR
    ? resolveProjectFollowingCamera(project, region, currentTime, output).focusPoint
    : resolveManualMotionFocusPoint(project, region, currentTime);
}

export function resolveVideoCompositionCamera(params: {
  actions: VideoCompositionActionState[];
  cursorSample: VideoProjectCursorSample | null;
  currentTime: number;
  project: VideoProject;
  cameraViewport?: CameraOutputViewport;
}): VideoCompositionCameraState {
  const playback = resolveMotionSourcePlayback(params.project, params.currentTime);
  if (playback)
    return resolveVideoCompositionCamera({
      ...params,
      project: playback.geometryProject,
      currentTime: playback.time,
      actions: resolveVideoCompositionActions(playback.geometryProject, playback.time),
      cursorSample: resolveCursorSample(playback.geometryProject, playback.time),
    });
  params = { ...params, project: projectMotionSourcePhases(params.project) };
  if (!isVideoProjectUtilityLaneVisible(params.project, 'camera')) {
    return createDefaultCameraState(params.project);
  }

  const { project, currentTime } = params;
  const regions = project.motionRegions ?? [];
  const first = regions[0]?.sourceBinding?.clipId;
  if (
    !regions.some(
      (region) =>
        region.sourceBinding?.coordinateSpace === 'source-window' &&
        region.sourceBinding.clipId !== first
    )
  )
    return resolveWindowPose(params);

  // A cut keeps a connection across adjacent parts of the same source instance.
  const groups = new Map<string, VideoProjectMotionRegion[]>();
  const clips = new Map(project.clips.map((clip) => [clip.id, clip]));
  for (const region of regions) {
    const binding = region.sourceBinding;
    const clip = binding && clips.get(binding.clipId);
    const key =
      binding?.coordinateSpace === 'source-window' && clip?.type === 'VIDEO'
        ? JSON.stringify([clip.trackId, clip.assetId, clip.sourceInstanceId ?? clip.id])
        : '';
    const group = groups.get(key);
    if (group) group.push(region);
    else groups.set(key, [region]);
  }
  if (groups.size < 2) return resolveWindowPose(params);
  const cameras: VideoCompositionCameraState[] = [];
  for (const [key, motionRegions] of groups) {
    if (
      !motionRegions.some(
        (region) =>
          !region.sourceBinding?.dormant &&
          region.duration > 0 &&
          (region.startTime <= currentTime
            ? currentTime < region.startTime + region.duration
            : region.incomingConnection)
      )
    )
      continue;
    const pose = resolveWindowPose({ ...params, project: { ...project, motionRegions } });
    if (pose.sourceClipId) cameras.push(pose);
    else if (!key && pose.regionId) return pose;
  }
  if (!cameras.length) return createDefaultCameraState(project);
  if (cameras.length === 1) return cameras[0]!;
  const cursorOwner = params.cursorSample?.sourceAnchor?.sourceClipId;
  const primary = cameras.find((camera) => camera.sourceClipId === cursorOwner) ?? cameras[0]!;
  return {
    ...primary,
    sourceCameras: cameras,
    motionBlurAmount: Math.max(...cameras.map((camera) => camera.motionBlurAmount)),
  };
}

function resolveWindowPose(params: Parameters<typeof resolveVideoCompositionCamera>[0]) {
  return applySourceWindowCameraMode(
    params.project,
    applyIndependentSpatial(params, resolveFramingCamera(params)),
    params.currentTime
  );
}

function zoomPose(project: VideoProject, region: VideoProjectMotionRegion, at: number) {
  if (region.focusMode === VideoMotionFocusMode.CURSOR || region.keys?.[0]?.family !== 'zoom')
    return region;
  const { phase, duration } = motionKeyPhase(project, region, at);
  const pose = sampleZoomFocusKeys(region.keys, phase, duration);
  if (!pose) return region;
  return {
    ...region,
    scale: pose.scale,
    focusPoint: { x: pose.centerX * project.width, y: pose.centerY * project.height },
  };
}

function resolveFramingCamera(
  params: Parameters<typeof resolveVideoCompositionCamera>[0]
): VideoCompositionCameraState {
  const active = resolveActiveMotionRegion(params.project, params.currentTime);
  if (!active) {
    const connected = resolveConnectingCamera(params);
    return connected ?? createDefaultCameraState(params.project);
  }

  const activeRegion = zoomPose(params.project, active, params.currentTime);
  const edges = resolveProjectCameraEdges(params.project, active);
  const motionBlurAmount = regionMotionBlurAmount(
    activeRegion,
    params.currentTime,
    edges,
    params.project
  );
  const progress = resolveMotionProgress(
    params.project,
    activeRegion,
    params.currentTime,
    edges.connectedIn,
    edges.connectedOut
  );
  const spatial = projectCursorSpatial(params.project, activeRegion, params.currentTime, progress);
  const following =
    activeRegion.focusMode === VideoMotionFocusMode.CURSOR
      ? resolveProjectFollowingCamera(
          params.project,
          activeRegion,
          params.currentTime,
          params.cameraViewport
        )
      : null;
  const targetScale =
    following?.targetScale ?? resolveMotionTargetScale(params.project, activeRegion);
  const scale = 1 + (targetScale - 1) * progress;
  const focusPoint =
    following?.focusPoint ??
    resolveMotionFocusPoint(
      params.project,
      activeRegion,
      params.cursorSample,
      params.currentTime,
      params.cameraViewport
    );
  {
    const windowCamera = resolveSourceWindowCamera(
      params.project,
      activeRegion,
      params.currentTime,
      focusPoint,
      targetScale,
      progress,
      following
        ? {
            x: following.pan.x / following.geometry.window.width,
            y: following.pan.y / following.geometry.window.height,
          }
        : undefined
    );
    if (windowCamera)
      return {
        ...windowCamera,
        regionId: activeRegion.id,
        motionBlurAmount,
        overlayZoomMode: resolveMotionOverlayZoomMode(activeRegion.overlayZoomMode),
      };
  }
  if (following)
    return {
      focusPoint,
      scale,
      regionId: activeRegion.id,
      ...(spatial ? { spatial } : {}),
      motionBlurAmount,
      overlayZoomMode: resolveMotionOverlayZoomMode(activeRegion.overlayZoomMode),
      viewportHeight: params.project.height / scale,
      viewportWidth: params.project.width / scale,
      viewportX:
        ((following.pan.x / following.geometry.window.width) * params.project.width * progress) /
        scale,
      viewportY:
        ((following.pan.y / following.geometry.window.height) * params.project.height * progress) /
        scale,
    };
  const targetViewport = resolveCameraViewportFrame(params.project, focusPoint, targetScale);
  const currentViewport = resolveCameraViewportFrame(params.project, focusPoint, scale);
  // Interpolate the rendered translation, then convert it back to source coordinates.
  const viewportProgress = (targetScale * progress) / scale;

  return {
    focusPoint,
    motionBlurAmount,
    overlayZoomMode: resolveMotionOverlayZoomMode(activeRegion.overlayZoomMode),
    regionId: activeRegion.id,
    ...(spatial ? { spatial } : {}),
    scale,
    viewportHeight: currentViewport.viewportHeight,
    viewportWidth: currentViewport.viewportWidth,
    viewportX: targetViewport.viewportX * viewportProgress,
    viewportY: targetViewport.viewportY * viewportProgress,
  };
}

function resolveConnectingCamera(
  params: Parameters<typeof resolveVideoCompositionCamera>[0]
): VideoCompositionCameraState | null {
  const connection = resolveConnectingMotionRegions(params.project, params.currentTime);
  if (connection) {
    const start = connection.source.startTime + connection.source.duration;
    const source = zoomPose(params.project, connection.source, start);
    const destination = zoomPose(
      params.project,
      connection.destination,
      connection.destination.startTime
    );
    const progress = motionConnectionProgress(
      destination,
      (params.currentTime - start) / (destination.startTime - start)
    );
    const linkMotionBlurAmount = () =>
      ['INSTANT', 'instant', 'none'].includes(destination.incomingConnection!.easing)
        ? 0
        : source.motionBlur === undefined
          ? lerpNumber(source.motionBlurAmount ?? 0, destination.motionBlurAmount ?? 0, progress)
          : motionBlurPhaseSetting(source.motionBlur, 'link').enabled
            ? motionBlurPhaseSetting(source.motionBlur, 'link').strength
            : 0;
    if (destination.sourceBinding?.coordinateSpace === 'source-window') {
      const clip = resolveMotionConnectionVideo(
        params.project,
        source,
        destination,
        params.currentTime
      );
      if (!clip) return null;
      const currentTarget = {
        ...destination,
        sourceBinding: { ...destination.sourceBinding, clipId: clip.id },
      };
      const geometry = resolveMotionSourceWindow(params.project, currentTarget, params.currentTime);
      if (!geometry) return null;
      const endpoint = (region: VideoProjectMotionRegion, time: number) => {
        const target = resolveProjectWindowCameraEndpoint(
          params.project,
          region,
          time,
          params.cameraViewport
        );
        return target
          ? resolveSourceWindowCamera(
              params.project,
              { ...region, sourceBinding: { ...destination.sourceBinding!, clipId: clip.id } },
              params.currentTime,
              region.focusPoint ?? { x: params.project.width / 2, y: params.project.height / 2 },
              target.scale,
              1,
              target.pan
            )
          : null;
      };
      const from = endpoint(source, start);
      const to = endpoint(destination, destination.startTime);
      if (!from || !to) return null;
      const fit =
        source.focusMode === VideoMotionFocusMode.CURSOR ||
        destination.focusMode === VideoMotionFocusMode.CURSOR
          ? resolveProjectWindowCameraLink(
              params.project,
              source,
              destination,
              params.cameraViewport
            ).fit
          : undefined;
      const fitted =
        fit && progress > 0 && progress < 1
          ? evaluateWindowCameraLinkFit(fit, params.currentTime)
          : undefined;
      const fittedCamera =
        fitted && fit
          ? resolveSourceWindowCamera(
              params.project,
              currentTarget,
              params.currentTime,
              destination.focusPoint ?? {
                x: params.project.width / 2,
                y: params.project.height / 2,
              },
              fitted.scale,
              1,
              { x: fitted.pan.x / fit.window.width, y: fitted.pan.y / fit.window.height }
            )
          : undefined;
      const scale = fittedCamera?.scale ?? lerpNumber(from.scale, to.scale, progress);
      const spatialReference = {
        x: geometry.window.x / params.project.width,
        y: geometry.window.y / params.project.height,
        width: geometry.window.width / params.project.width,
        height: geometry.window.height / params.project.height,
      };
      const spatial = evaluateMotionSpatial(
        params.project,
        { ...projectCursorSpatialSettings(params.project, source, start), spatialReference },
        {
          ...projectCursorSpatialSettings(params.project, destination, destination.startTime),
          spatialReference,
        },
        progress
      );
      return {
        sourceClipId: geometry.clipId,
        scale,
        focusPoint: fittedCamera?.focusPoint ?? lerpPoint(from.focusPoint, to.focusPoint, progress),
        viewportX:
          fittedCamera?.viewportX ??
          lerpNumber(from.viewportX * from.scale, to.viewportX * to.scale, progress) / scale,
        viewportY:
          fittedCamera?.viewportY ??
          lerpNumber(from.viewportY * from.scale, to.viewportY * to.scale, progress) / scale,
        viewportWidth: params.project.width / scale,
        viewportHeight: params.project.height / scale,
        ...(spatial
          ? {
              spatial: {
                ...spatial,
                ...(geometry.planeTransform ? { planeTransform: geometry.planeTransform } : {}),
              },
            }
          : {}),
        regionId: destination.id,
        motionBlurAmount: linkMotionBlurAmount(),
        overlayZoomMode: resolveMotionOverlayZoomMode(destination.overlayZoomMode),
      };
    }
    const focusPoint = lerpPoint(
      resolveMotionFocusPoint(params.project, source, null, start, params.cameraViewport),
      resolveMotionFocusPoint(
        params.project,
        destination,
        null,
        destination.startTime,
        params.cameraViewport
      ),
      progress
    );
    const scale = lerpNumber(
      resolveMotionTargetScale(params.project, source),
      resolveMotionTargetScale(params.project, destination),
      progress
    );
    const spatial = evaluateMotionSpatial(
      params.project,
      projectCursorSpatialSettings(params.project, source, start),
      projectCursorSpatialSettings(params.project, destination, destination.startTime),
      progress
    );
    return {
      focusPoint,
      scale,
      ...(spatial ? { spatial } : {}),
      ...resolveCameraViewportFrame(params.project, focusPoint, scale),
      regionId: destination.id,
      motionBlurAmount: linkMotionBlurAmount(),
      overlayZoomMode: resolveMotionOverlayZoomMode(destination.overlayZoomMode),
    };
  }
  return null;
}

export function mapCompositionPointThroughCamera(
  point: { x: number; y: number },
  camera: VideoCompositionCameraState
) {
  if (
    ![point.x, point.y, camera.scale, camera.viewportX, camera.viewportY].every(Number.isFinite) ||
    camera.scale <= 0
  )
    return null;
  if (camera.spatial) {
    const matrix = motionCameraProjection(camera);
    if (!matrix || !matrix.every(Number.isFinite)) return null;
    const mapped = projectQuickEditPoint(matrix, point);
    return mapped && Number.isFinite(mapped.x) && Number.isFinite(mapped.y) ? mapped : null;
  }
  return {
    x: (point.x - camera.viewportX) * camera.scale,
    y: (point.y - camera.viewportY) * camera.scale,
  };
}

/** Axis-aligned paint bounds; interactive frames retain their full projected quadrilateral. */
export function mapCompositionRectThroughCamera(
  rect: { height: number; width: number; x: number; y: number },
  camera: VideoCompositionCameraState
) {
  const points = rectCorners(rect).map((point) => mapCompositionPointThroughCamera(point, camera));
  if (points.some((point) => !point)) return null;
  const xs = points.map((point) => point!.x),
    ys = points.map((point) => point!.y);
  const x = Math.min(...xs),
    y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

export function mapViewportPointToComposition(
  point: { x: number; y: number },
  camera: VideoCompositionCameraState
) {
  if (
    ![point.x, point.y, camera.scale, camera.viewportX, camera.viewportY].every(Number.isFinite) ||
    camera.scale <= 0
  )
    return null;
  if (camera.spatial) {
    const matrix = motionCameraProjection(camera);
    if (!matrix || !matrix.every(Number.isFinite)) return null;
    const inverse = invertQuickEditProjection(matrix);
    const mapped = inverse && projectQuickEditPoint(inverse, point);
    return mapped && Number.isFinite(mapped.x) && Number.isFinite(mapped.y) ? mapped : null;
  }
  return {
    x: point.x / camera.scale + camera.viewportX,
    y: point.y / camera.scale + camera.viewportY,
  };
}

/** Framing, spatial interpolation and publication use the same final camera state. */
function applyIndependentSpatial(
  params: Parameters<typeof resolveVideoCompositionCamera>[0],
  camera: VideoCompositionCameraState
): VideoCompositionCameraState {
  const regions = resolveActiveSpatialMotionRegions(params.project);
  const project = { ...params.project, motionRegions: regions };
  const time = params.currentTime;
  const pose = (region: VideoProjectMotionRegion, at: number) => {
    const geometry = resolveMotionSourceWindow(
      project,
      region,
      Math.min(at, region.startTime + region.duration - 1e-6)
    );
    const window = geometry?.window;
    const { phase: sourceProgress, duration } = motionKeyPhase(project, region, at);
    const sampled = region.keys && sampleSpatialFocusKeys(region.keys, sourceProgress, duration);
    let authored = region;
    if (sampled) {
      const { depthOfField: _depth, spatialMotion: _legacy, ...base } = region;
      authored = {
        ...base,
        perspective: sampled.perspective,
        ...(sampled.depthOfField ? { depthOfField: sampled.depthOfField } : {}),
      };
    }
    const effective = projectCursorSpatialSettings(params.project, authored, at);
    const { spatialMotion: _motion, ...automatic } = effective;
    const target =
      region.cursorComposition && region.cursorComposition.mode !== 'off'
        ? { ...automatic, focusMode: 'CURSOR' as const }
        : effective;
    return cameraSpatialMotionPose(
      {
        ...target,
        ...(sampled?.keepPerspectiveWindow && target.focusMode !== 'CURSOR'
          ? { keepPerspectiveWindow: true }
          : {}),
        ...(window
          ? {
              spatialReference: {
                x: window.x / project.width,
                y: window.y / project.height,
                width: window.width / project.width,
                height: window.height / project.height,
              },
            }
          : {}),
      },
      sourceProgress
    );
  };
  const publish = (
    region: VideoProjectMotionRegion,
    spatial: VideoCompositionCameraState['spatial']
  ) => {
    if (!spatial) return camera;
    const geometry = resolveMotionSourceWindow(project, region, time);
    return {
      ...camera,
      ...(geometry
        ? { sourceClipId: geometry.clipId, regionId: camera.regionId ?? region.id }
        : {}),
      spatial: {
        ...spatial,
        ...(geometry?.planeTransform ? { planeTransform: geometry.planeTransform } : {}),
      },
    };
  };
  for (const region of regions) {
    const source = resolveMotionConnectionSource(project, region);
    if (source && time >= source.startTime + source.duration && time < region.startTime) {
      const progress = motionConnectionProgress(
        region,
        (time - source.startTime - source.duration) /
          (region.startTime - source.startTime - source.duration)
      );
      const spatial = evaluateMotionSpatial(
        project,
        pose(source, source.startTime + source.duration),
        pose(region, region.startTime),
        progress
      );
      if (region.sourceBinding?.coordinateSpace === 'source-window') {
        const clip = resolveMotionConnectionVideo(project, source, region, time);
        if (!clip) continue;
        return publish(
          { ...region, sourceBinding: { ...region.sourceBinding, clipId: clip.id } },
          spatial
        );
      }
      return publish(region, spatial);
    }
    if (time < region.startTime || time >= region.startTime + region.duration) continue;
    const edges = resolveMotionConnectionEdges(project, region);
    const progress = resolveMotionProgress(
      project,
      region,
      time,
      edges.connectedIn,
      edges.connectedOut
    );
    const spatial = evaluateMotionSpatial(project, null, pose(region, time), progress);
    return publish(region, spatial);
  }
  return camera;
}
