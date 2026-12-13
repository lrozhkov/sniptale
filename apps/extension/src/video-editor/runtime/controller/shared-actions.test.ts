import { isHydratableVideoProject } from '../../../features/video/project/validation/root';
import { expect, it, vi } from 'vitest';
import { createEmptyVideoProject } from '../../../features/video/project/factories/creation';
import { hydrateVideoProject } from '../../../features/video/project/hydration';
import {
  createProject,
  createTrack,
  createVideoClip,
} from '../../../features/video/project/timeline/project-meta.test.helpers.ts';
import type { VideoProject } from '../../../features/video/project/types';
import { useVideoEditorStore } from '../../state/store';
import {
  createWorkspaceProjectUpdaters,
  createWorkspacePreviewProjectUpdaters,
} from './shared-actions';

it('stamps manually authored actions and cursor samples with durable project-time ownership', () => {
  const project = createProject([createVideoClip()]);
  project.baseRecordingId = 'rec-asset-video';
  project.source = { kind: 'recording', recordingId: 'rec-asset-video' };
  const store = createStore(project);
  const actions = createWorkspaceProjectUpdaters(store);

  actions.enableCursorTrack();
  actions.addActionEvent('CLICK_RIPPLE');

  expect(project.cursorTrack?.samples[0]?.timeBasis).toBe('project');
  expect(project.actionEvents[0]?.anchor).toEqual({
    kind: 'project',
    time: store.getCurrentTime(),
  });
  expect(project.actionEvents[0]?.presentation).toBeUndefined();

  const reloaded = hydrateVideoProject(project);
  expect(reloaded.cursorTrack?.samples[0]).not.toHaveProperty('sourceAnchor');
  expect(reloaded.actionEvents[0]).not.toHaveProperty('sourceAnchor');
});

it('keeps a manual click on the history defaults and rejects edits on a locked history lane', () => {
  const project = createEmptyVideoProject('Manual history');
  const actions = createWorkspaceProjectUpdaters(createStore(project));
  actions.addActionEvent('CLICK_RIPPLE');
  expect(project.actionEvents).toHaveLength(1);
  expect(project.actionEvents[0]?.presentation).toBeUndefined();
  expect(project.actionEvents[0]?.label).toBe('');
  project.utilityLanes = {
    actions: { visible: true, locked: true },
    camera: { visible: true, locked: false },
  };
  actions.addActionEvent('CLICK_RIPPLE');
  actions.deleteActionEvent(project.actionEvents[0]!.id);
  expect(project.actionEvents).toHaveLength(1);
});

type TestVideoProject = VideoProject;

function createStore(project: TestVideoProject) {
  return {
    ...useVideoEditorStore.getInitialState(),
    getCurrentTime: () => 0,
    project,
    recordingTelemetry: [],
    selectMotionRegion: vi.fn(),
    updateProject: (updater: (current: TestVideoProject) => TestVideoProject) => {
      const nextProject = updater(project);
      Object.assign(project, nextProject);
    },
  };
}

it.each([createWorkspaceProjectUpdaters, createWorkspacePreviewProjectUpdaters])(
  'recreates the first zoom as visible and editable in the same project update (%#)',
  (createActions) => {
    const project = createProject([createVideoClip()]);
    project.duration = 10;
    project.utilityLanes = {
      actions: { visible: true, locked: false },
      camera: { visible: false, locked: true },
    };
    const store = createStore(project);
    const update = vi.spyOn(store, 'updateProject');
    createActions(store).addMotionRegion(0);
    expect(update).toHaveBeenCalledTimes(1);
    expect(project.motionRegions).toHaveLength(1);
    expect(project.utilityLanes?.camera).toEqual({ visible: true, locked: false });
  }
);

it('rejects an occupied zoom insertion and fits the next free gap', () => {
  const project = createProject([createVideoClip()]);
  project.duration = 10;
  const store = createStore(project);
  const actions = createWorkspaceProjectUpdaters(store);
  actions.addMotionRegion(2);
  actions.addMotionRegion(3);
  expect(project.motionRegions).toHaveLength(1);
  actions.addMotionRegion(1);
  expect(project.motionRegions?.at(-1)).toMatchObject({ startTime: 1, duration: 1 });
});

it('uses current variants for independent edits and refuses invalid, equal and missing-resource updates', async () => {
  const project = createEmptyVideoProject('Background');
  const store = createStore(project),
    actions = createWorkspaceProjectUpdaters(store);
  actions.setSceneBackground({ kind: 'solid', color: '#123456' });
  const gradient = (
    await import('../../../features/video/project/scene/background-gradient')
  ).createSceneGradientBackground('#abcdef');
  actions.setSceneBackground({
    ...gradient,
    animation: { mode: 'breathe', speed: 42, intensity: 72 },
  });
  project.name = 'Unrelated edit';
  const before = structuredClone(project.sceneBackground);
  const observed: VideoProject[] = [];
  store.updateProject = (updater) => {
    const next = updater(project);
    observed.push(next);
    Object.assign(project, next);
  };
  actions.setSceneBackground({ kind: 'image', assetId: 'missing' });
  expect(observed.at(-1)).toBe(project);
  actions.setSceneBackground(project.sceneBackground!);
  expect(observed.at(-1)).toBe(project);
  const invalid = { kind: 'image', assetId: 'missing', imageFit: 'stretch' };
  expect(() => Reflect.apply(actions.setSceneBackground, actions, [invalid])).not.toThrow();
  expect(project.sceneBackground).toEqual(before);
  expect(project.name).toBe('Unrelated edit');
  actions.setSceneBackground({
    ...gradient,
    animation: { mode: 'rotate', speed: 20, intensity: 30 },
    remembered: {},
  });
  expect(project.sceneBackground?.remembered?.solid?.color).toBe('#123456');
});

it('records variant and fit edits through actual history and keeps retries as no-ops', async () => {
  const store = useVideoEditorStore;
  const project = createEmptyVideoProject('History');
  store.setState(store.getInitialState(), true);
  store.getState().setProject(project);
  const actions = createWorkspaceProjectUpdaters({
    ...store.getState(),
    getCurrentTime: () => store.getState().currentTime,
  });
  actions.setSceneBackground({ kind: 'solid', color: '#123456' });
  const solid = store.getState().project!;
  actions.setSceneBackground(
    (
      await import('../../../features/video/project/scene/background-gradient')
    ).createSceneGradientBackground()
  );
  const gradient = store.getState().project!;
  expect(gradient.version).toBe(14);
  expect(gradient.sceneBackground?.remembered?.solid?.color).toBe('#123456');
  const history = store.getState().projectHistory;
  actions.setSceneBackground(gradient.sceneBackground!);
  expect(store.getState().project).toBe(gradient);
  expect(store.getState().projectHistory).toBe(history);
  store.getState().undoProject();
  expect(store.getState().project?.sceneBackground).toEqual(solid.sceneBackground);
  store.getState().redoProject();
  expect(store.getState().project?.sceneBackground).toEqual(gradient.sceneBackground);
  store.setState(store.getInitialState(), true);
});

it('merges scalar blur with latest paint and image settings under the project updater', async () => {
  const project = createEmptyVideoProject('Latest background');
  const store = createStore(project);
  let pending: ((current: VideoProject) => VideoProject) | undefined;
  store.updateProject = (updater) => {
    pending = updater;
  };
  const actions = createWorkspaceProjectUpdaters(store);
  actions.setSceneBackground({ blur: 12.5 });
  project.sceneBackground = {
    ...(
      await import('../../../features/video/project/scene/background-gradient')
    ).createSceneGradientBackground('#111111ff'),
    animation: { mode: 'drift', speed: 72, intensity: 61 },
    remembered: { solid: { kind: 'solid', color: '#123456' } },
  };
  project.name = 'Latest unrelated edit';
  const latest = structuredClone(project);
  const next = pending!(project);
  expect(next.sceneBackground).toEqual({ ...latest.sceneBackground, blur: 12.5 });
  expect(next.name).toBe(latest.name);
  expect(project).toEqual(latest);
  project.sceneBackground = { kind: 'image', assetId: 'image', imageFit: 'contain' };
  project.assets = [
    { ...createProject([createVideoClip()]).assets[0]!, id: 'image', type: 'IMAGE' },
  ];
  expect(pending!(project).sceneBackground).toMatchObject({
    kind: 'image',
    assetId: 'image',
    imageFit: 'contain',
    blur: 12.5,
  });
});

it('records blur through actual history, refuses invalid edits and keeps retries as no-ops', () => {
  const store = useVideoEditorStore;
  store.setState(store.getInitialState(), true);
  store.getState().setProject(createEmptyVideoProject('Blur history'));
  const actions = createWorkspaceProjectUpdaters({ ...store.getState(), getCurrentTime: () => 0 });
  actions.setSceneBackground({ blur: 12.5 });
  const accepted = store.getState().project!,
    history = store.getState().projectHistory;
  expect(accepted.version).toBe(16);
  for (const value of [
    { blur: 12.5 },
    { blur: -1 },
    { blur: 26 },
    { blur: NaN },
    { blur: null },
    { blur: 4, extra: true },
    null,
  ])
    Reflect.apply(actions.setSceneBackground, actions, [value]);
  expect(store.getState().project).toBe(accepted);
  expect(store.getState().projectHistory).toBe(history);
  actions.setSceneBackground({ blur: 0 });
  expect(store.getState().project?.sceneBackground?.blur).toBe(0);
  expect(store.getState().project?.version).toBe(16);
  store.getState().undoProject();
  expect(store.getState().project?.sceneBackground?.blur).toBe(12.5);
  store.getState().redoProject();
  expect(store.getState().project?.sceneBackground?.blur).toBe(0);
  store.setState(store.getInitialState(), true);
});

it('creates new phase curves through the actual project mutation and history', () => {
  const store = useVideoEditorStore;
  store.setState(store.getInitialState(), true);
  store.getState().setProject(createProject([createVideoClip({ duration: 8, sourceDuration: 8 })]));
  const actions = createWorkspaceProjectUpdaters({ ...store.getState(), getCurrentTime: () => 0 });
  actions.addMotionRegion(1);
  const project = store.getState().project!;
  expect(project.version).toBe(34);
  expect(project.motionRegions?.[0]?.phaseTransitions).toEqual({
    enter: 'ease-in-out',
    exit: 'ease-in-out',
  });
  expect(isHydratableVideoProject(project)).toBe(true);
  store.getState().undoProject();
  expect(store.getState().project?.motionRegions ?? []).toHaveLength(0);
  store.getState().redoProject();
  expect(store.getState().project?.motionRegions).toEqual(project.motionRegions);
  store.setState(store.getInitialState(), true);
});

it('merges a camera mode with the latest scene paint and suppression', () => {
  const project = createEmptyVideoProject('Latest camera mode');
  const store = createStore(project);
  let pending: ((current: VideoProject) => VideoProject) | undefined;
  store.updateProject = (updater) => {
    pending = updater;
  };
  createWorkspaceProjectUpdaters(store).setSceneBackground({ zoomBehavior: 'content' });
  project.sceneBackground = {
    kind: 'solid',
    color: '#abcdef',
    enabled: false,
    blur: 2,
    rememberedBlur: 9,
  };
  project.name = 'Accepted unrelated edit';
  const latest = structuredClone(project);
  expect(pending!(project).sceneBackground).toEqual({
    ...latest.sceneBackground,
    zoomBehavior: 'content',
  });
  expect(pending!(project).name).toBe(latest.name);
  expect(project).toEqual(latest);
});

it('changes camera mode in one history operation and keeps equal retries as no-ops', () => {
  const store = useVideoEditorStore;
  store.setState(store.getInitialState(), true);
  store.getState().setProject(createEmptyVideoProject('Mode history'));
  const actions = createWorkspaceProjectUpdaters({ ...store.getState(), getCurrentTime: () => 0 });
  actions.setSceneBackground({ zoomBehavior: 'content' });
  const accepted = store.getState().project!;
  const history = store.getState().projectHistory;
  expect(accepted.version).toBe(37);
  expect(accepted.sceneBackground?.zoomBehavior).toBe('content');
  expect(history.past).toHaveLength(1);
  actions.setSceneBackground({ zoomBehavior: 'content' });
  expect(store.getState().project).toBe(accepted);
  expect(store.getState().projectHistory).toBe(history);
  store.getState().undoProject();
  expect(store.getState().project?.sceneBackground?.zoomBehavior).toBeUndefined();
  store.getState().redoProject();
  expect(store.getState().project?.sceneBackground?.zoomBehavior).toBe('content');
  store.setState(store.getInitialState(), true);
});

it('adds independent 3D on an occupied zoom interval without changing the zoom', () => {
  const project = createProject([createVideoClip()]);
  project.duration = 10;
  const store = createStore(project);
  const actions = createWorkspaceProjectUpdaters(store);
  actions.addMotionRegion(2);
  const zoom = structuredClone(project.motionRegions![0]);
  actions.addMotionRegion(2, '3d');
  expect(project.motionRegions).toHaveLength(2);
  expect(project.motionRegions![0]).toEqual(zoom);
  expect(project.motionRegions![1]).toMatchObject({ effect: '3d', scale: 1, startTime: 2 });
});

it.each([createWorkspaceProjectUpdaters, createWorkspacePreviewProjectUpdaters])(
  'targets independent zoom and 3D effects on two visible instances of the same video (%#)',
  (createActions) => {
    const v1 = createVideoClip({ id: 'one', trackId: 'v1' });
    const v2 = createVideoClip({ id: 'two', trackId: 'v2', duration: 3, sourceDuration: 3 });
    const project = createProject([v1, v2], [createTrack('v1', 0), createTrack('v2', 1)]);
    const add = (selectedClipId: string | null, time: number, effect?: '3d') =>
      createActions({ ...createStore(project), selectedClipId }).addMotionRegion(time, effect);
    add(null, 1);
    add('missing', 1);
    add(v2.id, 3);
    expect(project.motionRegions ?? []).toHaveLength(0);
    add(v1.id, 1);
    add(v2.id, 1);
    add(v2.id, 1);
    add(v2.id, 1, '3d');
    add(v1.id, 1, '3d');
    expect(project.motionRegions).toMatchObject([
      {
        startTime: 1,
        duration: 2.8,
        sourceBinding: { clipId: v1.id, coordinateSpace: 'source-window' },
      },
      {
        startTime: 1,
        duration: 2,
        sourceBinding: { clipId: v2.id, coordinateSpace: 'source-window' },
      },
      { effect: '3d', duration: 2, sourceBinding: { clipId: v2.id } },
      { effect: '3d', duration: 2.8, sourceBinding: { clipId: v1.id } },
    ]);
  }
);

it('does not silently redirect motion from a locked, hidden or absent video', () => {
  const clip = createVideoClip();
  const project = createProject([clip]);
  const actions = createWorkspaceProjectUpdaters({
    ...createStore(project),
    selectedClipId: clip.id,
  });
  const track = project.tracks.find((entry) => entry.id === clip.trackId)!;
  track.locked = true;
  actions.addMotionRegion(1);
  track.locked = false;
  track.visible = false;
  actions.addMotionRegion(1, '3d');
  project.clips = [];
  actions.addMotionRegion(1);
  expect(project.motionRegions ?? []).toHaveLength(0);
});

it.each([createWorkspaceProjectUpdaters, createWorkspacePreviewProjectUpdaters])(
  'attaches all masks to a zoomed clip, clips their tails, and keeps undoable settings (%#)',
  (createActions) => {
    const store = useVideoEditorStore;
    store.setState(store.getInitialState(), true);
    try {
      const clip = createVideoClip({ duration: 5, sourceDuration: 5 });
      store.getState().setProject(createProject([clip]));
      const actions = createActions({
        ...store.getState(),
        selectedClipId: clip.id,
        getCurrentTime: () => 4,
      });
      actions.addMotionRegion(4);
      for (const family of ['spotlight', 'lens', 'border'] as const)
        actions.addMotionRegion(4, family);
      const project = store.getState().project!;
      expect(project.motionRegions).toHaveLength(4);
      const parts = project.motionRegions!.slice(1);
      expect(parts).toMatchObject([
        { spotlight: { effect: 'dim' }, spotlightTarget: 'source-scene' },
        {
          spotlight: { effect: 'magnify', lensShape: 'circle', magnification: 2 },
          spotlightTarget: 'source-scene',
        },
        { border: { style: 'solid' }, borderTarget: 'window' },
      ]);
      for (const part of parts)
        expect(part).toMatchObject({
          duration: 1,
          startTime: 4,
          sourceBinding: { clipId: clip.id, coordinateSpace: 'source-window' },
        });
      expect(isHydratableVideoProject(project)).toBe(true);
      store.getState().undoProject();
      expect(store.getState().project!.motionRegions).toHaveLength(3);
      store.getState().redoProject();
      expect(store.getState().project!.motionRegions).toEqual(project.motionRegions);
      actions.addMotionRegion(4.99, 'lens');
      expect(store.getState().project!.motionRegions).toEqual(project.motionRegions);
    } finally {
      store.setState(store.getInitialState(), true);
    }
  }
);

it('targets a dropped motion tool independently of selection and refuses stale or locked targets', () => {
  const one = createVideoClip({ id: 'one', trackId: 'v1' });
  const two = createVideoClip({ id: 'two', trackId: 'v2' });
  const project = createProject([one, two], [createTrack('v1', 0), createTrack('v2', 1)]);
  const actions = createWorkspacePreviewProjectUpdaters({
    ...createStore(project),
    selectedClipId: one.id,
  });
  actions.addMotionRegion(1, '3d', 'missing');
  project.tracks[1]!.locked = true;
  actions.addMotionRegion(1, '3d', two.id);
  expect(project.motionRegions ?? []).toHaveLength(0);
  project.tracks[1]!.locked = false;
  actions.addMotionRegion(1, '3d', two.id);
  expect(project.motionRegions).toMatchObject([
    { startTime: 1, effect: '3d', sourceBinding: { clipId: two.id } },
  ]);
});

it('uses a selection within the clip ahead of the pointer and stops at the next zoom', () => {
  const video = createVideoClip({ id: 'one', trackId: 'video', duration: 10, sourceDuration: 10 });
  const project = createProject([video], [createTrack('video', 0)]);
  project.duration = 10;
  const actions = createWorkspacePreviewProjectUpdaters(createStore(project));
  actions.addMotionRegion(5, 'zoom', video.id);
  actions.addMotionRegion(9, 'zoom', video.id, { start: 1, end: 7 });
  actions.addMotionRegion(9, '3d', video.id, { start: 1, end: 7 });
  actions.addMotionRegion(9, 'border', video.id, { start: 1, end: 11 });
  expect(project.motionRegions).toMatchObject([
    { startTime: 5, duration: 2.8 },
    { startTime: 1, duration: 4 },
    { startTime: 1, duration: 6 },
    { startTime: 9, duration: 1 },
  ]);
});
