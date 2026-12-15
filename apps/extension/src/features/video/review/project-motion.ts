import {
  FOCUS_KEYS_PROJECT_VERSION,
  MOTION_VISIBILITY_PROJECT_VERSION,
} from '../project/types/model';
import { parseQuickEditFocusKeys, motionFocusFamily } from '../project/motion/focus-keyframes';
import { projectReviewFocusGroups, reviewFocusLinkLayout } from './focus-edits';
import type { ReviewTimeSegment } from './timeline';
import { requiresExtendedBorderSchema } from '../project/scene/focus-appearance';
import {
  resolveQuickEditFocusLink,
  resolveQuickEditActiveFocusRegions,
} from './advanced/focus-layout';
import { projectMotionSourceBinding } from '../project/motion/source-binding';
import { getVideoProjectUtilityLanes } from '../project/utility-lanes';
import type {
  VideoProject,
  VideoProjectMotionRegion,
  VideoProjectVideoClip,
} from '../project/types';
import type { QuickEditAdvancedContent, QuickEditZoomRegion } from './advanced/types';

/** Maps authored camera controls onto ordinary video instances without publishing a partial project. */
export function planReviewProjectMotion(
  project: VideoProject,
  content: QuickEditAdvancedContent,
  applied: boolean | 'view' | 'graphics',
  segments?: readonly ReviewTimeSegment[]
): VideoProject | null {
  if (!content.zoom.regions.length) return project;
  if (
    content.zoom.regions.some(
      (region) =>
        region.keys !== undefined &&
        !parseQuickEditFocusKeys(region.keys, motionFocusFamily(region))
    )
  )
    return null;
  if (
    project.version < FOCUS_KEYS_PROJECT_VERSION &&
    content.zoom.regions.some((region) => region.keys || region.overlapPolicy)
  )
    project = { ...project, version: FOCUS_KEYS_PROJECT_VERSION };
  if (project.version < 55 && content.zoom.regions.some((r) => r.effect === '3d'))
    project = { ...project, version: 55 };
  if (content.zoom.regions.some((region) => region.border && region.spotlight)) return null;
  const clips = project.clips.filter(
    (clip): clip is VideoProjectVideoClip =>
      clip.type === 'VIDEO' &&
      project.tracks.some((track) => track.id === clip.trackId && track.isRoot)
  );
  if (!clips.length) return null;
  const authored = content.zoom.regions;
  const active = resolveQuickEditActiveFocusRegions(authored);
  const activeIds = new Set(active.map((item) => item.id));
  const regions: VideoProjectMotionRegion[] = [];
  const groups = new Map<string, VideoProjectMotionRegion[]>();
  const retained =
    segments && authored.some((region) => region.visualAnchor)
      ? new Map(
          projectReviewFocusGroups(authored, segments).map(({ region, slices }) => [
            region.id,
            slices,
          ])
        )
      : undefined;
  for (const region of authored) {
    const slices =
      region.visualAnchor && retained
        ? (retained.get(region.id) ?? projectReviewFocusGroups([region], segments)[0]?.slices ?? [])
        : [region];
    const mapped = slices.flatMap((slice) => mapReviewMotionSlice(project, content, slice, clips));
    if ((region.effect === '3d' || region.keys?.length) && mapped.length > 1) {
      for (const part of mapped) if (part.sourceBinding) part.sourceBinding.linkedEdits = true;
      if (project.version < FOCUS_KEYS_PROJECT_VERSION)
        project = { ...project, version: FOCUS_KEYS_PROJECT_VERSION };
    }
    if (region.visualAnchor)
      for (const part of mapped)
        if (part.sourceBinding)
          part.sourceBinding.animationGroupId = `${project.id}:motion:${region.id}`;
    regions.push(...mapped);
    groups.set(region.id, mapped);
  }
  const layout = retained ? reviewFocusLinkLayout(active, (r) => retained.get(r.id)) : active;
  for (const region of authored) {
    if (!region.linkTo) continue;
    const retainedTarget = authored.find((target) => target.id === region.linkTo);
    const link =
      resolveQuickEditFocusLink(
        activeIds.has(region.id) && activeIds.has(region.linkTo) ? layout : authored,
        region.id,
        { sourceTime: true }
      ) ??
      (retainedTarget && (region.dormant || retainedTarget.dormant)
        ? { source: region, target: retainedTarget }
        : null);
    if (!link) {
      for (const source of groups.get(region.id) ?? []) {
        if (!source.sourceBinding) return null;
        source.sourceBinding = { ...source.sourceBinding, unresolvedLinkTo: region.linkTo };
      }
      continue;
    }
    const source =
      groups
        .get(region.id)
        ?.filter((item) => item.duration > 0)
        .at(-1) ?? groups.get(region.id)?.at(-1);
    const targets = groups.get(link.target.id);
    if (!targets) return null;
    if (!source || !targets.length) continue;
    const connectionTargets = link.target.visualAnchor ? targets.slice(0, 1) : targets;
    for (const target of connectionTargets)
      target.incomingConnection = {
        fromRegionId: source.id,
        easing: region.linkEasing === 'linear' ? 'LINEAR' : 'EASE_IN_OUT',
      };
  }
  const minimumVersion = regions.some((region) => region.cursorComposition !== undefined)
    ? 51
    : regions.some((region) => requiresExtendedBorderSchema(region.border))
      ? 48
      : regions.some((region) => region.spotlightTarget === 'source-scene')
        ? 39
        : 34;
  const utilityLanes = getVideoProjectUtilityLanes(project);
  const camera = { visible: !!applied, locked: utilityLanes.camera.locked };
  if (typeof applied === 'string') {
    if (project.version < MOTION_VISIBILITY_PROJECT_VERSION)
      project = { ...project, version: MOTION_VISIBILITY_PROJECT_VERSION };
    utilityLanes.camera = { ...camera, hiddenFamily: applied === 'view' ? 'graphics' : 'view' };
  } else utilityLanes.camera = camera;
  return {
    ...project,
    version: project.version > minimumVersion ? project.version : minimumVersion,
    motionRegions: regions,
    utilityLanes,
  };
}

function mapReviewMotionSlice(
  project: VideoProject,
  content: QuickEditAdvancedContent,
  region: QuickEditZoomRegion,
  clips: readonly VideoProjectVideoClip[]
) {
  const anchor = region.sourceAnchor;
  let targets = clips.filter((clip) =>
    anchor
      ? clip.sourceStart < anchor.end && clip.sourceStart + clip.sourceDuration > anchor.start
      : clip.startTime < region.end && clip.startTime + clip.duration > region.start
  );
  if (!targets.length) {
    const distance = (clip: VideoProjectVideoClip) =>
      Math.max(
        0,
        anchor ? clip.sourceStart - anchor.end : clip.startTime - region.end,
        anchor
          ? anchor.start - clip.sourceStart - clip.sourceDuration
          : region.start - clip.startTime - clip.duration
      );
    targets = [
      clips.toSorted((a, b) => distance(a) - distance(b) || a.sourceStart - b.sourceStart)[0]!,
    ];
  }
  return targets.map((clip) =>
    projectMotionSourceBinding(project, mappedRegion(project, content, region, clip))
  );
}

function mappedRegion(
  project: VideoProject,
  content: QuickEditAdvancedContent,
  region: QuickEditZoomRegion,
  clip: VideoProjectVideoClip
): VideoProjectMotionRegion {
  const anchor = region.sourceAnchor;
  const duration = region.end - region.start;
  const rate = clip.playbackRate ?? 1;
  const virtualStart = clip.sourceStart + (region.start - clip.startTime) * rate;
  const sourceStart = anchor?.start ?? Math.max(0, virtualStart);
  const sourceEnd = anchor?.end ?? virtualStart + duration * rate;
  const phase = region.phaseClock;
  const enter = phase?.enter ?? region.enter;
  const exit = phase?.exit ?? region.exit;
  const clock = phase
    ? {
        start: phase.offset + (Math.max(0, sourceStart - virtualStart) * phase.rate) / rate,
        end: Math.min(phase.duration, phase.offset + duration * phase.rate),
        duration: phase.duration,
      }
    : anchor
      ? { start: 0, end: anchor.end - anchor.start, duration: anchor.end - anchor.start }
      : { start: (sourceStart - virtualStart) / rate, end: duration, duration };
  return {
    id: `${project.id}:motion:${region.id}:${clip.id}`,
    startTime: 0,
    duration,
    easing: 'EASE_IN_OUT',
    focusMode:
      (region.followCursor ?? content.cursorFocusPath?.mode === 'follow') ? 'CURSOR' : 'MANUAL',
    focusPoint: {
      x: region.transform.centerX * project.width,
      y: region.transform.centerY * project.height,
    },
    ...(region.border
      ? { border: structuredClone(region.border), borderTarget: 'window' as const }
      : {}),
    ...(region.spotlight
      ? { spotlight: structuredClone(region.spotlight), spotlightTarget: 'source-scene' as const }
      : {}),
    targetAction: null,
    scale: region.transform.scale,
    zoomInDuration: enter.duration,
    zoomOutDuration: exit.duration,
    phaseTransitions: {
      enter: enter.type,
      exit: exit.type,
      ...(region.linkEasing !== undefined
        ? { link: region.linkEasing === 'linear' ? ('LINEAR' as const) : ('EASE_IN_OUT' as const) }
        : {}),
    },
    ...(region.cameraFollow ? { cameraFollow: structuredClone(region.cameraFollow) } : {}),
    ...(region.cursorComposition
      ? { cursorComposition: structuredClone(region.cursorComposition) }
      : {}),
    ...(region.effect ? { effect: region.effect } : {}),
    ...(region.overlapPolicy ? { overlapPolicy: region.overlapPolicy } : {}),
    ...(region.keys ? { keys: structuredClone(region.keys) } : {}),
    ...(region.spatialMotion ? { spatialMotion: structuredClone(region.spatialMotion) } : {}),
    ...(region.perspective ? { perspective: structuredClone(region.perspective) } : {}),
    ...(region.depthOfField ? { depthOfField: structuredClone(region.depthOfField) } : {}),
    ...(region.motionBlur ? { motionBlur: structuredClone(region.motionBlur) } : {}),
    sourceBinding: {
      clipId: clip.id,
      ...(region.dormant !== undefined ? { dormant: region.dormant } : {}),
      animationGroupId: `${project.id}:motion:${region.id}`,
      coordinateSpace: 'source-window',
      ...(anchor
        ? { phaseProjection: 'retained-result' as const }
        : region.binding === 'timeline' && clip.playbackWindow?.holdAt !== undefined
          ? { phaseProjection: 'held-result' as const }
          : {}),
      sourceStart,
      sourceEnd,
      animation: clock,
    },
  };
}
