import { applyVideoProjectMutationPatch } from '../../../../features/video/project/mutation';
import type { VideoEditorFreezeRequest } from '../../../contracts/commands/project';
import { getFreezeCamera } from '../../operations/freeze-source';
import {
  getClipPlaybackOffset,
  getSourceTimedClipProjectOffset,
  getVideoClipSourceTime,
} from '../../../../features/video/project/timeline/rate';
import type {
  VideoProject,
  VideoProjectDisabledFreeze,
  VideoProjectVideoClip,
} from '../../../../features/video/project/types/model';
import { reconcileRecordingInteractionAnchors } from '../../operations/source-timed-clips';
import type { VideoEditorProjectSliceSet, VideoEditorProjectState } from '../contracts';
import { applyGuardedProjectRootMutation } from '../helpers';
import { areMaterialInsertActionsLocked, insertMaterialActionGap } from './material-actions';
import { makeRoomForMaterial } from './material-insert';
import { insertMaterialCursorGap } from './material-cursor';

function heldFrame(
  project: VideoProject,
  clip: VideoProjectVideoClip,
  hold: VideoProjectDisabledFreeze,
  time: number,
  groupId: string | null
): VideoProjectVideoClip | null {
  const extent = clip.cameraTiming
    ? clip.sourceStart + clip.sourceDuration
    : project.assets.find((asset) => asset.id === clip.assetId)?.metadata.duration;
  if (!extent || hold.frameTime >= extent) return null;
  const { disabledFreezes: _points, sourceStyles: _movingStyles, ...base } = clip;
  return {
    ...base,
    ...(hold.sourceStyles ? { sourceStyles: hold.sourceStyles } : {}),
    id: crypto.randomUUID(),
    startTime: time,
    duration: hold.duration,
    sourceStart: hold.frameTime,
    sourceDuration: Math.min(hold.frameDuration, extent - hold.frameTime),
    playbackRate: 1,
    playbackWindow: { offset: 0, extent: hold.duration, holdAt: 0 },
    fadeInMs: 0,
    fadeOutMs: 0,
    groupId,
    linkMode: groupId ? 'LINKED' : 'DETACHED',
    muted: true,
  };
}

/** Separate opted-out members, preserving links on both sides of the edit. */
function prepareFreezeClips(
  project: VideoProject,
  owner: VideoProjectVideoClip,
  hold: VideoProjectDisabledFreeze,
  time: number,
  cameras: ReadonlySet<string>,
  locked: ReadonlySet<string>
) {
  const stationary = new Set<string>();
  const groups = new Map<string, { moving: number; fixed: number; fixedId?: string }>();
  for (const clip of project.clips) {
    // Dormant placeholders have no active interval to cut or ripple.
    const dormant =
      (clip.type === 'EFFECT' && clip.sourceRange?.dormant) ||
      (clip.type === 'SHAPE' && clip.rectangle?.dormant) ||
      (clip.type === 'TEXT' && clip.title?.dormant);
    const fixed =
      dormant ||
      (clip.startTime + clip.duration > time &&
        ((hold.shiftAudio === false && clip.type === 'AUDIO') ||
          (hold.shiftCamera === false && cameras.has(clip.trackId))));
    if (fixed) stationary.add(clip.id);
    if (!clip.groupId || clip.linkMode !== 'LINKED') continue;
    const group = groups.get(clip.groupId) ?? { moving: 0, fixed: 0 };
    if (fixed) group.fixed++;
    else group.moving++;
    groups.set(clip.groupId, group);
  }
  const clips = project.clips.map((clip) => {
    const group = clip.groupId && clip.linkMode === 'LINKED' ? groups.get(clip.groupId) : undefined;
    const separate = group && group.fixed > 0 && group.moving > 0;
    if (clip.id !== owner.id && !separate) return clip;
    const next = { ...clip };
    if (next.type === 'VIDEO' && next.id === owner.id) {
      const rest = next.disabledFreezes?.filter((point) => point.id !== hold.id);
      if (rest?.length) next.disabledFreezes = rest;
      else delete next.disabledFreezes;
    }
    if (separate) {
      const fixed = stationary.has(clip.id);
      if ((fixed ? group.fixed : group.moving) === 1) {
        next.linkMode = 'DETACHED';
        next.groupId = null;
      } else if (fixed) {
        next.groupId = group.fixedId ??= crypto.randomUUID();
      }
    }
    return next;
  });
  if (clips.some((clip, index) => clip !== project.clips[index] && locked.has(clip.trackId)))
    return null;
  return { clips, stationary };
}

function restoreHoldAnnotations(
  project: VideoProject,
  hold: VideoProjectDisabledFreeze,
  time: number,
  locked: ReadonlySet<string>
): VideoProject | null {
  if (!hold.annotations?.length) return project;
  const clips = [...project.clips];
  const instances = [...(project.effectInstances ?? [])];
  for (const { clipId, clock } of hold.annotations) {
    const index = clips.findIndex((clip) => clip.id === clipId);
    const host = clips[index];
    if (!host) continue;
    if (locked.has(host.trackId)) return null;
    const offset = clock.slices[0]!.start;
    const extent = clock.slices.at(-1)!.end;
    const timing = {
      startTime: time + offset,
      duration: extent - offset,
      animationClock: clock,
      playbackWindow: { offset, extent },
    };
    if (host.type === 'SHAPE' && host.rectangle) {
      const { dormant, ...rectangle } = host.rectangle;
      const next = { ...host, ...timing, rectangle };
      if (dormant) clips[index] = next;
      else clips.push({ ...next, id: crypto.randomUUID() });
    } else if (host.type === 'TEXT' && host.title) {
      const { dormant, ...title } = host.title;
      const next = { ...host, ...timing, title };
      if (dormant) clips[index] = next;
      else clips.push({ ...next, id: crypto.randomUUID() });
    } else if (host.type === 'EFFECT' && host.animationClock) {
      const position = instances.findIndex((item) => item.id === host.effectInstanceId);
      const instance = instances[position];
      if (!instance || instance.kind !== 'standalone') return null;
      const { sourceRange, ...rest } = host;
      const next = { ...rest, ...timing };
      const timed = { ...instance, startTime: timing.startTime };
      if (sourceRange?.dormant) {
        clips[index] = next;
        instances[position] = timed;
      } else {
        const id = crypto.randomUUID();
        clips.push({ ...next, id: crypto.randomUUID(), effectInstanceId: id });
        instances.push({ ...timed, id });
      }
    } else return null;
  }
  return { ...project, clips, ...(instances.length ? { effectInstances: instances } : {}) };
}

/** Consume the saved source point only if the entire insertion can enter history. */
export function createRestoreFreezeAction(
  set: VideoEditorProjectSliceSet
): VideoEditorProjectState['restoreFreeze'] {
  return (clipId, freezeId, expected) => {
    return applyGuardedProjectRootMutation(set, expected, (project) => {
      const owner = project.clips.find((clip) => clip.id === clipId);
      if (owner?.type !== 'VIDEO' || owner.playbackWindow?.holdAt !== undefined) return null;
      const hold = owner.disabledFreezes?.find((point) => point.id === freezeId);
      if (
        !hold ||
        hold.sourceTime < owner.sourceStart ||
        hold.sourceTime > owner.sourceStart + owner.sourceDuration
      )
        return null;
      const offset = getSourceTimedClipProjectOffset(owner, hold.sourceTime - owner.sourceStart);
      const time = owner.startTime + offset;
      if (offset < 0 || offset > owner.duration || areMaterialInsertActionsLocked(project, time))
        return null;
      return prepareFreezeInsertion(project, owner, hold, time);
    });
  };
}

function coversTime(
  sample: Pick<VideoEditorFreezeRequest, 'frameTime' | 'frameDuration'>,
  time: number
) {
  return (
    Number.isFinite(sample.frameTime) &&
    sample.frameTime >= 0 &&
    Number.isFinite(sample.frameDuration) &&
    sample.frameDuration > 0 &&
    (time === 0 || sample.frameTime <= time) &&
    sample.frameTime + sample.frameDuration >= time - 1e-6
  );
}

export function createInsertFreezeAction(
  set: VideoEditorProjectSliceSet
): VideoEditorProjectState['insertFreeze'] {
  return (clipId, request, expected) =>
    applyGuardedProjectRootMutation(set, expected, (project) => {
      const owner = project.clips.find((clip) => clip.id === clipId);
      const { time, duration, shiftAudio, shiftCamera, frameTime, frameDuration } = request;
      if (
        owner?.type !== 'VIDEO' ||
        owner.playbackWindow?.holdAt !== undefined ||
        project.tracks.some((track) => track.id === owner.trackId && track.role === 'CAMERA') ||
        !Number.isFinite(duration) ||
        duration < 0.04 ||
        duration > 600 ||
        !Number.isFinite(time) ||
        time < owner.startTime ||
        time >= owner.startTime + owner.duration ||
        areMaterialInsertActionsLocked(project, time)
      )
        return null;
      const sourceTime = getVideoClipSourceTime(owner, time, project.fps);
      if (!coversTime(request, sourceTime)) return null;
      const camera = shiftCamera ? getFreezeCamera(project, owner, time) : undefined;
      if (
        camera &&
        (!request.camera ||
          !coversTime(request.camera, getVideoClipSourceTime(camera, time, project.fps)))
      )
        return null;
      const style = owner.sourceStyles?.find(
        (item) => item.start <= sourceTime && sourceTime < item.end
      );
      const hold: VideoProjectDisabledFreeze = {
        id: crypto.randomUUID(),
        duration,
        frameTime,
        frameDuration,
        sourceTime,
        shiftAudio,
        shiftCamera,
      };
      if (style) {
        const { enter: _enter, exit: _exit, ...appearance } = style;
        hold.sourceStyles = [{ ...appearance, start: 0, end: duration }];
      }
      return prepareFreezeInsertion(project, owner, hold, time, request);
    });
}

function prepareFreezeInsertion(
  project: VideoProject,
  owner: VideoProjectVideoClip,
  hold: VideoProjectDisabledFreeze,
  time: number,
  request?: VideoEditorFreezeRequest
) {
  const locked = new Set(project.tracks.filter((track) => track.locked).map((track) => track.id));
  if (locked.has(owner.trackId)) return null;
  const cameras = new Set(
    project.tracks.filter((track) => track.role === 'CAMERA').map((track) => track.id)
  );
  const linkedCamera = request
    ? request.shiftCamera
      ? getFreezeCamera(project, owner, time)
      : undefined
    : hold.shiftCamera !== false && owner.linkMode === 'LINKED' && owner.groupId
      ? project.clips.find(
          (clip) =>
            clip.groupId === owner.groupId &&
            clip.linkMode === 'LINKED' &&
            cameras.has(clip.trackId)
        )
      : undefined;
  const camera =
    linkedCamera ??
    (hold.shiftCamera !== false && hold.cameraSourceInstanceId
      ? project.clips.find(
          (clip) =>
            clip.type === 'VIDEO' &&
            clip.sourceInstanceId === hold.cameraSourceInstanceId &&
            cameras.has(clip.trackId) &&
            clip.startTime <= time &&
            time < clip.startTime + clip.duration
        )
      : undefined);
  const group = linkedCamera ? crypto.randomUUID() : null;
  const frame = heldFrame(project, owner, hold, time, group);
  if (!frame) return null;
  const inserted = [frame];
  const prepared = prepareFreezeClips(project, owner, hold, time, cameras, locked);
  if (!prepared) return null;
  const { clips, stationary } = prepared;
  if (camera) {
    if (camera.type !== 'VIDEO' || locked.has(camera.trackId)) return null;
    const window = camera.playbackWindow;
    if (
      !linkedCamera &&
      camera.linkMode === 'DETACHED' &&
      window?.holdAt !== undefined &&
      window.holdAt <= getClipPlaybackOffset(camera, time)
    ) {
      // Extending the same exposure preserves both the sampled frame and the running
      // camera pose. Splitting would restart the pose on each new fragment.
      stationary.add(camera.id);
      clips[clips.indexOf(camera)] = {
        ...camera,
        duration: camera.duration + hold.duration,
        playbackWindow: {
          ...window,
          extent: (window.extent ?? window.offset + camera.duration) + hold.duration,
        },
      };
    } else {
      const { sourceStyles: _mainStyles, ...cameraHold } = hold;
      if (request?.camera) {
        cameraHold.frameTime = request.camera.frameTime + (camera.cameraTiming?.offsetSeconds ?? 0);
        cameraHold.frameDuration = request.camera.frameDuration;
      } else if (!linkedCamera)
        cameraHold.frameTime =
          getVideoClipSourceTime(camera, time) + (camera.cameraTiming?.offsetSeconds ?? 0);
      const second = heldFrame(project, camera, cameraHold, time, group);
      if (!second) return null;
      inserted.push(second);
    }
  }
  const room = makeRoomForMaterial({ ...project, clips }, time, hold.duration, stationary);
  if (room.status !== 'ready') return null;
  const lineage = room.trailingClipIdsBySourceId;
  const shifted = insertMaterialActionGap(
    reconcileRecordingInteractionAnchors(project, room.project, lineage),
    time,
    hold.duration
  );
  const result = insertMaterialCursorGap(
    project,
    applyVideoProjectMutationPatch(shifted, { clips: [...shifted.clips, ...inserted] }),
    time,
    hold.duration,
    lineage
  );
  if (
    result.compositionJoins?.some(
      (join) => join.clipId === owner.id && join.point?.freezeId === hold.id
    )
  ) {
    result.compositionJoins = result.compositionJoins.map((join) => {
      if (join.clipId !== owner.id || join.point?.freezeId !== hold.id) return join;
      const { freezeId: _pending, ...point } = join.point;
      return { ...join, clipId: frame.id, point };
    });
  }
  const restored = restoreHoldAnnotations(result, hold, time, locked);
  return restored ? { project: restored, splitLineage: lineage } : null;
}
