import { expect, it } from 'vitest';
import { createEmptyVideoProject } from '../../../../features/video/project/factories/creation';
import { createProjectTrackToggleActions } from './groups';
import type { VideoEditorProjectState } from '../contracts';
import { resetVideoEditorProjectHistory } from '../../history';

function createMutableState() {
  const project = createEmptyVideoProject('Draft');
  let state = {
    currentTime: 0,
    project,
    projectHistory: resetVideoEditorProjectHistory(project.id),
    selectedTrackId: null,
    selection: { kind: 'scene' },
  } as VideoEditorProjectState;
  const set = (
    updater:
      | Partial<VideoEditorProjectState>
      | ((state: VideoEditorProjectState) => Partial<VideoEditorProjectState>)
  ) => {
    const nextPatch = typeof updater === 'function' ? updater(state) : updater;
    state = { ...state, ...nextPatch };
  };

  return {
    getState: () => state,
    replaceState: (nextState: VideoEditorProjectState) => {
      state = nextState;
    },
    set,
  };
}

it('updates utility lane visibility, lock, and clear state through project updates', () => {
  const runtime = createMutableState();
  const toggles = createProjectTrackToggleActions(runtime.set);

  seedUtilityLaneOwners(runtime);
  toggles.toggleUtilityLaneVisibility('actions');
  expect(runtime.getState().project!.actionPresentation?.enabled).toBe(false);
  expect(runtime.getState().selection).toEqual({
    kind: 'action-occurrence',
    clipId: null,
    eventId: 'action-1',
  });

  toggles.clearUtilityLane('actions');
  expect(runtime.getState().project?.actionEvents).toEqual([]);
  toggles.clearUtilityLane('camera');
  expect(runtime.getState().project?.motionRegions).toEqual([]);

  seedUtilityLaneOwners(runtime);
  toggles.toggleUtilityLaneLock('camera');
  toggles.clearUtilityLane('camera');
  expect(runtime.getState().project?.motionRegions).toHaveLength(1);
});

function seedUtilityLaneOwners(runtime: ReturnType<typeof createMutableState>) {
  runtime.replaceState({
    ...runtime.getState(),
    project: {
      ...runtime.getState().project!,
      actionEvents: [createUtilityLaneActionEvent()],
      motionRegions: [createUtilityLaneMotionRegion()],
    },
    selection: { kind: 'action-occurrence', clipId: null, eventId: 'action-1' },
  });
}

function createUtilityLaneActionEvent() {
  return {
    data: {},
    capturedDuration: 0.7,
    id: 'action-1',
    kind: 'CLICK',
    label: 'Click',
    point: null,
    presentation: { preset: 'CLICK_RIPPLE' },
    anchor: { kind: 'project' as const, time: 1 },
  } as never;
}

function createUtilityLaneMotionRegion() {
  return {
    duration: 1,
    easing: 'LINEAR',
    focusMode: 'MANUAL',
    focusPoint: null,
    id: 'motion-1',
    scale: 1.2,
    startTime: 0,
    targetAction: null,
    zoomInDuration: 0,
    zoomOutDuration: 0,
  } as never;
}

it('keeps motion families independently visible and preserves a hidden family across master toggles', () => {
  const runtime = createMutableState();
  const toggles = createProjectTrackToggleActions(runtime.set);
  seedUtilityLaneOwners(runtime);
  const camera = () => runtime.getState().project!.utilityLanes!.camera;
  const toggle = (group?: 'graphics' | 'view') =>
    toggles.toggleUtilityLaneVisibility('camera', group);
  toggle('graphics');
  expect(camera()).toMatchObject({ visible: true, hiddenFamily: 'graphics' });
  expect(runtime.getState().project!.version).toBe(71);
  toggle();
  expect(camera()).toMatchObject({ visible: false, hiddenFamily: 'graphics' });
  toggle();
  expect(camera()).toMatchObject({ visible: true, hiddenFamily: 'graphics' });
  toggle('view');
  expect(camera().visible).toBe(false);
  toggle('graphics');
  expect(camera()).toMatchObject({ visible: true, hiddenFamily: 'view' });
  toggle('view');
  expect(camera().hiddenFamily).toBeUndefined();
  toggles.toggleUtilityLaneLock('camera');
  const before = runtime.getState().project;
  toggle('graphics');
  expect(runtime.getState().project).toBe(before);
});
