import { motionBlurSampleBounds } from '../../../features/video/composition/motion/camera-interval';
import { resolveVideoCompositionCamera } from '../../../features/video/composition/motion';
import { expect, it } from 'vitest';
import {
  createProject,
  createVideoClip,
} from '../../../features/video/project/timeline/project-meta.test.helpers';
import { createVideoProjectMotionRegion } from '../../../features/video/project/motion';
import { bindMotionRegionToClip } from '../../../features/video/project/motion/source-binding';
import { createVideoEditorProjectTestStore } from './test-store.test-support';
import { isHydratableVideoProject } from '../../../features/video/project/validation/root';
import { undoVideoEditorProjectHistory, redoVideoEditorProjectHistory } from '../history';

function setup() {
  const clip = createVideoClip({
    id: 'source',
    duration: 8,
    sourceDuration: 8,
    sourceStart: 0,
    startTime: 0,
    playbackRate: 1,
  });
  const project = createProject([clip]);
  const region = bindMotionRegionToClip(
    { ...createVideoProjectMotionRegion(project, 1), id: 'motion', duration: 4 },
    clip
  );
  project.motionRegions = [
    region,
    { ...createVideoProjectMotionRegion(project, 6), id: 'independent', duration: 1 },
  ];
  const store = createVideoEditorProjectTestStore();
  store.getState().setProject(project);
  return { store, region, clip };
}

it('merges current spatial fields without replacing concurrent authoring', () => {
  const { store, region } = setup();
  const before = store.getState().project!;
  store
    .getState()
    .updateMotionRegion(region.id, { spatialEdit: { kind: 'perspective', enabled: true } });
  store
    .getState()
    .updateMotionRegion(region.id, { spatialEdit: { kind: 'depth', strength: 0.81 } });
  store
    .getState()
    .updateMotionRegion(region.id, { spatialEdit: { kind: 'perspective', rotateX: 31 } });
  store
    .getState()
    .updateMotionRegion(region.id, { spatialEdit: { kind: 'perspective', rotateY: -22 } });
  store.getState().updateMotionRegion(region.id, { spatialEdit: { kind: 'depth', enabled: true } });
  store
    .getState()
    .updateMotionRegion(region.id, { spatialEdit: { kind: 'reference', width: 0.7 } });
  store.getState().updateMotionRegion(region.id, { spatialEdit: { kind: 'reference', x: 0.2 } });
  store
    .getState()
    .updateMotionRegion(region.id, { spatialEdit: { kind: 'perspective', enabled: false } });
  const after = store.getState().project!;
  expect(after.version).toBe(19);
  expect(after.motionRegions?.[0]).toMatchObject({
    perspective: { enabled: false, rotateX: 31, rotateY: -22 },
    depthOfField: { enabled: true, strength: 0.81 },
    spatialReference: { x: 0.2, y: 0, width: 0.7, height: 1 },
  });
  expect(after.motionRegions?.[0]?.sourceBinding).toEqual(before.motionRegions?.[0]?.sourceBinding);
  expect(after.motionRegions?.[1]).toEqual(before.motionRegions?.[1]);
  expect(after.clips).toEqual(before.clips);
  expect(isHydratableVideoProject(after)).toBe(true);
  store.getState().setProject(JSON.parse(JSON.stringify(after)));
  expect(store.getState().project?.motionRegions).toEqual(after.motionRegions);
});

it('retries accepted or refused spatial commands without duplicate history', () => {
  const { store, region } = setup();
  store
    .getState()
    .updateMotionRegion(region.id, { spatialEdit: { kind: 'perspective', rotateY: 35 } });
  const accepted = store.getState();
  for (const rotateY of [35, -61, 61, NaN, Infinity])
    store
      .getState()
      .updateMotionRegion(region.id, { spatialEdit: { kind: 'perspective', rotateY } });
  store.getState().updateMotionRegion(region.id, { spatialEdit: { kind: 'depth' } });
  store.getState().updateMotionRegion(region.id, { spatialEdit: { kind: 'reference', x: 0.5 } });
  store.getState().updateMotionRegion('missing', { spatialEdit: { kind: 'depth', enabled: true } });
  expect(store.getState().project).toBe(accepted.project);
  expect(store.getState().projectHistory).toBe(accepted.projectHistory);
  store.getState().setProject({
    ...accepted.project!,
    utilityLanes: {
      actions: { visible: true, locked: false },
      camera: { visible: true, locked: true },
    },
  });
  const locked = store.getState();
  store.getState().updateMotionRegion(region.id, { spatialEdit: { kind: 'depth', enabled: true } });
  expect(store.getState().project).toBe(locked.project);
  expect(store.getState().projectHistory).toBe(locked.projectHistory);
  store.getState().setProject({
    ...locked.project!,
    utilityLanes: {
      actions: { visible: true, locked: false },
      camera: { visible: true, locked: false },
    },
  });
  store.getState().updateMotionRegion(region.id, { spatialEdit: { kind: 'depth', enabled: true } });
  const retried = store.getState();
  expect(retried.project?.motionRegions?.[0]?.depthOfField?.enabled).toBe(true);
  store.getState().updateMotionRegion(region.id, { spatialEdit: { kind: 'depth', enabled: true } });
  expect(store.getState().projectHistory).toBe(retried.projectHistory);
});

it('restores spatial authoring through undo redo and resets only the reference', () => {
  const { store, region } = setup();
  store
    .getState()
    .updateMotionRegion(region.id, { spatialEdit: { kind: 'perspective', rotateZ: 45 } });
  store
    .getState()
    .updateMotionRegion(region.id, { spatialEdit: { kind: 'reference', height: 0.8 } });
  const authored = store.getState().project!;
  const accepted = store.getState();
  const undo = undoVideoEditorProjectHistory(accepted.projectHistory, authored);
  if (undo?.status !== 'applied') throw new Error('Expected spatial undo');
  expect(undo.project.motionRegions?.[0]).not.toHaveProperty('spatialReference');
  const redo = redoVideoEditorProjectHistory(undo.history, undo.project);
  if (redo?.status !== 'applied') throw new Error('Expected spatial redo');
  expect(redo.project.motionRegions).toEqual(authored.motionRegions);
  store
    .getState()
    .updateMotionRegion(region.id, { spatialEdit: { kind: 'reference', reset: true } });
  expect(store.getState().project?.motionRegions?.[0]).not.toHaveProperty('spatialReference');
  expect(store.getState().project?.motionRegions?.[0]?.perspective?.rotateZ).toBe(45);
  expect(store.getState().project?.version).toBe(19);
});

it('retains spatial settings through source split rate and duplicate without coupling identities', () => {
  const { store, region, clip } = setup();
  store.getState().updateMotionRegion(region.id, {
    spatialEdit: { kind: 'perspective', enabled: true, rotateY: 35 },
    motionTransitionPhase: { phase: 'enter', type: 'linear', duration: 1.25 },
  });
  store.getState().updateMotionRegion(region.id, {
    spatialEdit: { kind: 'depth', enabled: true, strength: 0.8 },
  });
  store
    .getState()
    .updateMotionRegion(region.id, { spatialEdit: { kind: 'reference', width: 0.8 } });
  const beforeSplit = store.getState().project!;
  const authored = beforeSplit.motionRegions!.find((item) => item.id === region.id)!;
  expect(authored.phaseTransitions?.enter).toBe('linear');
  expect(authored.zoomInDuration).toBe(1.25);
  store.getState().splitClipAt(clip.id, 2);
  const split = store.getState().project!;
  for (const currentTime of [1.999, 2, 2.001]) {
    const prior = resolveVideoCompositionCamera({
      project: beforeSplit,
      currentTime,
      actions: [],
      cursorSample: null,
    }).spatial!;
    const next = resolveVideoCompositionCamera({
      project: split,
      currentTime,
      actions: [],
      cursorSample: null,
    }).spatial!;
    for (const index of [0, 1, 2, 3] as const)
      expect(next.rotation[index]).toBeCloseTo(prior.rotation[index], 9);
    expect(next.reference).toEqual(prior.reference);
  }
  const child = split.clips.find((item) => item.id !== clip.id)!;
  const childRegion = split.motionRegions!.find((item) => item.sourceBinding?.clipId === child.id)!;
  expect(childRegion).toMatchObject({
    perspective: authored.perspective,
    depthOfField: authored.depthOfField,
    spatialReference: authored.spatialReference,
  });
  expect(motionBlurSampleBounds(split, 2.001, 1).start).toBeLessThan(2);
  if (childRegion.perspective?.camera) throw new Error('Expected the original tilt after split');
  for (const changed of [
    { perspective: { ...childRegion.perspective!, rotateY: -25 } },
    { depthOfField: { ...childRegion.depthOfField!, strength: 0.2 } },
    { spatialReference: { ...childRegion.spatialReference!, width: 0.6 } },
  ]) {
    const discontinuous = {
      ...split,
      motionRegions: split.motionRegions!.map((item) =>
        item.id === childRegion.id ? { ...item, ...changed } : item
      ),
    };
    expect(motionBlurSampleBounds(discontinuous, 2.001, 1).start).toBe(2);
  }

  store.getState().updateClipPlaybackRate(child.id, 2);
  const sped = store.getState().project!;
  const spedRegion = sped.motionRegions!.find((item) => item.id === childRegion.id)!;
  expect(spedRegion).toMatchObject({
    perspective: authored.perspective,
    depthOfField: authored.depthOfField,
    spatialReference: authored.spatialReference,
  });
  expect(spedRegion.animation).toEqual(childRegion.animation);
  store.getState().duplicateClip(child.id);
  const duplicated = store.getState().project!;
  const copy = duplicated.clips.find((item) => !sped.clips.some((prior) => prior.id === item.id))!;
  const copyRegion = duplicated.motionRegions!.find(
    (item) => item.sourceBinding?.clipId === copy.id
  )!;
  expect(copyRegion).toMatchObject({
    perspective: authored.perspective,
    depthOfField: authored.depthOfField,
    spatialReference: authored.spatialReference,
  });
  store
    .getState()
    .updateMotionRegion(copyRegion.id, { spatialEdit: { kind: 'perspective', rotateY: -25 } });
  expect(
    store.getState().project!.motionRegions!.find((item) => item.id === spedRegion.id)?.perspective
  ).toEqual(spedRegion.perspective);
  expect(isHydratableVideoProject(store.getState().project)).toBe(true);
});

it('retains cursor composition through canonical edits, undo, redo, and strict hydration', () => {
  const { store, region } = setup();
  store.getState().updateMotionRegion(region.id, {
    spatialEdit: { kind: 'cursor-composition', mode: 'right', amount: 0.7 },
  });
  const after = store.getState().project!;
  expect(after.version).toBe(51);
  expect(after.motionRegions?.[0]?.cursorComposition).toEqual({
    mode: 'right',
    amount: 0.7,
    smoothness: 0.6,
  });
  expect(isHydratableVideoProject(after)).toBe(true);
  const undo = undoVideoEditorProjectHistory(store.getState().projectHistory, after);
  if (undo?.status !== 'applied') throw new Error('Expected cursor composition undo');
  expect(undo.project.motionRegions?.[0]?.cursorComposition).toBeUndefined();
  const redo = redoVideoEditorProjectHistory(undo.history, undo.project);
  if (redo?.status !== 'applied') throw new Error('Expected cursor composition redo');
  expect(redo.project.motionRegions?.[0]?.cursorComposition).toEqual(
    after.motionRegions?.[0]?.cursorComposition
  );
  const beforeInvalid = store.getState().project;
  store
    .getState()
    .updateMotionRegion(region.id, { spatialEdit: { kind: 'cursor-composition', amount: 5 } });
  expect(store.getState().project).toBe(beforeInvalid);
});

it('authors independent 3D motion through the existing Undo and hydration owners', async () => {
  const { DEFAULT_CAMERA_PERSPECTIVE } =
    await import('../../../features/video/project/motion/spatial');
  const { store, region } = setup();
  store.getState().updateMotionRegion(region.id, { focusEdit: { kind: '3d', enabled: true } });
  const before = store.getState().project!;
  const motion = {
    enabled: true,
    easing: 'linear' as const,
    end: { ...DEFAULT_CAMERA_PERSPECTIVE, enabled: true, rotateY: -25 },
  };
  store.getState().updateMotionRegion(region.id, { spatialEdit: { kind: 'motion', ...motion } });
  const after = store.getState().project!;
  expect(after.motionRegions?.find((r) => r.id === region.id)).toMatchObject({
    effect: '3d',
    spatialMotion: motion,
  });
  expect(after.version).toBe(55);
  expect(isHydratableVideoProject(after)).toBe(true);
  const undo = undoVideoEditorProjectHistory(store.getState().projectHistory, after);
  if (undo?.status !== 'applied') throw new Error('Expected spatial motion undo');
  expect(undo.project.motionRegions).toEqual(before.motionRegions);
});

it('preserves the animated pose across a Native cut and edits the trailing key independently', () => {
  const { store, region, clip } = setup();
  store.getState().updateMotionRegion(region.id, { focusEdit: { kind: '3d', enabled: true } });
  store.getState().updateMotionRegion(region.id, {
    spatialEdit: { kind: 'perspective', enabled: true, rotateY: 15 },
  });
  store
    .getState()
    .updateMotionRegion(region.id, { keyEdit: { kind: 'add', time: 3, id: 'middle' } });
  store.getState().updateMotionRegion(region.id, {
    keyEdit: { kind: 'value', id: 'middle', edit: { kind: 'perspective', rotateY: -30 } },
  });
  store.getState().updateMotionRegion(region.id, {
    keyEdit: { kind: 'transition', id: 'middle', transition: 'hold' },
  });
  const project = store.getState().project!;
  expect(project.motionRegions![0]?.keys?.[1]).toMatchObject({
    at: 0.5,
    transition: 'hold',
    perspective: { rotateY: -30 },
  });
  expect(isHydratableVideoProject(project)).toBe(true);
  store.getState().splitClipAt(clip.id, 2.5);
  const split = store.getState().project!;
  const pose = (input: typeof split, currentTime: number) =>
    resolveVideoCompositionCamera({ project: input, currentTime, actions: [], cursorSample: null })
      .spatial;
  for (const time of [2.499, 2.5, 2.501, 3.5]) {
    expect(pose(split, time)).toBeDefined();
    expect(pose(split, time)).toEqual(pose(project, time));
  }
  const child = split.motionRegions!.find((part) => part.effect === '3d' && part.id !== region.id)!;
  store.getState().updateMotionRegion(child.id, {
    keyEdit: { kind: 'value', id: 'middle', edit: { kind: 'perspective', rotateX: 24 } },
  });
  const edited = store.getState().project!;
  expect(edited.motionRegions![0]?.keys).toEqual(project.motionRegions![0]?.keys);
  expect(edited.motionRegions!.find((part) => part.id === child.id)?.keys?.[1]).toMatchObject({
    perspective: { rotateX: 24, rotateY: -30 },
  });
  const undone = undoVideoEditorProjectHistory(store.getState().projectHistory, edited);
  if (undone?.status !== 'applied') throw new Error('Expected key undo');
  expect(undone.project.motionRegions).toEqual(split.motionRegions);
  const redone = redoVideoEditorProjectHistory(undone.history, undone.project);
  if (redone?.status !== 'applied') throw new Error('Expected key redo');
  expect(redone.project.motionRegions).toEqual(edited.motionRegions);
  store.getState().updateMotionRegion(child.id, { keyEdit: { kind: 'delete', id: 'middle' } });
  expect(
    store.getState().project!.motionRegions!.find((part) => part.id === child.id)?.keys
  ).toBeUndefined();
});

it('authors zoom position, scale and outgoing blur on one key with undo and refusal', () => {
  const { store, region } = setup();
  const current = () => store.getState().project!.motionRegions![0]!;
  store.getState().updateMotionRegion(region.id, { keyEdit: { kind: 'add', id: 'mid', time: 3 } });
  const added = current();
  expect(added.keys?.[1]).toMatchObject({
    family: 'zoom',
    id: 'mid',
    at: 0.5,
    transform: { scale: region.scale },
  });
  store.getState().updateMotionRegion(region.id, {
    keyEdit: { kind: 'zoom', id: 'mid', transform: { scale: 2.5, centerX: 0.6 } },
  });
  store.getState().updateMotionRegion(region.id, {
    keyEdit: { kind: 'zoom', id: 'mid', transform: { centerY: 0.25 } },
  });
  const pose = current();
  expect(pose.scale).toBe(region.scale);
  expect(pose.keys?.[1]).toMatchObject({ transform: { scale: 2.5, centerX: 0.6, centerY: 0.25 } });
  expect(pose.keys?.[0]).toEqual(added.keys?.[0]);
  store.getState().updateMotionRegion(region.id, {
    keyEdit: { kind: 'zoom', id: 'mid', transform: { centerY: -1 } },
  });
  expect(current()).toEqual(pose);
  store.getState().updateMotionRegion(region.id, {
    keyEdit: { kind: 'blur', id: 'mid', patch: { enabled: true, strength: 0.75 } },
  });
  expect(current().keys?.[1]).toMatchObject({ motionBlur: { enabled: true, strength: 0.75 } });
  expect(isHydratableVideoProject(store.getState().project)).toBe(true);
  const undo = undoVideoEditorProjectHistory(
    store.getState().projectHistory,
    store.getState().project!
  );
  if (undo?.status !== 'applied') throw Error('Missing zoom key undo');
  expect(undo.project.motionRegions?.[0]).toEqual(pose);
});

it.each(['spotlight', 'lens', 'border'] as const)(
  'edits only the selected %s appearance and keeps reveal on the interval',
  (family) => {
    const { store, region } = setup();
    const kind = family === 'border' ? 'border' : 'spotlight';
    const current = () => store.getState().project!.motionRegions![0]!;
    const update = store.getState().updateMotionRegion;
    update(region.id, {
      focusEdit:
        family === 'border'
          ? { kind: 'border', enabled: true }
          : {
              kind: 'spotlight',
              enabled: true,
              settings: { effect: family === 'lens' ? 'magnify' : 'dim' },
            },
    });
    update(region.id, { keyEdit: { kind: 'add', id: 'mid', time: 3 } });
    const initial = current();
    expect(initial.keys?.[1]).toMatchObject({ family, id: 'mid' });
    const edit =
      family === 'border'
        ? ({ kind: 'border', settings: { width: 12 } } as const)
        : family === 'lens'
          ? ({ kind: 'spotlight', settings: { magnification: 3 } } as const)
          : ({ kind: 'spotlight', settings: { effect: 'blur' } } as const);
    update(region.id, { keyEdit: { kind: 'appearance', id: 'mid', edit } });
    const changed = current();
    expect(changed.keys?.[1]).toMatchObject({ [kind]: edit.settings });
    expect(changed[kind]).toEqual(initial[kind]);
    expect(changed.keys?.[0]).toEqual(initial.keys?.[0]);
    expect(changed.keys?.[2]).toEqual(initial.keys?.[2]);
    const undo = undoVideoEditorProjectHistory(
      store.getState().projectHistory,
      store.getState().project!
    );
    if (undo?.status !== 'applied') throw Error('Missing appearance undo');
    expect(undo.project.motionRegions?.[0]).toEqual(initial);
    update(region.id, { keyEdit: { kind: 'appearance', id: 'stale', edit } });
    update(region.id, {
      keyEdit: {
        kind: 'appearance',
        id: 'mid',
        edit: { kind: 'spotlight', settings: { effect: family === 'lens' ? 'dim' : 'magnify' } },
      },
    });
    update(region.id, { focusEdit: edit });
    expect(current()).toEqual(changed);
    update(region.id, {
      focusEdit:
        kind === 'border'
          ? { kind, settings: { reveal: 'draw-ccw' } }
          : { kind, settings: { reveal: 'contract' } },
    });
    expect(current()[kind]?.reveal).toBe(kind === 'border' ? 'draw-ccw' : 'contract');
    expect(current().keys).toEqual(changed.keys);
    expect(isHydratableVideoProject(store.getState().project)).toBe(true);
  }
);

import { resolveVideoCompositionFrame } from '../../../features/video/composition/timeline/frame';

it('lets a suppressed zoom move to a free interval then restores the conflict on undo', () => {
  const { store, region, clip } = setup();
  const project = store.getState().project!;
  const original = bindMotionRegionToClip({ ...region, duration: 2, startTime: 1 }, clip);
  const copy = bindMotionRegionToClip(
    { ...original, id: 'copy', startTime: 1.5, scale: 3, overlapPolicy: 'suppress' },
    clip
  );
  store.getState().setProject({ ...project, version: 61, motionRegions: [copy, original] });
  const current = () => store.getState().project!;
  expect(resolveVideoCompositionFrame(current(), 3.2).camera.scale).toBe(1);
  store.getState().updateMotionRegion(copy.id, { startTime: 4 });
  expect(current().motionRegions!.find((part) => part.id === copy.id)).toMatchObject({
    startTime: 4,
    overlapPolicy: 'suppress',
  });
  expect(resolveVideoCompositionFrame(current(), 5).camera.scale).toBeCloseTo(3);
  const undo = undoVideoEditorProjectHistory(store.getState().projectHistory, current());
  if (undo?.status !== 'applied') throw Error('Missing move undo');
  expect(resolveVideoCompositionFrame(undo.project, 3.2).camera.scale).toBe(1);
});
