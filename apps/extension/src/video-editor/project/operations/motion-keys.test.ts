import { defaultVirtualCamera } from '../../../features/video/project/motion/virtual-camera';
import { expect, it } from 'vitest';
import {
  createProject,
  createVideoClip,
} from '../../../features/video/project/timeline/project-meta.test.helpers';
import { createVideoProjectMotionRegion } from '../../../features/video/project/motion';
import {
  bindMotionRegionToClip,
  projectMotionSourceBinding,
} from '../../../features/video/project/motion/source-binding';
import {
  canMoveMotionKey,
  editMotionKeys,
  linkedMotionParts,
  motionKeyPosition,
  canAddMotionKey,
} from './motion-keys';
import { hydrateVideoProject } from '../../../features/video/project/hydration';
import { isHydratableVideoProject } from '../../../features/video/project/validation/root';

function slices() {
  const clip = createVideoClip({ sourceInstanceId: 'main' });
  const first = { ...clip, duration: 2, sourceDuration: 2 };
  const last = {
    ...clip,
    id: 'last',
    sourceStart: 4,
    sourceDuration: 4,
    playbackRate: 2,
    startTime: 2,
    duration: 2,
  };
  const project = createProject([first, last]);
  project.version = 61;
  const motion = bindMotionRegionToClip(
    {
      ...createVideoProjectMotionRegion(project, 0),
      duration: 8,
      effect: '3d',
      perspective: { enabled: true, rotateX: 10, rotateY: -20, rotateZ: 0, strength: 0.4 },
    },
    clip,
    'source-window'
  );
  project.motionRegions = project.clips.map((item) =>
    projectMotionSourceBinding(project, {
      ...motion,
      id: item.id + '-region',
      sourceBinding: {
        ...motion.sourceBinding!,
        clipId: item.id,
        animationGroupId: 'move',
        linkedEdits: true,
      },
    })
  );
  return project;
}

it('edits an imported key across a cut and speed change until the user detaches a part', () => {
  const project = slices();
  const first = project.motionRegions![0]!;
  const parts = linkedMotionParts(project, first);
  expect(parts).toHaveLength(2);
  expect(motionKeyPosition(project, parts, 0.375)).toBeNull();
  expect(motionKeyPosition(project, parts, 0.75)?.seekTime).toBe(3);
  expect(motionKeyPosition(project, parts, 1)).toMatchObject({
    part: parts[1],
    time: 4,
    seekTime: 4 - 1 / project.fps,
  });
  expect(canAddMotionKey(project, first, 4)).toBe(false);
  const updated = editMotionKeys(project, first, { kind: 'add', time: 3, id: 'middle' })!;
  expect(updated.map((part) => part.keys?.map((key) => key.at))).toEqual([
    [0, 0.75, 1],
    [0, 0.75, 1],
  ]);
  const reopened = hydrateVideoProject(
    JSON.parse(JSON.stringify({ ...project, motionRegions: updated }))
  );
  expect(isHydratableVideoProject(reopened)).toBe(true);
  const second = reopened.motionRegions![1]!;
  expect(linkedMotionParts(reopened, second)).toHaveLength(2);
  const independent = editMotionKeys(reopened, second, { kind: 'detach' })!;
  const moved = editMotionKeys({ ...reopened, motionRegions: independent }, independent[1]!, {
    kind: 'move',
    time: 2.5,
    id: 'middle',
  })!;
  expect(moved.map((part) => part.keys?.[1]?.at)).toEqual([0.75, 0.625]);
  expect(moved[1]!.animation).toEqual(second.animation);
});

it('rejects locked, stale and colliding key commands without mutating the source', () => {
  const project = slices();
  const first = project.motionRegions![0]!;
  const before = structuredClone(project);
  expect(editMotionKeys(project, first, { kind: 'add', id: '', time: 2 })).toBeNull();
  expect(editMotionKeys(project, first, { kind: 'delete', id: 'stale' })).toBeNull();
  const motionRegions = editMotionKeys(project, first, { kind: 'add', id: 'middle', time: 2 })!;
  const current = { ...project, motionRegions };
  expect(
    editMotionKeys(current, motionRegions[0]!, { kind: 'add', id: 'duplicate', time: 2 })
  ).toBeNull();
  expect(
    editMotionKeys(
      { ...project, tracks: project.tracks.map((track) => ({ ...track, locked: true })) },
      first,
      { kind: 'add', id: 'locked', time: 1 }
    )
  ).toBeNull();
  expect(project).toEqual(before);
});

it('only enables Move between the neighbours of the picked key', () => {
  const project = slices();
  for (const [id, time] of [
    ['one', 1],
    ['two', 2.75],
  ] as const) {
    project.motionRegions = editMotionKeys(project, project.motionRegions![0]!, {
      kind: 'add',
      id,
      time,
    })!;
  }
  const part = project.motionRegions![0]!;
  expect(canMoveMotionKey(project, part, 'one', 1)).toBe(false);
  expect(canMoveMotionKey(project, part, 'one', 2.5)).toBe(true);
  expect(canMoveMotionKey(project, part, 'one', 3)).toBe(false);
  expect(canMoveMotionKey(project, part, 'two', 0.5)).toBe(false);
});

it('applies the same camera keys to linked slices without replacing prior work', () => {
  const project = slices();
  const command = { kind: 'camera-preset' as const, preset: 'return' as const };
  const preset = editMotionKeys(project, project.motionRegions![0]!, command)!;
  expect(preset[0]?.keys?.[0]).toMatchObject({
    perspective: { rotateX: 10, rotateY: -20, camera: { fov: 39 } },
  });
  project.version = 69;
  project.motionRegions = project.motionRegions!.map((r) => ({
    ...r,
    perspective: { ...r.perspective!, enabled: true, camera: defaultVirtualCamera() },
  }));
  const first = project.motionRegions[0]!;
  expect(
    editMotionKeys(
      { ...project, tracks: project.tracks.map((t) => ({ ...t, locked: true })) },
      first,
      command
    )
  ).toBeNull();
  const motionRegions = editMotionKeys(project, first, command)!;
  expect(motionRegions[0]!.keys).toHaveLength(2);
  const speed = { start: 2, end: 0 };
  const changed = editMotionKeys({ ...project, motionRegions }, motionRegions[0]!, {
    kind: 'speed',
    id: motionRegions[0]!.keys![0]!.id,
    speed,
  })!;
  expect(changed.map((r) => r.keys![0]!.speed)).toEqual([speed, speed]);
  expect(isHydratableVideoProject({ ...project, motionRegions: changed })).toBe(false);
  expect(isHydratableVideoProject({ ...project, version: 72, motionRegions: changed })).toBe(true);
  expect(motionRegions[1]!.keys).toEqual(motionRegions[0]!.keys);
  expect(isHydratableVideoProject({ ...project, motionRegions })).toBe(true);
  expect(editMotionKeys({ ...project, motionRegions }, motionRegions[1]!, command)).toBeNull();
  expect(first.keys).toBeUndefined();
});
