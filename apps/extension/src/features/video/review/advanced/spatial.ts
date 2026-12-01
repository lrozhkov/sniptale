import { resolveCameraFollowPolicy } from '../../project/camera/cursor-policy';
import {
  createCursorActivationPlan,
  evaluateCursorActivation,
} from '../../composition/motion/cursor-orientation';
import {
  hasReviewCursorContextObservations,
  reviewCursorSpatialSettings,
} from './cursor-focus-path';
import {
  evaluateQuickEditFocusPhase,
  evaluateQuickEditSpatialKeyAtPhase,
  type QuickEditSpatialFocusKey,
} from './focus-keyframes';
import { quickEditFocusType, resolveQuickEditFocusLink } from './focus-layout';
import type { QuickEditCameraTransform, QuickEditZoomRegion } from './types';
import {
  cameraSpatialMotionPose,
  hasCameraPerspective as hasQuickEditPerspective,
  hasCursorComposition,
  interpolateCameraSpatial as interpolateQuickEditSpatial,
} from '../../project/motion/spatial';

const has3dCursorContext = (region: QuickEditZoomRegion): boolean =>
  region.effect === '3d' &&
  hasReviewCursorContextObservations(region.cursorFocus, region.start, region.end);

const hasEligibleCursorContext = (region: QuickEditZoomRegion): boolean =>
  region.effect === '3d' ? has3dCursorContext(region) : Boolean(region.cursorFocus);

const eligibleCursorAmount = (region: QuickEditZoomRegion): number | undefined =>
  region.cursorComposition !== undefined &&
  hasCursorComposition(region.cursorComposition) &&
  hasEligibleCursorContext(region)
    ? region.cursorComposition.amount
    : undefined;

const hasActiveCursorComposition = (region: QuickEditZoomRegion): boolean =>
  eligibleCursorAmount(region) !== undefined;

const hasEffectivePerspective = (
  region: QuickEditZoomRegion | null | undefined,
  cursor: boolean
): boolean =>
  cursor ? Boolean(region?.perspective?.enabled) : hasQuickEditPerspective(region?.perspective);

function resolveSpatialCursorActivation(region: QuickEditZoomRegion): {
  active: boolean;
  amount?: number;
} {
  const amount = eligibleCursorAmount(region);
  return amount === undefined ? { active: false } : { active: true, amount };
}

export interface ResolvedQuickEditSpatialPose {
  region: QuickEditZoomRegion;
  cursorActive: boolean;
  perspectiveWeight: number;
}

/** Resolves effective 3D pose and coherent perspective contribution for one frame time. */
export function resolveQuickEditSpatialPose(
  region: QuickEditZoomRegion,
  timelineTime: number,
  fixedPhase?: number
): ResolvedQuickEditSpatialPose {
  let cursorActive = false;
  let perspectiveWeight = 0;
  const project = (endpoint: QuickEditZoomRegion, keepPerspectiveWindow = false) => {
    const endpointCursor = hasActiveCursorComposition(endpoint);
    cursorActive = endpointCursor;
    const evaluated = reviewCursorSpatialSettings(endpoint, timelineTime);
    const manualSpan = !endpointCursor && keepPerspectiveWindow && evaluated.perspective?.enabled;
    if (hasEffectivePerspective(evaluated, endpointCursor) || manualSpan) perspectiveWeight = 1;
    return evaluated;
  };
  if (region.effect === '3d' && region.keys?.length) {
    const phase = fixedPhase ?? evaluateQuickEditFocusPhase(region, timelineTime);
    const { keys: _keys, ...evaluated } = evaluateQuickEditSpatialKeyAtPhase(
      region,
      phase,
      project
    );
    return { region: evaluated, cursorActive, perspectiveWeight };
  }
  const base =
    region.effect === '3d' && region.spatialMotion?.enabled
      ? cameraSpatialMotionPose(
          region,
          fixedPhase ?? evaluateQuickEditFocusPhase(region, timelineTime)
        )
      : region;
  const evaluated = project(base);
  return {
    region: evaluated,
    cursorActive,
    perspectiveWeight,
  };
}

/** Admit the renderer for effective zoom settings, including disposable cursor composition. */
export function quickEditRegionNeedsSpatialRenderer(region: QuickEditZoomRegion): boolean {
  if (region.dormant || (quickEditFocusType(region) !== 'zoom' && region.effect !== '3d'))
    return false;
  if (region.effect === '3d') {
    if (
      has3dCursorContext(region) &&
      region.cursorComposition &&
      region.cursorComposition.mode !== 'off'
    ) {
      return hasCursorComposition(region.cursorComposition);
    }
    const spatialKeys = region.keys?.filter(
      (key): key is QuickEditSpatialFocusKey => key.family === '3d'
    );
    if (spatialKeys?.length) {
      return spatialKeys.some(
        (key) => hasQuickEditPerspective(key.perspective) || key.depthOfField?.enabled === true
      );
    }
    if (region.spatialMotion?.enabled && hasQuickEditPerspective(region.spatialMotion.end)) {
      return true;
    }
    return hasQuickEditPerspective(region.perspective) || region.depthOfField?.enabled === true;
  }
  if (region.cursorFocus && region.cursorComposition) {
    return hasCursorComposition(region.cursorComposition);
  }
  return hasQuickEditPerspective(region.perspective) || region.depthOfField?.enabled === true;
}

/** Fixed-background spans use the complete projected topology, including ordinary linked zooms. */
export function quickEditSpatialSpan(
  regions: readonly QuickEditZoomRegion[],
  time: number
): boolean {
  const active = regions
    .filter((r) => !r.dormant && quickEditFocusType(r) === 'zoom')
    .toSorted((a, b) => a.start - b.start);
  let start = 0;
  while (start < active.length) {
    let end = start;
    while (end + 1 < active.length) {
      const current = active[end]!,
        next = active[end + 1]!;
      const linked = resolveQuickEditFocusLink(regions, current.id)?.target.id === next.id;
      if (!linked && current.end !== next.start) break;
      end++;
    }
    if (
      time >= active[start]!.start &&
      time < active[end]!.end &&
      active
        .slice(start, end + 1)
        .some((r) =>
          r.cursorFocus && r.cursorComposition
            ? hasCursorComposition(r.cursorComposition)
            : hasQuickEditPerspective(r.perspective)
        )
    )
      return true;
    start = end + 1;
  }
  return false;
}

/** Target authoring deliberately bypasses enter/exit without altering saved timing. */
export function quickEditSpatialTargetCamera(
  region: QuickEditZoomRegion,
  timelineTime = region.start,
  fixedPhase?: number
): QuickEditCameraTransform {
  if (region.dormant || (quickEditFocusType(region) !== 'zoom' && region.effect !== '3d'))
    return region.transform;
  const resolved = resolveQuickEditSpatialPose(region, timelineTime, fixedPhase);
  const hasPerspective = resolved.perspectiveWeight > 0;
  if (!hasPerspective && !resolved.region.depthOfField?.enabled) return resolved.region.transform;
  return {
    ...resolved.region.transform,
    spatial: {
      ...interpolateQuickEditSpatial(null, resolved.region, 1, {
        from: false,
        to: resolved.cursorActive,
      }),
      windowMotion: resolved.perspectiveWeight,
      lockBackground: hasPerspective,
    },
  };
}

/** Spatial activation and endpoint clocks use the same effective settings as the renderer. */
export function applyReviewCameraSpatial(
  regions: readonly QuickEditZoomRegion[],
  timelineTime: number,
  sample: {
    from: QuickEditZoomRegion | null;
    to: QuickEditZoomRegion;
    progress: number;
    phase: string;
  },
  camera: QuickEditCameraTransform
): QuickEditCameraTransform {
  const fromResolved = sample.from
    ? resolveQuickEditSpatialPose(
        sample.from,
        sample.phase === 'link' ? sample.from.end : timelineTime,
        sample.phase === 'link' ? 1 : undefined
      )
    : null;
  const toResolved = resolveQuickEditSpatialPose(
    sample.to,
    sample.phase === 'link' ? sample.to.start : timelineTime,
    sample.phase === 'link' ? 0 : undefined
  );
  const spatialFrom = fromResolved?.region ?? null;
  const spatialTo = toResolved.region;
  const fromCursor = fromResolved?.cursorActive ?? false;
  const toCursor = toResolved.cursorActive;
  const toActivation = resolveSpatialCursorActivation(sample.to);
  const lockBackground =
    (sample.to.effect === '3d' &&
      (hasQuickEditPerspective(spatialFrom?.perspective) ||
        hasQuickEditPerspective(spatialTo.perspective) ||
        (!fromCursor && (fromResolved?.perspectiveWeight ?? 0) > 0) ||
        (!toCursor && toResolved.perspectiveWeight > 0))) ||
    quickEditSpatialSpan(regions, timelineTime);
  if (lockBackground || spatialFrom?.depthOfField?.enabled || spatialTo.depthOfField?.enabled) {
    const activationProgress =
      sample.phase !== 'link' && toActivation.active
        ? evaluateCursorActivation(
            createCursorActivationPlan({
              start: sample.to.start,
              end: sample.to.end,
              enterDuration: sample.to.enter.duration,
              exitDuration: sample.to.exit.duration,
              amount: toActivation.amount,
              movementDuration: (sample.to.cursorFocus?.policy ?? resolveCameraFollowPolicy({}))
                .settings.transitionDuration,
              connectedIn: regions.some(
                (item) => resolveQuickEditFocusLink(regions, item.id)?.target.id === sample.to.id
              ),
              connectedOut: !!resolveQuickEditFocusLink(regions, sample.to.id),
            }),
            timelineTime
          )
        : undefined;
    const spatialT = Math.max(0, Math.min(1, activationProgress ?? sample.progress));
    const windowMotion =
      (fromResolved?.perspectiveWeight ?? 0) * (1 - spatialT) +
      toResolved.perspectiveWeight * spatialT;
    return {
      ...camera,
      spatial: {
        ...interpolateQuickEditSpatial(spatialFrom, spatialTo, sample.progress, {
          from: fromCursor,
          to: toCursor,
          ...(activationProgress === undefined ? {} : { progress: activationProgress }),
        }),
        windowMotion,
        lockBackground,
      },
    };
  }
  return camera;
}
