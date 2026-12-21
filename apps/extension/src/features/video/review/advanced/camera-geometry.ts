import { resolveReviewCursorOrientation, reviewCursorSpatialSettings } from './cursor-focus-path';
import { evaluateCursorOrientation } from '../../composition/motion/cursor-orientation';
import { resolveCameraWindowWeight } from '../../project/motion/spatial';
import {
  createWindowCameraGeometry,
  createWindowCameraLinkGeometry,
  planWindowCameraGap,
} from '../../composition/motion/window-camera-geometry';
import type { proveCameraPlan } from '../../composition/motion/camera-plan-proof';
import type { ResolvedCameraFollowPolicy } from '../../project/camera/cursor-policy';
import type { WorkingZoneCameraGeometry } from '../../composition/motion/follow-cursor';
import { fitQuickEditZoomTransitions } from './zoom';
import { resolveQuickEditFocusLink } from './focus-layout';
import { quickEditSpatialSpan } from './spatial';
import { hasCameraPerspective as hasQuickEditPerspective } from '../../project/motion/spatial';
import type {
  QuickEditBackgroundSettings,
  QuickEditZoomRegion,
  QuickEditCameraTransform,
} from './types';
import type { QuickEditRect, QuickEditCameraSceneInput } from './types';

/** Bind real static layout and authored nominal phases to the pure working-zone planner. */
export function createReviewWorkingZoneCameraGeometry(input: {
  output: { width: number; height: number };
  window: QuickEditRect;
  video: QuickEditRect;
  cornerRadius: number;
  background: QuickEditBackgroundSettings;
  region: QuickEditZoomRegion;
  topology: readonly QuickEditZoomRegion[];
  policy: ResolvedCameraFollowPolicy;
}): WorkingZoneCameraGeometry {
  const region = fitQuickEditZoomTransitions(input.region, input.region.end - input.region.start);
  const linkedPrevious = input.topology.some(
    (item) =>
      item.linkTo === region.id &&
      resolveQuickEditFocusLink(input.topology, item.id)?.target.id === region.id
  );
  const linkedNext =
    !!region.linkTo && resolveQuickEditFocusLink(input.topology, region.id) !== null;
  const lockBackground = quickEditSpatialSpan(input.topology, (region.start + region.end) / 2);
  const follows =
    input.background.enabled && input.background.zoomBehavior === 'follow-video' && !lockBackground;
  const windowWeight = resolveCameraWindowWeight(
    input.background.zoomBehavior,
    follows,
    hasQuickEditPerspective(reviewCursorSpatialSettings(region, region.start, true).perspective) ||
      resolveReviewCursorOrientation(region) !== undefined
  );
  return createWindowCameraGeometry({
    output: input.output,
    window: input.window,
    video: input.video,
    cornerRadius: input.cornerRadius,
    policy: input.policy,
    region: reviewCursorSpatialSettings(region, region.start, true),
    ...(resolveReviewCursorOrientation(region)
      ? { orientationPlan: resolveReviewCursorOrientation(region)! }
      : {}),
    windowWeight,
    connectedIn: linkedPrevious,
    connectedOut: linkedNext,
  });
}

/** Bound the renderer's authored link between frozen camera endpoints, including its nominal discontinuities. */
export function createReviewCameraLinkGeometry(input: {
  output: { width: number; height: number };
  window: QuickEditRect;
  video: QuickEditRect;
  cornerRadius: number;
  background: QuickEditBackgroundSettings;
  topology: readonly QuickEditZoomRegion[];
  from: { region: QuickEditZoomRegion; scale: number; pan: { x: number; y: number } };
  to: { region: QuickEditZoomRegion; scale: number; pan: { x: number; y: number } };
  policy: ResolvedCameraFollowPolicy;
}) {
  const start = input.from.region.end,
    end = input.to.region.start;
  const lockBackground = quickEditSpatialSpan(input.topology, (start + end) / 2);
  const follows =
    input.background.enabled && input.background.zoomBehavior === 'follow-video' && !lockBackground;
  const windowWeight = resolveCameraWindowWeight(
    input.background.zoomBehavior,
    follows,
    lockBackground
  );
  return createWindowCameraLinkGeometry({
    output: input.output,
    window: input.window,
    video: input.video,
    cornerRadius: input.cornerRadius,
    windowWeight,
    type: input.from.region.linkEasing ?? 'ease-in-out',
    policy: input.policy,
    from: {
      end: start,
      scale: input.from.scale,
      pan: input.from.pan,
      ...(resolveReviewCursorOrientation(input.from.region)
        ? {
            cursorOffset: evaluateCursorOrientation(
              resolveReviewCursorOrientation(input.from.region),
              start
            ),
          }
        : {}),
      ...(reviewCursorSpatialSettings(input.from.region, start, true).perspective
        ? { perspective: reviewCursorSpatialSettings(input.from.region, start, true).perspective! }
        : {}),
    },
    to: {
      start: end,
      scale: input.to.scale,
      pan: input.to.pan,
      ...(resolveReviewCursorOrientation(input.to.region)
        ? {
            cursorOffset: evaluateCursorOrientation(
              resolveReviewCursorOrientation(input.to.region),
              end
            ),
          }
        : {}),
      ...(reviewCursorSpatialSettings(input.to.region, end, true).perspective
        ? { perspective: reviewCursorSpatialSettings(input.to.region, end, true).perspective! }
        : {}),
    },
  });
}

/** Prove an authored gap from frozen admitted endpoints and native observation runs. */
export function proveReviewCameraGap(input: {
  output: { width: number; height: number };
  layout: { windowRect: QuickEditRect; videoRect: QuickEditRect };
  scene: QuickEditCameraSceneInput;
  regions: readonly QuickEditZoomRegion[];
  source: QuickEditZoomRegion;
  target: QuickEditZoomRegion;
  from: QuickEditCameraTransform;
  to: QuickEditCameraTransform;
  policy: ResolvedCameraFollowPolicy;
  observations: Parameters<typeof proveCameraPlan>[0]['observations'];
}) {
  const { source, target, output, layout, scene, policy, observations } = input;
  const pan = (camera: QuickEditCameraTransform) => ({
    x:
      Math.max(0, Math.min(camera.scale - 1, camera.centerX * camera.scale - 0.5)) *
      layout.windowRect.width,
    y:
      Math.max(0, Math.min(camera.scale - 1, camera.centerY * camera.scale - 0.5)) *
      layout.windowRect.height,
  });
  const toPan = pan(input.to);
  const adapter = createReviewCameraLinkGeometry({
    output,
    window: layout.windowRect,
    video: layout.videoRect,
    cornerRadius: scene.background.enabled
      ? (scene.background.layout.cornerRadius * output.width) /
        (scene.canvas?.width ?? scene.source.width)
      : 0,
    background: scene.background,
    topology: input.regions,
    from: { region: source, scale: input.from.scale, pan: pan(input.from) },
    to: { region: target, scale: input.to.scale, pan: toPan },
    policy,
  });
  return planWindowCameraGap({
    adapter,
    start: source.end,
    end: target.start,
    targetScale: input.to.scale,
    toPan,
    policy,
    observations,
  });
}

/** Select every nominal field that the cached renderer geometry or authored link can read. */
export function reviewCameraNominalDescriptor(region: QuickEditZoomRegion) {
  return {
    id: region.id,
    start: region.start,
    end: region.end,
    transform: region.transform,
    enter: region.enter,
    exit: region.exit,
    linkTo: region.linkTo,
    linkEasing: region.linkEasing,
    perspective: region.perspective,
    cursorComposition: region.cursorComposition,
    dormant: region.dormant,
    spotlight: !!region.spotlight,
    border: !!region.border,
  };
}

/** Frozen endpoint metadata identifies the gap proof without serializing captured observations. */
export function reviewCameraGapSignature(
  input: Pick<
    Parameters<typeof proveReviewCameraGap>[0],
    'source' | 'target' | 'from' | 'to' | 'scene' | 'policy'
  >
) {
  return JSON.stringify({
    source: reviewCameraNominalDescriptor(input.source),
    target: reviewCameraNominalDescriptor(input.target),
    from: input.from,
    to: input.to,
    // Preview callers also carry playback time and pose; these do not change the gap proof.
    input: {
      source: input.scene.source,
      output: input.scene.output,
      canvas: input.scene.canvas,
      background: input.scene.background,
      windowHeader: input.scene.windowHeader,
    },
    policy: input.policy,
  });
}
