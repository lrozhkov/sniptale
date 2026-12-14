import { createReviewRectangle } from '../../../../features/video/review/annotation-effects/shape';
import { resolveVideoCompositionFrame } from '../../../../features/video/composition/timeline/frame';
import {
  hasCameraMediaAt,
  resolveCameraClip,
} from '../../../../features/video/project/camera/animation';
import { resolveVideoProjectCompositionJoinPlans } from '../../../../features/video/project/scene/joins';
import { expect, it } from 'vitest';
import { cameraFixture } from '../../../../features/video/review/project-conversion.test-support';
import { planReviewProjectConversion } from '../../../../features/video/review/project-conversion';
import { getVideoClipSourceTime } from '../../../../features/video/project/timeline/rate';
import { isExportReadyVideoProject } from '../../../../features/video/project/validation/root';
import { hydrateVideoProject } from '../../../../features/video/project/hydration';
import { undoVideoEditorProjectHistory, redoVideoEditorProjectHistory } from '../../history';
import { createVideoEditorProjectTestStore } from '../test-store.test-support';

function setup(shiftCamera = true, shiftAudio = true, locked = false) {
  const input = cameraFixture();
  input.ui.mode = 'basic';
  input.document.edits = [
    {
      id: 'hold',
      kind: 'freeze',
      start: 4,
      end: 4,
      requestedStart: 4,
      requestedEnd: 4,
      duration: 2,
      frameTime: 3.98,
      frameDuration: 0.04,
      shiftCamera,
      shiftAudio,
    },
  ];
  const plan = planReviewProjectConversion(input);
  if (plan.status !== 'prepared') throw new Error(JSON.stringify(plan.issues));
  const owner = plan.timeline.videoClips[0]!;
  if (locked) plan.project.tracks.find((track) => track.id === owner.trackId)!.locked = true;
  const store = createVideoEditorProjectTestStore();
  store.getState().setProject(hydrateVideoProject(plan.project));
  return { store, owner, project: store.getState().project!, camera: input.camera.track.id };
}

it.each([
  [true, true],
  [false, true],
  [true, false],
  [false, false],
] as const)(
  'restores a Basic hold in one step with camera shift %s and audio shift %s',
  (shiftCamera, shiftAudio) => {
    const { store, owner, project, camera } = setup(shiftCamera, shiftAudio);
    const before = store.getState();
    expect(before.restoreFreeze(owner.id, 'hold', project)).toEqual({ status: 'updated' });
    const after = store.getState();
    const result = after.project!;
    expect(result.duration).toBe(10);
    expect(isExportReadyVideoProject(result)).toBe(true);
    const clips = hydrateVideoProject(result).clips;
    const frame = clips.find(
      (clip) => clip.trackId === owner.trackId && clip.playbackWindow?.holdAt === 0
    );
    if (frame?.type !== 'VIDEO') throw new Error('Missing held clip');
    expect(frame).toMatchObject({ startTime: 4, duration: 2, muted: true });
    expect(getVideoClipSourceTime(frame, 5)).toBeCloseTo(3.98, 6);
    expect(clips.some((clip) => clip.type === 'VIDEO' && clip.disabledFreezes)).toBe(false);
    expect(
      clips.filter((clip) => clip.trackId === camera && clip.playbackWindow?.holdAt === 0)
    ).toHaveLength(shiftCamera ? 1 : 0);
    const moving = clips.filter((clip) => clip.startTime === 6);
    if (moving.length > 1) {
      expect(moving.every((clip) => clip.linkMode === 'LINKED')).toBe(true);
      expect(new Set(moving.map((clip) => clip.groupId)).size).toBe(1);
    }
    const audio = clips.filter((clip) => clip.type === 'AUDIO');
    expect(audio.map((clip) => [clip.startTime, clip.duration])).toEqual(
      shiftAudio
        ? [
            [0, 4],
            [6, 4],
          ]
        : [[0, 8]]
    );
    expect(after.restoreFreeze(owner.id, 'hold', project)).toMatchObject({
      reason: 'stale-project',
    });
    expect(after.restoreFreeze(owner.id, 'hold', result).status).toBe('rejected');
    expect(store.getState()).toBe(after);
    const undo = undoVideoEditorProjectHistory(after.projectHistory, result, after.selection);
    if (undo?.status !== 'applied') throw new Error('Undo refused');
    expect(undo.project.clips).toEqual(project.clips);
    const redo = redoVideoEditorProjectHistory(undo.history, undo.project, undo.selection);
    if (redo?.status !== 'applied') throw new Error('Redo refused');
    expect(redo.project.clips).toEqual(result.clips);
  }
);

it('leaves the hold available when its track is locked', () => {
  const { store, owner, project } = setup(true, true, true);
  const before = store.getState();
  expect(before.restoreFreeze(owner.id, 'hold', project).status).toBe('rejected');
  expect(store.getState()).toBe(before);
});

it('assigns a hold on the split boundary to the incoming slice only', () => {
  const { store, owner } = setup();
  store.getState().splitClipAt(owner.id, 4);
  const split = store.getState().project!;
  const owners = split.clips.filter(
    (clip) => clip.type === 'VIDEO' && clip.disabledFreezes?.length
  );
  expect(owners).toHaveLength(1);
  expect(owners[0]!.startTime).toBe(4);
  expect(store.getState().restoreFreeze(owners[0]!.id, 'hold', split).status).toBe('updated');
  expect(isExportReadyVideoProject(store.getState().project)).toBe(true);
});

it('restores a hidden standalone transition on its original hold clock', () => {
  const input = cameraFixture();
  input.document.edits = [
    {
      id: 'hold',
      kind: 'freeze',
      start: 4,
      end: 4,
      requestedStart: 4,
      requestedEnd: 4,
      duration: 2,
      frameTime: 3.98,
      frameDuration: 0.04,
    },
    {
      id: 'join',
      kind: 'transition',
      start: 4,
      end: 5,
      split: 4.5,
      requestedStart: 4,
      requestedEnd: 5,
      freezeStart: { freezeId: 'hold', offset: 0.25 },
      effect: { type: 'fade-black', color: '#112233', scope: 'video' },
    },
  ];
  input.ui.mode = 'advanced';
  const active = planReviewProjectConversion(input);
  if (active.status !== 'prepared') throw new Error(JSON.stringify(active.issues));
  expect(resolveVideoProjectCompositionJoinPlans(active.project)).toMatchObject([
    { seam: 4.75, before: 0.5, after: 0.5, boundary: { point: { clock: 'hold', time: 0.75 } } },
  ]);
  input.ui.mode = 'basic';
  const basic = planReviewProjectConversion(input);
  if (basic.status !== 'prepared') throw new Error(JSON.stringify(basic.issues));
  const store = createVideoEditorProjectTestStore();
  store.getState().setProject(hydrateVideoProject(basic.project));
  const project = store.getState().project!;
  expect(resolveVideoProjectCompositionJoinPlans(project)).toEqual([]);
  const enabled = project.compositionJoins!.map(({ disabled: _disabled, ...join }) => join);
  store.getState().updateCompositionJoins(enabled, project);
  const staged = store.getState().project!;
  expect(resolveVideoProjectCompositionJoinPlans(staged)).toEqual([]);
  store.getState().restoreFreeze(basic.timeline.videoClips[0]!.id, 'hold', staged);
  const reopened = hydrateVideoProject(store.getState().project!);
  expect(isExportReadyVideoProject(reopened)).toBe(true);
  expect(resolveVideoProjectCompositionJoinPlans(reopened)).toMatchObject([
    {
      seam: 4.75,
      before: 0.5,
      after: 0.5,
      boundary: { scope: 'video', point: { clock: 'hold', time: 0.75 } },
    },
  ]);
});

function restoreCameraPoints(
  points: readonly (readonly [string, number, number])[],
  order: string[]
) {
  const input = cameraFixture();
  input.ui.mode = 'basic';
  input.document.edits = points.map(([id, start, duration]) => ({
    id,
    kind: 'freeze' as const,
    start,
    end: start,
    requestedStart: start,
    requestedEnd: start,
    duration,
    frameTime: start - 0.02,
    frameDuration: 0.04,
    shiftCamera: id !== 'independent',
  }));
  const plan = planReviewProjectConversion(input);
  if (plan.status !== 'prepared') throw new Error(JSON.stringify(plan));
  const store = createVideoEditorProjectTestStore();
  store.getState().setProject(plan.project);
  for (const id of order) {
    store
      .getState()
      .setProject(hydrateVideoProject(JSON.parse(JSON.stringify(store.getState().project))));
    const project = store.getState().project!;
    const owner = project.clips.find(
      (c) => c.type === 'VIDEO' && c.disabledFreezes?.some((h) => h.id === id)
    )!;
    expect(store.getState().restoreFreeze(owner.id, id, project).status).toBe('updated');
  }
  store.getState().toggleTrackVisibility(input.camera.track.id);
  return {
    input,
    result: hydrateVideoProject(JSON.parse(JSON.stringify(store.getState().project))),
  };
}

it('restores a second held camera frame on its independent clock after a stationary camera edit', () => {
  const { input, result } = restoreCameraPoints(
    [
      ['independent', 2, 1],
      ['together', 4, 0.5],
    ],
    ['independent', 'together']
  );
  expect(result.duration).toBe(9.5);
  const cameras = result.clips
    .filter((c) => c.type === 'VIDEO')
    .filter((c) => c.trackId === input.camera.track.id);
  for (const [t, expected] of [
    [2.4, 2.4],
    [5.2, 5],
    [5.75, 5.25],
  ] as const) {
    const active = cameras.filter((c) => c.startTime <= t && t < c.startTime + c.duration);
    expect(active, t.toString()).toHaveLength(1);
    expect(getVideoClipSourceTime(active[0]!, t)).toBeCloseTo(expected, 6);
  }
  const main = result.clips
    .filter((c) => c.type === 'VIDEO')
    .find((c) => c.trackId !== input.camera.track.id && c.startTime === 5);
  expect(getVideoClipSourceTime(main!, 5.2)).toBeCloseTo(3.98, 6);
});

it('samples the held camera frame when restoring three points out of order', () => {
  const { input, result: project } = restoreCameraPoints(
    [
      ['independent', 2, 2],
      ['B', 3.5, 0.5],
      ['C', 5, 3],
    ],
    ['C', 'independent', 'B']
  );
  expect(project.duration).toBe(13.5);
  const cameras = project.clips
    .filter((c) => c.type === 'VIDEO')
    .filter((c) => c.trackId === input.camera.track.id);
  const pose = (time: number) =>
    resolveCameraClip(
      cameras.find((c) => c.startTime <= time && time < c.startTime + c.duration)!,
      time
    ).transform;
  for (const time of [5.5, 5.51, 6, 6.01]) expect(pose(time), String(time)).toEqual(pose(5.499));
  for (const time of [5.25, 5.75, 6.25]) {
    const active = cameras.filter((c) => c.startTime <= time && time < c.startTime + c.duration);
    expect(active).toHaveLength(1);
    expect(getVideoClipSourceTime(active[0]!, time)).toBeCloseTo(4.98, 6);
    const clip = active[0]!;
    const layer = resolveVideoCompositionFrame(project, time).visualLayers.find(
      (candidate) => candidate.clipId === clip.id
    );
    expect(layer?.opacity, String(time)).toBeGreaterThan(0);
    expect(hasCameraMediaAt(project, { ...clip, sourceStart: 10 }, time)).toBe(false);
  }
});

const sample = {
  time: 2,
  duration: 2,
  frameTime: 1.98,
  frameDuration: 0.04,
  shiftAudio: true,
  shiftCamera: true,
  camera: { frameTime: 1.9, frameDuration: 0.15 },
};

it('inserts decoded exposures independently without consuming a saved freeze', () => {
  const { store, owner, camera, project } = setup();
  expect(store.getState().insertFreeze(owner.id, sample, project)).toEqual({ status: 'updated' });
  const result = store.getState().project!;
  expect(isExportReadyVideoProject(result)).toBe(true);
  const clips = hydrateVideoProject(result).clips;
  for (const [trackId, sourceStart] of [
    [owner.trackId, 1.98],
    [camera, 1.9],
  ] as const) {
    expect(
      clips.find((clip) => clip.trackId === trackId && clip.playbackWindow?.holdAt === 0)
    ).toMatchObject({ startTime: 2, duration: 2, sourceStart, muted: true });
  }
  expect(
    clips.flatMap((clip) => (clip.type === 'VIDEO' ? (clip.disabledFreezes ?? []) : []))
  ).toMatchObject([{ id: 'hold' }]);
  const after = store.getState();
  expect(
    undoVideoEditorProjectHistory(after.projectHistory, result, after.selection)
  ).toMatchObject({ status: 'applied', project: { clips: project.clips } });
});

it.each([
  { frameTime: 1 },
  { duration: 0 },
  { time: 8 },
  { camera: { frameTime: 3, frameDuration: 1 } },
])('refuses a stale or invalid decoded interval %j', (patch) => {
  const { store, owner, project } = setup();
  const before = store.getState();
  expect(before.insertFreeze(owner.id, { ...sample, ...patch }, project).status).toBe('rejected');
  expect(store.getState()).toBe(before);
});

it('restores an animated rectangle on its original hold clock', () => {
  const input = cameraFixture();
  input.ui.mode = 'basic';
  input.document.edits = [
    {
      id: 'pause',
      kind: 'freeze',
      start: 4,
      end: 4,
      requestedStart: 4,
      requestedEnd: 4,
      duration: 2,
      frameTime: 3.98,
      frameDuration: 0.04,
    },
  ];
  const rectangle = createReviewRectangle(4.5, 5.5, 0);
  rectangle.visualAnchor = [
    { start: 0.5, end: 1.5, offset: 0, rate: 1, sourceTime: 4, freezeId: 'pause' },
  ];
  rectangle.keys = {
    opacity: [
      { at: 0, id: 'start', value: 0, transition: 'linear' },
      { at: 1, id: 'end', value: 1, transition: 'hold' },
    ],
  };
  input.document.advancedContent.annotationEffects = {
    enabled: true,
    instances: [],
    shapeClips: [rectangle],
  };
  const plan = planReviewProjectConversion(input);
  if (plan.status !== 'prepared') throw new Error(JSON.stringify(plan.issues));
  const store = createVideoEditorProjectTestStore();
  store.getState().setProject(hydrateVideoProject(JSON.parse(JSON.stringify(plan.project))));
  const initial = store.getState().project!;
  expect(initial.duration).toBe(8);
  const hidden = initial.clips.find((clip) => clip.type === 'SHAPE')!;
  expect(hidden.rectangle?.dormant).toBe(true);
  const owner = initial.clips.find(
    (clip) => clip.type === 'VIDEO' && clip.disabledFreezes?.length
  )!;
  store.getState().toggleTrackVisibility(hidden.trackId);
  const before = store.getState().project!;
  expect(store.getState().restoreFreeze(owner.id, 'pause', initial).status).toBe('rejected');
  expect(store.getState().project).toBe(before);
  expect(store.getState().restoreFreeze(owner.id, 'pause', before).status).toBe('updated');
  const updated = store.getState().project!;
  expect(store.getState().restoreFreeze(owner.id, 'pause', updated).status).toBe('rejected');
  const result = hydrateVideoProject(JSON.parse(JSON.stringify(updated)));
  expect(isExportReadyVideoProject(result)).toBe(true);
  expect(result.duration).toBe(10);
  expect(
    resolveVideoCompositionFrame(result, 5).visualLayers.find((layer) => layer.kind === 'shape')
      ?.opacity
  ).toBeCloseTo(0.5);
});
