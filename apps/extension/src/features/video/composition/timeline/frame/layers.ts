import { projectMotionSourcePhases } from '../../../project/motion/source-binding';
import { resolveMotionSourcePlayback } from '../../../project/motion/source-playback';
import { clearOfLabel } from '../../../project/motion/live-region';
import { getFittedMediaContentFrame } from '../../draw/fitted-media';
import { animationElapsed } from '../../../project/effect-instance/timing';
import { rectangleTransform, nativeRectangleValues } from '../../../project/motion/rectangle';
import type { VideoProjectShapeClip } from '../../../project/types/model';
import { animatedTitleSample, attachedTitle } from '../../../project/text/animated-title';
import { resolveCameraShadowVector } from '../../../project/camera/shadow-direction';
import { VIDEO_PROJECT_ATTACHMENT_GEOMETRY } from '../../../project/types/export';
import type { VideoProjectRenderScope } from '../../../project/export/render-scope';
import { resolveVideoCompositionSpotlights } from './spotlights';
import { resolveEffectSourceClip } from '../../../project/effect-instance/placement';
import { resolveCursorSourcePointMapping } from './cursor';
import { resolveVideoCompositionBorders } from './borders';
import type { VideoCompositionBorderState, VideoCompositionSpotlightState } from '../../types';
import { hasCameraMediaAt, resolveCameraVisualClip } from '../../../project/camera/animation';
import { resolveVideoCompositionActions } from './actions';
import {
  getClipCompositeVisualOpacity,
  isClipActiveAtTime,
  isSubtitleClip,
  isVisualClip,
} from '../../../project/timeline';
import { IDENTITY_TRANSITION_VISUAL_STATE } from '../../../project/transition/presentation.types';
import {
  resolveSubtitleTrackTransform,
  resolveSubtitleClipStyle,
  resolveTextualClipStyle,
} from '../../../project/text/subtitle-track';
import { VideoProjectTrackRole, type VideoProjectClip } from '../../../project/types/index';
import type { EffectRuntimeFramePlan } from '../../effect-runtime/runtime/types';
import type { VideoCompositionVisualLayer, VideoCompositionActionState } from '../../types';
import { createAnnotationVisualLayer } from './annotation-layer';
import {
  createVideoCompositionTimelineIndex,
  type VideoCompositionTimelineIndex,
} from './composition-index';

function createBaseVisualLayer(
  clip: Extract<VideoProjectClip, { transform: VideoProjectClip['transform'] }>,
  project: VideoProjectRenderScope,
  opacity: number,
  zIndex: number
) {
  const transform = isSubtitleClip(clip)
    ? resolveSubtitleTrackTransform(project, resolveSubtitleClipStyle(project, clip))
    : clip.transform;

  return {
    clip,
    clipId: clip.id,
    height: transform.height,
    opacity,
    renderState: IDENTITY_TRANSITION_VISUAL_STATE,
    rotation: transform.rotation,
    width: transform.width,
    x: transform.x,
    y: transform.y,
    zIndex,
  };
}

function createVisualLayer(
  clip: VideoProjectClip,
  currentTime: number,
  project: VideoProjectRenderScope,
  zIndex: number,
  options: {
    includeSubtitles: boolean;
    includeTransparent: boolean;
    actions: readonly VideoCompositionActionState[];
    windowBorders: ReadonlyMap<string, readonly VideoCompositionBorderState[]>;
    windowSpotlights: ReadonlyMap<string, readonly VideoCompositionSpotlightState[]>;
  }
): VideoCompositionVisualLayer | null {
  if (!hasCameraMediaAt(project, clip, currentTime)) return null;
  clip = resolveCameraVisualClip(project, clip, currentTime);
  if (!isVisualClip(clip)) {
    return null;
  }

  if (isSubtitleClip(clip) && !options.includeSubtitles) {
    return null;
  }

  if (clip.type === 'SHAPE' && clip.rectangle) {
    const sampled = sampleNativeRectangle(clip, project, currentTime);
    if (!sampled) return null;
    clip = sampled;
  }
  const opacity = getClipCompositeVisualOpacity(project, clip, currentTime);
  if (opacity <= 0 && !options.includeTransparent) {
    return null;
  }

  const resolvedBaseLayer = createBaseVisualLayer(clip, project, opacity, zIndex);

  switch (clip.type) {
    case 'VIDEO': {
      const camera =
        project.tracks.find((track) => track.id === clip.trackId)?.role ===
        VideoProjectTrackRole.CAMERA;
      const state = resolvedBaseLayer.renderState;
      const direction = camera
        ? resolveCameraShadowVector(
            clip.cameraShadowDirection,
            {
              ...clip.transform,
              x: clip.transform.x + (state?.translateX ?? 0),
              y: clip.transform.y + (state?.translateY ?? 0),
            },
            project
          )
        : undefined;
      return {
        ...(direction ? { cameraShadowVector: direction } : {}),
        ...resolvedBaseLayer,
        clip,
        kind: 'video',
        compositionTime: currentTime,
        ...(options.windowBorders.get(clip.id)?.length
          ? { borders: options.windowBorders.get(clip.id)! }
          : {}),
        ...(options.windowSpotlights.get(clip.id)?.length
          ? { spotlights: options.windowSpotlights.get(clip.id)! }
          : {}),
        actions: options.actions.filter((action) => action.clipId === clip.id),
        ...(project.tracks.find((track) => track.id === clip.trackId)?.role ===
        VideoProjectTrackRole.CAMERA
          ? { trackRole: VideoProjectTrackRole.CAMERA }
          : {}),
      };
    }
    case 'IMAGE':
      return { ...resolvedBaseLayer, clip, kind: 'image' };
    case 'SUBTITLE':
      return createTextVisualLayer(clip, project, resolvedBaseLayer);
    case 'ANNOTATION':
      return createAnnotationVisualLayer(clip, currentTime, project, zIndex);
    case 'TEXT':
    case 'EFFECT': {
      if (clip.type === 'TEXT' && !clip.title)
        return createTextVisualLayer(clip, project, resolvedBaseLayer);
      let sourceAttachment;
      if (clip.attachment?.kind === 'source') {
        const geometryProject = project[VIDEO_PROJECT_ATTACHMENT_GEOMETRY] ?? project;
        const source = resolveEffectSourceClip(geometryProject, clip, currentTime);
        const mapping =
          source && resolveCursorSourcePointMapping(geometryProject, source.id, currentTime);
        const owner =
          source && createVisualLayer(source, currentTime, geometryProject, zIndex, options);
        if (!mapping || owner?.kind !== 'video') return null;
        sourceAttachment = { owner, mapping };
      }
      const base = sourceAttachment
        ? { ...resolvedBaseLayer, sourceAttachment }
        : resolvedBaseLayer;
      if (clip.type === 'EFFECT') return { ...base, clip, kind: 'effect' };
      const plane = sourceAttachment
        ? {
            width: sourceAttachment.mapping.sourceWidth,
            height: sourceAttachment.mapping.sourceHeight,
          }
        : { width: project.width, height: project.height };
      const sample = animatedTitleSample(clip, currentTime, plane);
      if (!sample) return null;
      const { id, style, text, trackId, type } = clip;
      return {
        ...base,
        kind: 'text',
        clip: { id, style, text, trackId, type, titleSample: { ...sample, plane } },
      };
    }
    case 'SHAPE':
      return { ...resolvedBaseLayer, clip, kind: 'shape' };
  }
}

function createTextVisualLayer(
  clip: Extract<VideoProjectClip, { type: 'TEXT' | 'SUBTITLE' }>,
  project: VideoProjectRenderScope,
  baseLayer: ReturnType<typeof createBaseVisualLayer>
): VideoCompositionVisualLayer {
  return {
    ...baseLayer,
    clip: {
      id: clip.id,
      style: resolveTextualClipStyle(project, clip),
      text: clip.text,
      trackId: clip.trackId,
      type: clip.type,
    },
    kind: 'text',
  };
}

export function resolveVideoCompositionVisualLayers(
  project: VideoProjectRenderScope,
  currentTime: number,
  options: {
    includeSubtitles?: boolean;
    timelineIndex?: VideoCompositionTimelineIndex;
    actions?: readonly VideoCompositionActionState[];
    windowBorders?: ReadonlyMap<string, readonly VideoCompositionBorderState[]>;
    windowSpotlights?: ReadonlyMap<string, readonly VideoCompositionSpotlightState[]>;
  } = {}
): VideoCompositionVisualLayer[] {
  const resolvedOptions = {
    includeSubtitles: options.includeSubtitles ?? true,
    includeTransparent: false,
    windowBorders:
      options.windowBorders ?? resolveVideoCompositionBorders(project, currentTime).windows,
    windowSpotlights:
      options.windowSpotlights ?? resolveVideoCompositionSpotlights(project, currentTime).windows,
    actions: options.actions ?? resolveVideoCompositionActions(project, currentTime),
  };
  const timelineIndex = options.timelineIndex ?? createVideoCompositionTimelineIndex(project);
  const visualLayers: VideoCompositionVisualLayer[] = [];
  let hasLive = false;
  let hasBoundedTitles = false;
  let zIndex = 0;

  for (const track of timelineIndex.tracksInRenderOrder) {
    if (!track.visible) {
      continue;
    }

    for (const clip of timelineIndex.clipsByTrackId.get(track.id) ?? []) {
      if (!isClipActiveAtTime(clip, currentTime)) {
        continue;
      }

      const layer = createVisualLayer(clip, currentTime, project, zIndex, resolvedOptions);
      if (layer) {
        if (layer.kind === 'shape' && layer.clip.rectangle?.live) hasLive = true;
        if (
          layer.kind === 'text' &&
          (layer.clip.titleSample?.document.parent || layer.clip.titleSample?.document.clipToBox)
        )
          hasBoundedTitles = true;
        visualLayers.push(layer);
        zIndex += 1;
      }
    }
  }

  if (hasBoundedTitles) resolveTitleParents(visualLayers, project);
  if (!hasLive) return visualLayers;
  const protectedScene =
    visualLayers.some((layer) => {
      if (layer.kind === 'shape') return !layer.clip.rectangle?.live;
      if (
        layer.kind === 'text' &&
        (layer.clip.titleSample?.document.parent || layer.clip.titleSample?.document.clipToBox)
      )
        return false;
      return layer.kind !== 'video';
    }) ||
    resolveVideoCompositionSpotlights(project, currentTime).scene.some(
      (s) => s.spotlight.effect !== 'magnify'
    );
  return visualLayers.filter((layer) => {
    if (layer.kind !== 'shape' || !layer.clip.rectangle?.live) return true;
    if (protectedScene) return false;
    const live = layer.clip.rectangle.live;
    const owners = visualLayers.filter(
      (c) =>
        c.kind === 'video' &&
        c.clip.assetId === live.assetId &&
        (c.clip.sourceInstanceId ?? c.clip.id) === live.sourceInstanceId
    );
    const owner = owners[0];
    if (
      owners.length !== 1 ||
      owner?.kind !== 'video' ||
      owner.spotlights?.some((s) => s.spotlight.effect !== 'magnify')
    )
      return false;
    if (hasBoundedTitles && !clearOfLinkedTitles(project, visualLayers, layer, owner, currentTime))
      return false;
    if (hasBoundedTitles) layer.isolateSample = true;
    layer.sampleOwner = owner;
    return true;
  });
}

/** A camera or its connecting span changes the mapping used to prove label separation. */
function hasSampleMotion(project: VideoProjectRenderScope, time: number) {
  if (!project.motionRegions?.length) return false;
  const playback = resolveMotionSourcePlayback(project, time);
  const at = playback?.time ?? time;
  const regions =
    projectMotionSourcePhases(playback?.geometryProject ?? project).motionRegions ?? [];
  return regions.some((region) => {
    if (at >= region.startTime) return at < region.startTime + region.duration;
    const link = region.incomingConnection;
    if (!link) return false;
    const source = regions.find((candidate) => candidate.id === link.fromRegionId);
    return !source || at >= source.startTime;
  });
}

function clearOfLinkedTitles(
  project: VideoProjectRenderScope,
  layers: VideoCompositionVisualLayer[],
  lift: Extract<VideoCompositionVisualLayer, { kind: 'shape' }>,
  owner: Extract<VideoCompositionVisualLayer, { kind: 'video' }>,
  time: number
) {
  const live = lift.clip.rectangle?.live;
  if (
    !live ||
    owner.rotation ||
    owner.trackRole === 'CAMERA' ||
    owner.clip.sourceStyles?.length ||
    owner.clip.sourceFilters ||
    owner.clip.cameraSplit ||
    project.sceneBackground?.motion ||
    project.transitions?.length ||
    project.compositionJoins?.length ||
    project.effectInstances?.length ||
    hasSampleMotion(project, time) ||
    layers.filter((layer) => layer.kind === 'shape').length !== 1
  )
    return false;
  const mapping = resolveCursorSourcePointMapping(project, owner.clipId, time);
  if (!mapping) return false;
  const video = getFittedMediaContentFrame(mapping);
  const source = { width: mapping.sourceWidth, height: mapping.sourceHeight };
  return layers.every((layer) => {
    if (layer.kind !== 'text') return true;
    const label = layer.clip.titleSample?.document;
    return (
      (label?.clipToBox || label?.parent?.id === lift.clipId) &&
      clearOfLabel(live, label.transform, { plane: project, source, video })
    );
  });
}

function resolveTitleParents(
  layers: VideoCompositionVisualLayer[],
  plane: { width: number; height: number }
) {
  const shapes = new Map<string, VideoCompositionVisualLayer>();
  for (const layer of layers) {
    if (layer.kind === 'shape' && layer.clip.rectangle) shapes.set(layer.clipId, layer);
  }
  let count = 0;
  for (const layer of layers) {
    const sample = layer.kind === 'text' && layer.clip.titleSample;
    if (sample && sample.document.parent) {
      const owner = shapes.get(sample.document.parent.id);
      if (!owner) continue;
      const frame = attachedTitle(
        sample.document,
        {
          x: owner.x / plane.width,
          y: owner.y / plane.height,
          width: owner.width / plane.width,
          height: owner.height / plane.height,
          rotation: owner.rotation,
        },
        plane
      );
      if (!frame) continue;
      sample.document = frame;
      const box = frame.transform;
      layer.x = box.x * plane.width;
      layer.y = box.y * plane.height;
      layer.width = box.width * plane.width;
      layer.height = box.height * plane.height;
      layer.rotation = (box.rotation * 180) / Math.PI;
    }
    layers[count++] = layer;
  }
  layers.length = count;
}

export function resolveVideoCompositionEffectInputLayers(
  project: VideoProjectRenderScope,
  currentTime: number,
  plans: readonly EffectRuntimeFramePlan[],
  options: {
    includeSubtitles?: boolean;
    timelineIndex?: VideoCompositionTimelineIndex;
    actions?: readonly VideoCompositionActionState[];
    windowBorders?: ReadonlyMap<string, readonly VideoCompositionBorderState[]>;
    windowSpotlights?: ReadonlyMap<string, readonly VideoCompositionSpotlightState[]>;
  } = {}
): VideoCompositionVisualLayer[] {
  const requestedClipIds = collectEffectInputClipIds(plans);
  if (requestedClipIds.size === 0) return [];
  const timelineIndex = options.timelineIndex ?? createVideoCompositionTimelineIndex(project);
  const layers: VideoCompositionVisualLayer[] = [];
  const actions = options.actions ?? resolveVideoCompositionActions(project, currentTime);
  const windowBorders =
    options.windowBorders ?? resolveVideoCompositionBorders(project, currentTime).windows;
  const windowSpotlights =
    options.windowSpotlights ?? resolveVideoCompositionSpotlights(project, currentTime).windows;
  let zIndex = 0;
  for (const track of timelineIndex.tracksInRenderOrder) {
    if (!track.visible) continue;
    for (const clip of timelineIndex.clipsByTrackId.get(track.id) ?? []) {
      if (!requestedClipIds.has(clip.id) || !isClipActiveAtTime(clip, currentTime)) continue;
      const layer = createVisualLayer(clip, currentTime, project, zIndex, {
        includeSubtitles: options.includeSubtitles ?? true,
        includeTransparent: true,
        actions,
        windowBorders,
        windowSpotlights,
      });
      if (layer) layers.push(layer);
      zIndex += 1;
    }
  }
  return layers;
}

function collectEffectInputClipIds(plans: readonly EffectRuntimeFramePlan[]): Set<string> {
  const clipIds = new Set<string>();
  for (const plan of plans) {
    if (plan.target.kind === 'clip') clipIds.add(plan.target.clipId);
    if (plan.target.kind === 'track' || plan.target.kind === 'video-group') {
      for (const id of plan.target.clipIds) clipIds.add(id);
    }
    if (plan.target.kind === 'transition') {
      clipIds.add(plan.target.leadingClipId);
      clipIds.add(plan.target.trailingClipId);
    }
  }
  return clipIds;
}

/** Keep the ordinary Native style and transform editable even when a curve is present. */
function sampleNativeRectangle(
  clip: VideoProjectShapeClip,
  plane: { width: number; height: number },
  time: number
): VideoProjectShapeClip | null {
  const motion = clip.rectangle;
  if (!motion) return clip;
  if (!motion.enabled || motion.dormant) return null;
  const elapsed = animationElapsed(clip, time);
  if (elapsed === null) return null;
  if (!motion.keys && !motion.fullFrame) return clip;
  const frame = nativeRectangleValues(clip, plane, elapsed);
  return {
    ...clip,
    ...(motion.live
      ? {
          rectangle: {
            ...motion,
            live: {
              ...motion.live,
              sourceX: frame.sourceX!,
              sourceY: frame.sourceY!,
              sourceWidth: frame.sourceWidth!,
              sourceHeight: frame.sourceHeight!,
              shadow: frame.shadow!,
            },
          },
        }
      : {}),
    transform: rectangleTransform(frame, plane),
    style: {
      ...clip.style,
      ...(clip.shapeType === 'LINE' || clip.shapeType === 'ARROW'
        ? { strokeColor: frame.fill }
        : { fillColor: frame.fill }),
      borderRadius: frame.radius,
    },
  };
}
