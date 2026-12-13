import type { VideoEditorInsertionActions } from './contracts/insertion';
import {
  createQuickEditBorder,
  createQuickEditSpotlight,
} from '../../../features/video/project/scene/focus-appearance';
import { parseCameraBackgroundZoomBehavior } from '../../../features/video/project/motion/spatial';
import { DEFAULT_MOTION_PHASE_TRANSITIONS } from '../../../features/video/project/motion/transitions';
import type { VideoEditorSceneBackgroundEdit } from '../../contracts/commands/patches';
import { isRecord, isBoundedNumber } from '../../../features/video/project/validation/primitives';
import { parseSceneBackgroundSettings } from '../../../features/video/project/scene/background-settings';
import { resolveMotionInsertion } from '../../../features/video/project/motion/placement';
import { getVideoProjectUtilityLanes } from '../../../features/video/project/utility-lanes';
import { getVideoProjectActionPresentation } from '../../../features/video/project/action-presentation';
import { createVideoProjectMotionRegion } from '../../../features/video/project/motion';
import { bindMotionRegionToClip } from '../../../features/video/project/motion/source-binding';
import { createVideoProjectCursorTrack } from '../../../features/video/project/defaults';
import {
  syncProjectSceneBackground,
  getProjectSceneBackground,
} from '../../../features/video/project/scene/background';
import { normalizeVideoProjectCursorSkin } from '../../../features/video/project/cursor';
import {
  VideoCursorCaptureMode,
  type VideoProject,
  VideoProjectInteractionTimeBasis,
  VideoProjectSourceKind,
  type VideoProjectActionPreset,
  type VideoProjectCursorTrack,
} from '../../../features/video/project/types/index';
import type { VideoTimelinePlacementMode } from '../../../features/video/project/types/index';
import type {
  ClipSelectionPort,
  RecordingTelemetryPort,
  EffectEditingPort,
  ProjectLifecyclePort,
  TimelineEditingPort,
} from '../../contracts/controller-store';

import { resolveActionKindForPreset } from '../../../features/video/project/action-presentation';

type SharedTimelineAction =
  | 'clearCursorSampleSkinOverride'
  | 'deleteMotionRegion'
  | 'updateActionPresentation'
  | 'updateActionEventDetails'
  | 'updateCursorSampleInterpolation'
  | 'updateCursorSampleSkinOverride'
  | 'updateCursorSampleVisibility'
  | 'updateMotionRegion'
  | 'updateProject'
  | 'updateTransitionDuration'
  | 'updateTransitionEasing'
  | 'updateTransitionTemplate'
  | 'upsertObjectTrackCorrectionAnchor';

type WorkspaceProjectUpdaterStore = Pick<ProjectLifecyclePort, 'project'> & {
  selectedClipId?: string | null;
  getCurrentTime: () => number;
} & Pick<ClipSelectionPort, 'selectMotionRegion'> &
  Pick<RecordingTelemetryPort, 'recordingTelemetry'> &
  Pick<TimelineEditingPort, SharedTimelineAction> &
  EffectEditingPort;

type PreviewProjectUpdaterStore = Pick<ProjectLifecyclePort, 'project'> & {
  selectedClipId?: string | null;
  getCurrentTime: () => number;
} & Pick<ClipSelectionPort, 'selectMotionRegion'> &
  Pick<
    TimelineEditingPort,
    | 'clearCursorSampleSkinOverride'
    | 'updateActionPresentation'
    | 'updateActionEventDetails'
    | 'updateCursorSampleInterpolation'
    | 'updateCursorSampleSkinOverride'
    | 'updateCursorSampleVisibility'
    | 'updateProject'
  >;

type ProjectMutationStore = Pick<ProjectLifecyclePort, 'project'> & {
  getCurrentTime: () => number;
} & Pick<TimelineEditingPort, 'updateProject'>;
type ActionEventUpdaterStore = ProjectMutationStore &
  Pick<TimelineEditingPort, 'updateActionEventDetails' | 'updateActionPresentation'>;
type CursorUpdaterStore = ProjectMutationStore &
  Pick<
    TimelineEditingPort,
    | 'clearCursorSampleSkinOverride'
    | 'updateCursorSampleInterpolation'
    | 'updateCursorSampleSkinOverride'
    | 'updateCursorSampleVisibility'
  >;

function resolveDefaultActionPoint(store: ProjectMutationStore) {
  const project = store.project;
  if (!project) {
    return null;
  }

  const currentSample = project.cursorTrack?.samples
    .filter((sample) => sample.time <= store.getCurrentTime())
    .sort((left, right) => right.time - left.time)[0];

  if (currentSample) {
    return {
      x: currentSample.x,
      y: currentSample.y,
    };
  }

  return {
    x: project.width / 2,
    y: project.height / 2,
  };
}

type VideoProjectCursorCaptureModeValue = VideoProjectCursorTrack['captureMode'];
type VideoProjectCursorSkinPatch = Partial<NonNullable<VideoProjectCursorTrack['skin']>>;

function createInitialCursorTrack(store: ProjectMutationStore, project: VideoProject) {
  const captureMode =
    project.source.kind === VideoProjectSourceKind.RECORDING
      ? VideoCursorCaptureMode.EMBEDDED_FALLBACK
      : VideoCursorCaptureMode.SEPARATE;
  const cursorTrack = createVideoProjectCursorTrack(captureMode);

  return {
    ...cursorTrack,
    skin: {
      ...cursorTrack.skin,
      hidden: false,
    },
    samples: [
      {
        id: crypto.randomUUID(),
        timeBasis: VideoProjectInteractionTimeBasis.PROJECT,
        time: store.getCurrentTime(),
        visible: true,
        x: project.width / 2,
        y: project.height / 2,
      },
    ],
  };
}

function createActionEventUpdaters(store: ActionEventUpdaterStore) {
  return {
    addActionEvent(preset: VideoProjectActionPreset) {
      store.updateProject((project) =>
        getVideoProjectUtilityLanes(project).actions.locked
          ? project
          : {
              ...project,
              actionEvents: [
                ...project.actionEvents,
                {
                  data: {},
                  id: crypto.randomUUID(),
                  kind: resolveActionKindForPreset(preset),
                  label: '',
                  point: resolveDefaultActionPoint(store),
                  ...(preset === getVideoProjectActionPresentation(project).clickPreset
                    ? {}
                    : { presentation: { preset } }),
                  anchor: { kind: 'project', time: store.getCurrentTime() },
                },
              ],
            }
      );
    },
    deleteActionEvent(actionEventId: string) {
      store.updateProject((project) =>
        getVideoProjectUtilityLanes(project).actions.locked
          ? project
          : {
              ...project,
              actionEvents: project.actionEvents.filter((event) => event.id !== actionEventId),
            }
      );
    },
    updateActionPresentation: store.updateActionPresentation,
    updateActionEventDetails: store.updateActionEventDetails,
  };
}

function createCursorTrackUpdaters(store: CursorUpdaterStore) {
  return {
    enableCursorTrack() {
      store.updateProject((project) => {
        if (project.cursorTrack) {
          return project;
        }

        return {
          ...project,
          cursorTrack: createInitialCursorTrack(store, project),
        };
      });
    },
    setCursorCaptureMode(captureMode: VideoProjectCursorCaptureModeValue) {
      store.updateProject((project) => ({
        ...project,
        cursorTrack: project.cursorTrack
          ? {
              ...project.cursorTrack,
              captureMode,
            }
          : createVideoProjectCursorTrack(captureMode),
      }));
    },
    updateCursorSkin(patch: VideoProjectCursorSkinPatch) {
      store.updateProject((project) => ({
        ...project,
        cursorTrack: project.cursorTrack
          ? {
              ...project.cursorTrack,
              skin: normalizeVideoProjectCursorSkin({
                ...project.cursorTrack.skin,
                ...patch,
              }),
            }
          : project.cursorTrack,
      }));
    },
    clearCursorSampleSkinOverride: store.clearCursorSampleSkinOverride,
    updateCursorSampleVisibility: store.updateCursorSampleVisibility,
    updateCursorSampleInterpolation: store.updateCursorSampleInterpolation,
    updateCursorSampleSkinOverride: store.updateCursorSampleSkinOverride,
  };
}

function createMotionRegionUpdaters(store: WorkspaceProjectUpdaterStore) {
  return {
    addMotionRegion: createMotionRegionAdder(store),
    deleteMotionRegion(motionRegionId: string) {
      store.deleteMotionRegion(motionRegionId);
    },

    updateMotionRegion: store.updateMotionRegion,
  };
}

function createMotionRegionAdder(
  store: PreviewProjectUpdaterStore
): VideoEditorInsertionActions['onAddMotionRegion'] {
  return (startTime, effect = 'zoom', targetClipId, selection) => {
    store.updateProject((project) => {
      const target = resolveMotionInsertion(
        project,
        startTime ?? store.getCurrentTime(),
        targetClipId ?? store.selectedClipId,
        selection
      );
      const range =
        effect === '3d' ? target?.spatial : effect === 'zoom' ? target?.zoom : target?.appearance;
      if (!target || !range) return project;
      const created = createVideoProjectMotionRegion(
        project,
        range.startTime,
        DEFAULT_MOTION_PHASE_TRANSITIONS
      );
      const region = bindMotionRegionToClip(
        {
          ...created,
          ...(created.cursorComposition
            ? { cursorComposition: { ...created.cursorComposition, mode: 'off' as const } }
            : {}),
          ...(effect === 'border'
            ? {
                border: createQuickEditBorder(),
                borderTarget: 'window' as const,
                zoomInDuration: 1,
              }
            : {}),
          ...(effect === 'lens' || effect === 'spotlight'
            ? {
                spotlight: createQuickEditSpotlight(effect),
                spotlightTarget: 'source-scene' as const,
                focusMode: 'MANUAL' as const,
              }
            : {}),
          ...(effect === '3d'
            ? {
                effect,
                focusMode: 'MANUAL' as const,
                scale: 1,
                perspective: {
                  enabled: true,
                  rotateX: -12,
                  rotateY: 18,
                  rotateZ: 0,
                  strength: 0.5,
                },
              }
            : {}),
          duration: range.duration,
        },
        target.clip,
        'source-window'
      );
      queueMicrotask(() => store.selectMotionRegion(region.id));
      return {
        ...project,
        motionRegions: [...(project.motionRegions ?? []), region],
        ...((project.motionRegions?.length ?? 0) === 0
          ? {
              utilityLanes: {
                ...getVideoProjectUtilityLanes(project),
                camera: { visible: true, locked: false },
              },
            }
          : {}),
      };
    });
  };
}

function createProjectPresentationUpdaters(store: WorkspaceProjectUpdaterStore) {
  return {
    resizeProject(width: number, height: number) {
      store.updateProject((project) => ({
        ...project,
        width,
        height,
      }));
    },
    setSceneBackground(sceneBackground: VideoEditorSceneBackgroundEdit) {
      const input: unknown = sceneBackground;
      const parsed = parseSceneBackgroundSettings(input);
      const blur =
        isRecord(input) && Object.keys(input).length === 1 && isBoundedNumber(input['blur'], 0, 25)
          ? input['blur']
          : null;
      const zoomBehavior =
        isRecord(input) && Object.keys(input).length === 1
          ? parseCameraBackgroundZoomBehavior(input['zoomBehavior'])
          : null;
      if (!parsed && blur === null && zoomBehavior === null) return;
      store.updateProject((project) => {
        const next = syncProjectSceneBackground(
          project,
          parsed ?? {
            ...getProjectSceneBackground(project),
            ...(blur !== null ? { blur } : {}),
            ...(zoomBehavior !== null ? { zoomBehavior } : {}),
          }
        );
        const imageIds = [
          ...(next.sceneBackground.kind === 'image' ? [next.sceneBackground.assetId] : []),
          ...(next.sceneBackground.remembered?.image
            ? [next.sceneBackground.remembered.image.assetId]
            : []),
        ];
        if (
          imageIds.some(
            (id) => !project.assets.some((asset) => asset.id === id && asset.type === 'IMAGE')
          )
        )
          return project;
        if (
          JSON.stringify(next.sceneBackground) ===
          JSON.stringify(getProjectSceneBackground(project))
        )
          return project;
        return { ...project, ...next };
      });
    },
    setTimelinePlacementMode(timelinePlacementMode: VideoTimelinePlacementMode) {
      store.updateProject((project) => ({
        ...project,
        timelinePlacementMode,
      }));
    },
    updateTransitionDuration: store.updateTransitionDuration,
    updateTransitionEasing: store.updateTransitionEasing,
    updateTransitionTemplate: store.updateTransitionTemplate,
    deleteEffectInstance: store.deleteEffectInstance,
    duplicateEffectInstance: store.duplicateEffectInstance,
    moveEffectInstance: store.moveEffectInstance,
    updateEffectInstance: store.updateEffectInstance,
    upsertObjectTrackCorrectionAnchor: store.upsertObjectTrackCorrectionAnchor,
  };
}

export function createWorkspaceProjectUpdaters(store: WorkspaceProjectUpdaterStore) {
  return {
    ...createActionEventUpdaters(store),
    ...createCursorTrackUpdaters(store),
    ...createMotionRegionUpdaters(store),
    ...createProjectPresentationUpdaters(store),
  };
}

export function createWorkspacePreviewProjectUpdaters(store: PreviewProjectUpdaterStore) {
  return {
    addActionEvent: createActionEventUpdaters(store).addActionEvent,
    addMotionRegion: createMotionRegionAdder(store),
    enableCursorTrack: createCursorTrackUpdaters(store).enableCursorTrack,
  };
}

export type VideoEditorWorkspaceProjectUpdaters = ReturnType<typeof createWorkspaceProjectUpdaters>;
