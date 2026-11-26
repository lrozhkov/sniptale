import { resolveCameraFollowPolicy } from '../../project/camera/cursor-policy';
import {
  createCursorActivationPlan,
  evaluateCursorActivation,
} from '../../composition/motion/cursor-orientation';
import { reviewCursorSpatialSettings } from './cursor-focus-path';
import {
  evaluateQuickEditFocusPhase,
  evaluateQuickEditSpatialKeyAtPhase,
  hasExplicitKeyed3dComposition,
} from './focus-keyframes';
import { quickEditFocusType, resolveQuickEditFocusLink } from './focus-layout';
import type { QuickEditCameraTransform, QuickEditZoomRegion } from './types';
import {
  cameraSpatialMotionPose,
  hasCameraPerspective as hasQuickEditPerspective,
  hasCursorComposition,
  interpolateCameraSpatial as interpolateQuickEditSpatial,
} from '../../project/motion/spatial';

const eligibleCursorAmount = (
  region: QuickEditZoomRegion,
  composition: QuickEditZoomRegion['cursorComposition'],
  allowContextlessFixed = false
): number | undefined =>
  composition !== undefined &&
  hasCursorComposition(composition) &&
  (!!region.cursorFocus ||
    (allowContextlessFixed &&
      region.effect === '3d' &&
      (composition.mode === 'left' || composition.mode === 'right')))
    ? composition.amount
    : undefined;

const hasActiveCursorComposition = (
  region: QuickEditZoomRegion,
  allowContextlessFixed = false
): boolean =>
  eligibleCursorAmount(region, region.cursorComposition, allowContextlessFixed) !== undefined;

const hasEffectivePerspective = (
  region: QuickEditZoomRegion | null | undefined,
  cursor: boolean
): boolean =>
  cursor ? Boolean(region?.perspective?.enabled) : hasQuickEditPerspective(region?.perspective);

function resolveSpatialCursorActivation(region: QuickEditZoomRegion): {
  active: boolean;
  amount?: number;
} {
  if (region.effect === '3d' && region.keys?.length) {
    let maxAmount: number | undefined;
    for (const key of region.keys) {
      if (key.family !== '3d') continue;
      const amount = eligibleCursorAmount(
        region,
        key.cursorComposition ?? region.cursorComposition,
        key.cursorComposition !== undefined
      );
      if (amount === undefined) continue;
      maxAmount = Math.max(maxAmount ?? 0, amount);
    }
    return maxAmount === undefined ? { active: false } : { active: true, amount: maxAmount };
  }
  const amount = eligibleCursorAmount(region, region.cursorComposition);
  return amount === undefined ? { active: false } : { active: true, amount };
}

const hasKeyed3dPerspective = (region: QuickEditZoomRegion): boolean =>
  hasExplicitKeyed3dComposition(region) &&
  Boolean(
    region.keys?.some((key) => {
      if (key.family !== '3d') return false;
      const explicit = key.cursorComposition !== undefined;
      const composition = key.cursorComposition ?? region.cursorComposition;
      if (eligibleCursorAmount(region, composition, explicit) !== undefined) return true;
      if (composition && composition.mode !== 'off' && !hasCursorComposition(composition)) {
        return false;
      }
      return hasQuickEditPerspective(key.perspective);
    })
  );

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
  const project = (
    endpoint: QuickEditZoomRegion,
    weight = 1,
    explicitComposition = false
  ): QuickEditZoomRegion => {
    const endpointCursor = hasActiveCursorComposition(endpoint, explicitComposition);
    if (endpointCursor) cursorActive = true;
    const evaluated = reviewCursorSpatialSettings(
      endpoint,
      timelineTime,
      false,
      explicitComposition
    );
    if (hasEffectivePerspective(evaluated, endpointCursor)) {
      perspectiveWeight += weight;
    }
    return evaluated;
  };
  if (region.effect === '3d' && region.keys?.length) {
    const phase = fixedPhase ?? evaluateQuickEditFocusPhase(region, timelineTime);
    const { keys: _keys, ...evaluated } = evaluateQuickEditSpatialKeyAtPhase(
      region,
      phase,
      project
    );
    return {
      region: evaluated,
      cursorActive,
      perspectiveWeight: Math.max(0, Math.min(1, perspectiveWeight)),
    };
  }
  const base =
    region.effect === '3d' && region.spatialMotion?.enabled
      ? cameraSpatialMotionPose(
          region,
          fixedPhase ?? evaluateQuickEditFocusPhase(region, timelineTime)
        )
      : region;
  const evaluated = project(base, 1, false);
  return {
    region: evaluated,
    cursorActive,
    perspectiveWeight: Math.max(0, Math.min(1, perspectiveWeight)),
  };
}

/** Admit the renderer for effective zoom settings, including disposable cursor composition. */
export function quickEditRegionNeedsSpatialRenderer(region: QuickEditZoomRegion): boolean {
  if (region.dormant || (quickEditFocusType(region) !== 'zoom' && region.effect !== '3d'))
    return false;
  if (
    region.effect === '3d' &&
    region.spatialMotion?.enabled &&
    hasQuickEditPerspective(region.spatialMotion.end)
  )
    return true;
  if (
    region.effect === '3d' &&
    region.keys?.some((key) => {
      if (key.family !== '3d') return false;
      const explicit = key.cursorComposition !== undefined;
      const composition = key.cursorComposition ?? region.cursorComposition;
      if (
        composition &&
        composition.mode !== 'off' &&
        (region.cursorFocus ||
          (explicit && (composition.mode === 'left' || composition.mode === 'right')))
      )
        return hasCursorComposition(composition);
      return hasQuickEditPerspective(key.perspective) || key.depthOfField?.enabled === true;
    })
  )
    return true;
  if (
    region.cursorFocus &&
    region.cursorComposition &&
    (region.effect !== '3d' || region.cursorComposition.mode !== 'off')
  )
    return hasCursorComposition(region.cursorComposition);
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
        (sample.from ? hasKeyed3dPerspective(sample.from) : false) ||
        hasKeyed3dPerspective(sample.to))) ||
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
