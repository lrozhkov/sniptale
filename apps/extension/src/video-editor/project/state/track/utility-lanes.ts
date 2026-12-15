import { getVideoProjectActionPresentation } from '../../../../features/video/project/action-presentation';
import { applyVideoProjectMutationPatch } from '../../../../features/video/project/mutation';
import {
  getVideoProjectUtilityLanes,
  type VideoProjectUtilityLaneKind,
} from '../../../../features/video/project/utility-lanes';
import type {
  VideoProject,
  VideoProjectUtilityLanes,
} from '../../../../features/video/project/types/index';
import { createSceneSelection } from '../../selection/model';
import { VideoEditorSelectionKind } from '../../../contracts/selection';
import type { VideoEditorProjectState, VideoEditorProjectSliceSet } from '../contracts';
import { applyProjectUpdate } from '../helpers';

type VideoEditorStoreSet = VideoEditorProjectSliceSet;

type UtilityLanePatch = Partial<ReturnType<typeof getVideoProjectUtilityLanes>['actions']>;

function updateUtilityLane(
  project: VideoProject,
  lane: VideoProjectUtilityLaneKind,
  patch: UtilityLanePatch
): VideoProject {
  const utilityLanes = getVideoProjectUtilityLanes(project);
  return applyVideoProjectMutationPatch(project, {
    utilityLanes: {
      ...utilityLanes,
      [lane]: { ...utilityLanes[lane], ...patch },
    },
  });
}

type MotionLane = VideoProjectUtilityLanes['camera'];

function toggleMotionFamily(
  camera: MotionLane,
  family: NonNullable<MotionLane['hiddenFamily']>
): MotionLane {
  const { hiddenFamily, ...master } = camera;
  if (!camera.visible)
    return { ...master, visible: true, hiddenFamily: family === 'view' ? 'graphics' : 'view' };
  if (hiddenFamily === family) return master;
  if (hiddenFamily) return { ...master, visible: false };
  return { ...master, hiddenFamily: family };
}

export function createUtilityLaneVisibilityToggle(set: VideoEditorStoreSet) {
  return (lane: VideoProjectUtilityLaneKind, family?: MotionLane['hiddenFamily']) =>
    set((state) =>
      applyProjectUpdate(state, (project) => {
        if (lane === 'actions') {
          if (getVideoProjectUtilityLanes(project).actions.locked) return project;
          const presentation = getVideoProjectActionPresentation(project);
          return applyVideoProjectMutationPatch(project, {
            actionPresentation: { ...presentation, enabled: !presentation.enabled },
          });
        }
        const utilityLanes = getVideoProjectUtilityLanes(project);
        if (!family)
          return updateUtilityLane(project, lane, { visible: !utilityLanes[lane].visible });
        if (utilityLanes.camera.locked) return project;
        return applyVideoProjectMutationPatch(project, {
          utilityLanes: {
            ...utilityLanes,
            camera: toggleMotionFamily(utilityLanes.camera, family),
          },
        });
      })
    );
}

export function createUtilityLaneLockToggle(set: VideoEditorStoreSet) {
  return (lane: VideoProjectUtilityLaneKind) =>
    set((state) =>
      applyProjectUpdate(state, (project) => {
        const utilityLanes = getVideoProjectUtilityLanes(project);
        return updateUtilityLane(project, lane, { locked: !utilityLanes[lane].locked });
      })
    );
}

export function createUtilityLaneClearAction(set: VideoEditorStoreSet) {
  return (lane: VideoProjectUtilityLaneKind) => set((state) => clearUtilityLaneState(state, lane));
}

function clearUtilityLaneState(
  state: VideoEditorProjectState,
  lane: VideoProjectUtilityLaneKind
): Partial<VideoEditorProjectState> {
  const utilityLanes = state.project ? getVideoProjectUtilityLanes(state.project) : null;
  if (!state.project || utilityLanes?.[lane].locked) {
    return {};
  }

  const nextState = applyProjectUpdate(state, (project) =>
    applyVideoProjectMutationPatch(project, getUtilityLaneClearPatch(lane))
  );

  return clearRemovedUtilityLaneSelection(nextState, lane);
}

function getUtilityLaneClearPatch(
  lane: VideoProjectUtilityLaneKind
): Pick<VideoProject, 'actionEvents'> | Pick<VideoProject, 'motionRegions'> {
  return lane === 'actions' ? { actionEvents: [] } : { motionRegions: [] };
}

function clearRemovedUtilityLaneSelection(
  state: Partial<VideoEditorProjectState>,
  lane: VideoProjectUtilityLaneKind
): Partial<VideoEditorProjectState> {
  if (lane === 'actions' && state.selection?.kind === VideoEditorSelectionKind.ACTION_OCCURRENCE) {
    return { ...state, placementMode: null, selection: createSceneSelection() };
  }

  if (
    lane === 'camera' &&
    (state.selection?.kind === VideoEditorSelectionKind.MOTION_REGION ||
      state.selection?.kind === VideoEditorSelectionKind.MOTION_CONNECTION)
  ) {
    return { ...state, placementMode: null, selection: createSceneSelection() };
  }

  return state;
}
