import type {
  GpuPreviewGroup,
  GpuPreviewLayer,
} from '../../features/video/composition/canvas/gpu-preview';
import type { QuickEditHomography } from '../../features/video/composition/motion/spatial-geometry';
import {
  evaluateSceneBackgroundMotion,
  sceneBackgroundDriftRect,
} from '../../features/video/project/scene/background-motion';
import { projectCursorArtwork } from '../../features/video/project/cursor-motion/paint';
import {
  hasActiveReviewRecordedCursorOverlay,
  resolveReviewCursorFrame,
} from '../../features/video/review/advanced/cursor-appearance';
import { quickEditMotionBlurKeyRanges } from '../../features/video/review/advanced/motion-blur';
import { resolveQuickEditFocusLink } from '../../features/video/review/advanced/focus-layout';
import { fitQuickEditZoomTransitions } from '../../features/video/review/advanced/zoom';
import { evaluateQuickEditBorderShapesAtTime } from '../../features/video/review/advanced/border';
import { computeQuickEditSourceWindowTransform } from '../../features/video/review/advanced/scene';
import { GPU_PREVIEW_LIMITS } from '../../features/video/composition/canvas/gpu-preview-plan';
import { setGpuPreviewBorder } from '../../features/video/composition/canvas/gpu-preview-border';
import { reviewGpuSourcePlane } from './gpu-preview-geometry';
import { reviewGpuContentLayers, reviewGpuDimSpotlightLayers } from './gpu-preview-layers';
import {
  reviewGpuBackgroundInverse,
  reviewGpuBackgroundWaveGroup,
  reviewGpuBackgroundWaveSampling,
  reviewGpuStaticBackgroundDrift,
  reviewGpuStaticBackgroundWave,
  reviewGpuVideoFiltering,
  uniformBackgroundEdges,
  type buildReviewGpuScene,
} from './gpu-preview-scene';
import type { PreviewScene } from './preview-scene';

type Frame = Parameters<typeof buildReviewGpuScene>[0];
const identity: QuickEditHomography = [1, 0, 0, 0, 1, 0, 0, 0, 1];

function preparedIntervals(scene: PreviewScene) {
  const dim: { start: number; end: number }[] = [];
  const ranges = quickEditMotionBlurKeyRanges(scene.zoomRegions);
  for (const region of scene.zoomRegions) {
    if (region.dormant || (!region.spotlight && !region.motionBlur)) continue;
    const link = region.linkTo && resolveQuickEditFocusLink(scene.zoomRegions, region.id);
    if (region.spotlight) {
      const intervals = region.spotlight.effect === 'dim' && !link ? dim : ranges;
      intervals.push({ start: region.start, end: link ? link.target.start : region.end });
    }
    const blur = region.motionBlur;
    if (!blur) continue;
    const timed = fitQuickEditZoomTransitions(region, region.end - region.start);
    if (blur.enter?.enabled && blur.enter.strength > 0)
      ranges.push({ start: region.start, end: region.start + timed.enter.duration });
    if (blur.exit?.enabled && blur.exit.strength > 0)
      ranges.push({ start: region.end - timed.exit.duration, end: region.end });
    if (link && blur.link?.enabled && blur.link.strength > 0)
      ranges.push({ start: region.end, end: link.target.start });
  }
  for (const cue of scene.clicks) {
    if (!cue.gesture && cue.settings.effect === 'magnify')
      ranges.push({ start: cue.start, end: cue.end });
  }
  return { needsCanonical: containsTime(ranges), hasDim: containsTime(dim) };
}

function containsTime(ranges: { start: number; end: number }[]) {
  // The maximum end through each start keeps intersecting intervals searchable after a seek.
  ranges.sort((left, right) => left.start - right.start);
  for (let i = 1; i < ranges.length; i++)
    ranges[i]!.end = Math.max(ranges[i]!.end, ranges[i - 1]!.end);
  return (time: number) => {
    let low = 0,
      high = ranges.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (ranges[mid]!.start <= time) low = mid + 1;
      else high = mid;
    }
    return low > 0 && time < ranges[low - 1]!.end;
  };
}

/** Allocate the ordinary window's draw list once per in-flight slot and scene revision. */
export function prepareReviewGpuScene({ scene, dimensions, artwork, header, radius }: Frame) {
  const { needsCanonical, hasDim } = preparedIntervals(scene);
  const drift = reviewGpuStaticBackgroundDrift(scene.background);
  const hasCursor =
    scene.cursorMotions?.some((motion) => motion.enabled) ||
    hasActiveReviewRecordedCursorOverlay(scene.cursorAppearance, scene.recordedCursor);
  const full = { x: 0, y: 0, ...dimensions.canonical };
  const group = (layers: GpuPreviewLayer[]): GpuPreviewGroup => ({
    kind: 'group',
    output: dimensions.backing,
    logical: dimensions.canonical,
    layers,
  });
  const backgroundCache = { key: 'background', revision: artwork.backgroundRevision };
  const wave = artwork.retainedWaveRaster ? reviewGpuStaticBackgroundWave(scene.background) : null;
  const waveGroup =
    wave && artwork.retainedWaveRaster
      ? reviewGpuBackgroundWaveGroup({
          source: artwork.background,
          cache: backgroundCache,
          logical: dimensions.canonical,
          raster: artwork.retainedWaveRaster,
          motion: wave,
          time: 0,
        })
      : undefined;
  const background: GpuPreviewLayer = {
    source: waveGroup ?? artwork.background,
    rect: full,
    inverse: identity,
    ...(waveGroup ? {} : { cache: backgroundCache }),
    ...(artwork.uniformBackground ? { clampSourceEdges: uniformBackgroundEdges } : {}),
    ...(drift ? { clip: { rect: full, radius: 0, shape: 'hard-rect' as const } } : {}),
  };
  const shadowCache: NonNullable<GpuPreviewLayer['cache']> = {
    key: 'decoration',
    revision: artwork.decorationRevision,
  };
  const shadow: GpuPreviewLayer | null = artwork.decoration && {
    source: artwork.decoration,
    rect: artwork.rect,
    inverse: identity,
    cache: shadowCache,
  };
  const windowClip = { rect: full, radius };
  const titleBar: GpuPreviewLayer | null = header && {
    source: header,
    rect: full,
    inverse: identity,
    clip: windowClip,
    clampSourceEdges: ['bottom'],
    cache: { key: 'header', revision: header },
  };
  const video: GpuPreviewLayer = {
    source: artwork.background,
    rect: full,
    inverse: identity,
    clip: windowClip,
  };
  const window = group([...(shadow ? [shadow] : []), ...(titleBar ? [titleBar] : []), video]);
  const layers: GpuPreviewLayer[] = [background, ...window.layers];
  const baseLayerCount = layers.length;
  const foregroundLayers: GpuPreviewLayer[] = [...window.layers];
  const foregroundBaseLayerCount = foregroundLayers.length;
  const cursor: GpuPreviewLayer = {
    source: artwork.background,
    rect: full,
    inverse: identity,
    clip: windowClip,
  };
  const root = group(layers);
  const foregroundRoot = group(foregroundLayers);
  const borderRegions = scene.zoomRegions.filter((region) => !region.dormant && region.border);
  const borderScale = dimensions.canonical.width / (scene.canvas?.width ?? scene.source.width);
  const borderNodes: GpuPreviewLayer[] = [],
    annotationNodes: GpuPreviewLayer[] = [];
  const bindBackground = (frame: Frame): GpuPreviewLayer => {
    const { scene } = frame;
    const { layout } = frame.geometry;
    background.inverse = reviewGpuBackgroundInverse(layout, scene.background);
    if (drift)
      background.rect = sceneBackgroundDriftRect(
        evaluateSceneBackgroundMotion(drift, frame.geometry.resultTime),
        dimensions.canonical.width,
        dimensions.canonical.height
      );
    backgroundCache.revision = frame.artwork.backgroundRevision;
    if (wave && waveGroup && artwork.retainedWaveRaster)
      waveGroup.layers[0]!.backgroundWave = reviewGpuBackgroundWaveSampling(
        wave,
        frame.geometry.resultTime,
        artwork.retainedWaveRaster.height
      );
    return background;
  };
  return {
    bindBackground,
    async bind(frame: Frame, movingGraphics = false) {
      const { radius, scene } = frame;
      const { layout } = frame.geometry;
      if (layout.spatial || needsCanonical(frame.geometry.resultTime)) return null;
      const omitBackground = frame.omitBackground === true;
      const activeLayers = omitBackground ? foregroundLayers : layers;
      const activeRoot = omitBackground ? foregroundRoot : root;
      const plane = reviewGpuSourcePlane(layout, scene.background);
      const sourceClip = {
        rect: plane.sourceClip,
        radius: (radius * plane.clipScale) / plane.innerScale,
      };
      let next = omitBackground ? foregroundBaseLayerCount : baseLayerCount;
      if (hasCursor) {
        const artwork = projectCursorArtwork(
          resolveReviewCursorFrame({
            cursorMotions: scene.cursorMotions,
            cursorAppearance: scene.cursorAppearance,
            recordedFacts: scene.recordedCursor,
            sourceTime: frame.sourceTime,
            resultTime: frame.geometry.resultTime,
          }),
          plane.video,
          scene.source.height
        );
        if (artwork) {
          cursor.source = artwork.canvas;
          cursor.rect = artwork.rect;
          cursor.cache = { key: 'authored-cursor', revision: artwork.canvas };
          activeLayers[next++] = cursor;
        }
      }
      if (!frame.omitSpotlights && hasDim(frame.geometry.resultTime)) {
        const dim = reviewGpuDimSpotlightLayers({
          scene,
          dimensions,
          geometry: frame.geometry,
          projection: identity,
          primitives: frame.primitives,
        });
        if (!dim) return null;
        for (const layer of dim) activeLayers[next++] = layer;
      }
      if (borderRegions.length) {
        const shapes = evaluateQuickEditBorderShapesAtTime({
          regions: borderRegions,
          time: frame.geometry.resultTime,
          output: dimensions.canonical,
          video: computeQuickEditSourceWindowTransform(frame.base),
          scale: borderScale,
        });
        if (shapes.length + next > GPU_PREVIEW_LIMITS.layersPerPass) return null;
        let index = 0;
        for (const shape of shapes) {
          if (
            shape.opacity <= 0 ||
            shape.end <= shape.start ||
            shape.bounds.width <= 0 ||
            shape.bounds.height <= 0
          )
            continue;
          // Small native round caps have different coverage from an analytic circle.
          if (shape.style === 'dotted') return null;
          const ink = frame.primitives.material(
            'preview-gpu-border-ink:' + shape.color,
            shape.color,
            { width: 1, height: 1 },
            (ctx) => {
              ctx.fillStyle = shape.color;
              ctx.fillRect(0, 0, 1, 1);
            }
          );
          const layer = (borderNodes[index++] ??= {
            source: ink.source,
            rect: full,
            inverse: identity,
          });
          layer.source = ink.source;
          if (ink.revision)
            layer.cache = { key: 'border-ink:' + shape.color, revision: ink.revision };
          else delete layer.cache;
          layer.inverse = frame.geometry.inverse;
          layer.clip = sourceClip;
          setGpuPreviewBorder(layer, shape, { rect: frame.base.windowRect, radius });
          activeLayers[next++] = layer;
        }
      }
      windowClip.rect = plane.clip;
      windowClip.radius = radius * plane.clipScale;
      if (!omitBackground) bindBackground(frame);
      if (shadow && frame.artwork.decoration) {
        shadow.source = frame.artwork.decoration;
        shadow.rect = plane.shadowRect(frame.artwork.rect);
        shadowCache.revision = frame.artwork.decorationRevision;
        if (frame.artwork.sharedDecoration) shadowCache.deviceShared = true;
        else delete shadowCache.deviceShared;
      }
      if (titleBar) titleBar.rect = plane.header;
      video.source = frame.source;
      video.rect = plane.video;
      Object.assign(video, reviewGpuVideoFiltering(frame));
      if (frame.orientation) video.orientation = frame.orientation;
      else delete video.orientation;
      const lane = scene.annotationEffects?.lane;
      if (
        frame.annotations ||
        (lane?.enabled && (lane.textClips?.length || lane.shapeClips?.length)) ||
        scene.clicks.length ||
        scene.comments.length
      ) {
        const overlays = await reviewGpuContentLayers({
          scene,
          dimensions,
          ...(frame.annotationDimensions
            ? { annotationDimensions: frame.annotationDimensions }
            : {}),
          base: frame.base,
          geometry: frame.geometry,
          sourceTime: frame.sourceTime,
          annotationTextTime: frame.resultTime,
          includeAnnotationText: !frame.omitAnnotationText,
          preparedWindow: true,
          movingGraphics,
          fps: frame.fps ?? 30,
          original: window,
          picture: video,
          primitives: frame.primitives,
          annotations: frame.annotations ?? null,
          admit: frame.admit ?? (() => {}),
          ...(frame.retainAnnotationBatch
            ? { retainAnnotationBatch: frame.retainAnnotationBatch }
            : {}),
          signal: frame.signal,
          sourceClip,
        });
        let index = 0;
        // A sandbox package supplies a freshly admitted source at its sampled time.
        // Its placement node belongs to this slot throughout playback.
        for (const batch of [overlays.contentLayers, overlays.viewportLayers]) {
          for (const overlay of batch) {
            if (
              overlay.blend ||
              overlay.alphaMask ||
              overlay.opacity !== undefined ||
              overlay.imageFilters ||
              overlay.orientation
            ) {
              activeLayers[next++] = overlay;
              continue;
            }
            const node = (annotationNodes[index] ??= {
              source: overlay.source,
              rect: full,
              inverse: identity,
            });
            node.source = overlay.source;
            node.rect = overlay.rect;
            node.inverse = overlay.inverse;
            if (overlay.cache) node.cache = overlay.cache;
            else delete node.cache;
            if (overlay.clip) node.clip = overlay.clip;
            else delete node.clip;
            activeLayers[next++] = node;
            index++;
          }
        }
        annotationNodes.length = index;
      }
      activeLayers.length = next;
      if (next > GPU_PREVIEW_LIMITS.layersPerPass) {
        // The leading draws have the same transparent destination in an isolated pass.
        // Keep authored order even when combining many borders and local feedback sprites.
        const limit = GPU_PREVIEW_LIMITS.layersPerPass;
        let draws = activeLayers;
        while (draws.length > limit) {
          draws = [
            { source: group(draws.slice(0, limit)), rect: full, inverse: identity },
            ...draws.slice(limit),
          ];
        }
        return group(draws);
      }
      return activeRoot;
    },
    releaseFrame() {
      // The slot outlives the source lease. Keep only session-owned artwork between submissions.
      video.source = artwork.background;
      delete video.imageFilters;
      delete video.clampSourceEdges;
      for (let i = baseLayerCount; i < layers.length; i++) {
        layers[i]!.source = artwork.background;
        delete layers[i]!.cache;
      }
      for (let i = foregroundBaseLayerCount; i < foregroundLayers.length; i++) {
        foregroundLayers[i]!.source = artwork.background;
        delete foregroundLayers[i]!.cache;
      }
    },
  };
}
