import {
  editMotionFocus,
  type MotionFocusEdit,
} from '../../../features/video/project/motion/focus-appearance';
import {
  motionKeyPhase,
  motionKeyProjectTime,
} from '../../../features/video/project/motion/timing';
import { cameraPresetKeys } from '../../../features/video/project/motion/virtual-camera';
import { editMotionSpatialSettings } from '../../../features/video/project/motion/spatial';
import {
  motionFocusFamily,
  materializeSpotlightFromKey,
  isFocusKeyId,
  MIN_FOCUS_KEY_GAP,
} from '../../../features/video/project/motion/focus-keyframes';
import { isVideoProjectUtilityLaneLocked } from '../../../features/video/project/utility-lanes';
import type { VideoProject, VideoProjectMotionRegion } from '../../../features/video/project/types';
import {
  createQuickEditFocusKeyAtPhase,
  authorQuickEditFocusKeyAtPhase,
  canAuthorQuickEditFocusKeyAtPhase,
  deleteQuickEditFocusKey,
  moveQuickEditFocusKey,
  updateQuickEditFocusKey,
} from '../../../features/video/review/advanced/focus-keyframes';
import type { QuickEditZoomRegion } from '../../../features/video/review/advanced/types';
import type { MotionKeyEdit } from '../../contracts/commands/patches';

type Region = VideoProjectMotionRegion;

export function linkedMotionParts(project: VideoProject, target: Region) {
  const binding = target.sourceBinding;
  if (!binding?.linkedEdits || !binding.animationGroupId) return [target];
  const owner = project.clips.find((clip) => clip.id === binding.clipId);
  if (owner?.type !== 'VIDEO') return [target];
  return (project.motionRegions ?? []).filter((part) => {
    const ref = part.sourceBinding;
    if (
      !ref?.linkedEdits ||
      ref.animationGroupId !== binding.animationGroupId ||
      motionFocusFamily(part) !== motionFocusFamily(target)
    )
      return false;
    const source = project.clips.find((clip) => clip.id === ref.clipId);
    return (
      source?.type === 'VIDEO' &&
      source.assetId === owner.assetId &&
      (source.sourceInstanceId ?? source.id) === (owner.sourceInstanceId ?? owner.id)
    );
  });
}

export function canEditMotionParts(project: VideoProject, parts: readonly Region[]) {
  if (isVideoProjectUtilityLaneLocked(project, 'camera')) return false;
  return parts.every((part) => {
    if (!part.sourceBinding) return true;
    const owner = project.clips.find((clip) => clip.id === part.sourceBinding!.clipId);
    const track = owner && project.tracks.find((track) => track.id === owner.trackId);
    return owner?.type === 'VIDEO' && !!track && !track.locked;
  });
}

/** Adapt only the authored values. Timeline edits stay in Native's source clock. */
function authoredPose(project: VideoProject, region: Region): QuickEditZoomRegion {
  return {
    id: region.id,
    ...(region.border ? { border: region.border } : {}),
    ...(region.spotlight ? { spotlight: region.spotlight } : {}),
    ...(region.effect ? { effect: region.effect } : {}),
    start: 0,
    end: region.sourceBinding?.animation.duration ?? region.animation?.duration ?? region.duration,
    enter: { type: 'none', duration: 0 },
    exit: { type: 'none', duration: 0 },
    transform:
      region.effect === '3d'
        ? { scale: 1, centerX: 0.5, centerY: 0.5 }
        : {
            scale: region.scale,
            centerX: region.focusPoint ? region.focusPoint.x / project.width : 0.5,
            centerY: region.focusPoint ? region.focusPoint.y / project.height : 0.5,
          },
    ...(region.keys ? { keys: region.keys } : {}),
    ...(region.perspective ? { perspective: region.perspective } : {}),
    ...(region.depthOfField ? { depthOfField: region.depthOfField } : {}),
    ...(region.spatialMotion ? { spatialMotion: region.spatialMotion } : {}),
  };
}

function phaseAt(project: VideoProject, parts: readonly Region[], time: number) {
  const active = parts.filter(
    (part) => time >= part.startTime && time < part.startTime + part.duration
  );
  if (active.length !== 1) return null;
  return motionKeyPhase(project, active[0]!, time).phase;
}

export function supportsMotionKeys(region: Region) {
  if (region.effect === '3d')
    return !region.cursorComposition || region.cursorComposition.mode === 'off';
  if (region.border || region.spotlight) return true;
  return (
    (region.focusMode === 'MANUAL' || region.focusMode === 'CURSOR') &&
    (region.keys !== undefined || (region.scale >= 1 && region.scale <= 4))
  );
}

export function canAddMotionKey(project: VideoProject, region: Region, time: number) {
  const parts = linkedMotionParts(project, region);
  const phase = phaseAt(project, parts, time);
  return (
    supportsMotionKeys(region) &&
    phase !== null &&
    canEditMotionParts(project, parts) &&
    canAuthorQuickEditFocusKeyAtPhase(authoredPose(project, region), phase)
  );
}

export function canMoveMotionKey(project: VideoProject, region: Region, id: string, time: number) {
  const parts = linkedMotionParts(project, region);
  if (!canEditMotionParts(project, parts)) return false;
  const keys = editKeys(project, region, parts, { kind: 'move', id, time });
  return (
    !!keys &&
    keys.find((key) => key.id === id)?.at !== region.keys?.find((key) => key.id === id)?.at
  );
}

/** Resolve an authored key through the current trim and speed, without seeking across a cut. */
export function motionKeyPosition(project: VideoProject, parts: readonly Region[], phase: number) {
  for (const part of parts) {
    const time = motionKeyProjectTime(project, part, phase);
    if (time === null) continue;
    // Keep the label at the authored boundary, but seek inside the last frame of this part.
    const seekTime =
      phase === 1 && Math.abs(time - part.startTime - part.duration) < 1e-8
        ? Math.max(part.startTime, (Math.ceil(time * project.fps - 1e-8) - 1) / project.fps)
        : time;
    return { part, time, seekTime };
  }
  return null;
}

export function motionAppearanceAtKey(region: Region, id: string) {
  const key = region.keys?.find((item) => item.id === id);
  if (key?.family === 'border' && region.border)
    return { ...region, border: { ...region.border, ...key.border } };
  if ((key?.family === 'spotlight' || key?.family === 'lens') && region.spotlight)
    return { ...region, spotlight: materializeSpotlightFromKey(region.spotlight, key) };
  return region;
}

export function acceptsIntervalFocusEdit(region: Region, edit: MotionFocusEdit) {
  if (!region.keys) return true;
  if (edit.kind === '3d' || !region[edit.kind] || edit.enabled !== undefined) return false;
  return Object.keys(edit.settings ?? {}).every(
    (field) =>
      field === 'reveal' ||
      field === 'exitReveal' ||
      (edit.kind === 'border' &&
        ['origin', 'loop', 'motion', 'period', 'segmentPercent'].includes(field))
  );
}

function editKeys(
  project: VideoProject,
  target: Region,
  parts: Region[],
  command: Exclude<MotionKeyEdit, { kind: 'detach' }>
) {
  const region = authoredPose(project, target);
  if (command.kind === 'camera-preset') {
    const camera = region.perspective;
    if (
      region.effect !== '3d' ||
      !camera ||
      parts.some((part) => part.keys?.length || !part.perspective)
    )
      return null;
    return cameraPresetKeys(camera, command.preset, region.depthOfField);
  }
  if (command.kind === 'add') {
    const phase = phaseAt(project, parts, command.time);
    if (
      phase === null ||
      !isFocusKeyId(command.id) ||
      region.keys?.some((key) => key.id === command.id)
    )
      return null;
    const added = authorQuickEditFocusKeyAtPhase(region, phase, () => crypto.randomUUID());
    if (!added) return null;
    return (
      added.region.keys?.map((key) =>
        key.id === added.keyId ? { ...key, id: command.id } : key
      ) ?? null
    );
  }
  const key = region.keys?.find((item) => item.id === command.id);
  if (!key) return null;
  if (command.kind === 'delete') {
    const next = deleteQuickEditFocusKey(region, key.id);
    return next ? next.keys : null;
  }
  if (command.kind === 'move') {
    const phase = phaseAt(project, parts, command.time);
    if (
      key.at === 0 ||
      key.at === 1 ||
      phase === null ||
      phase < MIN_FOCUS_KEY_GAP ||
      phase > 1 - MIN_FOCUS_KEY_GAP
    )
      return null;
    return moveQuickEditFocusKey(region, key.id, phase)?.keys ?? null;
  }
  if (command.kind === 'speed')
    return updateQuickEditFocusKey(region, key.id, { speed: command.speed })?.keys ?? null;
  if (command.kind === 'transition')
    return (
      updateQuickEditFocusKey(region, key.id, { transition: command.transition })?.keys ?? null
    );
  if (command.kind === 'zoom' || command.kind === 'blur') {
    if (key.family !== 'zoom') return null;
    const patch =
      command.kind === 'zoom'
        ? { transform: { ...key.transform, ...command.transform } }
        : {
            motionBlur: { enabled: false, strength: 0.5, ...key.motionBlur, ...command.patch },
          };
    return updateQuickEditFocusKey(region, key.id, patch)?.keys ?? null;
  }
  if (command.kind === 'appearance') {
    const edit = command.edit;
    if (
      edit.kind === '3d' ||
      !target[edit.kind] ||
      edit.enabled !== undefined ||
      edit.target !== undefined ||
      !edit.settings
    )
      return null;
    const current = motionAppearanceAtKey(target, key.id);
    if (current === target) return null;
    const next = editMotionFocus(project, current, edit);
    if (!next || motionFocusFamily(next) !== key.family) return null;
    const { keys: _keys, ...pose } = authoredPose(project, next);
    const payload = createQuickEditFocusKeyAtPhase(pose, key.at, key.id);
    if (payload?.family === 'border')
      return updateQuickEditFocusKey(region, key.id, { border: payload.border })?.keys ?? null;
    if (payload?.family === 'spotlight' || payload?.family === 'lens')
      return (
        updateQuickEditFocusKey(region, key.id, { spotlight: payload.spotlight })?.keys ?? null
      );
    return null;
  }
  if (key.family !== '3d') return null;
  if (command.edit.kind !== 'depth' && command.edit.kind !== 'perspective') return null;
  const edited = editMotionSpatialSettings(key, command.edit);
  if (!edited || edited === key) return null;
  return (
    updateQuickEditFocusKey(
      region,
      key.id,
      command.edit.kind === 'depth'
        ? { depthOfField: edited.depthOfField ?? null }
        : { perspective: edited.perspective! }
    )?.keys ?? null
  );
}

/** One validated update for the preview draft and the accepted history entry. */
export function editMotionKeys(project: VideoProject, target: Region, command: MotionKeyEdit) {
  const parts = linkedMotionParts(project, target);
  if (!supportsMotionKeys(target) || !canEditMotionParts(project, parts)) return null;
  if (command.kind === 'detach') {
    if (parts.length < 2 || !target.sourceBinding?.linkedEdits) return null;
    const { linkedEdits: _linked, ...sourceBinding } = target.sourceBinding;
    return project.motionRegions?.map<Region>((part) =>
      part === target ? { ...target, sourceBinding } : part
    );
  }
  const keys = editKeys(project, target, parts, command);
  if (keys === null || JSON.stringify(target.keys) === JSON.stringify(keys)) return null;
  return project.motionRegions?.map<Region>((part) => {
    if (!parts.includes(part)) return part;
    const { keys: _keys, spatialMotion: _motion, ...base } = part;
    return keys ? { ...base, keys } : base;
  });
}
