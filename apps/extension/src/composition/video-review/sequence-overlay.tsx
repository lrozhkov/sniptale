import { useEffect } from 'react';
import { useReviewToast } from './feedback';
import { sequenceCursorMotions } from '../../workflows/video-review/sequence-cursor';
import { evaluateCursorMotion } from '../../features/video/project/cursor-motion';
import {
  clipCursorWindow,
  cursorRect,
  cursorWindow,
  projectCursorContour,
  visibleCursorPoint,
  type CursorVisibility,
} from './cursor-visibility';
import { translate } from '../../platform/i18n';
import { videoItemOwner } from '../../features/video/review/montage/links';
import { cardSpatial } from '../../features/video/review/montage/carousel';
import {
  quickEditPlaneProjection,
  invertQuickEditProjection,
  multiplyQuickEditProjections as multiply,
  projectQuickEditPoint,
  quickEditProjectionCss,
  type QuickEditHomography,
} from '../../features/video/composition/motion/spatial-geometry';
import {
  cameraContentFrame,
  cameraSilhouette,
  cameraWindowFrame,
} from '../../features/video/project/camera/appearance';
import type { CameraScreenPanel } from '../../features/video/project/camera/split';
import {
  computeQuickEditSceneLayout,
  computeCompositionLayout,
  evaluateQuickEditCameraAtTime,
  sampleQuickEditWindow,
} from '../../features/video/review/advanced/scene';
import type { ReviewAnnotationEffects } from '../../features/video/review/annotation-effects/types';
import { previousInstant } from '../../features/video/review/montage/clock';
import { excludeLayerVisuals } from '../../features/video/review/montage/layer-content';
import { reviewSplitCameraStyle } from '../../workflows/video-review/camera-split-screen';
import type {
  ReviewSequenceExecution,
  SequenceFrame,
} from '../../workflows/video-review/sequence-frames';
import { sequenceFocus } from '../../workflows/video-review/sequence-graphics';
import {
  createReviewAnnotationGeometry,
  projectedRoundedWindow,
  type ReviewAnnotationGeometry,
} from './annotation-effects-geometry';
import {
  ReviewAnnotationOverlay,
  type ReviewAnnotationEditing,
} from './annotation-effects-overlay';
import { ReviewAnnotationTextOverlay } from './annotation-text-overlay';
import { liveLayout } from './live-region-edit';
import { useSequenceExecution } from './use-sequence';

type Layer = SequenceFrame['layers'][number];
type Size = { width: number; height: number };
type Rect = Size & { x: number; y: number };
type Props = {
  binding: ReviewAnnotationEditing;
  geometry: ReviewAnnotationGeometry;
  size: Size;
  splitScreen?: CameraScreenPanel | null | undefined;
};

function affine(sx: number, sy: number, x = 0, y = 0): QuickEditHomography {
  return [sx, 0, x, 0, sy, y, 0, 0, 1];
}

function fit(destination: Size, source: Size) {
  return affine(destination.width / source.width, destination.height / source.height);
}

function projectedClip(matrix: QuickEditHomography, box: Rect) {
  const { x, y, width, height } = box;
  const points = [
    { x, y },
    { x: x + width, y },
    { x: x + width, y: y + height },
    { x, y: y + height },
  ].map((point) => projectQuickEditPoint(matrix, point));
  if (points.some((point) => !point)) return 'inset(100%)';
  return 'polygon(' + points.map((point) => point!.x + 'px ' + point!.y + 'px').join(',') + ')';
}

function cameraClip(box: Size, image: Rect, style: NonNullable<Layer['decoration']>, size: Size) {
  const { appearance, mirrored } = style;
  const left = -image.x / image.width;
  const top = -image.y / image.height;
  if (appearance.shape === 'rounded') {
    const right = 1 - left - box.width / image.width;
    const bottom = 1 - top - box.height / image.height;
    const radius = (Math.min(box.width, box.height) * appearance.roundness) / 200;
    return (
      'inset(' +
      [top, right, bottom, left].map((part) => part * 100 + '%').join(' ') +
      ' round ' +
      (radius * size.width) / image.width +
      'px / ' +
      (radius * size.height) / image.height +
      'px)'
    );
  }
  return (
    'polygon(' +
    cameraSilhouette(box.width, box.height, appearance)
      .map(
        (point) =>
          (left + (mirrored ? box.width - point.x : point.x) / image.width) * 100 +
          '% ' +
          (top + point.y / image.height) * 100 +
          '%'
      )
      .join(',') +
    ')'
  );
}

/** The local plane uses intrinsic pixels for a camera and the panel raster for styled footage. */
function sequenceOverlayPlane(
  execution: ReviewSequenceExecution,
  frame: SequenceFrame,
  layer: Layer,
  outer: ReviewAnnotationGeometry,
  stage: Size
) {
  const context = execution.layerContext;
  if (!context || context.eventsOnly) return;
  const { source, decoration, appearance } = layer;
  const peer =
    decoration &&
    frame.layers.find((item) => item.ownerId === layer.trackId && item.trackId !== layer.trackId);
  const screen = layer.ownerId === layer.trackId ? peer?.placement : layer.placement;
  const camera =
    !layer.element && decoration ? reviewSplitCameraStyle(decoration, screen ?? null) : undefined;
  const framing = layer.element && {
    ...layer.crop,
    fit: layer.element.fit,
    clip: layer.clip.framing,
  };
  const output = execution.canvas;
  const placement = layer.placement;
  const cell = {
    x: placement.x * output.width,
    y: placement.y * output.height,
    width: placement.width * output.width,
    height: placement.height * output.height,
  };
  const panel = framing && decoration ? cameraWindowFrame(cell, decoration.appearance.shape) : cell;
  if (!(panel.width > 0 && panel.height > 0)) return;
  // Camera and video-only transitions render local graphics before fitting the material.
  const raw =
    !!camera ||
    (layer.join?.join.settings.scope === 'video' &&
      !layer.join.left.clip.framing &&
      !layer.join.right.clip.framing);
  const background = sampleQuickEditWindow(appearance.background, frame.time);
  const decorated = raw && (!camera || background.enabled || appearance.windowHeader);
  const fitted =
    decorated && framing
      ? computeCompositionLayout(
          {
            source,
            canvas: panel,
            output: panel,
            background,
            windowHeader: appearance.windowHeader,
            camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
          },
          framing
        ).videoTransform
      : decorated &&
        computeQuickEditSceneLayout({
          source,
          canvas: panel,
          output: panel,
          background,
          windowHeader: appearance.windowHeader,
          camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
        }).videoTransform;
  const mediaBox = fitted
    ? {
        x: panel.x + fitted.x,
        y: panel.y + fitted.y,
        width: fitted.width,
        height: fitted.height,
      }
    : panel;
  const box = camera ? cameraWindowFrame(mediaBox, camera.appearance.shape) : mediaBox;
  if (!(box.width > 0 && box.height > 0)) return;
  const viewport = raw
    ? { width: source.width, height: source.height }
    : {
        width: Math.max(1, Math.round(box.width)),
        height: Math.max(1, Math.round(box.height)),
      };
  const scene = {
    source,
    canvas: viewport,
    output: viewport,
    windowHeader: raw ? undefined : appearance.windowHeader,
    background: raw ? { enabled: false as const } : background,
  };
  const pose = evaluateQuickEditCameraAtTime(
    sequenceFocus(layer, frame.time, context),
    frame.time,
    scene
  );
  const local = createReviewAnnotationGeometry(
    { ...scene, camera: pose },
    raw ? undefined : framing
  );
  if (!local) return;
  const image =
    raw && !framing
      ? cameraContentFrame(
          box.width,
          box.height,
          source.width,
          source.height,
          {
            shape: 'rounded',
            roundness: 0,
            ...camera?.appearance,
            ...layer.crop,
          },
          !camera
        )
      : { x: 0, y: 0, width: box.width, height: box.height };
  const mirrored = framing ? decoration?.mirrored : camera?.mirrored;
  const stageMap = multiply(fit(stage, outer.viewport), outer.contentToViewport);
  const spatial = cardSpatial(layer.card);
  const panelMap = spatial
    ? multiply(stageMap, quickEditPlaneProjection(panel, panel, spatial))
    : stageMap;
  const matrix = multiply(
    panelMap,
    affine(
      ((mirrored ? -1 : 1) * image.width) / viewport.width,
      image.height / viewport.height,
      box.x + (mirrored ? box.width - image.x : image.x),
      box.y + image.y
    )
  );
  // Move the camera projection into the shared layer transform. Content already
  // includes that projection, so keep only its raster-local mapping inside the layer.
  const projection = local.clip.projection;
  const unproject = invertQuickEditProjection(projection);
  const projected = multiply(matrix, projection);
  const inverse = invertQuickEditProjection(projected);
  if (!inverse || !unproject) return;
  const geometry: ReviewAnnotationGeometry = {
    ...local,
    contentToViewport: multiply(unproject, local.contentToViewport),
    viewportToContent: multiply(local.viewportToContent, projection),
    clip: { ...local.clip, projection: affine(1, 1) },
    layer: {
      outer,
      stage: { width: stage.width, height: stage.height },
      matrix: projected,
      inverse,
    },
  };
  const size = {
    width: (image.width * stage.width) / output.width,
    height: (image.height * stage.height) / output.height,
  };
  const clip = layer.placement.clip;
  return {
    geometry,
    box,
    panel,
    opaqueBackground: background.enabled,
    panelMap,
    raw,
    size,
    transform: quickEditProjectionCss(multiply(matrix, fit(viewport, size))),
    cameraTransform: pose.spatial
      ? quickEditProjectionCss(
          multiply(fit(size, viewport), multiply(projection, fit(viewport, size)))
        )
      : undefined,
    mask: camera
      ? cameraClip(box, image, camera, size)
      : framing && decoration
        ? cameraClip(box, image, decoration, size)
        : undefined,
    bounds: clip
      ? projectedClip(stageMap, {
          x: clip.x * output.width,
          y: clip.y * output.height,
          width: clip.width * output.width,
          height: clip.height * output.height,
        })
      : raw && !camera
        ? projectedClip(stageMap, box)
        : undefined,
  };
}

function laneFor(lane: ReviewAnnotationEffects, layer: Layer) {
  if (layer.hiddenLanes?.includes('annotationEffects')) return;
  const ids = new Set(
    layer.bindings
      .filter(
        (item) =>
          item.binding.kind === 'shape' ||
          item.binding.kind === 'effect' ||
          item.binding.kind === 'label'
      )
      .map((item) => item.binding.itemId)
  );
  if (!ids.size) return;
  const has = (item: { id: string }) => ids.has(item.id);
  return {
    enabled: lane.enabled,
    instances: lane.instances.filter(has),
    ...(lane.shapeClips ? { shapeClips: lane.shapeClips.filter(has) } : {}),
    ...(lane.textClips ? { textClips: lane.textClips.filter(has) } : {}),
  };
}

function owns(lane: ReviewAnnotationEffects, id: string | null) {
  if (!id) return false;
  const matches = (item: { id: string }) => item.id === id;
  return (
    lane.instances.some(matches) || lane.textClips?.some(matches) || lane.shapeClips?.some(matches)
  );
}

function planeBinding(
  binding: ReviewAnnotationEditing,
  lane: ReviewAnnotationEffects,
  geometry: ReviewAnnotationGeometry
) {
  const selectedId = owns(lane, binding.selectedId) ? binding.selectedId : null;
  const { liveView, ...rest } = binding;
  return {
    ...rest,
    selectedId,
    editor: { ...binding.editor, previewLane: lane },
    ...(liveView && selectedId
      ? {
          liveView: {
            ...liveView,
            layout: liveLayout(geometry.content, geometry.viewport, geometry.sourceCrop),
          },
        }
      : {}),
  };
}

function layersAt(execution: ReviewSequenceExecution, time: number) {
  const { projection, boundaries } = execution;
  const tick = Math.round(time * 1e6);
  const instant = time === tick / 1e6 ? (boundaries.get(tick) ?? time) : time;
  return projection.frameAt(
    Math.max(
      0,
      instant >= projection.duration && projection.duration
        ? previousInstant(projection.duration)
        : instant
    )
  );
}

function layerCursorWindow(
  plane: NonNullable<ReturnType<typeof sequenceOverlayPlane>>,
  layer: Layer,
  output: Size,
  foreground = false
) {
  const { geometry, box, panel, panelMap, raw } = plane;
  const style = layer.decoration?.appearance;
  const filled = foreground && plane.opaqueBackground && !style;
  let window: CursorVisibility['window'] = filled
    ? projectCursorContour(cursorRect(panel), panelMap)
    : cursorWindow(geometry, geometry.layer!.matrix);
  if (style && style.shape !== 'rounded') {
    const contour = cameraSilhouette(box.width, box.height, style).map((point) => ({
      x: box.x + point.x,
      y: box.y + point.y,
    }));
    window = clipCursorWindow(window, projectCursorContour(contour, panelMap));
  } else if (!filled && (raw || style)) {
    const radius = (Math.min(box.width, box.height) * (style?.roundness ?? 0)) / 200;
    window = clipCursorWindow(window, projectedRoundedWindow(box, radius, panelMap));
  }
  const clip = layer.placement.clip;
  if (!clip) return window;
  const bounds = cursorRect({
    x: clip.x * output.width,
    y: clip.y * output.height,
    width: clip.width * output.width,
    height: clip.height * output.height,
  });
  return clipCursorWindow(window, projectCursorContour(bounds, panelMap));
}

function visibleMotionPlane(
  geometry: ReviewAnnotationGeometry,
  matrix: QuickEditHomography,
  visibility: CursorVisibility,
  point: { x: number; y: number } | undefined,
  owner: string
) {
  const video = { x: 0, y: 0, ...geometry.content };
  const projection = multiply(matrix, geometry.contentToViewport);
  if (!point) return { video, projection, visibility, owner };
  const hotspot = projectQuickEditPoint(projection, {
    x: point.x * video.width,
    y: point.y * video.height,
  });
  if (!hotspot || !visibleCursorPoint(visibility, hotspot)) return null;
  return { video, projection, visibility, owner };
}

export function canvasCursorPlane(
  outer: ReviewAnnotationGeometry,
  stage: Size,
  point: { x: number; y: number },
  owner: string
) {
  const matrix = fit(stage, outer.viewport);
  const visibility = { window: cursorWindow(outer, matrix), covers: [] };
  return visibleMotionPlane(outer, matrix, visibility, point, owner);
}

/** Undefined delegates to canvas motions. Null means the bound cursor is invisible. */
export function sequenceCursorPlane(
  execution: ReviewSequenceExecution,
  id: string,
  outer: ReviewAnnotationGeometry | null,
  stage: Size,
  time: number
) {
  const context = execution.layerContext;
  if (!context) return undefined;
  const itemId = id.replace(/:slice:\d+$/, '');
  const { sequence, projection } = execution;
  if (sequence.unplaced?.some((link) => link.kind === 'cursor' && link.itemId === itemId))
    return null;
  const bound = sequence.tracks.some((track) =>
    [track, ...track.clips].some((entry) =>
      entry.bindings?.some(
        (link) => link.kind === 'cursor' && link.itemId === itemId && link.position === 'layer'
      )
    )
  );
  if (!bound) return undefined;
  const { content, ui } = context;
  if (
    !outer ||
    time < 0 ||
    time >= projection.duration ||
    content?.cursorMotionEnabled === false ||
    (ui && (ui.mode !== 'advanced' || ui.tracks.cursorMotion === false))
  )
    return null;
  const frame = layersAt(execution, time);
  const layer = frame.layers.find((entry) =>
    entry.bindings.some(({ binding }) => binding.kind === 'cursor' && binding.itemId === itemId)
  );
  if (!layer || layer.opacity <= 0 || layer.hiddenLanes?.includes('cursorMotion')) return null;
  const motions = sequenceCursorMotions(layer, frame.time, context);
  const active = evaluateCursorMotion(motions, frame.time);
  if (!active || active.motion.id !== itemId) return null;
  return layerPointPlane(execution, frame, layer, outer, stage, active);
}

export function sequenceClickPlanes(
  execution: ReviewSequenceExecution,
  outer: ReviewAnnotationGeometry,
  stage: Size,
  time: number,
  cues: NonNullable<import('./click-position-overlay').ReviewClickEditing['layerClicks']>
) {
  if (!execution.layerContext || time < 0 || time >= execution.projection.duration) return [];
  const active = cues.filter((cue) => cue.start <= time && time < cue.end);
  if (!active.length) return [];
  const frame = layersAt(execution, time);
  return frame.layers.flatMap((layer) => {
    if (layer.opacity <= 0 || layer.hiddenLanes?.includes('mouse')) return [];
    const local = active.filter((cue) => cue.trackId === layer.eventTrackId);
    if (!local.length) return [];
    const plane = layerPointPlane(execution, frame, layer, outer, stage);
    if (!plane) return [];
    const locked = execution.sequence.tracks.find(
      (track) => track.id === layer.eventTrackId
    )?.locked;
    return [{ ...plane, cues: local, locked }];
  });
}

function layerPointPlane(
  execution: ReviewSequenceExecution,
  frame: SequenceFrame,
  layer: Layer,
  outer: ReviewAnnotationGeometry,
  stage: Size,
  active?: { x: number; y: number }
) {
  if (execution.layerContext?.eventsOnly) {
    const matrix = fit(stage, outer.viewport);
    return visibleMotionPlane(
      outer,
      matrix,
      { window: cursorWindow(outer, matrix), covers: [] },
      active,
      layer.clip.id
    );
  }
  const local = sequenceOverlayPlane(execution, frame, layer, outer, stage);
  if (!local?.geometry.layer) return null;
  const window = clipCursorWindow(
    layerCursorWindow(local, layer, execution.canvas),
    cursorWindow(outer, fit(stage, outer.viewport))
  );
  const covers = frame.layers.slice(frame.layers.indexOf(layer) + 1).flatMap((above) => {
    if (above.opacity < 1) return [];
    const plane = sequenceOverlayPlane(execution, frame, above, outer, stage);
    return plane ? [layerCursorWindow(plane, above, execution.canvas, true)] : [];
  });
  return visibleMotionPlane(
    local.geometry,
    local.geometry.layer.matrix,
    { window, covers },
    active,
    layer.clip.id
  );
}

/** Resolve both planes against the same result frame in output pixels. */
export function graphicPlane(
  execution: ReviewSequenceExecution,
  time: number,
  outer: ReviewAnnotationGeometry,
  track: string | null
) {
  if (track === null) return outer;
  const frame = layersAt(execution, time);
  const layer = frame.layers.find((item) => item.trackId === track);
  if (!layer || layer.hiddenLanes?.includes('annotationEffects')) return;
  if (!execution.layerContext || execution.layerContext.eventsOnly) return outer;
  return sequenceOverlayPlane(execution, frame, layer, outer, outer.viewport)?.geometry;
}

export function selectedSequenceGeometry(
  execution: ReviewSequenceExecution | undefined,
  binding: ReviewAnnotationEditing | undefined,
  outer: ReviewAnnotationGeometry | null,
  stage: Size,
  time: number
) {
  if (
    !execution?.layerContext ||
    execution.layerContext.eventsOnly ||
    !outer ||
    !binding?.selectedId
  )
    return outer;
  const frame = layersAt(execution, time);
  const layer = frame.layers.find((entry) =>
    entry.bindings.some((link) => link.binding.itemId === binding.selectedId)
  );
  if (!layer) return outer;
  return sequenceOverlayPlane(execution, frame, layer, outer, stage)?.geometry ?? null;
}

function Tools(props: Props) {
  return (
    <>
      <ReviewAnnotationOverlay {...props} />
      <ReviewAnnotationTextOverlay {...props} controlsOnly />
    </>
  );
}

/** Retain one editor and one gesture owner. Only hit testing is partitioned by visible layer. */
export function ReviewSequenceOverlay({ time, ...props }: Props & { time: number }) {
  const execution = useSequenceExecution();
  const { binding, geometry, size } = props;
  const lane = binding.editor.previewLane;
  if (!execution?.layerContext || execution.layerContext.eventsOnly || !lane)
    return <Tools {...props} />;
  const frame = layersAt(execution, time);
  const canvas = excludeLayerVisuals(
    { zoomRegions: [], annotationEffects: { lane } },
    execution.sequence
  ).annotationEffects.lane;
  const selected = binding.selectedId;
  const shape = lane.shapeClips?.find((item) => item.id === selected);
  const title = lane.textClips?.find((item) => item.id === selected);
  const graphic = shape ?? title ?? lane.instances.find((item) => item.id === selected);
  const owner =
    graphic?.enabled &&
    lane.enabled &&
    !owns(canvas, graphic.id) &&
    graphic.start <= time &&
    time < graphic.end
      ? videoItemOwner(execution.sequence, shape ? 'shape' : title ? 'label' : 'effect', graphic.id)
      : undefined;
  return (
    <>
      {frame.layers.map((layer) => {
        const local = laneFor(lane, layer);
        if (!local) return null;
        const plane = sequenceOverlayPlane(execution, frame, layer, geometry, size);
        if (!plane) return null;
        return (
          <div
            key={layer.trackId}
            data-review-annotation-layer={layer.trackId}
            className="pointer-events-none absolute inset-0"
            style={{ clipPath: plane.bounds }}
          >
            <div
              className="absolute left-0 top-0 overflow-hidden"
              style={{
                ...plane.size,
                transformOrigin: '0 0',
                transform: plane.transform,
                clipPath: plane.mask,
              }}
            >
              <div
                className="absolute inset-0 overflow-hidden"
                style={{ transformOrigin: '0 0', transform: plane.cameraTransform }}
              >
                <Tools
                  binding={planeBinding(binding, local, plane.geometry)}
                  geometry={plane.geometry}
                  size={plane.size}
                />
              </div>
            </div>
          </div>
        );
      })}
      <Tools {...props} binding={planeBinding(binding, canvas, geometry)} />
      {owner && !frame.layers.some((layer) => layer.trackId === owner) && (
        <GraphicWithoutVideo key={selected} />
      )}
    </>
  );
}

function GraphicWithoutVideo() {
  const toast = useReviewToast();
  useEffect(() => {
    toast('info', translate('gallery.videoReview.graphicWithoutVideo'));
  }, [toast]);
  return null;
}
